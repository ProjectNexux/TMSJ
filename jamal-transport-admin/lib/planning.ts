/**
 * lib/planning.ts — confort d'exploitation (modèle Pikka, réécrit) :
 *   • vue semaine des tournées, groupées par jour
 *   • détection de conflits : même chauffeur ou même véhicule deux fois le
 *     même jour sur des tournées non annulées
 *   • génération de tournées récurrentes (quotidien / hebdo / mensuel)
 */

import { supa, unwrap } from "@/lib/db";
import { getWorkspace } from "@/lib/workspace";
import { computeProfitability, type TourneeRow } from "@/lib/tournees";
import { todayParis } from "@/lib/format";

export type PlanningDay = {
  date: string;
  weekday: string;
  tournees: TourneeRow[];
  revenue: number;
  margin: number;
};

const WEEKDAYS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];

export function mondayOf(date?: Date): string {
  const ref = date ?? new Date(`${todayParis()}T00:00:00Z`);
  const base = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), ref.getUTCDate()));
  const dow = base.getUTCDay() === 0 ? 7 : base.getUTCDay();
  base.setUTCDate(base.getUTCDate() - dow + 1);
  return base.toISOString().slice(0, 10);
}

export function shiftDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Tournées de la semaine commençant au lundi donné, réparties sur 7 jours. */
export async function getWeek(weekStart: string): Promise<PlanningDay[]> {
  const ws = await getWorkspace();
  const weekEnd = shiftDays(weekStart, 6);

  const rows = unwrap<any[]>(
    await supa()
      .from("tournees")
      .select(
        `*,
         companies(name), sites(name),
         employees(first_name, last_name, monthly_gross_salary, employer_charges_pct),
         vehicles(plate, monthly_cost, cost_per_km),
         contractors(name), clients(name)`
      )
      .eq("workspace", ws)
      .gte("scheduled_date", weekStart)
      .lte("scheduled_date", weekEnd),
    "planning week"
  );

  const enriched = rows.map(({ companies: c, sites: s, employees: d, vehicles: v, contractors: ct, clients: cl, ...t }) => ({
    ...t,
    company_name: c?.name ?? "",
    site_name: s?.name ?? "",
    driver_name: d ? `${d.first_name} ${d.last_name}` : null,
    vehicle_plate: v?.plate ?? null,
    contractor_name: ct?.name ?? null,
    client_name: cl?.name ?? null,
    profitability: computeProfitability(t, d, v),
  })) as (TourneeRow & { client_name: string | null })[];

  return Array.from({ length: 7 }, (_, index) => {
    const date = shiftDays(weekStart, index);
    const dayTournees = enriched
      .filter((t) => t.scheduled_date === date)
      .sort((a, b) => a.reference.localeCompare(b.reference));
    const active = dayTournees.filter((t) => t.status !== "Annulee");
    return {
      date,
      weekday: WEEKDAYS[index],
      tournees: dayTournees,
      revenue: active.reduce((s, t) => s + t.profitability.revenue, 0),
      margin: active.reduce((s, t) => s + t.profitability.margin, 0),
    };
  });
}

export type Conflict = {
  date: string;
  kind: "Chauffeur" | "Véhicule";
  who: string;
  references: string[];
};

/** Double affectation d'un chauffeur ou d'un véhicule le même jour. */
export function detectConflicts(days: PlanningDay[]): Conflict[] {
  const conflicts: Conflict[] = [];

  for (const day of days) {
    const active = day.tournees.filter((t) => t.status !== "Annulee");

    const byDriver = new Map<string, TourneeRow[]>();
    const byVehicle = new Map<string, TourneeRow[]>();
    for (const t of active) {
      if (t.driver_id) byDriver.set(t.driver_id, [...(byDriver.get(t.driver_id) ?? []), t]);
      if (t.vehicle_id) byVehicle.set(t.vehicle_id, [...(byVehicle.get(t.vehicle_id) ?? []), t]);
    }

    for (const [, list] of byDriver) {
      if (list.length > 1) {
        conflicts.push({
          date: day.date,
          kind: "Chauffeur",
          who: list[0].driver_name ?? "Chauffeur",
          references: list.map((t) => t.reference),
        });
      }
    }
    for (const [, list] of byVehicle) {
      if (list.length > 1) {
        conflicts.push({
          date: day.date,
          kind: "Véhicule",
          who: list[0].vehicle_plate ?? "Véhicule",
          references: list.map((t) => t.reference),
        });
      }
    }
  }

  return conflicts;
}

/** Dates générées par une règle de récurrence (plafond 120 occurrences). */
export function recurrenceDates(
  startDate: string,
  type: "quotidien" | "hebdomadaire" | "mensuel",
  count: number,
  skipWeekends: boolean
): string[] {
  const dates: string[] = [];
  const max = Math.min(Math.max(1, count), 120);
  let cursor = startDate;
  let guard = 0;

  const isWeekend = (d: string) => {
    const day = new Date(`${d}T00:00:00Z`).getUTCDay();
    return day === 0 || day === 6;
  };

  while (dates.length < max && guard < 500) {
    guard += 1;
    let candidate = cursor;

    // Sauter les week-ends décale l'occurrence au lundi suivant (au lieu de la
    // supprimer : une récurrence hebdo partant un samedi ne produisait rien).
    if (skipWeekends) {
      let shift = 0;
      while (isWeekend(candidate) && shift < 3) {
        candidate = shiftDays(candidate, 1);
        shift += 1;
      }
    }
    if (!dates.includes(candidate)) dates.push(candidate);

    if (type === "quotidien") cursor = shiftDays(cursor, 1);
    else if (type === "hebdomadaire") cursor = shiftDays(cursor, 7);
    else {
      // Clamp au dernier jour du mois cible (31 janvier → 28/29 février)
      const d = new Date(`${cursor}T00:00:00Z`);
      const day = d.getUTCDate();
      const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
      const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
      target.setUTCDate(Math.min(day, lastDay));
      cursor = target.toISOString().slice(0, 10);
    }
  }

  return dates;
}
