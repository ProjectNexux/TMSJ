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

import type { SupabaseClient } from "@supabase/supabase-js";
import { supa, unwrap } from "@/lib/db";
import { scopedEmployeeIds, scopedSupa } from "@/lib/scope";
import { getScope, getWorkspace } from "@/lib/workspace";
import { nextPeriodStart, todayParis } from "@/lib/format";

/** Jours ouvrés par mois pour mensualiser les coûts fixes (convention Pikka). */
export const WORKING_DAYS_PER_MONTH = 22;
/** Heures contractuelles au-delà desquelles on compte des heures supp. */
export const DAILY_CONTRACT_HOURS = 7;

export type TourneeStatus = "Planifiee" | "En cours" | "Terminee" | "Annulee";

/**
 * Mode de facturation d'une tournée :
 *   • forfait  : forfait jour + km estimés × tarif km (+ surcharge, divers)
 *   • missions : somme des prix des missions livrées (+ surcharge, divers)
 */
export type TourneeBillingMode = "forfait" | "missions";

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
  client_id: string | null;
  km_estimated: number;
  km_real: number | null;
  hours_estimated: number;
  billing_mode: TourneeBillingMode;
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
  cancel_reason: string | null;
  cancelled_at: string | null;
  billed_invoice_id?: string | null;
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
  /** Coût kilométrique TOUT COMPRIS (carburant, pneus, entretien…). */
  cost_per_km: number | null;
  /** Part du carburant dans cost_per_km (défaut 60 %). */
  fuel_share_pct?: number | null;
};

/** Coût employeur d'une journée de chauffeur : salaire chargé / jours ouvrés. */
export function dailyDriverCost(driver: DriverCostInputs | null): number {
  if (!driver?.monthly_gross_salary) return 0;
  const charges = 1 + (driver.employer_charges_pct ?? 42) / 100;
  return (driver.monthly_gross_salary * charges) / WORKING_DAYS_PER_MONTH;
}

/**
 * Coût véhicule d'une tournée = part fixe journalière + coût kilométrique.
 * `cost_per_km` inclut le carburant ; quand un plein réel a été déclaré
 * (`fuelCostOverride`), il remplace SEULEMENT la part carburant estimée
 * (`fuel_share_pct`), le reste (pneus, entretien…) reste au km.
 */
export function tourneeVehicleCost(vehicle: VehicleCostInputs | null, km: number, fuelCostOverride: number | null = null): number {
  if (!vehicle) return 0;
  const fixed = (vehicle.monthly_cost ?? 0) / WORKING_DAYS_PER_MONTH;
  const perKm = (vehicle.cost_per_km ?? 0) * Math.max(0, km);
  const share = Math.min(100, Math.max(0, vehicle.fuel_share_pct ?? 60)) / 100;
  const nonFuel = perKm * (1 - share);
  const fuel = fuelCostOverride ?? perKm * share;
  return fixed + nonFuel + fuel;
}

/** Revenu d'une tournée selon son mode de facturation (même formule que la préfacturation). */
export function tourneeRevenue(
  t: {
    revenue_flat: number;
    km_estimated: number;
    revenue_km_rate: number;
    surcharge_fuel: number;
    other_revenue: number;
    billing_mode?: string | null;
  },
  missionsTotal?: number
): number {
  const extras = Number(t.surcharge_fuel ?? 0) + Number(t.other_revenue ?? 0);
  if (t.billing_mode === "missions") return (missionsTotal ?? 0) + extras;
  return Number(t.revenue_flat ?? 0) + Number(t.km_estimated ?? 0) * Number(t.revenue_km_rate ?? 0) + extras;
}

