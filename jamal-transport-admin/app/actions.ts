"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { supa } from "@/lib/db";
import { getWorkspace } from "@/lib/workspace";
import { requireBackOffice } from "@/lib/session";
import { computeMissionPrice, describeBreakdown, getPricingProfileForCompany } from "@/lib/pricing";
import { recurrenceDates } from "@/lib/planning";
import { logAudit } from "@/lib/audit";
import { currentPeriod } from "@/lib/format";

function value(formData: FormData, key: string) {
  const raw = formData.get(key);
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

/** Date ISO stricte (yyyy-mm-dd) ou null — jamais une chaîne libre. */
function isoDate(formData: FormData, key: string): string | null {
  const raw = value(formData, key);
  if (!raw) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw new Error(`Date invalide pour « ${key} ».`);
  return raw;
}

/** Nombre sûr : NaN/Infinity → fallback, borné à des valeurs raisonnables. */
function numberValue(formData: FormData, key: string, fallback = 0) {
  const raw = value(formData, key);
  if (raw === null) return fallback;
  const n = Number(raw.replace(/\s/g, "").replace(",", "."));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(-10_000_000, Math.min(10_000_000, n));
}

async function siteCompany(siteId: string | null) {
  if (!siteId) return null;
  const ws = await getWorkspace();
  const { data } = await supa()
    .from("sites")
    .select("company_id")
    .eq("id", siteId)
    .eq("workspace", ws)
    .maybeSingle();
  return data?.company_id ?? null;
}

/** Vérifie qu'une référence (chauffeur, véhicule, client…) appartient à l'espace courant. */
async function inWorkspace(table: string, id: string | null): Promise<string | null> {
  if (!id) return null;
  const ws = await getWorkspace();
  const { data } = await supa().from(table).select("id").eq("id", id).eq("workspace", ws).maybeSingle();
  return data?.id ?? null;
}

async function insert(table: string, row: Record<string, unknown>) {
  const workspace = await getWorkspace();
  const { error } = await supa().from(table).insert({ ...row, workspace });
  if (error) throw new Error(`Supabase [insert ${table}]: ${error.message}`);
}

function finalize(formData: FormData, defaultPath: string) {
  const target = value(formData, "redirect_to");
  if (target && target.startsWith("/") && !target.startsWith("//") && !target.includes("\\")) {
    revalidatePath(target);
    revalidatePath("/");
    redirect(target);
  }
  revalidatePath("/");
  revalidatePath(defaultPath);
}

export async function createTask(formData: FormData) {
  await requireBackOffice();
  const siteId = await inWorkspace("sites", value(formData, "site_id"));
  const explicitCompanyId = value(formData, "company_id");

  await insert("tasks", {
    id: randomUUID(),
    title: value(formData, "title"),
    domain: value(formData, "domain") ?? "Operations",
    priority: value(formData, "priority") ?? "Moyenne",
    status: "A faire",
    due_date: value(formData, "due_date"),
    owner: value(formData, "owner") ?? "A assigner",
    company_id: explicitCompanyId ?? (await siteCompany(siteId)),
    site_id: siteId,
    notes: value(formData, "notes"),
  });

  finalize(formData, "/pilotage");
}

export async function updateTaskStatus(formData: FormData) {
  await requireBackOffice();
  const ws = await getWorkspace();
  const { error } = await supa()
    .from("tasks")
    .update({ status: value(formData, "status") ?? "A faire" })
    .eq("id", value(formData, "id") ?? "")
    .eq("workspace", ws);
  if (error) throw new Error(`Supabase [update tasks]: ${error.message}`);

  finalize(formData, "/pilotage");
}

export async function createDocument(formData: FormData) {
  await requireBackOffice();
  const siteId = await inWorkspace("sites", value(formData, "site_id"));
  const companyId = value(formData, "company_id") ?? (await siteCompany(siteId));

  await insert("documents", {
    id: randomUUID(),
    title: value(formData, "title"),
    category: value(formData, "category") ?? "Administratif",
    status: value(formData, "status") ?? "A classer",
    due_date: value(formData, "due_date"),
    owner_type: value(formData, "owner_type") ?? "Site",
    owner_name: value(formData, "owner_name") ?? "Non renseigne",
    company_id: companyId,
    site_id: siteId,
    notes: value(formData, "notes"),
  });

  finalize(formData, "/documents");
}

export async function createLedgerEntry(formData: FormData) {
  await requireBackOffice();
  const siteId = await inWorkspace("sites", value(formData, "site_id"));
  const companyId = value(formData, "company_id") ?? (await siteCompany(siteId));
  const rawTax = numberValue(formData, "tax_rate", -1);
  const period = value(formData, "period");

  await insert("ledger_entries", {
    id: randomUUID(),
    label: value(formData, "label"),
    type: value(formData, "type") ?? "Depense",
    amount: numberValue(formData, "amount"),
    tax_rate: rawTax >= 0 ? rawTax : 20,
    status: value(formData, "status") ?? "A classer",
    period: period && /^\d{4}-\d{2}$/.test(period) ? period : currentPeriod(),
    // Date stricte : elle sert de date d'écriture dans l'export cabinet, une
    // chaîne libre ressortirait telle quelle dans la colonne Date du CSV.
    due_date: isoDate(formData, "due_date"),
    company_id: companyId,
    site_id: siteId,
    attachment_required: 1,
  });

  finalize(formData, "/comptabilite");
}

export async function createEmployee(formData: FormData) {
  await requireBackOffice();
  const siteId = await inWorkspace("sites", value(formData, "site_id"));
  const companyId = await siteCompany(siteId);

  await insert("employees", {
    id: randomUUID(),
    first_name: value(formData, "first_name"),
    last_name: value(formData, "last_name"),
    role: value(formData, "role") ?? "Chauffeur livreur",
    contract_type: value(formData, "contract_type") ?? "CDI",
    status: "Actif",
    hire_date: value(formData, "hire_date") ?? new Date().toISOString().slice(0, 10),
    email: value(formData, "email"),
    phone: value(formData, "phone"),
    company_id: companyId,
    site_id: siteId,
  });

  finalize(formData, "/social");
}

export async function createSite(formData: FormData) {
  await requireBackOffice();
  await insert("sites", {
    id: randomUUID(),
    company_id: value(formData, "company_id"),
    name: value(formData, "name"),
    region: value(formData, "region") ?? "Non renseignée",
    mode: value(formData, "mode") ?? "Exploitation directe",
    monthly_routes: Math.max(0, numberValue(formData, "monthly_routes")),
    vehicles_target: Math.max(0, numberValue(formData, "vehicles_target")),
    employees_target: Math.max(0, numberValue(formData, "employees_target")),
    observations: value(formData, "observations"),
  });

  finalize(formData, "/sites");
}

/* ── Clients ─────────────────────────────────────────────────────────────── */

export async function createClient(formData: FormData) {
  await requireBackOffice();
  await insert("clients", {
    id: randomUUID(),
    company_id: value(formData, "company_id"),
    name: value(formData, "name"),
    contact_name: value(formData, "contact_name"),
    email: value(formData, "email"),
    phone: value(formData, "phone"),
    address: value(formData, "address"),
    postal_code: value(formData, "postal_code"),
    city: value(formData, "city"),
    siret: value(formData, "siret"),
    notes: value(formData, "notes"),
  });

  finalize(formData, "/clients");
}

/* ── Missions ────────────────────────────────────────────────────────────── */

export async function createMission(formData: FormData) {
  await requireBackOffice();
  const siteId = await inWorkspace("sites", value(formData, "site_id"));
  const companyId = await siteCompany(siteId);
  const driverId = await inWorkspace("employees", value(formData, "driver_id"));
  const vehicleId = await inWorkspace("vehicles", value(formData, "vehicle_id"));
  const clientId = await inWorkspace("clients", value(formData, "client_id"));
  const distanceKm = Math.max(0, numberValue(formData, "distance_km"));
  const priority = value(formData, "priority") ?? "Normale";
  const requiresAdr = value(formData, "requires_adr") ? 1 : 0;

  // Prix : saisi manuellement, sinon calculé par la grille tarifaire de la société
  let price = Math.max(0, numberValue(formData, "price"));
  let priceComputed = 0;
  let priceBreakdown: string | null = null;
  if (price === 0 && companyId) {
    const profile = await getPricingProfileForCompany(companyId);
    if (profile) {
      const breakdown = computeMissionPrice(profile, distanceKm, requiresAdr === 1, priority);
      price = breakdown.total;
      priceComputed = 1;
      priceBreakdown = describeBreakdown(breakdown);
    }
  }

  await insert("missions", {
    id: randomUUID(),
    company_id: companyId,
    site_id: siteId,
    client_id: clientId,
    status: driverId || vehicleId ? "Affectee" : "Brouillon",
    scheduled_date: value(formData, "scheduled_date") ?? new Date().toISOString().slice(0, 10),
    scheduled_time: value(formData, "scheduled_time"),
    pickup_city: value(formData, "pickup_city"),
    pickup_address: value(formData, "pickup_address"),
    delivery_city: value(formData, "delivery_city"),
    delivery_address: value(formData, "delivery_address"),
    cargo_description: value(formData, "cargo_description"),
    priority,
    requires_adr: requiresAdr,
    distance_km: distanceKm,
    price,
    price_computed: priceComputed,
    price_breakdown: priceBreakdown,
    driver_id: driverId,
    vehicle_id: vehicleId,
    notes: value(formData, "notes"),
  });

  finalize(formData, "/missions");
}

export async function updateMissionStatus(formData: FormData) {
  await requireBackOffice();
  const ws = await getWorkspace();
  const allowed = ["Brouillon", "Affectee", "En cours", "Livree", "Echec", "Annulee"];
  const status = value(formData, "status") ?? "Brouillon";
  if (!allowed.includes(status)) throw new Error("Statut invalide.");

  const { error } = await supa()
    .from("missions")
    .update({ status })
    .eq("id", value(formData, "id") ?? "")
    .eq("workspace", ws);
  if (error) throw new Error(`Supabase [update missions]: ${error.message}`);

  finalize(formData, "/missions");
}

export async function assignMission(formData: FormData) {
  await requireBackOffice();
  const ws = await getWorkspace();
  const id = value(formData, "id") ?? "";
  const driverId = await inWorkspace("employees", value(formData, "driver_id"));
  const vehicleId = await inWorkspace("vehicles", value(formData, "vehicle_id"));

  const { error } = await supa()
    .from("missions")
    .update({
      driver_id: driverId,
      vehicle_id: vehicleId,
      status: driverId || vehicleId ? "Affectee" : "Brouillon",
    })
    .eq("id", id)
    .eq("workspace", ws);
  if (error) throw new Error(`Supabase [assign mission]: ${error.message}`);

  finalize(formData, "/missions");
}

/**
 * Rattache une mission à une tournée : la mission hérite du chauffeur,
 * du véhicule et de la date. La tournée doit appartenir au même espace
 * et être encore ouverte (Planifiée / En cours).
 */
export async function attachMissionToTournee(formData: FormData) {
  await requireBackOffice();
  const ws = await getWorkspace();
  const missionId = value(formData, "id") ?? "";
  const tourneeId = value(formData, "tournee_id");

  if (!tourneeId) {
    // Une mission dont la tournée est facturée ne peut pas être détachée
    const { data: mission } = await supa()
      .from("missions")
      .select("tournee_id, billing_status, tournees(billed_invoice_id)")
      .eq("id", missionId)
      .eq("workspace", ws)
      .maybeSingle();
    const attached = mission as { tournee_id: string | null; tournees?: { billed_invoice_id: string | null } } | null;
    if (attached?.tournee_id && attached.tournees?.billed_invoice_id) {
      throw new Error("Mission rattachée à une tournée facturée — annule d'abord la facture.");
    }
    if (!attached?.tournee_id) {
      finalize(formData, "/missions");
      return;
    }

    const { error } = await supa()
      .from("missions")
      .update({ tournee_id: null, billing_status: "A facturer" })
      .eq("id", missionId)
      .eq("workspace", ws);
    if (error) throw new Error(`Supabase [detach mission]: ${error.message}`);
    finalize(formData, "/missions");
    return;
  }

  const { data: tournee, error: tourneeError } = await supa()
    .from("tournees")
    .select("driver_id, vehicle_id, scheduled_date, status")
    .eq("id", tourneeId)
    .eq("workspace", ws)
    .maybeSingle();
  if (tourneeError || !tournee) throw new Error("Tournée introuvable dans cet espace.");
  if (!["Planifiee", "En cours"].includes(tournee.status)) {
    throw new Error("Cette tournée n'est plus ouverte (terminée ou annulée).");
  }

  const { error } = await supa()
    .from("missions")
    .update({
      tournee_id: tourneeId,
      driver_id: tournee.driver_id,
      vehicle_id: tournee.vehicle_id,
      scheduled_date: tournee.scheduled_date,
      status: "Affectee",
    })
    .eq("id", missionId)
    .eq("workspace", ws);
  if (error) throw new Error(`Supabase [attach mission]: ${error.message}`);

  finalize(formData, "/missions");
}

/* ── Tournées ────────────────────────────────────────────────────────────── */

export async function createTournee(formData: FormData) {
  await requireBackOffice();
  const siteId = await inWorkspace("sites", value(formData, "site_id"));
  const companyId = await siteCompany(siteId);
  const driverId = await inWorkspace("employees", value(formData, "driver_id"));
  const vehicleId = await inWorkspace("vehicles", value(formData, "vehicle_id"));
  const clientId = await inWorkspace("clients", value(formData, "client_id"));
  const date = value(formData, "scheduled_date") ?? new Date().toISOString().slice(0, 10);
  const hours = numberValue(formData, "hours_estimated", -1);
  const reference =
    value(formData, "reference") ??
    `T-${date.slice(2, 4)}${date.slice(5, 7)}-${randomUUID().slice(0, 6).toUpperCase()}`;

  await insert("tournees", {
    id: randomUUID(),
    company_id: companyId,
    site_id: siteId,
    reference,
    name: value(formData, "name"),
    scheduled_date: date,
    status: "Planifiee",
    driver_id: driverId,
    vehicle_id: vehicleId,
    client_id: clientId,
    km_estimated: Math.max(0, numberValue(formData, "km_estimated")),
    hours_estimated: hours >= 0 ? hours : 7,
    revenue_flat: Math.max(0, numberValue(formData, "revenue_flat")),
    revenue_km_rate: Math.max(0, numberValue(formData, "revenue_km_rate")),
    toll_cost: Math.max(0, numberValue(formData, "toll_cost")),
    notes: value(formData, "notes"),
  });

  finalize(formData, "/tournees");
}

export async function updateTourneeStatus(formData: FormData) {
  await requireBackOffice();
  const ws = await getWorkspace();
  const allowed = ["Planifiee", "En cours", "Terminee", "Annulee"];
  const status = value(formData, "status") ?? "Planifiee";
  if (!allowed.includes(status)) throw new Error("Statut invalide.");
  const id = value(formData, "id") ?? "";

  // Une tournée déjà facturée ne change plus de statut
  const { data: current } = await supa()
    .from("tournees")
    .select("billed_invoice_id")
    .eq("id", id)
    .eq("workspace", ws)
    .maybeSingle();
  if (current?.billed_invoice_id) {
    throw new Error("Tournée déjà facturée — annule d'abord la facture pour la modifier.");
  }

  const { error } = await supa()
    .from("tournees")
    .update({ status })
    .eq("id", id)
    .eq("workspace", ws);
  if (error) throw new Error(`Supabase [update tournees]: ${error.message}`);

  finalize(formData, "/tournees");
}

/* ── Flotte : véhicules, coûts, maintenance ──────────────────────────────── */

export async function createVehicle(formData: FormData) {
  await requireBackOffice();
  const siteId = await inWorkspace("sites", value(formData, "site_id"));
  const companyId = await siteCompany(siteId);

  await insert("vehicles", {
    id: randomUUID(),
    company_id: companyId,
    site_id: siteId,
    plate: value(formData, "plate"),
    brand: value(formData, "brand") ?? "Non renseigné",
    model: value(formData, "model") ?? "",
    status: value(formData, "status") ?? "Actif",
    mileage: Math.max(0, numberValue(formData, "mileage")),
    next_inspection: value(formData, "next_inspection"),
    insurance_due_date: value(formData, "insurance_due_date"),
    fuel_type: value(formData, "fuel_type"),
    year: numberValue(formData, "year", 0) || null,
    monthly_cost: Math.max(0, numberValue(formData, "monthly_cost")),
    cost_per_km: Math.max(0, numberValue(formData, "cost_per_km")),
  });

  finalize(formData, "/vehicules");
}

export async function saveVehicleCosts(formData: FormData) {
  await requireBackOffice();
  const ws = await getWorkspace();
  const { error } = await supa()
    .from("vehicles")
    .update({
      monthly_cost: Math.max(0, numberValue(formData, "monthly_cost")),
      cost_per_km: Math.max(0, numberValue(formData, "cost_per_km")),
      status: value(formData, "status") ?? "Actif",
      mileage: Math.max(0, numberValue(formData, "mileage")),
    })
    .eq("id", value(formData, "id") ?? "")
    .eq("workspace", ws);
  if (error) throw new Error(`Supabase [vehicle costs]: ${error.message}`);

  finalize(formData, "/vehicules");
}

export async function createMaintenance(formData: FormData) {
  await requireBackOffice();
  const vehicleId = await inWorkspace("vehicles", value(formData, "vehicle_id"));
  if (!vehicleId) throw new Error("Véhicule introuvable dans cet espace.");

  await insert("maintenance_records", {
    id: randomUUID(),
    vehicle_id: vehicleId,
    type: value(formData, "type") ?? "Autre",
    date: value(formData, "date") ?? new Date().toISOString().slice(0, 10),
    cost: Math.max(0, numberValue(formData, "cost")),
    mileage: numberValue(formData, "mileage", 0) || null,
    provider: value(formData, "provider"),
    next_date: value(formData, "next_date"),
    notes: value(formData, "notes"),
  });

  // Le kilométrage saisi met à jour le véhicule s'il est plus récent
  const km = numberValue(formData, "mileage", 0);
  if (km > 0) {
    const ws = await getWorkspace();
    const { data: vehicle } = await supa()
      .from("vehicles")
      .select("mileage")
      .eq("id", vehicleId)
      .eq("workspace", ws)
      .maybeSingle();
    if (vehicle && km > (vehicle.mileage ?? 0)) {
      await supa().from("vehicles").update({ mileage: km }).eq("id", vehicleId).eq("workspace", ws);
    }
  }

  finalize(formData, "/vehicules");
}

/* ── Dossier salarié (bucket privé) ──────────────────────────────────────── */

export async function uploadEmployeeDocument(formData: FormData) {
  await requireBackOffice();
  const ws = await getWorkspace();
  const employeeId = await inWorkspace("employees", value(formData, "employee_id"));
  if (!employeeId) throw new Error("Salarié introuvable dans cet espace.");

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) throw new Error("Fichier manquant.");
  if (file.size > 10 * 1024 * 1024) throw new Error("Fichier trop lourd (10 Mo max).");
  const ALLOWED = ["image/jpeg", "image/png", "image/webp", "image/heic", "application/pdf"];
  if (!ALLOWED.includes(file.type)) throw new Error("Format accepté : JPEG, PNG, WEBP, HEIC ou PDF.");

  const docId = randomUUID();
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80);
  const path = `${ws}/${employeeId}/${docId}-${safeName}`;

  const buffer = Buffer.from(await file.arrayBuffer());
  const { error: uploadError } = await supa()
    .storage.from("employee-docs")
    .upload(path, buffer, { contentType: file.type });
  if (uploadError) throw new Error(`Stockage: ${uploadError.message}`);

  await insert("employee_documents", {
    id: docId,
    employee_id: employeeId,
    category: value(formData, "category") ?? "Autre",
    file_path: path,
    file_name: safeName,
    expires_on: value(formData, "expires_on"),
    notes: value(formData, "notes"),
  });

  finalize(formData, "/social/dossiers");
}

