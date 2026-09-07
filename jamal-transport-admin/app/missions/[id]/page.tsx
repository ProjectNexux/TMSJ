import { DeleteButton } from "@/components/delete-button";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Ban, Save, UserRoundCheck } from "lucide-react";
import { assignMission, attachMissionToTournee, deleteMission, updateMission, updateMissionStatus } from "@/app/actions";
import { PageHeader } from "@/components/page-header";
import { StatusPill, statusLabel } from "@/components/status-pill";
import { formatCurrency, formatDate } from "@/lib/format";
import { getClientOptions, getMission, getOpenTourneeOptions, isMissionEditable, MISSION_TRANSITIONS, type MissionStatus } from "@/lib/missions";
import { getDriverOptions, getVehicleOptions } from "@/lib/tournees";
import { modulePageGuard } from "@/lib/session";

export const dynamic = "force-dynamic";

const when = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(iso))
    : "—";

/**
 * Fiche mission : c'est ici (et plus dans la liste) qu'on affecte, rattache,
 * modifie, change le statut ou annule. La liste reste légère.
 */
export default async function MissionPage({ params }: { params: Promise<{ id: string }> }) {
  await modulePageGuard("exploitation");
  const { id } = await params;
  // getMission passe par scopedSupa : hors périmètre = introuvable.
  const view = await getMission(id);
  if (!view) notFound();
  const { mission: m, events, has_pod } = view;
  const editable = isMissionEditable(m);
  const frozen = m.billing_status === "Facturee";
  const nextStatuses = frozen ? [] : (MISSION_TRANSITIONS[m.status as MissionStatus] ?? []).filter((s) => s !== "Annulee");
  const canCancel = !frozen && (MISSION_TRANSITIONS[m.status as MissionStatus] ?? []).includes("Annulee");
  const [clients, drivers, vehicles, tournees] = await Promise.all([
    getClientOptions(),
    getDriverOptions(),
    getVehicleOptions(),
    getOpenTourneeOptions(m.scheduled_date),
  ]);
  // Une tournée d'une autre société n'est pas proposée (l'action la refuse de toute façon).
  const tourneeOptions = tournees.filter((t) => t.company_id === m.company_id);
  const f = (name: string) => `m-${name}`;

  return (
    <main className="page">
      <PageHeader eyebrow={`Exploitation · Mission ${m.reference}`} title={`${m.pickup_city} → ${m.delivery_city}`}>
        <Link href="/missions" className="button secondary">
          <ArrowLeft size={16} aria-hidden="true" /> Missions
        </Link>
        {m.tracking_token ? (
          <a href={`/suivi/${m.tracking_token}`} target="_blank" rel="noreferrer" className="button secondary">Vue client</a>
        ) : null}
        {has_pod || ["Livree", "Echec"].includes(m.status) ? (
          <Link href={`/missions/${m.id}/pod`} className="button secondary">Preuve de livraison</Link>
        ) : null}
      </PageHeader>

      <section className="stat-grid">
        <article className="stat-card">
          <span>État</span>
          <strong className="stat-text"><StatusPill value={m.status} /></strong>
          <small>{frozen ? "Facturée — figée" : statusLabel(m.billing_status)}{m.cancel_reason ? ` · motif : ${m.cancel_reason}` : ""}{m.failure_reason ? ` · ${m.failure_reason}` : ""}</small>
        </article>
        <article className="stat-card blue">
          <span>Client</span>
          <strong className="stat-text">{m.client_name ?? "—"}</strong>
          <small>{m.client_order_ref ? `Réf. ${m.client_order_ref}` : "sans référence commande"}</small>
        </article>
        <article className="stat-card orange">
          <span>Livraison</span>
          <strong className="stat-text">{formatDate(m.scheduled_date)}{m.scheduled_time ? ` ${m.scheduled_time}` : ""}</strong>
          <small>
            {m.delivery_window_start ? `créneau ${m.delivery_window_start}${m.delivery_window_end ? ` – ${m.delivery_window_end}` : ""}` : "pas de créneau"}
            {m.pickup_date ? ` · enlèvement ${formatDate(m.pickup_date)}${m.pickup_time ? ` ${m.pickup_time}` : ""}` : ""}
          </small>
        </article>
        <article className="stat-card green">
          <span>Prix HT</span>
          <strong>{formatCurrency(m.price)}</strong>
          <small>{[m.price_computed ? (m.price_breakdown ? `grille : ${m.price_breakdown}` : "grille tarifaire") : "prix saisi", `${m.distance_km} km`].join(" · ")}</small>
        </article>
      </section>

      <section className="grid-2">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2><UserRoundCheck size={16} aria-hidden="true" /> Affectation</h2>
              <p>{m.tournee_id ? "La mission suit sa tournée : chauffeur, véhicule et date viennent d'elle." : "Chauffeur et véhicule, ou rattachement à une tournée."}</p>
            </div>
          </div>
          <p>
            <strong>Chauffeur :</strong> {m.driver_name ?? "Non affecté"} · <strong>Véhicule :</strong> {m.vehicle_plate ?? "Non affecté"}
            {m.tournee_id ? (
              <>
                {" "}· <strong>Tournée :</strong> <Link href={`/tournees/${m.tournee_id}`}>{m.tournee_reference}</Link> ({m.tournee_status})
                {m.stop_order ? ` · arrêt n°${m.stop_order}` : ""}
              </>
            ) : null}
          </p>
          {editable && !m.tournee_id ? (
            <form action={assignMission} className="inline-form">
              <input type="hidden" name="id" value={m.id} />
              <input type="hidden" name="redirect_to" value={`/missions/${m.id}`} />
              <select name="driver_id" defaultValue={m.driver_id ?? ""} aria-label="Chauffeur">
                <option value="">Chauffeur…</option>
                {m.driver_id && !drivers.some((d) => d.id === m.driver_id) ? <option value={m.driver_id}>{m.driver_name ?? "Chauffeur"} (actuel)</option> : null}
                {drivers.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
              </select>
              <select name="vehicle_id" defaultValue={m.vehicle_id ?? ""} aria-label="Véhicule">
                <option value="">Véhicule…</option>
                {m.vehicle_id && !vehicles.some((v) => v.id === m.vehicle_id) ? <option value={m.vehicle_id}>{m.vehicle_plate ?? "Véhicule"} (actuel)</option> : null}
                {vehicles.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
              </select>
              <button className="button ghost" type="submit">Affecter</button>
            </form>
          ) : null}
          {editable && !m.tournee_billed ? (
            <form action={attachMissionToTournee} className="inline-form">
              <input type="hidden" name="id" value={m.id} />
              <input type="hidden" name="redirect_to" value={`/missions/${m.id}`} />
              <select name="tournee_id" defaultValue={m.tournee_id ?? ""} aria-label="Tournée">
                <option value="">Aucune tournée</option>
                {m.tournee_id && !tourneeOptions.some((t) => t.id === m.tournee_id) ? <option value={m.tournee_id}>{m.tournee_reference ?? "Tournée"} (actuelle)</option> : null}
                {tourneeOptions.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </select>
              <button className="button ghost" type="submit">{m.tournee_id ? "Changer / détacher" : "Rattacher"}</button>
            </form>
          ) : null}
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Statut</h2>
              <p>Brouillon → Affectée → En cours → Livrée / Échec. Une mission livrée ou annulée est définitive.</p>
            </div>
          </div>
          {nextStatuses.length > 0 ? (
            <div className="panel-actions">
              {nextStatuses.map((s) => (
                <form action={updateMissionStatus} className="inline-form" key={s}>
                  <input type="hidden" name="id" value={m.id} />
                  <input type="hidden" name="status" value={s} />
                  <input type="hidden" name="redirect_to" value={`/missions/${m.id}`} />
                  {s === "Echec" ? <input name="failure_reason" placeholder="Motif de l'échec" aria-label="Motif de l'échec" /> : null}
                  <button className="button secondary" type="submit">{s === "Affectee" && m.status === "Echec" ? "Représenter (Affectee)" : `Passer « ${s} »`}</button>
                </form>
              ))}
            </div>
          ) : (
            <p className="muted-note">{frozen ? "Mission facturée : aucune modification possible." : "Aucune transition possible depuis cet état."}</p>
          )}
          {canCancel ? (
            <form action={updateMissionStatus} className="inline-form">
              <input type="hidden" name="id" value={m.id} />
              <input type="hidden" name="status" value="Annulee" />
              <input type="hidden" name="redirect_to" value={`/missions/${m.id}`} />
              <input name="cancel_reason" placeholder="Motif d'annulation (obligatoire)" required aria-label="Motif d'annulation" />
              <button className="button ghost" type="submit"><Ban size={14} aria-hidden="true" /> Annuler la mission</button>
            </form>
          ) : null}
          {/* Effacer n'est possible que sur un brouillon ou une mission annulée
              jamais facturée : le serveur vérifie et explique le refus. */}
          <DeleteButton action={deleteMission} id={m.id} quoi={`la mission ${m.reference}`} redirectTo="/missions" compact={false} />
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Détail de la mission</h2>
            <p>{editable ? "Modifiable tant que la mission n'est ni livrée, ni annulée, ni facturée." : "Lecture seule : mission livrée, annulée ou facturée."}</p>
          </div>
        </div>
        {editable ? (
          <form action={updateMission} className="form-sections">
            <input type="hidden" name="id" value={m.id} />

            <section className="form-section">
              <h3>Commande</h3>
              <div className="form-grid">
            <div className="field">
              <label htmlFor={f("client_id")}>Client</label>
              <select id={f("client_id")} name="client_id" defaultValue={m.client_id ?? ""} required>
                {m.client_id && !clients.some((c) => c.id === m.client_id) ? <option value={m.client_id}>{m.client_name ?? "Client"} (actuel)</option> : null}
                {clients.filter((c) => c.company_id === m.company_id).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor={f("client_order_ref")}>Réf. commande client</label>
              <input id={f("client_order_ref")} name="client_order_ref" defaultValue={m.client_order_ref ?? ""} />
            </div>
              </div>
            </section>

            <section className="form-section">
              <h3>Enlèvement</h3>
              <div className="form-grid">
            <div className="field">
              <label htmlFor={f("pickup_date")}>Date d'enlèvement</label>
              <input id={f("pickup_date")} name="pickup_date" type="date" defaultValue={m.pickup_date ?? ""} />
            </div>
            <div className="field">
              <label htmlFor={f("pickup_time")}>Heure d'enlèvement</label>
              <input id={f("pickup_time")} name="pickup_time" type="time" defaultValue={m.pickup_time ?? ""} />
            </div>
            <div className="field">
              <label htmlFor={f("pickup_city")}>Ville d'enlèvement</label>
              <input id={f("pickup_city")} name="pickup_city" defaultValue={m.pickup_city} required />
            </div>
            <div className="field">
              <label htmlFor={f("pickup_address")}>Adresse d'enlèvement</label>
              <input id={f("pickup_address")} name="pickup_address" defaultValue={m.pickup_address ?? ""} />
            </div>
            <div className="field">
              <label htmlFor={f("pickup_contact")}>Contact enlèvement</label>
              <input id={f("pickup_contact")} name="pickup_contact" defaultValue={m.pickup_contact ?? ""} />
            </div>
            <div className="field">
              <label htmlFor={f("pickup_phone")}>Téléphone enlèvement</label>
              <input id={f("pickup_phone")} name="pickup_phone" type="tel" defaultValue={m.pickup_phone ?? ""} />
            </div>
              </div>
            </section>

            <section className="form-section">
              <h3>Livraison</h3>
              <div className="form-grid">
            <div className="field">
              <label htmlFor={f("scheduled_date")}>Date de livraison{m.tournee_id ? " (celle de la tournée)" : ""}</label>
              <input id={f("scheduled_date")} name="scheduled_date" type="date" defaultValue={m.scheduled_date} required readOnly={Boolean(m.tournee_id)} />
            </div>
            <div className="field">
              <label htmlFor={f("scheduled_time")}>Heure de livraison</label>
              <input id={f("scheduled_time")} name="scheduled_time" type="time" defaultValue={m.scheduled_time ?? ""} />
            </div>
            <div className="field">
              <label htmlFor={f("delivery_window_start")}>Créneau début</label>
              <input id={f("delivery_window_start")} name="delivery_window_start" type="time" defaultValue={m.delivery_window_start ?? ""} />
            </div>
            <div className="field">
              <label htmlFor={f("delivery_window_end")}>Créneau fin</label>
              <input id={f("delivery_window_end")} name="delivery_window_end" type="time" defaultValue={m.delivery_window_end ?? ""} />
            </div>
            <div className="field">
              <label htmlFor={f("delivery_city")}>Ville de livraison</label>
              <input id={f("delivery_city")} name="delivery_city" defaultValue={m.delivery_city} required />
            </div>
            <div className="field">
              <label htmlFor={f("delivery_address")}>Adresse de livraison</label>
              <input id={f("delivery_address")} name="delivery_address" defaultValue={m.delivery_address ?? ""} />
            </div>
            <div className="field">
              <label htmlFor={f("delivery_contact")}>Contact livraison</label>
              <input id={f("delivery_contact")} name="delivery_contact" defaultValue={m.delivery_contact ?? ""} />
            </div>
            <div className="field">
              <label htmlFor={f("delivery_phone")}>Téléphone livraison</label>
              <input id={f("delivery_phone")} name="delivery_phone" type="tel" defaultValue={m.delivery_phone ?? ""} />
            </div>
              </div>
            </section>

            <section className="form-section">
              <h3>Marchandise</h3>
              <div className="form-grid">
            <div className="field">
              <label htmlFor={f("cargo_description")}>Marchandise</label>
              <input id={f("cargo_description")} name="cargo_description" defaultValue={m.cargo_description ?? ""} />
            </div>
            <div className="field">
              <label htmlFor={f("weight_kg")}>Poids (kg)</label>
              <input id={f("weight_kg")} name="weight_kg" type="number" step="0.1" min="0" defaultValue={m.weight_kg ?? ""} />
            </div>
            <div className="field">
              <label htmlFor={f("pallets")}>Palettes</label>
              <input id={f("pallets")} name="pallets" type="number" step="1" min="0" defaultValue={m.pallets ?? ""} />
            </div>
            <div className="field">
              <label htmlFor={f("parcels")}>Colis</label>
              <input id={f("parcels")} name="parcels" type="number" step="1" min="0" defaultValue={m.parcels ?? ""} />
            </div>
              </div>
            </section>

            <section className="form-section">
              <h3>Tarification et options</h3>
              <div className="form-grid">
            <div className="field">
              <label htmlFor={f("priority")}>Priorité</label>
              <select id={f("priority")} name="priority" defaultValue={m.priority}>
                <option>Urgente</option>
                <option>Haute</option>
                <option>Normale</option>
                <option>Basse</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor={f("distance_km")}>Distance (km)</label>
              <input id={f("distance_km")} name="distance_km" type="number" step="1" min="0" defaultValue={m.distance_km} />
            </div>
            <div className="field">
              <label htmlFor={f("price")}>Prix HT (€) — vide = grille tarifaire</label>
              <input id={f("price")} name="price" type="number" step="0.01" min="0" defaultValue={m.price_computed ? "" : m.price} placeholder="auto" />
            </div>
            <div className="field">
              <label htmlFor={f("requires_adr")}>Matières dangereuses</label>
              <label className="check-inline" htmlFor={f("requires_adr")}>
                <input id={f("requires_adr")} name="requires_adr" type="checkbox" value="on" defaultChecked={m.requires_adr === 1} />
                <span>Transport ADR (marchandise réglementée)</span>
              </label>
            </div>
            <div className="field full">
              <label htmlFor={f("notes")}>Notes</label>
              <textarea id={f("notes")} name="notes" rows={2} defaultValue={m.notes ?? ""} />
            </div>
              </div>
            </section>

            <div className="form-actions">
              <button className="button" type="submit"><Save size={16} aria-hidden="true" /> Enregistrer</button>
            </div>
          </form>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <tbody>
                <tr><th>Enlèvement</th><td>{m.pickup_address ? `${m.pickup_address}, ` : ""}{m.pickup_city}{m.pickup_contact ? ` · ${m.pickup_contact}` : ""}{m.pickup_phone ? ` · ${m.pickup_phone}` : ""}</td></tr>
                <tr><th>Livraison</th><td>{m.delivery_address ? `${m.delivery_address}, ` : ""}{m.delivery_city}{m.delivery_contact ? ` · ${m.delivery_contact}` : ""}{m.delivery_phone ? ` · ${m.delivery_phone}` : ""}</td></tr>
                <tr><th>Marchandise</th><td>{m.cargo_description ?? "—"}{m.weight_kg ? ` · ${m.weight_kg} kg` : ""}{m.pallets ? ` · ${m.pallets} palette(s)` : ""}{m.parcels ? ` · ${m.parcels} colis` : ""}{m.requires_adr ? " · ADR" : ""}</td></tr>
                <tr><th>Priorité</th><td>{m.priority}</td></tr>
                <tr><th>Notes</th><td>{m.notes ?? "—"}</td></tr>
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Historique de livraison</h2>
            <p>Chaque étape franchie par le chauffeur ou l'exploitation{m.delivered_at ? ` · clôturée le ${when(m.delivered_at)}` : ""}</p>
          </div>
        </div>
        {events.length === 0 ? (
          <p className="muted-note">Aucune étape enregistrée pour l'instant.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Quand</th><th>Étape</th><th>Détail</th></tr></thead>
              <tbody>
                {events.map((e) => (
                  <tr key={e.id}>
                    <td>{when(e.created_at)}</td>
                    <td className="strong-cell">{e.label}</td>
                    <td>{e.failure_reason ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
