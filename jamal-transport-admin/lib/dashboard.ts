/**
 * lib/dashboard.ts — tableau de bord riche : périodes comparées + alertes.
 * Une seule passe de lectures en parallèle ; les indicateurs de tournées sont
 * agrégés EN SQL (`tournee_stats`, jumeau des formules de lib/tournees.ts) —
 * le tableau de bord ne charge aucune ligne de tournée, quel que soit le
 * volume, et ne peut donc pas être tronqué par le plafond Supabase.
 *
 * Trois vues (exploitation / administrative / financière) partagent le même
 * appel `getDashboard` : les blocs `exploitation`, `admin` et `finance_extra`
 * sont calculés en parallèle des indicateurs historiques.
 */

import { supa, unwrap } from "@/lib/db";
import { scopedSupa } from "@/lib/scope";
import { getScope, getWorkspace } from "@/lib/workspace";
import { currentPeriod, monthsBefore, nextPeriodStart, todayParis } from "@/lib/format";
import { getCompliance } from "@/lib/conformite";
import { cachedOpenViolations, getNotifications, type Notification } from "@/lib/notifications";
import { employeeScopeFilter, getTourneeStats, scopeRpcParams, sumStats, type TourneeStatRow } from "@/lib/queries";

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
  /** Tournées terminées. */
  tournees: number;
  km: number;
  /** CA = tournées terminées (tourneeRevenue) + missions livrées hors tournée — base de la préfacturation. */
  revenue: number;
  /** Coûts des tournées terminées (computeProfitability). */
  cost: number;
  margin: number;
  margin_pct: number;
  /** Missions non annulées. */
  missions: number;
  delivered: number;
  /**
   * Taux de RÉALISATION (livrées / missions) — pas une ponctualité : aucun
   * créneau de livraison n'est enregistré pour la mesurer.
   */
  completion_pct: number;
};

/** Alerte issue du centre de notifications, réduite à l'affichage. */
export type DashboardAlert = Pick<Notification, "level" | "domain" | "title" | "detail" | "href" | "read">;

export type ExploitationBlock = {
  /** Missions de la période (hors annulées). */
  missions: { delivered: number; failed: number; pending: number };
  /** Tournées du jour par statut. */
  today: { planned: number; running: number; done: number };
  /** Chauffeurs avec une activité ouverte (hors repos) à l'instant. */
  active_drivers: { name: string; kind: string; since: string; tournee: string | null }[];
  /** Tournées à venir (hors sous-traitance) non affectées. */
  upcoming_no_driver: number;
  upcoming_no_vehicle: number;
  alerts: DashboardAlert[];
};

export type AdminBlock = {
  compliance: {
    licences_to_renew: number;
    licences_expired: number;
    vehicles_non_compliant: number;
    drivers_at_risk: number;
    blocking: number;
    warning: number;
  };
  documents: { count: number; items: { title: string; category: string; status: string; due_date: string | null }[] };
  employee_docs_expiring: { employee: string; category: string; expires_on: string }[];
  people: { headcount: number; absences: number; drivers_without_account: number };
  tasks: {
    open: number;
    items: { title: string; domain: string; priority: string; status: string; due_date: string | null; owner: string | null }[];
  };
  attestations_expiring: { contractor: string; kind: string; expires_on: string; status: string }[];
  rse_open_violations: number;
  unread_by_domain: { domain: string; unread: number; danger: number }[];
};

export type FinanceExtraBlock = {
  overdue_top: { id: string; invoice_number: string; client: string; due_date: string; days: number; total_ttc: number }[];
  /** Tournées terminées non facturées du MOIS COURANT (même périmètre que la préfacturation). */
  unbilled: { count: number; amount: number; period: string };
  forecast_30d: { inflow: number; outflow: number; net: number; count: number };
  top_clients: { name: string; revenue: number; tournees: number }[];
  alerts: DashboardAlert[];
};

