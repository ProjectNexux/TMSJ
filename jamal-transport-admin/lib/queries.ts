import { all, one } from "@/lib/db";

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

export function getTotals() {
  return one<Totals>(`
    SELECT
      (SELECT COUNT(*) FROM companies) AS companies,
      (SELECT COUNT(*) FROM sites) AS sites,
      (SELECT COALESCE(SUM(monthly_routes), 0) FROM sites) AS monthly_routes,
      (SELECT COUNT(*) FROM employees) AS employees,
      (SELECT COUNT(*) FROM vehicles) AS vehicles,
      (SELECT COUNT(*) FROM contractors) AS contractors,
      (SELECT COUNT(*) FROM tasks WHERE status != 'Termine') AS open_tasks,
      (SELECT COUNT(*) FROM documents WHERE status != 'Valide') AS risky_documents,
      (SELECT COALESCE(SUM(amount), 0) FROM ledger_entries WHERE type = 'Recette') AS revenue,
      (SELECT COALESCE(SUM(amount), 0) FROM ledger_entries WHERE type = 'Depense') AS expenses
  `)!;
}

export function getCompanies() {
  return all<CompanySummary>(`
    SELECT
      c.*,
      (SELECT COUNT(*) FROM sites s WHERE s.company_id = c.id) AS site_count,
      (SELECT COALESCE(SUM(monthly_routes), 0) FROM sites s WHERE s.company_id = c.id) AS monthly_routes,
      (SELECT COUNT(*) FROM employees e WHERE e.company_id = c.id) AS employees,
      (SELECT COUNT(*) FROM vehicles v WHERE v.company_id = c.id) AS vehicles,
      (SELECT COALESCE(SUM(amount), 0) FROM ledger_entries l WHERE l.company_id = c.id AND l.type = 'Recette') AS revenue,
      (SELECT COALESCE(SUM(amount), 0) FROM ledger_entries l WHERE l.company_id = c.id AND l.type = 'Depense') AS expenses
    FROM companies c
    ORDER BY c.name
  `);
}

export function getSites() {
  return all<SiteRow>(`
    SELECT
      s.*,
      c.name AS company_name,
      c.color AS company_color,
      (SELECT COUNT(*) FROM employees e WHERE e.site_id = s.id) AS actual_employees,
      (SELECT COUNT(*) FROM vehicles v WHERE v.site_id = s.id) AS actual_vehicles,
      (SELECT COUNT(*) FROM contractors ct WHERE ct.site_id = s.id) AS contractor_count,
      rm.completed_routes,
      rm.incidents,
      rm.on_time_rate
    FROM sites s
    JOIN companies c ON c.id = s.company_id
    LEFT JOIN route_metrics rm ON rm.site_id = s.id AND rm.contractor_id IS NULL AND rm.period = '2026-06'
    ORDER BY c.name, s.name
  `);
}

export function getEmployees(limit = 80) {
  return all<EmployeeRow>(`
    SELECT
      e.*,
      c.name AS company_name,
      s.name AS site_name
    FROM employees e
    JOIN companies c ON c.id = e.company_id
    JOIN sites s ON s.id = e.site_id
    ORDER BY s.name, e.last_name, e.first_name
    LIMIT ?
  `, [limit]);
}

export function getVehicles(limit = 120) {
  return all<VehicleRow>(`
    SELECT
      v.*,
      c.name AS company_name,
      s.name AS site_name
    FROM vehicles v
    JOIN companies c ON c.id = v.company_id
    JOIN sites s ON s.id = v.site_id
    ORDER BY s.name, v.plate
    LIMIT ?
  `, [limit]);
}

export function getDocuments(limit = 100) {
  return all<DocumentRow>(`
    SELECT
      d.*,
      c.name AS company_name,
      s.name AS site_name
    FROM documents d
    LEFT JOIN companies c ON c.id = d.company_id
    LEFT JOIN sites s ON s.id = d.site_id
    ORDER BY
      CASE d.status
        WHEN 'Manquant' THEN 1
        WHEN 'Expire bientot' THEN 2
        WHEN 'A revoir' THEN 3
        WHEN 'A classer' THEN 4
        ELSE 5
      END,
      d.due_date
    LIMIT ?
  `, [limit]);
}

export function getLedgerEntries(limit = 100) {
  return all<LedgerRow>(`
    SELECT
      l.*,
      c.name AS company_name,
      s.name AS site_name
    FROM ledger_entries l
    JOIN companies c ON c.id = l.company_id
    LEFT JOIN sites s ON s.id = l.site_id
    ORDER BY l.period DESC, l.due_date, l.label
    LIMIT ?
  `, [limit]);
}

export function getTasks(limit = 100) {
  return all<TaskRow>(`
    SELECT
      t.*,
      c.name AS company_name,
      s.name AS site_name
    FROM tasks t
    LEFT JOIN companies c ON c.id = t.company_id
    LEFT JOIN sites s ON s.id = t.site_id
    ORDER BY
      CASE t.priority
        WHEN 'Critique' THEN 1
        WHEN 'Haute' THEN 2
        WHEN 'Moyenne' THEN 3
        ELSE 4
      END,
      t.due_date
    LIMIT ?
  `, [limit]);
}

