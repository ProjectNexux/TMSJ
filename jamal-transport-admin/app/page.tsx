import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { StatusPill } from "@/components/status-pill";
import { formatCurrency, formatDate, formatNumber, pct } from "@/lib/format";
import { getDashboard, variation, type PeriodKey } from "@/lib/dashboard";

export const dynamic = "force-dynamic";

const PERIODS: { key: PeriodKey; label: string }[] = [
  { key: "jour", label: "Jour" },
  { key: "semaine", label: "Semaine" },
  { key: "mois", label: "Mois" },
  { key: "annee", label: "Année" },
];

function Delta({ current, previous, invert = false }: { current: number; previous: number; invert?: boolean }) {
  const v = variation(current, previous);
  if (v === null) return <span className="muted-note">nouveau</span>;
  const good = invert ? v <= 0 : v >= 0;
  const sign = v > 0 ? "+" : "";
  return (
    <span className={good ? "margin-positive" : "margin-negative"}>
      {sign}
      {v.toFixed(1)} % vs période précédente
    </span>
  );
}

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ periode?: string }>;
}) {
  const { periode } = await searchParams;
  const key = (PERIODS.find((p) => p.key === periode)?.key ?? "mois") as PeriodKey;
  const d = await getDashboard(key);
  const maxLoad = Math.max(1, ...d.driver_load.map((x) => x.tournees));
  const totalStatus = Math.max(1, d.status_split.reduce((s, x) => s + x.value, 0));

  return (
    <main className="page">
      <PageHeader eyebrow="Vue consolidee" title="Tableau de bord" />

      <nav className="period-switch" aria-label="Période">
        {PERIODS.map((p) => (
          <Link
            key={p.key}
            href={`/?periode=${p.key}`}
            className={p.key === key ? "period-chip active" : "period-chip"}
          >
            {p.label}
          </Link>
        ))}
        <span className="muted-note">
          {formatDate(d.period.start)} → {formatDate(d.period.end)}
        </span>
      </nav>

      <section className="stat-grid" aria-label="Indicateurs de la période">
        <StatCard
          label="Tournées"
          value={formatNumber(d.current.tournees)}
          detail={`${formatNumber(d.current.km)} km`}
          tone="blue"
        />
        <StatCard
          label="Chiffre d'affaires"
          value={formatCurrency(d.current.revenue)}
          detail=""
          tone="green"
        />
        <StatCard
          label="Marge"
          value={formatCurrency(d.current.margin)}
          detail={`${pct(d.current.margin_pct)} de marge`}
          tone={d.current.margin >= 0 ? "green" : "red"}
        />
        <StatCard
          label="Trésorerie"
          value={formatCurrency(d.finance.cash)}
          detail={`${formatCurrency(d.finance.pending_ttc)} en attente`}
          tone="orange"
        />
      </section>

      <section className="grid-2">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Évolution</h2>
              <p>Comparaison avec la période précédente ({formatDate(d.period.prev_start)} → {formatDate(d.period.prev_end)})</p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr><th>Indicateur</th><th>Période</th><th>Précédente</th><th>Évolution</th></tr>
              </thead>
              <tbody>
                <tr>
                  <td className="strong-cell">Tournées</td>
                  <td>{formatNumber(d.current.tournees)}</td>
                  <td>{formatNumber(d.previous.tournees)}</td>
                  <td><Delta current={d.current.tournees} previous={d.previous.tournees} /></td>
                </tr>
                <tr>
                  <td className="strong-cell">Chiffre d'affaires</td>
                  <td>{formatCurrency(d.current.revenue)}</td>
                  <td>{formatCurrency(d.previous.revenue)}</td>
                  <td><Delta current={d.current.revenue} previous={d.previous.revenue} /></td>
                </tr>
                <tr>
                  <td className="strong-cell">Coûts</td>
                  <td>{formatCurrency(d.current.cost)}</td>
                  <td>{formatCurrency(d.previous.cost)}</td>
                  <td><Delta current={d.current.cost} previous={d.previous.cost} invert /></td>
                </tr>
                <tr>
                  <td className="strong-cell">Marge</td>
                  <td>{formatCurrency(d.current.margin)}</td>
                  <td>{formatCurrency(d.previous.margin)}</td>
                  <td><Delta current={d.current.margin} previous={d.previous.margin} /></td>
                </tr>
                <tr>
                  <td className="strong-cell">Missions livrées</td>
                  <td>{formatNumber(d.current.delivered)} / {formatNumber(d.current.missions)}</td>
                  <td>{formatNumber(d.previous.delivered)} / {formatNumber(d.previous.missions)}</td>
                  <td><Delta current={d.current.delivered} previous={d.previous.delivered} /></td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Répartition des tournées</h2>
              <p>Par statut, sur la période</p>
            </div>
          </div>
          <div className="bar-list">
            {d.status_split.length === 0 ? (
              <p className="muted-note">Aucune tournée sur la période</p>
            ) : (
              d.status_split.map((s) => (
                <div className="bar-row" key={s.label}>
                  <span className="bar-label">{s.label}</span>
                  <span className="bar-track">
                    <span className="bar-fill" style={{ width: `${(s.value / totalStatus) * 100}%` }} />
                  </span>
                  <span className="bar-value">{formatNumber(s.value)}</span>
                </div>
              ))
            )}
          </div>

          <div className="panel-header">
            <div>
              <h2>Charge par chauffeur</h2>
              <p>Nombre de tournées sur la période</p>
            </div>
          </div>
          <div className="bar-list">
            {d.driver_load.length === 0 ? (
              <p className="muted-note">Aucune tournée affectée</p>
            ) : (
              d.driver_load.map((driver) => (
                <div className="bar-row" key={driver.name}>
                  <span className="bar-label">{driver.name}</span>
                  <span className="bar-track">
                    <span className="bar-fill green" style={{ width: `${(driver.tournees / maxLoad) * 100}%` }} />
                  </span>
                  <span className="bar-value">{formatNumber(driver.tournees)} · {formatNumber(driver.hours)} h</span>
                </div>
              ))
            )}
          </div>
        </div>
      </section>

      <section className="stat-grid">
        <article className="stat-card"><span>Flotte</span><strong>{formatNumber(d.fleet.active)} / {formatNumber(d.fleet.total)}</strong><small>{formatNumber(d.fleet.maintenance)} en maintenance</small></article>
        <article className="stat-card"><span>Effectif actif</span><strong>{formatNumber(d.people.employees)}</strong><small>{formatNumber(d.people.drivers)} chauffeurs · {formatNumber(d.people.absences)} absents</small></article>
        <article className="stat-card"><span>Factures en retard</span><strong>{formatCurrency(d.finance.overdue_ttc)}</strong><small>{formatNumber(d.finance.overdue_count)} facture(s)</small></article>
        <article className="stat-card"><span>Facturé (total)</span><strong>{formatCurrency(d.finance.invoiced_ttc)}</strong><small>toutes périodes</small></article>
      </section>

      <section className="grid-2">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Prochaines tournées</h2>
              <p>À partir d'aujourd'hui</p>
            </div>
            <Link href="/planning" className="button secondary">Voir le planning</Link>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr><th>Référence</th><th>Tournée</th><th>Date</th><th>Chauffeur</th><th>Véhicule</th><th>État</th></tr>
              </thead>
              <tbody>
                {d.upcoming.length === 0 ? (
                  <tr><td colSpan={6}>Aucune tournée à venir</td></tr>
                ) : (
                  d.upcoming.map((t) => (
                    <tr key={t.reference}>
                      <td className="strong-cell">{t.reference}</td>
                      <td>{t.name}</td>
                      <td>{formatDate(t.date)}</td>
                      <td>{t.driver ?? "Non affecté"}</td>
                      <td>{t.vehicle ?? "—"}</td>
                      <td><StatusPill value={t.status} /></td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Alertes</h2>
              <p>Échéances flotte et documents à traiter</p>
            </div>
            <div className="panel-actions">
              <Link href="/notifications" className="compact-button">
                Tout voir
              </Link>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr><th>Type</th><th>Objet</th><th>Détail</th></tr>
              </thead>
              <tbody>
                {d.alerts.length === 0 ? (
                  <tr><td colSpan={3}>Aucune alerte — tout est à jour</td></tr>
                ) : (
                  d.alerts.map((a, i) => (
                    <tr key={`${a.label}-${i}`}>
                      <td><StatusPill value={a.level === "danger" ? "Manquant" : "Expire bientot"} /></td>
                      <td className="strong-cell">{a.label}</td>
                      <td>{a.detail}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </main>
  );
}
