import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { StatusPill } from "@/components/status-pill";
import { formatCurrencyExact, formatDate } from "@/lib/format";
import { getInvoiceById } from "@/lib/invoices";
import { PrintButton } from "./print-button";

export const dynamic = "force-dynamic";

export default async function InvoiceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const invoice = await getInvoiceById(id);
  if (!invoice) notFound();

  return (
    <main className="page">
      <div className="no-print">
        <PageHeader eyebrow="Finance" title={`Facture ${invoice.invoice_number}`} />
        <p>
          <Link href="/facturation" className="button secondary">
            <ArrowLeft size={16} aria-hidden="true" />
            Retour aux factures
          </Link>{" "}
          <PrintButton />
        </p>
      </div>

      <section className="panel invoice-sheet">
        <div className="invoice-head">
          <div>
            <h2>{invoice.seller_name ?? invoice.company_name}</h2>
            {invoice.seller_address ? <p>{invoice.seller_address}</p> : null}
            {invoice.seller_siret ? <p>SIRET {invoice.seller_siret}</p> : null}
            {invoice.seller_vat ? <p>TVA {invoice.seller_vat}</p> : null}
          </div>
          <div className="invoice-meta">
            <h3>FACTURE {invoice.invoice_number}</h3>
            <p>Émise le {formatDate(invoice.issue_date)}</p>
            {invoice.due_date ? <p>Échéance {formatDate(invoice.due_date)}</p> : null}
            {invoice.period ? <p>Période {invoice.period}</p> : null}
            <div className="no-print"><StatusPill value={invoice.status} /></div>
          </div>
        </div>

        <div className="invoice-client">
          <span className="muted-note">Facturé à</span>
          <strong>{invoice.client_name ?? "—"}</strong>
          {invoice.client_address ? <p>{invoice.client_address}</p> : null}
          {invoice.client_siret ? <p>SIRET {invoice.client_siret}</p> : null}
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Désignation</th>
                <th>Qté</th>
                <th>PU HT</th>
                <th>Total HT</th>
              </tr>
            </thead>
            <tbody>
              {invoice.lines.map((line) => (
                <tr key={line.id}>
                  <td>{line.label}</td>
                  <td>{line.quantity}</td>
                  <td>{formatCurrencyExact(line.unit_price)}</td>
                  <td>{formatCurrencyExact(line.total_ht)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="invoice-totals">
          <p><span>Total HT</span><strong>{formatCurrencyExact(invoice.total_ht)}</strong></p>
          <p><span>TVA {invoice.tva_rate} %</span><strong>{formatCurrencyExact(invoice.total_tva)}</strong></p>
          <p className="invoice-grand"><span>Total TTC</span><strong>{formatCurrencyExact(invoice.total_ttc)}</strong></p>
        </div>

        {invoice.seller_iban ? (
          <p className="invoice-footer">Règlement par virement · IBAN {invoice.seller_iban}</p>
        ) : null}
      </section>
    </main>
  );
}