export async function deleteEmployeeDocument(formData: FormData) {
  await requireBackOffice();
  const ws = await getWorkspace();
  const id = value(formData, "id") ?? "";

  const { data: doc } = await supa()
    .from("employee_documents")
    .select("file_path")
    .eq("id", id)
    .eq("workspace", ws)
    .maybeSingle();
  if (!doc) throw new Error("Document introuvable.");

  await supa().storage.from("employee-docs").remove([doc.file_path]);
  const { error } = await supa().from("employee_documents").delete().eq("id", id).eq("workspace", ws);
  if (error) throw new Error(`Supabase [delete doc]: ${error.message}`);

  await logAudit("delete_employee_document", "employee_documents", id, undefined);
  finalize(formData, "/social/dossiers");
}

/* ── Grille tarifaire ────────────────────────────────────────────────────── */

export async function savePricingProfile(formData: FormData) {
  await requireBackOffice();
  const ws = await getWorkspace();
  const companyId = value(formData, "company_id");
  if (!companyId) throw new Error("Société manquante.");

  const row = {
    workspace: ws,
    company_id: companyId,
    base_fee: Math.max(0, numberValue(formData, "base_fee")),
    per_km: Math.max(0, numberValue(formData, "per_km")),
    adr_surcharge_pct: Math.max(0, numberValue(formData, "adr_surcharge_pct")),
    urgent_multiplier: Math.max(1, numberValue(formData, "urgent_multiplier", 1)),
    fuel_reference_price: Math.max(0, numberValue(formData, "fuel_reference_price", 1.6)),
    fuel_current_price: Math.max(0, numberValue(formData, "fuel_current_price", 1.6)),
    fuel_step_pct: Math.max(0, numberValue(formData, "fuel_step_pct", 0.5)),
  };

  const s = supa();
  const { data: existing } = await s
    .from("pricing_profiles")
    .select("id")
    .eq("workspace", ws)
    .eq("company_id", companyId)
    .maybeSingle();

  const { error } = existing
    ? await s.from("pricing_profiles").update(row).eq("id", existing.id)
    : await s.from("pricing_profiles").insert({ id: randomUUID(), ...row });
  if (error) throw new Error(`Supabase [pricing]: ${error.message}`);

  finalize(formData, "/tarifs");
}

