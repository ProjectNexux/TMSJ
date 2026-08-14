/**
 * lib/tournees.ts — module tournées : le lien exploitation ↔ social ↔ flotte.
 *
 * Modèle inspiré de Pikka :
 *   • une tournée référence un chauffeur (module social) et un véhicule (flotte)
 *   • la rentabilité est calculée en croisant le revenu de la tournée avec
 *     le coût chargé du chauffeur (salaire brut + charges patronales) et les
 *     coûts du véhicule (coût fixe mensualisé + coût kilométrique)
 *   • l'activité des tournées remonte vers la pré-paie (jours/heures par
 *     chauffeur et par période) — voir getDriverActivity()
 */

import { supa, unwrap } from "@/lib/db";
import { getWorkspace } from "@/lib/workspace";
import { nextPeriodStart } from "@/lib/format";

/** Jours ouvrés par mois pour mensualiser les coûts fixes (convention Pikka). */
export const WORKING_DAYS_PER_MONTH = 22;
/** Heures contractuelles au-delà desquelles on compte des heures supp. */
export const DAILY_CONTRACT_HOURS = 7;

export type TourneeStatus = "Planifiee" | "En cours" | "Terminee" | "Annulee";

export type TourneeRow = {
  id: string;
  company_id: string;
  site_id: string;
  reference: string;
  name: string;
  scheduled_date: string;
  status: TourneeStatus;
  driver_id: string | null;
  vehicle_id: string | null;
  contractor_id: string | null;
  km_estimated: number;
  hours_estimated: number;
  revenue_flat: number;
  revenue_km_rate: number;
  surcharge_fuel: number;
  other_revenue: number;
  toll_cost: number;
  fuel_cost_override: number | null;
  driver_cost_override: number | null;
  vehicle_cost_override: number | null;
  subcontractor_cost: number;
  misc_cost: number;
  notes: string | null;
  /* enrichi */
  company_name: string;
  site_name: string;
  driver_name: string | null;
  vehicle_plate: string | null;
  contractor_name: string | null;
  profitability: Profitability;
};

export type Profitability = {
  revenue: number;
  driver_cost: number;
  vehicle_cost: number;
  toll_cost: number;
  subcontractor_cost: number;
  misc_cost: number;
  total_cost: number;
  margin: number;
  margin_pct: number;
};

type DriverCostInputs = {
  monthly_gross_salary: number | null;
  employer_charges_pct: number | null;
};

type VehicleCostInputs = {
  monthly_cost: number | null;
  cost_per_km: number | null;
};

/** Coût employeur d'une journée de chauffeur : salaire chargé / jours ouvrés. */
export function dailyDriverCost(driver: DriverCostInputs | null): number {
  if (!driver?.monthly_gross_salary) return 0;
  const charges = 1 + (driver.employer_charges_pct ?? 42) / 100;
  return (driver.monthly_gross_salary * charges) / WORKING_DAYS_PER_MONTH;
}

/** Coût véhicule d'une tournée : part fixe journalière + coût kilométrique. */
export function tourneeVehicleCost(vehicle: VehicleCostInputs | null, km: number): number {
  if (!vehicle) return 0;
  const fixed = (vehicle.monthly_cost ?? 0) / WORKING_DAYS_PER_MONTH;
  const variable = (vehicle.cost_per_km ?? 0) * km;
  return fixed + variable;
}

export function computeProfitability(
  t: {
    km_estimated: number;
    revenue_flat: number;
    revenue_km_rate: number;
    surcharge_fuel: number;
    other_revenue: number;
    toll_cost: number;
    driver_cost_override: number | null;
    vehicle_cost_override: number | null;
    subcontractor_cost: number;
    misc_cost: number;
  },
  driver: DriverCostInputs | null,
  vehicle: VehicleCostInputs | null
): Profitability {
  const revenue =
    t.revenue_flat + t.km_estimated * t.revenue_km_rate + t.surcharge_fuel + t.other_revenue;

  const driver_cost = t.driver_cost_override ?? dailyDriverCost(driver);
  const vehicle_cost = t.vehicle_cost_override ?? tourneeVehicleCost(vehicle, t.km_estimated);
  const total_cost = driver_cost + vehicle_cost + t.toll_cost + t.subcontractor_cost + t.misc_cost;
  const margin = revenue - total_cost;

  return {
    revenue,
    driver_cost,
    vehicle_cost,
    toll_cost: t.toll_cost,
    subcontractor_cost: t.subcontractor_cost,
    misc_cost: t.misc_cost,
    total_cost,
    margin,
    margin_pct: revenue > 0 ? (margin / revenue) * 100 : 0,
  };
}

/* ── Lectures ─────────────────────────────────────────────────────────────── */

