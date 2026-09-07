/**
 * lib/missions.ts — clients + missions (ordres de transport).
 *
 * Le lien avec le reste du TMS (modèle Pikka, réécrit proprement) :
 *   • une mission appartient à un client (référentiel unique, réutilisé par la
 *     facturation) ;
 *   • elle peut être affectée à un chauffeur (social) et un véhicule (flotte) ;
 *   • elle peut être rattachée à une tournée — elle hérite alors du chauffeur,
 *     du véhicule et de la date de la tournée (voir attachMissionToTournee).
 */

import { MAX_ROWS, supa, unwrap } from "@/lib/db";
import { scopedSupa } from "@/lib/scope";
import { getWorkspace } from "@/lib/workspace";
import { todayParis } from "@/lib/format";
import { shiftIso, type DateWindow } from "@/lib/tournees";

/* ── Clients ──────────────────────────────────────────────────────────────── */

export type ClientRow = {
  id: string;
  company_id: string;
  name: string;
  contact_name: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  postal_code: string | null;
  city: string | null;
  siret: string | null;
  vat_number: string | null;
  /** Actif | Archive — un client archivé ne reçoit plus de mission. */
  status: string;
  notes: string | null;
  company_name: string;
  missions_count: number;
  revenue: number;
};

export async function getClients(): Promise<ClientRow[]> {
  const s = (await scopedSupa());
  const ws = await getWorkspace();
  // Le CA par client est agrégé EN BASE : charger toutes les missions ne tient
  // pas à l'échelle (et au-delà de 1 000 lignes le total serait faux).
  const [clientsRes, totalsRes] = await Promise.all([
    s.from("clients").select("*, companies(name)").eq("workspace", ws).limit(MAX_ROWS - 1),
    supa().rpc("client_mission_totals", { p_workspace: ws }),
  ]);

  const clients = unwrap<any[]>(clientsRes, "clients");
  if (totalsRes.error) throw new Error(`Supabase [client_mission_totals]: ${totalsRes.error.message}`);
  const byClient = new Map<string, { count: number; revenue: number }>();
  for (const row of (totalsRes.data ?? []) as { client_id: string; missions_count: number; revenue: number }[]) {
    byClient.set(row.client_id, { count: Number(row.missions_count ?? 0), revenue: Number(row.revenue ?? 0) });
  }

  return clients
    .map(({ companies: c, ...client }) => ({
      ...client,
      status: client.status ?? "Actif",
      company_name: c?.name ?? "",
      missions_count: byClient.get(client.id)?.count ?? 0,
      revenue: byClient.get(client.id)?.revenue ?? 0,
    }))
    .sort((a, b) => a.name.localeCompare(b.name)) as ClientRow[];
}

export type ClientOption = { id: string; label: string; company_id: string };

/** Clients actifs (les archivés ne sont plus proposés pour une nouvelle mission). */
export async function getClientOptions(): Promise<ClientOption[]> {
  const ws = await getWorkspace();
  const rows = unwrap<any[]>(
    await (await scopedSupa()).from("clients").select("id, name, company_id, status").eq("workspace", ws).order("name"),
    "client options"
  );
  return rows.filter((c) => (c.status ?? "Actif") !== "Archive").map((c) => ({ id: c.id, label: c.name, company_id: c.company_id }));
}

/* ── Missions ─────────────────────────────────────────────────────────────── */

export type MissionStatus = "Brouillon" | "Affectee" | "En cours" | "Livree" | "Echec" | "Annulee";
export const MISSION_STATUSES: MissionStatus[] = ["Brouillon", "Affectee", "En cours", "Livree", "Echec", "Annulee"];

/**
 * Transitions autorisées. Livree / Annulee sont terminaux ; Echec peut
 * repasser Affectee (nouvelle présentation au client).
 */
export const MISSION_TRANSITIONS: Record<MissionStatus, MissionStatus[]> = {
  Brouillon: ["Affectee", "Annulee"],
  Affectee: ["En cours", "Annulee"],
  "En cours": ["Livree", "Echec", "Annulee"],
  Livree: [],
  Echec: ["Affectee"],
  Annulee: [],
};

