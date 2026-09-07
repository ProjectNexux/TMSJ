/**
 * /facturation/[id]/imprimer — facture au format A4, prête à imprimer ou à
 * enregistrer en PDF depuis le navigateur (aucune bibliothèque PDF).
 * Le cadre applicatif (menu, barre) est masqué par app/styles/print.css.
 */

import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { PrintButton } from "@/components/print-button";
import { financePageGuard } from "@/lib/session";
import { getInvoiceById, getInvoiceFuelSurcharge, getInvoiceSettings, invoiceLabel } from "@/lib/invoices";
import { formatCurrencyExact, formatDate } from "@/lib/format";

export const dynamic = "force-dynamic";

/** « 2026-03 » → « mars 2026 ». */
function periodLabel(period: string | null) {
  if (!period) return null;
  const [y, m] = period.split("-").map(Number);
  if (!y || !m) return period;
  return new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric" }).format(new Date(Date.UTC(y, m - 1, 1)));
}

export default async function InvoicePrintPage({ params }: { params: Promise<{ id: string }> }) {
  await financePageGuard();
  const { id } = await params;
  // getInvoiceById lit via scopedSupa : espace + périmètre du compte.
  const invoice = await getInvoiceById(id);
  if (!invoice) notFound();

  // Mentions figées à la génération ; pour les factures antérieures à ces
  // colonnes, repli sur les paramètres actuels de la société.
  const [fuelSurcharge, settingsList] = await Promise.all([getInvoiceFuelSurcharge(invoice), getInvoiceSettings()]);
  const settings = settingsList.find((x) => x.company_id === invoice.company_id) ?? null;
  const legalForm = invoice.seller_legal_form ?? settings?.legal_form ?? null;
  const capital = invoice.seller_capital ?? settings?.capital ?? null;
  const rcs = invoice.seller_rcs ?? settings?.rcs ?? null;
  const vatRegime = invoice.seller_vat_regime ?? settings?.vat_regime ?? "encaissements";

  const noVat = !invoice.tva_rate || invoice.tva_rate === 0;
  const isDraft = invoice.status === "Brouillon";
  const isCredit = invoice.kind === "avoir";
  const watermark = isDraft ? "Brouillon" : invoice.status === "Annulee" ? "Annulée" : null;
  const period = periodLabel(invoice.period);
  const sellerName = invoice.seller_name ?? invoice.company_name;
  const number = invoiceLabel(invoice);
  const docTitle = isCredit ? "Avoir" : "Facture";

  return (
    <main className="page">
      <div className="print-toolbar print-hide">
        <Link href={`/facturation/${invoice.id}`} className="button secondary">
          <ArrowLeft size={16} aria-hidden="true" />
          Retour à la facture
        </Link>
        <PrintButton label="Imprimer / Enregistrer en PDF" />
        <p className="muted-note">
          Aucun PDF n'est généré côté serveur : dans la fenêtre d'impression, choisissez « Enregistrer au format PDF »
          comme destination pour obtenir le fichier.
        </p>
      </div>

      <article className="invoice-sheet invoice-a4" aria-label={`${docTitle} ${number}`}>
        {watermark ? <div className="invoice-watermark" aria-hidden="true">{watermark}</div> : null}
        {isDraft ? (
          <p className="invoice-draft-banner">BROUILLON — non émise : ce document n&apos;a pas de numéro ni de valeur de facture.</p>
        ) : null}

        <header className="invoice-head">
          <div className="invoice-seller">
            <h2>{sellerName}</h2>
            {legalForm || capital ? <p>{[legalForm, capital ? `au capital de ${capital}` : null].filter(Boolean).join(" ")}</p> : null}
            {invoice.seller_address ? <p>{invoice.seller_address}</p> : null}
            {invoice.seller_siret ? <p>SIRET {invoice.seller_siret}</p> : null}
            {rcs ? <p>RCS {rcs}</p> : null}
            {invoice.seller_vat ? <p>N° TVA {invoice.seller_vat}</p> : null}
          </div>
          <div className="invoice-meta">
            <h1 className="invoice-title">{docTitle}</h1>
            <p className="invoice-number">{isDraft ? "Brouillon — sans numéro" : `N° ${number}`}</p>
            <p>{isDraft ? "Non émise" : `Émise le ${formatDate(invoice.issue_date)}`}</p>
            {isCredit && invoice.related_invoice_number ? <p>Annule la facture n° {invoice.related_invoice_number}</p> : null}
            {invoice.credited_by_invoice_id && invoice.related_invoice_number ? <p>Annulée par l&apos;avoir n° {invoice.related_invoice_number}</p> : null}
          </div>
        </header>

        <section className="invoice-parties">
          <div className="invoice-client">
            <span className="invoice-label">{isCredit ? "Au bénéfice de" : "Facturé à"}</span>
            <strong>{invoice.client_name ?? "—"}</strong>
            {invoice.client_address ? <p>{invoice.client_address}</p> : null}
            {invoice.client_siret ? <p>SIRET {invoice.client_siret}</p> : null}
            {invoice.client_vat ? <p>N° TVA {invoice.client_vat}</p> : null}
          </div>
          <div className="invoice-dates">
            <span className="invoice-label">Références</span>
            <table>
              <tbody>
                <tr><td>Date d'émission</td><td>{isDraft ? "—" : formatDate(invoice.issue_date)}</td></tr>
                {isCredit ? null : (
                  <tr><td>Date d'échéance</td><td>{isDraft ? "—" : invoice.due_date ? formatDate(invoice.due_date) : "À réception"}</td></tr>
                )}
                {period ? <tr><td>Période de prestation</td><td>{period}</td></tr> : null}
                <tr><td>Nombre de lignes</td><td>{invoice.lines.length}</td></tr>
              </tbody>
            </table>
          </div>
        </section>

        <table className="invoice-lines">
          <thead>
            <tr>
              <th>Désignation</th>
              <th className="num">Quantité</th>
              <th className="num">Prix unitaire HT</th>
              <th className="num">Total HT</th>
            </tr>
          </thead>
          <tbody>
            {invoice.lines.length === 0 ? (
              <tr><td colSpan={4}>Aucune ligne</td></tr>
            ) : (
              invoice.lines.map((line) => (
                <tr key={line.id}>
                  <td>{line.label}</td>
                  <td className="num">{line.quantity}</td>
                  <td className="num">{formatCurrencyExact(line.unit_price)}</td>
                  <td className="num">{formatCurrencyExact(line.total_ht)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>

        <table className="invoice-totals">
          <tbody>
            {fuelSurcharge !== 0 ? (
              // Mention obligatoire : part de la surcharge gazole indexée (art. L3222-2 C. transports), déjà comprise dans le HT.
              <tr><td>Dont surcharge gazole indexée (art. L3222-2 C. transports)</td><td>{formatCurrencyExact(fuelSurcharge)}</td></tr>
            ) : null}
            <tr><td>Total HT</td><td>{formatCurrencyExact(invoice.total_ht)}</td></tr>
            <tr>
              <td>{noVat ? "TVA" : `TVA ${invoice.tva_rate} %`}</td>
              <td>{noVat ? "Non applicable" : formatCurrencyExact(invoice.total_tva)}</td>
            </tr>
            <tr className="invoice-grand"><td>Total TTC</td><td>{formatCurrencyExact(invoice.total_ttc)}</td></tr>
          </tbody>
        </table>

        {isCredit ? (
          <section className="invoice-payment">
            <p><strong>Avoir</strong> à déduire de votre prochain règlement, ou remboursé par virement.</p>
          </section>
        ) : (
          <section className="invoice-payment">
            <p>
              <strong>Règlement par virement bancaire</strong>
              {invoice.due_date && !isDraft ? ` avant le ${formatDate(invoice.due_date)}` : " à réception de la facture"}.
            </p>
            {invoice.seller_iban ? <p>IBAN : {invoice.seller_iban}</p> : null}
            {!isDraft ? <p>Merci d'indiquer le numéro de facture {number} en référence du virement.</p> : null}
          </section>
        )}

        {invoice.notes ? <p className="invoice-notes">{invoice.notes}</p> : null}

        <footer className="invoice-legal">
          {noVat ? (
            <p>TVA non applicable, article 293 B du Code général des impôts.</p>
          ) : (
            <p>{vatRegime === "debits" ? "TVA acquittée sur les débits." : "TVA acquittée sur les encaissements."}</p>
          )}
          <p>
            En cas de retard de paiement, une pénalité de retard calculée sur la base de trois fois le taux d'intérêt légal
            est exigible dès le lendemain de la date d'échéance, sans qu'un rappel soit nécessaire, ainsi qu'une indemnité
            forfaitaire pour frais de recouvrement de 40 € (articles L441-10 et D441-5 du Code de commerce).
          </p>
          <p>Pas d'escompte pour paiement anticipé.</p>
          <p>
            {sellerName}
            {legalForm ? ` · ${legalForm}` : ""}
            {capital ? ` au capital de ${capital}` : ""}
            {rcs ? ` · RCS ${rcs}` : ""}
            {invoice.seller_siret ? ` · SIRET ${invoice.seller_siret}` : ""}
            {invoice.seller_vat ? ` · TVA ${invoice.seller_vat}` : ""}
            {invoice.seller_address ? ` · ${invoice.seller_address}` : ""}
          </p>
        </footer>
      </article>
    </main>
  );
}
