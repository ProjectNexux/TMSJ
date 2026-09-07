import Link from "next/link";
import { ArrowLeft, ChevronLeft, ChevronRight, RefreshCcw, ShieldAlert, Timer } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { getCurrentUser, modulePageGuard } from "@/lib/session";
import { getRseOverview, addDays } from "@/lib/rse";
import { ACTIVITY_LABELS, RULES, RULE_LABELS, fmt, type ActivityKind } from "@/lib/driving-time";
import { formatDate, parisDateOf, todayParis } from "@/lib/format";
import { acknowledgeViolation, addManualActivity, closeOpenActivity, deleteActivity, recomputeViolations, setCompanyRseProfile } from "./actions";

export const dynamic = "force-dynamic";

const DAY_SHORT = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];
const KINDS: ActivityKind[] = ["conduite", "travail", "disponibilite", "repos"];

function parisTime(iso: string | null): string {
  if (!iso) return "…";
  return new Date(iso).toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" });
}

/**
 * Temps de conduite et de repos (RSE), semaine par semaine.
 *
 * Ce que voit l'exploitant : par chauffeur, l'activité de chaque jour, le
 * total de la semaine face au plafond, la plus longue séquence sans pause,
 * et les infractions détectées. Il peut acquitter une infraction (elle sort
 * des notifications), corriger un bloc oublié, et clore une activité restée
 * ouverte.
 */