export function computeProfitability(
  t: {
    km_estimated: number;
    km_real?: number | null;
    billing_mode?: string | null;
    revenue_flat: number;
    revenue_km_rate: number;
    surcharge_fuel: number;
    other_revenue: number;
    toll_cost: number;
    fuel_cost_override?: number | null;
    driver_cost_override: number | null;
    vehicle_cost_override: number | null;
    subcontractor_cost: number;
    misc_cost: number;
  },
  driver: DriverCostInputs | null,
  vehicle: VehicleCostInputs | null,
  missionsTotal?: number
): Profitability {
  const revenue = tourneeRevenue(t, missionsTotal);

  // Le chauffeur coûte sa journée entière, tournée courte ou longue : une
  // tournée sans chauffeur affiche donc une marge trompeuse (alerte sur la fiche).
  const driver_cost = t.driver_cost_override ?? dailyDriverCost(driver);
  // km réels (état des lieux retour − départ) dès qu'ils existent, sinon estimés.
  const km = Number(t.km_real ?? t.km_estimated ?? 0);
  const vehicle_cost = t.vehicle_cost_override ?? tourneeVehicleCost(vehicle, km, t.fuel_cost_override ?? null);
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

/* ── Changement de statut (partagé back-office / portail chauffeur) ────────── */

export const TOURNEE_STATUSES: TourneeStatus[] = ["Planifiee", "En cours", "Terminee", "Annulee"];

/** Transitions autorisées : Terminee et Annulee sont terminaux. */
export const TOURNEE_TRANSITIONS: Record<TourneeStatus, TourneeStatus[]> = {
  Planifiee: ["En cours", "Annulee"],
  "En cours": ["Terminee", "Annulee"],
  Terminee: [],
  Annulee: [],
};

export function canTransitionTournee(from: TourneeStatus, to: TourneeStatus): boolean {
  return (TOURNEE_TRANSITIONS[from] ?? []).includes(to);
}

export type TourneeStatusOptions = {
  /** Portail chauffeur : livraisons ouvertes = refus (le back-office est seulement prévenu). */
  strict: boolean;
  /** Restreint la tournée à ce chauffeur (portail mobile). */
  driverId?: string | null;
  /** Back-office : terminer sans état des lieux de retour, avec une remarque obligatoire. */
  force?: boolean;
  forceNote?: string | null;
  /** Obligatoire pour Annulee. */
  cancelReason?: string | null;
};

/**
 * Applique un statut à une tournée et fait suivre ses missions et le temps de
 * conduite :
 *   • En cours  → actual_start (si vide), missions Brouillon/Affectee → En cours
 *   • Terminee  → actual_end ; exige l'état des lieux de retour quand la
 *                 tournée a un véhicule (sauf `force` back-office avec remarque) ;
 *                 livraisons non clôturées : refus si `strict` (chauffeur),
 *                 sinon simple avertissement (back-office)
 *   • Annulee   → motif obligatoire ; missions non livrées → Annulee
 *   • Terminee / Annulee → ferme le bloc d'activité ouvert du chauffeur
 * Une tournée facturée est figée. La mise à jour est conditionnée au statut
 * lu (deux clics simultanés : un seul passe).
 */
export async function applyTourneeStatus(
  s: SupabaseClient,
  ws: string,
  tourneeId: string,
  status: TourneeStatus,
  opts: TourneeStatusOptions = { strict: false }
): Promise<{ reference: string; warning: string | null }> {
  let q = s
    .from("tournees")
    .select("id, reference, status, driver_id, vehicle_id, billed_invoice_id, actual_start")
    .eq("id", tourneeId)
    .eq("workspace", ws);
  if (opts.driverId) q = q.eq("driver_id", opts.driverId);
  const { data: current } = await q.maybeSingle();
  if (!current) throw new Error("Tournée introuvable.");
  if (current.billed_invoice_id) {
    throw new Error("Tournée déjà facturée — annule d'abord la facture pour la modifier.");
  }
  const from = current.status as TourneeStatus;
  if (from === status) throw new Error(`${current.reference} est déjà « ${status} ».`);
  if (!canTransitionTournee(from, status)) {
    throw new Error(`Passage « ${from} » → « ${status} » impossible pour ${current.reference}.`);
  }

  const { data: missionRows } = await s
    .from("missions")
    .select("id, status, delivery_status")
    .eq("workspace", ws)
    .eq("tournee_id", tourneeId);
  const missions = (missionRows ?? []) as { id: string; status: string; delivery_status: string }[];
  const now = new Date().toISOString();
  const patch: Record<string, unknown> = { status };
  let warning: string | null = null;

  if (status === "En cours" && !current.actual_start) patch.actual_start = now;

  if (status === "Terminee") {
    patch.actual_end = now;
    // Avec un véhicule, la fin de tournée passe par l'état des lieux de retour
    // (photos + km) : c'est lui qui alimente les km réels et le compteur.
    if (current.vehicle_id) {
      const { data: retour } = await s
        .from("vehicle_checks")
        .select("id")
        .eq("workspace", ws)
        .eq("tournee_id", tourneeId)
        .eq("phase", "retour")
        .maybeSingle();
      if (!retour) {
        if (!opts.force) {
          throw new Error(
            `${current.reference} : état des lieux de retour manquant — le chauffeur clôture depuis son téléphone, ou coche « forcer » avec une remarque.`
          );
        }
        const note = (opts.forceNote ?? "").trim();
        if (!note) throw new Error("Terminer sans état des lieux de retour exige une remarque.");
        warning = `${current.reference} terminée sans état des lieux de retour (${note}).`;
      }
    }
    const open = missions.filter((m) => m.status !== "Annulee" && !["livre", "echec"].includes(m.delivery_status));
    if (open.length > 0) {
      const msg = `${open.length} livraison(s) non clôturée(s) : termine-les ou annule-les d'abord`;
      if (opts.strict) throw new Error(`${msg}.`);
      warning = `${warning ?? `${current.reference} terminée`} — ${msg}.`;
    }
  }

  if (status === "Annulee") {
    const reason = (opts.cancelReason ?? "").trim();
    if (!reason) throw new Error("Le motif d'annulation est obligatoire.");
    patch.cancel_reason = reason.slice(0, 300);
    patch.cancelled_at = now;
  }

  // Mise à jour conditionnelle : si le statut a bougé entre la lecture et
  // l'écriture (autre onglet, double clic), aucune ligne n'est modifiée.
  const { data: updated, error } = await s
    .from("tournees")
    .update(patch)
    .eq("id", tourneeId)
    .eq("workspace", ws)
    .eq("status", from)
    .select("id");
  if (error) throw new Error(`Supabase [update tournees]: ${error.message}`);
  if (!updated || updated.length === 0) {
    throw new Error(`${current.reference} : statut déjà modifié par quelqu'un d'autre — recharge la page.`);
  }

  // Les missions suivent la tournée.
  if (status === "En cours") {
    const ids = missions.filter((m) => ["Brouillon", "Affectee"].includes(m.status)).map((m) => m.id);
    if (ids.length > 0) await s.from("missions").update({ status: "En cours" }).eq("workspace", ws).in("id", ids);
  }
  if (status === "Annulee") {
    // Seules les missions non livrées sont annulées ; une livraison faite reste facturable.
    const ids = missions.filter((m) => !["Livree", "Echec", "Annulee"].includes(m.status)).map((m) => m.id);
    if (ids.length > 0) {
      await s
        .from("missions")
        .update({ status: "Annulee", cancel_reason: `Tournée annulée : ${patch.cancel_reason}`, cancelled_at: now })
        .eq("workspace", ws)
        .in("id", ids);
    }
  }

  // Fin de tournée = fin du bloc de conduite ouvert PAR CETTE tournée
  // (un bloc ouvert pour une autre tournée du même chauffeur n'est pas touché).
  if ((status === "Terminee" || status === "Annulee") && current.driver_id) {
    await s
      .from("driver_activities")
      .update({ ended_at: now })
      .eq("workspace", ws)
      .eq("employee_id", current.driver_id)
      .eq("tournee_id", current.id)
      .is("ended_at", null);
  }

  return { reference: current.reference, warning };
}

/* ── Lectures ─────────────────────────────────────────────────────────────── */

export type DateWindow = { from: string; to: string };

export function shiftIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Fenêtre par défaut de la liste des tournées : −30 / +30 jours. */
export function defaultTourneeWindow(): DateWindow {
  const today = todayParis();
  return { from: shiftIso(today, -30), to: shiftIso(today, 30) };
}

/** Lit `?from&to` (yyyy-mm-dd) ou retombe sur la fenêtre par défaut. */
export function windowFromParams(params: { from?: string; to?: string }, fallback: DateWindow): DateWindow {
  const ok = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const from = ok(params.from) ?? fallback.from;
  const to = ok(params.to) ?? fallback.to;
  return from <= to ? { from, to } : { from: to, to: from };
}

const TOURNEE_SELECT = `*,
       companies(name),
       sites(name),
       employees(first_name, last_name, monthly_gross_salary, employer_charges_pct),
       vehicles(plate, monthly_cost, cost_per_km, fuel_share_pct),
       contractors(name)`;

function enrichTournee(row: any): TourneeRow {
  const { companies: c, sites: s, employees: d, vehicles: v, contractors: ct, ...t } = row;
  return {
    ...t,
    company_name: c?.name ?? "",
    site_name: s?.name ?? "",
    driver_name: d ? `${d.first_name} ${d.last_name}` : null,
    vehicle_plate: v?.plate ?? null,
    contractor_name: ct?.name ?? null,
    profitability: computeProfitability(t, d, v),
  } as TourneeRow;
}

/** Nombre maximal de tournées affichées d'un coup (la fenêtre de dates fait le reste). */
export const TOURNEES_LIMIT = 500;

/**
 * Tournées d'une fenêtre de dates (défaut −30/+30 j), 500 au plus : une liste
 * sans borne mettait la page à genoux dès quelques centaines de tournées.
 */
export async function getTournees(companyId?: string, window: DateWindow = defaultTourneeWindow()): Promise<TourneeRow[]> {
  const ws = await getWorkspace();
  let q = (await scopedSupa())
    .from("tournees")
    .select(TOURNEE_SELECT)
    .eq("workspace", ws)
    .gte("scheduled_date", window.from)
    .lte("scheduled_date", window.to)
    .order("scheduled_date", { ascending: false })
    .order("reference", { ascending: true })
    .limit(TOURNEES_LIMIT);
  if (companyId) q = q.eq("company_id", companyId);

  const rows = unwrap<any[]>(await q, "tournees");
  return rows.map(enrichTournee);
}

export type TourneeMission = {
  id: string;
  reference: string;
  status: string;
  delivery_status: string;
  stop_order: number | null;
  scheduled_time: string | null;
  pickup_city: string;
  delivery_city: string;
  delivery_address: string | null;
  client_name: string | null;
  price: number;
  billing_status: string;
};

/** Une tournée (dans le périmètre) avec ses missions dans l'ordre de passage. */
export async function getTournee(id: string): Promise<{ tournee: TourneeRow; missions: TourneeMission[] } | null> {
  const ws = await getWorkspace();
  const s = await scopedSupa();
  const { data } = await s.from("tournees").select(TOURNEE_SELECT).eq("id", id).eq("workspace", ws).maybeSingle();
  if (!data) return null;

  const rows = unwrap<any[]>(
    await s
      .from("missions")
      .select("id, reference, status, delivery_status, stop_order, scheduled_time, pickup_city, delivery_city, delivery_address, price, billing_status, clients(name)")
      .eq("workspace", ws)
      .eq("tournee_id", id),
    "tournee missions"
  );
  const missions: TourneeMission[] = rows
    .map(({ clients: c, ...m }) => ({ ...m, price: Number(m.price ?? 0), client_name: c?.name ?? null }))
    .sort(sortByStopOrder);

  // Mode « missions » : le CA est la somme des missions livrées.
  const t = enrichTournee(data);
  if (t.billing_mode === "missions") {
    const missionsTotal = missions.filter((m) => m.status === "Livree").reduce((sum, m) => sum + m.price, 0);
    const { employees: d, vehicles: v, ...raw } = data as any;
    t.profitability = computeProfitability(raw, d, v, missionsTotal);
  }
  return { tournee: t, missions };
}

/** Ordre de passage : stop_order, puis heure, puis référence (sans ordre saisi = à la fin). */
export function sortByStopOrder<T extends { stop_order: number | null; scheduled_time: string | null; reference: string }>(a: T, b: T): number {
  const ao = a.stop_order ?? Number.MAX_SAFE_INTEGER;
  const bo = b.stop_order ?? Number.MAX_SAFE_INTEGER;
  return ao - bo || (a.scheduled_time ?? "").localeCompare(b.scheduled_time ?? "") || a.reference.localeCompare(b.reference);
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
    km: active.reduce((sum, t) => sum + Number(t.km_real ?? t.km_estimated ?? 0), 0),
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
    await (await scopedSupa())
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
    await (await scopedSupa())
      .from("vehicles")
      .select("id, plate, brand, model, site_id, next_inspection, sites(name)")
      .eq("workspace", ws)
      .eq("status", "Actif"),
    "vehicle options"
  );
  const today = todayParis();
  return rows
    .map((v) => ({
      id: v.id,
      // CT expiré : reste sélectionnable, l'action refuse avec un message explicite.
      label: `${v.plate} · ${v.brand} ${v.model} — ${v.sites?.name ?? ""}${v.next_inspection && v.next_inspection < today ? " · CT expiré" : ""}`,
      site_id: v.site_id,
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** Sous-traitants sélectionnables pour une tournée. */
export async function getContractorOptions(): Promise<{ id: string; label: string }[]> {
  const ws = await getWorkspace();
  const rows = unwrap<any[]>(
    await (await scopedSupa()).from("contractors").select("id, name, sites(name)").eq("workspace", ws).order("name"),
    "contractor options"
  );
  return rows.map((c) => ({ id: c.id, label: `${c.name}${c.sites?.name ? ` — ${c.sites.name}` : ""}` }));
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
  const scope = await getScope();
  // Agrégation EN BASE : un mois d'une grosse messagerie fait des milliers de
  // tournées ; les charger toutes faisait tomber l'écran Social (et, sur
  // Supabase hébergé, aurait donné des totaux faux au-delà de 1 000 lignes).
  const company = companyId ?? scope.company_id ?? null;
  const { data, error } = await supa().rpc("driver_tournee_activity", {
    p_workspace: ws,
    p_period: period,
    p_company: company,
    p_daily_contract_hours: DAILY_CONTRACT_HOURS,
  });
  if (error) throw new Error(`Supabase [driver_tournee_activity]: ${error.message}`);

  const rows = (data ?? []) as {
    driver_id: string; driver_name: string; site_name: string;
    tournees: number; days: number; km: number; hours: number; overtime_estimate: number;
  }[];

  // Le périmètre d'un chef de site n'est pas dans la fonction SQL : on filtre ici.
  const allowed = scope.site_id ? new Set(await scopedEmployeeIds(ws)) : null;

  return rows
    .filter((r) => !allowed || allowed.has(r.driver_id))
    .map((r) => ({
      driver_id: r.driver_id,
      driver_name: r.driver_name,
      site_name: r.site_name,
      period,
      tournees: Number(r.tournees ?? 0),
      days: Number(r.days ?? 0),
      km: Number(r.km ?? 0),
      hours: Number(r.hours ?? 0),
      overtime_estimate: Number(r.overtime_estimate ?? 0),
    }))
    .sort((a, b) => b.tournees - a.tournees || a.driver_name.localeCompare(b.driver_name));
}
