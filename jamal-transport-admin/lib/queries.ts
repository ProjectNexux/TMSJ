/**
 * lib/queries.ts — lectures métier sur Supabase (Postgres).
 * Toutes les données d'activité sont filtrées par espace (demo/reel) via
 * getWorkspace() — seuls les sociétés et les sites sont communs.
 *
 * Règles de performance (audit pré-bêta) :
 *   • aucune liste sans `.limit()` ni fenêtre de dates : Supabase tronque à
 *     1 000 lignes sans prévenir, et `unwrap` lève alors une erreur ;
 *   • les totaux (grand livre, tournées, missions) viennent d'agrégations SQL
 *     (`ledger_totals`, `tournee_stats`, migration 30_perf.sql), jamais d'une
 *     somme JS sur des lignes chargées en entier ;
 *   • jamais de `.in(ids)` construit à partir d'une requête précédente : on
 *     filtre par jointure embarquée (`sites!inner(company_id)`).
 */

import { cache } from "react";
import { supa, unwrap } from "@/lib/db";
import { scopedSupa } from "@/lib/scope";
import { getScope, getWorkspace, type Scope } from "@/lib/workspace";
import { currentPeriod, monthsBefore, nextPeriodStart, todayParis } from "@/lib/format";

/** Taille maximale d'une liste d'écran (sous le plafond Supabase). */
export const MAX_LIST = 500;

export type Totals = {
  companies: number;
  sites: number;
  /** Tournées planifiées sur le mois courant (toutes sociétés du périmètre). */
  monthly_routes: number;
  employees: number;
  vehicles: number;
  contractors: number;
  open_tasks: number;
  risky_documents: number;
  /** Recettes / dépenses du grand livre sur `period`. */
  revenue: number;
  expenses: number;
  /** Mois de référence des montants (yyyy-mm, heure de Paris). */
  period: string;
};

export type CompanySummary = {
  id: string;
  name: string;
  legal_name: string | null;
  color: string;
  notes: string | null;
  site_count: number;
  /** Tournées planifiées sur le mois courant. */
  monthly_routes: number;
  /** Tournées terminées sur le mois courant. */
  completed_routes: number;
  /** Missions en échec sur le mois courant. */
  incidents: number;
  /** Missions livrées / missions non annulées (mois courant) ; null sans mission. */
  completion_pct: number | null;
  employees: number;
  vehicles: number;
  /** Grand livre du mois courant. */
  revenue: number;
  expenses: number;
  period: string;
};

export type SiteRow = {
  id: string;
  company_id: string;
  company_name: string;
  company_color: string;
  name: string;
  region: string;
  mode: string;
  /** Objectif saisi sur le site (« Tournées / mois (prévu) »). */
  monthly_routes: number;
  vehicles_target: number;
  employees_target: number;
  observations: string | null;
  actual_employees: number;
  actual_vehicles: number;
  contractor_count: number;
  /** Activité réelle du mois courant (tournee_stats). */
  routes_month: number;
  completed_routes: number;
  incidents: number;
  completion_pct: number | null;
};

export type EmployeeRow = {
  id: string;
  first_name: string;
  last_name: string;
  role: string;
  contract_type: string;
  status: string;
  hire_date: string;
  email: string | null;
  phone: string | null;
  company_name: string;
  site_name: string;
};

export type VehicleRow = {
  id: string;
  plate: string;
  brand: string;
  model: string;
  status: string;
  mileage: number;
  next_inspection: string | null;
  insurance_due_date: string | null;
  vin: string | null;
  year: number | null;
  fuel_type: string | null;
  ptac: number | null;
  acquisition_type: string | null;
  acquisition_date: string | null;
  registration_doc: string | null;
  insurance_doc: string | null;
  inspection_doc: string | null;
  company_name: string;
  site_name: string;
};

export type DocumentRow = {
  id: string;
  title: string;
  category: string;
  status: string;
  due_date: string | null;
  owner_type: string;
  owner_name: string;
  company_name: string | null;
  site_name: string | null;
};

