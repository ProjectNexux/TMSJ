import { DeleteButton } from "@/components/delete-button";
import Link from "next/link";
import { ArrowLeft, Upload } from "lucide-react";
import { deleteEmployeeDocument, uploadEmployeeDocument } from "@/app/actions";
import { PageHeader } from "@/components/page-header";
import { StatusPill, categoryLabel } from "@/components/status-pill";
import { formatDate, formatNumber } from "@/lib/format";
import { getEmployees } from "@/lib/queries";
import { modulePageGuard } from "@/lib/session";
import { docAlerts, EMPLOYEE_DOC_CATEGORIES, getEmployeeDocuments } from "@/lib/employee-docs";

export const dynamic = "force-dynamic";

export default async function EmployeeDocsPage() {
  await modulePageGuard("social");
  const docs = await getEmployeeDocuments();
  const employees = await getEmployees(300);
  const alerts = docAlerts(docs);

  return (
    <main className="page">
      <PageHeader eyebrow="RH & social" title="Dossiers salariés" />
      <p>
        <Link href="/social" className="button secondary">
          <ArrowLeft size={16} aria-hidden="true" />
          Retour au social
        </Link>
      </p>

      <section className="stat-grid">
        <article className="stat-card"><span>Pièces au dossier</span><strong>{formatNumber(alerts.total)}</strong></article>
        <article className="stat-card"><span>Expirent sous 30 j</span><strong>{formatNumber(alerts.expiring)}</strong></article>
        <article className="stat-card"><span>Expirées</span><strong>{formatNumber(alerts.expired)}</strong></article>
        <article className="stat-card"><span>Salariés</span><strong>{formatNumber(employees.length)}</strong></article>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Ajouter une pièce</h2>
            <p>Permis, FIMO/FCO, carte conducteur, visite médicale… — stockage privé, lien de téléchargement sécurisé</p>
          </div>
        </div>
        <form action={uploadEmployeeDocument} className="form-grid">
          <div className="field">
            <label htmlFor="d_employee">Salarié</label>
            <select id="d_employee" name="employee_id" required>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>{e.first_name} {e.last_name} — {e.site_name}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="d_category">Catégorie</label>
            <select id="d_category" name="category" defaultValue="Permis B">
              {EMPLOYEE_DOC_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="d_file">Fichier (10 Mo max)</label>
            <input id="d_file" name="file" type="file" required />
          </div>
          <div className="field">
            <label htmlFor="d_expires">Date d'expiration (si applicable)</label>
            <input id="d_expires" name="expires_on" type="date" />
          </div>
          <div className="field">
            <label htmlFor="d_notes">Note</label>
            <input id="d_notes" name="notes" />
          </div>
          <div className="full">
            <button className="button" type="submit"><Upload size={16} aria-hidden="true" />Ajouter au dossier</button>
          </div>
        </form>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Toutes les pièces</h2>
            <p>Rouge = expirée (le salarié ne devrait plus rouler si la pièce est obligatoire), orange = à renouveler</p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr><th>Salarié</th><th>Site</th><th>Catégorie</th><th>Fichier</th><th>Expiré le</th><th>État</th><th></th></tr>
            </thead>
            <tbody>
              {docs.length === 0 ? (
                <tr><td colSpan={7}>Aucune pièce — ajoute la première ci-dessus</td></tr>
              ) : (
                docs.map((doc) => (
                  <tr key={doc.id}>
                    <td className="strong-cell">{doc.employee_name}</td>
                    <td>{doc.site_name}</td>
                    <td>{categoryLabel(doc.category)}</td>
                    <td>
                      {doc.download_url ? (
                        <a href={doc.download_url} target="_blank" rel="noreferrer">{doc.file_name}</a>
                      ) : (
                        doc.file_name
                      )}
                    </td>
                    <td>{doc.expires_on ? formatDate(doc.expires_on) : "—"}</td>
                    <td><StatusPill value={doc.expiry_status === "Expire" ? "Manquant" : doc.expiry_status} /></td>
                    <td>
                      <DeleteButton
                        action={deleteEmployeeDocument}
                        id={doc.id}
                        quoi={`la pièce « ${categoryLabel(doc.category)} » de ${doc.employee_name}`}
                      />
                    </td>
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
