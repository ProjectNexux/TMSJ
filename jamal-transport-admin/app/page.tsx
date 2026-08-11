import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { StatusPill } from "@/components/status-pill";
import { formatCurrency, formatDate, formatNumber, pct } from "@/lib/format";
import { getCompanies, getDocuments, getLedgerEntries, getSites, getTasks, getTotals } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const totals = await getTotals();
  const sites = await getSites();
  const companies = await getCompanies();
  const documents = await getDocuments(6);
  const tasks = await getTasks(6);
  const ledger = await getLedgerEntries(5);
  const margin = totals.revenue - totals.expenses;

  return (
    <main className="page">
      <PageHeader eyebrow="Vue consolidee" title="Tableau de bord" />

      <section className="stat-grid" aria-label="Indicateurs principaux">
        <StatCard label="Tournees / mois" value={formatNumber(totals.monthly_routes)} detail={`${totals.sites} sites actifs`} tone="blue" />
        <StatCard label="Vehicules" value={formatNumber(totals.vehicles)} detail="Flotte totale suivie" tone="green" />
        <StatCard label="Salaries" value={formatNumber(totals.employees)} detail="Effectif consolide" tone="orange" />
        <StatCard label="Alertes documents" value={formatNumber(totals.risky_documents)} detail={`${totals.open_tasks} taches ouvertes`} tone="red" />
      </section>

      <section className="grid-2">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Sites operationnels</h2>
              <p>Volumes mensuels, moyens et qualite de service</p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Societe</th>
                  <th>Site</th>
                  <th>Mode</th>
                  <th>Tournees</th>
                  <th>Vehicules</th>
                  <th>Salaries</th>
                  <th>Ponctualite</th>
                </tr>
              </thead>
              <tbody>
                {sites.map((site) => (
                  <tr key={site.id}>
                    <td>
                      <span className="company-dot" style={{ backgroundColor: site.company_color }} />
                      {site.company_name}
                    </td>
                    <td className="strong-cell">{site.name}</td>
                    <td>{site.mode}</td>
                    <td>{formatNumber(site.monthly_routes)}</td>
                    <td>{formatNumber(site.actual_vehicles)}</td>
                    <td>{formatNumber(site.actual_employees)}</td>
                    <td>{pct(site.on_time_rate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Comptabilite</h2>
              <p>Periode 2026-06</p>
            </div>
          </div>
          <div className="metric-list">
            <div className="metric-row">
              <span>Recettes</span>
              <strong>{formatCurrency(totals.revenue)}</strong>
            </div>
            <div className="metric-row">
              <span>Depenses</span>
              <strong>{formatCurrency(totals.expenses)}</strong>
            </div>
            <div className="metric-row">
              <span>Solde</span>
              <strong>{formatCurrency(margin)}</strong>
            </div>
          </div>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Piece</th>
                  <th>Montant</th>
                  <th>Etat</th>
                </tr>
              </thead>
              <tbody>
                {ledger.map((entry) => (
                  <tr key={entry.id}>
                    <td>{entry.label}</td>
                    <td>{formatCurrency(entry.amount)}</td>
                    <td>
                      <StatusPill value={entry.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="grid-2">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Documents a suivre</h2>
              <p>Pieces non validees ou echeances proches</p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Document</th>
                  <th>Responsable</th>
                  <th>Echeance</th>
                  <th>Etat</th>
                </tr>
              </thead>
              <tbody>
                {documents.map((document) => (
                  <tr key={document.id}>
                    <td className="strong-cell">{document.title}</td>
                    <td>{document.owner_name}</td>
                    <td>{formatDate(document.due_date)}</td>
                    <td>
                      <StatusPill value={document.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Taches</h2>
              <p>Priorites en cours</p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Tache</th>
                  <th>Responsable</th>
                  <th>Echeance</th>
                  <th>Priorite</th>
                </tr>
              </thead>
              <tbody>
                {tasks.map((task) => (
                  <tr key={task.id}>
                    <td className="strong-cell">{task.title}</td>
                    <td>{task.owner}</td>
                    <td>{formatDate(task.due_date)}</td>
                    <td>
                      <StatusPill value={task.priority} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="grid-3">
        {companies.map((company) => (
          <article className="panel" key={company.id}>
            <div className="panel-header">
              <div>
                <h2>
                  <span className="company-dot" style={{ backgroundColor: company.color }} />
                  {company.name}
                </h2>
                <p>{company.notes}</p>
              </div>
            </div>
            <div className="metric-list">
              <div className="metric-row">
                <span>Sites</span>
                <strong>{formatNumber(company.site_count)}</strong>
              </div>
              <div className="metric-row">
                <span>Tournees / mois</span>
                <strong>{formatNumber(company.monthly_routes)}</strong>
              </div>
              <div className="metric-row">
                <span>Moyens</span>
                <strong>
                  {formatNumber(company.vehicles)} veh. · {formatNumber(company.employees)} sal.
                </strong>
              </div>
            </div>
          </article>
        ))}
      </section>
    </main>
  );
}