export type LedgerRow = {
  id: string;
  label: string;
  type: string;
  amount: number;
  tax_rate: number;
  status: string;
  period: string;
  due_date: string | null;
  company_name: string;
  site_name: string | null;
};

export type TaskRow = {
  id: string;
  title: string;
  domain: string;
  priority: string;
  status: string;
  due_date: string | null;
  owner: string;
  company_name: string | null;
  site_name: string | null;
};

export type ContractorRow = {
  id: string;
  name: string;
  /** Volume contractuel saisi sur la fiche. */
  monthly_routes: number;
  vehicles: number;
  employees: number;
  status: string;
  contact_name: string | null;
  notes: string | null;
  site_name: string;
  company_name: string;
  /** Activité réelle du mois courant : tournées confiées / terminées. */
  routes_month: number;
  completed_routes: number;
  incidents: number;
  completion_pct: number | null;
};

export type AbsenceRow = {
  id: string;
  type: string;
  start_date: string;
  end_date: string;
  status: string;
  employee_name: string;
  site_name: string;
};

export type PayrollVariableRow = {
  id: string;
  period: string;
  overtime_hours: number;
  bonus_amount: number;
  deductions: number;
  status: string;
  employee_name: string;
  site_name: string;
};

export type SelectOption = {
  id: string;
  label: string;
};

/* ── Périmètre pour les fonctions SQL ─────────────────────────────────────── */

/**
 * Les appels `rpc()` ne passent pas par le Proxy de `scopedSupa()` : le
 * périmètre (société / site) est donc passé explicitement aux fonctions
 * d'agrégation, avec la même règle que `applyScope` (lib/scope.ts).
 */
export async function scopeRpcParams(): Promise<{ p_company: string | null; p_site: string | null }> {
  const scope = await getScope();
  if (scope.role === "gerant_groupe" || (!scope.company_id && !scope.site_id)) {
    return { p_company: null, p_site: null };
  }
  if (scope.role === "chef_site" && scope.site_id) {
    return { p_company: scope.company_id, p_site: scope.site_id };
  }
  return { p_company: scope.company_id, p_site: null };
}

/* ── Agrégations SQL ──────────────────────────────────────────────────────── */

export type StatGroup = "site" | "client" | "driver" | "vehicle";

export type TourneeStatRow = {
  company_id: string;
  site_id: string | null;
  contractor_id: string | null;
  /** client_id / driver_id / vehicle_id selon le regroupement demandé, null en 'site'. */
  group_key: string | null;
  month: string;
  tournees: number;
  planned: number;
  running: number;
  done: number;
  cancelled: number;
  /** Tournées Terminees : km, heures, CA (formule tourneeRevenue) et coûts (computeProfitability). */
  km: number;
  hours: number;
  revenue: number;
  cost: number;
  driver_cost: number;
  vehicle_cost: number;
  toll_cost: number;
  subcontractor_cost: number;
  misc_cost: number;
  /** Terminees non facturées avec client (même lot que la préfacturation). */
  unbilled: number;
  unbilled_revenue: number;
  /** Terminees sans client ni sous-traitant : CA non facturable. */
  no_client: number;
  no_client_revenue: number;
  /** Missions de la fenêtre (regroupement 'site' seulement). */
  missions_total: number;
  missions_delivered: number;
  missions_failed: number;
  /** Missions Livrees hors tournée (prix). */
  standalone_revenue: number;
};

const STAT_NUMBERS: (keyof TourneeStatRow)[] = [
  "tournees", "planned", "running", "done", "cancelled", "km", "hours", "revenue", "cost",
  "driver_cost", "vehicle_cost", "toll_cost", "subcontractor_cost", "misc_cost",
  "unbilled", "unbilled_revenue", "no_client", "no_client_revenue",
  "missions_total", "missions_delivered", "missions_failed", "standalone_revenue",
];

export type ActivityStats = Pick<TourneeStatRow, (typeof STAT_NUMBERS)[number]> & {
  /** Livrées / non annulées, en % ; null sans mission (pas « 0 % »). */
  completion_pct: number | null;
};

