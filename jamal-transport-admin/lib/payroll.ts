/**
 * lib/payroll.ts — moteur de pré-paie (modèle Pikka, réécrit).
 *
 * Estimations indicatives à transmettre au cabinet de paie — pas un calcul
 * légal exact. Convention transport :
 *   • base = brut mensuel (heures contractuelles, défaut 151,67 h = 35 h)
 *   • heures supp : +25 % les 8 premières du mois, +50 % au-delà
 *   • panier repas & frais km : non soumis à cotisations, ajoutés au net
 *   • cotisations salariales ~22 %, patronales ~42 % (paramétrables / salarié)
 *
 * Lien avec l'exploitation : les tournées réalisées alimentent automatiquement
 * les variables (jours travaillés, heures, heures supp estimées) — voir
 * recalcFromTournees dans app/social/pre-paie/actions.ts.
 */

import { supa, unwrap } from "@/lib/db";
import { getWorkspace } from "@/lib/workspace";

export const OT25_THRESHOLD = 8;   // 8 premières heures supp majorées 25 %
export const OT25_RATE = 1.25;
export const OT50_RATE = 1.5;

export type PayrollEmployee = {
  id: string;
  first_name: string;
  last_name: string;
  role: string;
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
  meal_allowance_amount: number | null;
  km_allowance: number;
  unpaid_absence_hours: number;
  status: string;
  auto_filled_at: string | null;
  tournees_done: number;
  tms_hours: number;
};

export type PayrollComputation = {
  base_salary: number;
  hourly_rate: number;
  absence_deduction: number;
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

const EMPTY_VARIABLES: PayrollVariables = {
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
};

export function computePayroll(employee: PayrollEmployee, v: PayrollVariables): PayrollComputation {
  const base = employee.monthly_gross_salary ?? 0;
  const contractHours = employee.contract_hours > 0 ? employee.contract_hours : 151.67;
  const hourlyRate = base / contractHours;

  const absenceDeduction = (v.unpaid_absence_hours ?? 0) * hourlyRate;

  const ot = Math.max(0, v.overtime_hours ?? 0);
  const ot25 = Math.min(ot, OT25_THRESHOLD);
  const ot50 = Math.max(0, ot - OT25_THRESHOLD);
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

/** Lignes de pré-paie de la période : salariés actifs + leurs variables. */
export async function getPayrollLines(period: string): Promise<PayrollLine[]> {
  const ws = await getWorkspace();
  const s = supa();

  const [employeesRes, variablesRes] = await Promise.all([
    s
      .from("employees")
      .select("id, first_name, last_name, role, monthly_gross_salary, employer_charges_pct, employee_charges_pct, contract_hours, meal_allowance_daily, sites(name)")
      .eq("workspace", ws)
      .eq("status", "Actif"),
    s.from("payroll_variables").select("*").eq("workspace", ws).eq("period", period),
  ]);

  const employees = unwrap<any[]>(employeesRes, "payroll employees");
  const variables = unwrap<any[]>(variablesRes, "payroll variables");

  return employees
    .map((e) => {
      const v = variables.find((x) => x.employee_id === e.id);
      const employee: PayrollEmployee = {
        id: e.id,
        first_name: e.first_name,
        last_name: e.last_name,
        role: e.role,
        site_name: e.sites?.name ?? "",
        monthly_gross_salary: e.monthly_gross_salary,
        employer_charges_pct: e.employer_charges_pct ?? 42,
        employee_charges_pct: e.employee_charges_pct ?? 22,
        contract_hours: e.contract_hours ?? 151.67,
        meal_allowance_daily: e.meal_allowance_daily ?? 0,
      };
      const vars: PayrollVariables = v
        ? {
            id: v.id,
            overtime_hours: v.overtime_hours ?? 0,
            bonus_amount: v.bonus_amount ?? 0,
            deductions: v.deductions ?? 0,
            worked_days: v.worked_days ?? 0,
            meal_allowance_amount: v.meal_allowance_amount,
            km_allowance: v.km_allowance ?? 0,
            unpaid_absence_hours: v.unpaid_absence_hours ?? 0,
            status: v.status ?? "A valider",
            auto_filled_at: v.auto_filled_at,
            tournees_done: v.tournees_done ?? 0,
            tms_hours: v.tms_hours ?? 0,
          }
        : { ...EMPTY_VARIABLES };
      return { employee, variables: vars, computation: computePayroll(employee, vars) };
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