/* ── Planning : tournées récurrentes ─────────────────────────────────────── */

export async function createRecurringTournees(formData: FormData) {
  await requireBackOffice();
  const ws = await getWorkspace();
  const siteId = await inWorkspace("sites", value(formData, "site_id"));
  const companyId = await siteCompany(siteId);
  const driverId = await inWorkspace("employees", value(formData, "driver_id"));
  const vehicleId = await inWorkspace("vehicles", value(formData, "vehicle_id"));
  const clientId = await inWorkspace("clients", value(formData, "client_id"));

  const startDate = value(formData, "scheduled_date") ?? new Date().toISOString().slice(0, 10);
  const type = (value(formData, "recurrence_type") ?? "hebdomadaire") as
    | "quotidien"
    | "hebdomadaire"
    | "mensuel";
  const count = Math.max(1, Math.min(120, numberValue(formData, "occurrences", 1)));
  const skipWeekends = Boolean(value(formData, "skip_weekends"));
  const groupId = randomUUID();
  const dates = recurrenceDates(startDate, type, count, skipWeekends);
  const hours = numberValue(formData, "hours_estimated", -1);
  const name = value(formData, "name");

  const rows = dates.map((date, index) => ({
    id: randomUUID(),
    workspace: ws,
    company_id: companyId,
    site_id: siteId,
    reference: `T-${date.slice(2, 4)}${date.slice(5, 7)}-${randomUUID().slice(0, 6).toUpperCase()}`,
    name: count > 1 ? `${name} (${index + 1}/${dates.length})` : name,
    scheduled_date: date,
    status: "Planifiee",
    driver_id: driverId,
    vehicle_id: vehicleId,
    client_id: clientId,
    recurrence_group_id: dates.length > 1 ? groupId : null,
    km_estimated: Math.max(0, numberValue(formData, "km_estimated")),
    hours_estimated: hours >= 0 ? hours : 7,
    revenue_flat: Math.max(0, numberValue(formData, "revenue_flat")),
    revenue_km_rate: Math.max(0, numberValue(formData, "revenue_km_rate")),
    toll_cost: Math.max(0, numberValue(formData, "toll_cost")),
    notes: value(formData, "notes"),
  }));

  if (rows.length === 0) throw new Error("Aucune date générée — vérifie la date de départ et la récurrence.");

  const { error } = await supa().from("tournees").insert(rows);
  if (error) throw new Error(`Supabase [tournées récurrentes]: ${error.message}`);

  await logAudit("create_tournees_recurrentes", "tournees", groupId, `${rows.length} tournées du ${dates[0]} au ${dates[dates.length - 1]}`);
  finalize(formData, "/planning");
}

