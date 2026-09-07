/**
 * lib/invoices.ts — facturation + préfacturation.
 *
 * La chaîne logique (modèle Pikka, réécrit) :
 *   Tournée terminée (avec client) ou mission livrée hors tournée
 *   → préfacturation (groupée par client + société)
 *   → génération d'un BROUILLON (sans numéro) par client, 1 ligne par tournée
 *     ou mission — en une transaction SQL (`create_invoice`), qui marque en
 *     même temps la tournée facturée (billed_invoice_id) et la mission
 *     `billing_status = Facturee`
 *   → passage « Envoyée » = émission : numéro + date d'émission + échéance
 *     (`issue_invoice`, transactionnel)
 *   → « Encaisser » : Envoyée → Payée + encaissement réel en trésorerie +
 *     écriture Recette en comptabilité (`mark_invoice_paid`, transactionnel)
 *   → une facture émise ne s'annule que par AVOIR (`create_credit_note`).
 *
 * Cycle des statuts : Brouillon → Envoyee | Annulee ; Envoyee → Payee (via
 * encaissement) ; Envoyee | Payee → Annulee UNIQUEMENT via un avoir ;
 * Payee et Annulee sont terminaux.
 */

import { randomUUID } from "node:crypto";
import { unwrap } from "@/lib/db";
import { scopedSupa } from "@/lib/scope";
import { getWorkspace } from "@/lib/workspace";
import { tourneeRevenue } from "@/lib/tournees";
import { nextPeriodStart, todayParis } from "@/lib/format";

/** Plafond légal du délai de paiement en transport de marchandises (art. L441-11 C. com.). */
export const MAX_PAYMENT_TERMS_DAYS = 30;

export type InvoiceKind = "facture" | "avoir";

export type InvoiceRow = {
  id: string;
  /** null tant que la facture est un brouillon (numéro attribué à l'émission). */
  invoice_number: string | null;
  status: string;
  kind: InvoiceKind;
  issue_date: string;
  due_date: string | null;
  period: string | null;
  tva_rate: number;
  total_ht: number;
  total_tva: number;
  total_ttc: number;
  company_id: string;
  client_id: string | null;
  client_name: string | null;
  seller_name: string | null;
  company_name: string;
  lines_count: number;
  /** Avoir : facture d'origine. Facture annulée par avoir : l'avoir. */
  credit_of_invoice_id: string | null;
  credited_by_invoice_id: string | null;
  paid_at: string | null;
  paid_account_id: string | null;
};

export type InvoiceLine = {
  id: string;
  label: string;
  quantity: number;
  unit_price: number;
  total_ht: number;
  tournee_id: string | null;
  mission_id: string | null;
  position: number;
};

export type InvoiceDetail = InvoiceRow & {
  seller_address: string | null;
  seller_siret: string | null;
  seller_vat: string | null;
  seller_iban: string | null;
  seller_legal_form: string | null;
  seller_capital: string | null;
  seller_rcs: string | null;
  seller_vat_regime: string | null;
  client_address: string | null;
  client_siret: string | null;
  client_vat: string | null;
  notes: string | null;
  lines: InvoiceLine[];
  /** Numéro de la facture d'origine (avoir) ou de l'avoir (facture annulée). */
  related_invoice_number: string | null;
};

export type InvoiceSettings = {
  id: string;
  company_id: string;
  legal_name: string;
  address: string | null;
  siret: string | null;
  vat_number: string | null;
  iban: string | null;
  prefix: string;
  tva_rate: number;
  legal_form: string | null;
  capital: string | null;
  rcs: string | null;
  vat_regime: "encaissements" | "debits";
  company_name: string;
};

/** Libellé affiché à la place d'un numéro absent. */
export function invoiceLabel(inv: { invoice_number: string | null; kind?: InvoiceKind }): string {
  if (!inv.invoice_number) return "Brouillon";
  return inv.invoice_number;
}

/** Soustrait N mois à une date yyyy-mm-dd (arithmétique UTC). */
function monthsAgo(isoDate: string, months: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.toISOString().slice(0, 10);
}

