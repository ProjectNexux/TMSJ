"use server";

import { guard } from "@/lib/action-guard";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { supa } from "@/lib/db";
import { getScope, getWorkspace } from "@/lib/workspace";
import { requireFinance } from "@/lib/session";
import { findInScope, scopedEmployeeIds, scopedSupa } from "@/lib/scope";
import { logAudit } from "@/lib/audit";
import { flashSuccess } from "@/lib/flash";
import { AUTO_FIELDS, DAILY_HOURS, aggregateDriverActivity, variablesFromRow, type AutoField } from "@/lib/payroll";

function value(formData: FormData, key: string) {
  const raw = formData.get(key);
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

/** Bornes par champ : ce qui n'a pas de sens est refusé avec un message clair, pas une erreur SQL. */
const BOUNDS: Record<string, { label: string; min: number; max: number }> = {
  worked_days: { label: "Jours travaillés", min: 0, max: 31 },
  overtime_hours: { label: "Heures supplémentaires", min: 0, max: 200 },
  unpaid_absence_hours: { label: "Heures d'absence", min: 0, max: 400 },
  bonus_amount: { label: "Prime", min: 0, max: 1_000_000 },
  deductions: { label: "Retenue", min: 0, max: 1_000_000 },
  km_allowance: { label: "Frais km", min: 0, max: 1_000_000 },
  meal_allowance_amount: { label: "Panier repas", min: 0, max: 1_000_000 },
  monthly_gross_salary: { label: "Brut mensuel", min: 0, max: 1_000_000 },
  employer_charges_pct: { label: "Charges patronales", min: 0, max: 100 },
  employee_charges_pct: { label: "Charges salariales", min: 0, max: 100 },
  contract_hours: { label: "Heures contractuelles", min: 1, max: 400 },
  meal_allowance_daily: { label: "Panier / jour", min: 0, max: 1000 },
};

/** « 1 234,56 » → 1234.56 ; NaN ou hors bornes → erreur lisible. */
function parseBounded(raw: string, key: string): number {
  const b = BOUNDS[key];
  const n = Number(raw.replace(/\s| /g, "").replace(",", "."));
  if (!Number.isFinite(n)) throw new Error(`${b?.label ?? key} : « ${raw} » n'est pas un nombre.`);
  if (b && (n < b.min || n > b.max)) throw new Error(`${b.label} : ${n} est hors bornes (${b.min} à ${b.max}).`);
  return n;
}

/** Champ numérique requis dans le formulaire ; vide = 0. */
function num(formData: FormData, key: string): number {
  const raw = value(formData, key);
  return raw === null ? 0 : parseBounded(raw, key);
}

/**
 * Champ numérique optionnel : `undefined` si absent du formulaire (on ne
 * touche pas à la colonne), `fallback` si vide, sinon la valeur — un « 0 »
 * explicite est bien enregistré 0.
 */
function numOrDefault(formData: FormData, key: string, fallback: number | null): number | null | undefined {
  if (!formData.has(key)) return undefined;
  const raw = value(formData, key);
  if (raw === null) return fallback;
  return parseBounded(raw, key);
}

function isPeriod(period: string) {
  return /^\d{4}-\d{2}$/.test(period) && Number(period.slice(5)) >= 1 && Number(period.slice(5)) <= 12;
}

/** Le salarié doit être dans l'espace ET dans le périmètre du compte (un chef de site ne touche que son site). */
async function employeeInScope(employeeId: string) {
  const ws = await getWorkspace();
  const scope = await getScope();
  const emp = await findInScope("employees", employeeId, ws, scope);
  if (!emp) throw new Error("Salarié introuvable ou hors de ton périmètre.");
  return { ws, scope, emp };
}

/** Sauvegarde des variables du mois pour un salarié (upsert). */
export const savePayrollVariables = guard(async function savePayrollVariables(formData: FormData) {
  await requireFinance();
  const employeeId = value(formData, "employee_id") ?? "";
  const period = value(formData, "period") ?? "";
  if (!isPeriod(period)) throw new Error("Période invalide.");
  const { ws } = await employeeInScope(employeeId);
  const s = supa();

  // Panier repas : vide = calcul automatique (jours × panier/jour), un montant = saisie manuelle.
  const meal = numOrDefault(formData, "meal_allowance_amount", null);

  const row: Record<string, unknown> = {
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
  if (meal !== undefined) row.meal_allowance_amount = meal;

  const { data: existingRaw } = await s
    .from("payroll_variables")
    .select("*")
    .eq("employee_id", employeeId)
    .eq("period", period)
    .eq("workspace", ws)
    .maybeSingle();

  if (existingRaw?.status === "Pret paie") throw new Error("Période verrouillée pour ce salarié.");

  // Un champ automatique modifié à la main devient « saisi » : le recalcul
  // depuis l'exploitation ne l'écrasera plus (voir recalcFromTournees).
  const existing = variablesFromRow(existingRaw);
  // Nouvelle ligne : toute valeur non nulle est une saisie ; ligne existante :
  // tout champ dont la valeur change.
  const manual = new Set<AutoField>(existing.manual_fields);
  for (const f of AUTO_FIELDS) {
    if (existingRaw ? Number(row[f]) !== existing[f] : Number(row[f]) !== 0) manual.add(f);
  }
  row.manual_fields = [...manual];

  const { error } = existingRaw
    ? await s.from("payroll_variables").update(row).eq("id", existingRaw.id)
    : await s.from("payroll_variables").insert({ id: randomUUID(), ...row });
  if (error) throw new Error(`Supabase [payroll]: ${error.message}`);

  await logAudit("save_payroll_variables", "payroll_variables", existingRaw?.id ?? null, `période ${period} · salarié ${employeeId}`);
  revalidatePath("/social/pre-paie");
});

/** Rend un salarié à l'automatique : ses champs « saisis » seront repris par le prochain recalcul. */
export const resetManualFields = guard(async function resetManualFields(formData: FormData) {
  await requireFinance();
  const employeeId = value(formData, "employee_id") ?? "";
  const period = value(formData, "period") ?? "";
  if (!isPeriod(period)) throw new Error("Période invalide.");
  const { ws } = await employeeInScope(employeeId);

  const { data, error } = await supa()
    .from("payroll_variables")
    .update({ manual_fields: [] })
    .eq("workspace", ws)
    .eq("employee_id", employeeId)
    .eq("period", period)
    .neq("status", "Pret paie")
    .select("id");
  if (error) throw new Error(`Supabase [payroll]: ${error.message}`);
  if (!data || data.length === 0) throw new Error("Ligne introuvable ou verrouillée.");
  await flashSuccess("Champs remis en automatique : clique sur « Recalculer » pour les réalimenter.");
  revalidatePath("/social/pre-paie");
});

/** Modification du socle de rémunération d'un salarié. */
export const saveEmployeePay = guard(async function saveEmployeePay(formData: FormData) {
  await requireFinance();
  const employeeId = value(formData, "employee_id") ?? "";
  const { ws } = await employeeInScope(employeeId);
  // Seuls les champs présents dans le formulaire sont écrits.
  const patch: Record<string, number | null> = {};
  const fields: [string, number | null][] = [
    ["monthly_gross_salary", null],
    ["employer_charges_pct", 42],
    ["employee_charges_pct", 22],
    ["contract_hours", 151.67],
    ["meal_allowance_daily", 0],
  ];
  for (const [key, fallback] of fields) {
    const v = numOrDefault(formData, key, fallback);
    if (v !== undefined) patch[key] = v;
  }
  if (Object.keys(patch).length === 0) throw new Error("Aucun champ à enregistrer.");
  const { error } = await supa().from("employees").update(patch).eq("id", employeeId).eq("workspace", ws);
  if (error) throw new Error(`Supabase [employee pay]: ${error.message}`);

  await logAudit("save_employee_pay", "employees", employeeId, `champs : ${Object.keys(patch).join(", ")}`);
  revalidatePath("/social/pre-paie");
  revalidatePath("/social");
});

/**
 * Recalcul depuis l'exploitation : relevé réel des chauffeurs (à défaut
 * l'estimation des tournées terminées) et absences de la période alimentent
 * jours travaillés, heures TMS, heures supp estimées et heures d'absence.
 *   • Tous les conducteurs du périmètre sont parcourus, y compris un salarié
 *     Sorti qui a encore une activité ou une ligne ce mois-ci.
 *   • Sans activité ni ligne : rien n'est créé. Sans activité mais avec une
 *     ligne : les champs automatiques repassent à 0.
 *   • Les champs modifiés à la main (`manual_fields`) et les champs manuels
 *     (prime, retenue, frais km, panier saisi) sont conservés. Le panier
 *     repas n'est jamais forcé : `null` = calcul automatique.
 *   • Les lignes verrouillées (« Prêt paie ») ne sont jamais écrasées.
 */
export const recalcFromTournees = guard(async function recalcFromTournees(formData: FormData) {
  await requireFinance();
  const ws = await getWorkspace();
  const s = supa();
  const period = value(formData, "period") ?? "";
  if (!isPeriod(period)) throw new Error("Période invalide.");

  const { data: driversRaw, error: drvErr } = await (await scopedSupa())
    .from("employees")
    .select("id, first_name, last_name, status")
    .eq("workspace", ws)
    .in("role", ["Chauffeur livreur", "Chef d'equipe"]);
  if (drvErr) throw new Error(`Supabase [conducteurs]: ${drvErr.message}`);
  const drivers = driversRaw ?? [];
  const ids = drivers.map((d) => d.id);

  const { data: existingRows, error: exErr } = await s.from("payroll_variables").select("*").eq("workspace", ws).eq("period", period);
  if (exErr) throw new Error(`Supabase [payroll]: ${exErr.message}`);
  const existingById = new Map((existingRows ?? []).map((r) => [r.employee_id, r]));

  const activity = await aggregateDriverActivity(ws, period, ids);
  let updated = 0;
  let skipped = 0;
  for (const emp of drivers) {
    const driver = activity.get(emp.id);
    const existingRaw = existingById.get(emp.id);
    if (existingRaw?.status === "Pret paie") continue;
    // Pas de ligne et pas d'activité : rien à créer (un Sorti sans activité n'apparaît pas).
    if (!existingRaw && !driver) continue;

    const existing = variablesFromRow(existingRaw);
    const manual = new Set<AutoField>(existing.manual_fields);
    const auto: Record<AutoField, number> = {
      worked_days: driver?.worked_days ?? 0,
      overtime_hours: driver ? Math.round(driver.overtime_estimate * 100) / 100 : 0,
      unpaid_absence_hours: (driver?.unpaid_absence_days ?? 0) * DAILY_HOURS,
    };
    const patch: Record<string, unknown> = {
      workspace: ws,
      employee_id: emp.id,
      period,
      tournees_done: driver?.tournees_done ?? 0,
      tms_hours: driver?.tms_hours ?? 0,
      tms_hours_source: driver?.tms_hours_source ?? null,
      auto_filled_at: new Date().toISOString(),
      status: "A valider",
    };
    for (const f of AUTO_FIELDS) {
      if (manual.has(f)) skipped += 1;
      else patch[f] = auto[f];
    }

    const { error: upErr } = existingRaw
      ? await s.from("payroll_variables").update(patch).eq("id", existingRaw.id)
      : await s.from("payroll_variables").insert({ id: randomUUID(), ...patch, manual_fields: [] });
    if (upErr) throw new Error(`Pré-paie ${emp.first_name} ${emp.last_name}: ${upErr.message}`);
    updated += 1;
  }

  await logAudit("recalc_payroll", "payroll_variables", null, `période ${period} · ${updated} ligne(s)`);
  await flashSuccess(`${updated} ligne(s) recalculée(s)${skipped ? ` · ${skipped} champ(s) saisi(s) à la main conservé(s)` : ""}.`);
  revalidatePath("/social/pre-paie");
});

/** Verrouille la période : les lignes du périmètre passent « Prêt paie ». */
export const lockPeriod = guard(async function lockPeriod(formData: FormData) {
  await requireFinance();
  const ws = await getWorkspace();
  const period = value(formData, "period") ?? "";
  if (!isPeriod(period)) throw new Error("Période invalide.");

  // Un chef de site ou un gérant de société ne verrouille que ses salariés.
  const ids = await scopedEmployeeIds(ws);
  let q = supa().from("payroll_variables").update({ status: "Pret paie" }).eq("workspace", ws).eq("period", period);
  if (ids !== null) {
    if (ids.length === 0) throw new Error("Aucun salarié dans ton périmètre.");
    q = q.in("employee_id", ids);
  }
  const { error } = await q;
  if (error) throw new Error(`Supabase [lock period]: ${error.message}`);

  await logAudit("lock_payroll_period", "payroll_variables", null, `période ${period}`);
  revalidatePath("/social/pre-paie");
});
