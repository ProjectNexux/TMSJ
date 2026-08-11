"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { supa } from "@/lib/db";

function value(formData: FormData, key: string) {
  const raw = formData.get(key);
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

function numberValue(formData: FormData, key: string) {
  const raw = value(formData, key);
  return raw ? Number(raw.replace(",", ".")) : 0;
}

async function siteCompany(siteId: string | null) {
  if (!siteId) return null;
  const { data } = await supa().from("sites").select("company_id").eq("id", siteId).maybeSingle();
  return data?.company_id ?? null;
}

async function insert(table: string, row: Record<string, unknown>) {
  const { error } = await supa().from(table).insert(row);
  if (error) throw new Error(`Supabase [insert ${table}]: ${error.message}`);
}

function finalize(formData: FormData, defaultPath: string) {
  const target = value(formData, "redirect_to");
  if (target && target.startsWith("/")) {
    revalidatePath(target);
    revalidatePath("/");
    redirect(target);
  }
  revalidatePath("/");
  revalidatePath(defaultPath);
}

export async function createTask(formData: FormData) {
  const siteId = value(formData, "site_id");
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
  const { error } = await supa()
    .from("tasks")
    .update({ status: value(formData, "status") ?? "A faire" })
    .eq("id", value(formData, "id") ?? "");
  if (error) throw new Error(`Supabase [update tasks]: ${error.message}`);

  finalize(formData, "/pilotage");
}

export async function createDocument(formData: FormData) {
  const siteId = value(formData, "site_id");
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
  const siteId = value(formData, "site_id");
  const companyId = value(formData, "company_id") ?? (await siteCompany(siteId));

  await insert("ledger_entries", {
    id: randomUUID(),
    label: value(formData, "label"),
    type: value(formData, "type") ?? "Depense",
    amount: numberValue(formData, "amount"),
    tax_rate: numberValue(formData, "tax_rate") || 20,
    status: value(formData, "status") ?? "A classer",
    period: value(formData, "period") ?? "2026-06",
    due_date: value(formData, "due_date"),
    company_id: companyId,
    site_id: siteId,
    attachment_required: 1,
  });

  finalize(formData, "/comptabilite");
}

export async function createEmployee(formData: FormData) {
  const siteId = value(formData, "site_id");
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

export async function createTournee(formData: FormData) {
  const siteId = value(formData, "site_id");
  const companyId = await siteCompany(siteId);
  const date = value(formData, "scheduled_date") ?? new Date().toISOString().slice(0, 10);
  const reference =
    value(formData, "reference") ??
    `T-${date.slice(2, 4)}${date.slice(5, 7)}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

  await insert("tournees", {
    id: randomUUID(),
    company_id: companyId,
    site_id: siteId,
    reference,
    name: value(formData, "name"),
    scheduled_date: date,
    status: "Planifiee",
    driver_id: value(formData, "driver_id"),
    vehicle_id: value(formData, "vehicle_id"),
    km_estimated: numberValue(formData, "km_estimated"),
    hours_estimated: numberValue(formData, "hours_estimated") || 7,
    revenue_flat: numberValue(formData, "revenue_flat"),
    revenue_km_rate: numberValue(formData, "revenue_km_rate"),
    toll_cost: numberValue(formData, "toll_cost"),
    notes: value(formData, "notes"),
  });

  finalize(formData, "/tournees");
}

export async function updateTourneeStatus(formData: FormData) {
  const { error } = await supa()
    .from("tournees")
    .update({ status: value(formData, "status") ?? "Planifiee" })
    .eq("id", value(formData, "id") ?? "");
  if (error) throw new Error(`Supabase [update tournees]: ${error.message}`);

  finalize(formData, "/tournees");
}