/**
 * Liste des factures. Fenêtre par défaut : 12 derniers mois (date d'émission),
 * 500 lignes maximum — l'écran de facturation n'a pas vocation à charger
 * tout l'historique.
 */
export async function getInvoices(opts: { since?: string; limit?: number } = {}): Promise<InvoiceRow[]> {
  const ws = await getWorkspace();
  const since = opts.since ?? monthsAgo(todayParis(), 12);
  const limit = Math.max(1, Math.min(2000, opts.limit ?? 500));
  const rows = unwrap<any[]>(
    await (await scopedSupa())
      .from("invoices")
      .select("*, companies(name), invoice_lines(id)")
      .eq("workspace", ws)
      .gte("issue_date", since)
      .order("issue_date", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(limit),
    "invoices"
  );

  return rows.map(({ companies: c, invoice_lines: lines, ...inv }) => ({
    ...inv,
    kind: inv.kind ?? "facture",
    company_name: c?.name ?? "",
    lines_count: lines?.length ?? 0,
  })) as InvoiceRow[];
}

export async function getInvoiceById(id: string): Promise<InvoiceDetail | null> {
  const ws = await getWorkspace();
  const s = await scopedSupa();
  const { data } = await s
    .from("invoices")
    .select("*, companies(name), invoice_lines(*)")
    .eq("workspace", ws)
    .eq("id", id)
    .maybeSingle();
  if (!data) return null;

  const { companies: c, invoice_lines: lines, ...inv } = data as any;
  // Numéro de la pièce liée (facture d'origine d'un avoir, ou avoir d'une
  // facture annulée) pour l'afficher sur la facture.
  const relatedId = inv.credit_of_invoice_id ?? inv.credited_by_invoice_id ?? null;
  let relatedNumber: string | null = null;
  if (relatedId) {
    const { data: related } = await s.from("invoices").select("invoice_number").eq("id", relatedId).eq("workspace", ws).maybeSingle();
    relatedNumber = related?.invoice_number ?? null;
  }
  return {
    ...inv,
    kind: inv.kind ?? "facture",
    company_name: c?.name ?? "",
    lines_count: lines?.length ?? 0,
    lines: (lines ?? []).sort((a: InvoiceLine, b: InvoiceLine) => a.position - b.position),
    related_invoice_number: relatedNumber,
  };
}

export type InvoiceTotals = {
  count: number;
  total_ttc: number;
  /** TTC réellement facturé : Envoyée + Payée, avoirs déduits (ni brouillons ni annulées). */
  invoiced_ttc: number;
  paid_ttc: number;
  /** Factures envoyées non encaissées (hors avoirs). */
  pending_ttc: number;
  drafts: number;
  credit_notes: number;
};

export function invoiceTotals(invoices: InvoiceRow[]): InvoiceTotals {
  const valid = invoices.filter((i) => i.status !== "Annulee");
  const factures = valid.filter((i) => i.kind !== "avoir");
  return {
    count: valid.length,
    total_ttc: valid.reduce((sum, i) => sum + i.total_ttc, 0),
    invoiced_ttc: valid.filter((i) => i.status !== "Brouillon").reduce((sum, i) => sum + i.total_ttc, 0),
    paid_ttc: factures.filter((i) => i.status === "Payee").reduce((sum, i) => sum + i.total_ttc, 0),
    pending_ttc: factures.filter((i) => i.status === "Envoyee").reduce((sum, i) => sum + i.total_ttc, 0),
    drafts: factures.filter((i) => i.status === "Brouillon").length,
    credit_notes: valid.filter((i) => i.kind === "avoir").length,
  };
}

export async function getInvoiceSettings(): Promise<InvoiceSettings[]> {
  const ws = await getWorkspace();
  const rows = unwrap<any[]>(
    await (await scopedSupa()).from("invoice_settings").select("*, companies(name)").eq("workspace", ws),
    "invoice settings"
  );
  return rows
    .map(({ companies: c, ...s }) => ({ ...s, vat_regime: s.vat_regime ?? "encaissements", company_name: c?.name ?? "" }))
    .sort((a, b) => a.company_name.localeCompare(b.company_name)) as InvoiceSettings[];
}

/* ── Surcharge gazole ─────────────────────────────────────────────────────── */

/** `fuel_part` d'un `price_breakdown` JSON de mission — 0 si absent ou illisible. */
export function fuelPartOf(breakdown: unknown): number {
  if (typeof breakdown !== "string" || !breakdown) return 0;
  try {
    const parsed = JSON.parse(breakdown) as { fuel_part?: unknown };
    const v = Number(parsed?.fuel_part ?? 0);
    return Number.isFinite(v) && v > 0 ? v : 0;
  } catch {
    // Ancien format ou texte libre : pas de part gazole identifiable.
    return 0;
  }
}

/**
 * Part « surcharge gazole indexée » d'une facture (art. L3222-2 C. transports),
 * à mentionner séparément : somme des `surcharge_fuel` des tournées + des
 * `fuel_part` des missions référencées par ses lignes. Un avoir reprend en
 * négatif celle de sa facture d'origine.
 */
export async function getInvoiceFuelSurcharge(invoice: InvoiceDetail): Promise<number> {
  const ws = await getWorkspace();
  const s = await scopedSupa();
  let lines = invoice.lines;
  let sign = 1;
  if (invoice.kind === "avoir") {
    if (!invoice.credit_of_invoice_id) return 0;
    lines = unwrap<InvoiceLine[]>(
      await s.from("invoice_lines").select("*").eq("invoice_id", invoice.credit_of_invoice_id),
      "origin lines"
    );
    sign = -1;
  }
  const tourneeIds = [...new Set(lines.map((l) => l.tournee_id).filter((v): v is string => Boolean(v)))];
  const missionIds = [...new Set(lines.map((l) => l.mission_id).filter((v): v is string => Boolean(v)))];
  if (tourneeIds.length + missionIds.length === 0) return 0;

  const [tournees, missions] = await Promise.all([
    tourneeIds.length
      ? (async () => unwrap<any[]>(await s.from("tournees").select("id, surcharge_fuel").eq("workspace", ws).in("id", tourneeIds), "fuel tournees"))()
      : Promise.resolve([] as any[]),
    missionIds.length
      ? (async () => unwrap<any[]>(await s.from("missions").select("id, price_breakdown").eq("workspace", ws).in("id", missionIds), "fuel missions"))()
      : Promise.resolve([] as any[]),
  ]);
  const total =
    tournees.reduce((sum, t) => sum + Number(t.surcharge_fuel ?? 0), 0) +
    missions.reduce((sum, m) => sum + fuelPartOf(m.price_breakdown), 0);
  return sign * Math.round(total * 100) / 100;
}

/* ── Préfacturation ───────────────────────────────────────────────────────── */

/** Mission d'une tournée facturée « aux missions » : une ligne par mission. */
export type BillableTourneeMission = {
  id: string;
  reference: string;
  label: string;
  scheduled_date: string;
  /** Référence de commande du client, si la mission en porte une. */
  order_ref: string | null;
  price: number;
};

export type BillableTournee = {
  id: string;
  reference: string;
  name: string;
  scheduled_date: string;
  company_id: string;
  client_id: string;
  client_name: string;
  billing_mode: "forfait" | "missions";
  surcharge_fuel: number;
  other_revenue: number;
  /** Renseigné en mode « missions » (missions livrées de la tournée). */
  missions: BillableTourneeMission[];
  revenue_ht: number;
};

/** Mission hors tournée (livrée, avec prix) facturable en direct. */
export type BillableMission = {
  id: string;
  reference: string;
  label: string;
  scheduled_date: string;
  company_id: string;
  client_id: string;
  client_name: string;
  order_ref: string | null;
  revenue_ht: number;
};

export type BillableGroup = {
  client_id: string;
  client_name: string;
  company_id: string;
  tournees: BillableTournee[];
  missions: BillableMission[];
  total_ht: number;
};

/** Réf. commande client d'une mission — colonne posée par l'exploitation (agent B), lue si présente. */
function orderRefOf(m: Record<string, unknown>): string | null {
  const raw = m.client_order_ref ?? m.order_ref ?? null;
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

/**
 * Éléments facturables d'une période (yyyy-mm), groupés par client + société :
 *   • tournées Terminées, rattachées à un client, non encore facturées ;
 *   • missions HORS tournée, Livrées, avec client, prix > 0 et « A facturer »
 *     (les missions d'une tournée suivent la tournée et ne sont pas listées).
 * Les tournées sans client ne sont pas facturables — elles apparaissent dans
 * le compteur `without_client` pour alerter l'exploitant.
 */
/** Plafond d'éléments chargés d'un coup : au-delà, l'écran le signale et on facture client par client. */
export const BILLABLE_LIMIT = 800;

export async function getBillableTournees(
  period: string,
  opts: { clientId?: string; companyId?: string; limit?: number } = {}
): Promise<{
  groups: BillableGroup[];
  without_client: number;
  truncated: boolean;
}> {
  const ws = await getWorkspace();
  const s = await scopedSupa();
  const limit = opts.limit ?? BILLABLE_LIMIT;
  const [rows, missionRows] = await Promise.all([
    (async () => {
      let q = s
        .from("tournees")
        // `*` : la colonne billing_mode (forfait | missions) est posée par
        // l'exploitation ; absente, la tournée est facturée au forfait.
        .select("*, clients(name)")
        .eq("workspace", ws)
        .eq("status", "Terminee")
        .is("billed_invoice_id", null)
        .gte("scheduled_date", `${period}-01`)
        .lt("scheduled_date", nextPeriodStart(period));
      // Génération d'UNE facture : on ne charge que les lignes de ce client.
      if (opts.clientId) q = q.eq("client_id", opts.clientId);
      if (opts.companyId) q = q.eq("company_id", opts.companyId);
      return unwrap<any[]>(await q.order("client_id").order("scheduled_date").limit(limit), "billable tournees");
    })(),
    (async () => {
      let q = s
        .from("missions")
        .select("*, clients(name)")
        .eq("workspace", ws)
        .is("tournee_id", null)
        .eq("status", "Livree")
        .eq("billing_status", "A facturer")
        .not("client_id", "is", null)
        .gt("price", 0)
        .gte("scheduled_date", `${period}-01`)
        .lt("scheduled_date", nextPeriodStart(period));
      if (opts.clientId) q = q.eq("client_id", opts.clientId);
      if (opts.companyId) q = q.eq("company_id", opts.companyId);
      return unwrap<any[]>(await q.order("client_id").order("scheduled_date").limit(limit), "billable missions");
    })(),
  ]);
  const truncated = rows.length >= limit || missionRows.length >= limit;

  const withClient = rows.filter((t) => t.client_id);

  // Tournées facturées « aux missions » : le CA est la somme des missions
  // livrées de la tournée, il faut donc les charger.
  const missionModeIds = withClient.filter((t) => t.billing_mode === "missions").map((t) => t.id);
  const tourneeMissions = new Map<string, BillableTourneeMission[]>();
  if (missionModeIds.length > 0) {
    const tm = unwrap<any[]>(
      await s.from("missions").select("*").eq("workspace", ws).eq("status", "Livree").in("tournee_id", missionModeIds),
      "tournee missions"
    );
    for (const m of tm) {
      const list = tourneeMissions.get(m.tournee_id) ?? [];
      list.push({
        id: m.id,
        reference: m.reference,
        label: `${m.pickup_city ?? "?"} → ${m.delivery_city ?? "?"}`,
        scheduled_date: m.scheduled_date,
        order_ref: orderRefOf(m),
        price: Number(m.price ?? 0),
      });
      tourneeMissions.set(m.tournee_id, list);
    }
  }

  // Clé (client + société) : un client servi par deux sociétés du groupe donne
  // deux factures, avec les bonnes mentions légales pour chacune.
  const groups = new Map<string, BillableGroup>();
  const groupFor = (clientId: string, companyId: string, clientName: string): BillableGroup => {
    const key = `${clientId}::${companyId}`;
    const group: BillableGroup = groups.get(key) ?? {
      client_id: clientId,
      client_name: clientName,
      company_id: companyId,
      tournees: [],
      missions: [],
      total_ht: 0,
    };
    groups.set(key, group);
    return group;
  };

  for (const t of withClient) {
    const mode: "forfait" | "missions" = t.billing_mode === "missions" ? "missions" : "forfait";
    const missions = (tourneeMissions.get(t.id) ?? []).sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date) || a.reference.localeCompare(b.reference));
    const missionsTotal = missions.reduce((sum, m) => sum + m.price, 0);
    const entry: BillableTournee = {
      id: t.id,
      reference: t.reference,
      name: t.name,
      scheduled_date: t.scheduled_date,
      company_id: t.company_id,
      client_id: t.client_id,
      client_name: t.clients?.name ?? "Client inconnu",
      billing_mode: mode,
      surcharge_fuel: Number(t.surcharge_fuel ?? 0),
      other_revenue: Number(t.other_revenue ?? 0),
      missions,
      revenue_ht: tourneeRevenue(t, missionsTotal),
    };
    const group = groupFor(t.client_id, t.company_id, entry.client_name);
    group.tournees.push(entry);
    group.total_ht += entry.revenue_ht;
  }

  for (const m of missionRows) {
    const entry: BillableMission = {
      id: m.id,
      reference: m.reference,
      label: `${m.pickup_city ?? "?"} → ${m.delivery_city ?? "?"}`,
      scheduled_date: m.scheduled_date,
      company_id: m.company_id,
      client_id: m.client_id,
      client_name: m.clients?.name ?? "Client inconnu",
      order_ref: orderRefOf(m),
      revenue_ht: Number(m.price ?? 0),
    };
    const group = groupFor(m.client_id, m.company_id, entry.client_name);
    group.missions.push(entry);
    group.total_ht += entry.revenue_ht;
  }

  return {
    groups: [...groups.values()].sort((a, b) => a.client_name.localeCompare(b.client_name)),
    without_client: rows.length - withClient.length,
    truncated,
  };
}

