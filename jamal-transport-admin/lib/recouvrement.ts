/**
 * lib/recouvrement.ts — suivi des impayés et relances clients.
 *
 * Dans le transport, la trésorerie se joue sur le délai de paiement : on paie
 * les chauffeurs et le gazole comptant, on encaisse le client à 30 jours (le
 * Code de commerce, art. L441-11, plafonne le délai à 30 jours à compter de la
 * date d'émission de la facture pour le transport de marchandises). Un retard
 * de deux semaines sur un gros donneur d'ordre suffit à mettre la paie en
 * tension.
 *
 * Ce module lit les factures ENVOYÉES non payées (hors avoirs et factures
 * annulées), calcule leur ancienneté,
 * propose le niveau de relance suivant et prépare le texte à envoyer.
 * Les relances effectuées sont tracées dans `invoice_reminders`.
 *
 * Chaîne logique : facture envoyée → échéance dépassée → relance 1/2/3
 * → mise en demeure → l'encaissement prévisionnel de la trésorerie se décale.
 */

import { unwrap } from "@/lib/db";
import { scopedSupa } from "@/lib/scope";
import { getWorkspace } from "@/lib/workspace";
import { parisDateOf, todayParis } from "@/lib/format";
import { MAX_PAYMENT_TERMS_DAYS } from "@/lib/invoices";

/** Indemnité forfaitaire de recouvrement due entre professionnels (art. L441-10 C. com.). */
export const RECOVERY_FEE = 40;

export type ReminderLevel = 1 | 2 | 3;

export type ReminderRow = {
  id: string;
  invoice_id: string;
  level: number;
  sent_at: string;
  channel: string;
  note: string | null;
};

export type AgingBucket = "non_echu" | "j1_30" | "j31_60" | "j61_90" | "j90_plus";

export const AGING_LABELS: Record<AgingBucket, string> = {
  non_echu: "Non échu",
  j1_30: "1 à 30 jours",
  j31_60: "31 à 60 jours",
  j61_90: "61 à 90 jours",
  j90_plus: "Plus de 90 jours",
};

export type Receivable = {
  invoice_id: string;
  invoice_number: string;
  company_id: string;
  company_name: string;
  client_id: string | null;
  client_name: string;
  client_email: string | null;
  client_contact: string | null;
  payment_terms_days: number;
  issue_date: string;
  due_date: string | null;
  /** Échéance réellement appliquée : celle de la facture, ou reconstituée. */
  effective_due_date: string | null;
  /** true quand l'échéance a été déduite du délai contractuel du client. */
  due_date_inferred: boolean;
  total_ht: number;
  total_ttc: number;
  /** Négatif = échéance à venir. */
  days_overdue: number;
  bucket: AgingBucket;
  reminders: ReminderRow[];
  last_reminder_level: number;
  last_reminder_at: string | null;
  /** Niveau conseillé aujourd'hui, null si rien à faire. */
  next_level: ReminderLevel | null;
  next_level_reason: string;
};

export type ReceivablesSummary = {
  total_open: number;
  total_overdue: number;
  count_open: number;
  count_overdue: number;
  buckets: { bucket: AgingBucket; label: string; amount: number; count: number }[];
  /** Délai moyen pondéré de retard, en jours. */
  average_delay: number;
  to_relaunch: number;
};

function daysBetween(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso}T00:00:00Z`);
  const b = Date.parse(`${toIso}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86400000);
}

function addDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
}

function bucketOf(daysOverdue: number): AgingBucket {
  if (daysOverdue <= 0) return "non_echu";
  if (daysOverdue <= 30) return "j1_30";
  if (daysOverdue <= 60) return "j31_60";
  if (daysOverdue <= 90) return "j61_90";
  return "j90_plus";
}

/**
 * Escalade des relances : on ne relance pas deux fois le même jour et on laisse
 * respirer le client entre deux niveaux.
 *   niveau 1 dès 1 jour de retard
 *   niveau 2 à J+15 de retard, et au moins 8 jours après la relance 1
 *   niveau 3 (mise en demeure) à J+30, et au moins 8 jours après la relance 2
 */
