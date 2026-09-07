import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { EmptyState } from "@/components/empty-state";
import { formatCurrency, formatNumber, pct } from "@/lib/format";
import { getCompanies, getTotals } from "@/lib/queries";
import { getScope } from "@/lib/workspace";
import { ViewFilterNotice } from "@/components/view-filter-notice";

export const dynamic = "force-dynamic";

export default async function HubPage() {
  // Chargements indépendants en parallèle ; un gérant de société ne voit que
  // sa société (getCompanies applique le périmètre).
  const [totals, companies, scope] = await Promise.all([getTotals(), getCompanies(), getScope()]);
  const margin = totals.revenue - totals.expenses;
  const groupWide = scope.role === "gerant_groupe";
  const hasLedger = totals.revenue !== 0 || totals.expenses !== 0;
  // Gérant de groupe ayant choisi une société dans le sélecteur : le hub ne
  // montre qu'elle. Sans le dire, un « Sociétés 1 » passe pour une anomalie.
  const filtered = groupWide && scope.view_company;
  const filteredName = filtered ? (companies[0]?.name ?? "cette société") : null;

  return (
    <main className="page">
      <PageHeader
        eyebrow={groupWide ? "Groupe" : (companies[0]?.name ?? "Ma société")}
        title={filtered ? `Hub — ${filteredName}` : groupWide ? "Hub des sociétés" : "Ma société"}
      />

      {filtered ? (
        <ViewFilterNotice name={filteredName ?? ""} />
      ) : null}

      <section className="stat-grid" aria-label="Indicateurs consolidés">
        <StatCard label="Sociétés" value={formatNumber(totals.companies)} detail="Entités juridiques" tone="blue" />
        <StatCard label="Sites actifs" value={formatNumber(totals.sites)} detail="Zones d'exploitation" tone="green" />
        <StatCard label="Véhicules" value={formatNumber(totals.vehicles)} detail="Flotte totale" tone="orange" />
        <StatCard label="Salariés" value={formatNumber(totals.employees)} detail="Effectif consolidé" tone="red" />
      </section>

      <div className="panel">
        <div className="panel-header">
          <div>
            <h2>Bilan financier{filtered ? ` — ${filteredName}` : groupWide ? " groupe" : ""}</h2>
            <p>Grand livre — période {totals.period}</p>
          </div>
        </div>
        {hasLedger ? (
          <div className="hub-financials">
            <div className="hub-financial-item hub-financial-recette">
              <span>Recettes</span>
              <strong>{formatCurrency(totals.revenue)}</strong>
            </div>
            <div className="hub-financial-item hub-financial-depense">
              <span>Dépenses</span>
              <strong>{formatCurrency(totals.expenses)}</strong>
            </div>
            <div className={`hub-financial-item ${margin >= 0 ? "hub-financial-solde-pos" : "hub-financial-solde-neg"}`}>
              <span>Solde net</span>
              <strong style={{ color: margin >= 0 ? "var(--green)" : "var(--red)" }}>{formatCurrency(margin)}</strong>
            </div>
          </div>
        ) : (
          <EmptyState
            title={`Aucune écriture comptable pour ${totals.period}`}
            hint="Les recettes et dépenses du mois apparaîtront ici dès la première pièce saisie."
            href="/comptabilite"
            action="Saisir une pièce"
          />
        )}
      </div>

      <section>
        <h2 style={{ marginBottom: "16px" }}>{filtered ? "Société consultée" : groupWide ? "Sociétés du groupe" : "Ma société"}</h2>
        {companies.length === 0 ? (
          <EmptyState
            title="Aucune société visible"
            hint="Ton compte n'est rattaché à aucune société : demande au gérant du groupe de vérifier ton périmètre."
          />
        ) : (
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
                      <span>Tournées ({company.period})</span>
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
                      <strong style={{ color: solde >= 0 ? "var(--green)" : "var(--red)" }}>{formatCurrency(solde)}</strong>
                    </div>
                  </div>
                  <Link href={`/societes/${company.id}`} className="hub-card-link">
                    Accéder au tableau de bord
                    <ArrowRight size={16} aria-hidden="true" />
                  </Link>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}
