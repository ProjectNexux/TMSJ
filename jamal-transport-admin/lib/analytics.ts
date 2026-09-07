/**
 * lib/analytics.ts — pilotage financier : où l'argent se gagne et se perd.
 *
 * Le module tournées calcule déjà la rentabilité d'UNE tournée
 * (revenu − coût chauffeur − coût véhicule − péages − sous-traitance).
 * Ici on agrège cette même rentabilité selon les trois axes de décision d'un
 * transporteur :
 *   • par CLIENT   → quel donneur d'ordre paie réellement le service rendu
 *   • par VÉHICULE → quel camion coûte plus qu'il ne rapporte
 *   • par CHAUFFEUR→ quelle équipe tient ses temps et ses km
 *
 * Le seuil d'alerte de marge est porté par la société (companies.margin_alert_pct) :
 * chaque société du groupe n'a pas la même structure de coûts, donc pas le même
 * plancher acceptable.
 *
 * Règle de cohérence avec le reste de l'app : le CA agrégé ne compte QUE les
 * tournées « Terminee » — même base que la préfacturation et que le tableau de
 * bord, les trois chiffres se réconcilient. Les alertes, elles, regardent aussi
 * les tournées à venir : une tournée planifiée à perte doit se corriger AVANT
 * d'être roulée.
 */

import { supa, unwrap } from "@/lib/db";
import { scopedSupa } from "@/lib/scope";
import { getScope, getWorkspace } from "@/lib/workspace";
import { getTourneeStats, scopeRpcParams, sumStats, type TourneeStatRow } from "@/lib/queries";
import { monthsBefore, todayParis } from "@/lib/format";

/**
 * Agrégation EN SQL (`tournee_stats`, vue `tournee_profit_v` — jumeau des
 * formules de lib/tournees.ts) : l'analyse ne charge aucune ligne de tournée,
 * elle reste juste quel que soit le volume (Supabase tronque à 1 000 lignes).
 * Les alertes de marge viennent de `tournee_margin_alerts`, bornées aux
 * ALERT_LIMIT pires tournées.
 */
const ALERT_LIMIT = 200;

export type AnalyticsAxis = "client" | "vehicle" | "driver" | "company";

export type AnalyticsRow = {
  key: string;
  label: string;
  sublabel: string | null;
  tournees: number;
  km: number;
  hours: number;
  revenue: number;
  cost: number;
  margin: number;
  /** null quand il n'y a aucun CA : « 0 % » laisserait croire à l'équilibre. */
  margin_pct: number | null;
  /** Marge à l'unité — c'est ce qui rend deux lignes comparables. */
  margin_per_tournee: number;
  revenue_per_km: number;
  /** Part du CA total de la période, en %. */
  share_pct: number;
  /** Sous le seuil d'alerte de la société. */
  below_threshold: boolean;
};

export type MarginAlert = {
  tournee_id: string;
  reference: string;
  name: string;
  scheduled_date: string;
  status: string;
  company_name: string;
  client_name: string | null;
  driver_name: string | null;
  vehicle_plate: string | null;
  revenue: number;
  cost: number;
  margin: number;
  /** null si aucun CA saisi sur la tournée. */
  margin_pct: number | null;
  threshold_pct: number;
  /** Ce qui pèse le plus dans le coût — la piste de correction. */
  main_cost_label: string;
  main_cost_amount: number;
  level: "danger" | "warning";
  /**
   * Tournée en propre sans chauffeur : le coût chauffeur n'est pas compté,
   * la marge affichée est donc trompeuse (trop belle).
   */
  no_driver: boolean;
};

export type AnalyticsTotals = {
  tournees: number;
  km: number;
  revenue: number;
  cost: number;
  margin: number;
  margin_pct: number;
  driver_cost: number;
  vehicle_cost: number;
  toll_cost: number;
  subcontractor_cost: number;
  misc_cost: number;
};

export type MonthPoint = {
  month: string;
  revenue: number;
  cost: number;
  margin: number;
  margin_pct: number;
};

export type AnalyticsData = {
  from: string;
  to: string;
  totals: AnalyticsTotals;
  by_client: AnalyticsRow[];
  by_vehicle: AnalyticsRow[];
  by_driver: AnalyticsRow[];
  by_company: AnalyticsRow[];
  alerts: MarginAlert[];
  months: MonthPoint[];
  /** Tournées terminées sans client rattaché : CA non facturable. */
  unbilled_tournees: number;
  unbilled_revenue: number;
  /** Nombre d'alertes retenues (les pires) — `alerts_truncated` si d'autres existent. */
  alerts_truncated: boolean;
  thresholds: { company_id: string; company_name: string; margin_alert_pct: number }[];
};