function nextLevel(
  daysOverdue: number,
  lastLevel: number,
  daysSinceLast: number | null
): { level: ReminderLevel | null; reason: string } {
  if (daysOverdue <= 0) return { level: null, reason: "Échéance non atteinte" };
  if (lastLevel >= 3) return { level: null, reason: "Mise en demeure déjà envoyée — passer au contentieux" };
  if (daysSinceLast !== null && daysSinceLast < 8) {
    return { level: null, reason: `Relance ${lastLevel} envoyée il y a ${daysSinceLast} j — attendre` };
  }
  if (lastLevel === 0) return { level: 1, reason: `${daysOverdue} j de retard — première relance` };
  if (lastLevel === 1) {
    return daysOverdue >= 15
      ? { level: 2, reason: `${daysOverdue} j de retard — relance ferme` }
      : { level: null, reason: "Relance 1 envoyée — laisser courir jusqu'à J+15" };
  }
  return daysOverdue >= 30
    ? { level: 3, reason: `${daysOverdue} j de retard — mise en demeure` }
    : { level: null, reason: "Relance 2 envoyée — mise en demeure à J+30" };
}

/**
 * Toutes les factures envoyées et non encaissées, du plus ancien retard au plus
 * récent (500 max). Les brouillons ne comptent pas : ils ne sont pas encore une
 * créance ; les avoirs et les factures annulées non plus.
 */
export async function getReceivables(workspaceOverride?: string, limit = 500): Promise<Receivable[]> {
  const ws = workspaceOverride ?? (await getWorkspace());
  const s = (await scopedSupa());
  const today = todayParis();

  const invoices = unwrap<any[]>(
    await s
      .from("invoices")
      .select(
        "id, invoice_number, company_id, client_id, issue_date, due_date, total_ht, total_ttc, client_name, kind, companies(name), clients(name, email, contact_name, payment_terms_days)"
      )
      .eq("workspace", ws)
      .eq("status", "Envoyee")
      .eq("kind", "facture")
      .order("due_date", { ascending: true, nullsFirst: false })
      .limit(Math.max(1, Math.min(2000, limit))),
    "receivables"
  );
  // Relances des seules factures retenues (pas tout l'historique de l'espace).
  const reminders =
    invoices.length === 0
      ? []
      : unwrap<ReminderRow[]>(
          await s
            .from("invoice_reminders")
            .select("*")
            .eq("workspace", ws)
            .in("invoice_id", invoices.map((i) => i.id))
            .order("sent_at", { ascending: true }),
          "reminders"
        );

  const byInvoice = new Map<string, ReminderRow[]>();
  for (const r of reminders) {
    const list = byInvoice.get(r.invoice_id) ?? [];
    list.push(r);
    byInvoice.set(r.invoice_id, list);
  }

  return invoices
    .map((inv) => {
      const list = byInvoice.get(inv.id) ?? [];
      const lastLevel = list.reduce((max, r) => Math.max(max, r.level ?? 0), 0);
      const last = list.length > 0 ? list[list.length - 1] : null;
      const lastAt = last?.sent_at ?? null;
      // sent_at est un timestamptz : le tronquer en UTC décalerait d'un jour
      // toute relance envoyée entre minuit et 2 h heure de Paris.
      const lastParisDate = parisDateOf(lastAt);
      const daysSinceLast = lastParisDate ? daysBetween(lastParisDate, today) : null;

      // Une facture envoyée sans échéance n'est pas une facture sans dette :
      // on reconstitue l'échéance depuis le délai contractuel du client (plafonné
      // à 30 j), sinon 25 000 € d'impayé de trois mois disparaîtraient de la
      // balance âgée.
      const terms = Math.min(MAX_PAYMENT_TERMS_DAYS, inv.clients?.payment_terms_days ?? MAX_PAYMENT_TERMS_DAYS);
      const effectiveDue = inv.due_date ?? (inv.issue_date ? addDays(inv.issue_date, terms) : null);
      const daysOverdue = effectiveDue ? daysBetween(effectiveDue, today) : 0;
      const next = nextLevel(daysOverdue, lastLevel, daysSinceLast);

      return {
        invoice_id: inv.id,
        invoice_number: inv.invoice_number,
        company_id: inv.company_id,
        company_name: inv.companies?.name ?? "",
        client_id: inv.client_id,
        client_name: inv.clients?.name ?? inv.client_name ?? "Client",
        client_email: inv.clients?.email ?? null,
        client_contact: inv.clients?.contact_name ?? null,
        payment_terms_days: inv.clients?.payment_terms_days ?? 30,
        issue_date: inv.issue_date,
        due_date: inv.due_date,
        effective_due_date: effectiveDue,
        due_date_inferred: !inv.due_date && Boolean(effectiveDue),
        total_ht: inv.total_ht ?? 0,
        total_ttc: inv.total_ttc ?? 0,
        days_overdue: daysOverdue,
        bucket: bucketOf(daysOverdue),
        reminders: list,
        last_reminder_level: lastLevel,
        last_reminder_at: lastAt,
        next_level: next.level,
        next_level_reason: next.reason,
      } as Receivable;
    })
    .sort((a, b) => b.days_overdue - a.days_overdue || b.total_ttc - a.total_ttc);
}