export function canTransitionMission(from: string, to: string): boolean {
  return (MISSION_TRANSITIONS[from as MissionStatus] ?? []).includes(to as MissionStatus);
}

/** Étapes de livraison dans l'ordre ; le chauffeur ne peut passer qu'à la suivante. */
export const DELIVERY_STEPS = ["a_enlever", "enleve", "en_transit", "en_livraison"] as const;

/** Une mission livrée, annulée ou facturée ne se modifie plus. */
export function isMissionEditable(m: { status: string; billing_status: string }): boolean {
  return m.billing_status !== "Facturee" && !["Livree", "Annulee"].includes(m.status);
}

export type MissionRow = {
  id: string;
  reference: string;
  company_id: string;
  site_id: string | null;
  client_id: string | null;
  status: string;
  scheduled_date: string;
  scheduled_time: string | null;
  pickup_date: string | null;
  pickup_time: string | null;
  delivery_window_start: string | null;
  delivery_window_end: string | null;
  pickup_city: string;
  pickup_address: string | null;
  pickup_contact: string | null;
  pickup_phone: string | null;
  delivery_city: string;
  delivery_address: string | null;
  delivery_contact: string | null;
  delivery_phone: string | null;
  client_order_ref: string | null;
  cargo_description: string | null;
  weight_kg: number | null;
  pallets: number | null;
  parcels: number | null;
  priority: string;
  requires_adr: number;
  distance_km: number;
  price: number;
  price_computed: number;
  price_breakdown: string | null;
  driver_id: string | null;
  vehicle_id: string | null;
  tournee_id: string | null;
  stop_order: number | null;
  billing_status: string;
  tracking_token: string | null;
  delivery_status: string;
  delivered_at: string | null;
  cancel_reason: string | null;
  cancelled_at: string | null;
  failure_reason: string | null;
  notes: string | null;
  client_name: string | null;
  driver_name: string | null;
  vehicle_plate: string | null;
  tournee_reference: string | null;
  tournee_status: string | null;
  tournee_billed: boolean;
};

const MISSION_SELECT = "*, clients(name), employees(first_name, last_name), vehicles(plate), tournees(reference, status, billed_invoice_id)";

function enrichMission(row: any): MissionRow {
  const { clients: c, employees: d, vehicles: v, tournees: t, ...m } = row;
  return {
    ...m,
    price: Number(m.price ?? 0),
    distance_km: Number(m.distance_km ?? 0),
    client_name: c?.name ?? null,
    driver_name: d ? `${d.first_name} ${d.last_name}` : null,
    vehicle_plate: v?.plate ?? null,
    tournee_reference: t?.reference ?? null,
    tournee_status: t?.status ?? null,
    tournee_billed: Boolean(t?.billed_invoice_id),
  } as MissionRow;
}

/** Fenêtre par défaut de la liste des missions : aujourd'hui −7 / +14 jours. */
export function defaultMissionWindow(): DateWindow {
  const today = todayParis();
  return { from: shiftIso(today, -7), to: shiftIso(today, 14) };
}

/** Missions affichées d'un coup au maximum (fenêtre de dates + pagination). */
export const MISSIONS_LIMIT = 300;

/**
 * Missions d'une fenêtre de dates, 300 au plus, triées par date décroissante.
 * `page` (à partir de 1) sert à parcourir l'historique.
 */
export async function getMissions(window: DateWindow = defaultMissionWindow(), page = 1): Promise<{ missions: MissionRow[]; hasMore: boolean }> {
  const ws = await getWorkspace();
  const offset = (Math.max(1, page) - 1) * MISSIONS_LIMIT;
  const rows = unwrap<any[]>(
    await (await scopedSupa())
      .from("missions")
      .select(MISSION_SELECT)
      .eq("workspace", ws)
      .gte("scheduled_date", window.from)
      .lte("scheduled_date", window.to)
      .order("scheduled_date", { ascending: false })
      .order("reference", { ascending: false })
      .range(offset, offset + MISSIONS_LIMIT),
    "missions"
  );
  // On lit une ligne de plus que la page : si elle existe, il y a une suite.
  const hasMore = rows.length > MISSIONS_LIMIT;
  return { missions: rows.slice(0, MISSIONS_LIMIT).map(enrichMission), hasMore };
}