function emptyTotals(): AnalyticsTotals {
  return {
    tournees: 0,
    km: 0,
    revenue: 0,
    cost: 0,
    margin: 0,
    margin_pct: 0,
    driver_cost: 0,
    vehicle_cost: 0,
    toll_cost: 0,
    subcontractor_cost: 0,
    misc_cost: 0,
  };
}

type Bucket = Omit<AnalyticsRow, "margin_pct" | "margin_per_tournee" | "revenue_per_km" | "share_pct" | "below_threshold"> & {
  threshold: number;
};

function finishRows(buckets: Map<string, Bucket>, totalRevenue: number): AnalyticsRow[] {
  return [...buckets.values()]
    .map((b) => {
      // Sans CA, le pourcentage n'a pas de sens : on renvoie null plutôt que 0,
      // sinon une tournée à perte sèche s'afficherait « 0,0 % » en vert.
      const margin_pct = b.revenue > 0 ? (b.margin / b.revenue) * 100 : null;
      return {
        key: b.key,
        label: b.label,
        sublabel: b.sublabel,
        tournees: b.tournees,
        km: b.km,
        hours: b.hours,
        revenue: b.revenue,
        cost: b.cost,
        margin: b.margin,
        margin_pct,
        margin_per_tournee: b.tournees > 0 ? b.margin / b.tournees : 0,
        revenue_per_km: b.km > 0 ? b.revenue / b.km : 0,
        share_pct: totalRevenue > 0 ? (b.revenue / totalRevenue) * 100 : 0,
        // Une marge négative est toujours sous le seuil, même sans CA saisi.
        below_threshold: b.margin < 0 || (margin_pct !== null && margin_pct < b.threshold),
      };
    })
    .sort((a, b) => b.revenue - a.revenue || a.label.localeCompare(b.label));
}

/**
 * Analyse de rentabilité sur une fenêtre de dates (bornes incluses, yyyy-mm-dd,
 * 12 mois glissants maximum). `companyId` restreint à une société du groupe.
 */
