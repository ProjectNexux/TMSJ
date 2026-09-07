import { DeleteButton } from "@/components/delete-button";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, ArrowDown, ArrowLeft, ArrowUp, Ban, CalendarClock, Save, UserRoundCheck } from "lucide-react";
import { assignTournee, deleteTournee, moveMissionInTournee, rescheduleTournee, updateTournee, updateTourneeStatus } from "@/app/actions";
import { PageHeader } from "@/components/page-header";
import { StatusPill } from "@/components/status-pill";
import { formatCurrency, formatDate, formatNumber, pct } from "@/lib/format";
import { getClientOptions } from "@/lib/missions";
import { getContractorOptions, getDriverOptions, getTournee, getVehicleOptions, TOURNEE_TRANSITIONS } from "@/lib/tournees";
import { getTourneeChecks } from "@/lib/vehicle-check";
import { getWorkspace } from "@/lib/workspace";
import { modulePageGuard } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * Fiche tournée : missions dans l'ordre de passage, affectation, date, mode
 * de facturation, rentabilité, changement de statut (avec « forcer » pour
 * terminer sans état des lieux) et annulation motivée.
 */
export default async function TourneePage({ params }: { params: Promise<{ id: string }> }) {
  await modulePageGuard("exploitation");
  const { id } = await params;
  // getTournee passe par scopedSupa : hors périmètre = introuvable.
  const view = await getTournee(id);
  if (!view) notFound();
  const { tournee: t, missions } = view;
  const p = t.profitability;
  const frozen = Boolean(t.billed_invoice_id);
  const open = t.status === "Planifiee" || t.status === "En cours";
  const transitions = frozen ? [] : TOURNEE_TRANSITIONS[t.status];
  const [checks, drivers, vehicles, clients, contractors] = await Promise.all([
    getTourneeChecks(await getWorkspace(), id, false),
    getDriverOptions(),
    getVehicleOptions(),
    getClientOptions(),
    getContractorOptions(),
  ]);
  const activeMissions = missions.filter((m) => m.status !== "Annulee");
  const missionsTotal = missions.filter((m) => m.status === "Livree").reduce((s, m) => s + m.price, 0);
  const f = (name: string) => `t-${name}`;
  const here = `/tournees/${t.id}`;

  return (
    <main className="page">
      <PageHeader eyebrow={`Exploitation · Tournée ${t.reference}`} title={t.name}>
        <Link href="/tournees" className="button secondary">
          <ArrowLeft size={16} aria-hidden="true" /> Tournées
        </Link>
        <Link href={`${here}/etat-des-lieux`} className="button secondary">État des lieux</Link>
      </PageHeader>

      {!t.driver_id && t.status !== "Annulee" && !t.contractor_id ? (
        <section className="panel conflict-panel">
          <p>
            <AlertTriangle size={16} aria-hidden="true" /> <strong>Tournée sans chauffeur</strong> — la marge affichée ne compte aucun coût chauffeur : elle est trompeuse tant que personne n'est affecté.
          </p>
        </section>
      ) : null}

      <section className="stat-grid">
        <article className="stat-card">
          <span>État</span>
          <strong className="stat-text"><StatusPill value={t.status} /></strong>
          <small>
            {formatDate(t.scheduled_date)} · {t.company_name} · {t.site_name}
            {frozen ? " · facturée" : ""}
            {t.cancel_reason ? ` · motif : ${t.cancel_reason}` : ""}
          </small>
        </article>
        <article className="stat-card blue">
          <span>Chauffeur · véhicule</span>
          <strong className="stat-text">{t.driver_name ?? "Non affecté"}</strong>
          <small>{t.vehicle_plate ?? "véhicule non affecté"}{t.contractor_name ? ` · ST : ${t.contractor_name}` : ""}</small>
        </article>
        <article className="stat-card green">
          <span>CA {t.billing_mode === "missions" ? "(missions livrées)" : "(forfait)"}</span>
          <strong>{formatCurrency(p.revenue)}</strong>
          <small>{t.billing_mode === "missions" ? `${formatCurrency(missionsTotal)} de missions livrées` : `${formatCurrency(t.revenue_flat)} + ${formatNumber(t.km_estimated)} km × ${t.revenue_km_rate} €`}</small>
        </article>
        <article className={p.margin >= 0 ? "stat-card green" : "stat-card red"}>
          <span>Marge</span>
          <strong>{formatCurrency(p.margin)}</strong>
          <small>
            {p.revenue > 0 ? pct(p.margin_pct) : "aucun tarif"} · chauffeur {formatCurrency(p.driver_cost)} · véhicule {formatCurrency(p.vehicle_cost)}
            {t.km_real !== null ? ` (${formatNumber(t.km_real)} km réels)` : ` (${formatNumber(t.km_estimated)} km estimés)`}
            {t.fuel_cost_override !== null ? ` · carburant réel ${formatCurrency(t.fuel_cost_override)}` : ""}
          </small>
        </article>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Missions de la tournée ({activeMissions.length})</h2>
            <p>Dans l'ordre de passage du chauffeur — monte ou descend un arrêt. Rattache une mission depuis sa fiche.</p>
          </div>
        </div>
        {missions.length === 0 ? (
          <p className="muted-note">Aucune mission rattachée.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr><th>Ordre</th><th>Référence</th><th>Client</th><th>Trajet</th><th>Heure</th><th>Prix HT</th><th>État</th>{open && !frozen ? <th>Déplacer</th> : null}</tr>
              </thead>
              <tbody>
                {missions.map((m, index) => (
                  <tr key={m.id}>
                    <td className="strong-cell">{m.status === "Annulee" ? "—" : index + 1}</td>
                    <td><Link href={`/missions/${m.id}`}>{m.reference}</Link></td>
                    <td>{m.client_name ?? "—"}</td>
                    <td>{m.pickup_city} → {m.delivery_city}{m.delivery_address ? <div className="muted-note">{m.delivery_address}</div> : null}</td>
                    <td>{m.scheduled_time ?? "—"}</td>
                    <td>{formatCurrency(m.price)}</td>
                    <td><StatusPill value={m.status} />{m.billing_status === "Facturee" ? <div className="muted-note">Facturée</div> : null}</td>
                    {open && !frozen ? (
                      <td>
                        {m.status !== "Annulee" ? (
                          <span className="inline-form">
                            <form action={moveMissionInTournee}>
                              <input type="hidden" name="id" value={m.id} />
                              <input type="hidden" name="direction" value="up" />
                              <button className="compact-button" type="submit" title="Monter" disabled={index === 0} aria-label={`Monter ${m.reference}`}><ArrowUp size={13} aria-hidden="true" /></button>
                            </form>
                            <form action={moveMissionInTournee}>
                              <input type="hidden" name="id" value={m.id} />
                              <input type="hidden" name="direction" value="down" />
                              <button className="compact-button" type="submit" title="Descendre" disabled={index >= missions.length - 1} aria-label={`Descendre ${m.reference}`}><ArrowDown size={13} aria-hidden="true" /></button>
                            </form>
                          </span>
                        ) : null}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="grid-2">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2><UserRoundCheck size={16} aria-hidden="true" /> Affectation et date</h2>
              <p>Refusé si le chauffeur ou le véhicule est déjà pris ce jour-là, ou si le chauffeur est absent.</p>
            </div>
          </div>
          {open && !frozen ? (
            <>
              <form action={assignTournee} className="inline-form">
                <input type="hidden" name="tournee_id" value={t.id} />
                <input type="hidden" name="redirect_to" value={here} />
                <select name="driver_id" defaultValue={t.driver_id ?? ""} aria-label="Chauffeur">
                  <option value="">Chauffeur…</option>
                  {t.driver_id && !drivers.some((d) => d.id === t.driver_id) ? <option value={t.driver_id}>{t.driver_name ?? "Chauffeur"} (actuel)</option> : null}
                  {drivers.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
                </select>
                <select name="vehicle_id" defaultValue={t.vehicle_id ?? ""} aria-label="Véhicule">
                  <option value="">Véhicule…</option>
                  {t.vehicle_id && !vehicles.some((v) => v.id === t.vehicle_id) ? <option value={t.vehicle_id}>{t.vehicle_plate ?? "Véhicule"} (actuel)</option> : null}
                  {vehicles.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
                </select>
                <button className="button ghost" type="submit">Affecter</button>
              </form>
              {t.status === "Planifiee" ? (
                <form action={rescheduleTournee} className="inline-form">
                  <input type="hidden" name="id" value={t.id} />
                  <input type="date" name="scheduled_date" defaultValue={t.scheduled_date} required aria-label="Nouvelle date" />
                  <button className="button ghost" type="submit"><CalendarClock size={14} aria-hidden="true" /> Changer la date</button>
                </form>
              ) : (
                <p className="muted-note">Tournée démarrée : la date est figée.</p>
              )}
            </>
          ) : (
            <p className="muted-note">{frozen ? "Tournée facturée : affectation et date figées." : "Tournée close : plus d'affectation possible."}</p>
          )}
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Statut</h2>
              <p>Planifiée → En cours → Terminée ; annulable tant qu'elle n'est pas terminée. Le chauffeur démarre et termine depuis son téléphone (état des lieux).</p>
            </div>
          </div>
          {transitions.filter((s) => s !== "Annulee").map((s) => (
            <form action={updateTourneeStatus} className="inline-form" key={s}>
              <input type="hidden" name="id" value={t.id} />
              <input type="hidden" name="status" value={s} />
              <input type="hidden" name="redirect_to" value={here} />
              {s === "Terminee" && t.vehicle_id && !checks.retour ? (
                <>
                  <label className="muted-note check-inline"><input type="checkbox" name="force" value="on" /> forcer sans état des lieux de retour</label>
                  <input name="force_note" placeholder="Remarque (obligatoire si forcé)" aria-label="Remarque" />
                </>
              ) : null}
              <button className="button secondary" type="submit">Passer « {s} »</button>
            </form>
          ))}
          {transitions.includes("Annulee") ? (
            <form action={updateTourneeStatus} className="inline-form">
              <input type="hidden" name="id" value={t.id} />
              <input type="hidden" name="status" value="Annulee" />
              <input type="hidden" name="redirect_to" value={here} />
              <input name="cancel_reason" placeholder="Motif d'annulation (obligatoire)" required aria-label="Motif d'annulation" />
              <button className="button ghost" type="submit"><Ban size={14} aria-hidden="true" /> Annuler la tournée</button>
            </form>
          ) : null}
          {transitions.length === 0 ? <p className="muted-note">{frozen ? "Tournée facturée : figée." : "État définitif."}</p> : null}
          {/* Effacer n'est possible que sur une tournée planifiée ou annulée,
              non facturée et vide : le serveur vérifie tout cela. */}
          <DeleteButton action={deleteTournee} id={t.id} quoi={`la tournée ${t.reference}`} redirectTo="/tournees" compact={false} />
          {checks.depart || checks.retour ? (
            <p className="muted-note">
              Départ {checks.depart ? `${formatNumber(checks.depart.mileage)} km` : "non relevé"} · retour {checks.retour ? `${formatNumber(checks.retour.mileage)} km` : "non relevé"}
              {checks.km_real !== null ? ` · ${formatNumber(checks.km_real)} km réels` : ""}
            </p>
          ) : null}
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Tarifs, coûts et facturation</h2>
            <p>{frozen ? "Tournée facturée : lecture seule." : "Les champs qui pèsent sur la marge et la préfacturation."}</p>
          </div>
        </div>
        {frozen ? (
          <p className="muted-note">
            {t.billing_mode === "missions" ? "Facturée aux missions" : "Forfait"} · {formatCurrency(t.revenue_flat)} forfait · {t.revenue_km_rate} €/km · péages {formatCurrency(t.toll_cost)} · sous-traitance {formatCurrency(t.subcontractor_cost)} · divers {formatCurrency(t.misc_cost)}
          </p>
        ) : (
          <form action={updateTournee} className="form-grid">
            <input type="hidden" name="id" value={t.id} />
            <div className="field">
              <label htmlFor={f("billing_mode")}>Mode de facturation</label>
              <select id={f("billing_mode")} name="billing_mode" defaultValue={t.billing_mode}>
                <option value="forfait">Forfait jour + km estimés</option>
                <option value="missions">Somme des missions livrées</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor={f("client_id")}>Client (facturation)</label>
              <select id={f("client_id")} name="client_id" defaultValue={t.client_id ?? ""}>
                <option value="">Aucun</option>
                {clients.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor={f("contractor_id")}>Sous-traitant</label>
              <select id={f("contractor_id")} name="contractor_id" defaultValue={t.contractor_id ?? ""}>
                <option value="">Aucun</option>
                {contractors.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor={f("km_estimated")}>Km estimés</label>
              <input id={f("km_estimated")} name="km_estimated" type="number" step="1" min="0" defaultValue={t.km_estimated} />
            </div>
            <div className="field">
              <label htmlFor={f("hours_estimated")}>Heures estimées</label>
              <input id={f("hours_estimated")} name="hours_estimated" type="number" step="0.5" min="0" max="24" defaultValue={t.hours_estimated} />
            </div>
            <div className="field">
              <label htmlFor={f("revenue_flat")}>Forfait jour (€)</label>
              <input id={f("revenue_flat")} name="revenue_flat" type="number" step="0.01" min="0" defaultValue={t.revenue_flat} />
            </div>
            <div className="field">
              <label htmlFor={f("revenue_km_rate")}>Tarif km (€/km)</label>
              <input id={f("revenue_km_rate")} name="revenue_km_rate" type="number" step="0.01" min="0" defaultValue={t.revenue_km_rate} />
            </div>
            <div className="field">
              <label htmlFor={f("surcharge_fuel")}>Surcharge gazole (€)</label>
              <input id={f("surcharge_fuel")} name="surcharge_fuel" type="number" step="0.01" min="0" defaultValue={t.surcharge_fuel} />
            </div>
            <div className="field">
              <label htmlFor={f("other_revenue")}>Autres revenus (€)</label>
              <input id={f("other_revenue")} name="other_revenue" type="number" step="0.01" min="0" defaultValue={t.other_revenue} />
            </div>
            <div className="field">
              <label htmlFor={f("toll_cost")}>Péages (€)</label>
              <input id={f("toll_cost")} name="toll_cost" type="number" step="0.01" min="0" defaultValue={t.toll_cost} />
            </div>
            <div className="field">
              <label htmlFor={f("subcontractor_cost")}>Coût sous-traitance (€)</label>
              <input id={f("subcontractor_cost")} name="subcontractor_cost" type="number" step="0.01" min="0" defaultValue={t.subcontractor_cost} />
            </div>
            <div className="field">
              <label htmlFor={f("misc_cost")}>Frais divers (€)</label>
              <input id={f("misc_cost")} name="misc_cost" type="number" step="0.01" min="0" defaultValue={t.misc_cost} />
            </div>
            <div className="field full">
              <label htmlFor={f("notes")}>Notes</label>
              <textarea id={f("notes")} name="notes" rows={2} defaultValue={t.notes ?? ""} />
            </div>
            <div className="full">
              <button className="button" type="submit"><Save size={16} aria-hidden="true" /> Enregistrer</button>
            </div>
          </form>
        )}
      </section>
    </main>
  );
}
