/**
 * lib/driver.ts — portail chauffeur.
 *
 * Un compte Supabase Auth avec app_metadata.app_role = "chauffeur" est relié à
 * une ligne `employees` via employees.auth_user_id. Le chauffeur ne voit QUE ses
 * propres tournées et missions (filtre systématique sur son employee_id).
 */

import { supa, unwrap } from "@/lib/db";
import { createSupabaseServerClient } from "@/lib/supabase-auth";
import { nextPeriodStart } from "@/lib/format";

export type DriverIdentity = {
  auth_user_id: string;
  employee_id: string;
  first_name: string;
  last_name: string;
  site_name: string;
  workspace: string;
};

/** Chauffeur connecté (null si le compte n'est pas relié à un salarié). */
export async function getCurrentDriver(): Promise<DriverIdentity | null> {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  // Symétrique de requireBackOffice() : seul un compte porteur du rôle
  // chauffeur agit dans l'espace chauffeur, même si un compte back-office se
  // trouvait rattaché à une ligne `employees`.
  if ((user.app_metadata as { app_role?: string } | undefined)?.app_role !== "chauffeur") return null;

  const { data } = await supa()
    .from("employees")
    .select("id, first_name, last_name, workspace, sites(name)")
    .eq("auth_user_id", user.id)
    .maybeSingle();
  if (!data) return null;

  const e = data as any;
  return {
    auth_user_id: user.id,
    employee_id: e.id,
    first_name: e.first_name,
    last_name: e.last_name,
    site_name: e.sites?.name ?? "",
    workspace: e.workspace,
  };
}

export type DriverTournee = {
  id: string;
  reference: string;
  name: string;
  scheduled_date: string;
  status: string;
  vehicle_plate: string | null;
  notes: string | null;
  missions_count: number;
  missions_done: number;
};

/** Tournées du chauffeur (à partir d'aujourd'hui, plus l'historique récent). */
export async function getDriverTournees(driver: DriverIdentity): Promise<DriverTournee[]> {
  const from = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);

  const rows = unwrap<any[]>(
    await supa()
      .from("tournees")
      .select("id, reference, name, scheduled_date, status, notes, vehicles(plate), missions(id, delivery_status)")
      .eq("workspace", driver.workspace)
      .eq("driver_id", driver.employee_id)
      .gte("scheduled_date", from)
      .neq("status", "Annulee")
      .order("scheduled_date", { ascending: true }),
    "driver tournees"
  );

  return rows.map((t) => ({
    id: t.id,
    reference: t.reference,
    name: t.name,
    scheduled_date: t.scheduled_date,
    status: t.status,
    vehicle_plate: t.vehicles?.plate ?? null,
    notes: t.notes,
    missions_count: (t.missions ?? []).length,
    missions_done: (t.missions ?? []).filter((m: any) => m.delivery_status === "livre" || m.delivery_status === "echec").length,
  }));
}

export type DriverMission = {
  id: string;
  reference: string;
  pickup_city: string;
  pickup_address: string | null;
  delivery_city: string;
  delivery_address: string | null;
  cargo_description: string | null;
  scheduled_time: string | null;
  delivery_status: string;
  client_name: string | null;
  requires_adr: number;
  has_pod: boolean;
};

/** Missions d'une tournée du chauffeur (vérifie l'appartenance). */
export async function getDriverTourneeMissions(
  driver: DriverIdentity,
  tourneeId: string
): Promise<{ tournee: DriverTournee | null; missions: DriverMission[] }> {
  const { data: tournee } = await supa()
    .from("tournees")
    .select("id, reference, name, scheduled_date, status, notes, vehicles(plate)")
    .eq("id", tourneeId)
    .eq("workspace", driver.workspace)
    .eq("driver_id", driver.employee_id)
    .maybeSingle();

  if (!tournee) return { tournee: null, missions: [] };

  const rows = unwrap<any[]>(
    await supa()
      .from("missions")
      .select("*, clients(name), proof_of_delivery(id)")
      .eq("workspace", driver.workspace)
      .eq("tournee_id", tourneeId)
      .order("scheduled_time", { ascending: true }),
    "driver missions"
  );

  const t = tournee as any;
  return {
    tournee: {
      id: t.id,
      reference: t.reference,
      name: t.name,
      scheduled_date: t.scheduled_date,
      status: t.status,
      vehicle_plate: t.vehicles?.plate ?? null,
      notes: t.notes,
      missions_count: rows.length,
      missions_done: rows.filter((m) => m.delivery_status === "livre" || m.delivery_status === "echec").length,
    },
    missions: rows.map((m) => ({
      id: m.id,
      reference: m.reference,
      pickup_city: m.pickup_city,
      pickup_address: m.pickup_address,
      delivery_city: m.delivery_city,
      delivery_address: m.delivery_address,
      cargo_description: m.cargo_description,
      scheduled_time: m.scheduled_time,
      delivery_status: m.delivery_status,
      client_name: m.clients?.name ?? null,
      requires_adr: m.requires_adr ?? 0,
      has_pod: Boolean(m.proof_of_delivery?.id ?? (Array.isArray(m.proof_of_delivery) && m.proof_of_delivery.length > 0)),
    })),
  };
}

/** Indicateurs de livraison pour l'exploitation (taux de réussite). */
export type DeliveryKpis = {
  total: number;
  delivered: number;
  failed: number;
  in_progress: number;
  success_pct: number;
};

export async function getDeliveryKpis(workspace: string, period: string): Promise<DeliveryKpis> {
  const rows = unwrap<{ delivery_status: string }[]>(
    await supa()
      .from("missions")
      .select("delivery_status")
      .eq("workspace", workspace)
      .gte("scheduled_date", `${period}-01`)
      .lt("scheduled_date", nextPeriodStart(period))
      .neq("status", "Annulee"),
    "delivery kpis"
  );

  const delivered = rows.filter((r) => r.delivery_status === "livre").length;
  const failed = rows.filter((r) => r.delivery_status === "echec").length;
  return {
    total: rows.length,
    delivered,
    failed,
    in_progress: rows.length - delivered - failed,
    success_pct: delivered + failed > 0 ? (delivered / (delivered + failed)) * 100 : 0,
  };
}
