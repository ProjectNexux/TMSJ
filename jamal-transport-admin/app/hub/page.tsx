import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { formatCurrency, formatNumber } from "@/lib/format";
import { getCompanies, getTotals } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function HubPage() {
  const totals = await getTotals();
  const companies = await getCompanies();
  const margin = totals.revenue - totals.expenses;

  return (
    <main className="page">
      <PageHeader eyebrow="Groupe Jamal Transport" title="Hub des societes" />

      <section className="stat-grid" aria-label="Indicateurs groupe consolides">
        <StatCard
          label="Societes"
          value={formatNumber(totals.companies)}
          detail="Entites juridiques"
          tone="blue"
        />
        <StatCard
          label="Sites actifs"
          value={formatNumber(totals.sites)}
          detail="Zones d'exploitation"
          tone="green"
        />
        <StatCard
          label="Vehicules"
          value={formatNumber(totals.vehicles)}
          detail="Flotte totale"
          tone="orange"
        />
        <StatCard
          label="Salaries"
          value={formatNumber(totals.employees)}
          detail="Effectif consolide"
          tone="red"
        />
      </section>

      <div className="panel">
        <div className="panel-header">
          <div>
            <h2>Bilan financier groupe</h2>
            <p>Consolide toutes societes — periode 2026-06</p>
          </div>
        </div>
        <div className="hub-financials">
          <div className="hub-financial-item hub-financial-recette">
            <span>Recettes</span>
            <strong>{formatCurrency(totals.revenue)}</strong>
          </div>
          <div className="hub-financial-item hub-financial-depense">
            <span>Depenses</span>
            <strong>{formatCurrency(totals.expenses)}</strong>
          </div>
          <div className={`hub-financial-item ${margin >= 0 ? "hub-financial-solde-pos" : "hub-financial-solde-neg"}`}>
            <span>Solde net</span>
            <strong style={{ color: margin >= 0 ? "var(--green)" : "var(--red)" }}>
              {formatCurrency(margin)}
            </strong>
          </div>
        </div>
      </div>

      <section>
        <h2 style={{ marginBottom: "16px" }}>Societes du groupe</h2>
        <div className="grid-3">
          {companies.map((company) => {
            const solde = company.revenue - company.expenses;
            return (
              <article
                className="hub-company-card"
                key={company.id}
                style={{ "--company-color": company.color } as React.CSSProperties}
              >
                <div className="hub-card-accent" />
                <div className="hub-card-header">
                  <span
                    className="company-dot"
                    style={{ backgroundColor: company.color, width: 14, height: 14, flexShrink: 0 }}
                  />
                  <div>
                    <h3>{company.name}</h3>
                    {company.notes ? <p className="muted" style={{ fontSize: 13, marginTop: 3 }}>{company.notes}</p> : null}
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
                    <strong style={{ color: solde >= 0 ? "var(--green)" : "var(--red)" }}>
                      {formatCurrency(solde)}
                    </strong>
                  </div>
                </div>
                <Link href={`/societes/${company.id}`} className="hub-card-link">
                  Acceder au tableau de bord
                  <ArrowRight size={16} aria-hidden="true" />
                </Link>
              </article>
            );
          })}
        </div>
      </section>
    </main>
  );
}
