"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { one, run } from "@/lib/db";

function value(formData: FormData, key: string) {
  const raw = formData.get(key);
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

function numberValue(formData: FormData, key: string) {
  const raw = value(formData, key);
  return raw ? Number(raw.replace(",", ".")) : 0;
}

function siteCompany(siteId: string | null) {
  if (!siteId) return null;
  return one<{ company_id: string }>("SELECT company_id FROM sites WHERE id = ?", [siteId])?.company_id ?? null;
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
  run(
    `INSERT INTO tasks (id, title, domain, priority, status, due_date, owner, company_id, site_id, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      randomUUID(),
      value(formData, "title"),
      value(formData, "domain") ?? "Operations",
      value(formData, "priority") ?? "Moyenne",
      "A faire",
      value(formData, "due_date"),
      value(formData, "owner") ?? "A assigner",
      explicitCompanyId ?? siteCompany(siteId),
      siteId,
      value(formData, "notes")
    ]
  );

  finalize(formData, "/pilotage");
}

export async function updateTaskStatus(formData: FormData) {
  run("UPDATE tasks SET status = ? WHERE id = ?", [
    value(formData, "status") ?? "A faire",
    value(formData, "id")
  ]);

  finalize(formData, "/pilotage");
}

export async function createDocument(formData: FormData) {
  const siteId = value(formData, "site_id");
  const companyId = value(formData, "company_id") ?? siteCompany(siteId);
  run(
    `INSERT INTO documents (id, title, category, status, due_date, owner_type, owner_name, company_id, site_id, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      randomUUID(),
      value(formData, "title"),
      value(formData, "category") ?? "Administratif",
      value(formData, "status") ?? "A classer",
      value(formData, "due_date"),
      value(formData, "owner_type") ?? "Site",
      value(formData, "owner_name") ?? "Non renseigne",
      companyId,
      siteId,
      value(formData, "notes")
    ]
  );

  finalize(formData, "/documents");
}

export async function createLedgerEntry(formData: FormData) {
  const siteId = value(formData, "site_id");
  const companyId = value(formData, "company_id") ?? siteCompany(siteId);
  run(
    `INSERT INTO ledger_entries (id, label, type, amount, tax_rate, status, period, due_date, company_id, site_id, attachment_required)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      randomUUID(),
      value(formData, "label"),
      value(formData, "type") ?? "Depense",
      numberValue(formData, "amount"),
      numberValue(formData, "tax_rate") || 20,
      value(formData, "status") ?? "A classer",
      value(formData, "period") ?? "2026-06",
      value(formData, "due_date"),
      companyId,
      siteId,
      1
    ]
  );

  finalize(formData, "/comptabilite");
}

export async function createEmployee(formData: FormData) {
  const siteId = value(formData, "site_id");
  const companyId = siteCompany(siteId);

  run(
    `INSERT INTO employees (id, first_name, last_name, role, contract_type, status, hire_date, email, phone, company_id, site_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      randomUUID(),
      value(formData, "first_name"),
      value(formData, "last_name"),
      value(formData, "role") ?? "Chauffeur livreur",
      value(formData, "contract_type") ?? "CDI",
      "Actif",
      value(formData, "hire_date") ?? new Date().toISOString().slice(0, 10),
      value(formData, "email"),
      value(formData, "phone"),
      companyId,
      siteId
    ]
  );

  finalize(formData, "/social");
}
