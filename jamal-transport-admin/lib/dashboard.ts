/**
 * lib/dashboard.ts — tableau de bord riche : périodes comparées + alertes.
 * Une seule passe de lectures, tout est agrégé côté serveur.
 */

import { supa, unwrap } from "@/lib/db";
import { getWorkspace } from "@/lib/workspace";
import { computeProfitability } from "@/lib/tournees";
import { todayParis } from "@/lib/format";

export type PeriodKey = "jour" | "semaine" | "mois" | "annee";

export type PeriodRange = {
  key: PeriodKey;
  label: string;
  start: string;
  end: string;
  prev_start: string;
  prev_end: string;
};

function iso(d: Date) {
  return d.toISOString().slice(0, 10);
}

export function resolvePeriod(key: PeriodKey, today?: Date): PeriodRange {
  const ref = today ?? new Date(`${todayParis()}T00:00:00Z`);
  const base = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), ref.getUTCDate()));
  let start = new Date(base);
  let end = new Date(base);

  if (key === "jour") {
    // start = end = aujourd'hui
  } else if (key === "semaine") {
    const dow = base.getUTCDay() === 0 ? 7 : base.getUTCDay();
    start = new Date(base);
    start.setUTCDate(base.getUTCDate() - dow + 1);
    end = new Date(start);
    end.setUTCDate(start.getUTCDate() + 6);
  } else if (key === "mois") {
    start = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), 1));
    end = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 0));
  } else {
    start = new Date(Date.UTC(base.getUTCFullYear(), 0, 1));
    end = new Date(Date.UTC(base.getUTCFullYear(), 11, 31));
  }

  // Période précédente : mois/année CALENDAIRES précédents (et non un simple
  // recul du même nombre de jours, qui débordait sur les mois de 31 jours).
  let prevStart: Date;
  let prevEnd: Date;
  if (key === "mois") {
    prevStart = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() - 1, 1));
    prevEnd = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 0));
  } else if (key === "annee") {
    prevStart = new Date(Date.UTC(start.getUTCFullYear() - 1, 0, 1));
    prevEnd = new Date(Date.UTC(start.getUTCFullYear() - 1, 11, 31));
  } else {
    const spanDays = Math.round((end.getTime() - start.getTime()) / 86400000) + 1;
    prevEnd = new Date(start);
    prevEnd.setUTCDate(start.getUTCDate() - 1);
    prevStart = new Date(prevEnd);
    prevStart.setUTCDate(prevEnd.getUTCDate() - spanDays + 1);
  }

  const labels: Record<PeriodKey, string> = {
    jour: "Aujourd'hui",
    semaine: "Cette semaine",
    mois: "Ce mois",
    annee: "Cette année",
  };

  return {
    key,
    label: labels[key],
    start: iso(start),
    end: iso(end),
    prev_start: iso(prevStart),
    prev_end: iso(prevEnd),
  };
}

export type PeriodStats = {
  tournees: number;
  km: number;
  revenue: number;
  cost: number;
  margin: number;
  margin_pct: number;
  missions: number;
  delivered: number;
  on_time_pct: number;
};

export type DashboardData = {
  period: PeriodRange;
  current: PeriodStats;
  previous: PeriodStats;
  fleet: { total: number; active: number; maintenance: number; alerts: number };
  people: { employees: number; drivers: number; absences: number };
  finance: { invoiced_ttc: number; pending_ttc: number; overdue_ttc: number; overdue_count: number; cash: number };
  status_split: { label: string; value: number }[];
  driver_load: { name: string; tournees: number; hours: number }[];
  upcoming: { reference: string; name: string; date: string; driver: string | null; vehicle: string | null; status: string }[];
  alerts: { kind: string; label: string; detail: string; level: "danger" | "warning" }[];
};

function emptyStats(): PeriodStats {
  return { tournees: 0, km: 0, revenue: 0, cost: 0, margin: 0, margin_pct: 0, missions: 0, delivered: 0, on_time_pct: 0 };
}

