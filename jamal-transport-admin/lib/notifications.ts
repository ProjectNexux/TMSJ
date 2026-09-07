/**
 * lib/notifications.ts — centre de notifications : un seul endroit où l'on voit
 * tout ce qui demande une action, quel que soit le module d'origine.
 *
 * Le principe repris de Pikka : chaque module sait détecter ses propres
 * anomalies, mais l'exploitant ne va pas ouvrir huit écrans chaque matin. On
 * agrège donc les signaux en un flux unique, trié par gravité.
 *
 * Chaque notification porte une CLÉ STABLE (`alert_key`) construite sur
 * l'ENTITÉ concernée et l'état qui déclenche l'alerte : `licence:<id>:<date>`,
 * `relance:<facture>:<niveau>`, `tournee-sans-chauffeur:<id>`. Marquer comme
 * lu enregistre cette clé dans `notification_reads`. Si l'état change
 * (renouvellement, palier de relance suivant, mois clos), la clé change et
 * l'alerte réapparaît — impossible de masquer définitivement un problème qui
 * évolue. En revanche la clé n'embarque JAMAIS un compteur ni la date du
 * jour : les anciennes clés `tournees-non-affectees:<n>:<aujourd'hui>`
 * ressuscitaient chaque matin la même alerte déjà lue.
 */

import { randomUUID } from "node:crypto";
import { cache } from "react";
import { MAX_ROWS, supa, unwrap } from "@/lib/db";
import { scopedSupa } from "@/lib/scope";
import { getWorkspace } from "@/lib/workspace";
import { getCurrentUser } from "@/lib/session";
import { addDaysIso, currentPeriod, monthsBefore, nextPeriodStart, todayParis } from "@/lib/format";
import { getCompliance } from "@/lib/conformite";
import { getReceivables } from "@/lib/recouvrement";
import { getOpenViolations } from "@/lib/rse";
import { RULE_LABELS } from "@/lib/driving-time";

/**
 * Versions mises en cache pour la durée de la requête : le tableau de bord
 * appelle ces loaders directement ET via getNotifications ; sans cache ils
 * s'exécutaient deux fois par page.
 */
export const cachedOpenViolations = cache((ws: string) => getOpenViolations(ws));
export const cachedReceivables = cache((ws: string) => getReceivables(ws));

/** Nombre maximal d'alertes détaillées par famille (tournées sans chauffeur…). */
const DETAIL_LIMIT = 15;

export type NotificationLevel = "danger" | "warning" | "info";

export type Notification = {
  alert_key: string;
  level: NotificationLevel;
  domain: "Conformité" | "Flotte" | "Social" | "Finance" | "Exploitation";
  title: string;
  detail: string;
  href: string;
  read: boolean;
};

const LEVEL_ORDER: Record<NotificationLevel, number> = { danger: 0, warning: 1, info: 2 };

export type NotificationFeed = {
  items: Notification[];
  unread: number;
  danger: number;
};

