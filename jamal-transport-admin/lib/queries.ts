/**
 * lib/queries.ts — lectures métier sur Supabase (Postgres).
 * Toutes les données d'activité sont filtrées par espace (demo/reel) via
 * getWorkspace() — seuls les sociétés et les sites sont communs.
 */

import { supa, unwrap } from "@/lib/db";
import { getWorkspace } from "@/lib/workspace";
import { currentPeriod } from "@/lib/format";

export type Totals = {
  companies: number;
  sites: number;
  monthly_routes: number;
  employees: number;
  vehicles: number;
  contractors: number;
  open_tasks: number;
  risky_documents: number;
  revenue: number;
  expenses: number;
};

export type CompanySummary = {
  id: string;
  name: string;
  legal_name: string | null;
  color: string;
  notes: string | null;
  site_count: number;
  monthly_routes: number;
  employees: number;
  vehicles: number;
  revenue: number;
  expenses: number;
};

export type SiteRow = {
  id: string;
  company_id: string;
  company_name: string;
  company_color: string;
  name: string;
  region: string;
  mode: string;
  monthly_routes: number;
  vehicles_target: number;
  employees_target: number;
  observations: string | null;
  actual_employees: number;
  actual_vehicles: number;
  contractor_count: number;
  completed_routes: number | null;
  incidents: number | null;
  on_time_rate: number | null;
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
  monthly_routes: number;
  vehicles: number;
  employees: number;
  status: string;
  contact_name: string | null;
  notes: string | null;
  site_name: string;
  company_name: string;
  completed_routes: number | null;
  incidents: number | null;
  on_time_rate: number | null;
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

/** Période de référence des métriques : mois courant (heure de Paris). */
function metricsPeriod() {
  return currentPeriod();
}

/* ── Helpers internes ─────────────────────────────────────────────────────── */

async function count(table: string, ws: string | null, filter?: (q: any) => any): Promise<number> {
  let q = supa().from(table).select("id", { count: "exact", head: true });
  if (ws) q = q.eq("workspace", ws);
  if (filter) q = filter(q);
  const { count: n, error } = await q;
  if (error) throw new Error(`Supabase [count ${table}]: ${error.message}`);
  return n ?? 0;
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
  const s = supa();
  const ws = await getWorkspace();
  const [companies, sites, employees, vehicles, contractors, openTasks, riskyDocs, sitesRoutes, ledger] =
    await Promise.all([
      count("companies", null),
      count("sites", ws),
      count("employees", ws),
      count("vehicles", ws),
      count("contractors", ws),
      count("tasks", ws, (q) => q.neq("status", "Termine")),
      count("documents", ws, (q) => q.neq("status", "Valide")),
      s.from("sites").select("monthly_routes").eq("workspace", ws),
      s.from("ledger_entries").select("type, amount").eq("workspace", ws),
    ]);

  const routes = unwrap<{ monthly_routes: number }[]>(sitesRoutes, "sites routes");
  const entries = unwrap<{ type: string; amount: number }[]>(ledger, "ledger totals");

  return {
    companies,
    sites,
    employees,
    vehicles,
    contractors,
    open_tasks: openTasks,
    risky_documents: riskyDocs,
    monthly_routes: routes.reduce((sum, r) => sum + (r.monthly_routes ?? 0), 0),
    revenue: entries.filter((e) => e.type === "Recette").reduce((sum, e) => sum + e.amount, 0),
    expenses: entries.filter((e) => e.type === "Depense").reduce((sum, e) => sum + e.amount, 0),
  };
}

async function buildCompanySummaries(companyId?: string): Promise<CompanySummary[]> {
  const s = supa();
  const ws = await getWorkspace();
  let companiesQuery = s.from("companies").select("*").order("name");
  if (companyId) companiesQuery = companiesQuery.eq("id", companyId);

  const [companiesRes, sitesRes, employeesRes, vehiclesRes, ledgerRes] = await Promise.all([
    companiesQuery,
    s.from("sites").select("company_id, monthly_routes").eq("workspace", ws),
    s.from("employees").select("company_id").eq("workspace", ws),
    s.from("vehicles").select("company_id").eq("workspace", ws),
    s.from("ledger_entries").select("company_id, type, amount").eq("workspace", ws),
  ]);

  const companies = unwrap<any[]>(companiesRes, "companies");
  const sites = unwrap<{ company_id: string; monthly_routes: number }[]>(sitesRes, "sites");
  const employees = unwrap<{ company_id: string }[]>(employeesRes, "employees");
  const vehicles = unwrap<{ company_id: string }[]>(vehiclesRes, "vehicles");
  const ledger = unwrap<{ company_id: string; type: string; amount: number }[]>(ledgerRes, "ledger");

  return companies.map((c) => {
    const compSites = sites.filter((x) => x.company_id === c.id);
    const compLedger = ledger.filter((x) => x.company_id === c.id);
    return {
      ...c,
      site_count: compSites.length,
      monthly_routes: compSites.reduce((sum, x) => sum + (x.monthly_routes ?? 0), 0),
      employees: employees.filter((x) => x.company_id === c.id).length,
      vehicles: vehicles.filter((x) => x.company_id === c.id).length,
      revenue: compLedger.filter((x) => x.type === "Recette").reduce((sum, x) => sum + x.amount, 0),
      expenses: compLedger.filter((x) => x.type === "Depense").reduce((sum, x) => sum + x.amount, 0),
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
  const s = supa();
  const ws = await getWorkspace();
  const [openTasks, riskyDocs, sitesRes] = await Promise.all([
    count("tasks", ws, (q) => q.eq("company_id", companyId).neq("status", "Termine")),
    count("documents", ws, (q) => q.eq("company_id", companyId).neq("status", "Valide")),
    s.from("sites").select("id").eq("company_id", companyId).eq("workspace", ws),
  ]);
  const siteIds = unwrap<{ id: string }[]>(sitesRes, "company sites").map((x) => x.id);
  const contractors = siteIds.length
    ? await count("contractors", ws, (q) => q.in("site_id", siteIds))
    : 0;
  return { open_tasks: openTasks, risky_documents: riskyDocs, contractors };
}

/* ── Sites ────────────────────────────────────────────────────────────────── */

async function buildSites(companyId?: string): Promise<SiteRow[]> {
  const s = supa();
  const ws = await getWorkspace();
  let sitesQuery = s.from("sites").select("*, companies(name, color)").eq("workspace", ws);
  if (companyId) sitesQuery = sitesQuery.eq("company_id", companyId);

  const [sitesRes, employeesRes, vehiclesRes, contractorsRes, metricsRes] = await Promise.all([
    sitesQuery,
    s.from("employees").select("site_id").eq("workspace", ws),
    s.from("vehicles").select("site_id").eq("workspace", ws),
    s.from("contractors").select("site_id").eq("workspace", ws),
    s.from("route_metrics").select("*").eq("workspace", ws).eq("period", metricsPeriod()).is("contractor_id", null),
  ]);

  const sites = unwrap<any[]>(sitesRes, "sites");
  const employees = unwrap<{ site_id: string }[]>(employeesRes, "employees");
  const vehicles = unwrap<{ site_id: string }[]>(vehiclesRes, "vehicles");
  const contractors = unwrap<{ site_id: string }[]>(contractorsRes, "contractors");
  const metrics = unwrap<any[]>(metricsRes, "route_metrics");

  const rows = sites.map((site) => {
    const metric = metrics.find((m) => m.site_id === site.id);
    const { companies: rel, ...rest } = site;
    return {
      ...rest,
      company_name: rel?.name ?? "",
      company_color: rel?.color ?? "#2563eb",
      actual_employees: employees.filter((x) => x.site_id === site.id).length,
      actual_vehicles: vehicles.filter((x) => x.site_id === site.id).length,
      contractor_count: contractors.filter((x) => x.site_id === site.id).length,
      completed_routes: metric?.completed_routes ?? null,
      incidents: metric?.incidents ?? null,
      on_time_rate: metric?.on_time_rate ?? null,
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
  let q = supa().from("employees").select("*, companies(name), sites(name)").eq("workspace", ws);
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
    )
    .slice(0, limit) as EmployeeRow[];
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
  let q = supa().from("vehicles").select("*, companies(name), sites(name)").eq("workspace", ws);
  if (companyId) q = q.eq("company_id", companyId);
  const rows = unwrap<any[]>(await q, "vehicles");

  return rows
    .map(({ companies: c, sites: s, ...rest }) => ({
      ...rest,
      company_name: c?.name ?? "",
      site_name: s?.name ?? "",
    }))
    .sort((a, b) => cmp(a.site_name, b.site_name) || cmp(a.plate, b.plate))
    .slice(0, limit) as VehicleRow[];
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
  let q = supa().from("documents").select("*, companies(name), sites(name)").eq("workspace", ws);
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
    )
    .slice(0, limit) as DocumentRow[];
}

export async function getDocuments(limit = 100): Promise<DocumentRow[]> {
  return buildDocuments(undefined, limit);
}

export async function getDocumentsByCompany(companyId: string, limit = 10): Promise<DocumentRow[]> {
  return buildDocuments(companyId, limit);
}

export async function getDocumentsByCompanyFull(companyId: string): Promise<DocumentRow[]> {
  return buildDocuments(companyId, Number.MAX_SAFE_INTEGER);
}

/* ── Comptabilité ─────────────────────────────────────────────────────────── */

async function buildLedger(companyId: string | undefined, limit: number): Promise<LedgerRow[]> {
  const ws = await getWorkspace();
  let q = supa().from("ledger_entries").select("*, companies(name), sites(name)").eq("workspace", ws);
  if (companyId) q = q.eq("company_id", companyId);
  const rows = unwrap<any[]>(await q, "ledger_entries");

  return rows
    .map(({ companies: c, sites: s, ...rest }) => ({
      ...rest,
      company_name: c?.name ?? "",
      site_name: s?.name ?? null,
    }))
    .sort((a, b) => cmp(b.period, a.period) || cmp(a.due_date, b.due_date) || cmp(a.label, b.label))
    .slice(0, limit) as LedgerRow[];
}

export async function getLedgerEntries(limit = 100): Promise<LedgerRow[]> {
  return buildLedger(undefined, limit);
}

export async function getLedgerByCompany(companyId: string, limit = 8): Promise<LedgerRow[]> {
  return buildLedger(companyId, limit);
}

export async function getLedgerByCompanyFull(companyId: string): Promise<LedgerRow[]> {
  return buildLedger(companyId, Number.MAX_SAFE_INTEGER);
}

/* ── Pilotage / tâches ────────────────────────────────────────────────────── */

async function buildTasks(companyId: string | undefined, limit: number): Promise<TaskRow[]> {
  const ws = await getWorkspace();
  let q = supa().from("tasks").select("*, companies(name), sites(name)").eq("workspace", ws);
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
    )
    .slice(0, limit) as TaskRow[];
}

export async function getTasks(limit = 100): Promise<TaskRow[]> {
  return buildTasks(undefined, limit);
}

export async function getTasksByCompany(companyId: string, limit = 200): Promise<TaskRow[]> {
  return buildTasks(companyId, limit);
}

/* ── Sous-traitance ───────────────────────────────────────────────────────── */

async function buildContractors(companyId?: string): Promise<ContractorRow[]> {
  const s = supa();
  const ws = await getWorkspace();
  const [contractorsRes, metricsRes] = await Promise.all([
    s.from("contractors").select("*, sites(name, company_id, companies(name))").eq("workspace", ws),
    s.from("route_metrics").select("*").eq("workspace", ws).eq("period", metricsPeriod()).not("contractor_id", "is", null),
  ]);

  const contractors = unwrap<any[]>(contractorsRes, "contractors");
  const metrics = unwrap<any[]>(metricsRes, "route_metrics");

  return contractors
    .filter((ct) => !companyId || ct.sites?.company_id === companyId)
    .map(({ sites: siteRel, ...rest }) => {
      const metric = metrics.find((m) => m.contractor_id === rest.id);
      return {
        ...rest,
        site_name: siteRel?.name ?? "",
        company_name: siteRel?.companies?.name ?? "",
        completed_routes: metric?.completed_routes ?? null,
        incidents: metric?.incidents ?? null,
        on_time_rate: metric?.on_time_rate ?? null,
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

async function buildAbsences(companyId?: string): Promise<AbsenceRow[]> {
  const ws = await getWorkspace();
  const rows = unwrap<any[]>(
    await supa()
      .from("absences")
      .select("*, employees(first_name, last_name, company_id, sites(name))")
      .eq("workspace", ws),
    "absences"
  );

  return rows
    .filter((a) => !companyId || a.employees?.company_id === companyId)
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
  const rows = unwrap<any[]>(
    await supa()
      .from("payroll_variables")
      .select("*, employees(first_name, last_name, company_id, sites(name))")
      .eq("workspace", ws),
    "payroll_variables"
  );

  return rows
    .filter((p) => !companyId || p.employees?.company_id === companyId)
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
    await supa().from("sites").select("id, name, companies(name)").eq("workspace", ws),
    "site options"
  );
  return rows
    .map((s) => ({ id: s.id, label: `${s.companies?.name ?? ""} - ${s.name}` }))
    .sort((a, b) => cmp(a.label, b.label));
}

export async function getSiteOptionsByCompany(companyId: string): Promise<SelectOption[]> {
  const ws = await getWorkspace();
  const rows = unwrap<any[]>(
    await supa().from("sites").select("id, name").eq("company_id", companyId).eq("workspace", ws).order("name"),
    "site options company"
  );
  return rows.map((s) => ({ id: s.id, label: s.name }));
}

export async function getCompanyOptions(): Promise<SelectOption[]> {
  const rows = unwrap<any[]>(await supa().from("companies").select("id, name").order("name"), "company options");
  return rows.map((c) => ({ id: c.id, label: c.name }));
}