export type DeliveryEvent = { id: string; event_type: string; label: string; failure_reason: string | null; created_at: string };

export const DELIVERY_EVENT_LABELS: Record<string, string> = {
  a_enlever: "À enlever",
  enleve: "Enlevé",
  en_transit: "En transit",
  en_livraison: "En livraison",
  livre: "Livré",
  partiel: "Livraison partielle",
  absent: "Client absent",
  echec: "Échec de livraison",
};

/** Fiche d'une mission (dans le périmètre) avec son historique et la présence d'un POD. */
export async function getMission(id: string): Promise<{ mission: MissionRow; events: DeliveryEvent[]; has_pod: boolean } | null> {
  const ws = await getWorkspace();
  const s = await scopedSupa();
  const { data } = await s.from("missions").select(MISSION_SELECT).eq("id", id).eq("workspace", ws).maybeSingle();
  if (!data) return null;
  const [eventsRes, podRes] = await Promise.all([
    s.from("delivery_events").select("id, event_type, failure_reason, created_at").eq("workspace", ws).eq("mission_id", id).order("created_at", { ascending: true }),
    s.from("proof_of_delivery").select("id").eq("workspace", ws).eq("mission_id", id).maybeSingle(),
  ]);
  const events = unwrap<any[]>(eventsRes, "mission events").map((e) => ({
    id: e.id,
    event_type: e.event_type,
    label: DELIVERY_EVENT_LABELS[e.event_type] ?? e.event_type,
    failure_reason: e.failure_reason ?? null,
    created_at: e.created_at,
  }));
  return { mission: enrichMission(data), events, has_pod: Boolean(podRes.data) };
}

export type MissionStats = {
  total: number;
  active: number;
  to_assign: number;
  delivered: number;
  failed: number;
  delivered_revenue: number;
  km: number;
};

export function missionStats(missions: MissionRow[]): MissionStats {
  const notCancelled = missions.filter((m) => m.status !== "Annulee");
  const delivered = notCancelled.filter((m) => m.status === "Livree");
  return {
    total: notCancelled.length,
    active: notCancelled.filter((m) => m.status === "Affectee" || m.status === "En cours").length,
    to_assign: notCancelled.filter((m) => m.status === "Brouillon").length,
    delivered: delivered.length,
    failed: notCancelled.filter((m) => m.status === "Echec").length,
    delivered_revenue: delivered.reduce((sum, m) => sum + (m.price ?? 0), 0),
    km: notCancelled.reduce((sum, m) => sum + (m.distance_km ?? 0), 0),
  };
}

/** Tournées proposables pour rattacher une mission (ouvertes, ±14 jours). */
export type TourneeOption = { id: string; label: string; company_id: string; scheduled_date: string };

export async function getOpenTourneeOptions(around: string = todayParis()): Promise<TourneeOption[]> {
  const ws = await getWorkspace();
  const rows = unwrap<any[]>(
    await (await scopedSupa())
      .from("tournees")
      .select("id, reference, name, scheduled_date, company_id")
      .eq("workspace", ws)
      .in("status", ["Planifiee", "En cours"])
      .gte("scheduled_date", shiftIso(around, -14))
      .lte("scheduled_date", shiftIso(around, 14))
      .order("scheduled_date", { ascending: false })
      .limit(200),
    "open tournees"
  );
  return rows.map((t) => ({
    id: t.id,
    label: `${t.reference} · ${t.name} (${t.scheduled_date})`,
    company_id: t.company_id,
    scheduled_date: t.scheduled_date,
  }));
}