export default async function TempsConduitePage({ searchParams }: { searchParams: Promise<{ semaine?: string; site?: string; employee?: string }> }) {
  await modulePageGuard("social");
  const [user, { semaine, site, employee }] = await Promise.all([getCurrentUser(), searchParams]);
  const data = await getRseOverview({ week: semaine ?? null, site: site ?? null, employee: employee ?? null });
  const today = todayParis();
  const isCurrentWeek = data.week_start <= today && today <= data.week_end;
  const open = data.violations.filter((v) => !v.acknowledged_at);
  const acknowledged = data.violations.filter((v) => v.acknowledged_at);
  const driversActive = data.drivers.filter((d) => d.summary.current_kind && d.summary.current_kind !== "repos");
  // Les filtres suivent la navigation de semaine en semaine.
  const filterQuery = `${data.site_id ? `&site=${encodeURIComponent(data.site_id)}` : ""}${data.employee_id ? `&employee=${encodeURIComponent(data.employee_id)}` : ""}`;
  const weekHref = (weekStart: string | null) => `/social/temps-conduite?${weekStart ? `semaine=${weekStart}` : ""}${filterQuery}`;

  return (
    <main className="page">
      <PageHeader eyebrow="RH & social" title="Temps de conduite et repos">
        {user?.can_see_finance ? (
          <form action={recomputeViolations}>
            <button className="button secondary" type="submit" title="Le contrôle tourne automatiquement chaque nuit ; ce bouton le lance maintenant">
              <RefreshCcw size={16} aria-hidden="true" />
              Contrôler maintenant
            </button>
          </form>
        ) : null}
      </PageHeader>
      <p>
        <Link href="/social" className="button secondary">
          <ArrowLeft size={16} aria-hidden="true" />
          Retour au social
        </Link>
      </p>

      <section className="stat-grid">
        <Stat label="Chauffeurs suivis" value={String(data.drivers.length)} />
        <Stat label="En activité maintenant" value={String(driversActive.length)} tone={driversActive.length ? "info" : undefined} />
        <Stat label="Infractions à traiter" value={String(open.length)} tone={open.some((v) => v.severity === "danger") ? "danger" : open.length ? "warning" : "good"} />
        <Stat label="Semaine" value={`${formatDate(data.week_start)} → ${formatDate(data.week_end)}`} />
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>
              <Timer size={16} aria-hidden="true" /> Activité de la semaine
            </h2>
            <p>
              Relevé déclaratif (boutons du chauffeur, début et fin de tournée). Heures d'activité = conduite + travail.
              Le plafond dépend du profil de la société : VUL (Code du travail) ou poids lourd (CE 561/2006).
            </p>
          </div>
          <div className="panel-actions">
            {/* Filtre site / chauffeur : à 50+ chauffeurs, la page complète est illisible et lente. */}
            <form method="get" className="inline-form">
              <input type="hidden" name="semaine" value={data.week_start} />
              <select name="site" defaultValue={data.site_id ?? ""} aria-label="Site">
                <option value="">Tous les sites</option>
                {data.sites.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.company_name ? `${x.company_name} · ` : ""}
                    {x.name}
                  </option>
                ))}
              </select>
              <button className="button ghost" type="submit">
                Filtrer
              </button>
              {data.site_id || data.employee_id ? (
                <Link className="button ghost" href={`/social/temps-conduite?semaine=${data.week_start}`}>
                  Tout afficher
                </Link>
              ) : null}
            </form>
            <Link className="button ghost" href={weekHref(addDays(data.week_start, -7))}>
              <ChevronLeft size={16} aria-hidden="true" /> Semaine précédente
            </Link>
            {!isCurrentWeek ? (
              <Link className="button ghost" href={weekHref(null)}>
                Cette semaine
              </Link>
            ) : null}
            <Link className="button ghost" href={weekHref(addDays(data.week_start, 7))}>
              Semaine suivante <ChevronRight size={16} aria-hidden="true" />
            </Link>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table rse-table">
            <thead>
              <tr>
                <th>Chauffeur</th>
                <th>Maintenant</th>
                {data.days.map((d, i) => (
                  <th key={d} className={d === today ? "rse-today" : undefined}>
                    {DAY_SHORT[i]} {d.slice(8, 10)}
                  </th>
                ))}
                <th>Semaine</th>
                <th>Sans pause</th>
                <th>Infractions</th>
              </tr>
            </thead>
            <tbody>
              {data.drivers.length === 0 ? (
                <tr>
                  <td colSpan={12} className="muted-note">
                    Aucun chauffeur actif dans le périmètre. Les salariés au poste « Chauffeur livreur » ou « Chef d'équipe » apparaissent ici.
                  </td>
                </tr>
              ) : (
                data.drivers.map((d) => {
                  const rules = RULES[d.profile];
                  const byDay = new Map(d.summary.days.map((x) => [x.day, x]));
                  const weekMetric = d.profile === "lourd" ? d.summary.week_conduite_min : d.summary.week_activite_min;
                  const weekRatio = weekMetric / rules.weekly_max_min;
                  const longest = Math.max(0, ...d.summary.days.map((x) => x.longest_continuous_min));
                  const cur = d.summary.current_kind;
                  return (
                    <tr key={d.employee_id}>
                      <td className="strong-cell">
                        <Link href={`/social/temps-conduite?semaine=${data.week_start}&employee=${encodeURIComponent(d.employee_id)}`} title="Voir ce chauffeur seul">
                          {d.name}
                        </Link>
                        <small className="cell-sub">
                          {d.company_name} · {d.site_name} · {d.profile === "lourd" ? "PL" : "VUL"}
                        </small>
                      </td>
                      <td>
                        {cur && cur !== "repos" ? (
                          <span className={`driver-badge rse-kind-${cur}`}>
                            {ACTIVITY_LABELS[cur]} · {parisTime(d.summary.current_since)}
                          </span>
                        ) : (
                          <span className="driver-badge">Repos</span>
                        )}
                        {cur && cur !== "repos" ? (
                          <form action={closeOpenActivity} className="inline-form">
                            <input type="hidden" name="employee_id" value={d.employee_id} />
                            <button className="link-button" type="submit" title="Passe le chauffeur en repos (oubli de bouton)">
                              clore
                            </button>
                          </form>
                        ) : null}
                      </td>
                      {data.days.map((day) => {
                        const s = byDay.get(day);
                        const m = s ? (d.profile === "lourd" ? s.conduite_min : s.activite_min) : 0;
                        const over = s && m > rules.daily_max_min;
                        return (
                          <td key={day} className={`rse-day ${over ? "margin-negative" : ""} ${day === today ? "rse-today" : ""}`}>
                            {s && m > 0 ? (
                              <>
                                {fmt(m)}
                                <small className="cell-sub">
                                  {parisTime(s.first_activity_at)}–{parisTime(s.last_activity_at)}
                                </small>
                              </>
                            ) : (
                              <span className="muted">—</span>
                            )}
                          </td>
                        );
                      })}
                      <td className={weekRatio > 1 ? "margin-negative" : weekRatio > 0.85 ? "margin-warning" : "margin-positive"}>
                        {fmt(weekMetric)}
                        <small className="cell-sub">/ {fmt(rules.weekly_max_min)}</small>
                      </td>
                      <td className={longest > rules.continuous_max_min ? "margin-negative" : ""}>
                        {longest ? fmt(longest) : "—"}
                        <small className="cell-sub">max {fmt(rules.continuous_max_min)}</small>
                      </td>
                      <td>
                        {/* Calcul courant (summarizeWeek) ET infractions mémorisées : la cellule
                            n'affiche plus « OK » tant que le contrôle nocturne n'a pas tourné. */}
                        {d.open_violations > 0 ? <span className="driver-badge danger">{d.open_violations} à traiter</span> : null}
                        {d.live_violations > 0 ? (
                          <details className="rse-live">
                            <summary className={`driver-badge ${d.summary.violations.some((v) => v.severity === "danger") ? "danger" : "warning"}`}>
                              {d.live_violations} cette semaine
                            </summary>
                            <ul className="violation-list muted">
                              {d.summary.violations.map((v) => (
                                <li key={`${v.rule}-${v.reference_date}`} className={`violation ${v.severity}`}>
                                  <span>
                                    {RULE_LABELS[v.rule] ?? v.rule} · {formatDate(v.reference_date)} — {v.detail}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </details>
                        ) : null}
                        {d.open_violations === 0 && d.live_violations === 0 ? <span className="driver-badge ok">OK</span> : null}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="grid-2">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>
                <ShieldAlert size={16} aria-hidden="true" /> Infractions détectées
              </h2>
              <p>
                Calculées chaque nuit sur les 14 derniers jours (et à la demande). Acquitter = « vu, traité » : l'infraction
                sort des notifications mais reste dans l'historique.
              </p>
            </div>
          </div>
          {open.length === 0 ? (
            <p className="muted-note">Aucune infraction en attente.</p>
          ) : (
            <ul className="violation-list">
              {open.map((v) => (
                <li key={v.id} className={`violation ${v.severity}`}>
                  <div>
                    <strong>
                      {v.driver_name} · {RULE_LABELS[v.rule] ?? v.rule}
                    </strong>
                    <span>
                      {formatDate(v.reference_date)} — {v.detail}
                    </span>
                  </div>
                  <form action={acknowledgeViolation}>
                    <input type="hidden" name="violation_id" value={v.id} />
                    <button className="button ghost" type="submit">
                      Acquitter
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          )}
          {acknowledged.length > 0 ? (
            <details className="inner-panel">
              <summary>{acknowledged.length} infraction(s) acquittée(s) sur les 5 dernières semaines</summary>
              <ul className="violation-list muted">
                {acknowledged.map((v) => (
                  <li key={v.id} className="violation">
                    <div>
                      <strong>
                        {v.driver_name} · {RULE_LABELS[v.rule] ?? v.rule}
                      </strong>
                      <span>
                        {formatDate(v.reference_date)} — {v.detail} · acquittée par {v.acknowledged_by ?? "?"}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Saisie manuelle</h2>
              <p>Chauffeur sans téléphone, bouton oublié : on ajoute le bloc à la main. Aucun chevauchement n'est accepté.</p>
            </div>
          </div>
          <form action={addManualActivity} className="form-grid">
            <div className="field">
              <label htmlFor="rse_emp">Chauffeur</label>
              <select id="rse_emp" name="employee_id" required defaultValue="">
                <option value="">Choisir…</option>
                {data.drivers.map((d) => (
                  <option key={d.employee_id} value={d.employee_id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="rse_kind">Activité</label>
              <select id="rse_kind" name="kind" defaultValue="conduite">
                {KINDS.map((k) => (
                  <option key={k} value={k}>
                    {ACTIVITY_LABELS[k]}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="rse_start">Début (heure de Paris)</label>
              <input id="rse_start" name="started_at" type="datetime-local" required />
            </div>
            <div className="field">
              <label htmlFor="rse_end">Fin</label>
              <input id="rse_end" name="ended_at" type="datetime-local" required />
            </div>
            <div className="field full">
              <label htmlFor="rse_note">Motif</label>
              <input id="rse_note" name="note" placeholder="Ex. : téléphone déchargé, saisi d'après la feuille de route" maxLength={200} />
            </div>
            <div className="full">
              <button className="button" type="submit">
                Enregistrer le bloc
              </button>
            </div>
          </form>

        </div>
      </section>

      {user?.can_see_finance ? (
        <section className="panel">
          <h3>Règles applicables par société</h3>
          <p className="muted-note">
            VUL : 10 h de travail par jour (12 h une fois par semaine), pause 30 min dès 6 h (45 min au-delà de 9 h, fractions
            de 15 min), 11 h de repos, 48 h par semaine, 44 h en moyenne. Poids lourd (CE 561/2006) : 9 h de conduite (10 h
            deux fois), 4 h 30 puis 45 min de pause (15 + 30), 56 h par semaine, 90 h sur deux semaines, repos 11 h (réduit 9 h
            trois fois par semaine), repos hebdomadaire 45 h (réduit 24 h). Un chauffeur qui prend un véhicule de plus de 3,5 t
            passe aux règles poids lourd pour la semaine.
          </p>
          {data.companies.map((c) => (
            <form action={setCompanyRseProfile} className="inline-form rse-profile-row" key={c.id}>
              <input type="hidden" name="company_id" value={c.id} />
              <strong>{c.name}</strong>
              <select name="rse_profile" defaultValue={c.rse_profile} aria-label={`Profil de ${c.name}`}>
            <option value="leger">VUL &lt; 3,5 t — Code du travail</option>
            <option value="lourd">Poids lourd — CE 561/2006</option>
              </select>
              <button className="button ghost" type="submit">
            Appliquer
              </button>
            </form>
          ))}
      </section>
      ) : null}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Détail des blocs de la semaine</h2>
            <p>Chaque ligne est un bloc enregistré. Supprimer un bloc est tracé dans le journal d'audit. Déplie un chauffeur puis un jour.</p>
          </div>
        </div>
        {data.drivers.every((d) => d.activities.length === 0) ? (
          <p className="muted-note">Aucun bloc cette semaine. Les blocs arrivent des boutons du portail chauffeur et du démarrage des tournées.</p>
        ) : (
          data.drivers
            .filter((d) => d.activities.length > 0)
            .map((d) => {
              // Repliés par chauffeur puis par jour : 56 chauffeurs × 7 jours × N blocs
              // ne tiennent pas dans une seule table.
              const byDay = new Map<string, typeof d.activities>();
              for (const a of d.activities) {
                const day = parisDateOf(a.started_at) ?? "";
                byDay.set(day, [...(byDay.get(day) ?? []), a]);
              }
              return (
                <details key={d.employee_id} className="inner-panel">
                  <summary>
                    <strong>{d.name}</strong> · {d.activities.length} bloc(s) · {fmt(d.summary.week_activite_min)} d'activité
                  </summary>
                  {[...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, list]) => (
                    <details key={day} className="rse-day-detail">
                      <summary>
                        {formatDate(day)} · {list.length} bloc(s)
                      </summary>
                      <div className="table-wrap">
                        <table className="data-table">
                          <thead>
                            <tr>
                              <th>Activité</th>
                              <th>Début</th>
                              <th>Fin</th>
                              <th>Durée</th>
                              <th>Origine</th>
                              <th></th>
                            </tr>
                          </thead>
                          <tbody>
                            {list.map((a) => {
                              const end = a.ended_at ?? new Date().toISOString();
                              const dur = Math.max(0, Math.round((Date.parse(end) - Date.parse(a.started_at)) / 60000));
                              return (
                                <tr key={a.id}>
                                  <td>
                                    <span className={`driver-badge rse-kind-${a.kind}`}>{ACTIVITY_LABELS[a.kind]}</span>
                                  </td>
                                  <td>{parisTime(a.started_at)}</td>
                                  <td>{a.ended_at ? parisTime(a.ended_at) : <em>en cours</em>}</td>
                                  <td>{fmt(dur)}</td>
                                  <td>
                                    {a.source === "tournee" ? "Tournée" : a.source === "driver" ? "Chauffeur" : "Saisie manuelle"}
                                    {a.note ? <small className="cell-sub">{a.note}</small> : null}
                                  </td>
                                  <td>
                                    <form action={deleteActivity}>
                                      <input type="hidden" name="activity_id" value={a.id} />
                                      <button className="link-button danger" type="submit">
                                        Supprimer
                                      </button>
                                    </form>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </details>
                  ))}
                </details>
              );
            })
        )}
      </section>
    </main>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "good" | "warning" | "danger" | "info" }) {
  const color = tone === "good" ? "green" : tone === "warning" ? "orange" : tone === "danger" ? "red" : tone === "info" ? "blue" : "";
  return (
    <article className={`stat-card ${color}`}>
      <span>{label}</span>
      <strong className="stat-text">{value}</strong>
    </article>
  );
}