export async function getDashboard(periodKey: PeriodKey): Promise<DashboardData> {
  const ws = await getWorkspace();
  const s = supa();
  const period = resolvePeriod(periodKey);
  const today = todayParis();
  const horizon30 = iso(new Date(Date.now() + 30 * 86400000));

  const [tourneesRes, missionsRes, vehiclesRes, employeesRes, absencesRes, invoicesRes, cashRes, docsRes, upcomingRes] =
    await Promise.all([
      s
        .from("tournees")
        .select("*, employees(first_name, last_name, monthly_gross_salary, employer_charges_pct), vehicles(plate, monthly_cost, cost_per_km)")
        .eq("workspace", ws)
        .gte("scheduled_date", period.prev_start)
        .lte("scheduled_date", period.end),
      s
        .from("missions")
        .select("scheduled_date, status, delivery_status, price")
        .eq("workspace", ws)
        .gte("scheduled_date", period.prev_start)
        .lte("scheduled_date", period.end),
      s.from("vehicles").select("id, status, next_inspection, insurance_due_date, plate").eq("workspace", ws),
      s.from("employees").select("id, role, status").eq("workspace", ws),
      s.from("absences").select("id, start_date, end_date").eq("workspace", ws),
      s.from("invoices").select("status, total_ttc, due_date").eq("workspace", ws),
      s.from("cash_accounts").select("balance").eq("workspace", ws),
      s.from("documents").select("title, status, due_date").eq("workspace", ws).neq("status", "Valide"),
      s
        .from("tournees")
        .select("reference, name, scheduled_date, status, employees(first_name, last_name), vehicles(plate)")
        .eq("workspace", ws)
        .gte("scheduled_date", todayParis())
        .neq("status", "Annulee")
        .order("scheduled_date", { ascending: true })
        .limit(8),
    ]);

  const tournees = unwrap<any[]>(tourneesRes, "dash tournees");
  const missions = unwrap<any[]>(missionsRes, "dash missions");
  const vehicles = unwrap<any[]>(vehiclesRes, "dash vehicles");
  const employees = unwrap<any[]>(employeesRes, "dash employees");
  const absences = unwrap<any[]>(absencesRes, "dash absences");
  const invoices = unwrap<any[]>(invoicesRes, "dash invoices");
  const cash = unwrap<{ balance: number }[]>(cashRes, "dash cash");
  const docs = unwrap<any[]>(docsRes, "dash docs");
  const upcomingRows = unwrap<any[]>(upcomingRes, "dash upcoming");

  const statsFor = (from: string, to: string): PeriodStats => {
    // Seules les tournées réellement effectuées comptent dans le CA : c'est la
    // même base que la préfacturation, les deux chiffres se réconcilient.
    const inRange = tournees.filter(
      (t) => t.scheduled_date >= from && t.scheduled_date <= to && t.status === "Terminee"
    );
    let revenue = 0;
    let cost = 0;
    let km = 0;
    for (const t of inRange) {
      const p = computeProfitability(t, t.employees ?? null, t.vehicles ?? null);
      revenue += p.revenue;
      cost += p.total_cost;
      km += t.km_estimated ?? 0;
    }
    const missionsRange = missions.filter(
      (m) => m.scheduled_date >= from && m.scheduled_date <= to && m.status !== "Annulee"
    );
    const delivered = missionsRange.filter((m) => m.status === "Livree").length;
    return {
      tournees: inRange.length,
      km,
      revenue,
      cost,
      margin: revenue - cost,
      margin_pct: revenue > 0 ? ((revenue - cost) / revenue) * 100 : 0,
      missions: missionsRange.length,
      delivered,
      on_time_pct: missionsRange.length > 0 ? (delivered / missionsRange.length) * 100 : 0,
    };
  };

  const current = statsFor(period.start, period.end);
  const previous = statsFor(period.prev_start, period.prev_end);

  // Répartition des statuts de tournées sur la période
  const statusMap = new Map<string, number>();
  for (const t of tournees.filter((x) => x.scheduled_date >= period.start && x.scheduled_date <= period.end)) {
    statusMap.set(t.status, (statusMap.get(t.status) ?? 0) + 1);
  }

  // Charge par chauffeur
  const loadMap = new Map<string, { name: string; tournees: number; hours: number }>();
  for (const t of tournees.filter(
    (x) => x.scheduled_date >= period.start && x.scheduled_date <= period.end && x.driver_id && x.status !== "Annulee"
  )) {
    const name = t.employees ? `${t.employees.first_name} ${t.employees.last_name}` : "Chauffeur";
    const entry = loadMap.get(t.driver_id) ?? { name, tournees: 0, hours: 0 };
    entry.tournees += 1;
    entry.hours += t.hours_estimated ?? 0;
    loadMap.set(t.driver_id, entry);
  }

  // Alertes flotte + documents
  const alerts: DashboardData["alerts"] = [];
  for (const v of vehicles) {
    if (v.next_inspection && v.next_inspection <= horizon30) {
      alerts.push({
        kind: "Flotte",
        label: `${v.plate} · contrôle technique`,
        detail: v.next_inspection,
        level: v.next_inspection < today ? "danger" : "warning",
      });
    }
    if (v.insurance_due_date && v.insurance_due_date <= horizon30) {
      alerts.push({
        kind: "Flotte",
        label: `${v.plate} · assurance`,
        detail: v.insurance_due_date,
        level: v.insurance_due_date < today ? "danger" : "warning",
      });
    }
  }
  for (const d of docs.slice(0, 10)) {
    alerts.push({
      kind: "Document",
      label: d.title,
      detail: d.status + (d.due_date ? ` · ${d.due_date}` : ""),
      level: d.status === "Manquant" ? "danger" : "warning",
    });
  }

  const overdue = invoices.filter((i) => i.status === "Envoyee" && i.due_date && i.due_date < today);

  return {
    period,
    current,
    previous,
    fleet: {
      total: vehicles.length,
      active: vehicles.filter((v) => v.status === "Actif").length,
      maintenance: vehicles.filter((v) => v.status === "Maintenance").length,
      alerts: alerts.filter((a) => a.kind === "Flotte").length,
    },
    people: {
      employees: employees.filter((e) => e.status === "Actif").length,
      drivers: employees.filter((e) => e.status === "Actif" && e.role === "Chauffeur livreur").length,
      absences: absences.filter((a) => a.start_date <= today && a.end_date >= today).length,
    },
    finance: {
      invoiced_ttc: invoices.filter((i) => i.status !== "Annulee").reduce((s, i) => s + i.total_ttc, 0),
      pending_ttc: invoices.filter((i) => i.status === "Envoyee").reduce((s, i) => s + i.total_ttc, 0),
      overdue_ttc: overdue.reduce((s, i) => s + i.total_ttc, 0),
      overdue_count: overdue.length,
      cash: cash.reduce((s, a) => s + a.balance, 0),
    },
    status_split: [...statusMap.entries()].map(([label, value]) => ({ label, value })),
    driver_load: [...loadMap.values()].sort((a, b) => b.tournees - a.tournees).slice(0, 8),
    upcoming: upcomingRows
      .map((t) => ({
        reference: t.reference,
        name: t.name,
        date: t.scheduled_date,
        driver: t.employees ? `${t.employees.first_name} ${t.employees.last_name}` : null,
        vehicle: t.vehicles?.plate ?? null,
        status: t.status,
      })),
    alerts: alerts.slice(0, 12),
  };
}

export function variation(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return ((current - previous) / Math.abs(previous)) * 100;
}