/**
 * Activité tournées + missions agrégée en SQL (fonction `tournee_stats`,
 * vue `tournee_profit_v` — jumeau SQL des formules de lib/tournees.ts) sur
 * une fenêtre de dates incluses. Mise en cache pour la durée de la requête :
 * une page peut la demander depuis plusieurs loaders.
 */
export const getTourneeStats = cache(async (from: string, to: string, group: StatGroup = "site"): Promise<TourneeStatRow[]> => {
  const ws = await getWorkspace();
  const p = await scopeRpcParams();
  const rows = unwrap<any[]>(
    await supa().rpc("tournee_stats", { ws, p_from: from, p_to: to, p_group: group, ...p }),
    `tournee_stats ${group}`
  );
  return rows.map((r) => {
    const row: any = {
      company_id: r.company_id,
      site_id: r.site_id ?? null,
      contractor_id: r.contractor_id ?? null,
      group_key: r.group_key ?? null,
      month: r.month,
    };
    for (const k of STAT_NUMBERS) row[k] = Number(r[k] ?? 0);
    return row as TourneeStatRow;
  });
});

/** Statistiques du mois courant (heure de Paris). */
export async function getMonthStats(): Promise<TourneeStatRow[]> {
  const period = currentPeriod();
  const to = nextPeriodStart(period);
  // Borne haute exclusive → dernier jour inclus = veille du mois suivant.
  return getTourneeStats(`${period}-01`, new Date(Date.parse(`${to}T00:00:00Z`) - 86400000).toISOString().slice(0, 10));
}

/** Somme des lignes retenues par `keep` (toutes par défaut). */
export function sumStats(rows: TourneeStatRow[], keep: (r: TourneeStatRow) => boolean = () => true): ActivityStats {
  const s: any = {};
  for (const k of STAT_NUMBERS) s[k] = 0;
  for (const r of rows) {
    if (!keep(r)) continue;
    for (const k of STAT_NUMBERS) s[k] += r[k] as number;
  }
  s.completion_pct = s.missions_total > 0 ? (s.missions_delivered / s.missions_total) * 100 : null;
  return s as ActivityStats;
}

export type LedgerTotalRow = { company_id: string; type: string; status: string; total: number };

/** Totaux du grand livre par société / type / statut (fonction `ledger_totals`). */
export const getLedgerTotals = cache(async (period: string | null): Promise<LedgerTotalRow[]> => {
  const ws = await getWorkspace();
  const p = await scopeRpcParams();
  const rows = unwrap<any[]>(await supa().rpc("ledger_totals", { ws, p_period: period, ...p }), "ledger_totals");
  return rows.map((r) => ({ company_id: r.company_id, type: r.type, status: r.status, total: Number(r.total ?? 0) }));
});

function ledgerSum(rows: LedgerTotalRow[], type: string, companyId?: string): number {
  return rows
    .filter((r) => r.type === type && (!companyId || r.company_id === companyId))
    .reduce((sum, r) => sum + r.total, 0);
}

/* ── Helpers internes ─────────────────────────────────────────────────────── */

async function count(table: string, ws: string | null, filter?: (q: any) => any): Promise<number> {
  let q = (await scopedSupa()).from(table).select("id", { count: "exact", head: true });
  if (ws) q = q.eq("workspace", ws);
  if (filter) q = filter(q);
  const { count: n, error } = await q;
  if (error) throw new Error(`Supabase [count ${table}]: ${error.message}`);
  return n ?? 0;
}

/** Borne une taille de liste sous le plafond Supabase. */
function clampLimit(limit: number): number {
  return Math.max(1, Math.min(MAX_LIST, Math.floor(limit) || 1));
}

const DOC_STATUS_ORDER: Record<string, number> = {
  Manquant: 1,
  "Expire bientot": 2,
  "A revoir": 3,
  "A classer": 4,
};

const TASK_PRIORITY_ORDER: Record<string, number> = {
  Critique: 1,
  Haute: 2,
  Moyenne: 3,
};

function cmp(a: string | null | undefined, b: string | null | undefined) {
  return (a ?? "").localeCompare(b ?? "");
}

/* ── Vue consolidée ───────────────────────────────────────────────────────── */