export async function getAnalytics(from: string, to: string, companyId?: string): Promise<AnalyticsData> {
  const ws = await getWorkspace();
  const s = (await scopedSupa());
  // Fenêtre bornée à 12 mois : au-delà, c'est un export, pas un écran.
  const floor = monthsBefore(todayParis(), 12);
  if (from < floor) from = floor;
  const rpcScope = await scopeRpcParams();
  const keep = (r: { company_id: string }) => !companyId || r.company_id === companyId;

  const [bySite, byClientRows, byDriverRows, byVehicleRows, alertsRes, companiesRes, clientsRes, employeesRes, vehiclesRes, contractorsRes] =
    await Promise.all([
      getTourneeStats(from, to),
      getTourneeStats(from, to, "client"),
      getTourneeStats(from, to, "driver"),
      getTourneeStats(from, to, "vehicle"),
      supa().rpc("tournee_margin_alerts", {
        ws,
        p_from: from,
        p_to: to,
        p_company: companyId ?? rpcScope.p_company,
        p_site: rpcScope.p_site,
        p_limit: ALERT_LIMIT + 1,
      }),
      s.from("companies").select("id, name, margin_alert_pct"),
      s.from("clients").select("id, name").eq("workspace", ws).limit(500),
      s.from("employees").select("id, first_name, last_name").eq("workspace", ws).limit(500),
      s.from("vehicles").select("id, plate, brand, model").eq("workspace", ws).limit(500),
      s.from("contractors").select("id, name").eq("workspace", ws).limit(500),
    ]);
  const alertRows = unwrap<any[]>(alertsRes, "tournee_margin_alerts");
  const companies = unwrap<any[]>(companiesRes, "companies");
  const clientName = new Map<string, string>(unwrap<any[]>(clientsRes, "clients").map((c) => [c.id, c.name]));
  const driverName = new Map<string, string>(
    unwrap<any[]>(employeesRes, "employees").map((e) => [e.id, `${e.first_name} ${e.last_name}`])
  );
  const vehicleOf = new Map<string, { plate: string; brand: string | null; model: string | null }>(
    unwrap<any[]>(vehiclesRes, "vehicles").map((v) => [v.id, { plate: v.plate, brand: v.brand ?? null, model: v.model ?? null }])
  );
  const contractorName = new Map<string, string>(unwrap<any[]>(contractorsRes, "contractors").map((c) => [c.id, c.name]));

  const companyName = new Map<string, string>();
  const thresholdOf = new Map<string, number>();
  for (const c of companies) {
    companyName.set(c.id, c.name);
    thresholdOf.set(c.id, c.margin_alert_pct ?? 8);
  }

  // ── Totaux et évolution mensuelle (tournées terminées) ─────────────────────
  const all = sumStats(bySite, keep);
  const totals: AnalyticsTotals = {
    ...emptyTotals(),
    tournees: all.done,
    km: all.km,
    revenue: all.revenue,
    cost: all.cost,
    margin: all.revenue - all.cost,
    driver_cost: all.driver_cost,
    vehicle_cost: all.vehicle_cost,
    toll_cost: all.toll_cost,
    subcontractor_cost: all.subcontractor_cost,
    misc_cost: all.misc_cost,
  };
  totals.margin_pct = totals.revenue > 0 ? (totals.margin / totals.revenue) * 100 : 0;

  const months = new Map<string, MonthPoint>();
  for (const r of bySite) {
    if (!keep(r) || r.done === 0) continue;
    const m = months.get(r.month) ?? { month: r.month, revenue: 0, cost: 0, margin: 0, margin_pct: 0 };
    m.revenue += r.revenue;
    m.cost += r.cost;
    m.margin += r.revenue - r.cost;
    months.set(r.month, m);
  }

  // ── Regroupements ───────────────────────────────────────────────────────────
  const bump = (map: Map<string, Bucket>, key: string, label: string, sublabel: string | null, r: TourneeStatRow) => {
    if (r.done === 0) return;
    const threshold = thresholdOf.get(r.company_id) ?? 8;
    const b = map.get(key) ?? { key, label, sublabel, tournees: 0, km: 0, hours: 0, revenue: 0, cost: 0, margin: 0, threshold };
    // Un client servi par deux sociétés hérite du seuil le PLUS EXIGEANT :
    // sinon le résultat dépendrait de l'ordre des lignes.
    b.threshold = Math.max(b.threshold, threshold);
    b.tournees += r.done;
    b.km += r.km;
    b.hours += r.hours;
    b.revenue += r.revenue;
    b.cost += r.cost;
    b.margin += r.revenue - r.cost;
    map.set(key, b);
  };

  const byCompany = new Map<string, Bucket>();
  for (const r of bySite) if (keep(r)) bump(byCompany, r.company_id, companyName.get(r.company_id) ?? "Société inconnue", null, r);

  const byClient = new Map<string, Bucket>();
  let unbilledCount = 0;
  let unbilledRevenue = 0;
  for (const r of byClientRows) {
    if (!keep(r)) continue;
    if (r.group_key) bump(byClient, r.group_key, clientName.get(r.group_key) ?? "Client inconnu", companyName.get(r.company_id) ?? null, r);
    else {
      unbilledCount += r.done;
      unbilledRevenue += r.revenue;
    }
  }

  const byVehicle = new Map<string, Bucket>();
  for (const r of byVehicleRows) {
    if (!keep(r) || !r.group_key) continue;
    const v = vehicleOf.get(r.group_key);
    if (!v) continue;
    bump(byVehicle, r.group_key, v.plate, [v.brand, v.model].filter(Boolean).join(" ") || null, r);
  }

  const byDriver = new Map<string, Bucket>();
  for (const r of byDriverRows) {
    if (!keep(r)) continue;
    if (r.group_key) bump(byDriver, r.group_key, driverName.get(r.group_key) ?? "Chauffeur inconnu", null, r);
    else if (r.contractor_id) {
      bump(byDriver, `st:${r.contractor_id}`, contractorName.get(r.contractor_id) ?? "Sous-traitant", "Sous-traitance", r);
    }
  }

  // ── Alertes : toutes les tournées non annulées, y compris à venir ───────────
  // Une marge négative alerte toujours, même si le revenu n'a pas été saisi :
  // c'est justement le cas d'une tournée roulée sans tarif.
  const alerts: MarginAlert[] = alertRows.slice(0, ALERT_LIMIT).map((t) => {
    const parts: { label: string; amount: number }[] = [
      { label: "Chauffeur", amount: Number(t.driver_cost) },
      { label: "Véhicule", amount: Number(t.vehicle_cost) },
      { label: "Péages", amount: Number(t.toll_cost) },
      { label: "Sous-traitance", amount: Number(t.subcontractor_cost) },
      { label: "Divers", amount: Number(t.misc_cost) },
    ].sort((a, b) => b.amount - a.amount);
    const revenue = Number(t.revenue);
    const margin = Number(t.margin);
    return {
      tournee_id: t.id,
      reference: t.reference,
      name: t.name,
      scheduled_date: t.scheduled_date,
      status: t.status,
      company_name: companyName.get(t.company_id) ?? "",
      client_name: t.client_id ? (clientName.get(t.client_id) ?? null) : null,
      driver_name: t.driver_id ? (driverName.get(t.driver_id) ?? null) : t.contractor_id ? (contractorName.get(t.contractor_id) ?? null) : null,
      vehicle_plate: t.vehicle_id ? (vehicleOf.get(t.vehicle_id)?.plate ?? null) : null,
      revenue,
      cost: Number(t.total_cost),
      margin,
      margin_pct: revenue > 0 ? (margin / revenue) * 100 : null,
      threshold_pct: Number(t.threshold_pct),
      main_cost_label: parts[0].label,
      main_cost_amount: parts[0].amount,
      level: margin < 0 ? "danger" : "warning",
      no_driver: !t.driver_id && !t.contractor_id,
    };
  });

  return {
    from,
    to,
    totals,
    by_client: finishRows(byClient, totals.revenue),
    by_vehicle: finishRows(byVehicle, totals.revenue),
    by_driver: finishRows(byDriver, totals.revenue),
    by_company: finishRows(byCompany, totals.revenue),
    // Déjà triées en SQL : les tournées sans CA saisi en tête (les plus urgentes).
    alerts,
    months: [...months.values()]
      .map((m) => ({ ...m, margin_pct: m.revenue > 0 ? (m.margin / m.revenue) * 100 : 0 }))
      .sort((a, b) => a.month.localeCompare(b.month)),
    unbilled_tournees: unbilledCount,
    unbilled_revenue: unbilledRevenue,
    alerts_truncated: alertRows.length > ALERT_LIMIT,
    thresholds: companies
      .map((c) => ({ company_id: c.id, company_name: c.name, margin_alert_pct: c.margin_alert_pct ?? 8 }))
      .sort((a, b) => a.company_name.localeCompare(b.company_name)),
  };
}

