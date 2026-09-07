import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { StatusPill, categoryLabel } from "@/components/status-pill";
import { formatCurrency, formatDate, formatNumber, pct } from "@/lib/format";
import { getDashboard, variation, type DashboardAlert, type DashboardData, type PeriodKey } from "@/lib/dashboard";
import { getCurrentUser, REFUS_MESSAGES } from "@/lib/session";

export const dynamic = "force-dynamic";

type ViewKey = "exploitation" | "admin" | "finance";

const PERIODS: { key: PeriodKey; label: string }[] = [
  { key: "jour", label: "Jour" },
  { key: "semaine", label: "Semaine" },
  { key: "mois", label: "Mois" },
  { key: "annee", label: "Année" },
];

const VIEWS: { key: ViewKey; label: string; hint: string }[] = [
  { key: "exploitation", label: "Exploitation", hint: "Tournées, missions, chauffeurs" },
  { key: "admin", label: "Administrative", hint: "Conformité, documents, RH" },
  { key: "finance", label: "Financière", hint: "CA, marge, trésorerie, factures" },
];

const ACTIVITY_LABELS: Record<string, string> = {
  conduite: "Conduite",
  travail: "Travail",
  disponibilite: "Disponibilité",
};

function timeParis(timestamp: string) {
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }).format(d);
}

function Delta({ current, previous, invert = false }: { current: number; previous: number; invert?: boolean }) {
  const v = variation(current, previous);
  if (v === null) return <span className="muted-note">nouveau</span>;
  const good = invert ? v <= 0 : v >= 0;
  const sign = v > 0 ? "+" : "";
  return (
    <span className={good ? "margin-positive" : "margin-negative"}>
      {sign}
      {pct(v)}
    </span>
  );
}

