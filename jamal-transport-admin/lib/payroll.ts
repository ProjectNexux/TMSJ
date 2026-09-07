/**
 * lib/payroll.ts — moteur de pré-paie (modèle Pikka, réécrit).
 *
 * Estimations indicatives à transmettre au cabinet de paie — pas un calcul
 * légal exact. Convention transport :
 *   • base = brut mensuel (heures contractuelles, défaut 151,67 h = 35 h)
 *   • heures supp : +25 % les 8 premières de CHAQUE SEMAINE (L3121-36), +50 %
 *     au-delà. La saisie est mensuelle (pas de détail hebdo en bêta) : on
 *     applique le seuil 8 h × nombre de semaines commençant dans le mois
 *     (4 ou 5 lundis) — approximation mensuelle, documentée sur l'écran.
 *   • panier repas & frais km : non soumis à cotisations, ajoutés au net
 *   • cotisations salariales ~22 %, patronales ~42 % (paramétrables / salarié)
 *
 * Lien avec l'exploitation : les tournées réalisées et le relevé d'activité
 * des chauffeurs alimentent automatiquement les variables (jours travaillés,
 * heures, heures supp estimées, absences) — voir aggregateDriverActivity ici
 * et recalcFromTournees dans app/social/pre-paie/actions.ts.
 */

import { supa, unwrap } from "@/lib/db";
import { scopedSupa } from "@/lib/scope";
import { getWorkspace } from "@/lib/workspace";
import { nextPeriodStart } from "@/lib/format";
import { parisDay, parisMidnightIso } from "@/lib/driving-time";
import { addDays, inBatches } from "@/lib/rse";

/** 8 premières heures supp de chaque semaine majorées 25 % (L3121-36). */
export const OT25_HOURS_PER_WEEK = 8;
export const OT25_RATE = 1.25;
export const OT50_RATE = 1.5;
/** Heures d'une journée de travail (35 h / 5) : au-delà, candidates heures supp ; base des absences. */
export const DAILY_HOURS = 7;

