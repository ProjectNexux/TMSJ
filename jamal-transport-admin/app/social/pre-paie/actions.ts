"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { supa } from "@/lib/db";
import { getDriverActivity } from "@/lib/tournees";
import { getWorkspace } from "@/lib/workspace";
import { requireBackOffice } from "@/lib/session";

function value(formData: FormData, key: string) {
  const raw = formData.get(key);
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

function num(formData: FormData, key: string) {
  const raw = value(formData, key);
  return raw ? Number(raw.replace(",", ".")) : 0;
}

/** Sauvegarde des variables du mois pour un salarié (upsert). */
export async function savePayrollVariables(formData: FormData) {
  await requireBackOffice();
  const ws = await getWorkspace();
  const s = supa();
  const employeeId = value(formData, "employee_id") ?? "";
  const period = value(formData, "period") ?? "";
  if (!/^\d{4}-\d{2}$/.test(period)) throw new Error("Période invalide.");

  // Le salarié doit appartenir à l'espace courant
  const { data: emp } = await s
    .from("employees")
    .select("id")
    .eq("id", employeeId)
    .eq("workspace", ws)
    .maybeSingle();
  if (!emp) throw new Error("Salarié introuvable dans cet espace.");

  const row = {
    workspace: ws,
    employee_id: employeeId,
    period,
    overtime_hours: num(formData, "overtime_hours"),
    bonus_amount: num(formData, "bonus_amount"),
    deductions: num(formData, "deductions"),
    worked_days: num(formData, "worked_days"),
    km_allowance: num(formData, "km_allowance"),
    unpaid_absence_hours: num(formData, "unpaid_absence_hours"),
    status: "A valider",
  };

  const { data: existing } = await s
    .from("payroll_variables")
    .select("id, status")
    .eq("employee_id", employeeId)
    .eq("period", period)
    .eq("workspace", ws)
    .maybeSingle();

  if (existing?.status === "Pret paie") throw new Error("Période verrouillée pour ce salarié.");

  const { error } = existing
    ? await s.from("payroll_variables").update(row).eq("id", existing.id)
    : await s.from("payroll_variables").insert({ id: randomUUID(), ...row });
  if (error) throw new Error(`Supabase [payroll]: ${error.message}`);

  revalidatePath("/social/pre-paie");
}

/** Modification du socle de rémunération d'un salarié. */
export async function saveEmployeePay(formData: FormData) {
  await requireBackOffice();
  const ws = await getWorkspace();
  const { error } = await supa()
    .from("employees")
    .update({
      monthly_gross_salary: num(formData, "monthly_gross_salary") || null,
      employer_charges_pct: num(formData, "employer_charges_pct") || 42,
      employee_charges_pct: num(formData, "employee_charges_pct") || 22,
      contract_hours: num(formData, "contract_hours") || 151.67,
      meal_allowance_daily: num(formData, "meal_allowance_daily"),
    })
    .eq("id", value(formData, "employee_id") ?? "")
    .eq("workspace", ws);
  if (error) throw new Error(`Supabase [employee pay]: ${error.message}`);

  revalidatePath("/social/pre-paie");
}

/**
 * Recalcul depuis l'exploitation : les tournées réalisées de la période
 * alimentent jours travaillés, heures TMS et heures supp estimées.
 * Les lignes déjà verrouillées (« Prêt paie ») ne sont jamais écrasées.
 */
export async function recalcFromTournees(formData: FormData) {
  await requireBackOffice();
  const ws = await getWorkspace();
  const s = supa();
  const period = value(formData, "period") ?? "";
  const activity = await getDriverActivity(period);

  for (const driver of activity) {
    const { data: existing } = await s
      .from("payroll_variables")
      .select("id, status")
      .eq("employee_id", driver.driver_id)
      .eq("period", period)
      .eq("workspace", ws)
      .maybeSingle();

    if (existing?.status === "Pret paie") continue;

    const patch = {
      workspace: ws,
      employee_id: driver.driver_id,
      period,
      worked_days: driver.days,
      overtime_hours: Math.round(driver.overtime_estimate * 100) / 100,
      tournees_done: driver.tournees,
      tms_hours: driver.hours,
      auto_filled_at: new Date().toISOString(),
      status: "A valider",
    };

    const { error: upErr } = existing
      ? await s.from("payroll_variables").update(patch).eq("id", existing.id)
      : await s.from("payroll_variables").insert({ id: randomUUID(), ...patch });
    if (upErr) throw new Error(`Pré-paie ${driver.driver_name}: ${upErr.message}`);
  }

  revalidatePath("/social/pre-paie");
}

/** Verrouille la période : toutes les lignes passent « Prêt paie ». */
export async function lockPeriod(formData: FormData) {
  await requireBackOffice();
  const ws = await getWorkspace();
  const period = value(formData, "period") ?? "";
  const { error } = await supa()
    .from("payroll_variables")
    .update({ status: "Pret paie" })
    .eq("workspace", ws)
    .eq("period", period);
  if (error) throw new Error(`Supabase [lock period]: ${error.message}`);

  revalidatePath("/social/pre-paie");
}
