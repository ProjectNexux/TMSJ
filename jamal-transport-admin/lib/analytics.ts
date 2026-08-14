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
import { getWorkspace } from "@/lib/workspace";
import { computeProfitability } from "@/lib/tournees";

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
  thresholds: { company_id: string; company_name: string; margin_alert_pct: number }[];
};

const SELECT = `id, reference, name, scheduled_date, status, company_id, client_id, driver_id, vehicle_id, contractor_id,
  km_estimated, hours_estimated, revenue_flat, revenue_km_rate, surcharge_fuel, other_revenue,
  toll_cost, driver_cost_override, vehicle_cost_override, subcontractor_cost, misc_cost,
  companies(name, margin_alert_pct),
  clients(name),
  employees(first_name, last_name, monthly_gross_salary, employer_charges_pct),
  vehicles(plate, brand, model, monthly_cost, cost_per_km),
  contractors(name)`;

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
 * Analyse de rentabilité sur une fenêtre de dates (bornes incluses, yyyy-mm-dd).
 * `companyId` restreint à une société du groupe.
 */
export async function getAnalytics(from: string, to: string, companyId?: string): Promise<AnalyticsData> {
  const ws = await getWorkspace();
  const s = supa();

  // Ordre déterministe : le seuil et le libellé d'un regroupement ne doivent pas
  // dépendre de l'ordre de retour de Postgres, qui n'est pas garanti.
  let q = s
    .from("tournees")
    .select(SELECT)
    .eq("workspace", ws)
    .gte("scheduled_date", from)
    .lte("scheduled_date", to)
    .order("scheduled_date", { ascending: true })
    .order("id", { ascending: true });
  if (companyId) q = q.eq("company_id", companyId);

  const [tourneesRes, companiesRes] = await Promise.all([
    q,
    s.from("companies").select("id, name, margin_alert_pct"),
  ]);
  const rows = unwrap<any[]>(tourneesRes, "analytics tournees");
  const companies = unwrap<any[]>(companiesRes, "companies");

  const thresholdOf = new Map<string, number>();
  for (const c of companies) thresholdOf.set(c.id, c.margin_alert_pct ?? 8);

  const totals = emptyTotals();
  const byClient = new Map<string, Bucket>();
  const byVehicle = new Map<string, Bucket>();
  const byDriver = new Map<string, Bucket>();
  const byCompany = new Map<string, Bucket>();
  const months = new Map<string, MonthPoint>();
  const alerts: MarginAlert[] = [];
  let unbilledCount = 0;
  let unbilledRevenue = 0;

  const bump = (
    map: Map<string, Bucket>,
    key: string,
    label: string,
    sublabel: string | null,
    threshold: number,
    t: any,
    p: ReturnType<typeof computeProfitability>
  ) => {
    const b = map.get(key) ?? {
      key,
      label,
      sublabel,
      tournees: 0,
      km: 0,
      hours: 0,
      revenue: 0,
      cost: 0,
      margin: 0,
      threshold,
    };
    // Un client servi par deux sociétés hérite du seuil le PLUS EXIGEANT :
    // sinon le résultat dépendrait de l'ordre des lignes.
    b.threshold = Math.max(b.threshold, threshold);
    b.tournees += 1;
    b.km += t.km_estimated ?? 0;
    b.hours += t.hours_estimated ?? 0;
    b.revenue += p.revenue;
    b.cost += p.total_cost;
    b.margin += p.margin;
    map.set(key, b);
  };

  for (const t of rows) {
    if (t.status === "Annulee") continue;

    const p = computeProfitability(t, t.employees ?? null, t.vehicles ?? null);
    const threshold = thresholdOf.get(t.company_id) ?? 8;
    const driverName = t.employees ? `${t.employees.first_name} ${t.employees.last_name}` : null;
    const vehicleLabel = t.vehicles ? t.vehicles.plate : null;

    // ── Alertes : toutes les tournées non annulées, y compris à venir ────────
    // Une marge négative alerte toujours, même si le revenu n'a pas été saisi :
    // c'est justement le cas d'une tournée roulée sans tarif.
    if (p.margin < 0 || (p.revenue > 0 && p.margin_pct < threshold)) {
      const parts: { label: string; amount: number }[] = [
        { label: "Chauffeur", amount: p.driver_cost },
        { label: "Véhicule", amount: p.vehicle_cost },
        { label: "Péages", amount: p.toll_cost },
        { label: "Sous-traitance", amount: p.subcontractor_cost },
        { label: "Divers", amount: p.misc_cost },
      ].sort((a, b) => b.amount - a.amount);

      alerts.push({
        tournee_id: t.id,
        reference: t.reference,
        name: t.name,
        scheduled_date: t.scheduled_date,
        status: t.status,
        company_name: t.companies?.name ?? "",
        client_name: t.clients?.name ?? null,
        driver_name: driverName,
        vehicle_plate: vehicleLabel,
        revenue: p.revenue,
        cost: p.total_cost,
        margin: p.margin,
        margin_pct: p.revenue > 0 ? p.margin_pct : null,
        threshold_pct: threshold,
        main_cost_label: parts[0].label,
        main_cost_amount: parts[0].amount,
        level: p.margin < 0 ? "danger" : "warning",
      });
    }

    // ── Agrégats : seules les tournées réalisées ─────────────────────────────
    if (t.status !== "Terminee") continue;

    totals.tournees += 1;
    totals.km += t.km_estimated ?? 0;
    totals.revenue += p.revenue;
    totals.cost += p.total_cost;
    totals.margin += p.margin;
    totals.driver_cost += p.driver_cost;
    totals.vehicle_cost += p.vehicle_cost;
    totals.toll_cost += p.toll_cost;
    totals.subcontractor_cost += p.subcontractor_cost;
    totals.misc_cost += p.misc_cost;

    const month = String(t.scheduled_date ?? "").slice(0, 7);
    if (month) {
      const m = months.get(month) ?? { month, revenue: 0, cost: 0, margin: 0, margin_pct: 0 };
      m.revenue += p.revenue;
      m.cost += p.total_cost;
      m.margin += p.margin;
      months.set(month, m);
    }

    bump(byCompany, t.company_id ?? "?", t.companies?.name ?? "Société inconnue", null, threshold, t, p);

    if (t.client_id) {
      bump(byClient, t.client_id, t.clients?.name ?? "Client inconnu", t.companies?.name ?? null, threshold, t, p);
    } else {
      unbilledCount += 1;
      unbilledRevenue += p.revenue;
    }

    if (t.vehicle_id && vehicleLabel) {
      bump(
        byVehicle,
        t.vehicle_id,
        vehicleLabel,
        [t.vehicles?.brand, t.vehicles?.model].filter(Boolean).join(" ") || null,
        threshold,
        t,
        p
      );
    }

    if (t.driver_id && driverName) {
      bump(byDriver, t.driver_id, driverName, null, threshold, t, p);
    } else if (t.contractor_id) {
      bump(byDriver, `st:${t.contractor_id}`, t.contractors?.name ?? "Sous-traitant", "Sous-traitance", threshold, t, p);
    }
  }

  totals.margin_pct = totals.revenue > 0 ? (totals.margin / totals.revenue) * 100 : 0;

  return {
    from,
    to,
    totals,
    by_client: finishRows(byClient, totals.revenue),
    by_vehicle: finishRows(byVehicle, totals.revenue),
    by_driver: finishRows(byDriver, totals.revenue),
    by_company: finishRows(byCompany, totals.revenue),
    // Les tournées sans CA saisi passent en tête : ce sont les plus urgentes.
    alerts: alerts.sort(
      (a, b) =>
        (a.margin_pct ?? -Infinity) - (b.margin_pct ?? -Infinity) ||
        (a.scheduled_date ?? "").localeCompare(b.scheduled_date ?? "")
    ),
    months: [...months.values()]
      .map((m) => ({ ...m, margin_pct: m.revenue > 0 ? (m.margin / m.revenue) * 100 : 0 }))
      .sort((a, b) => a.month.localeCompare(b.month)),
    unbilled_tournees: unbilledCount,
    unbilled_revenue: unbilledRevenue,
    thresholds: companies
      .map((c) => ({ company_id: c.id, company_name: c.name, margin_alert_pct: c.margin_alert_pct ?? 8 }))
      .sort((a, b) => a.company_name.localeCompare(b.company_name)),
  };
}

/** Référentiel léger des sociétés + leur seuil d'alerte (table commune). */
export async function getCompanyThresholds(): Promise<
  { id: string; name: string; margin_alert_pct: number }[]
> {
  const rows = unwrap<any[]>(
    await supa().from("companies").select("id, name, margin_alert_pct"),
    "company thresholds"
  );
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