/** Nombre de semaines commençant dans le mois = nombre de lundis (4 ou 5). */
export function weeksInPeriod(period: string): number {
  const [y, m] = period.split("-").map(Number);
  if (!y || !m) return 4;
  let mondays = 0;
  const d = new Date(Date.UTC(y, m - 1, 1));
  while (d.getUTCMonth() === m - 1) {
    if (d.getUTCDay() === 1) mondays += 1;
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return mondays || 4;
}

/** Seuil mensuel des heures à 25 % : 8 h × semaines du mois (32 ou 40 h). */
export function ot25Threshold(period: string): number {
  return OT25_HOURS_PER_WEEK * weeksInPeriod(period);
}

/** Champs que « Recalculer » alimente ; une saisie manuelle les protège (manual_fields). */
export const AUTO_FIELDS = ["worked_days", "overtime_hours", "unpaid_absence_hours"] as const;
export type AutoField = (typeof AUTO_FIELDS)[number];

export type PayrollEmployee = {
  id: string;
  first_name: string;
  last_name: string;
  role: string;
  status: string;
  site_id: string;
  site_name: string;
  monthly_gross_salary: number | null;
  employer_charges_pct: number;
  employee_charges_pct: number;
  contract_hours: number;
  meal_allowance_daily: number;
};

export type PayrollVariables = {
  id: string | null;
  overtime_hours: number;
  bonus_amount: number;
  deductions: number;
  worked_days: number;
  /** null = panier automatique (jours × panier/jour) ; un montant = saisie manuelle. */
  meal_allowance_amount: number | null;
  km_allowance: number;
  unpaid_absence_hours: number;
  status: string;
  auto_filled_at: string | null;
  tournees_done: number;
  tms_hours: number;
  /** Origine des heures TMS : relevé réel du chauffeur, estimation des tournées, ou les deux. */
  tms_hours_source: "reel" | "estime" | "mixte" | null;
  /** Champs automatiques modifiés à la main : le recalcul ne les écrase plus. */
  manual_fields: AutoField[];
};

export type PayrollComputation = {
  base_salary: number;
  hourly_rate: number;
  absence_deduction: number;
  ot25_threshold: number;
  overtime_hours_25: number;
  overtime_hours_50: number;
  overtime_pay: number;
  meal_allowance: number;
  km_allowance: number;
  bonus: number;
  deductions: number;
  gross_taxable: number;
  employee_charges: number;
  net_before_allowances: number;
  net_payable: number;
  employer_charges: number;
  total_employer_cost: number;
};

export type PayrollLine = {
  employee: PayrollEmployee;
  variables: PayrollVariables;
  computation: PayrollComputation;
};

export const EMPTY_VARIABLES: PayrollVariables = {
  id: null,
  overtime_hours: 0,
  bonus_amount: 0,
  deductions: 0,
  worked_days: 0,
  meal_allowance_amount: null,
  km_allowance: 0,
  unpaid_absence_hours: 0,
  status: "A valider",
  auto_filled_at: null,
  tournees_done: 0,
  tms_hours: 0,
  tms_hours_source: null,
  manual_fields: [],
};

export function computePayroll(employee: PayrollEmployee, v: PayrollVariables, period?: string): PayrollComputation {
  const base = employee.monthly_gross_salary ?? 0;
  const contractHours = employee.contract_hours > 0 ? employee.contract_hours : 151.67;
  const hourlyRate = base / contractHours;

  const absenceDeduction = (v.unpaid_absence_hours ?? 0) * hourlyRate;

  const threshold = period ? ot25Threshold(period) : OT25_HOURS_PER_WEEK * 4;
  const ot = Math.max(0, v.overtime_hours ?? 0);
  const ot25 = Math.min(ot, threshold);
  const ot50 = Math.max(0, ot - threshold);
  const overtimePay = ot25 * hourlyRate * OT25_RATE + ot50 * hourlyRate * OT50_RATE;

  const mealAllowance =
    v.meal_allowance_amount ?? (v.worked_days ?? 0) * (employee.meal_allowance_daily ?? 0);

  const grossTaxable = Math.max(0, base - absenceDeduction + overtimePay + (v.bonus_amount ?? 0));
  const employeeCharges = grossTaxable * ((employee.employee_charges_pct ?? 22) / 100);
  const netBefore = grossTaxable - employeeCharges;
  const netPayable = netBefore + mealAllowance + (v.km_allowance ?? 0) - (v.deductions ?? 0);
  const employerCharges = grossTaxable * ((employee.employer_charges_pct ?? 42) / 100);

  return {
    base_salary: base,
    hourly_rate: hourlyRate,
    absence_deduction: absenceDeduction,
    ot25_threshold: threshold,
    overtime_hours_25: ot25,
    overtime_hours_50: ot50,
    overtime_pay: overtimePay,
    meal_allowance: mealAllowance,
    km_allowance: v.km_allowance ?? 0,
    bonus: v.bonus_amount ?? 0,
    deductions: v.deductions ?? 0,
    gross_taxable: grossTaxable,
    employee_charges: employeeCharges,
    net_before_allowances: netBefore,
    net_payable: netPayable,
    employer_charges: employerCharges,
    total_employer_cost: grossTaxable + employerCharges + mealAllowance + (v.km_allowance ?? 0),
  };
}

/** Ligne `payroll_variables` brute → variables typées. */
export function variablesFromRow(v: Record<string, unknown> | null | undefined): PayrollVariables {
  if (!v) return { ...EMPTY_VARIABLES };
  const n = (x: unknown) => (typeof x === "number" ? x : Number(x ?? 0)) || 0;
  const src = v.tms_hours_source;
  const manual = Array.isArray(v.manual_fields)
    ? v.manual_fields.filter((f): f is AutoField => (AUTO_FIELDS as readonly string[]).includes(String(f)))
    : [];
  return {
    id: v.id ? String(v.id) : null,
    overtime_hours: n(v.overtime_hours),
    bonus_amount: n(v.bonus_amount),
    deductions: n(v.deductions),
    worked_days: n(v.worked_days),
    meal_allowance_amount: v.meal_allowance_amount === null || v.meal_allowance_amount === undefined ? null : n(v.meal_allowance_amount),
    km_allowance: n(v.km_allowance),
    unpaid_absence_hours: n(v.unpaid_absence_hours),
    status: typeof v.status === "string" && v.status ? v.status : "A valider",
    auto_filled_at: typeof v.auto_filled_at === "string" ? v.auto_filled_at : null,
    tournees_done: n(v.tournees_done),
    tms_hours: n(v.tms_hours),
    tms_hours_source: src === "reel" || src === "estime" || src === "mixte" ? src : null,
    manual_fields: manual,
  };
}

/**
 * Lignes de pré-paie de la période : salariés présents (Actif ou Absence)
 * + tout salarié ayant déjà une ligne de variables pour ce mois (un salarié
 * Sorti reste dans la pré-paie de son dernier mois).
 */
export async function getPayrollLines(period: string): Promise<PayrollLine[]> {
  const ws = await getWorkspace();
  const s = await scopedSupa();

  const [employeesRes, variablesRes] = await Promise.all([
    s
      .from("employees")
      .select("id, first_name, last_name, role, status, site_id, monthly_gross_salary, employer_charges_pct, employee_charges_pct, contract_hours, meal_allowance_daily, sites(name)")
      .eq("workspace", ws),
    s.from("payroll_variables").select("*").eq("workspace", ws).eq("period", period),
  ]);

  const employees = unwrap<any[]>(employeesRes, "payroll employees");
  const variables = unwrap<any[]>(variablesRes, "payroll variables");
  const withRow = new Set(variables.map((x) => x.employee_id));

  return employees
    .filter((e) => e.status === "Actif" || e.status === "Absence" || withRow.has(e.id))
    .map((e) => {
      const v = variables.find((x) => x.employee_id === e.id);
      const employee: PayrollEmployee = {
        id: e.id,
        first_name: e.first_name,
        last_name: e.last_name,
        role: e.role,
        status: e.status,
        site_id: e.site_id,
        site_name: e.sites?.name ?? "",
        monthly_gross_salary: e.monthly_gross_salary,
        employer_charges_pct: e.employer_charges_pct ?? 42,
        employee_charges_pct: e.employee_charges_pct ?? 22,
        contract_hours: e.contract_hours ?? 151.67,
        meal_allowance_daily: e.meal_allowance_daily ?? 0,
      };
      const vars = variablesFromRow(v);
      return { employee, variables: vars, computation: computePayroll(employee, vars, period) };
    })
    .sort(
      (a, b) =>
        a.employee.site_name.localeCompare(b.employee.site_name) ||
        a.employee.last_name.localeCompare(b.employee.last_name)
    );
}

export type PayrollTotals = {
  employees: number;
  gross_taxable: number;
  overtime_hours: number;
  allowances: number;
  net_payable: number;
  employer_cost: number;
};

export function payrollTotals(lines: PayrollLine[]): PayrollTotals {
  return {
    employees: lines.length,
    gross_taxable: lines.reduce((s, l) => s + l.computation.gross_taxable, 0),
    overtime_hours: lines.reduce((s, l) => s + l.variables.overtime_hours, 0),
    allowances: lines.reduce((s, l) => s + l.computation.meal_allowance + l.computation.km_allowance, 0),
    net_payable: lines.reduce((s, l) => s + l.computation.net_payable, 0),
    employer_cost: lines.reduce((s, l) => s + l.computation.total_employer_cost, 0),
  };
}

/* ── Agrégation exploitation → variables de paie ─────────────────────────── */

/** Statuts d'absence pris en compte (la table n'a pas de statut « Approuvée » : « En cours » = absence effective). */
export const ABSENCE_COUNTED_STATUSES = ["En cours", "Approuvee", "Validee", "Terminee"];
/** Types d'absence NON rémunérés : jours retirés ET heures déduites du brut. */
export const UNPAID_ABSENCE_TYPES = ["Sans solde", "Conge sans solde", "Absence injustifiee"];

export type DriverPeriodActivity = {
  employee_id: string;
  /** Jours avec activité (tournée terminée ou relevé réel). */
  worked_days: number;
  tournees_done: number;
  /** Heures TMS : réel (driver_activities) quand il existe pour le jour, sinon estimation de la tournée terminée. */
  tms_hours: number;
  tms_hours_source: "reel" | "estime" | "mixte" | null;
  /** Σ max(0, heures du jour − 7 h) : candidates heures supp (convention mensuelle, cf. en-tête). */
  overtime_estimate: number;
  /** Jours d'absence (lun.–ven., hors jours travaillés) de type non rémunéré. */
  unpaid_absence_days: number;
  /** Jours d'absence d'un autre type (maladie, congés…) : information seulement. */
  other_absence_days: number;
};

/** Heures par jour : le réel prime sur l'estimation. Exportée pour les tests. */
export function mergeDayHours(
  realByDay: Map<string, number>,
  estimatedByDay: Map<string, number>
): { hours: number; days: number; overtime: number; source: DriverPeriodActivity["tms_hours_source"] } {
  let hours = 0;
  let overtime = 0;
  let real = 0;
  let est = 0;
  for (const day of new Set([...realByDay.keys(), ...estimatedByDay.keys()])) {
    const r = realByDay.get(day) ?? 0;
    const h = r > 0 ? r : (estimatedByDay.get(day) ?? 0);
    if (h <= 0) continue;
    if (r > 0) real += 1;
    else est += 1;
    hours += h;
    overtime += Math.max(0, h - DAILY_HOURS);
  }
  const source = real && est ? "mixte" : real ? "reel" : est ? "estime" : null;
  return { hours: Math.round(hours * 100) / 100, days: real + est, overtime: Math.round(overtime * 100) / 100, source };
}

/** Jours calendaires lun.–ven. de [start, end] ∩ période, hors `exclude`. Exportée pour les tests. */
export function absenceWeekdays(start: string, end: string, period: string, exclude: Set<string>): string[] {
  const from = start > `${period}-01` ? start : `${period}-01`;
  const toExcl = nextPeriodStart(period);
  const out: string[] = [];
  const d = new Date(`${from}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return out;
  for (let i = 0; i < 62; i++) {
    const iso = d.toISOString().slice(0, 10);
    if (iso >= toExcl || iso > end) break;
    const dow = d.getUTCDay();
    if (dow >= 1 && dow <= 5 && !exclude.has(iso)) out.push(iso);
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

/**
 * Activité d'une période (yyyy-mm) pour les chauffeurs donnés, à partir de :
 *   • `driver_activities` (conduite + travail, hors repos/disponibilité) —
 *     le relevé RÉEL que /social/temps-conduite affiche ;
 *   • `tournees` Terminee (hours_estimated) — repli pour les jours sans relevé ;
 *   • `absences` (statut effectif) — jours non travaillés.
 * Requêtes par lots de 100 ids ; aucune boucle de requêtes par chauffeur.
 */
export async function aggregateDriverActivity(ws: string, period: string, employeeIds: string[]): Promise<Map<string, DriverPeriodActivity>> {
  const out = new Map<string, DriverPeriodActivity>();
  if (employeeIds.length === 0) return out;
  const periodStart = `${period}-01`;
  const periodEndExcl = nextPeriodStart(period);
  const fromIso = parisMidnightIso(periodStart);
  const toIso = parisMidnightIso(periodEndExcl);
  const now = new Date().toISOString();
  const s = supa();

  const [tournees, activities, absences] = await Promise.all([
    inBatches(employeeIds, async (batch) =>
      unwrap<any[]>(
        await s
          .from("tournees")
          .select("driver_id, scheduled_date, hours_estimated")
          .eq("workspace", ws)
          .in("driver_id", batch)
          .eq("status", "Terminee")
          .gte("scheduled_date", periodStart)
          .lt("scheduled_date", periodEndExcl),
        "payroll tournees"
      )
    ),
    inBatches(employeeIds, async (batch) =>
      unwrap<any[]>(
        await s
          .from("driver_activities")
          .select("employee_id, kind, started_at, ended_at")
          .eq("workspace", ws)
          .in("employee_id", batch)
          .in("kind", ["conduite", "travail"])
          .lt("started_at", toIso)
          .or(`ended_at.is.null,ended_at.gte.${fromIso}`),
        "payroll activities"
      )
    ),
    inBatches(employeeIds, async (batch) =>
      unwrap<any[]>(
        await s
          .from("absences")
          .select("employee_id, type, start_date, end_date, status")
          .eq("workspace", ws)
          .in("employee_id", batch)
          .in("status", ABSENCE_COUNTED_STATUSES)
          .lt("start_date", periodEndExcl)
          .gte("end_date", periodStart),
        "payroll absences"
      )
    ),
  ]);

  const estByDriver = new Map<string, Map<string, number>>();
  const tourneesByDriver = new Map<string, number>();
  for (const t of tournees) {
    const m = estByDriver.get(t.driver_id) ?? new Map<string, number>();
    m.set(t.scheduled_date, (m.get(t.scheduled_date) ?? 0) + Number(t.hours_estimated ?? 0));
    estByDriver.set(t.driver_id, m);
    tourneesByDriver.set(t.driver_id, (tourneesByDriver.get(t.driver_id) ?? 0) + 1);
  }

  // Réel : découpé par jour Paris, borné à la période et à maintenant
  // (un bloc resté ouvert compte jusqu'à maintenant, comme à l'écran RSE).
  const realByDriver = new Map<string, Map<string, number>>();
  const from = Date.parse(fromIso);
  const to = Math.min(Date.parse(toIso), Date.parse(now));
  for (const a of activities) {
    let cursor = Math.max(Date.parse(a.started_at), from);
    const end = Math.min(a.ended_at ? Date.parse(a.ended_at) : Date.parse(now), to);
    let guard = 0;
    while (cursor < end && guard++ < 40) {
      const day = parisDay(new Date(cursor).toISOString());
      const boundary = Math.min(end, Date.parse(parisMidnightIso(addDays(day, 1))));
      const m = realByDriver.get(a.employee_id) ?? new Map<string, number>();
      m.set(day, (m.get(day) ?? 0) + (boundary - cursor) / 3600000);
      realByDriver.set(a.employee_id, m);
      cursor = boundary;
    }
  }

  for (const id of employeeIds) {
    const real = realByDriver.get(id) ?? new Map<string, number>();
    const est = estByDriver.get(id) ?? new Map<string, number>();
    const merged = mergeDayHours(real, est);
    const workedDays = new Set([...real.keys(), ...est.keys()].filter((d) => (real.get(d) ?? 0) > 0 || (est.get(d) ?? 0) > 0));
    let unpaid = 0;
    let other = 0;
    for (const ab of absences.filter((x) => x.employee_id === id)) {
      // Un jour avec une tournée réalisée n'est pas un jour d'absence.
      const days = absenceWeekdays(ab.start_date, ab.end_date, period, workedDays).length;
      if (UNPAID_ABSENCE_TYPES.includes(ab.type)) unpaid += days;
      else other += days;
    }
    const tourneesDone = tourneesByDriver.get(id) ?? 0;
    if (merged.days === 0 && tourneesDone === 0 && unpaid === 0 && other === 0) continue;
    out.set(id, {
      employee_id: id,
      worked_days: merged.days,
      tournees_done: tourneesDone,
      tms_hours: merged.hours,
      tms_hours_source: merged.source,
      overtime_estimate: merged.overtime,
      unpaid_absence_days: unpaid,
      other_absence_days: other,
    });
  }
  return out;
}