/* ── Comptes chauffeurs (portail mobile) ─────────────────────────────────── */

export async function createDriverAccount(formData: FormData) {
  await requireBackOffice();
  const ws = await getWorkspace();
  const employeeId = await inWorkspace("employees", value(formData, "employee_id"));
  if (!employeeId) throw new Error("Salarié introuvable dans cet espace.");

  const email = (value(formData, "email") ?? "").toLowerCase();
  const password = value(formData, "password") ?? "";
  if (!email || password.length < 8) throw new Error("Email requis et mot de passe d'au moins 8 caractères.");

  const admin = supa();
  const { data: created, error: authError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    // Rôle et espace dans app_metadata : forcés côté serveur, le chauffeur ne
    // peut pas les modifier depuis son navigateur (contrairement à user_metadata).
    app_metadata: { app_role: "chauffeur", workspace: ws },
    user_metadata: { full_name: value(formData, "full_name") ?? email },
  });
  if (authError) throw new Error(`Compte: ${authError.message}`);

  const { error } = await admin
    .from("employees")
    .update({ auth_user_id: created.user.id, email })
    .eq("id", employeeId)
    .eq("workspace", ws);
  if (error) throw new Error(`Liaison salarié: ${error.message}`);

  await logAudit("create_driver_account", "employees", employeeId, email);
  finalize(formData, "/social/comptes");
}

export async function revokeDriverAccount(formData: FormData) {
  await requireBackOffice();
  const ws = await getWorkspace();
  const employeeId = value(formData, "employee_id") ?? "";

  const admin = supa();
  const { data: employee } = await admin
    .from("employees")
    .select("auth_user_id")
    .eq("id", employeeId)
    .eq("workspace", ws)
    .maybeSingle();
  if (!employee?.auth_user_id) throw new Error("Aucun compte lié à ce salarié.");

  await admin.auth.admin.deleteUser(employee.auth_user_id);
  await admin.from("employees").update({ auth_user_id: null }).eq("id", employeeId).eq("workspace", ws);

  await logAudit("revoke_driver_account", "employees", employeeId, undefined);
  finalize(formData, "/social/comptes");
}