/** Référentiel léger des sociétés + leur seuil d'alerte (table commune). */
export async function getCompanyThresholds(): Promise<
  { id: string; name: string; margin_alert_pct: number }[]
> {
  // `companies` est commune et non filtrée par scopedSupa : un gérant de
  // société ne voit (et ne peut sélectionner) que la sienne.
  const scope = await getScope();
  let q = (await scopedSupa()).from("companies").select("id, name, margin_alert_pct");
  if (scope.company_id && (scope.role === "gerant_societe" || scope.role === "chef_site")) q = q.eq("id", scope.company_id);
  const rows = unwrap<any[]>(await q, "company thresholds");
  return rows
    .map((c) => ({ id: c.id, name: c.name, margin_alert_pct: c.margin_alert_pct ?? 8 }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/* ── Fenêtres de temps ─────────────────────────────────────────────────────── */

export type RangeKey = "mois" | "trimestre" | "annee" | "12mois";

export const RANGE_LABELS: Record<RangeKey, string> = {
  mois: "Mois en cours",
  trimestre: "Trimestre en cours",
  annee: "Année civile",
  "12mois": "12 derniers mois",
};

export function isRangeKey(v: string | undefined): v is RangeKey {
  return v === "mois" || v === "trimestre" || v === "annee" || v === "12mois";
}

/** Bornes de la fenêtre choisie, calculées à partir de la date du jour (Paris). */
export function resolveRange(key: RangeKey, todayIso: string): { from: string; to: string } {
  const [y, m, d] = todayIso.split("-").map(Number);
  const iso = (yy: number, mm: number, dd: number) =>
    `${String(yy).padStart(4, "0")}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
  const lastDay = (yy: number, mm: number) => new Date(Date.UTC(yy, mm, 0)).getUTCDate();

  if (key === "mois") return { from: iso(y, m, 1), to: iso(y, m, lastDay(y, m)) };
  if (key === "trimestre") {
    const startMonth = Math.floor((m - 1) / 3) * 3 + 1;
    const endMonth = startMonth + 2;
    return { from: iso(y, startMonth, 1), to: iso(y, endMonth, lastDay(y, endMonth)) };
  }
  if (key === "annee") return { from: iso(y, 1, 1), to: iso(y, 12, 31) };

  // 12 derniers mois glissants, jusqu'à aujourd'hui
  const start = new Date(Date.UTC(y, m - 1 - 11, 1));
  return {
    from: iso(start.getUTCFullYear(), start.getUTCMonth() + 1, 1),
    to: iso(y, m, d),
  };
}