export type DashboardData = {
  period: PeriodRange;
  current: PeriodStats;
  previous: PeriodStats;
  fleet: { total: number; active: number; maintenance: number; alerts: number };
  people: { employees: number; drivers: number; absences: number };
  /** Factures des 12 derniers mois (date d'émission), TTC. */
  finance: { invoiced_ttc: number; pending_ttc: number; overdue_ttc: number; overdue_count: number; cash: number; since: string };
  status_split: { label: string; value: number }[];
  driver_load: { name: string; tournees: number; hours: number }[];
  upcoming: { reference: string; name: string; date: string; driver: string | null; vehicle: string | null; status: string }[];
  alerts: { kind: string; label: string; detail: string; level: "danger" | "warning" }[];
  exploitation: ExploitationBlock;
  admin: AdminBlock;
  finance_extra: FinanceExtraBlock;
};

const DRIVING_ROLES = ["Chauffeur livreur", "Chef d'equipe"];

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}

/** Nombre de lignes retourné par une requête `head: true`. */
async function countOf(q: PromiseLike<{ count: number | null; error: { message: string } | null }>, context: string): Promise<number> {
  const { count, error } = await q;
  if (error) throw new Error(`Supabase [${context}]: ${error.message}`);
  return count ?? 0;
}

/**
 * Tout ce qui porte sur les tournées est agrégé en SQL (`tournee_stats`) :
 * aucune ligne de tournée n'est chargée, quel que soit le volume. Les autres
 * lectures sont bornées (fenêtre de dates ou `.limit()`), 12 mois maximum.
 */