/** Liste d'alertes du centre de notifications, filtrée par la vue. */
function AlertsPanel({ title, subtitle, alerts }: { title: string; subtitle: string; alerts: DashboardAlert[] }) {
  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h2>{title}</h2>
          <p>{subtitle}</p>
        </div>
        <div className="panel-actions">
          <Link href="/notifications" className="compact-button">Tout voir</Link>
        </div>
      </div>
      <div className="table-wrap">
        <table className="data-table compact">
          <thead>
            <tr><th>Niveau</th><th>Objet</th><th>Détail</th></tr>
          </thead>
          <tbody>
            {alerts.length === 0 ? (
              <tr><td colSpan={3}>Aucune alerte — tout est à jour</td></tr>
            ) : (
              alerts.map((a, i) => (
                <tr key={`${a.title}-${i}`} className={a.read ? "dash-alert-read" : undefined}>
                  <td><StatusPill value={a.level === "danger" ? "Bloquant" : a.level === "warning" ? "A traiter" : "Information"} /></td>
                  <td className="strong-cell"><Link href={a.href}>{a.title}</Link></td>
                  <td>{a.detail}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ── Vue Exploitation ─────────────────────────────────────────────────────── */

function ExploitationView({ d }: { d: DashboardData }) {
  const x = d.exploitation;
  const maxLoad = Math.max(1, ...d.driver_load.map((v) => v.tournees));
  const totalStatus = Math.max(1, d.status_split.reduce((s, v) => s + v.value, 0));
  const unassigned = x.upcoming_no_driver + x.upcoming_no_vehicle;

  return (
    <>
      <section className="stat-grid" aria-label="Indicateurs exploitation">
        <StatCard
          label="Tournées de la période"
          value={formatNumber(d.current.tournees)}
          detail={`${formatNumber(d.current.km)} km · terminées`}
          tone="blue"
        />
        <StatCard
          label="Missions"
          value={`${formatNumber(x.missions.delivered)} livrées`}
          detail={`${formatNumber(x.missions.failed)} en échec · ${formatNumber(x.missions.pending)} en attente`}
          tone={x.missions.failed > 0 ? "orange" : "green"}
        />
        <StatCard
          label="Aujourd'hui"
          value={`${formatNumber(x.today.running)} en cours`}
          detail={`${formatNumber(x.today.planned)} planifiées · ${formatNumber(x.today.done)} terminées`}
          tone="green"
        />
        <StatCard
          label="À affecter"
          value={formatNumber(unassigned)}
          detail={`${formatNumber(x.upcoming_no_driver)} sans chauffeur · ${formatNumber(x.upcoming_no_vehicle)} sans véhicule`}
          tone={unassigned > 0 ? "red" : "green"}
        />
      </section>

      <section className="grid-2">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Chauffeurs en activité</h2>
              <p>Activité ouverte à l'instant (hors repos)</p>
            </div>
            <Link href="/social/temps-conduite" className="button secondary">Temps de conduite</Link>
          </div>
          <div className="table-wrap">
            <table className="data-table compact">
              <thead>
                <tr><th>Chauffeur</th><th>Activité</th><th>Depuis</th><th>Tournée</th></tr>
              </thead>
              <tbody>
                {x.active_drivers.length === 0 ? (
                  <tr><td colSpan={4}>Aucun chauffeur en activité pour le moment</td></tr>
                ) : (
                  x.active_drivers.map((a, i) => (
                    <tr key={`${a.name}-${i}`}>
                      <td className="strong-cell">{a.name}</td>
                      <td><StatusPill value={a.kind === "conduite" ? "En cours" : ACTIVITY_LABELS[a.kind] ?? a.kind} /></td>
                      <td>{timeParis(a.since)}</td>
                      <td>{a.tournee ?? "—"}</td>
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
            <table className="data-table compact">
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

        <AlertsPanel
          title="Alertes exploitation"
          subtitle={`Affectations et flotte · ${formatNumber(d.fleet.active)} / ${formatNumber(d.fleet.total)} véhicules actifs, ${formatNumber(d.fleet.maintenance)} en maintenance`}
          alerts={x.alerts}
        />
      </section>
    </>
  );
}

/* ── Vue Administrative ───────────────────────────────────────────────────── */

function AdminView({ d }: { d: DashboardData }) {
  const a = d.admin;
  const c = a.compliance;

  return (
    <>
      <section className="stat-grid" aria-label="Indicateurs administratifs">
        <StatCard
          label="Conformité"
          value={`${formatNumber(c.blocking)} bloquant(s)`}
          detail={`${formatNumber(c.licences_expired)} licence(s) · ${formatNumber(c.vehicles_non_compliant)} véhicule(s) · ${formatNumber(c.drivers_at_risk)} chauffeur(s)`}
          tone={c.blocking > 0 ? "red" : "green"}
        />
        <StatCard
          label="Documents à renouveler"
          value={formatNumber(a.documents.count)}
          detail={`${formatNumber(a.employee_docs_expiring.length)} pièce(s) salarié sous 30 j`}
          tone={a.documents.count > 0 ? "orange" : "green"}
        />
        <StatCard
          label="Effectif"
          value={formatNumber(a.people.headcount)}
          detail={`${formatNumber(a.people.absences)} absence(s) en cours · ${formatNumber(a.people.drivers_without_account)} sans compte chauffeur`}
          tone="blue"
        />
        <StatCard
          label="Tâches ouvertes"
          value={formatNumber(a.tasks.open)}
          detail={`${formatNumber(a.rse_open_violations)} infraction(s) RSE non acquittée(s)`}
          tone={a.rse_open_violations > 0 ? "red" : "orange"}
        />
      </section>

      <section className="grid-2">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Conformité réglementaire</h2>
              <p>Licences, copies conformes, contrôles véhicule et pièces conducteur</p>
            </div>
            <Link href="/conformite" className="button secondary">Ouvrir la conformité</Link>
          </div>
          <div className="table-wrap">
            <table className="data-table compact">
              <thead>
                <tr><th>Point de contrôle</th><th>Nombre</th><th>État</th></tr>
              </thead>
              <tbody>
                <tr>
                  <td className="strong-cell">Licences à renouveler</td>
                  <td>{formatNumber(c.licences_to_renew)}</td>
                  <td><StatusPill value={c.licences_to_renew > 0 ? "A renouveler" : "Valide"} /></td>
                </tr>
                <tr>
                  <td className="strong-cell">Licences expirées ou manquantes</td>
                  <td>{formatNumber(c.licences_expired)}</td>
                  <td><StatusPill value={c.licences_expired > 0 ? "Expire" : "Valide"} /></td>
                </tr>
                <tr>
                  <td className="strong-cell">Véhicules non conformes (copie, CT, assurance)</td>
                  <td>{formatNumber(c.vehicles_non_compliant)}</td>
                  <td><StatusPill value={c.vehicles_non_compliant > 0 ? "Bloquant" : "Valide"} /></td>
                </tr>
                <tr>
                  <td className="strong-cell">Chauffeurs avec pièce manquante ou expirée</td>
                  <td>{formatNumber(c.drivers_at_risk)}</td>
                  <td><StatusPill value={c.drivers_at_risk > 0 ? "Manquant" : "Valide"} /></td>
                </tr>
                <tr>
                  <td className="strong-cell">Points à surveiller (à renouveler)</td>
                  <td>{formatNumber(c.warning)}</td>
                  <td><StatusPill value={c.warning > 0 ? "Expire bientot" : "Valide"} /></td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="panel-header">
            <div>
              <h2>Attestations sous-traitants</h2>
              <p>Expirant sous 30 jours ou déjà expirées</p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table compact">
              <thead>
                <tr><th>Sous-traitant</th><th>Attestation</th><th>Échéance</th><th>État</th></tr>
              </thead>
              <tbody>
                {a.attestations_expiring.length === 0 ? (
                  <tr><td colSpan={4}>Aucune attestation à réclamer</td></tr>
                ) : (
                  a.attestations_expiring.map((r, i) => (
                    <tr key={`${r.contractor}-${r.kind}-${i}`}>
                      <td className="strong-cell">{r.contractor}</td>
                      <td>{r.kind}</td>
                      <td>{formatDate(r.expires_on)}</td>
                      <td><StatusPill value={r.status} /></td>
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
              <h2>Documents à renouveler</h2>
              <p>{formatNumber(a.documents.count)} document(s) hors état « Valide »</p>
            </div>
            <Link href="/documents" className="button secondary">Documents</Link>
          </div>
          <div className="table-wrap">
            <table className="data-table compact">
              <thead>
                <tr><th>Document</th><th>Catégorie</th><th>Échéance</th><th>État</th></tr>
              </thead>
              <tbody>
                {a.documents.items.length === 0 ? (
                  <tr><td colSpan={4}>Tous les documents sont valides</td></tr>
                ) : (
                  a.documents.items.map((doc, i) => (
                    <tr key={`${doc.title}-${i}`}>
                      <td className="strong-cell">{doc.title}</td>
                      <td>{categoryLabel(doc.category)}</td>
                      <td>{doc.due_date ? formatDate(doc.due_date) : "—"}</td>
                      <td><StatusPill value={doc.status} /></td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="panel-header">
            <div>
              <h2>Dossiers salariés</h2>
              <p>Pièces expirant sous 30 jours</p>
            </div>
            <Link href="/social/dossiers" className="compact-button">Dossiers</Link>
          </div>
          <div className="table-wrap">
            <table className="data-table compact">
              <thead>
                <tr><th>Salarié</th><th>Pièce</th><th>Expiré le</th></tr>
              </thead>
              <tbody>
                {a.employee_docs_expiring.length === 0 ? (
                  <tr><td colSpan={3}>Aucune pièce n'expire dans les 30 jours</td></tr>
                ) : (
                  a.employee_docs_expiring.map((r, i) => (
                    <tr key={`${r.employee}-${r.category}-${i}`}>
                      <td className="strong-cell">{r.employee}</td>
                      <td>{categoryLabel(r.category)}</td>
                      <td>{formatDate(r.expires_on)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="grid-2">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Tâches de pilotage</h2>
              <p>{formatNumber(a.tasks.open)} tâche(s) ouverte(s), les plus urgentes d'abord</p>
            </div>
            <Link href="/pilotage" className="button secondary">Pilotage</Link>
          </div>
          <div className="table-wrap">
            <table className="data-table compact">
              <thead>
                <tr><th>Tâche</th><th>Domaine</th><th>Priorité</th><th>Échéance</th><th>Responsable</th></tr>
              </thead>
              <tbody>
                {a.tasks.items.length === 0 ? (
                  <tr><td colSpan={5}>Aucune tâche ouverte</td></tr>
                ) : (
                  a.tasks.items.map((t, i) => (
                    <tr key={`${t.title}-${i}`}>
                      <td className="strong-cell">{t.title}</td>
                      <td>{t.domain || "—"}</td>
                      <td>{t.priority ? <StatusPill value={t.priority} /> : "—"}</td>
                      <td>{t.due_date ? formatDate(t.due_date) : "—"}</td>
                      <td>{t.owner ?? "—"}</td>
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
              <h2>Notifications non lues</h2>
              <p>Par domaine, dont bloquantes</p>
            </div>
            <div className="panel-actions">
              <Link href="/notifications" className="compact-button">Centre de notifications</Link>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table compact">
              <thead>
                <tr><th>Domaine</th><th>Non lues</th><th>Bloquantes</th></tr>
              </thead>
              <tbody>
                {a.unread_by_domain.length === 0 ? (
                  <tr><td colSpan={3}>Aucune notification</td></tr>
                ) : (
                  a.unread_by_domain.map((r) => (
                    <tr key={r.domain}>
                      <td className="strong-cell">{r.domain}</td>
                      <td>{formatNumber(r.unread)}</td>
                      <td className={r.danger > 0 ? "margin-negative" : undefined}>{formatNumber(r.danger)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <p className="muted-note">
            {formatNumber(a.rse_open_violations)} infraction(s) temps de conduite non acquittée(s) ·{" "}
            <Link href="/social/temps-conduite">voir le suivi RSE</Link>
          </p>
        </div>
      </section>
    </>
  );
}

/* ── Vue Financière ───────────────────────────────────────────────────────── */

function FinanceView({ d }: { d: DashboardData }) {
  const f = d.finance_extra;
  const maxClient = Math.max(1, ...f.top_clients.map((c) => c.revenue));

  return (
    <>
      <section className="stat-grid" aria-label="Indicateurs financiers">
        <StatCard
          label="Chiffre d'affaires"
          value={formatCurrency(d.current.revenue)}
          detail={`${formatCurrency(d.current.cost)} de coûts · tournées terminées + missions livrées hors tournée`}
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
          detail={`${formatCurrency(d.finance.pending_ttc)} en attente d'encaissement`}
          tone="blue"
        />
        <StatCard
          label="Factures en retard"
          value={formatCurrency(d.finance.overdue_ttc)}
          detail={`${formatNumber(d.finance.overdue_count)} facture(s) · ${formatCurrency(d.finance.invoiced_ttc)} facturé sur 12 mois`}
          tone={d.finance.overdue_count > 0 ? "red" : "green"}
        />
      </section>

      <section className="grid-2">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Évolution</h2>
              <p>Comparaison avec la période précédente ({formatDate(d.period.prev_start)} → {formatDate(d.period.prev_end)})</p>
            </div>
            <Link href="/rentabilite" className="button secondary">Rentabilité</Link>
          </div>
          <div className="table-wrap">
            <table className="data-table compact">
              <thead>
                <tr><th>Indicateur</th><th className="num">Période</th><th className="num">Précédente</th><th className="num">Évolution</th></tr>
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
                  <td className="strong-cell">Missions livrées (taux de réalisation)</td>
                  <td>{formatNumber(d.current.delivered)} / {formatNumber(d.current.missions)} · {pct(d.current.completion_pct)}</td>
                  <td>{formatNumber(d.previous.delivered)} / {formatNumber(d.previous.missions)} · {pct(d.previous.completion_pct)}</td>
                  <td><Delta current={d.current.delivered} previous={d.previous.delivered} /></td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Facturation et trésorerie</h2>
              <p>Ce qui reste à facturer et à encaisser</p>
            </div>
            <Link href="/tresorerie" className="button secondary">Trésorerie</Link>
          </div>
          <div className="table-wrap">
            <table className="data-table compact">
              <thead>
                <tr><th>Poste</th><th>Montant</th><th>Détail</th></tr>
              </thead>
              <tbody>
                <tr>
                  <td className="strong-cell">Facturé (envoyé + payé)</td>
                  <td>{formatCurrency(d.finance.invoiced_ttc)}</td>
                  <td>émises depuis le {formatDate(d.finance.since)}, TTC</td>
                </tr>
                <tr>
                  <td className="strong-cell">En attente d'encaissement</td>
                  <td>{formatCurrency(d.finance.pending_ttc)}</td>
                  <td>factures envoyées non payées</td>
                </tr>
                <tr>
                  <td className="strong-cell">En retard</td>
                  <td className={d.finance.overdue_ttc > 0 ? "margin-negative" : undefined}>{formatCurrency(d.finance.overdue_ttc)}</td>
                  <td>{formatNumber(d.finance.overdue_count)} facture(s) · <Link href="/recouvrement">recouvrement</Link></td>
                </tr>
                <tr>
                  <td className="strong-cell">Tournées terminées non facturées · {f.unbilled.period}</td>
                  <td>{formatCurrency(f.unbilled.amount)}</td>
                  <td>{formatNumber(f.unbilled.count)} tournée(s) du mois en cours · <Link href={`/facturation/prefacturation?period=${f.unbilled.period}`}>préfacturation</Link></td>
                </tr>
                <tr>
                  <td className="strong-cell">Prévision à 30 jours</td>
                  <td className={f.forecast_30d.net >= 0 ? "margin-positive" : "margin-negative"}>{formatCurrency(f.forecast_30d.net)}</td>
                  <td>
                    {formatCurrency(f.forecast_30d.inflow)} entrées · {formatCurrency(f.forecast_30d.outflow)} sorties · {formatNumber(f.forecast_30d.count)} ligne(s)
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="grid-2">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Factures en retard</h2>
              <p>Les 5 plus anciennes</p>
            </div>
            <Link href="/recouvrement" className="button secondary">Recouvrement</Link>
          </div>
          <div className="table-wrap">
            <table className="data-table compact">
              <thead>
                <tr><th>Facture</th><th>Client</th><th>Échéance</th><th>Retard</th><th>Montant TTC</th></tr>
              </thead>
              <tbody>
                {f.overdue_top.length === 0 ? (
                  <tr><td colSpan={5}>Aucune facture en retard</td></tr>
                ) : (
                  f.overdue_top.map((inv) => (
                    <tr key={inv.id}>
                      <td className="strong-cell"><Link href={`/facturation/${inv.id}`}>{inv.invoice_number}</Link></td>
                      <td>{inv.client}</td>
                      <td>{formatDate(inv.due_date)}</td>
                      <td className="margin-negative">{formatNumber(inv.days)} j</td>
                      <td>{formatCurrency(inv.total_ttc)}</td>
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
              <h2>Top clients</h2>
              <p>CA des tournées terminées sur la période</p>
            </div>
          </div>
          <div className="bar-list">
            {f.top_clients.length === 0 ? (
              <p className="muted-note">Aucune tournée terminée sur la période</p>
            ) : (
              f.top_clients.map((c) => (
                <div className="bar-row" key={c.name}>
                  <span className="bar-label">{c.name}</span>
                  <span className="bar-track">
                    <span className="bar-fill green" style={{ width: `${(c.revenue / maxClient) * 100}%` }} />
                  </span>
                  <span className="bar-value">{formatCurrency(c.revenue)} · {formatNumber(c.tournees)}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </section>

      <section className="grid-2">
        <AlertsPanel title="Alertes finance" subtitle="Relances, facturation en attente, tournées sans client" alerts={f.alerts} />
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Raccourcis</h2>
              <p>Accès direct aux écrans financiers</p>
            </div>
          </div>
          <div className="panel-actions">
            <Link href="/facturation" className="compact-button">Factures</Link>
            <Link href="/facturation/prefacturation" className="compact-button">Préfacturation</Link>
            <Link href="/recouvrement" className="compact-button">Recouvrement</Link>
            <Link href="/tresorerie" className="compact-button">Trésorerie</Link>
            <Link href="/rentabilite" className="compact-button">Rentabilité</Link>
          </div>
        </div>
      </section>
    </>
  );
}

/* ── Page ─────────────────────────────────────────────────────────────────── */

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ periode?: string; vue?: string; refus?: string }>;
}) {
  const { periode, vue, refus } = await searchParams;
  const user = await getCurrentUser();
  const canFinance = Boolean(user?.can_see_finance);
  const refusMessage = refus ? REFUS_MESSAGES[refus] : null;
  const key = (PERIODS.find((p) => p.key === periode)?.key ?? "mois") as PeriodKey;

  // Onglet : la vue financière n'existe que pour les gérants ; sinon repli
  // silencieux sur l'exploitation.
  const views = VIEWS.filter((v) => v.key !== "finance" || canFinance);
  const defaultView: ViewKey = canFinance ? "finance" : "exploitation";
  const view: ViewKey = views.find((v) => v.key === vue)?.key ?? defaultView;

  const href = (v: ViewKey, p: PeriodKey) => `/?vue=${v}&periode=${p}`;

  return (
    <main className="page">
      <PageHeader eyebrow="Vue consolidée" title="Tableau de bord" />
      {refusMessage ? (
        <p className="access-notice" role="status">
          {refusMessage}
        </p>
      ) : null}

      <nav className="dash-tabs" aria-label="Vue du tableau de bord">
        {views.map((v) => (
          <Link
            key={v.key}
            href={href(v.key, key)}
            className={v.key === view ? "dash-tab active" : "dash-tab"}
            aria-current={v.key === view ? "page" : undefined}
          >
            <strong>{v.label}</strong>
            <small>{v.hint}</small>
          </Link>
        ))}
      </nav>

      <nav className="period-switch" aria-label="Période">
        {PERIODS.map((p) => (
          <Link key={p.key} href={href(view, p.key)} className={p.key === key ? "period-chip active" : "period-chip"}>
            {p.label}
          </Link>
        ))}
      </nav>

      {/* Les onglets s'affichent tout de suite, les indicateurs sont streamés. */}
      <Suspense fallback={<DashboardSkeleton />}>
        <DashboardBody periodKey={key} view={view} />
      </Suspense>
    </main>
  );
}

async function DashboardBody({ periodKey, view }: { periodKey: PeriodKey; view: ViewKey }) {
  const d = await getDashboard(periodKey);
  return (
    <>
      <p className="muted-note">
        {formatDate(d.period.start)} → {formatDate(d.period.end)}
      </p>
      {view === "finance" ? <FinanceView d={d} /> : view === "admin" ? <AdminView d={d} /> : <ExploitationView d={d} />}
    </>
  );
}

function DashboardSkeleton() {
  return (
    <div aria-busy="true" aria-label="Chargement des indicateurs">
      <div className="stat-grid">
        <div className="loading-skeleton loading-card" />
        <div className="loading-skeleton loading-card" />
        <div className="loading-skeleton loading-card" />
        <div className="loading-skeleton loading-card" />
      </div>
      <div className="loading-skeleton loading-panel" />
    </div>
  );
}