export function getContractors() {
  return all<ContractorRow>(`
    SELECT
      ct.*,
      s.name AS site_name,
      c.name AS company_name,
      rm.completed_routes,
      rm.incidents,
      rm.on_time_rate
    FROM contractors ct
    JOIN sites s ON s.id = ct.site_id
    JOIN companies c ON c.id = s.company_id
    LEFT JOIN route_metrics rm ON rm.contractor_id = ct.id AND rm.period = '2026-06'
    ORDER BY ct.name
  `);
}

export function getAbsences() {
  return all<AbsenceRow>(`
    SELECT
      a.*,
      e.first_name || ' ' || e.last_name AS employee_name,
      s.name AS site_name
    FROM absences a
    JOIN employees e ON e.id = a.employee_id
    JOIN sites s ON s.id = e.site_id
    ORDER BY a.start_date
  `);
}

export function getPayrollVariables() {
  return all<PayrollVariableRow>(`
    SELECT
      p.*,
      e.first_name || ' ' || e.last_name AS employee_name,
      s.name AS site_name
    FROM payroll_variables p
    JOIN employees e ON e.id = p.employee_id
    JOIN sites s ON s.id = e.site_id
    ORDER BY p.period DESC, s.name
  `);
}

export function getSiteOptions() {
  return all<SelectOption>(`
    SELECT s.id, c.name || ' - ' || s.name AS label
    FROM sites s
    JOIN companies c ON c.id = s.company_id
    ORDER BY c.name, s.name
  `);
}

export function getCompanyOptions() {
  return all<SelectOption>("SELECT id, name AS label FROM companies ORDER BY name");
}

export type CompanyExtras = {
  open_tasks: number;
  risky_documents: number;
  contractors: number;
};

export function getCompanyById(id: string) {
  return one<CompanySummary>(`
    SELECT
      c.*,
      (SELECT COUNT(*) FROM sites s WHERE s.company_id = c.id) AS site_count,
      (SELECT COALESCE(SUM(monthly_routes), 0) FROM sites s WHERE s.company_id = c.id) AS monthly_routes,
      (SELECT COUNT(*) FROM employees e WHERE e.company_id = c.id) AS employees,
      (SELECT COUNT(*) FROM vehicles v WHERE v.company_id = c.id) AS vehicles,
      (SELECT COALESCE(SUM(amount), 0) FROM ledger_entries l WHERE l.company_id = c.id AND l.type = 'Recette') AS revenue,
      (SELECT COALESCE(SUM(amount), 0) FROM ledger_entries l WHERE l.company_id = c.id AND l.type = 'Depense') AS expenses
    FROM companies c
    WHERE c.id = ?
  `, [id]);
}

export function getCompanyExtras(companyId: string) {
  return one<CompanyExtras>(`
    SELECT
      (SELECT COUNT(*) FROM tasks t WHERE t.company_id = ? AND t.status != 'Termine') AS open_tasks,
      (SELECT COUNT(*) FROM documents d WHERE d.company_id = ? AND d.status != 'Valide') AS risky_documents,
      (SELECT COUNT(*) FROM contractors ct JOIN sites s ON s.id = ct.site_id WHERE s.company_id = ?) AS contractors
  `, [companyId, companyId, companyId])!;
}

export function getSitesByCompany(companyId: string) {
  return all<SiteRow>(`
    SELECT
      s.*,
      c.name AS company_name,
      c.color AS company_color,
      (SELECT COUNT(*) FROM employees e WHERE e.site_id = s.id) AS actual_employees,
      (SELECT COUNT(*) FROM vehicles v WHERE v.site_id = s.id) AS actual_vehicles,
      (SELECT COUNT(*) FROM contractors ct WHERE ct.site_id = s.id) AS contractor_count,
      rm.completed_routes,
      rm.incidents,
      rm.on_time_rate
    FROM sites s
    JOIN companies c ON c.id = s.company_id
    LEFT JOIN route_metrics rm ON rm.site_id = s.id AND rm.contractor_id IS NULL AND rm.period = '2026-06'
    WHERE s.company_id = ?
    ORDER BY s.name
  `, [companyId]);
}

export function getDocumentsByCompany(companyId: string, limit = 10) {
  return all<DocumentRow>(`
    SELECT
      d.*,
      c.name AS company_name,
      s.name AS site_name
    FROM documents d
    LEFT JOIN companies c ON c.id = d.company_id
    LEFT JOIN sites s ON s.id = d.site_id
    WHERE d.company_id = ?
    ORDER BY
      CASE d.status
        WHEN 'Manquant' THEN 1
        WHEN 'Expire bientot' THEN 2
        WHEN 'A revoir' THEN 3
        WHEN 'A classer' THEN 4
        ELSE 5
      END,
      d.due_date
    LIMIT ?
  `, [companyId, limit]);
}

