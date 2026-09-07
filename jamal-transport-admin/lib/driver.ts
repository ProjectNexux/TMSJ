/**
 * lib/driver.ts — portail chauffeur.
 *
 * Un compte Supabase Auth avec app_metadata.app_role = "chauffeur" est relié à
 * une ligne `employees` via employees.auth_user_id. Le chauffeur ne voit QUE ses
 * propres tournées et missions (filtre systématique sur son employee_id).
 */

import { supa, unwrap } from "@/lib/db";
import { createSupabaseServerClient } from "@/lib/supabase-auth";
import { nextPeriodStart, parisDateOf, todayParis } from "@/lib/format";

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

  // L'espace vient du JWT, pas de la ligne `employees` : un compte demo ne
  // peut pas se retrouver rattaché à un salarié de l'espace réel (ou l'inverse).
  const rawWs = (user.app_metadata as any)?.workspace;
  const ws = rawWs === "reel" ? "reel" : "demo";

  const { data } = await supa()
    .from("employees")
    .select("id, first_name, last_name, workspace, sites(name)")
    .eq("auth_user_id", user.id)
    .eq("workspace", ws)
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
  vehicle_id?: string | null;
  vehicle_mileage?: number | null;
  notes: string | null;
  missions_count: number;
  missions_done: number;
};

/** Tournées du chauffeur (à partir d'aujourd'hui, plus l'historique récent). */
export async function getDriverTournees(driver: DriverIdentity): Promise<DriverTournee[]> {
  const from = parisDateOf(new Date(Date.now() - 7 * 86400000).toISOString()) ?? todayParis();

  const rows = unwrap<any[]>(
    await supa()
      .from("tournees")
      .select("id, reference, name, scheduled_date, status, notes, vehicles(plate), missions(id, status, delivery_status)")
      .eq("workspace", driver.workspace)
      .eq("driver_id", driver.employee_id)
      .gte("scheduled_date", from)
      .neq("status", "Annulee")
      .order("scheduled_date", { ascending: true }),
    "driver tournees"
  );

  return rows.map((t) => {
    // Les missions annulées ne comptent pas dans « x/y livraisons ».
    const missions = (t.missions ?? []).filter((m: any) => m.status !== "Annulee");
    return {
      id: t.id,
      reference: t.reference,
      name: t.name,
      scheduled_date: t.scheduled_date,
      status: t.status,
      vehicle_plate: t.vehicles?.plate ?? null,
      notes: t.notes,
      missions_count: missions.length,
      missions_done: missions.filter((m: any) => m.delivery_status === "livre" || m.delivery_status === "echec").length,
    };
  });
}

