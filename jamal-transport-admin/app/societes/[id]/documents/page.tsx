import { notFound } from "next/navigation";
import { Plus } from "lucide-react";
import { createDocument } from "@/app/actions";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { StatusPill, categoryLabel, statusLabel } from "@/components/status-pill";
import { formatDate, formatNumber } from "@/lib/format";
import {
  getCompanyById,
  getDocumentsByCompanyFull,
  getSiteOptionsByCompany,
} from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function CompanyDocumentsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [company, documents, sites] = await Promise.all([getCompanyById(id), getDocumentsByCompanyFull(id), getSiteOptionsByCompany(id)]);
  if (!company) notFound();
  const missing = documents.filter((d) => d.status === "Manquant").length;
  const expiring = documents.filter((d) => d.status === "Expire bientot").length;
  const valid = documents.filter((d) => d.status === "Valide").length;

  return (
    <main className="page">
      <PageHeader eyebrow={company.name} title="Documents" />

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
              <p>Rattache automatiquement a {company.name}</p>
            </div>
          </div>
          <form action={createDocument} className="form-grid">
            <input type="hidden" name="company_id" value={id} />
            <input type="hidden" name="redirect_to" value={`/societes/${id}/documents`} />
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
              <h2>Suivi documentaire</h2>
              <p>Pieces prioritaires en haut — {company.name}</p>
            </div>
          </div>
          {documents.length > 0 ? (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Document</th>
                    <th>Catégorie</th>
                    <th>Responsable</th>
                    <th>Site</th>
                    <th>Échéance</th>
                    <th>État</th>
                  </tr>
                </thead>
                <tbody>
                  {documents.map((document) => (
                    <tr key={document.id}>
                      <td className="strong-cell">{document.title}</td>
                      <td>{categoryLabel(document.category)}</td>
                      <td>{document.owner_name}</td>
                      <td>{document.site_name ?? "Tous"}</td>
                      <td>{formatDate(document.due_date)}</td>
                      <td>
                        <StatusPill value={document.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted" style={{ fontSize: 14 }}>Aucun document pour {company.name}.</p>
          )}
        </div>
      </section>
    </main>
  );
}
