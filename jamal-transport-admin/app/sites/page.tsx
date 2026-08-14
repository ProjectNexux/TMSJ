import { Plus } from "lucide-react";
import { createSite } from "@/app/actions";
import { PageHeader } from "@/components/page-header";
import { StatusPill } from "@/components/status-pill";
import { formatNumber, pct } from "@/lib/format";
import { getCompanyOptions, getSites } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function SitesPage() {
  const sites = await getSites();
  const companies = await getCompanyOptions();

  return (
    <main className="page">
      <PageHeader eyebrow="Exploitation" title="Sites" />

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Ajouter un site</h2>
            <p>Dépôt ou plateforme d'exploitation rattaché à une société</p>
          </div>
        </div>
        <form action={createSite} className="form-grid">
          <div className="field">
            <label htmlFor="name">Nom du site</label>
            <input id="name" name="name" placeholder="ex: Villeneuve-la-Garenne" required />
          </div>
          <div className="field">
            <label htmlFor="company_id">Société</label>
            <select id="company_id" name="company_id" required>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>{c.label}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="region">Région</label>
            <input id="region" name="region" placeholder="ex: Ile-de-France Nord" />
          </div>
          <div className="field">
            <label htmlFor="mode">Mode d'exploitation</label>
            <select id="mode" name="mode" defaultValue="Exploitation directe">
              <option>Exploitation directe</option>
              <option>Sous-traitance pilotee</option>
              <option>Mixte</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="monthly_routes">Tournées / mois (prévu)</label>
            <input id="monthly_routes" name="monthly_routes" type="number" min="0" defaultValue={0} />
          </div>
          <div className="field">
            <label htmlFor="vehicles_target">Objectif véhicules</label>
            <input id="vehicles_target" name="vehicles_target" type="number" min="0" defaultValue={0} />
          </div>
          <div className="field">
            <label htmlFor="employees_target">Objectif salariés</label>
            <input id="employees_target" name="employees_target" type="number" min="0" defaultValue={0} />
          </div>
          <div className="field">
            <label htmlFor="observations">Observations</label>
            <input id="observations" name="observations" />
          </div>
          <div className="full">
            <button className="button" type="submit">
              <Plus size={16} aria-hidden="true" />
              Ajouter le site
            </button>
          </div>
        </form>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Repartition operationnelle</h2>
            <p>Les sites de l'espace actif et leurs indicateurs</p>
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
              {sites.length === 0 ? (
                <tr><td colSpan={9}>Aucun site dans cet espace — ajoute le premier avec le formulaire ci-dessus</td></tr>
              ) : (
                sites.map((site) => (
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
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
