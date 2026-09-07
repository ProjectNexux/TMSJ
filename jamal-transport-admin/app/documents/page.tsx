import { DeleteButton } from "@/components/delete-button";
import { Plus } from "lucide-react";
import { createDocument, deleteDocument } from "@/app/actions";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { StatusPill, categoryLabel, statusLabel } from "@/components/status-pill";
import { EmptyState } from "@/components/empty-state";
import { PendingButton } from "@/components/pending-button";
import { formatDate, formatNumber } from "@/lib/format";
import { getCompanyOptions, getDocuments, getSiteOptions } from "@/lib/queries";
import { modulePageGuard } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function DocumentsPage() {
  // Écran du module Exploitation : refusé si le module n'est pas activé.
  await modulePageGuard("exploitation");
  const [documents, companies, sites] = await Promise.all([getDocuments(), getCompanyOptions(), getSiteOptions()]);
  const missing = documents.filter((document) => document.status === "Manquant").length;
  const expiring = documents.filter((document) => document.status === "Expire bientot").length;
  const valid = documents.filter((document) => document.status === "Valide").length;

  return (
    <main className="page">
      <PageHeader eyebrow="Administratif" title="Documents" />

      <section className="stat-grid">
        <StatCard label="Documents" value={formatNumber(documents.length)} tone="blue" />
        <StatCard label="Validés" value={formatNumber(valid)} tone="green" />
        <StatCard label="À échéance" value={formatNumber(expiring)} tone="orange" />
        <StatCard label="Manquants" value={formatNumber(missing)} tone="red" />
      </section>

      <section className="grid-2">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Ajouter un document</h2>
              <p>Société, site, échéance et état</p>
            </div>
          </div>
          <form action={createDocument} className="form-grid">
            <div className="field full">
              <label htmlFor="title">Document</label>
              <input id="title" name="title" required />
            </div>
            <div className="field">
              <label htmlFor="category">Catégorie</label>
              <select id="category" name="category" defaultValue="Administratif">
                <option>Administratif</option>
                <option>Social</option>
                <option value="Comptabilite">Comptabilité</option>
                <option value="Vehicule">Véhicule</option>
                <option>Sous-traitance</option>
                <option value="Operations">Opérations</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="status">État</label>
              <select id="status" name="status" defaultValue="A classer">
                {["A classer", "A revoir", "Expire bientot", "Manquant", "Valide"].map((v) => (
                  <option key={v} value={v}>{statusLabel(v)}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="company_id">Société</label>
              <select id="company_id" name="company_id" defaultValue="">
                <option value="">Selon le site</option>
                {companies.map((company) => (
                  <option key={company.id} value={company.id}>
                    {company.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="site_id">Site</label>
              <select id="site_id" name="site_id" defaultValue="">
                <option value="">Tous sites</option>
                {sites.map((site) => (
                  <option key={site.id} value={site.id}>
                    {site.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="owner_type">Périmètre</label>
              <select id="owner_type" name="owner_type" defaultValue="Site">
                <option value="Societe">Société</option>
                <option>Site</option>
                <option value="Salarie">Salarié</option>
                <option value="Vehicule">Véhicule</option>
                <option>Sous-traitant</option>
                <option>Groupe</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="owner_name">Responsable</label>
              <input id="owner_name" name="owner_name" required />
            </div>
            <div className="field">
              <label htmlFor="due_date">Échéance</label>
              <input id="due_date" name="due_date" type="date" />
            </div>
            <div className="field">
              <label htmlFor="notes">Note</label>
              <input id="notes" name="notes" />
            </div>
            <div className="full">
              <PendingButton pendingLabel="Ajout…">
                <Plus size={16} aria-hidden="true" />
                Ajouter
              </PendingButton>
            </div>
          </form>
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Suivi documentaire</h2>
              <p>Pièces prioritaires en haut de liste</p>
            </div>
          </div>
          {documents.length === 0 ? (
            <EmptyState
              title="Aucun document suivi"
              hint="Ajoute une pièce avec le formulaire ci-contre. Les dossiers des salariés se gèrent dans Social → Dossiers."
              href="/social/dossiers"
              action="Dossiers salariés"
            />
          ) : (
          <div className="table-wrap">
            <table className="data-table compact">
              <thead>
                <tr>
                  <th>Document</th>
                  <th>Catégorie</th>
                  <th>Responsable</th>
                  <th>Échéance</th>
                  <th>État</th>
                  <th aria-label="Actions"></th>
                </tr>
              </thead>
              <tbody>
                {documents.map((document) => (
                  <tr key={document.id}>
                    <td className="strong-cell">{document.title}</td>
                    <td>{categoryLabel(document.category)}</td>
                    <td>{document.owner_name}</td>
                    <td>{formatDate(document.due_date)}</td>
                    <td>
                      <StatusPill value={document.status} />
                    </td>
                    <td className="num">
                      <DeleteButton action={deleteDocument} id={document.id} quoi={`le document « ${document.title} »`} />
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