export async function getTotals(): Promise<Totals> {
  const ws = await getWorkspace();
  const period = currentPeriod();
  const [companies, sites, employees, vehicles, contractors, openTasks, riskyDocs, stats, ledger] = await Promise.all([
    // Sociétés visibles (1 pour un gérant de société).
    getCompanyOptions().then((rows) => rows.length),
    count("sites", ws),
    count("employees", ws),
    count("vehicles", ws),
    count("contractors", ws),
    count("tasks", ws, (q) => q.neq("status", "Termine")),
    count("documents", ws, (q) => q.neq("status", "Valide")),
    getMonthStats(),
    getLedgerTotals(period),
  ]);

  return {
    companies,
    sites,
    employees,
    vehicles,
    contractors,
    open_tasks: openTasks,
    risky_documents: riskyDocs,
    monthly_routes: sumStats(stats).tournees,
    revenue: ledgerSum(ledger, "Recette"),
    expenses: ledgerSum(ledger, "Depense"),
    period,
  };
}

async function buildCompanySummaries(companyId?: string): Promise<CompanySummary[]> {
  const s = (await scopedSupa());
  const ws = await getWorkspace();
  const period = currentPeriod();
  let companiesQuery = s.from("companies").select("*").order("name");
  if (companyId) companiesQuery = companiesQuery.eq("id", companyId);

  // Les sociétés sont communes aux espaces et non filtrées par périmètre : un
  // gérant de société ne doit voir que la sienne.
  const scope = await getScope();
  if (scope.company_id && (scope.role === "gerant_societe" || scope.role === "chef_site")) {
    companiesQuery = companiesQuery.eq("id", scope.company_id);
  }

  // Effectifs et flotte : comptés en SQL par société (petites listes de
  // (company_id) seulement, pas de lignes complètes).
  const [companiesRes, sitesRes, employeesRes, vehiclesRes, stats, ledger] = await Promise.all([
    companiesQuery,
    s.from("sites").select("company_id").eq("workspace", ws).limit(MAX_LIST),
    s.from("employees").select("company_id").eq("workspace", ws).limit(MAX_LIST),
    s.from("vehicles").select("company_id").eq("workspace", ws).limit(MAX_LIST),
    getMonthStats(),
    getLedgerTotals(period),
  ]);

  const companies = unwrap<any[]>(companiesRes, "companies");
  const sites = unwrap<{ company_id: string }[]>(sitesRes, "sites");
  const employees = unwrap<{ company_id: string }[]>(employeesRes, "employees");
  const vehicles = unwrap<{ company_id: string }[]>(vehiclesRes, "vehicles");

  return companies.map((c) => {
    const act = sumStats(stats, (r) => r.company_id === c.id);
    return {
      id: c.id,
      name: c.name,
      legal_name: c.legal_name ?? null,
      color: c.color,
      notes: c.notes ?? null,
      site_count: sites.filter((x) => x.company_id === c.id).length,
      monthly_routes: act.tournees,
      completed_routes: act.done,
      incidents: act.missions_failed,
      completion_pct: act.completion_pct,
      employees: employees.filter((x) => x.company_id === c.id).length,
      vehicles: vehicles.filter((x) => x.company_id === c.id).length,
      revenue: ledgerSum(ledger, "Recette", c.id),
      expenses: ledgerSum(ledger, "Depense", c.id),
      period,
    };
  });
}

export async function getCompanies(): Promise<CompanySummary[]> {
  return buildCompanySummaries();
}

export async function getCompanyById(id: string): Promise<CompanySummary | undefined> {
  const rows = await buildCompanySummaries(id);
  return rows[0];
}

export type CompanyExtras = {
  open_tasks: number;
  risky_documents: number;
  contractors: number;
};