export function summarize(rows: Receivable[]): ReceivablesSummary {
  const overdue = rows.filter((r) => r.days_overdue > 0);
  const buckets = (Object.keys(AGING_LABELS) as AgingBucket[]).map((bucket) => {
    const inBucket = rows.filter((r) => r.bucket === bucket);
    return {
      bucket,
      label: AGING_LABELS[bucket],
      amount: inBucket.reduce((sum, r) => sum + r.total_ttc, 0),
      count: inBucket.length,
    };
  });

  // Pondération sur la valeur ABSOLUE : un avoir enregistré en « Envoyée »
  // annulerait sinon le dénominateur et ramènerait le retard moyen à 0 jour
  // alors que des factures sont bel et bien échues.
  const weighted = overdue.reduce((sum, r) => sum + r.days_overdue * Math.abs(r.total_ttc), 0);
  const weightBase = overdue.reduce((sum, r) => sum + Math.abs(r.total_ttc), 0);
  const overdueAmount = overdue.reduce((sum, r) => sum + r.total_ttc, 0);
  const averageDelay =
    weightBase > 0
      ? weighted / weightBase
      : overdue.length > 0
        ? overdue.reduce((sum, r) => sum + r.days_overdue, 0) / overdue.length
        : 0;

  return {
    total_open: rows.reduce((sum, r) => sum + r.total_ttc, 0),
    total_overdue: overdueAmount,
    count_open: rows.length,
    count_overdue: overdue.length,
    buckets,
    average_delay: averageDelay,
    to_relaunch: rows.filter((r) => r.next_level !== null).length,
  };
}

export type ClientTerms = {
  id: string;
  name: string;
  email: string | null;
  contact_name: string | null;
  payment_terms_days: number;
  open_amount: number;
  overdue_amount: number;
};

/** Clients + délai contractuel + encours, pour la table de paramétrage. */
export async function getClientTerms(rows: Receivable[]): Promise<ClientTerms[]> {
  const ws = await getWorkspace();
  const clients = unwrap<any[]>(
    await (await scopedSupa()).from("clients").select("id, name, email, contact_name, payment_terms_days").eq("workspace", ws),
    "client terms"
  );

  return clients
    .map((c) => {
      const mine = rows.filter((r) => r.client_id === c.id);
      return {
        id: c.id,
        name: c.name,
        email: c.email ?? null,
        contact_name: c.contact_name ?? null,
        payment_terms_days: c.payment_terms_days ?? 30,
        open_amount: mine.reduce((sum, r) => sum + r.total_ttc, 0),
        overdue_amount: mine.filter((r) => r.days_overdue > 0).reduce((sum, r) => sum + r.total_ttc, 0),
      };
    })
    .sort((a, b) => b.overdue_amount - a.overdue_amount || a.name.localeCompare(b.name));
}