export async function getNotifications(workspaceOverride?: string): Promise<NotificationFeed> {
  // Sans cookie de session (tâche planifiée), on passe l'espace explicitement
  // et l'état « lu » n'a pas de sens : tout est considéré non lu.
  const ws = workspaceOverride ?? (await getWorkspace());
  // Avec session : lectures limitées au périmètre du compte. Le cron passe
  // l'espace en override et n'a PAS de session : il garde le client brut.
  const s = workspaceOverride ? supa() : await scopedSupa();
  const today = todayParis();
  const user = workspaceOverride ? null : await getCurrentUser();

  // Tournées à venir : horizon de 6 mois (au-delà, rien n'est affecté et ce
  // n'est pas encore une anomalie). Facturation : 3 mois glissants — bornée au
  // 1er du mois courant, la facturation du mois écoulé disparaissait du flux le
  // 1er au matin, exactement quand il faut la faire.
  const horizon = addDaysIso(today, 183);
  const period = currentPeriod();
  const billingPeriods = [monthsBefore(today, 3), monthsBefore(today, 2), monthsBefore(today, 1), `${period}-01`].map((d) => d.slice(0, 7));
  // `any` assumé : les types du query builder Supabase sont trop profonds pour
  // être passés en générique (TS2589), même modèle que `count()` de queries.ts.
  const upcoming = (q: any) =>
    q.eq("workspace", ws).in("status", ["Planifiee", "En cours"]).gte("scheduled_date", today).lte("scheduled_date", horizon).is("contractor_id", null);
  const countQ = async (q: any, context: string): Promise<number> => {
    const { count, error } = await q;
    if (error) throw new Error(`Supabase [${context}]: ${error.message}`);
    return count ?? 0;
  };
  const doneUnbilled = (p: string) =>
    s
      .from("tournees")
      .select("id", { count: "exact", head: true })
      .eq("workspace", ws)
      .eq("status", "Terminee")
      .is("billed_invoice_id", null)
      .not("client_id", "is", null)
      .gte("scheduled_date", `${p}-01`)
      .lt("scheduled_date", nextPeriodStart(p));

  const [compliance, receivables, violations, readsRes, noDriverRes, noDriverCount, noVehicleRes, noVehicleCount, noClientRes, noClientCount, ...toBillCounts] =
    await Promise.all([
      getCompliance(ws),
      cachedReceivables(ws),
      cachedOpenViolations(ws),
      // Les lectures les plus récentes seulement : une clé lue il y a plus de
      // MAX_ROWS lectures redevient visible (purge : voir markAllRead).
      s
        .from("notification_reads")
        .select("alert_key")
        .eq("workspace", ws)
        .eq("user_email", user?.email ?? "")
        .order("read_at", { ascending: false })
        .limit(MAX_ROWS - 1),
      upcoming(s.from("tournees").select("id, reference, scheduled_date")).is("driver_id", null).order("scheduled_date").limit(DETAIL_LIMIT),
      countQ(upcoming(s.from("tournees").select("id", { count: "exact", head: true })).is("driver_id", null), "count sans chauffeur"),
      upcoming(s.from("tournees").select("id, reference, scheduled_date")).is("vehicle_id", null).order("scheduled_date").limit(DETAIL_LIMIT),
      countQ(upcoming(s.from("tournees").select("id", { count: "exact", head: true })).is("vehicle_id", null), "count sans véhicule"),
      s
        .from("tournees")
        .select("id, reference, scheduled_date")
        .eq("workspace", ws)
        .eq("status", "Terminee")
        .is("client_id", null)
        .is("contractor_id", null)
        .gte("scheduled_date", `${billingPeriods[0]}-01`)
        .order("scheduled_date", { ascending: false })
        .limit(DETAIL_LIMIT),
      countQ(
        s
          .from("tournees")
          .select("id", { count: "exact", head: true })
          .eq("workspace", ws)
          .eq("status", "Terminee")
          .is("client_id", null)
          .is("contractor_id", null)
          .gte("scheduled_date", `${billingPeriods[0]}-01`),
        "count sans client"
      ),
      ...billingPeriods.map((p) => countQ(doneUnbilled(p), `count à facturer ${p}`)),
    ]);

  const read = new Set((unwrap<{ alert_key: string }[]>(readsRes, "notification reads") ?? []).map((r) => r.alert_key));
  const noDriver = unwrap<{ id: string; reference: string; scheduled_date: string }[]>(noDriverRes, "tournées sans chauffeur");
  const noVehicle = unwrap<{ id: string; reference: string; scheduled_date: string }[]>(noVehicleRes, "tournées sans véhicule");
  const noClient = unwrap<{ id: string; reference: string; scheduled_date: string }[]>(noClientRes, "tournées sans client");
  const items: Notification[] = [];

  const push = (n: Omit<Notification, "read">) => items.push({ ...n, read: read.has(n.alert_key) });

  // ── Conformité ────────────────────────────────────────────────────────────
  for (const l of compliance.licences) {
    if (l.status === "Expire" || l.status === "A renouveler" || l.status === "Manquant") {
      push({
        alert_key: `licence:${l.id}:${l.expires_on ?? "none"}`,
        level: l.status === "Expire" || l.status === "Manquant" ? "danger" : "warning",
        domain: "Conformité",
        title: `Licence ${l.kind} · ${l.company_name}`,
        detail:
          l.status === "Manquant"
            ? "Aucune date de validité renseignée"
            : `${l.licence_number} — ${l.status.toLowerCase()} (${l.expires_on})`,
        href: "/conformite",
      });
    }
  }

  // La couverture est un fait de SOCIÉTÉ, pas de licence : une société qui
  // détient deux titres (marchandises + commissionnaire) ne doit pas générer
  // deux fois la même alerte.
  for (const g of compliance.gaps) {
    if (g.without_copy > 0) {
      push({
        alert_key: `licence-coverage:${g.company_id}:${g.without_copy}`,
        level: "danger",
        domain: "Conformité",
        title: `${g.without_copy} véhicule(s) sans copie conforme · ${g.company_name}`,
        detail: "Un véhicule sans copie conforme à bord est en infraction en contrôle routier",
        href: "/conformite",
      });
    }
  }

  // Même périmètre que la conformité : un véhicule en maintenance reste « en
  // service » ; une date manquante est signalée (warning) plutôt qu'ignorée.
  for (const v of compliance.vehicles) {
    if (v.status !== "Actif" && v.status !== "Maintenance") continue;
    if (v.inspection_status !== "Valide") {
      push({
        alert_key: `ct:${v.id}:${v.next_inspection ?? "none"}`,
        level: v.inspection_status === "Expire" ? "danger" : "warning",
        domain: "Flotte",
        title: `Contrôle technique · ${v.plate}`,
        detail: v.inspection_status === "Manquant" ? "Échéance non renseignée" : `Échéance ${v.next_inspection}`,
        href: "/vehicules",
      });
    }
    if (v.insurance_status !== "Valide") {
      push({
        alert_key: `assurance:${v.id}:${v.insurance_due_date ?? "none"}`,
        level: v.insurance_status === "Expire" ? "danger" : "warning",
        domain: "Flotte",
        title: `Assurance · ${v.plate}`,
        detail: v.insurance_status === "Manquant" ? "Échéance non renseignée" : `Échéance ${v.insurance_due_date}`,
        href: "/vehicules",
      });
    }
  }

  for (const c of compliance.contractors) {
    if (c.status === "Inactif") continue;
    if (c.vigilance_status === "Expire" || c.vigilance_status === "Manquant") {
      push({
        alert_key: `vigilance:${c.contractor_id}:${c.vigilance_expires_on ?? "none"}`,
        level: "danger",
        domain: "Conformité",
        title: `Attestation de vigilance · ${c.contractor_name}`,
        detail:
          c.exposed_tournees > 0
            ? `${c.exposed_tournees} tournée(s) à venir confiée(s) sans vigilance valide — responsabilité solidaire engagée`
            : "Attestation URSSAF absente ou expirée",
        href: "/conformite",
      });
    } else if (c.vigilance_status === "A renouveler") {
      push({
        alert_key: `vigilance:${c.contractor_id}:${c.vigilance_expires_on ?? "none"}`,
        level: "warning",
        domain: "Conformité",
        title: `Vigilance à renouveler · ${c.contractor_name}`,
        detail: `Valide jusqu'au ${c.vigilance_expires_on} — à réclamer maintenant`,
        href: "/conformite",
      });
    }
  }

  for (const d of compliance.drivers) {
    // « Manquant » compte : une FIMO jamais déposée est aussi bloquante qu'une
    // FIMO périmée, et c'est le cas d'un chauffeur dont le dossier est vide.
    if (d.worst !== "Expire" && d.worst !== "Manquant" && d.worst !== "A renouveler") continue;
    const worstItems = d.items.filter((i) => i.status === d.worst).map((i) => i.category);
    push({
      alert_key: `driver-doc:${d.employee_id}:${d.worst}:${worstItems.join(",")}`,
      level: d.worst === "A renouveler" ? "warning" : "danger",
      domain: "Social",
      title: `Pièces conducteur · ${d.employee_name}`,
      detail: `${worstItems.join(", ")} — ${d.worst.toLowerCase()}`,
      href: "/social/dossiers",
    });
  }

  // ── Finance ───────────────────────────────────────────────────────────────
  for (const r of receivables) {
    if (r.next_level === null) continue;
    // Clé par facture ET palier : passer au palier suivant réveille l'alerte,
    // un jour de retard de plus ne la ressuscite pas.
    push({
      alert_key: `relance:${r.invoice_id}:${r.next_level}`,
      level: r.next_level >= 2 ? "danger" : "warning",
      domain: "Finance",
      title: `Relance ${r.next_level} · ${r.invoice_number}`,
      detail: `${r.client_name} — ${r.days_overdue} j de retard, ${r.total_ttc.toFixed(2)} € TTC`,
      href: "/recouvrement",
    });
  }

  // ── Social : temps de conduite ────────────────────────────────────────────
  // Une infraction acquittée sort du flux d'elle-même (getOpenViolations ne
  // renvoie que les non acquittées) ; « marquer lu » ne fait que la masquer.
  for (const v of violations) {
    push({
      alert_key: `rse:${v.id}`,
      level: v.severity,
      domain: "Social",
      title: `${RULE_LABELS[v.rule] ?? v.rule} · ${v.driver_name}`,
      detail: `${v.reference_date} — ${v.detail ?? ""}`,
      href: "/social/temps-conduite",
    });
  }

  // ── Exploitation ──────────────────────────────────────────────────────────
  // Une alerte PAR TOURNÉE (clé stable = son id) : lue, elle reste lue jusqu'à
  // l'affectation ; une nouvelle tournée non affectée fait une nouvelle alerte.
  // Au-delà de DETAIL_LIMIT, une ligne de synthèse (clé stable elle aussi).
  const perTournee = (
    rows: { id: string; reference: string; scheduled_date: string }[],
    total: number,
    prefix: string,
    label: string,
    href: string
  ) => {
    for (const t of rows) {
      push({
        alert_key: `${prefix}:${t.id}`,
        level: "warning",
        domain: "Exploitation",
        title: `${label} · ${t.reference}`,
        detail: `Tournée du ${t.scheduled_date}`,
        href,
      });
    }
    if (total > rows.length) {
      push({
        alert_key: `${prefix}:suite`,
        level: "warning",
        domain: "Exploitation",
        title: `${label} · ${total - rows.length} autre(s) tournée(s)`,
        detail: `${total} tournée(s) à venir concernée(s) au total`,
        href,
      });
    }
  };
  perTournee(noDriver, noDriverCount, "tournee-sans-chauffeur", "Sans chauffeur", "/planning");
  perTournee(noVehicle, noVehicleCount, "tournee-sans-vehicule", "Sans véhicule", "/planning");

  // Une alerte PAR MOIS : la préfacturation travaille période par période, un
  // compteur global renverrait vers un écran qui n'en montre qu'une partie.
  // Clé = période + état (mois clos ou non) : le passage au mois suivant
  // réveille l'alerte, le compteur n'y figure pas.
  billingPeriods.forEach((p, i) => {
    const count = toBillCounts[i] ?? 0;
    if (count === 0) return;
    const isPast = p < period;
    push({
      alert_key: `a-facturer:${p}:${isPast ? "clos" : "ouvert"}`,
      level: isPast ? "warning" : "info",
      domain: "Finance",
      title: `${count} tournée(s) terminée(s) non facturée(s) · ${p}`,
      detail: isPast
        ? "Mois clos : ces tournées auraient dû être facturées"
        : "À passer en préfacturation pour générer les factures du mois",
      href: `/facturation/prefacturation?period=${p}`,
    });
  });

  for (const t of noClient) {
    push({
      alert_key: `sans-client:${t.id}`,
      level: "warning",
      domain: "Finance",
      title: `Tournée terminée sans client · ${t.reference}`,
      detail: `${t.scheduled_date} — ce chiffre d'affaires ne pourra pas être facturé tant que le client n'est pas rattaché`,
      href: "/tournees",
    });
  }
  if (noClientCount > noClient.length) {
    push({
      alert_key: "sans-client:suite",
      level: "warning",
      domain: "Finance",
      title: `${noClientCount - noClient.length} autre(s) tournée(s) terminée(s) sans client`,
      detail: `${noClientCount} tournée(s) sans client sur les 3 derniers mois`,
      href: "/tournees",
    });
  }

  // Les alertes finance ne sont visibles que par les gérants (compteurs inclus).
  const visible = user && !user.can_see_finance ? items.filter((i) => i.domain !== "Finance") : items;

  visible.sort(
    (a, b) =>
      Number(a.read) - Number(b.read) ||
      LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] ||
      a.domain.localeCompare(b.domain) ||
      a.title.localeCompare(b.title)
  );

  return {
    items: visible,
    unread: visible.filter((i) => !i.read).length,
    danger: visible.filter((i) => i.level === "danger" && !i.read).length,
  };
}

