import { notFound } from "next/navigation";
import { Plus } from "lucide-react";
import { createEmployee } from "@/app/actions";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { StatusPill } from "@/components/status-pill";
import { formatCurrency, formatDate, formatNumber } from "@/lib/format";
import {
  getAbsencesByCompany,
  getCompanyById,
  getEmployeesByCompany,
  getPayrollVariablesByCompany,
  getSiteOptionsByCompany,
} from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function CompanySocialPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [company, employees, absences, payroll, sites] = await Promise.all([
    getCompanyById(id),
    getEmployeesByCompany(id),
    getAbsencesByCompany(id),
    getPayrollVariablesByCompany(id),
    getSiteOptionsByCompany(id),
  ]);
  if (!company) notFound();

  return (
    <main className="page">
      <PageHeader eyebrow={company.name} title="RH & social" />

      <section className="stat-grid">
        <StatCard label="Effectif" value={formatNumber(employees.length)} tone="blue" />
        <StatCard label="Absences" value={formatNumber(absences.length)} tone="orange" />
        <StatCard label="Variables paie" value={formatNumber(payroll.length)} tone="green" />
        <StatCard label="Sites couverts" value={formatNumber(sites.length)} tone="red" />
      </section>

      <section className="grid-2">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Ajouter un salarié</h2>
              <p>Affecte exclusivement a {company.name}</p>
            </div>
          </div>
          <form action={createEmployee} className="form-grid">
            <div className="field">
              <label htmlFor="first_name">Prénom</label>
              <input id="first_name" name="first_name" required />
            </div>
            <div className="field">
              <label htmlFor="last_name">Nom</label>
              <input id="last_name" name="last_name" required />
            </div>
            <div className="field">
              <label htmlFor="role">Poste</label>
              <select id="role" name="role" defaultValue="Chauffeur livreur">
                <option>Chauffeur livreur</option>
                <option value="Chef d'equipe">Chef d&apos;équipe</option>
                <option>Exploitant transport</option>
                <option>Assistant administratif</option>
                <option>Responsable site</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="contract_type">Contrat</label>
              <select id="contract_type" name="contract_type" defaultValue="CDI">
                <option>CDI</option>
                <option>CDD</option>
                <option value="Interim">Intérim</option>
                <option>Sous-traitance</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="site_id">Site</label>
              <select id="site_id" name="site_id" required>
                {sites.map((site) => (
                  <option key={site.id} value={site.id}>
                    {site.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="hire_date">Entree</label>
              <input id="hire_date" name="hire_date" type="date" required />
            </div>
            <div className="field">
              <label htmlFor="email">Email</label>
              <input id="email" name="email" type="email" />
            </div>
            <div className="field">
              <label htmlFor="phone">Téléphone</label>
              <input id="phone" name="phone" />
            </div>
            <input type="hidden" name="redirect_to" value={`/societes/${id}/social`} />
            <div className="full">
              <button className="button" type="submit">
                <Plus size={16} aria-hidden="true" />
                Ajouter
              </button>
            </div>
          </form>
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Absences</h2>
              <p>Conges et arrets — {company.name}</p>
            </div>
          </div>
          {absences.length > 0 ? (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Salarié</th>
                    <th>Site</th>
                    <th>Période</th>
                    <th>État</th>
                  </tr>
                </thead>
                <tbody>
                  {absences.map((absence) => (
                    <tr key={absence.id}>
                      <td className="strong-cell">{absence.employee_name}</td>
                      <td>{absence.site_name}</td>
                      <td>
                        {formatDate(absence.start_date)} - {formatDate(absence.end_date)}
                      </td>
                      <td>
                        <StatusPill value={absence.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted" style={{ fontSize: 14 }}>Aucune absence enregistrée.</p>
          )}
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Salariés</h2>
            <p>Effectif {company.name}</p>
          </div>
        </div>
        {employees.length > 0 ? (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Nom</th>
                  <th>Poste</th>
                  <th>Contrat</th>
                  <th>Site</th>
                  <th>Entree</th>
                  <th>État</th>
                </tr>
              </thead>
              <tbody>
                {employees.map((employee) => (
                  <tr key={employee.id}>
                    <td className="strong-cell">
                      {employee.first_name} {employee.last_name}
                    </td>
                    <td>{employee.role}</td>
                    <td>{employee.contract_type}</td>
                    <td>{employee.site_name}</td>
                    <td>{formatDate(employee.hire_date)}</td>
                    <td>
                      <StatusPill value={employee.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted" style={{ fontSize: 14 }}>Aucun salarié pour cette société.</p>
        )}
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Variables sociales</h2>
            <p>Heures sup., primes et retenues — {company.name}</p>
          </div>
        </div>
        {payroll.length > 0 ? (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Salarié</th>
                  <th>Site</th>
                  <th>Période</th>
                  <th>Heures supp.</th>
                  <th>Prime</th>
                  <th>Retenue</th>
                  <th>État</th>
                </tr>
              </thead>
              <tbody>
                {payroll.map((line) => (
                  <tr key={line.id}>
                    <td className="strong-cell">{line.employee_name}</td>
                    <td>{line.site_name}</td>
                    <td>{line.period}</td>
                    <td>{formatNumber(line.overtime_hours)}</td>
                    <td>{formatCurrency(line.bonus_amount)}</td>
                    <td>{formatCurrency(line.deductions)}</td>
                    <td>
                      <StatusPill value={line.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted" style={{ fontSize: 14 }}>Aucune variable a transmettre.</p>
        )}
      </section>
    </main>
  );
}
