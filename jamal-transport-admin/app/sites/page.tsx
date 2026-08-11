import { PageHeader } from "@/components/page-header";
import { StatusPill } from "@/components/status-pill";
import { formatNumber, pct } from "@/lib/format";
import { getSites } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function SitesPage() {
  const sites = await getSites();

  return (
    <main className="page">
      <PageHeader eyebrow="Exploitation" title="Sites" />

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Repartition operationnelle</h2>
            <p>5 sites, 3 societes, 1 pilotage centralise</p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Societe</th>
                <th>Site</th>
                <th>Region</th>
                <th>Mode</th>
                <th>Tournees</th>
                <th>Vehicules</th>
                <th>Salaries</th>
                <th>Incidents</th>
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
                  <td>{site.region}</td>
                  <td>
                    <StatusPill value={site.mode === "Sous-traitance pilotee" ? "A revoir" : "Actif"} />
                  </td>
                  <td>{formatNumber(site.monthly_routes)}</td>
                  <td>{formatNumber(site.actual_vehicles)}</td>
                  <td>{formatNumber(site.actual_employees)}</td>
                  <td>{formatNumber(site.incidents)}</td>
                  <td>{pct(site.on_time_rate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
