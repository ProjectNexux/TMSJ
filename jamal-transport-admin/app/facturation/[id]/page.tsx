import { financePageGuard } from "@/lib/session";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Ban, BadgeEuro, FileMinus2, Printer, Send } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { StatusPill } from "@/components/status-pill";
import { formatCurrencyExact, formatDate, todayParis } from "@/lib/format";
import { getInvoiceById, getInvoiceFuelSurcharge, invoiceLabel } from "@/lib/invoices";
import { getCashAccounts } from "@/lib/treasury";
import { createCreditNote, markInvoicePaid, updateInvoiceStatus } from "@/app/facturation/actions";
import { PendingButton } from "@/app/facturation/pending-button";

export const dynamic = "force-dynamic";

export default async function InvoiceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await financePageGuard();
  const { id } = await params;
  const invoice = await getInvoiceById(id);
  if (!invoice) notFound();
  const [accounts, fuelSurcharge] = await Promise.all([getCashAccounts(), getInvoiceFuelSurcharge(invoice)]);

  const isDraft = invoice.status === "Brouillon";
  const isCredit = invoice.kind === "avoir";
  const number = invoiceLabel(invoice);
  const title = isCredit ? `Avoir ${number}` : isDraft ? "Brouillon de facture" : `Facture ${number}`;
  // Compte proposé : celui par défaut, sinon le premier (getCashAccounts trie ainsi).
  const defaultAccount = accounts[0]?.id ?? "";
  const canCredit = !isCredit && (invoice.status === "Envoyee" || invoice.status === "Payee") && !invoice.credited_by_invoice_id;

  return (
    <main className="page">
      <div className="no-print">
        <PageHeader eyebrow="Finance" title={title} />
        <p className="panel-actions">
          <Link href="/facturation" className="button secondary">
            <ArrowLeft size={16} aria-hidden="true" />
            Retour aux factures
          </Link>
          <Link href={`/facturation/${invoice.id}/imprimer`} className="button secondary">
            <Printer size={16} aria-hidden="true" />
            Imprimer / PDF
          </Link>
        </p>

        {isDraft ? (
          <div className="panel-actions">
            {/* Émission : numéro + date d'émission + échéance attribués à ce moment. */}
            <form action={updateInvoiceStatus} className="inline-form">
              <input type="hidden" name="id" value={invoice.id} />
              <input type="hidden" name="status" value="Envoyee" />
              <PendingButton pendingLabel="Émission…" confirm="Émettre cette facture ? Elle recevra son numéro définitif et ne pourra plus être modifiée.">
                <Send size={16} aria-hidden="true" />
                Émettre (Envoyée)
              </PendingButton>
            </form>
            <form action={updateInvoiceStatus} className="inline-form">
              <input type="hidden" name="id" value={invoice.id} />
              <input type="hidden" name="status" value="Annulee" />
              <PendingButton className="button secondary" pendingLabel="Annulation…" confirm="Annuler ce brouillon ? Ses tournées et missions redeviendront facturables.">
                <Ban size={16} aria-hidden="true" />
                Annuler le brouillon
              </PendingButton>
            </form>
          </div>
        ) : null}

        {!isCredit && invoice.status === "Envoyee" ? (
          <section className="panel">
            <div className="panel-header">
              <div>
                <h2>Encaisser</h2>
                <p>Marque la facture payée, crée le mouvement en trésorerie et l&apos;écriture Recette — en une seule opération</p>
              </div>
            </div>
            {accounts.length === 0 ? (
              <p className="access-notice">Aucun compte bancaire : crée-en un dans Trésorerie avant d&apos;encaisser.</p>
            ) : (
              <form action={markInvoicePaid} className="inline-form">
                <input type="hidden" name="id" value={invoice.id} />
                <label className="muted-note" htmlFor="paid_on">Date</label>
                <input id="paid_on" name="paid_on" type="date" defaultValue={todayParis()} max={todayParis()} required />
                <label className="muted-note" htmlFor="account_id">Compte</label>
                <select id="account_id" name="account_id" defaultValue={defaultAccount} aria-label="Compte bancaire">
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>{a.name}{a.is_default ? " (par défaut)" : ""}</option>
                  ))}
                </select>
                <PendingButton pendingLabel="Encaissement…">
                  <BadgeEuro size={16} aria-hidden="true" />
                  Encaisser {formatCurrencyExact(invoice.total_ttc)}
                </PendingButton>
              </form>
            )}
          </section>
        ) : null}

        {canCredit ? (
          <form action={createCreditNote} className="inline-form">
            <input type="hidden" name="id" value={invoice.id} />
            <PendingButton
              className="button secondary"
              pendingLabel="Avoir en cours…"
              confirm={`Émettre un avoir annulant la facture ${number} ? La facture passera « Annulée » et ses tournées/missions redeviendront facturables.`}
            >
              <FileMinus2 size={16} aria-hidden="true" />
              Émettre un avoir
            </PendingButton>
          </form>
        ) : null}

        {invoice.status === "Payee" && invoice.paid_at ? (
          <p className="muted-note">Encaissée le {formatDate(invoice.paid_at)}.</p>
        ) : null}
        {invoice.credited_by_invoice_id ? (
          <p className="muted-note">
            Annulée par l&apos;avoir{" "}
            <Link href={`/facturation/${invoice.credited_by_invoice_id}`}>{invoice.related_invoice_number ?? "—"}</Link>.
          </p>
        ) : null}
        {isCredit && invoice.credit_of_invoice_id ? (
          <p className="muted-note">
            Avoir sur la facture{" "}
            <Link href={`/facturation/${invoice.credit_of_invoice_id}`}>{invoice.related_invoice_number ?? "—"}</Link>.
          </p>
        ) : null}
      </div>

      <section className="panel invoice-sheet">
        {isDraft ? <p className="access-notice">BROUILLON — non émise : pas de numéro ni de date d&apos;émission tant qu&apos;elle n&apos;est pas envoyée.</p> : null}
        <div className="invoice-head">
          <div>
            <h2>{invoice.seller_name ?? invoice.company_name}</h2>
            {invoice.seller_legal_form || invoice.seller_capital ? (
              <p>{[invoice.seller_legal_form, invoice.seller_capital ? `capital ${invoice.seller_capital}` : null].filter(Boolean).join(" · ")}</p>
            ) : null}
            {invoice.seller_address ? <p>{invoice.seller_address}</p> : null}
            {invoice.seller_siret ? <p>SIRET {invoice.seller_siret}</p> : null}
            {invoice.seller_rcs ? <p>RCS {invoice.seller_rcs}</p> : null}
            {invoice.seller_vat ? <p>TVA {invoice.seller_vat}</p> : null}
          </div>
          <div className="invoice-meta">
            <h3>{isCredit ? "AVOIR" : "FACTURE"} {number}</h3>
            {isDraft ? <p>Non émise</p> : <p>Émise le {formatDate(invoice.issue_date)}</p>}
            {invoice.due_date && !isCredit ? <p>Échéance {formatDate(invoice.due_date)}</p> : null}
            {invoice.period ? <p>Période {invoice.period}</p> : null}
            <div className="no-print"><StatusPill value={invoice.status} /></div>
          </div>
        </div>

        <div className="invoice-client">
          <span className="muted-note">{isCredit ? "Avoir au bénéfice de" : "Facturé à"}</span>
          <strong>{invoice.client_name ?? "—"}</strong>
          {invoice.client_address ? <p>{invoice.client_address}</p> : null}
          {invoice.client_siret ? <p>SIRET {invoice.client_siret}</p> : null}
          {invoice.client_vat ? <p>TVA {invoice.client_vat}</p> : null}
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
          {fuelSurcharge !== 0 ? (
            <p><span>Dont surcharge gazole indexée (art. L3222-2 C. transports)</span><strong>{formatCurrencyExact(fuelSurcharge)}</strong></p>
          ) : null}
          <p><span>Total HT</span><strong>{formatCurrencyExact(invoice.total_ht)}</strong></p>
          <p><span>TVA {invoice.tva_rate} %</span><strong>{formatCurrencyExact(invoice.total_tva)}</strong></p>
          <p className="invoice-grand"><span>Total TTC</span><strong>{formatCurrencyExact(invoice.total_ttc)}</strong></p>
        </div>

        {invoice.notes ? <p className="invoice-footer">{invoice.notes}</p> : null}
        {invoice.seller_iban && !isCredit ? (
          <p className="invoice-footer">Règlement par virement · IBAN {invoice.seller_iban}</p>
        ) : null}
      </section>
    </main>
  );
}