export function getLedgerByCompany(companyId: string, limit = 8) {
  return all<LedgerRow>(`
    SELECT
      l.*,
      c.name AS company_name,
      s.name AS site_name
    FROM ledger_entries l
    JOIN companies c ON c.id = l.company_id
    LEFT JOIN sites s ON s.id = l.site_id
    WHERE l.company_id = ?
    ORDER BY l.period DESC, l.due_date, l.label
    LIMIT ?
  `, [companyId, limit]);
}

export function getEmployeesByCompany(companyId: string, limit = 200) {
  return all<EmployeeRow>(`
    SELECT
      e.*,
      c.name AS company_name,
      s.name AS site_name
    FROM employees e
    JOIN companies c ON c.id = e.company_id
    JOIN sites s ON s.id = e.site_id
    WHERE e.company_id = ?
    ORDER BY s.name, e.last_name, e.first_name
    LIMIT ?
  `, [companyId, limit]);
}

export function getVehiclesByCompany(companyId: string, limit = 200) {
  return all<VehicleRow>(`
    SELECT
      v.*,
      c.name AS company_name,
      s.name AS site_name
    FROM vehicles v
    JOIN companies c ON c.id = v.company_id
    JOIN sites s ON s.id = v.site_id
    WHERE v.company_id = ?
    ORDER BY s.name, v.plate
    LIMIT ?
  `, [companyId, limit]);
}

export function getTasksByCompany(companyId: string, limit = 200) {
  return all<TaskRow>(`
    SELECT
      t.*,
      c.name AS company_name,
      s.name AS site_name
    FROM tasks t
    LEFT JOIN companies c ON c.id = t.company_id
    LEFT JOIN sites s ON s.id = t.site_id
    WHERE t.company_id = ?
    ORDER BY
      CASE t.priority
        WHEN 'Critique' THEN 1
        WHEN 'Haute' THEN 2
        WHEN 'Moyenne' THEN 3
        ELSE 4
      END,
      t.due_date
    LIMIT ?
  `, [companyId, limit]);
}

export function getContractorsByCompany(companyId: string) {
  return all<ContractorRow>(`
    SELECT
      ct.*,
      s.name AS site_name,
      c.name AS company_name,
      rm.completed_routes,
      rm.incidents,
      rm.on_time_rate
    FROM contractors ct
    JOIN sites s ON s.id = ct.site_id
    JOIN companies c ON c.id = s.company_id
    LEFT JOIN route_metrics rm ON rm.contractor_id = ct.id AND rm.period = '2026-06'
    WHERE s.company_id = ?
    ORDER BY ct.name
  `, [companyId]);
}

export function getAbsencesByCompany(companyId: string) {
  return all<AbsenceRow>(`
    SELECT
      a.*,
      e.first_name || ' ' || e.last_name AS employee_name,
      s.name AS site_name
    FROM absences a
    JOIN employees e ON e.id = a.employee_id
    JOIN sites s ON s.id = e.site_id
    WHERE e.company_id = ?
    ORDER BY a.start_date
  `, [companyId]);
}

export function getPayrollVariablesByCompany(companyId: string) {
  return all<PayrollVariableRow>(`
    SELECT
      p.*,
      e.first_name || ' ' || e.last_name AS employee_name,
      s.name AS site_name
    FROM payroll_variables p
    JOIN employees e ON e.id = p.employee_id
    JOIN sites s ON s.id = e.site_id
    WHERE e.company_id = ?
    ORDER BY p.period DESC, s.name
  `, [companyId]);
}

export function getSiteOptionsByCompany(companyId: string) {
  return all<SelectOption>(`
    SELECT s.id, s.name AS label
    FROM sites s
    WHERE s.company_id = ?
    ORDER BY s.name
  `, [companyId]);
}

export function getDocumentsByCompanyFull(companyId: string) {
  return all<DocumentRow>(`
    SELECT
      d.*,
      c.name AS company_name,
      s.name AS site_name
    FROM documents d
    LEFT JOIN companies c ON c.id = d.company_id
    LEFT JOIN sites s ON s.id = d.site_id
    WHERE d.company_id = ?
    ORDER BY
      CASE d.status
        WHEN 'Manquant' THEN 1
        WHEN 'Expire bientot' THEN 2
        WHEN 'A revoir' THEN 3
        WHEN 'A classer' THEN 4
        ELSE 5
      END,
      d.due_date
  `, [companyId]);
}

export function getLedgerByCompanyFull(companyId: string) {
  return all<LedgerRow>(`
    SELECT
      l.*,
      c.name AS company_name,
      s.name AS site_name
    FROM ledger_entries l
    JOIN companies c ON c.id = l.company_id
    LEFT JOIN sites s ON s.id = l.site_id
    WHERE l.company_id = ?
    ORDER BY l.period DESC, l.due_date, l.label
  `, [companyId]);
}