const round2 = (v: number) => Math.round(v * 100) / 100;

type DraftLine = {
  id: string;
  label: string;
  quantity: number;
  unit_price: number;
  total_ht: number;
  tournee_id: string | null;
  mission_id: string | null;
  position: number;
};

/** Libellé d'une ligne mission : référence · trajet · date · réf. commande client. */
function missionLineLabel(m: { reference: string; label: string; scheduled_date: string; order_ref: string | null }): string {
  const parts = [`Mission ${m.reference}`, m.label, m.scheduled_date];
  if (m.order_ref) parts.push(`Réf. cde ${m.order_ref}`);
  return parts.join(" · ");
}

/**
 * Lignes de facture d'un groupe. Tournée « forfait » = 1 ligne ; tournée
 * « missions » = 1 ligne par mission + surcharge gazole (+ autres recettes) ;
 * mission hors tournée = 1 ligne. Montants arrondis ligne par ligne : le pied
 * de facture doit être la somme exacte du détail.
 */
export function buildInvoiceLines(group: BillableGroup): DraftLine[] {
  const lines: DraftLine[] = [];
  const push = (l: Pick<DraftLine, "label" | "unit_price" | "tournee_id" | "mission_id">) =>
    lines.push({ id: randomUUID(), quantity: 1, total_ht: l.unit_price, position: lines.length, ...l });

  for (const t of group.tournees) {
    if (t.billing_mode === "missions") {
      for (const m of t.missions) {
        push({ label: missionLineLabel(m), unit_price: round2(m.price), tournee_id: t.id, mission_id: m.id });
      }
      if (t.surcharge_fuel > 0) {
        push({ label: `Surcharge gazole indexée · tournée ${t.reference} (art. L3222-2 C. transports)`, unit_price: round2(t.surcharge_fuel), tournee_id: t.id, mission_id: null });
      }
      if (t.other_revenue > 0) {
        push({ label: `Autres prestations · tournée ${t.reference}`, unit_price: round2(t.other_revenue), tournee_id: t.id, mission_id: null });
      }
    } else {
      push({ label: `Tournée ${t.reference} · ${t.name} (${t.scheduled_date})`, unit_price: round2(t.revenue_ht), tournee_id: t.id, mission_id: null });
    }
  }
  for (const m of group.missions) {
    push({ label: missionLineLabel(m), unit_price: round2(m.revenue_ht), tournee_id: null, mission_id: m.id });
  }
  return lines;
}

