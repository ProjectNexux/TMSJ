import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { formatCurrency, formatNumber } from "@/lib/format";
import { getCompanies, getTotals } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function CompaniesPage() {
  const totals = await getTotals();
  const companies = await getCompanies();

  return (
    <main className="page">
      <PageHeader eyebrow="Structure juridique" title="Societes" />

      <section className="stat-grid">
        <StatCard label="Societes" value={formatNumber(totals.companies)} tone="blue" />
        <StatCard label="Sites rattaches" value={formatNumber(totals.sites)} tone="green" />
        <StatCard label="Recettes" value={formatCurrency(totals.revenue)} tone="orange" />
        <StatCard label="Depenses" value={formatCurrency(totals.expenses)} tone="red" />
      </section>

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
                <span>Tournees / mois</span>
                <strong>{formatNumber(company.monthly_routes)}</strong>
              </div>
              <div className="metric-row">
                <span>Vehicules</span>
                <strong>{formatNumber(company.vehicles)}</strong>
              </div>
              <div className="metric-row">
                <span>Salaries</span>
                <strong>{formatNumber(company.employees)}</strong>
              </div>
              <div className="metric-row">
                <span>Solde</span>
                <strong>{formatCurrency(company.revenue - company.expenses)}</strong>
              </div>
            </div>
          </article>
        ))}
      </section>
    </main>
  );
}
