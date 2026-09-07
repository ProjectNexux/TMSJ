import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { StatusPill } from "@/components/status-pill";
import { formatNumber, pct } from "@/lib/format";
import {
  getCompanyById,
  getContractorsByCompany,
  getDocumentsByCompanyFull,
} from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function CompanySubcontractingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [company, contractors, allDocuments] = await Promise.all([
    getCompanyById(id),
    getContractorsByCompany(id),
    getDocumentsByCompanyFull(id),
  ]);
  if (!company) notFound();

  const documents = allDocuments.filter((d) => d.category === "Sous-traitance");
  const routes = contractors.reduce((sum, c) => sum + c.routes_month, 0);
  const vehicles = contractors.reduce((sum, c) => sum + c.vehicles, 0);
  const employees = contractors.reduce((sum, c) => sum + c.employees, 0);

  return (
    <main className="page">
      <PageHeader eyebrow={company.name} title="Sous-traitance" />

      <section className="stat-grid">
        <StatCard label="Sous-traitants" value={formatNumber(contractors.length)} tone="blue" />
        <StatCard label={`Tournées confiées ${company.period}`} value={formatNumber(routes)} tone="green" />
        <StatCard label="Véhicules" value={formatNumber(vehicles)} tone="orange" />
        <StatCard label="Salariés" value={formatNumber(employees)} tone="red" />
      </section>

      <section className="grid-2">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Partenaires</h2>
              <p>Sous-traitants — {company.name}</p>
            </div>
          </div>
          {contractors.length > 0 ? (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Partenaire</th>
                    <th>Site</th>
                    <th>Tournees ({company.period})</th>
                    <th>Réalisées</th>
                    <th>Véhicules</th>
                    <th>Salariés</th>
                    <th>Incidents</th>
                    <th>Taux de réalisation</th>
                    <th>État</th>
                  </tr>
                </thead>
                <tbody>
                  {contractors.map((contractor) => (
                    <tr key={contractor.id}>
                      <td className="strong-cell">{contractor.name}</td>
                      <td>{contractor.site_name}</td>
                      <td>{formatNumber(contractor.routes_month)}</td>
                      <td>{formatNumber(contractor.completed_routes)}</td>
                      <td>{formatNumber(contractor.vehicles)}</td>
                      <td>{formatNumber(contractor.employees)}</td>
                      <td>{formatNumber(contractor.incidents)}</td>
                      <td>{contractor.completion_pct === null ? "—" : pct(contractor.completion_pct)}</td>
                      <td>
                        <StatusPill value={contractor.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted" style={{ fontSize: 14 }}>Aucun sous-traitant pour {company.name}.</p>
          )}
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Pièces sous-traitants</h2>
              <p>Attestations et conformite — {company.name}</p>
            </div>
          </div>
          {documents.length > 0 ? (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Document</th>
                    <th>Responsable</th>
                    <th>État</th>
                  </tr>
                </thead>
                <tbody>
                  {documents.map((document) => (
                    <tr key={document.id}>
                      <td className="strong-cell">{document.title}</td>
                      <td>{document.owner_name}</td>
                      <td>
                        <StatusPill value={document.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted" style={{ fontSize: 14 }}>Aucune pièce sous-traitant à suivre.</p>
          )}
        </div>
      </section>
    </main>
  );
}
