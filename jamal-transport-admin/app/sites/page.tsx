import { DeleteButton } from "@/components/delete-button";
import { Plus } from "lucide-react";
import { createSite, deleteSite } from "@/app/actions";
import { PageHeader } from "@/components/page-header";
import { StatusPill } from "@/components/status-pill";
import { EmptyState } from "@/components/empty-state";
import { PendingButton } from "@/components/pending-button";
import { currentPeriod, formatNumber, pct } from "@/lib/format";
import { getCompanyOptions, getSites } from "@/lib/queries";
import { modulePageGuard } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function SitesPage() {
  // Écran du module Exploitation : refusé si le module n'est pas activé.
  await modulePageGuard("exploitation");
  // Liste des sites et sociétés du périmètre, en parallèle.
  const [sites, companies] = await Promise.all([getSites(), getCompanyOptions()]);
  const period = currentPeriod();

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
            <PendingButton pendingLabel="Ajout…">
              <Plus size={16} aria-hidden="true" />
              Ajouter le site
            </PendingButton>
          </div>
        </form>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Répartition operationnelle</h2>
            <p>Les sites de l'espace actif et leur activité réelle sur {period} (tournées et missions saisies)</p>
          </div>
        </div>
        {sites.length === 0 ? (
          <EmptyState
            title="Aucun site dans cet espace"
            hint="Ajoute le premier site avec le formulaire ci-dessus : tournées, véhicules et salariés s'y rattacheront."
          />
        ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Société</th>
                <th>Site</th>
                <th>Region</th>
                <th>Mode</th>
                <th>Tournees ({period})</th>
                <th>Réalisées</th>
                <th>Véhicules</th>
                <th>Salariés</th>
                <th>Incidents</th>
                <th>Taux de réalisation</th>
                <th aria-label="Actions"></th>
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
                    <td>
                      {formatNumber(site.routes_month)}
                      {site.monthly_routes > 0 ? <span className="muted-note"> / {formatNumber(site.monthly_routes)} prévu</span> : null}
                    </td>
                    <td>{formatNumber(site.completed_routes)}</td>
                    <td>{formatNumber(site.actual_vehicles)}</td>
                    <td>{formatNumber(site.actual_employees)}</td>
                    <td>{formatNumber(site.incidents)}</td>
                    <td>{site.completion_pct === null ? "—" : pct(site.completion_pct)}</td>
                    <td className="num">
                      {/* Refusée par le serveur tant que le site porte des
                          salariés, véhicules, tournées ou sous-traitants. */}
                      <DeleteButton action={deleteSite} id={site.id} quoi={`le site « ${site.name} »`} />
                    </td>
                  </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}
      </section>
    </main>
  );
}
