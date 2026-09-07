import { financePageGuard } from "@/lib/session";
import Link from "next/link";
import { AlertTriangle, Download, Gauge, Save } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { StatusPill } from "@/components/status-pill";
import { EmptyState } from "@/components/empty-state";
import { formatCurrency, formatDate, formatNumber, pct, todayParis } from "@/lib/format";
import {
  RANGE_LABELS,
  getAnalytics,
  getCompanyThresholds,
  isRangeKey,
  resolveRange,
  type AnalyticsRow,
  type RangeKey,
} from "@/lib/analytics";
import { saveMarginThreshold } from "./actions";

export const dynamic = "force-dynamic";

const RANGES: RangeKey[] = ["mois", "trimestre", "annee", "12mois"];

function AxisTable({
  title,
  description,
  rows,
  columnLabel,
  emptyLabel,
}: {
  title: string;
  description: string;
  rows: AnalyticsRow[];
  columnLabel: string;
  emptyLabel: string;
}) {
  const best = rows.reduce((max, r) => Math.max(max, Math.abs(r.margin)), 0);

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
      </div>
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>{columnLabel}</th>
              <th>Tournées</th>
              <th>Km</th>
              <th>CA HT</th>
              <th>Coûts</th>
              <th>Marge</th>
              <th>Marge %</th>
              <th>Marge / tournée</th>
              <th>CA / km</th>
              <th>Poids</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={10} className="muted-note">{emptyLabel}</td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={r.key}>
                  <td className="strong-cell">
                    {r.label}
                    {r.sublabel ? <><br /><span className="muted-note">{r.sublabel}</span></> : null}
                  </td>
                  <td>{formatNumber(r.tournees)}</td>
                  <td>{formatNumber(Math.round(r.km))}</td>
                  <td>{formatCurrency(r.revenue)}</td>
                  <td>{formatCurrency(r.cost)}</td>
                  <td className={r.margin >= 0 ? "margin-positive" : "margin-negative"}>
                    {formatCurrency(r.margin)}
                  </td>
                  <td className={r.below_threshold ? "margin-negative" : "margin-positive"}>
                    {r.margin_pct === null ? <span className="muted-note">CA non saisi</span> : pct(r.margin_pct)}
                    {r.below_threshold ? <> <StatusPill value="Sous seuil" /></> : null}
                  </td>
                  <td>{formatCurrency(r.margin_per_tournee)}</td>
                  <td>{r.revenue_per_km.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} €</td>
                  <td>
                    <span className="bar-track">
                      <span
                        className={r.margin >= 0 ? "bar-fill green" : "bar-fill"}
                        style={{ width: best > 0 ? `${(Math.abs(r.margin) / best) * 100}%` : "0%" }}
                      />
                    </span>
                    <span className="bar-value">{pct(r.share_pct)} du CA</span>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default async function RentabilitePage({
  searchParams,
}: {
  searchParams: Promise<{ periode?: string; societe?: string }>;
}) {
  const user = await financePageGuard();
  const { periode, societe } = await searchParams;
  const range: RangeKey = isRangeKey(periode) ? periode : "mois";
  const { from, to } = resolveRange(range, todayParis());

  const companies = await getCompanyThresholds();
  const companyId = societe && companies.some((c) => c.id === societe) ? societe : undefined;
  const data = await getAnalytics(from, to, companyId);
  // `from` peut avoir été ramené à 12 mois glissants par getAnalytics.
  const shownFrom = data.from;

  const t = data.totals;
  const alertsDanger = data.alerts.filter((a) => a.level === "danger").length;
  const maxMonth = data.months.reduce((max, m) => Math.max(max, m.revenue), 0);
  const query = (next: Partial<{ periode: string; societe: string }>) => {
    const params = new URLSearchParams();
    params.set("periode", next.periode ?? range);
    const c = next.societe ?? companyId;
    if (c) params.set("societe", c);
    return `/rentabilite?${params.toString()}`;
  };

  return (
    <main className="page">
      <PageHeader eyebrow="Finance" title="Rentabilité">
        <a
          className="button secondary"
          href={`/rentabilite/export?periode=${range}&axe=client${companyId ? `&societe=${companyId}` : ""}`}
        >
          <Download size={16} aria-hidden="true" />
          Export CSV (clients)
        </a>
      </PageHeader>

      <nav className="period-switch" aria-label="Période d'analyse">
        {RANGES.map((key) => (
          <Link key={key} href={query({ periode: key })} className={key === range ? "period-chip active" : "period-chip"}>
            {RANGE_LABELS[key]}
          </Link>
        ))}
        <span className="muted-note">
          {formatDate(shownFrom)} → {formatDate(to)}
        </span>
      </nav>

      <nav className="period-switch" aria-label="Filtrer par société">
        <Link href={query({ societe: "" })} className={!companyId ? "period-chip active" : "period-chip"}>
          Toutes les sociétés
        </Link>
        {companies.map((c) => (
          <Link key={c.id} href={query({ societe: c.id })} className={companyId === c.id ? "period-chip active" : "period-chip"}>
            {c.name}
          </Link>
        ))}
      </nav>

      {t.tournees === 0 && data.alerts.length === 0 ? (
        <EmptyState
          title="Aucune tournée sur la période"
          hint="La rentabilité se calcule sur les tournées terminées : saisis ou termine des tournées pour voir CA, coûts et marge."
          href="/tournees"
          action="Voir les tournées"
        />
      ) : null}

      <section className="stat-grid" aria-label="Indicateurs de rentabilité">
        <StatCard
          label="CA réalisé"
          value={formatCurrency(t.revenue)}
          detail={`${formatNumber(t.tournees)} tournées terminées`}
          tone="blue"
        />
        <StatCard
          label="Coûts d'exploitation"
          value={formatCurrency(t.cost)}
          detail={`Chauffeurs ${formatCurrency(t.driver_cost)} · Véhicules ${formatCurrency(t.vehicle_cost)}`}
          tone="orange"
        />
        <StatCard
          label="Marge"
          value={formatCurrency(t.margin)}
          detail={`${pct(t.margin_pct)} du chiffre d'affaires`}
          tone={t.margin >= 0 ? "green" : "red"}
        />
        <StatCard
          label="Tournées sous le seuil"
          value={formatNumber(data.alerts.length)}
          detail={alertsDanger > 0 ? `${formatNumber(alertsDanger)} à perte` : "Aucune tournée à perte"}
          tone={alertsDanger > 0 ? "red" : data.alerts.length > 0 ? "orange" : "green"}
        />
      </section>

      <section className="grid-2">
        <article className="panel">
          <div className="panel-header">
            <div>
              <h2>Où part l'argent</h2>
              <p>Décomposition des coûts sur la période — la marge est ce qu'il reste</p>
            </div>
          </div>
          <div className="bar-list">
            {[
              { label: "Chauffeurs (chargés)", value: t.driver_cost },
              { label: "Véhicules", value: t.vehicle_cost },
              { label: "Péages", value: t.toll_cost },
              { label: "Sous-traitance", value: t.subcontractor_cost },
              { label: "Divers", value: t.misc_cost },
              { label: "Marge", value: Math.max(0, t.margin) },
            ].map((item) => (
              <div className="bar-row" key={item.label}>
                <span className="bar-label">{item.label}</span>
                <span className="bar-track">
                  <span
                    className={item.label === "Marge" ? "bar-fill green" : "bar-fill"}
                    style={{ width: t.revenue > 0 ? `${Math.min(100, (item.value / t.revenue) * 100)}%` : "0%" }}
                  />
                </span>
                <span className="bar-value">{formatCurrency(item.value)}</span>
              </div>
            ))}
          </div>
          {data.unbilled_tournees > 0 ? (
            <p className="muted-note">
              {formatNumber(data.unbilled_tournees)} tournée(s) terminée(s) sans client rattaché —{" "}
              {formatCurrency(data.unbilled_revenue)} de CA non facturable en l'état.
            </p>
          ) : null}
        </article>

        <article className="panel">
          <div className="panel-header">
            <div>
              <h2>Évolution mensuelle</h2>
              <p>CA réalisé et marge, mois par mois</p>
            </div>
          </div>
          <div className="bar-list">
            {data.months.length === 0 ? (
              <p className="muted-note">Aucune tournée terminée sur la période</p>
            ) : (
              data.months.map((m) => (
                <div className="bar-row" key={m.month}>
                  <span className="bar-label">{m.month}</span>
                  <span className="bar-track">
                    <span
                      className="bar-fill"
                      style={{ width: maxMonth > 0 ? `${(m.revenue / maxMonth) * 100}%` : "0%" }}
                    />
                  </span>
                  <span className="bar-value">
                    {formatCurrency(m.revenue)} ·{" "}
                    <span className={m.margin >= 0 ? "margin-positive" : "margin-negative"}>{pct(m.margin_pct)}</span>
                  </span>
                </div>
              ))
            )}
          </div>
        </article>
      </section>

      <section className="panel conflict-panel">
        <div className="panel-header">
          <div>
            <h2>
              <AlertTriangle size={16} aria-hidden="true" /> Tournées sous le seuil de marge
            </h2>
            <p>
              Tournées planifiées ou réalisées dont la marge passe sous le seuil de leur société — corriger le tarif,
              le kilométrage ou l'affectation avant qu'elles ne soient facturées
            </p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Tournée</th>
                <th>Client</th>
                <th>Affectation</th>
                <th>CA HT</th>
                <th>Coûts</th>
                <th>Marge</th>
                <th>Seuil</th>
                <th>Poste principal</th>
                <th>État</th>
              </tr>
            </thead>
            <tbody>
              {data.alerts.length === 0 ? (
                <tr>
                  <td colSpan={10} className="muted-note">
                    Aucune tournée sous le seuil sur cette période — la tarification tient.
                  </td>
                </tr>
              ) : (
                data.alerts.slice(0, 40).map((a) => (
                  <tr key={a.tournee_id}>
                    <td>{formatDate(a.scheduled_date)}</td>
                    <td className="strong-cell">
                      {a.reference}
                      <br />
                      <span className="muted-note">{a.name}</span>
                    </td>
                    <td>{a.client_name ?? <span className="muted-note">Sans client</span>}</td>
                    <td>
                      {a.no_driver ? (
                        <>
                          <StatusPill value="Sans chauffeur" />
                          <br />
                          <span className="muted-note">coût chauffeur non compté : marge trompeuse</span>
                        </>
                      ) : (
                        a.driver_name ?? "Chauffeur ?"
                      )}
                      <br />
                      <span className="muted-note">{a.vehicle_plate ?? "Véhicule ?"}</span>
                    </td>
                    <td>{formatCurrency(a.revenue)}</td>
                    <td>{formatCurrency(a.cost)}</td>
                    <td className={a.margin >= 0 ? "margin-positive" : "margin-negative"}>
                      {formatCurrency(a.margin)}{" "}
                      {a.margin_pct === null ? "(aucun tarif saisi)" : `(${pct(a.margin_pct)})`}
                    </td>
                    <td>{pct(a.threshold_pct)}</td>
                    <td>
                      {a.main_cost_label}
                      <br />
                      <span className="muted-note">{formatCurrency(a.main_cost_amount)}</span>
                    </td>
                    <td><StatusPill value={a.status} /></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {data.alerts.length > 40 || data.alerts_truncated ? (
          <p className="muted-note">
            {formatNumber(Math.min(40, data.alerts.length))} tournées affichées sur {data.alerts_truncated ? "plus de " : ""}
            {formatNumber(data.alerts.length)} — affine la période ou la société pour tout voir.
          </p>
        ) : null}
      </section>

      <AxisTable
        title="Rentabilité par client"
        description="Le donneur d'ordre qui fait le plus de CA n'est pas toujours celui qui rapporte le plus"
        rows={data.by_client}
        columnLabel="Client"
        emptyLabel="Aucune tournée terminée rattachée à un client sur la période"
      />

      <AxisTable
        title="Rentabilité par véhicule"
        description="Coût fixe mensualisé + coût kilométrique face au CA transporté"
        rows={data.by_vehicle}
        columnLabel="Véhicule"
        emptyLabel="Aucune tournée terminée affectée à un véhicule sur la période"
      />

      <AxisTable
        title="Rentabilité par chauffeur et sous-traitant"
        description="Salaire chargé rapporté aux tournées réalisées — un écart durable signale un temps de tournée mal estimé"
        rows={data.by_driver}
        columnLabel="Chauffeur / sous-traitant"
        emptyLabel="Aucune tournée terminée affectée sur la période"
      />

      {companies.length > 1 ? (
        <AxisTable
          title="Rentabilité par société"
          description="Comparaison des sociétés du groupe sur la même période"
          rows={data.by_company}
          columnLabel="Société"
          emptyLabel="Aucune tournée terminée sur la période"
        />
      ) : null}

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>
              <Gauge size={16} aria-hidden="true" /> Seuils d'alerte de marge
            </h2>
            <p>
              En dessous de ce pourcentage, une tournée remonte dans les alertes ci-dessus. Chaque société a ses propres
              coûts de structure, donc son propre plancher.
            </p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Société</th>
                <th>Seuil actuel</th>
                <th>Nouveau seuil</th>
              </tr>
            </thead>
            <tbody>
              {data.thresholds.map((th) => (
                <tr key={th.company_id}>
                  <td className="strong-cell">{th.company_name}</td>
                  <td>{pct(th.margin_alert_pct)}</td>
                  <td>
                    {/* Seuil modifiable par le gérant du groupe seulement */}
                    {!user.is_group_admin ? (
                      <span className="muted-note">Réglage réservé au gérant du groupe</span>
                    ) : (
                    <form action={saveMarginThreshold} className="inline-form">
                      <input type="hidden" name="company_id" value={th.company_id} />
                      <label className="muted-note" htmlFor={`seuil-${th.company_id}`}>
                        Seuil %
                      </label>
                      <input
                        id={`seuil-${th.company_id}`}
                        name="margin_alert_pct"
                        type="number"
                        step="0.1"
                        min="0"
                        max="100"
                        defaultValue={th.margin_alert_pct}
                      />
                      <button className="compact-button" type="submit">
                        <Save size={14} aria-hidden="true" />
                        Enregistrer
                      </button>
                    </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