export async function getCompanyExtras(companyId: string): Promise<CompanyExtras> {
  const s = (await scopedSupa());
  const ws = await getWorkspace();
  const [openTasks, riskyDocs, contractorsRes] = await Promise.all([
    count("tasks", ws, (q) => q.eq("company_id", companyId).neq("status", "Termine")),
    count("documents", ws, (q) => q.eq("company_id", companyId).neq("status", "Valide")),
    // Les sous-traitants sont rattachés par site : jointure embarquée plutôt
    // qu'une liste d'ids de sites réinjectée en `.in()`.
    s
      .from("contractors")
      .select("id, sites!inner(company_id)", { count: "exact", head: true })
      .eq("workspace", ws)
      .eq("sites.company_id", companyId),
  ]);
  if (contractorsRes.error) throw new Error(`Supabase [count contractors]: ${contractorsRes.error.message}`);
  return { open_tasks: openTasks, risky_documents: riskyDocs, contractors: contractorsRes.count ?? 0 };
}

/* ── Sites ────────────────────────────────────────────────────────────────── */

async function buildSites(companyId?: string): Promise<SiteRow[]> {
  const s = (await scopedSupa());
  const ws = await getWorkspace();
  let sitesQuery = s.from("sites").select("*, companies(name, color)").eq("workspace", ws).limit(MAX_LIST);
  if (companyId) sitesQuery = sitesQuery.eq("company_id", companyId);

  const [sitesRes, employeesRes, vehiclesRes, contractorsRes, stats] = await Promise.all([
    sitesQuery,
    s.from("employees").select("site_id").eq("workspace", ws).limit(MAX_LIST),
    s.from("vehicles").select("site_id").eq("workspace", ws).limit(MAX_LIST),
    s.from("contractors").select("site_id").eq("workspace", ws).limit(MAX_LIST),
    getMonthStats(),
  ]);

  const sites = unwrap<any[]>(sitesRes, "sites");
  const employees = unwrap<{ site_id: string }[]>(employeesRes, "employees");
  const vehicles = unwrap<{ site_id: string }[]>(vehiclesRes, "vehicles");
  const contractors = unwrap<{ site_id: string }[]>(contractorsRes, "contractors");

  const rows = sites.map((site) => {
    const act = sumStats(stats, (r) => r.site_id === site.id);
    const { companies: rel, ...rest } = site;
    return {
      ...rest,
      company_name: rel?.name ?? "",
      company_color: rel?.color ?? "#2563eb",
      actual_employees: employees.filter((x) => x.site_id === site.id).length,
      actual_vehicles: vehicles.filter((x) => x.site_id === site.id).length,
      contractor_count: contractors.filter((x) => x.site_id === site.id).length,
      routes_month: act.tournees,
      completed_routes: act.done,
      incidents: act.missions_failed,
      completion_pct: act.completion_pct,
    } as SiteRow;
  });

  return rows.sort((a, b) => cmp(a.company_name, b.company_name) || cmp(a.name, b.name));
}

export async function getSites(): Promise<SiteRow[]> {
  return buildSites();
}

export async function getSitesByCompany(companyId: string): Promise<SiteRow[]> {
  const rows = await buildSites(companyId);
  return rows.sort((a, b) => cmp(a.name, b.name));
}

/* ── Salariés ─────────────────────────────────────────────────────────────── */

async function buildEmployees(companyId: string | undefined, limit: number): Promise<EmployeeRow[]> {
  const ws = await getWorkspace();
  let q = (await scopedSupa())
    .from("employees")
    .select("*, companies(name), sites(name)")
    .eq("workspace", ws)
    .order("last_name")
    .order("first_name")
    .limit(clampLimit(limit));
  if (companyId) q = q.eq("company_id", companyId);
  const rows = unwrap<any[]>(await q, "employees");

  return rows
    .map(({ companies: c, sites: s, ...rest }) => ({
      ...rest,
      company_name: c?.name ?? "",
      site_name: s?.name ?? "",
    }))
    .sort(
      (a, b) => cmp(a.site_name, b.site_name) || cmp(a.last_name, b.last_name) || cmp(a.first_name, b.first_name)
    ) as EmployeeRow[];
}

export async function getEmployees(limit = 80): Promise<EmployeeRow[]> {
  return buildEmployees(undefined, limit);
}

export async function getEmployeesByCompany(companyId: string, limit = 200): Promise<EmployeeRow[]> {
  return buildEmployees(companyId, limit);
}

