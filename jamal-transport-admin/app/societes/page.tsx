import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { EmptyState } from "@/components/empty-state";
import { formatCurrency, formatNumber, pct } from "@/lib/format";
import { getCompanies, getTotals } from "@/lib/queries";
import { modulePageGuard } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function CompaniesPage() {
  // Écran du module Exploitation : refusé si le module n'est pas activé.
  await modulePageGuard("exploitation");
  // Un gérant de société ne voit que la sienne (périmètre appliqué par getCompanies).
  const [totals, companies] = await Promise.all([getTotals(), getCompanies()]);

  return (
    <main className="page">
      <PageHeader eyebrow="Structure juridique" title="Sociétés" />

      <section className="stat-grid">
        <StatCard label="Sociétés" value={formatNumber(totals.companies)} tone="blue" />
        <StatCard label="Sites rattaches" value={formatNumber(totals.sites)} tone="green" />
        <StatCard label="Recettes" value={formatCurrency(totals.revenue)} detail={`Grand livre ${totals.period}`} tone="orange" />
        <StatCard label="Dépenses" value={formatCurrency(totals.expenses)} detail={`Grand livre ${totals.period}`} tone="red" />
      </section>

      {companies.length === 0 ? (
        <EmptyState
          title="Aucune société visible"
          hint="Ton compte n'est rattaché à aucune société : demande au gérant du groupe de vérifier ton périmètre."
        />
      ) : null}
      <section className="grid-3">
        {companies.map((company) => (
          <article className="panel" key={company.id}>
            <div className="panel-header">
              <div>
                <h2>
                  <span className="company-dot" style={{ backgroundColor: company.color }} />
                  {company.name}
                </h2>
                <p>{company.notes}</p>
              </div>
            </div>
            <div className="metric-list">
              <div className="metric-row">
                <span>Sites</span>
                <strong>{formatNumber(company.site_count)}</strong>
              </div>
              <div className="metric-row">
                <span>Tournees ({company.period})</span>
                <strong>{formatNumber(company.monthly_routes)}</strong>
              </div>
              <div className="metric-row">
                <span>Réalisées</span>
                <strong>{formatNumber(company.completed_routes)}</strong>
              </div>
              <div className="metric-row">
                <span>Taux de réalisation</span>
                <strong>{company.completion_pct === null ? "—" : pct(company.completion_pct)}</strong>
              </div>
              <div className="metric-row">
                <span>Véhicules</span>
                <strong>{formatNumber(company.vehicles)}</strong>
              </div>
              <div className="metric-row">
                <span>Salariés</span>
                <strong>{formatNumber(company.employees)}</strong>
              </div>
              <div className="metric-row">
                <span>Solde ({company.period})</span>
                <strong>{formatCurrency(company.revenue - company.expenses)}</strong>
              </div>
            </div>
          </article>
        ))}
      </section>
    </main>
  );
}
