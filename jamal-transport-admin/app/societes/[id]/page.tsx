import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { StatusPill } from "@/components/status-pill";
import { formatCurrency, formatDate, formatNumber, pct } from "@/lib/format";
import {
  getCompanyById,
  getCompanyExtras,
  getDocumentsByCompany,
  getLedgerByCompany,
  getSitesByCompany,
  getTasksByCompany,
} from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function CompanyDashboardPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const company = await getCompanyById(id);
  if (!company) notFound();

  const extras = await getCompanyExtras(id);
  const sites = await getSitesByCompany(id);
  const documents = await getDocumentsByCompany(id, 5);
  const ledger = await getLedgerByCompany(id, 5);
  const tasks = await getTasksByCompany(id, 5);
  const solde = company.revenue - company.expenses;

  return (
    <main className="page">
      <PageHeader eyebrow={company.name} title="Tableau de bord" />

      <section className="stat-grid" aria-label={`Indicateurs ${company.name}`}>
        <StatCard
          label="Tournees / mois"
          value={formatNumber(company.monthly_routes)}
          detail={`${company.site_count} site${company.site_count > 1 ? "s" : ""}`}
          tone="blue"
        />
        <StatCard
          label="Vehicules"
          value={formatNumber(company.vehicles)}
          detail="Flotte rattachee"
          tone="green"
        />
        <StatCard
          label="Salaries"
          value={formatNumber(company.employees)}
          detail="Effectif societe"
          tone="orange"
        />
        <StatCard
          label="Alertes documents"
          value={formatNumber(extras.risky_documents)}
          detail={`${extras.open_tasks} taches ouvertes`}
          tone="red"
        />
      </section>

      <div className="panel">
        <div className="panel-header">
          <div>
            <h2>Bilan financier</h2>
            <p>Periode 2026-06 — {company.name}</p>
          </div>
          <Link href={`/societes/${id}/comptabilite`} className="button secondary">
            Voir le detail
            <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </div>
        <div className="hub-financials">
          <div className="hub-financial-item hub-financial-recette">
            <span>Recettes</span>
            <strong>{formatCurrency(company.revenue)}</strong>
          </div>
          <div className="hub-financial-item hub-financial-depense">
            <span>Depenses</span>
            <strong>{formatCurrency(company.expenses)}</strong>
          </div>
          <div
            className={`hub-financial-item ${solde >= 0 ? "hub-financial-solde-pos" : "hub-financial-solde-neg"}`}
          >
            <span>Solde net</span>
            <strong style={{ color: solde >= 0 ? "var(--green)" : "var(--red)" }}>
              {formatCurrency(solde)}
            </strong>
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-header">
          <div>
            <h2>Sites operationnels</h2>
            <p>Volumes et qualite de service</p>
          </div>
          <Link href={`/societes/${id}/sites`} className="button secondary">
            Tous les sites
            <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </div>
        {sites.length > 0 ? (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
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
        ) : (
          <p className="muted" style={{ fontSize: 14 }}>Aucun site rattache.</p>
        )}
      </div>

      <div className="grid-2">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Comptabilite recente</h2>
              <p>5 dernieres pieces</p>
            </div>
            <Link href={`/societes/${id}/comptabilite`} className="button secondary">
              Voir tout
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </div>
          {ledger.length > 0 ? (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Piece</th>
                    <th>Type</th>
                    <th>Montant</th>
                    <th>Etat</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.map((entry) => (
                    <tr key={entry.id}>
                      <td className="strong-cell">{entry.label}</td>
                      <td>{entry.type}</td>
                      <td>{formatCurrency(entry.amount)}</td>
                      <td>
                        <StatusPill value={entry.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted" style={{ fontSize: 14 }}>Aucune ecriture comptable.</p>
          )}
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Documents prioritaires</h2>
              <p>5 alertes en haut de pile</p>
            </div>
            <Link href={`/societes/${id}/documents`} className="button secondary">
              Voir tout
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </div>
          {documents.length > 0 ? (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Document</th>
                    <th>Echeance</th>
                    <th>Etat</th>
                  </tr>
                </thead>
                <tbody>
                  {documents.map((doc) => (
                    <tr key={doc.id}>
                      <td className="strong-cell">{doc.title}</td>
                      <td className="muted">{formatDate(doc.due_date)}</td>
                      <td>
                        <StatusPill value={doc.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted" style={{ fontSize: 14 }}>Aucun document en attente.</p>
          )}
        </div>
      </div>

      <div className="panel">
        <div className="panel-header">
          <div>
            <h2>Pilotage</h2>
            <p>Taches les plus urgentes</p>
          </div>
          <Link href={`/societes/${id}/pilotage`} className="button secondary">
            Voir tout
            <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </div>
        {tasks.length > 0 ? (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Tache</th>
                  <th>Domaine</th>
                  <th>Responsable</th>
                  <th>Echeance</th>
                  <th>Priorite</th>
                  <th>Etat</th>
                </tr>
              </thead>
              <tbody>
                {tasks.map((task) => (
                  <tr key={task.id}>
                    <td className="strong-cell">{task.title}</td>
                    <td>{task.domain}</td>
                    <td>{task.owner}</td>
                    <td>{formatDate(task.due_date)}</td>
                    <td>
                      <StatusPill value={task.priority} />
                    </td>
                    <td>
                      <StatusPill value={task.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted" style={{ fontSize: 14 }}>Aucune tache en cours.</p>
        )}
      </div>
    </main>
  );
}
