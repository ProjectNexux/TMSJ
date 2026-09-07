/**
 * lib/planning.ts — confort d'exploitation (modèle Pikka, réécrit) :
 *   • vue semaine des tournées, groupées par jour
 *   • détection de conflits : même chauffeur ou même véhicule deux fois le
 *     même jour sur des tournées non annulées
 *   • génération de tournées récurrentes (quotidien / hebdo / mensuel)
 */

import { unwrap } from "@/lib/db";
import { scopedSupa } from "@/lib/scope";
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

/**
 * Nombre maximal de tournées affichées sur une semaine de planning.
 *
 * Une grosse messagerie fait plusieurs centaines de tournées par jour : tout
 * afficher rendait la page inutilisable (et dépassait le plafond de lignes de
 * Supabase, donc des totaux faux). Au-delà, on affiche les premières et on
 * invite à filtrer par site — les chiffres de la semaine, eux, restent justes
 * parce qu'ils sont calculés en base (voir `getWeekTotals`).
 */
export const PLANNING_WEEK_LIMIT = 600;

/** Tournées de la semaine commençant au lundi donné, réparties sur 7 jours. */
export async function getWeek(weekStart: string, siteId?: string | null): Promise<PlanningDay[]> {
  const ws = await getWorkspace();
  const weekEnd = shiftDays(weekStart, 6);

  let query = (await scopedSupa())
    .from("tournees")
    .select(
      `*,
       companies(name), sites(name),
       employees(first_name, last_name, monthly_gross_salary, employer_charges_pct),
       vehicles(plate, monthly_cost, cost_per_km, fuel_share_pct),
       contractors(name), clients(name)`
    )
    .eq("workspace", ws)
    .gte("scheduled_date", weekStart)
    .lte("scheduled_date", weekEnd);
  if (siteId) query = query.eq("site_id", siteId);

  const rows = unwrap<any[]>(
    await query.order("scheduled_date").order("reference").limit(PLANNING_WEEK_LIMIT),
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
    // Même règle que findConflictsForCandidate : une tournée terminée ou
    // annulée ne bloque plus la ressource.
    const active = day.tournees.filter((t) => t.status !== "Annulee" && t.status !== "Terminee");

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
  // Mensuel : le jour d'ancrage est celui de la DATE DE DÉPART, pas du
  // cursor précédent — sinon 31/01 → 28/02 → 28/03 (dérive) au lieu de 31/03.
  const start = new Date(`${startDate}T00:00:00Z`);
  const anchorDay = start.getUTCDate();
  let monthOffset = 0;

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
      monthOffset += 1;
      const target = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + monthOffset, 1));
      const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
      target.setUTCDate(Math.min(anchorDay, lastDay));
      cursor = target.toISOString().slice(0, 10);
    }
  }

  return dates;
}

/* ── Vue par ressource (Gantt chauffeurs × jours) ─────────────────────────── */

export type DriverLane = {
  key: string;
  label: string;
  /** true pour la ligne « Non affecté » — celle qui doit se vider avant le jour J. */
  unassigned: boolean;
  /** 7 cases, une par jour de la semaine. */
  cells: TourneeRow[][];
  tournees: number;
  hours: number;
  margin: number;
};

/**
 * Réorganise la semaine par CHAUFFEUR plutôt que par jour : c'est la question
 * que se pose l'exploitant (« qui est chargé, qui est libre, qu'est-ce qui n'a
 * personne ? »), pas « quelles tournées ai-je mercredi ». Les chauffeurs sans
 * tournée cette semaine apparaissent quand même : une ligne vide, c'est une
 * capacité disponible.
 */