/* ── Modèles de relance ────────────────────────────────────────────────────── */

export type ReminderTemplate = {
  level: ReminderLevel;
  title: string;
  subject: string;
  body: string;
};

function euros(v: number): string {
  return v.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
}

function frDate(iso: string | null): string {
  if (!iso) return "—";
  const [y, m, d] = iso.split("-");
  return d && m && y ? `${d}/${m}/${y}` : iso;
}

/**
 * Texte de relance prêt à envoyer. Le niveau 3 est une mise en demeure : elle
 * mentionne les pénalités de retard et l'indemnité forfaitaire de 40 €, qui
 * sont dues de plein droit entre professionnels.
 */
export function reminderTemplate(r: Receivable, level: ReminderLevel): ReminderTemplate {
  const who = r.client_contact ? `Bonjour ${r.client_contact},` : "Bonjour,";
  const ref = `facture ${r.invoice_number} du ${frDate(r.issue_date)}`;
  const amount = euros(r.total_ttc);
  const due = frDate(r.effective_due_date ?? r.due_date);
  const seller = r.company_name || "Jamal Transport";

  if (level === 1) {
    return {
      level,
      title: "Relance 1 — rappel courtois",
      subject: `Rappel — ${ref} (${amount})`,
      body: [
        who,
        "",
        `Sauf erreur de notre part, la ${ref} d'un montant de ${amount} TTC, échue le ${due}, ne nous est pas encore parvenue.`,
        "",
        "Il s'agit très probablement d'un simple oubli. Nous vous remercions de bien vouloir procéder au règlement, ou de nous indiquer la date de paiement prévue.",
        "",
        "Si le règlement a été effectué entre-temps, merci de ne pas tenir compte de ce message.",
        "",
        "Bien cordialement,",
        seller,
      ].join("\n"),
    };
  }

  if (level === 2) {
    return {
      level,
      title: "Relance 2 — relance ferme",
      subject: `Deuxième relance — ${ref} impayée (${amount})`,
      body: [
        who,
        "",
        `Malgré notre premier rappel, la ${ref} d'un montant de ${amount} TTC, échue le ${due}, demeure impayée à ce jour, soit ${r.days_overdue} jours de retard.`,
        "",
        "Nous vous demandons de bien vouloir régulariser cette situation sous 8 jours.",
        "",
        "Nous restons à votre disposition pour convenir d'un échéancier si une difficulté ponctuelle le justifie. À défaut de règlement ou de réponse de votre part dans ce délai, nous serons contraints d'engager une procédure de recouvrement.",
        "",
        "Bien cordialement,",
        seller,
      ].join("\n"),
    };
  }

  return {
    level,
    title: "Relance 3 — mise en demeure",
    subject: `MISE EN DEMEURE — ${ref} (${amount})`,
    body: [
      who,
      "",
      `Nous vous mettons en demeure de régler la ${ref} d'un montant de ${amount} TTC, échue le ${due}, soit ${r.days_overdue} jours de retard, et restée impayée malgré nos relances des dernières semaines.`,
      "",
      `Conformément à l'article L441-10 du Code de commerce, ce retard donne lieu de plein droit à des pénalités de retard ainsi qu'à une indemnité forfaitaire pour frais de recouvrement de ${euros(RECOVERY_FEE)}.`,
      "",
      "À défaut de règlement intégral sous 8 jours à compter de la réception de la présente, le dossier sera transmis à notre conseil pour recouvrement judiciaire, sans nouvel avis.",
      "",
      "Nous vous invitons vivement à régulariser avant cette échéance.",
      "",
      seller,
    ].join("\n"),
  };
}