export type DriverMission = {
  id: string;
  reference: string;
  stop_order: number | null;
  pickup_city: string;
  pickup_address: string | null;
  pickup_contact: string | null;
  pickup_phone: string | null;
  pickup_time: string | null;
  delivery_city: string;
  delivery_address: string | null;
  delivery_contact: string | null;
  delivery_phone: string | null;
  delivery_window_start: string | null;
  delivery_window_end: string | null;
  cargo_description: string | null;
  pallets: number | null;
  parcels: number | null;
  weight_kg: number | null;
  client_order_ref: string | null;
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
    .select("id, reference, name, scheduled_date, status, notes, vehicle_id, vehicles(plate, mileage)")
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
      // Une mission annulée n'a plus rien à livrer : invisible côté chauffeur.
      .neq("status", "Annulee"),
    "driver missions"
  );
  // Ordre de passage défini par l'exploitation, puis heure, puis référence.
  rows.sort(
    (a, b) =>
      (a.stop_order ?? Number.MAX_SAFE_INTEGER) - (b.stop_order ?? Number.MAX_SAFE_INTEGER) ||
      String(a.scheduled_time ?? "").localeCompare(String(b.scheduled_time ?? "")) ||
      String(a.reference).localeCompare(String(b.reference))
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
      vehicle_id: t.vehicle_id ?? null,
      vehicle_mileage: t.vehicles?.mileage ?? null,
      notes: t.notes,
      missions_count: rows.length,
      missions_done: rows.filter((m) => m.delivery_status === "livre" || m.delivery_status === "echec").length,
    },
    missions: rows.map((m) => ({
      id: m.id,
      reference: m.reference,
      stop_order: m.stop_order ?? null,
      pickup_city: m.pickup_city,
      pickup_address: m.pickup_address,
      pickup_contact: m.pickup_contact ?? null,
      pickup_phone: m.pickup_phone ?? null,
      pickup_time: m.pickup_time ?? null,
      delivery_city: m.delivery_city,
      delivery_address: m.delivery_address,
      delivery_contact: m.delivery_contact ?? null,
      delivery_phone: m.delivery_phone ?? null,
      delivery_window_start: m.delivery_window_start ?? null,
      delivery_window_end: m.delivery_window_end ?? null,
      cargo_description: m.cargo_description,
      pallets: m.pallets ?? null,
      parcels: m.parcels ?? null,
      weight_kg: m.weight_kg === null || m.weight_kg === undefined ? null : Number(m.weight_kg),
      client_order_ref: m.client_order_ref ?? null,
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

/* ── Le chauffeur et son propre dossier ───────────────────────────────────── */

export type DriverDocument = {
  id: string;
  category: string;
  file_name: string;
  expires_on: string | null;
  /** Valide | A renouveler | Expire | Sans échéance */
  status: string;
  days_left: number | null;
  download_url: string | null;
};

/**
 * Les pièces du chauffeur connecté, avec leur état. Filtrées sur SON
 * employee_id : impossible de voir le dossier d'un collègue. Le fichier est
 * servi par URL signée (10 min) depuis le bucket privé.
 */
export async function getDriverDocuments(driver: DriverIdentity): Promise<DriverDocument[]> {
  const s = supa();
  const today = todayParis();
  const soon = parisDateOf(new Date(Date.now() + 60 * 86400000).toISOString()) ?? today;

  const rows = unwrap<any[]>(
    await s
      .from("employee_documents")
      .select("id, category, file_name, file_path, expires_on")
      .eq("workspace", driver.workspace)
      .eq("employee_id", driver.employee_id)
      .order("expires_on", { ascending: true, nullsFirst: false }),
    "driver documents"
  );

  const result: DriverDocument[] = [];
  for (const d of rows) {
    let status = "Sans échéance";
    let daysLeft: number | null = null;
    if (d.expires_on) {
      daysLeft = Math.round((Date.parse(`${d.expires_on}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
      status = d.expires_on < today ? "Expire" : d.expires_on <= soon ? "A renouveler" : "Valide";
    }
    const { data: signed } = d.file_path
      ? await s.storage.from("employee-docs").createSignedUrl(d.file_path, 600)
      : { data: null };
    result.push({
      id: d.id,
      category: d.category,
      file_name: d.file_name,
      expires_on: d.expires_on ?? null,
      status,
      days_left: daysLeft,
      download_url: signed?.signedUrl ?? null,
    });
  }
  return result;
}

export type DriverProfile = {
  first_name: string;
  last_name: string;
  role: string;
  contract_type: string;
  hire_date: string | null;
  email: string | null;
  phone: string | null;
  site_name: string;
  company_name: string;
  login_email: string;
};

/** Fiche du chauffeur connecté : lecture seule, les modifications passent par l'exploitation. */
export async function getDriverProfile(driver: DriverIdentity): Promise<DriverProfile | null> {
  const s = supa();
  const { data } = await s
    .from("employees")
    .select("first_name, last_name, role, contract_type, hire_date, email, phone, sites(name), companies(name)")
    .eq("id", driver.employee_id)
    .eq("workspace", driver.workspace)
    .maybeSingle();
  if (!data) return null;
  const e = data as any;

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return {
    first_name: e.first_name,
    last_name: e.last_name,
    role: e.role,
    contract_type: e.contract_type,
    hire_date: e.hire_date ?? null,
    email: e.email ?? null,
    phone: e.phone ?? null,
    site_name: e.sites?.name ?? "",
    company_name: e.companies?.name ?? "",
    login_email: user?.email ?? "",
  };
}