export function buildDriverLanes(days: PlanningDay[], drivers: { id: string; label: string }[]): DriverLane[] {
  const lanes = new Map<string, DriverLane>();
  const lane = (key: string, label: string, unassigned = false): DriverLane => {
    const existing = lanes.get(key);
    if (existing) return existing;
    const created: DriverLane = {
      key,
      label,
      unassigned,
      cells: Array.from({ length: 7 }, () => []),
      tournees: 0,
      hours: 0,
      margin: 0,
    };
    lanes.set(key, created);
    return created;
  };

  const unassignedLane = lane("__unassigned", "Non affecté", true);
  for (const d of drivers) lane(d.id, d.label);

  days.forEach((day, index) => {
    for (const t of day.tournees) {
      if (t.status === "Annulee") continue;
      const target = t.driver_id
        ? lane(t.driver_id, t.driver_name ?? "Chauffeur")
        : t.contractor_name
          ? lane(`st:${t.contractor_name}`, `${t.contractor_name} (sous-traitant)`)
          : unassignedLane;
      target.cells[index].push(t);
      target.tournees += 1;
      target.hours += t.hours_estimated ?? 0;
      target.margin += t.profitability.margin;
    }
  });

  return [...lanes.values()].sort((a, b) => {
    if (a.unassigned !== b.unassigned) return a.unassigned ? -1 : 1;
    return b.tournees - a.tournees || a.label.localeCompare(b.label);
  });
}

/* ── Conflits vérifiés AVANT enregistrement ───────────────────────────────── */

export type CandidateConflict = { kind: "Chauffeur" | "Véhicule" | "Absence"; reference: string; name: string };

/**
 * Statuts d'absence qui bloquent une affectation : une absence validée par
 * l'exploitation (« Valide ») ou en cours (seed / import). « A traiter »
 * reste une demande, elle ne bloque pas.
 */
export const BLOCKING_ABSENCE_STATUSES = ["Valide", "En cours"];

/**
 * Le chauffeur ou le véhicule proposé est-il déjà pris ce jour-là ? Appelé au
 * moment de créer ou d'affecter une tournée, pour refuser AVANT d'écrire — la
 * détection hebdomadaire (detectConflicts) reste pour ce qui a déjà été saisi,
 * et l'index unique en base tranche entre deux requêtes simultanées.
 * Un chauffeur en absence approuvée couvrant la date est refusé aussi.
 * `excludeTourneeId` permet de modifier une tournée sans se voir en conflit
 * avec elle-même.
 */
export async function findConflictsForCandidate(candidate: {
  scheduled_date: string;
  driver_id: string | null;
  vehicle_id: string | null;
  excludeTourneeId?: string | null;
}): Promise<CandidateConflict[]> {
  if (!candidate.driver_id && !candidate.vehicle_id) return [];
  const ws = await getWorkspace();
  const s = await scopedSupa();

  let q = s
    .from("tournees")
    .select("id, reference, name, driver_id, vehicle_id")
    .eq("workspace", ws)
    .eq("scheduled_date", candidate.scheduled_date)
    .not("status", "in", '("Annulee","Terminee")');
  if (candidate.excludeTourneeId) q = q.neq("id", candidate.excludeTourneeId);

  const rows = unwrap<any[]>(await q, "candidate conflicts");
  const conflicts: CandidateConflict[] = [];
  for (const t of rows) {
    if (candidate.driver_id && t.driver_id === candidate.driver_id) {
      conflicts.push({ kind: "Chauffeur", reference: t.reference, name: t.name });
    }
    if (candidate.vehicle_id && t.vehicle_id === candidate.vehicle_id) {
      conflicts.push({ kind: "Véhicule", reference: t.reference, name: t.name });
    }
  }

  if (candidate.driver_id) {
    const absences = unwrap<{ type: string; start_date: string; end_date: string }[]>(
      await s
        .from("absences")
        .select("type, start_date, end_date")
        .eq("workspace", ws)
        .eq("employee_id", candidate.driver_id)
        .in("status", BLOCKING_ABSENCE_STATUSES)
        .lte("start_date", candidate.scheduled_date)
        .gte("end_date", candidate.scheduled_date),
      "candidate absences"
    );
    for (const a of absences) {
      conflicts.push({ kind: "Absence", reference: a.type, name: `du ${a.start_date} au ${a.end_date}` });
    }
  }
  return conflicts;
}

export function describeConflicts(conflicts: CandidateConflict[]): string {
  return conflicts
    .map((c) =>
      c.kind === "Absence"
        ? `chauffeur absent (${c.reference} ${c.name})`
        : `${c.kind} déjà pris par ${c.reference} (${c.name})`
    )
    .join(" · ");
}