export async function getTournees(companyId?: string): Promise<TourneeRow[]> {
  const ws = await getWorkspace();
  let q = supa()
    .from("tournees")
    .select(
      `*,
       companies(name),
       sites(name),
       employees(first_name, last_name, monthly_gross_salary, employer_charges_pct),
       vehicles(plate, monthly_cost, cost_per_km),
       contractors(name)`
    )
    .eq("workspace", ws);
  if (companyId) q = q.eq("company_id", companyId);

  const rows = unwrap<any[]>(await q, "tournees");

  return rows
    .map(({ companies: c, sites: s, employees: d, vehicles: v, contractors: ct, ...t }) => ({
      ...t,
      company_name: c?.name ?? "",
      site_name: s?.name ?? "",
      driver_name: d ? `${d.first_name} ${d.last_name}` : null,
      vehicle_plate: v?.plate ?? null,
      contractor_name: ct?.name ?? null,
      profitability: computeProfitability(t, d, v),
    }))
    .sort(
      (a, b) =>
        (b.scheduled_date ?? "").localeCompare(a.scheduled_date ?? "") ||
        a.reference.localeCompare(b.reference)
    ) as TourneeRow[];
}

export type TourneeTotals = {
  count: number;
  km: number;
  revenue: number;
  cost: number;
  margin: number;
  margin_pct: number;
};

export function totalsOf(tournees: TourneeRow[]): TourneeTotals {
  const active = tournees.filter((t) => t.status !== "Annulee");
  const revenue = active.reduce((sum, t) => sum + t.profitability.revenue, 0);
  const cost = active.reduce((sum, t) => sum + t.profitability.total_cost, 0);
  return {
    count: active.length,
    km: active.reduce((sum, t) => sum + t.km_estimated, 0),
    revenue,
    cost,
    margin: revenue - cost,
    margin_pct: revenue > 0 ? ((revenue - cost) / revenue) * 100 : 0,
  };
}

/** Chauffeurs actifs sélectionnables pour une tournée (module social). */
export type DriverOption = {
  id: string;
  label: string;
  site_id: string;
};

export async function getDriverOptions(): Promise<DriverOption[]> {
  const ws = await getWorkspace();
  const rows = unwrap<any[]>(
    await supa()
      .from("employees")
      .select("id, first_name, last_name, role, site_id, sites(name)")
      .eq("workspace", ws)
      .eq("status", "Actif")
      .in("role", ["Chauffeur livreur", "Chef d'equipe"]),
    "driver options"
  );
  return rows
    .map((e) => ({
      id: e.id,
      label: `${e.first_name} ${e.last_name} — ${e.sites?.name ?? ""}`,
      site_id: e.site_id,
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** Véhicules actifs sélectionnables pour une tournée (module flotte). */
export type VehicleOption = {
  id: string;
  label: string;
  site_id: string;
};

export async function getVehicleOptions(): Promise<VehicleOption[]> {
  const ws = await getWorkspace();
  const rows = unwrap<any[]>(
    await supa()
      .from("vehicles")
      .select("id, plate, brand, model, site_id, sites(name)")
      .eq("workspace", ws)
      .eq("status", "Actif"),
    "vehicle options"
  );
  return rows
    .map((v) => ({
      id: v.id,
      label: `${v.plate} · ${v.brand} ${v.model} — ${v.sites?.name ?? ""}`,
      site_id: v.site_id,
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/* ── Connexion social : activité tournées par chauffeur ───────────────────── */

export type DriverActivity = {
  driver_id: string;
  driver_name: string;
  site_name: string;
  period: string;
  tournees: number;
  days: number;
  km: number;
  hours: number;
  /** Heures au-delà de DAILY_CONTRACT_HOURS par tournée : candidates heures supp. */
  overtime_estimate: number;
};

/**
 * Agrège l'activité tournées par chauffeur pour une période (yyyy-mm).
 * C'est la passerelle vers la pré-paie : jours travaillés, heures et
 * estimation d'heures supplémentaires alimentent les variables sociales.
 */
export async function getDriverActivity(period: string, companyId?: string): Promise<DriverActivity[]> {
  const ws = await getWorkspace();
  let q = supa()
    .from("tournees")
    .select("driver_id, scheduled_date, km_estimated, hours_estimated, status, company_id, employees(first_name, last_name, sites(name))")
    .eq("workspace", ws)
    .gte("scheduled_date", `${period}-01`)
    .lt("scheduled_date", nextPeriodStart(period))
    .eq("status", "Terminee")
    .not("driver_id", "is", null);
  if (companyId) q = q.eq("company_id", companyId);

  const rows = unwrap<any[]>(await q, "driver activity");

  const byDriver = new Map<string, DriverActivity>();
  const daysByDriver = new Map<string, Set<string>>();
  for (const row of rows) {
    const existing = byDriver.get(row.driver_id) ?? {
      driver_id: row.driver_id,
      driver_name: row.employees ? `${row.employees.first_name} ${row.employees.last_name}` : "",
      site_name: row.employees?.sites?.name ?? "",
      period,
      tournees: 0,
      days: 0,
      km: 0,
      hours: 0,
      overtime_estimate: 0,
    };
    existing.tournees += 1;
    const days = daysByDriver.get(row.driver_id) ?? new Set<string>();
    days.add(row.scheduled_date);
    daysByDriver.set(row.driver_id, days);
    existing.days = days.size;
    existing.km += row.km_estimated ?? 0;
    existing.hours += row.hours_estimated ?? 0;
    existing.overtime_estimate += Math.max(0, (row.hours_estimated ?? 0) - DAILY_CONTRACT_HOURS);
    byDriver.set(row.driver_id, existing);
  }

  return [...byDriver.values()].sort((a, b) => b.tournees - a.tournees || a.driver_name.localeCompare(b.driver_name));
}
