import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { StatusPill } from "@/components/status-pill";
import { formatNumber, pct } from "@/lib/format";
import { getCompanyById, getSitesByCompany } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function CompanySitesPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [company, sites] = await Promise.all([getCompanyById(id), getSitesByCompany(id)]);
  if (!company) notFound();

  const totalRoutes = sites.reduce((sum, s) => sum + (s.routes_month ?? 0), 0);
  const totalVehicles = sites.reduce((sum, s) => sum + (s.actual_vehicles ?? 0), 0);
  const totalEmployees = sites.reduce((sum, s) => sum + (s.actual_employees ?? 0), 0);
  const totalIncidents = sites.reduce((sum, s) => sum + (s.incidents ?? 0), 0);

  return (
    <main className="page">
      <PageHeader eyebrow={company.name} title="Sites operationnels" />

      <section className="stat-grid">
        <StatCard label="Sites" value={formatNumber(sites.length)} tone="blue" />
        <StatCard label={`Tournees ${company.period}`} value={formatNumber(totalRoutes)} tone="green" />
        <StatCard label="Véhicules" value={formatNumber(totalVehicles)} tone="orange" />
        <StatCard label="Incidents (M)" value={formatNumber(totalIncidents)} tone="red" />
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Répartition operationnelle</h2>
            <p>{sites.length} site{sites.length > 1 ? "s" : ""} pour {company.name}</p>
          </div>
        </div>
        {sites.length > 0 ? (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Site</th>
                  <th>Region</th>
                  <th>Mode</th>
                  <th>Tournees ({company.period})</th>
                  <th>Réalisées</th>
                  <th>Véhicules</th>
                  <th>Salariés</th>
                  <th>Sous-traitants</th>
                  <th>Incidents</th>
                  <th>Taux de réalisation</th>
                </tr>
              </thead>
              <tbody>
                {sites.map((site) => (
                  <tr key={site.id}>
                    <td className="strong-cell">{site.name}</td>
                    <td>{site.region}</td>
                    <td>
                      <StatusPill value={site.mode === "Sous-traitance pilotee" ? "A revoir" : "Actif"} />
                    </td>
                    <td>{formatNumber(site.routes_month)}</td>
                    <td>{formatNumber(site.completed_routes)}</td>
                    <td>{formatNumber(site.actual_vehicles)}</td>
                    <td>{formatNumber(site.actual_employees)}</td>
                    <td>{formatNumber(site.contractor_count)}</td>
                    <td>{formatNumber(site.incidents)}</td>
                    <td>{site.completion_pct === null ? "—" : pct(site.completion_pct)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted" style={{ fontSize: 14 }}>Aucun site rattache a {company.name}.</p>
        )}
      </section>
    </main>
  );
}