/** Marque une notification comme lue pour l'utilisateur courant. */
export async function markNotificationRead(alertKey: string): Promise<void> {
  const ws = await getWorkspace();
  const user = await getCurrentUser();
  if (!user?.email) throw new Error("Non authentifié.");
  if (!alertKey || alertKey.length > 300) throw new Error("Clé de notification invalide.");

  const { error } = await supa()
    .from("notification_reads")
    .upsert(
      { id: randomUUID(), workspace: ws, user_email: user.email, alert_key: alertKey },
      { onConflict: "workspace,user_email,alert_key", ignoreDuplicates: true }
    );
  if (error) throw new Error(`Supabase [notification_reads]: ${error.message}`);
}

/**
 * Remet tout le flux à zéro pour l'utilisateur courant. Écrit par lots de 200
 * (aucune troncature à 500 comme avant) et purge au passage les lectures de
 * plus de 180 jours : leurs alertes ont changé de clé ou disparu depuis.
 */
export async function markAllRead(keys: string[]): Promise<void> {
  const ws = await getWorkspace();
  const user = await getCurrentUser();
  if (!user?.email) throw new Error("Non authentifié.");

  const clean = [...new Set(keys.filter((k) => k && k.length <= 300))];
  if (clean.length === 0) return;

  const db = supa();
  for (let i = 0; i < clean.length; i += 200) {
    const rows = clean
      .slice(i, i + 200)
      .map((k) => ({ id: randomUUID(), workspace: ws, user_email: user.email, alert_key: k }));
    const { error } = await db
      .from("notification_reads")
      .upsert(rows, { onConflict: "workspace,user_email,alert_key", ignoreDuplicates: true });
    if (error) throw new Error(`Supabase [notification_reads]: ${error.message}`);
  }

  const { error: purgeError } = await db
    .from("notification_reads")
    .delete()
    .eq("workspace", ws)
    .eq("user_email", user.email)
    .lt("read_at", new Date(Date.now() - 180 * 86400000).toISOString());
  if (purgeError) throw new Error(`Supabase [notification_reads purge]: ${purgeError.message}`);
}


export type NotificationSettings = {
  email_to: string;
  sms_to: string;
  send_email: boolean;
  send_sms: boolean;
  sms_danger_only: boolean;
  last_dispatch_at: string | null;
};

/** Réglages d'envoi email/SMS de l'espace courant (valeurs vides si jamais réglés). */
export async function getNotificationSettings(): Promise<NotificationSettings> {
  const ws = await getWorkspace();
  const s = supa();
  const [{ data }, { data: last }] = await Promise.all([
    s.from("notification_settings").select("*").eq("workspace", ws).maybeSingle(),
    s.from("notification_dispatches").select("sent_at").eq("workspace", ws).order("sent_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  return {
    email_to: data?.email_to ?? "",
    sms_to: data?.sms_to ?? "",
    send_email: Boolean(data?.send_email),
    send_sms: Boolean(data?.send_sms),
    sms_danger_only: data?.sms_danger_only ?? true,
    last_dispatch_at: last?.sent_at ?? null,
  };
}