/**
 * Génère le BROUILLON de facture d'un client (et d'une société) à partir de
 * ses tournées et missions facturables — en une transaction SQL : facture,
 * lignes, marquage des tournées/missions. Si l'une d'elles vient d'être
 * facturée par un autre clic, rien n'est écrit.
 * Le numéro, la date d'émission et l'échéance sont posés à l'émission
 * (passage « Envoyée »), pas ici.
 */
export async function generateInvoiceForClient(period: string, clientId: string, companyId: string): Promise<string> {
  const ws = await getWorkspace();
  const s = await scopedSupa();

  // Facture d'un seul client : on ne charge que ses éléments (une facture peut
  // porter beaucoup de tournées, mais jamais tout un mois de groupe).
  const { groups } = await getBillableTournees(period, { clientId, companyId, limit: 900 });
  const group = groups.find((g) => g.client_id === clientId && g.company_id === companyId);
  if (!group || group.tournees.length + group.missions.length === 0) {
    throw new Error("Aucune tournée ni mission facturable pour ce client.");
  }

  const [{ data: client }, { data: settings }] = await Promise.all([
    s.from("clients").select("*").eq("id", clientId).eq("workspace", ws).maybeSingle(),
    s.from("invoice_settings").select("*").eq("workspace", ws).eq("company_id", group.company_id).maybeSingle(),
  ]);

  if (!settings) {
    throw new Error(
      "Mentions légales manquantes : renseigne les paramètres de facturation de cette société (Facturation → Paramètres)."
    );
  }
  const tvaRate = Number(settings.tva_rate ?? 20);
  const lines = buildInvoiceLines(group);
  if (lines.length === 0) throw new Error("Aucune ligne à facturer (tournée « aux missions » sans mission livrée ?).");
  const totalHt = round2(lines.reduce((sum, l) => sum + l.total_ht, 0));
  const totalTva = Math.round(totalHt * tvaRate) / 100;
  const invoiceId = randomUUID();

  const payload = {
    workspace: ws,
    invoice: {
      id: invoiceId,
      company_id: group.company_id,
      client_id: clientId,
      // Date provisoire (colonne non nulle) : remplacée à l'émission.
      issue_date: todayParis(),
      period,
      tva_rate: tvaRate,
      total_ht: totalHt,
      total_tva: totalTva,
      total_ttc: round2(totalHt + totalTva),
      seller_name: settings.legal_name ?? null,
      seller_address: settings.address ?? null,
      seller_siret: settings.siret ?? null,
      seller_vat: settings.vat_number ?? null,
      seller_iban: settings.iban ?? null,
      seller_legal_form: settings.legal_form ?? null,
      seller_capital: settings.capital ?? null,
      seller_rcs: settings.rcs ?? null,
      seller_vat_regime: settings.vat_regime ?? "encaissements",
      client_name: client?.name ?? group.client_name,
      client_address: client
        ? [client.address, [client.postal_code, client.city].filter(Boolean).join(" ")].filter(Boolean).join(", ")
        : null,
      client_siret: client?.siret ?? null,
      // Colonne `clients.vat_number` posée par l'exploitation : lue si présente.
      client_vat: typeof client?.vat_number === "string" && client.vat_number ? client.vat_number : null,
    },
    lines,
    tournee_ids: group.tournees.map((t) => t.id),
    mission_ids: group.missions.map((m) => m.id),
  };

  const { error } = await s.rpc("create_invoice", { p: payload });
  if (error) {
    if (error.message.includes("DEJA_FACTUREE")) {
      throw new Error("Ces tournées ou missions viennent d'être facturées — recharge la page.");
    }
    throw new Error(`Facture: ${error.message}`);
  }
  return invoiceId;
}
