/**
 * lib/notifications.ts — centre de notifications : un seul endroit où l'on voit
 * tout ce qui demande une action, quel que soit le module d'origine.
 *
 * Le principe repris de Pikka : chaque module sait détecter ses propres
 * anomalies, mais l'exploitant ne va pas ouvrir huit écrans chaque matin. On
 * agrège donc les signaux en un flux unique, trié par gravité.
 *
 * Chaque notification porte une CLÉ STABLE (`alert_key`) qui inclut la donnée
 * déclenchante : `licence:<id>:2027-06-30`. Marquer comme lu enregistre cette
 * clé dans `notification_reads`. Si la date change (renouvellement, nouveau
 * retard), la clé change aussi et l'alerte réapparaît — impossible de masquer
 * définitivement un problème qui évolue.
 */

import { randomUUID } from "node:crypto";
import { supa, unwrap } from "@/lib/db";
import { getWorkspace } from "@/lib/workspace";
import { getCurrentUser } from "@/lib/session";
import { todayParis } from "@/lib/format";
import { getCompliance } from "@/lib/conformite";
import { getReceivables } from "@/lib/recouvrement";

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

export async function getNotifications(): Promise<NotificationFeed> {
  const ws = await getWorkspace();
  const s = supa();
  const today = todayParis();
  const user = await getCurrentUser();

  const [compliance, receivables, readsRes, tourneesRes] = await Promise.all([
    getCompliance(),
    getReceivables(),
    s.from("notification_reads").select("alert_key").eq("workspace", ws).eq("user_email", user?.email ?? ""),
    s
      .from("tournees")
      .select("id, reference, name, scheduled_date, driver_id, vehicle_id, contractor_id, status, billed_invoice_id, client_id")
      .eq("workspace", ws)
      .neq("status", "Annulee")
      // Fenêtre de 3 mois glissants : bornée au 1er du mois courant, la
      // facturation du mois écoulé disparaissait du flux le 1er au matin,
      // exactement quand il faut la faire.
      .gte(
        "scheduled_date",
        new Date(Date.parse(`${today}T00:00:00Z`) - 92 * 86400000).toISOString().slice(0, 10)
      ),
  ]);

  const read = new Set((unwrap<{ alert_key: string }[]>(readsRes, "notification reads") ?? []).map((r) => r.alert_key));
  const tournees = unwrap<any[]>(tourneesRes, "notification tournees");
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

  for (const v of compliance.vehicles) {
    if (v.status !== "Actif") continue;
    if (v.inspection_status === "Expire" || v.inspection_status === "A renouveler") {
      push({
        alert_key: `ct:${v.id}:${v.next_inspection ?? "none"}`,
        level: v.inspection_status === "Expire" ? "danger" : "warning",
        domain: "Flotte",
        title: `Contrôle technique · ${v.plate}`,
        detail: `Échéance ${v.next_inspection ?? "non renseignée"}`,
        href: "/vehicules",
      });
    }
    if (v.insurance_status === "Expire" || v.insurance_status === "A renouveler") {
      push({
        alert_key: `assurance:${v.id}:${v.insurance_due_date ?? "none"}`,
        level: v.insurance_status === "Expire" ? "danger" : "warning",
        domain: "Flotte",
        title: `Assurance · ${v.plate}`,
        detail: `Échéance ${v.insurance_due_date ?? "non renseignée"}`,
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
    push({
      alert_key: `relance:${r.invoice_id}:${r.next_level}:${r.days_overdue}`,
      level: r.next_level >= 2 ? "danger" : "warning",
      domain: "Finance",
      title: `Relance ${r.next_level} · ${r.invoice_number}`,
      detail: `${r.client_name} — ${r.days_overdue} j de retard, ${r.total_ttc.toFixed(2)} € TTC`,
      href: "/recouvrement",
    });
  }

  // ── Exploitation ──────────────────────────────────────────────────────────
  const unassigned = tournees.filter(
    (t) => t.scheduled_date >= today && t.status !== "Terminee" && !t.driver_id && !t.contractor_id
  );
  if (unassigned.length > 0) {
    push({
      alert_key: `tournees-non-affectees:${unassigned.length}:${today}`,
      level: "warning",
      domain: "Exploitation",
      title: `${unassigned.length} tournée(s) à venir sans chauffeur`,
      detail: unassigned
        .slice(0, 3)
        .map((t) => `${t.reference} (${t.scheduled_date})`)
        .join(" · "),
      href: "/planning",
    });
  }

  const noVehicle = tournees.filter(
    (t) => t.scheduled_date >= today && t.status !== "Terminee" && !t.vehicle_id && !t.contractor_id
  );
  if (noVehicle.length > 0) {
    push({
      alert_key: `tournees-sans-vehicule:${noVehicle.length}:${today}`,
      level: "warning",
      domain: "Exploitation",
      title: `${noVehicle.length} tournée(s) à venir sans véhicule`,
      detail: noVehicle
        .slice(0, 3)
        .map((t) => `${t.reference} (${t.scheduled_date})`)
        .join(" · "),
      href: "/planning",
    });
  }

  // Une alerte PAR MOIS : la préfacturation travaille période par période, un
  // compteur global renverrait vers un écran qui n'en montre qu'une partie.
  const toBillByPeriod = new Map<string, number>();
  for (const t of tournees) {
    if (t.status !== "Terminee" || t.billed_invoice_id || !t.client_id) continue;
    const p = String(t.scheduled_date ?? "").slice(0, 7);
    if (p) toBillByPeriod.set(p, (toBillByPeriod.get(p) ?? 0) + 1);
  }
  for (const [p, count] of [...toBillByPeriod.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const isPast = p < today.slice(0, 7);
    push({
      alert_key: `a-facturer:${p}:${count}`,
      level: isPast ? "warning" : "info",
      domain: "Finance",
      title: `${count} tournée(s) terminée(s) non facturée(s) · ${p}`,
      detail: isPast
        ? "Mois clos : ces tournées auraient dû être facturées"
        : "À passer en préfacturation pour générer les factures du mois",
      href: `/facturation/prefacturation?period=${p}`,
    });
  }

  const noClient = tournees.filter((t) => t.status === "Terminee" && !t.client_id && !t.contractor_id);
  if (noClient.length > 0) {
    push({
      alert_key: `sans-client:${noClient.length}:${today.slice(0, 7)}`,
      level: "warning",
      domain: "Finance",
      title: `${noClient.length} tournée(s) terminée(s) sans client`,
      detail: "Ce chiffre d'affaires ne pourra pas être facturé tant que le client n'est pas rattaché",
      href: "/tournees",
    });
  }

  items.sort(
    (a, b) =>
      Number(a.read) - Number(b.read) ||
      LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] ||
      a.domain.localeCompare(b.domain) ||
      a.title.localeCompare(b.title)
  );

  return {
    items,
    unread: items.filter((i) => !i.read).length,
    danger: items.filter((i) => i.level === "danger" && !i.read).length,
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

/** Remet tout le flux à zéro pour l'utilisateur courant. */
export async function markAllRead(keys: string[]): Promise<void> {
  const ws = await getWorkspace();
  const user = await getCurrentUser();
  if (!user?.email) throw new Error("Non authentifié.");

  const rows = keys
    .filter((k) => k && k.length <= 300)
    .slice(0, 500)
    .map((k) => ({ id: randomUUID(), workspace: ws, user_email: user.email, alert_key: k }));
  if (rows.length === 0) return;

  const { error } = await supa()
    .from("notification_reads")
    .upsert(rows, { onConflict: "workspace,user_email,alert_key", ignoreDuplicates: true });
  if (error) throw new Error(`Supabase [notification_reads]: ${error.message}`);
}