/* ── Véhicules ────────────────────────────────────────────────────────────── */

async function buildVehicles(companyId: string | undefined, limit: number): Promise<VehicleRow[]> {
  const ws = await getWorkspace();
  let q = (await scopedSupa())
    .from("vehicles")
    .select("*, companies(name), sites(name)")
    .eq("workspace", ws)
    .order("plate")
    .limit(clampLimit(limit));
  if (companyId) q = q.eq("company_id", companyId);
  const rows = unwrap<any[]>(await q, "vehicles");

  return rows
    .map(({ companies: c, sites: s, ...rest }) => ({
      ...rest,
      company_name: c?.name ?? "",
      site_name: s?.name ?? "",
    }))
    .sort((a, b) => cmp(a.site_name, b.site_name) || cmp(a.plate, b.plate)) as VehicleRow[];
}

export async function getVehicles(limit = 120): Promise<VehicleRow[]> {
  return buildVehicles(undefined, limit);
}

export async function getVehiclesByCompany(companyId: string, limit = 200): Promise<VehicleRow[]> {
  return buildVehicles(companyId, limit);
}

/* ── Documents ────────────────────────────────────────────────────────────── */

async function buildDocuments(companyId: string | undefined, limit: number): Promise<DocumentRow[]> {
  const ws = await getWorkspace();
  let q = (await scopedSupa())
    .from("documents")
    .select("*, companies(name), sites(name)")
    .eq("workspace", ws)
    .order("due_date", { ascending: true, nullsFirst: false })
    .limit(clampLimit(limit));
  if (companyId) q = q.eq("company_id", companyId);
  const rows = unwrap<any[]>(await q, "documents");

  return rows
    .map(({ companies: c, sites: s, ...rest }) => ({
      ...rest,
      company_name: c?.name ?? null,
      site_name: s?.name ?? null,
    }))
    .sort(
      (a, b) =>
        (DOC_STATUS_ORDER[a.status] ?? 5) - (DOC_STATUS_ORDER[b.status] ?? 5) || cmp(a.due_date, b.due_date)
    ) as DocumentRow[];
}

export async function getDocuments(limit = 100): Promise<DocumentRow[]> {
  return buildDocuments(undefined, limit);
}

export async function getDocumentsByCompany(companyId: string, limit = 10): Promise<DocumentRow[]> {
  return buildDocuments(companyId, limit);
}

export async function getDocumentsByCompanyFull(companyId: string): Promise<DocumentRow[]> {
  return buildDocuments(companyId, MAX_LIST);
}

/* ── Comptabilité ─────────────────────────────────────────────────────────── */

/**
 * Pièces des 12 derniers mois (période yyyy-mm ≥ mois courant − 12), les plus
 * récentes d'abord. L'historique plus ancien reste accessible par l'export.
 */
async function buildLedger(companyId: string | undefined, limit: number): Promise<LedgerRow[]> {
  const ws = await getWorkspace();
  const since = monthsBefore(todayParis(), 12).slice(0, 7);
  let q = (await scopedSupa())
    .from("ledger_entries")
    .select("*, companies(name), sites(name)")
    .eq("workspace", ws)
    .gte("period", since)
    .order("period", { ascending: false })
    .order("due_date", { ascending: true, nullsFirst: false })
    .limit(clampLimit(limit));
  if (companyId) q = q.eq("company_id", companyId);
  const rows = unwrap<any[]>(await q, "ledger_entries");

  return rows
    .map(({ companies: c, sites: s, ...rest }) => ({
      ...rest,
      company_name: c?.name ?? "",
      site_name: s?.name ?? null,
    }))
    .sort((a, b) => cmp(b.period, a.period) || cmp(a.due_date, b.due_date) || cmp(a.label, b.label)) as LedgerRow[];
}

export async function getLedgerEntries(limit = 100): Promise<LedgerRow[]> {
  return buildLedger(undefined, limit);
}

export async function getLedgerByCompany(companyId: string, limit = 8): Promise<LedgerRow[]> {
  return buildLedger(companyId, limit);
}

