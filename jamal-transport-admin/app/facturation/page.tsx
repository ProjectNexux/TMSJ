import { financePageGuard } from "@/lib/session";
import Link from "next/link";
import { FileCog, FilePlus2 } from "lucide-react";
import { updateInvoiceStatus } from "@/app/facturation/actions";
import { PendingButton } from "@/app/facturation/pending-button";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { StatusPill } from "@/components/status-pill";
import { formatCurrency, formatDate, formatNumber } from "@/lib/format";
import { getInvoices, invoiceLabel, invoiceTotals } from "@/lib/invoices";

export const dynamic = "force-dynamic";

export default async function InvoicesPage() {
  await financePageGuard();
  const invoices = await getInvoices();
  const totals = invoiceTotals(invoices);

  return (
    <main className="page">
      <PageHeader eyebrow="Finance" title="Facturation" />

      <section className="stat-grid" aria-label="Indicateurs facturation">
        <StatCard label="Factures" value={formatNumber(totals.count)} detail={`${formatCurrency(totals.invoiced_ttc)} TTC facturé (hors brouillons, avoirs déduits)`} tone="blue" />
        <StatCard label="Encaissé" value={formatCurrency(totals.paid_ttc)} detail="Factures payées" tone="green" />
        <StatCard label="En attente" value={formatCurrency(totals.pending_ttc)} detail="Factures envoyées non encaissées" tone="orange" />
        <StatCard label="Brouillons" value={formatNumber(totals.drafts)} detail={totals.credit_notes > 0 ? `À émettre · ${formatNumber(totals.credit_notes)} avoir(s)` : "À vérifier puis émettre"} tone="red" />
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Factures</h2>
            <p>12 derniers mois — brouillon (sans numéro) → émise → encaissée ; une facture émise ne s&apos;annule que par avoir</p>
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
          <table className="data-table table-cards">
            <thead>
              <tr>
                <th>Numéro</th>
                <th>Client</th>
                <th>Société</th>
                <th>Émise le</th>
                <th>Échéance</th>
                <th className="num">HT</th>
                <th className="num">TTC</th>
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
                invoices.map((invoice) => {
                  const isDraft = invoice.status === "Brouillon";
                  const isCredit = invoice.kind === "avoir";
                  return (
                    <tr key={invoice.id}>
                      <td className="strong-cell" data-label="Numéro">
                        <Link href={`/facturation/${invoice.id}`}>
                          {isCredit ? "Avoir " : ""}
                          {invoiceLabel(invoice)}
                        </Link>
                        {invoice.period ? <div className="muted-note">Période {invoice.period}</div> : null}
                      </td>
                      <td data-label="Client">{invoice.client_name ?? "—"}</td>
                      <td data-label="Société">{invoice.company_name}</td>
                      <td className="muted-note" data-label="Émise le">{isDraft ? <span className="muted-note">Non émise</span> : formatDate(invoice.issue_date)}</td>
                      <td data-label="Échéance">{isDraft || isCredit ? "—" : formatDate(invoice.due_date)}</td>
                      <td className="num" data-label="HT">{formatCurrency(invoice.total_ht)}</td>
                      <td className="strong-cell num" data-label="TTC">{formatCurrency(invoice.total_ttc)}</td>
                      <td data-label="État"><StatusPill value={invoice.status} /></td>
                      <td data-label="">
                        {isDraft && !isCredit ? (
                          <form action={updateInvoiceStatus} className="inline-form">
                            <input type="hidden" name="id" value={invoice.id} />
                            <select name="status" defaultValue="Envoyee" aria-label="Statut">
                              <option value="Envoyee">Émettre (Envoyée)</option>
                              <option value="Annulee">Annuler le brouillon</option>
                            </select>
                            <PendingButton className="button ghost" pendingLabel="…">OK</PendingButton>
                          </form>
                        ) : (
                          <Link href={`/facturation/${invoice.id}`} className="muted-note">
                            {invoice.status === "Envoyee" && !isCredit
                              ? "Encaisser / avoir"
                              : invoice.status === "Payee"
                                ? "Payée — clôturée"
                                : invoice.status === "Annulee"
                                  ? (invoice.credited_by_invoice_id ? "Annulée par avoir" : "Annulée")
                                  : "Voir"}
                          </Link>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