export async function getDashboard(periodKey: PeriodKey): Promise<DashboardData> {
  const ws = await getWorkspace();
  const s = (await scopedSupa());
  const period = resolvePeriod(periodKey);
  const today = todayParis();
  const horizon30 = iso(new Date(new Date(`${today}T00:00:00Z`).getTime() + 30 * 86400000));
  const month = currentPeriod();
  const monthEnd = iso(new Date(Date.parse(`${nextPeriodStart(month)}T00:00:00Z`) - 86400000));
  // Fenêtre maximale des factures : 12 mois glissants (date d'émission).
  const since12 = monthsBefore(today, 12);
  const rpcScope = await scopeRpcParams();
  const scope = await getScope();

  // `any` assumé : les types du query builder Supabase sont trop profonds pour
  // être passés en générique (TS2589).
  const upcomingOwn = (q: any) =>
    q.eq("workspace", ws).gte("scheduled_date", today).lte("scheduled_date", horizon30).in("status", ["Planifiee", "En cours"]).is("contractor_id", null);

  const [
    statsCur,
    statsPrev,
    statsToday,
    statsMonth,
    byClient,
    byDriver,
    vehiclesRes,
    employeesRes,
    clientsRes,
    absencesRes,
    invoiceTotalsRes,
    overdueRes,
    cashRes,
    docsRes,
    upcomingRes,
    activitiesRes,
    noDriverCount,
    noVehicleCount,
    tasksRes,
    empDocsRes,
    forecastRes,
    compliance,
    feed,
    violations,
  ] = await Promise.all([
    getTourneeStats(period.start, period.end),
    getTourneeStats(period.prev_start, period.prev_end),
    getTourneeStats(today, today),
    // Mois courant : « tournées terminées non facturées », même lot que
    // /facturation/prefacturation.
    getTourneeStats(`${month}-01`, monthEnd),
    getTourneeStats(period.start, period.end, "client"),
    getTourneeStats(period.start, period.end, "driver"),
    s.from("vehicles").select("id, status, next_inspection, insurance_due_date, plate").eq("workspace", ws).limit(500),
    s.from("employees").select("id, role, status, auth_user_id, first_name, last_name").eq("workspace", ws).limit(500),
    s.from("clients").select("id, name").eq("workspace", ws).limit(500),
    // Absences en cours aujourd'hui seulement, périmètre via le salarié
    // (`absences` ne porte ni société ni site).
    // (`as any` : types du builder trop profonds pour le générique, TS2589.)
    employeeScopeFilter(
      s.from("absences").select("id, employees!inner(company_id, site_id)").eq("workspace", ws).lte("start_date", today).gte("end_date", today) as any,
      scope
    ).limit(500) as PromiseLike<{ data: any[] | null; error: { message: string } | null }>,
    // Les factures n'ont pas de site : périmètre par société seulement.
    supa().rpc("invoice_totals", { ws, p_company: rpcScope.p_company, p_from: since12, p_to: null, p_today: today }),
    s
      .from("invoices")
      .select("id, invoice_number, client_name, total_ttc, due_date")
      .eq("workspace", ws)
      .eq("status", "Envoyee")
      .eq("kind", "facture")
      .lt("due_date", today)
      .order("due_date", { ascending: true })
      .limit(5),
    s.from("cash_accounts").select("balance").eq("workspace", ws).limit(100),
    s.from("documents").select("title, category, status, due_date").eq("workspace", ws).neq("status", "Valide").order("due_date", { ascending: true, nullsFirst: false }).limit(100),
    s
      .from("tournees")
      .select("reference, name, scheduled_date, status, employees(first_name, last_name), vehicles(plate)")
      .eq("workspace", ws)
      .gte("scheduled_date", today)
      .neq("status", "Annulee")
      .order("scheduled_date", { ascending: true })
      .limit(8),
    // Activités ouvertes maintenant (hors repos) : qui est au volant / au travail.
    s
      .from("driver_activities")
      .select("employee_id, kind, started_at, tournees(reference), employees!inner(first_name, last_name, company_id, site_id)")
      .eq("workspace", ws)
      .is("ended_at", null)
      .neq("kind", "repos")
      .limit(200),
    // Trous d'affectation à 30 jours (hors sous-traitance) : comptés en SQL.
    countOf(upcomingOwn(s.from("tournees").select("id", { count: "exact", head: true })).is("driver_id", null), "dash sans chauffeur"),
    countOf(upcomingOwn(s.from("tournees").select("id", { count: "exact", head: true })).is("vehicle_id", null), "dash sans véhicule"),
    s
      .from("tasks")
      .select("title, domain, priority, status, due_date, owner")
      .eq("workspace", ws)
      .neq("status", "Termine")
      .order("due_date", { ascending: true, nullsFirst: false })
      .limit(200),
    s
      .from("employee_documents")
      .select("employee_id, category, expires_on, employees!inner(first_name, last_name, status, company_id, site_id)")
      .eq("workspace", ws)
      .gte("expires_on", today)
      .lte("expires_on", horizon30)
      .order("expires_on", { ascending: true })
      .limit(100),
    s.from("cash_forecast").select("amount, expected_date").eq("workspace", ws).eq("done", 0).lte("expected_date", horizon30).limit(500),
    getCompliance(ws),
    getNotifications(),
    cachedOpenViolations(ws),
  ]);

  const vehicles = unwrap<any[]>(vehiclesRes, "dash vehicles");
  const employees = unwrap<any[]>(employeesRes, "dash employees");
  const clients = unwrap<{ id: string; name: string }[]>(clientsRes, "dash clients");
  const absences = unwrap<any[]>(absencesRes, "dash absences");
  const invoiceTotals = unwrap<any[]>(invoiceTotalsRes, "invoice_totals");
  const overdueRows = unwrap<any[]>(overdueRes, "dash overdue");
  const cash = unwrap<{ balance: number }[]>(cashRes, "dash cash");
  const docs = unwrap<any[]>(docsRes, "dash docs");
  const upcomingRows = unwrap<any[]>(upcomingRes, "dash upcoming");
  const activities = unwrap<any[]>(activitiesRes, "dash activities");
  const tasks = unwrap<any[]>(tasksRes, "dash tasks");
  const empDocs = unwrap<any[]>(empDocsRes, "dash employee docs");
  const forecast = unwrap<{ amount: number; expected_date: string }[]>(forecastRes, "dash forecast");

  // Les activités et dossiers salariés ne portent pas de périmètre : ils sont
  // ramenés aux salariés visibles (liste elle-même filtrée par scopedSupa).
  const employeeIds = new Set<string>(employees.map((e) => e.id));
  const employeeName = new Map<string, string>(employees.map((e) => [e.id, `${e.first_name} ${e.last_name}`]));
  const clientName = new Map<string, string>(clients.map((c) => [c.id, c.name]));

  const statsFor = (rows: TourneeStatRow[]): PeriodStats => {
    // Seules les tournées réellement effectuées comptent dans le CA : c'est la
    // même base que la préfacturation, les deux chiffres se réconcilient.
    const agg = sumStats(rows);
    const revenue = agg.revenue + agg.standalone_revenue;
    return {
      tournees: agg.done,
      km: agg.km,
      revenue,
      cost: agg.cost,
      margin: revenue - agg.cost,
      margin_pct: revenue > 0 ? ((revenue - agg.cost) / revenue) * 100 : 0,
      missions: agg.missions_total,
      delivered: agg.missions_delivered,
      completion_pct: agg.completion_pct ?? 0,
    };
  };
  const current = statsFor(statsCur);
  const previous = statsFor(statsPrev);
  const periodAgg = sumStats(statsCur);
  const todayAgg = sumStats(statsToday);
  const monthAgg = sumStats(statsMonth);

  // Répartition des statuts de tournées sur la période
  const statusMap = new Map<string, number>([
    ["Planifiee", periodAgg.planned],
    ["En cours", periodAgg.running],
    ["Terminee", periodAgg.done],
    ["Annulee", periodAgg.cancelled],
  ]);
  for (const [k, v] of [...statusMap.entries()]) if (v === 0) statusMap.delete(k);

  // Charge par chauffeur (tournées non annulées de la période)
  const loadMap = new Map<string, { name: string; tournees: number; hours: number }>();
  for (const r of byDriver) {
    if (!r.group_key) continue;
    const entry = loadMap.get(r.group_key) ?? { name: employeeName.get(r.group_key) ?? "Chauffeur", tournees: 0, hours: 0 };
    entry.tournees += r.tournees - r.cancelled;
    entry.hours += r.hours;
    loadMap.set(r.group_key, entry);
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

  const pickAlert = (n: Notification): DashboardAlert => ({
    level: n.level,
    domain: n.domain,
    title: n.title,
    detail: n.detail,
    href: n.href,
    read: n.read,
  });

  // ── Exploitation ──────────────────────────────────────────────────────────
  const exploitation: ExploitationBlock = {
    missions: {
      delivered: periodAgg.missions_delivered,
      failed: periodAgg.missions_failed,
      pending: Math.max(0, periodAgg.missions_total - periodAgg.missions_delivered - periodAgg.missions_failed),
    },
    today: { planned: todayAgg.planned, running: todayAgg.running, done: todayAgg.done },
    active_drivers: activities
      .filter((a) => employeeIds.has(a.employee_id))
      .map((a) => ({
        name: a.employees ? `${a.employees.first_name} ${a.employees.last_name}` : "Chauffeur",
        kind: a.kind,
        since: a.started_at,
        tournee: a.tournees?.reference ?? null,
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    upcoming_no_driver: noDriverCount,
    upcoming_no_vehicle: noVehicleCount,
    alerts: feed.items
      .filter((n) => n.domain === "Exploitation" || n.domain === "Flotte")
      .slice(0, 10)
      .map(pickAlert),
  };

  // ── Administrative ────────────────────────────────────────────────────────
  const activeEmployees = employees.filter((e) => e.status === "Actif");
  const domainMap = new Map<string, { unread: number; danger: number }>();
  for (const n of feed.items) {
    const entry = domainMap.get(n.domain) ?? { unread: 0, danger: 0 };
    if (!n.read) {
      entry.unread += 1;
      if (n.level === "danger") entry.danger += 1;
    }
    domainMap.set(n.domain, entry);
  }

  const attestationsExpiring: AdminBlock["attestations_expiring"] = [];
  for (const c of compliance.contractors) {
    if (c.status === "Inactif") continue;
    for (const a of c.attestations) {
      if (a.expires_on && a.expires_on < horizon30) {
        attestationsExpiring.push({ contractor: c.contractor_name, kind: a.kind, expires_on: a.expires_on, status: a.status });
      }
    }
  }
  attestationsExpiring.sort((a, b) => a.expires_on.localeCompare(b.expires_on));

  const admin: AdminBlock = {
    compliance: {
      licences_to_renew: compliance.licences.filter((l) => l.status === "A renouveler").length,
      licences_expired: compliance.summary.licences_expired,
      vehicles_non_compliant: compliance.summary.vehicles_non_compliant,
      drivers_at_risk: compliance.summary.drivers_at_risk,
      blocking: compliance.summary.blocking,
      warning: compliance.summary.warning,
    },
    documents: {
      count: docs.length,
      items: docs
        .map((d) => ({ title: d.title, category: d.category ?? "", status: d.status, due_date: d.due_date ?? null }))
        .sort((a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999"))
        .slice(0, 8),
    },
    employee_docs_expiring: empDocs
      .filter((d) => employeeIds.has(d.employee_id) && d.employees?.status !== "Sorti")
      .map((d) => ({
        employee: d.employees ? `${d.employees.first_name} ${d.employees.last_name}` : "Salarié",
        category: d.category,
        expires_on: d.expires_on,
      }))
      .slice(0, 8),
    people: {
      headcount: activeEmployees.length,
      absences: absences.length,
      drivers_without_account: activeEmployees.filter((e) => DRIVING_ROLES.includes(e.role) && !e.auth_user_id).length,
    },
    tasks: {
      open: tasks.length,
      items: tasks.slice(0, 6).map((t) => ({
        title: t.title,
        domain: t.domain ?? "",
        priority: t.priority ?? "",
        status: t.status,
        due_date: t.due_date ?? null,
        owner: t.owner ?? null,
      })),
    },
    attestations_expiring: attestationsExpiring.slice(0, 8),
    rse_open_violations: violations.length,
    unread_by_domain: [...domainMap.entries()]
      .map(([domain, v]) => ({ domain, ...v }))
      .sort((a, b) => b.danger - a.danger || b.unread - a.unread || a.domain.localeCompare(b.domain)),
  };

  // ── Financière ────────────────────────────────────────────────────────────
  // Top clients : CA des tournées terminées de la période, par client.
  const clientMap = new Map<string, { name: string; revenue: number; tournees: number }>();
  for (const r of byClient) {
    if (r.done === 0) continue;
    const key = r.group_key ?? "none";
    const entry = clientMap.get(key) ?? { name: r.group_key ? (clientName.get(r.group_key) ?? "Client") : "Sans client", revenue: 0, tournees: 0 };
    entry.revenue += r.revenue;
    entry.tournees += r.done;
    clientMap.set(key, entry);
  }

  const inflow = forecast.filter((f) => f.amount > 0).reduce((sum, f) => sum + f.amount, 0);
  const outflow = forecast.filter((f) => f.amount < 0).reduce((sum, f) => sum + f.amount, 0);

  // Factures : agrégées en SQL (invoice_totals) sur 12 mois d'émission.
  // Facturé = envoyé ou payé, avoirs compris (négatifs) : ni brouillons ni annulées.
  const sumInvoices = (keep: (r: any) => boolean) => invoiceTotals.filter(keep).reduce((sum, r) => sum + Number(r.total_ttc ?? 0), 0);
  const invoicedTtc = sumInvoices((r) => r.status === "Envoyee" || r.status === "Payee");
  const pendingTtc = sumInvoices((r) => r.status === "Envoyee" && r.kind === "facture");
  const overdueTtc = sumInvoices((r) => r.overdue && r.kind === "facture");
  const overdueCount = invoiceTotals.filter((r) => r.overdue && r.kind === "facture").reduce((sum, r) => sum + Number(r.count ?? 0), 0);

  const finance_extra: FinanceExtraBlock = {
    overdue_top: overdueRows.map((i) => ({
      id: i.id,
      invoice_number: i.invoice_number,
      client: i.client_name ?? "—",
      due_date: i.due_date,
      days: daysBetween(i.due_date, today),
      total_ttc: i.total_ttc,
    })),
    unbilled: { count: monthAgg.unbilled, amount: monthAgg.unbilled_revenue, period: month },
    forecast_30d: { inflow, outflow, net: inflow + outflow, count: forecast.length },
    top_clients: [...clientMap.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 5),
    alerts: feed.items.filter((n) => n.domain === "Finance").slice(0, 10).map(pickAlert),
  };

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
      employees: activeEmployees.length,
      drivers: activeEmployees.filter((e) => e.role === "Chauffeur livreur").length,
      absences: admin.people.absences,
    },
    finance: {
      invoiced_ttc: invoicedTtc,
      pending_ttc: pendingTtc,
      overdue_ttc: overdueTtc,
      overdue_count: overdueCount,
      cash: cash.reduce((s, a) => s + a.balance, 0),
      since: since12,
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
    exploitation,
    admin,
    finance_extra,
  };
}

export function variation(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return ((current - previous) / Math.abs(previous)) * 100;
}