export async function getLedgerByCompanyFull(companyId: string): Promise<LedgerRow[]> {
  return buildLedger(companyId, MAX_LIST);
}

/* ── Pilotage / tâches ────────────────────────────────────────────────────── */

async function buildTasks(companyId: string | undefined, limit: number): Promise<TaskRow[]> {
  const ws = await getWorkspace();
  let q = (await scopedSupa())
    .from("tasks")
    .select("*, companies(name), sites(name)")
    .eq("workspace", ws)
    .order("due_date", { ascending: true, nullsFirst: false })
    .limit(clampLimit(limit));
  if (companyId) q = q.eq("company_id", companyId);
  const rows = unwrap<any[]>(await q, "tasks");

  return rows
    .map(({ companies: c, sites: s, ...rest }) => ({
      ...rest,
      company_name: c?.name ?? null,
      site_name: s?.name ?? null,
    }))
    .sort(
      (a, b) =>
        (TASK_PRIORITY_ORDER[a.priority] ?? 4) - (TASK_PRIORITY_ORDER[b.priority] ?? 4) ||
        cmp(a.due_date, b.due_date)
    ) as TaskRow[];
}

export async function getTasks(limit = 100): Promise<TaskRow[]> {
  return buildTasks(undefined, limit);
}

export async function getTasksByCompany(companyId: string, limit = 200): Promise<TaskRow[]> {
  return buildTasks(companyId, limit);
}

/* ── Sous-traitance ───────────────────────────────────────────────────────── */

async function buildContractors(companyId?: string): Promise<ContractorRow[]> {
  const s = (await scopedSupa());
  const ws = await getWorkspace();
  // `contractors` n'a qu'un site : le périmètre SOCIÉTÉ (gérant de société)
  // passe par la jointure `sites!inner` — TABLE_SCOPE ne connaît que le site.
  const scope = await getScope();
  let q = s.from("contractors").select("*, sites!inner(name, company_id, companies(name))").eq("workspace", ws).limit(MAX_LIST);
  if (scope.role === "gerant_societe" && scope.company_id) q = q.eq("sites.company_id", scope.company_id);
  if (companyId) q = q.eq("sites.company_id", companyId);
  const [contractorsRes, stats] = await Promise.all([q, getMonthStats()]);
  const contractors = unwrap<any[]>(contractorsRes, "contractors");

  return contractors
    .map(({ sites: siteRel, ...rest }) => {
      const act = sumStats(stats, (r) => r.contractor_id === rest.id);
      return {
        ...rest,
        site_name: siteRel?.name ?? "",
        company_name: siteRel?.companies?.name ?? "",
        routes_month: act.tournees,
        completed_routes: act.done,
        incidents: act.missions_failed,
        completion_pct: act.completion_pct,
      } as ContractorRow;
    })
    .sort((a, b) => cmp(a.name, b.name));
}

export async function getContractors(): Promise<ContractorRow[]> {
  return buildContractors();
}

export async function getContractorsByCompany(companyId: string): Promise<ContractorRow[]> {
  return buildContractors(companyId);
}

/* ── Social ───────────────────────────────────────────────────────────────── */

/**
 * `absences` et `payroll_variables` ne portent ni société ni site : le
 * périmètre passe par le salarié, en jointure embarquée (`employees!inner`)
 * filtrée sur ses colonnes — plus de liste d'ids réinjectée en `.in()`.
 */
export function employeeScopeFilter<Q extends { eq: (c: string, v: string) => Q }>(q: Q, scope: Scope, companyId?: string): Q {
  // Fonction SYNCHRONE volontairement : un builder Supabase est « thenable »,
  // le retourner depuis une fonction async exécuterait la requête.
  if (scope.role === "chef_site" && scope.site_id) q = q.eq("employees.site_id", scope.site_id);
  else if ((scope.role === "chef_site" || scope.role === "gerant_societe") && scope.company_id) {
    q = q.eq("employees.company_id", scope.company_id);
  }
  if (companyId) q = q.eq("employees.company_id", companyId);
  return q;
}

