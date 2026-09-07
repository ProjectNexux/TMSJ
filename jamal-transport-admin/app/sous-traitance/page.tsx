import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { StatusPill } from "@/components/status-pill";
import { EmptyState } from "@/components/empty-state";
import { currentPeriod, formatNumber, pct } from "@/lib/format";
import { getContractors, getDocuments, getSiteOptions } from "@/lib/queries";
import { createContractor, deleteContractor } from "@/app/actions";
import { DeleteButton } from "@/components/delete-button";
import { PendingButton } from "@/components/pending-button";
import { Plus } from "lucide-react";
import { modulePageGuard } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function SubcontractingPage() {
  await modulePageGuard("sous_traitance");
  const [contractors, allDocuments, siteOptions] = await Promise.all([getContractors(), getDocuments(), getSiteOptions()]);
  const documents = allDocuments.filter((document) => document.category === "Sous-traitance");
  const period = currentPeriod();
  const routes = contractors.reduce((sum, contractor) => sum + contractor.routes_month, 0);
  const vehicles = contractors.reduce((sum, contractor) => sum + contractor.vehicles, 0);
  const employees = contractors.reduce((sum, contractor) => sum + contractor.employees, 0);
  // Titres dérivés des données du périmètre (sites et partenaires réels).
  const siteNames = [...new Set(contractors.map((c) => c.site_name).filter(Boolean))].sort();
  const partnerNames = contractors.map((c) => c.name);

  return (
    <main className="page">
      <PageHeader eyebrow={siteNames.length > 0 ? siteNames.join(" · ") : "Exploitation"} title="Sous-traitance" />

      <section className="stat-grid">
        <StatCard label="Sous-traitants" value={formatNumber(contractors.length)} tone="blue" />
        <StatCard label={`Tournées confiées ${period}`} value={formatNumber(routes)} tone="green" />
        <StatCard label="Véhicules" value={formatNumber(vehicles)} detail="Declares par les partenaires" tone="orange" />
        <StatCard label="Salariés" value={formatNumber(employees)} detail="Declares par les partenaires" tone="red" />
      </section>

      <section className="panel">
          <div className="panel-header">
            <div>
              <h2>Partenaires{siteNames.length > 0 ? ` — ${siteNames.join(", ")}` : ""}</h2>
              <p>{partnerNames.length > 0 ? partnerNames.join(" et ") : "Aucun partenaire enregistre"}</p>
            </div>
          </div>
          {contractors.length === 0 ? (
            <EmptyState
              title="Aucun sous-traitant dans ton périmètre"
              hint="Les partenaires se rattachent à un site ; une fois créés, leurs tournées confiées et leurs attestations apparaîtront ici."
              href="/conformite"
              action="Suivre les attestations"
            />
          ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Partenaire</th>
                  <th>Site</th>
                  <th>Tournees ({period})</th>
                  <th>Réalisées</th>
                  <th>Véhicules</th>
                  <th>Salariés</th>
                  <th>Incidents</th>
                  <th>Taux de réalisation</th>
                  <th>État</th>
                  <th aria-label="Actions"></th>
                </tr>
              </thead>
              <tbody>
                {contractors.map((contractor) => (
                  <tr key={contractor.id}>
                    <td className="strong-cell">{contractor.name}</td>
                    <td>{contractor.site_name}</td>
                    <td>
                      {formatNumber(contractor.routes_month)}
                      {contractor.monthly_routes > 0 ? <span className="muted-note"> / {formatNumber(contractor.monthly_routes)} prévu</span> : null}
                    </td>
                    <td>{formatNumber(contractor.completed_routes)}</td>
                    <td>{formatNumber(contractor.vehicles)}</td>
                    <td>{formatNumber(contractor.employees)}</td>
                    <td>{formatNumber(contractor.incidents)}</td>
                    <td>{contractor.completion_pct === null ? "—" : pct(contractor.completion_pct)}</td>
                    <td>
                      <StatusPill value={contractor.status} />
                    </td>
                    <td className="num">
                      {/* Refusée dès qu'une tournée lui a été confiée ou qu'une
                          attestation de vigilance est enregistrée. */}
                      <DeleteButton action={deleteContractor} id={contractor.id} quoi={`le sous-traitant « ${contractor.name} »`} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
      </section>

      <section className="grid-2">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Déclarer un sous-traitant</h2>
              <p>Un partenaire à qui confier des tournées — les moyens déclarés servent à mesurer sa capacité</p>
            </div>
          </div>
          <form action={createContractor} className="form-grid">
            <div className="field">
              <label htmlFor="ct_name">Raison sociale</label>
              <input id="ct_name" name="name" required placeholder="ex : RK Trans" />
            </div>
            <div className="field">
              <label htmlFor="ct_site">Site de rattachement</label>
              <select id="ct_site" name="site_id" required defaultValue="">
                <option value="" disabled>Choisir…</option>
                {siteOptions.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="ct_contact">Contact</label>
              <input id="ct_contact" name="contact_name" placeholder="Nom du responsable" />
            </div>
            <div className="field">
              <label htmlFor="ct_routes">Tournées / mois (prévu)</label>
              <input id="ct_routes" name="monthly_routes" type="number" min="0" step="1" defaultValue={0} />
            </div>
            <div className="field">
              <label htmlFor="ct_veh">Véhicules déclarés</label>
              <input id="ct_veh" name="vehicles" type="number" min="0" step="1" defaultValue={0} />
            </div>
            <div className="field">
              <label htmlFor="ct_emp">Salariés déclarés</label>
              <input id="ct_emp" name="employees" type="number" min="0" step="1" defaultValue={0} />
            </div>
            <div className="field full">
              <label htmlFor="ct_notes">Notes</label>
              <input id="ct_notes" name="notes" placeholder="Zone couverte, type de véhicules…" />
            </div>
            <div className="full">
              <PendingButton pendingLabel="Ajout…">
                <Plus size={16} aria-hidden="true" />
                Ajouter le sous-traitant
              </PendingButton>
            </div>
          </form>
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Pièces sous-traitants</h2>
              <p>Attestations, assurances et conformité</p>
            </div>
          </div>
          {documents.length === 0 ? (
            <EmptyState
              title="Aucune pièce sous-traitant à suivre"
              hint="Les documents de catégorie « Sous-traitance » saisis dans Documents apparaissent ici."
              href="/documents"
              action="Ajouter un document"
            />
          ) : (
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
          )}
        </div>
      </section>
    </main>
  );
}
