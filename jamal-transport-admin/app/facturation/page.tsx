import Link from "next/link";
import { FileCog, FilePlus2 } from "lucide-react";
import { updateInvoiceStatus } from "@/app/facturation/actions";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { StatusPill } from "@/components/status-pill";
import { formatCurrency, formatDate, formatNumber } from "@/lib/format";
import { getInvoices, invoiceTotals } from "@/lib/invoices";

export const dynamic = "force-dynamic";

export default async function InvoicesPage() {
  const invoices = await getInvoices();
  const totals = invoiceTotals(invoices);

  return (
    <main className="page">
      <PageHeader eyebrow="Finance" title="Facturation" />

      <section className="stat-grid" aria-label="Indicateurs facturation">
        <StatCard label="Factures" value={formatNumber(totals.count)} detail={`${formatCurrency(totals.total_ttc)} TTC au total`} tone="blue" />
        <StatCard label="Encaissé" value={formatCurrency(totals.paid_ttc)} detail="Factures payées" tone="green" />
        <StatCard label="En attente" value={formatCurrency(totals.pending_ttc)} detail="Factures envoyées" tone="orange" />
        <StatCard label="Brouillons" value={formatNumber(totals.drafts)} detail="À finaliser et envoyer" tone="red" />
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Factures</h2>
            <p>Générées depuis la préfacturation — statut Payée = encaissement en trésorerie + écriture comptable</p>
          </div>
          <div className="panel-actions">
            <Link href="/facturation/prefacturation" className="button">
              <FilePlus2 size={16} aria-hidden="true" />
              Préfacturation
            </Link>
            <Link href="/facturation/parametres" className="button secondary">
              <FileCog size={16} aria-hidden="true" />
              Paramètres
            </Link>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Numéro</th>
                <th>Client</th>
                <th>Société</th>
                <th>Émise le</th>
                <th>Échéance</th>
                <th>HT</th>
                <th>TTC</th>
                <th>État</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {invoices.length === 0 ? (
                <tr>
                  <td colSpan={9}>
                    Aucune facture — passe par la <Link href="/facturation/prefacturation">préfacturation</Link> pour
                    générer les premières depuis les tournées terminées.
                  </td>
                </tr>
              ) : (
                invoices.map((invoice) => (
                  <tr key={invoice.id}>
                    <td className="strong-cell">
                      <Link href={`/facturation/${invoice.id}`}>{invoice.invoice_number}</Link>
                      {invoice.period ? <div className="muted-note">Période {invoice.period}</div> : null}
                    </td>
                    <td>{invoice.client_name ?? "—"}</td>
                    <td>{invoice.company_name}</td>
                    <td>{formatDate(invoice.issue_date)}</td>
                    <td>{formatDate(invoice.due_date)}</td>
                    <td>{formatCurrency(invoice.total_ht)}</td>
                    <td className="strong-cell">{formatCurrency(invoice.total_ttc)}</td>
                    <td><StatusPill value={invoice.status} /></td>
                    <td>
                      <form action={updateInvoiceStatus} className="inline-form">
                        <input type="hidden" name="id" value={invoice.id} />
                        <select name="status" defaultValue={invoice.status} aria-label="Statut">
                          <option>Brouillon</option>
                          <option>Envoyee</option>
                          <option>Payee</option>
                          <option>Annulee</option>
                        </select>
                        <button className="button ghost" type="submit">OK</button>
                      </form>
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