async function buildAbsences(companyId?: string): Promise<AbsenceRow[]> {
  const ws = await getWorkspace();
  // Fenêtre : absences terminées depuis moins de 12 mois ou à venir.
  const since = monthsBefore(todayParis(), 12);
  const query = employeeScopeFilter(
    (await scopedSupa())
      .from("absences")
      .select("*, employees!inner(first_name, last_name, company_id, site_id, sites(name))")
      .eq("workspace", ws)
      .gte("end_date", since),
    await getScope(),
    companyId
  )
    .order("start_date", { ascending: false })
    .limit(MAX_LIST);
  const rows = unwrap<any[]>(await query, "absences");

  return rows
    .map(({ employees: emp, ...rest }) => ({
      ...rest,
      employee_name: emp ? `${emp.first_name} ${emp.last_name}` : "",
      site_name: emp?.sites?.name ?? "",
    }))
    .sort((a, b) => cmp(a.start_date, b.start_date)) as AbsenceRow[];
}

export async function getAbsences(): Promise<AbsenceRow[]> {
  return buildAbsences();
}

export async function getAbsencesByCompany(companyId: string): Promise<AbsenceRow[]> {
  return buildAbsences(companyId);
}

async function buildPayrollVariables(companyId?: string): Promise<PayrollVariableRow[]> {
  const ws = await getWorkspace();
  const since = monthsBefore(todayParis(), 12).slice(0, 7);
  const query = employeeScopeFilter(
    (await scopedSupa())
      .from("payroll_variables")
      .select("*, employees!inner(first_name, last_name, company_id, site_id, sites(name))")
      .eq("workspace", ws)
      .gte("period", since),
    await getScope(),
    companyId
  )
    .order("period", { ascending: false })
    .limit(MAX_LIST);
  const rows = unwrap<any[]>(await query, "payroll_variables");

  return rows
    .map(({ employees: emp, ...rest }) => ({
      ...rest,
      employee_name: emp ? `${emp.first_name} ${emp.last_name}` : "",
      site_name: emp?.sites?.name ?? "",
    }))
    .sort((a, b) => cmp(b.period, a.period) || cmp(a.site_name, b.site_name)) as PayrollVariableRow[];
}

export async function getPayrollVariables(): Promise<PayrollVariableRow[]> {
  return buildPayrollVariables();
}

export async function getPayrollVariablesByCompany(companyId: string): Promise<PayrollVariableRow[]> {
  return buildPayrollVariables(companyId);
}

/* ── Options de sélection ─────────────────────────────────────────────────── */

export async function getSiteOptions(): Promise<SelectOption[]> {
  const ws = await getWorkspace();
  const rows = unwrap<any[]>(
    await (await scopedSupa()).from("sites").select("id, name, companies(name)").eq("workspace", ws).limit(MAX_LIST),
    "site options"
  );
  return rows
    .map((s) => ({ id: s.id, label: `${s.companies?.name ?? ""} - ${s.name}` }))
    .sort((a, b) => cmp(a.label, b.label));
}

export async function getSiteOptionsByCompany(companyId: string): Promise<SelectOption[]> {
  const ws = await getWorkspace();
  const rows = unwrap<any[]>(
    await (await scopedSupa())
      .from("sites")
      .select("id, name")
      .eq("company_id", companyId)
      .eq("workspace", ws)
      .order("name")
      .limit(MAX_LIST),
    "site options company"
  );
  return rows.map((s) => ({ id: s.id, label: s.name }));
}

/**
 * Sociétés sélectionnables : toutes pour le gérant du groupe, la sienne
 * seulement pour un gérant de société ou un chef de site (la table `companies`
 * est commune et n'est pas filtrée par `scopedSupa`).
 */
export async function getCompanyOptions(): Promise<SelectOption[]> {
  const scope = await getScope();
  let q = (await scopedSupa()).from("companies").select("id, name").order("name").limit(MAX_LIST);
  if (scope.company_id && (scope.role === "gerant_societe" || scope.role === "chef_site")) q = q.eq("id", scope.company_id);
  const rows = unwrap<any[]>(await q, "company options");
  return rows.map((c) => ({ id: c.id, label: c.name }));
}
