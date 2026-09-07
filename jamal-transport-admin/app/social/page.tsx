import { DeleteButton } from "@/components/delete-button";
import Link from "next/link";
import { Calculator, FolderOpen, KeyRound, Plus, Timer } from "lucide-react";
import { anonymizeEmployee, createEmployee, deleteEmployee, updateEmployeeStatus } from "@/app/actions";
import { PageHeader } from "@/components/page-header";
import { StatusPill } from "@/components/status-pill";
import { currentPeriod, formatCurrency, formatDate, formatNumber } from "@/lib/format";
import { getAbsences, getEmployees, getPayrollVariables, getSiteOptions, getTotals } from "@/lib/queries";
import { getDriverActivity } from "@/lib/tournees";
import { getCurrentUser, modulePageGuard } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function SocialPage() {
  await modulePageGuard("social");
  const totals = await getTotals();
  const employees = await getEmployees(60);
  const absences = await getAbsences();
  const payroll = await getPayrollVariables();
  const sites = await getSiteOptions();
  const period = currentPeriod();
  const driverActivity = await getDriverActivity(period);
  const user = await getCurrentUser();
  const canSeeFinance = user?.can_see_finance ?? false;
  const isGroupAdmin = user?.is_group_admin ?? false;

  return (
    <main className="page">
      <PageHeader eyebrow="RH & social" title="Personnel" />
      <p>
        {/* Pré-paie : gérants seulement ; comptes chauffeurs : gérant du groupe */}
        {canSeeFinance ? (
          <>
            <Link href="/social/pre-paie" className="button">
              <Calculator size={16} aria-hidden="true" />
              Pré-paie du mois
            </Link>{" "}
          </>
        ) : null}
        <Link href="/social/dossiers" className="button secondary">
          <FolderOpen size={16} aria-hidden="true" />
          Dossiers salariés
        </Link>{" "}
        {isGroupAdmin ? (
          <>
            <Link href="/social/comptes" className="button secondary">
              <KeyRound size={16} aria-hidden="true" />
              Comptes chauffeurs
            </Link>{" "}
          </>
        ) : null}
        <Link href="/social/temps-conduite" className="button secondary">
          <Timer size={16} aria-hidden="true" />
          Temps de conduite
        </Link>
      </p>

      <section className="stat-grid">
        <StatCardLite label="Effectif total" value={formatNumber(totals.employees)} />
        <StatCardLite label="Absences suivies" value={formatNumber(absences.length)} />
        <StatCardLite label="Variables paie" value={formatNumber(payroll.length)} />
        <StatCardLite label="Sites couverts" value={formatNumber(totals.sites)} />
      </section>

      <section className="grid-2">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Ajouter un salarié</h2>
              <p>Contrat, site et contact</p>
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
                <option value="Chef d'equipe">Chef d'équipe</option>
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
                {sites.length === 0 ? <option value="">Crée d'abord un site</option> : null}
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
            <div className="field">
              <label htmlFor="monthly_gross_salary">Salaire brut mensuel (€)</label>
              <input
                id="monthly_gross_salary"
                name="monthly_gross_salary"
                type="number"
                step="0.01"
                min="0"
                placeholder="ex: 2100 — sert au calcul des marges"
              />
            </div>
            <div className="field">
              <label htmlFor="meal_allowance_daily">Panier repas / jour (€)</label>
              <input id="meal_allowance_daily" name="meal_allowance_daily" type="number" step="0.01" min="0" defaultValue={0} />
            </div>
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
              <p>Congés, arrêts et traitements</p>
            </div>
          </div>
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
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Liste salariés</h2>
            <p>Affichage des 60 premiers dossiers</p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Nom</th>
                <th>Poste</th>
                <th>Contrat</th>
                <th>Société</th>
                <th>Site</th>
                <th>Entree</th>
                <th>État</th>
                <th>RGPD</th>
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
                  <td>{employee.company_name}</td>
                  <td>{employee.site_name}</td>
                  <td>{formatDate(employee.hire_date)}</td>
                  <td>
                    <form action={updateEmployeeStatus} className="inline-form">
                      <input type="hidden" name="employee_id" value={employee.id} />
                      <StatusPill value={employee.status} />
                      <select name="status" defaultValue={employee.status} aria-label="Changer l'état">
                        <option>Actif</option>
                        <option>Absence</option>
                        <option>Sorti</option>
                      </select>
                      <button className="button ghost" type="submit">OK</button>
                    </form>
                  </td>
                  <td>
                    <div className="panel-actions">
                      <a className="compact-button" href={`/api/rgpd/export?employee_id=${employee.id}`} title="Export de ses données personnelles (JSON)">
                        Export
                      </a>
                      {isGroupAdmin && employee.status === "Sorti" && !employee.last_name.startsWith("anonymisé") ? (
                        <details>
                          <summary className="muted-note">Anonymiser</summary>
                          <form action={anonymizeEmployee} className="inline-form">
                            <input type="hidden" name="employee_id" value={employee.id} />
                            <input name="confirm" placeholder="Tape ANONYMISER" aria-label="Confirmation" />
                            <button className="compact-button" type="submit">Confirmer</button>
                          </form>
                          <p className="muted-note">Irréversible : identité, contacts et positions GPS effacés ; tournées et paie conservées.</p>
                        </details>
                      ) : null}
                      {/* Suppression franche : refusée dès que le salarié a
                          roulé, pointé ou reçu une variable de paie. */}
                      <DeleteButton action={deleteEmployee} id={employee.id} quoi={`${employee.first_name} ${employee.last_name}`} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Activite tournees ({period})</h2>
            <p>Jours, heures et km issus du module tournées — base des variables de pre-paie</p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Chauffeur</th>
                <th>Site</th>
                <th>Tournées</th>
                <th>Km</th>
                <th>Heures</th>
                <th>Heures supp. estimées</th>
              </tr>
            </thead>
            <tbody>
              {driverActivity.length === 0 ? (
                <tr>
                  <td colSpan={6}>Aucune tournée affectée sur la période</td>
                </tr>
              ) : (
                driverActivity.map((activity) => (
                  <tr key={activity.driver_id}>
                    <td className="strong-cell">{activity.driver_name}</td>
                    <td>{activity.site_name}</td>
                    <td>{formatNumber(activity.tournees)}</td>
                    <td>{formatNumber(activity.km)}</td>
                    <td>{formatNumber(activity.hours)}</td>
                    <td>{formatNumber(activity.overtime_estimate)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Variables sociales</h2>
            <p>Elements a transmettre au prestataire paie</p>
          </div>
        </div>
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
      </section>
    </main>
  );
}

function StatCardLite({ label, value }: { label: string; value: string }) {
  return (
    <article className="stat-card">
      <span>{label}</span>
      <strong>{value}</strong>
    </article>
  );
}
