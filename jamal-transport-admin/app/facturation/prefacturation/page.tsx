import { financePageGuard } from "@/lib/session";
import Link from "next/link";
import { ArrowLeft, FileCheck2 } from "lucide-react";
import { generateInvoiceAction } from "@/app/facturation/actions";
import { PageHeader } from "@/components/page-header";
import { currentPeriod, formatCurrency, formatCurrencyExact, formatDate, formatNumber } from "@/lib/format";
import { getBillableTournees } from "@/lib/invoices";
import { PendingButton } from "@/app/facturation/pending-button";

export const dynamic = "force-dynamic";

export default async function PrefacturationPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string }>;
}) {
  await financePageGuard();
  const { period: raw } = await searchParams;
  const period = raw && /^\d{4}-\d{2}$/.test(raw) ? raw : currentPeriod();
  const { groups, without_client, truncated } = await getBillableTournees(period);
  const totalHt = groups.reduce((sum, g) => sum + g.total_ht, 0);
  const totalTournees = groups.reduce((sum, g) => sum + g.tournees.length, 0);
  const totalMissions = groups.reduce((sum, g) => sum + g.missions.length, 0);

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
            <h2>Tournées terminées et missions livrées à facturer — {period}</h2>
            <p>Regroupées par client et société · une facture générée = une ligne par tournée (ou par mission pour une tournée facturée aux missions) et par mission hors tournée · le brouillon est numéroté à l&apos;émission</p>
          </div>
          <form method="get" className="inline-form">
            <input type="month" name="period" defaultValue={period} aria-label="Période" />
            <button className="button ghost" type="submit">Changer</button>
          </form>
        </div>

        <section className="stat-grid">
          <article className="stat-card"><span>Clients à facturer</span><strong>{formatNumber(groups.length)}</strong></article>
          <article className="stat-card"><span>Tournées facturables</span><strong>{formatNumber(totalTournees)}</strong></article>
          <article className="stat-card"><span>Missions hors tournée</span><strong>{formatNumber(totalMissions)}</strong></article>
          <article className="stat-card"><span>Total HT</span><strong>{formatCurrencyExact(totalHt)}</strong></article>
          <article className="stat-card"><span>Sans client (non facturables)</span><strong>{formatNumber(without_client)}</strong></article>
        </section>

        {truncated ? (
          <p className="access-notice">
            Période très chargée : seuls les premiers éléments sont affichés ici. Génère les factures client par client —
            chaque facture reprend bien la totalité des tournées du client concerné.
          </p>
        ) : null}

        {groups.length === 0 ? (
          <p className="muted-note">
            Rien à facturer sur cette période. Une tournée est facturable quand elle est <b>Terminée</b>, rattachée à
            un <b>client</b>, et pas encore facturée. (Astuce : le client d'une tournée vient de ses missions — ou
            sera bientôt sélectionnable directement.)
          </p>
        ) : (
          groups.map((group) => (
            <div className="panel inner-panel" key={`${group.client_id}::${group.company_id}`}>
              <div className="panel-header">
                <div>
                  <h2>{group.client_name}</h2>
                  <p>
                    {group.tournees.length} tournée(s)
                    {group.missions.length > 0 ? ` · ${group.missions.length} mission(s) hors tournée` : ""} ·{" "}
                    {formatCurrencyExact(group.total_ht)} HT
                  </p>
                </div>
                <form action={generateInvoiceAction}>
                  <input type="hidden" name="period" value={period} />
                  <input type="hidden" name="client_id" value={group.client_id} />
                  <input type="hidden" name="company_id" value={group.company_id} />
                  {/* Désactivé pendant la génération : un double clic ne fait qu'une facture (et la base le garantit aussi). */}
                  <PendingButton pendingLabel="Génération…">
                    <FileCheck2 size={16} aria-hidden="true" />
                    Générer la facture
                  </PendingButton>
                </form>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr><th>Référence</th><th>Tournée / mission</th><th>Date</th><th>Revenu HT</th></tr>
                  </thead>
                  <tbody>
                    {group.tournees.map((t) => (
                      <tr key={t.id}>
                        <td className="strong-cell">{t.reference}</td>
                        <td>
                          {t.name}
                          {t.billing_mode === "missions" ? (
                            // Tournée facturée aux missions : la facture détaillera une ligne par mission (+ surcharge gazole)
                            <div className="muted-note">
                              Aux missions · {t.missions.length} mission(s) livrée(s)
                              {t.surcharge_fuel > 0 ? ` · surcharge gazole ${formatCurrencyExact(t.surcharge_fuel)}` : ""}
                              {t.missions.length === 0 ? " — aucune mission livrée : rien à facturer" : ""}
                            </div>
                          ) : null}
                        </td>
                        <td>{formatDate(t.scheduled_date)}</td>
                        <td>{formatCurrencyExact(t.revenue_ht)}</td>
                      </tr>
                    ))}
                    {group.missions.map((m) => (
                      <tr key={m.id}>
                        <td className="strong-cell">{m.reference}</td>
                        <td>Mission hors tournée · {m.label}</td>
                        <td>{formatDate(m.scheduled_date)}</td>
                        <td>{formatCurrencyExact(m.revenue_ht)}</td>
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
