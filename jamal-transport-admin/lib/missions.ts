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

import { supa, unwrap } from "@/lib/db";
import { getWorkspace } from "@/lib/workspace";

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
  notes: string | null;
  company_name: string;
  missions_count: number;
  revenue: number;
};

export async function getClients(): Promise<ClientRow[]> {
  const s = supa();
  const ws = await getWorkspace();
  const [clientsRes, missionsRes] = await Promise.all([
    s.from("clients").select("*, companies(name)").eq("workspace", ws),
    s.from("missions").select("client_id, price, status").eq("workspace", ws),
  ]);

  const clients = unwrap<any[]>(clientsRes, "clients");
  const missions = unwrap<{ client_id: string | null; price: number; status: string }[]>(
    missionsRes,
    "missions for clients"
  );

  return clients
    .map(({ companies: c, ...client }) => {
      const own = missions.filter((m) => m.client_id === client.id && m.status !== "Annulee");
      return {
        ...client,
        company_name: c?.name ?? "",
        missions_count: own.length,
        revenue: own.reduce((sum, m) => sum + (m.price ?? 0), 0),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name)) as ClientRow[];
}

export type ClientOption = { id: string; label: string };

export async function getClientOptions(): Promise<ClientOption[]> {
  const ws = await getWorkspace();
  const rows = unwrap<any[]>(
    await supa().from("clients").select("id, name").eq("workspace", ws).order("name"),
    "client options"
  );
  return rows.map((c) => ({ id: c.id, label: c.name }));
}

/* ── Missions ─────────────────────────────────────────────────────────────── */

export type MissionRow = {
  id: string;
  reference: string;
  company_id: string;
  site_id: string | null;
  client_id: string | null;
  status: string;
  scheduled_date: string;
  scheduled_time: string | null;
  pickup_city: string;
  pickup_address: string | null;
  delivery_city: string;
  delivery_address: string | null;
  cargo_description: string | null;
  priority: string;
  requires_adr: number;
  distance_km: number;
  price: number;
  driver_id: string | null;
  vehicle_id: string | null;
  tournee_id: string | null;
  billing_status: string;
  tracking_token: string | null;
  delivery_status: string;
  notes: string | null;
  client_name: string | null;
  driver_name: string | null;
  vehicle_plate: string | null;
  tournee_reference: string | null;
};

export async function getMissions(): Promise<MissionRow[]> {
  const ws = await getWorkspace();
  const rows = unwrap<any[]>(
    await supa()
      .from("missions")
      .select(
        "*, clients(name), employees(first_name, last_name), vehicles(plate), tournees(reference)"
      )
      .eq("workspace", ws),
    "missions"
  );

  return rows
    .map(({ clients: c, employees: d, vehicles: v, tournees: t, ...m }) => ({
      ...m,
      client_name: c?.name ?? null,
      driver_name: d ? `${d.first_name} ${d.last_name}` : null,
      vehicle_plate: v?.plate ?? null,
      tournee_reference: t?.reference ?? null,
    }))
    .sort(
      (a, b) =>
        (b.scheduled_date ?? "").localeCompare(a.scheduled_date ?? "") ||
        b.reference.localeCompare(a.reference)
    ) as MissionRow[];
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

/** Tournées proposables pour rattacher une mission (non terminées/annulées). */
export type TourneeOption = { id: string; label: string };

export async function getOpenTourneeOptions(): Promise<TourneeOption[]> {
  const ws = await getWorkspace();
  const rows = unwrap<any[]>(
    await supa()
      .from("tournees")
      .select("id, reference, name, scheduled_date")
      .eq("workspace", ws)
      .in("status", ["Planifiee", "En cours"])
      .order("scheduled_date", { ascending: false }),
    "open tournees"
  );
  return rows.map((t) => ({
    id: t.id,
    label: `${t.reference} · ${t.name} (${t.scheduled_date})`,
  }));
}
