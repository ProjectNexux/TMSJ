import Link from "next/link";
import { ArrowLeft, FileCheck2 } from "lucide-react";
import { generateInvoiceAction } from "@/app/facturation/actions";
import { PageHeader } from "@/components/page-header";
import { currentPeriod, formatCurrency, formatCurrencyExact, formatDate, formatNumber } from "@/lib/format";
import { getBillableTournees } from "@/lib/invoices";

export const dynamic = "force-dynamic";

export default async function PrefacturationPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string }>;
}) {
  const { period: raw } = await searchParams;
  const period = raw && /^\d{4}-\d{2}$/.test(raw) ? raw : currentPeriod();
  const { groups, without_client } = await getBillableTournees(period);
  const totalHt = groups.reduce((sum, g) => sum + g.total_ht, 0);
  const totalTournees = groups.reduce((sum, g) => sum + g.tournees.length, 0);

  return (
    <main className="page">
      <PageHeader eyebrow="Finance" title="Préfacturation" />
      <p>
        <Link href="/facturation" className="button secondary">
          <ArrowLeft size={16} aria-hidden="true" />
          Retour aux factures
        </Link>
      </p>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Tournées terminées à facturer — {period}</h2>
            <p>Regroupées par client · une facture générée = une ligne par tournée, tournées marquées facturées</p>
          </div>
          <form method="get" className="inline-form">
            <input type="month" name="period" defaultValue={period} aria-label="Période" />
            <button className="button ghost" type="submit">Changer</button>
          </form>
        </div>

        <section className="stat-grid">
          <article className="stat-card"><span>Clients à facturer</span><strong>{formatNumber(groups.length)}</strong></article>
          <article className="stat-card"><span>Tournées facturables</span><strong>{formatNumber(totalTournees)}</strong></article>
          <article className="stat-card"><span>Total HT</span><strong>{formatCurrencyExact(totalHt)}</strong></article>
          <article className="stat-card"><span>Sans client (non facturables)</span><strong>{formatNumber(without_client)}</strong></article>
        </section>

        {groups.length === 0 ? (
          <p className="muted-note">
            Rien à facturer sur cette période. Une tournée est facturable quand elle est <b>Terminée</b>, rattachée à
            un <b>client</b>, et pas encore facturée. (Astuce : le client d'une tournée vient de ses missions — ou
            sera bientôt sélectionnable directement.)
          </p>
        ) : (
          groups.map((group) => (
            <div className="panel inner-panel" key={group.client_id}>
              <div className="panel-header">
                <div>
                  <h2>{group.client_name}</h2>
                  <p>{group.tournees.length} tournée(s) · {formatCurrencyExact(group.total_ht)} HT</p>
                </div>
                <form action={generateInvoiceAction}>
                  <input type="hidden" name="period" value={period} />
                  <input type="hidden" name="client_id" value={group.client_id} />
                  <button className="button" type="submit">
                    <FileCheck2 size={16} aria-hidden="true" />
                    Générer la facture
                  </button>
                </form>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr><th>Référence</th><th>Tournée</th><th>Date</th><th>Revenu HT</th></tr>
                  </thead>
                  <tbody>
                    {group.tournees.map((t) => (
                      <tr key={t.id}>
                        <td className="strong-cell">{t.reference}</td>
                        <td>{t.name}</td>
                        <td>{formatDate(t.scheduled_date)}</td>
                        <td>{formatCurrencyExact(t.revenue_ht)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))
        )}
      </section>
    </main>
  );
}
