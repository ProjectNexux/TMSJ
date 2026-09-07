import Link from "next/link";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { createMission } from "@/app/actions";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { StatusPill } from "@/components/status-pill";
import { formatCurrency, formatDate, formatNumber } from "@/lib/format";
import { getSiteOptions } from "@/lib/queries";
import { getDriverOptions, getVehicleOptions, shiftIso, windowFromParams } from "@/lib/tournees";
import { defaultMissionWindow, getClientOptions, getMissions, missionStats, MISSIONS_LIMIT, type MissionRow } from "@/lib/missions";
import { modulePageGuard } from "@/lib/session";
import { EmptyState } from "@/components/empty-state";

export const dynamic = "force-dynamic";

/**
 * Liste des missions sur une fenêtre de dates (défaut −7 / +14 jours), 300
 * lignes par page. Aucune action en ligne : l'affectation, le rattachement et
 * les statuts se font sur la fiche — 20 000 missions × 3 listes déroulantes
 * mettaient la page à genoux.
 */
export default async function MissionsPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; page?: string }> }) {
  // Écran du module Exploitation : refusé si le module n'est pas activé.
  await modulePageGuard("exploitation");
  const params = await searchParams;
  const window = windowFromParams(params, defaultMissionWindow());
  const page = Math.max(1, Number.parseInt(params.page ?? "1", 10) || 1);
  const [{ missions, hasMore }, clients, sites, drivers, vehicles] = await Promise.all([
    getMissions(window, page),
    getClientOptions(),
    getSiteOptions(),
    getDriverOptions(),
    getVehicleOptions(),
  ]);
  const stats = missionStats(missions);

  const active = missions.filter((m) => m.status === "Affectee" || m.status === "En cours");
  const toAssign = missions.filter((m) => m.status === "Brouillon");
  const history = missions.filter((m) => ["Livree", "Echec", "Annulee"].includes(m.status));
  const span = Math.round((Date.parse(window.to) - Date.parse(window.from)) / 86400000) + 1;
  const link = (from: string, to: string, p = 1) => `/missions?from=${from}&to=${to}${p > 1 ? `&page=${p}` : ""}`;

  return (
    <main className="page">
      <PageHeader eyebrow="Exploitation" title="Missions" />

      <nav className="period-switch" aria-label="Fenêtre de dates">
        <Link href={link(shiftIso(window.from, -span), shiftIso(window.to, -span))} className="period-chip">
          <ChevronLeft size={14} aria-hidden="true" /> Période précédente
        </Link>
        <Link href="/missions" className="period-chip active">Autour d'aujourd'hui</Link>
        <Link href={link(shiftIso(window.from, span), shiftIso(window.to, span))} className="period-chip">
          Période suivante <ChevronRight size={14} aria-hidden="true" />
        </Link>
        <form method="get" action="/missions" className="inline-form">
          <input type="date" name="from" defaultValue={window.from} aria-label="Du" />
          <input type="date" name="to" defaultValue={window.to} aria-label="Au" />
          <button className="button ghost" type="submit">Afficher</button>
        </form>
        <span className="muted-note">
          {formatDate(window.from)} → {formatDate(window.to)} · {missions.length} mission(s){page > 1 ? ` · page ${page}` : ""}
        </span>
      </nav>

      <section className="stat-grid" aria-label="Indicateurs missions">
        <StatCard label="Missions" value={formatNumber(stats.total)} detail={`${formatNumber(stats.km)} km sur la période`} tone="blue" />
        <StatCard label="Actives" value={formatNumber(stats.active)} detail="Affectées + en cours" tone="orange" />
        <StatCard label="À affecter" value={formatNumber(stats.to_assign)} detail="Brouillons sans chauffeur" tone="red" />
        <StatCard label="Livrées" value={formatNumber(stats.delivered)} detail={`${formatCurrency(stats.delivered_revenue)} de CA`} tone="green" />
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Créer une mission</h2>
            <p>Un ordre de transport client — affectable ensuite à un chauffeur, un véhicule et une tournée depuis sa fiche</p>
          </div>
        </div>
        <form action={createMission} className="form-grid">
          <div className="field">
            <label htmlFor="client_id">Client</label>
            <select id="client_id" name="client_id" required>
              {clients.length === 0 ? <option value="">Crée d'abord un client</option> : null}
              {clients.map((c) => (
                <option key={c.id} value={c.id}>{c.label}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="site_id">Site</label>
            <select id="site_id" name="site_id" required>
              {sites.length === 0 ? <option value="">Crée d'abord un site</option> : null}
              {sites.map((s) => (
                <option key={s.id} value={s.id}>{s.label}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="client_order_ref">Réf. commande client</label>
            <input id="client_order_ref" name="client_order_ref" placeholder="N° de commande / BL" />
          </div>
          <div className="field">
            <label htmlFor="pickup_date">Date d'enlèvement</label>
            <input id="pickup_date" name="pickup_date" type="date" />
          </div>
          <div className="field">
            <label htmlFor="pickup_time">Heure d'enlèvement</label>
            <input id="pickup_time" name="pickup_time" type="time" />
          </div>
          <div className="field">
            <label htmlFor="scheduled_date">Date de livraison</label>
            <input id="scheduled_date" name="scheduled_date" type="date" required />
          </div>
          <div className="field">
            <label htmlFor="scheduled_time">Heure de livraison</label>
            <input id="scheduled_time" name="scheduled_time" type="time" />
          </div>
          <div className="field">
            <label htmlFor="delivery_window_start">Créneau de livraison (début)</label>
            <input id="delivery_window_start" name="delivery_window_start" type="time" />
          </div>
          <div className="field">
            <label htmlFor="delivery_window_end">Créneau de livraison (fin)</label>
            <input id="delivery_window_end" name="delivery_window_end" type="time" />
          </div>
          <div className="field">
            <label htmlFor="pickup_city">Ville d'enlèvement</label>
            <input id="pickup_city" name="pickup_city" required />
          </div>
          <div className="field">
            <label htmlFor="pickup_address">Adresse d'enlèvement</label>
            <input id="pickup_address" name="pickup_address" placeholder="Rue, code postal" />
          </div>
          <div className="field">
            <label htmlFor="pickup_contact">Contact enlèvement</label>
            <input id="pickup_contact" name="pickup_contact" placeholder="Nom sur place" />
          </div>
          <div className="field">
            <label htmlFor="pickup_phone">Téléphone enlèvement</label>
            <input id="pickup_phone" name="pickup_phone" type="tel" />
          </div>
          <div className="field">
            <label htmlFor="delivery_city">Ville de livraison</label>
            <input id="delivery_city" name="delivery_city" required />
          </div>
          <div className="field">
            <label htmlFor="delivery_address">Adresse de livraison</label>
            <input id="delivery_address" name="delivery_address" placeholder="Rue, code postal — affichée au chauffeur" />
          </div>
          <div className="field">
            <label htmlFor="delivery_contact">Contact livraison</label>
            <input id="delivery_contact" name="delivery_contact" placeholder="Nom du destinataire" />
          </div>
          <div className="field">
            <label htmlFor="delivery_phone">Téléphone livraison</label>
            <input id="delivery_phone" name="delivery_phone" type="tel" />
          </div>
          <div className="field">
            <label htmlFor="cargo_description">Marchandise</label>
            <input id="cargo_description" name="cargo_description" placeholder="ex: 12 palettes sec" />
          </div>
          <div className="field">
            <label htmlFor="weight_kg">Poids (kg)</label>
            <input id="weight_kg" name="weight_kg" type="number" step="0.1" min="0" />
          </div>
          <div className="field">
            <label htmlFor="pallets">Palettes</label>
            <input id="pallets" name="pallets" type="number" step="1" min="0" />
          </div>
          <div className="field">
            <label htmlFor="parcels">Colis</label>
            <input id="parcels" name="parcels" type="number" step="1" min="0" />
          </div>
          <div className="field">
            <label htmlFor="priority">Priorité</label>
            <select id="priority" name="priority" defaultValue="Normale">
              <option>Urgente</option>
              <option>Haute</option>
              <option>Normale</option>
              <option>Basse</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="distance_km">Distance (km)</label>
            <input id="distance_km" name="distance_km" type="number" step="1" min="0" defaultValue={0} />
          </div>
          <div className="field">
            <label htmlFor="price">Prix HT (€) — vide = calcul auto (grille tarifaire)</label>
            <input id="price" name="price" type="number" step="0.01" min="0" placeholder="auto" />
          </div>
          <div className="field">
            <label htmlFor="driver_id">Chauffeur (optionnel)</label>
            <select id="driver_id" name="driver_id" defaultValue="">
              <option value="">Non affecté</option>
              {drivers.map((d) => (
                <option key={d.id} value={d.id}>{d.label}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="vehicle_id">Véhicule (optionnel)</label>
            <select id="vehicle_id" name="vehicle_id" defaultValue="">
              <option value="">Non affecté</option>
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>{v.label}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="requires_adr">Matières dangereuses</label>
            <label className="muted-note">
              <input id="requires_adr" name="requires_adr" type="checkbox" value="on" /> Transport ADR (majoration tarifaire)
            </label>
          </div>
          <div className="field full">
            <label htmlFor="notes">Notes</label>
            <textarea id="notes" name="notes" rows={2} placeholder="Consignes de livraison, accès, contact sur place…" />
          </div>
          <div className="full">
            <button className="button" type="submit">
              <Plus size={16} aria-hidden="true" />
              Créer la mission
            </button>
          </div>
        </form>
      </section>

      <MissionTable title="Missions actives" subtitle="Affectées et en cours de réalisation" missions={active} />
      <MissionTable title="À affecter" subtitle="Brouillons sans chauffeur ni véhicule" missions={toAssign} />
      <MissionTable title="Historique" subtitle="Missions livrées, en échec ou annulées" missions={history} />

      {page > 1 || hasMore ? (
        <nav className="period-switch" aria-label="Pagination">
          {page > 1 ? (
            <Link href={link(window.from, window.to, page - 1)} className="period-chip">
              <ChevronLeft size={14} aria-hidden="true" /> Page précédente
            </Link>
          ) : null}
          {hasMore ? (
            <Link href={link(window.from, window.to, page + 1)} className="period-chip">
              Page suivante <ChevronRight size={14} aria-hidden="true" />
            </Link>
          ) : null}
          <span className="muted-note">{MISSIONS_LIMIT} missions par page — réduis la fenêtre de dates pour une liste plus courte</span>
        </nav>
      ) : null}
    </main>
  );
}

function MissionTable({ title, subtitle, missions }: { title: string; subtitle: string; missions: MissionRow[] }) {
  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2>{title}</h2>
          <p>{subtitle}</p>
        </div>
      </div>
      <div className="table-wrap">
        <table className="data-table table-cards">
          <thead>
            <tr>
              <th>Référence</th>
              <th>Client</th>
              <th>Trajet</th>
              <th>Date</th>
              <th>Chauffeur / Véhicule</th>
              <th>Tournée</th>
              <th className="num">Prix HT</th>
              <th>Suivi</th>
              <th>État</th>
            </tr>
          </thead>
          <tbody>
            {missions.length === 0 ? (
              <tr><td colSpan={9}><EmptyState title="Aucune mission sur la période" hint="Élargis la période, ou crée un ordre de transport avec le formulaire au-dessus." /></td></tr>
            ) : (
              missions.map((mission) => (
                <tr key={mission.id}>
                  <td className="strong-cell" data-label="Référence">
                    <Link href={`/missions/${mission.id}`}>{mission.reference}</Link>
                    {mission.priority !== "Normale" ? (
                      <div className="muted-note">
                        <StatusPill value={mission.priority} />
                      </div>
                    ) : null}
                  </td>
                  <td data-label="Client">
                    {mission.client_name ?? "—"}
                    {mission.client_order_ref ? <div className="muted-note">Réf. {mission.client_order_ref}</div> : null}
                  </td>
                  <td data-label="Trajet">
                    {mission.pickup_city} → {mission.delivery_city}
                    {mission.cargo_description ? <div className="muted-note">{mission.cargo_description}</div> : null}
                  </td>
                  <td data-label="Date">
                    {formatDate(mission.scheduled_date)}
                    {mission.scheduled_time ? <div className="muted-note">{mission.scheduled_time}</div> : null}
                    {mission.delivery_window_start ? (
                      <div className="muted-note">créneau {mission.delivery_window_start}{mission.delivery_window_end ? ` – ${mission.delivery_window_end}` : ""}</div>
                    ) : null}
                  </td>
                  <td data-label="Chauffeur / Véhicule">
                    {mission.driver_name ?? "Non affecté"}
                    <div className="muted-note">{mission.vehicle_plate ?? ""}</div>
                  </td>
                  <td data-label="Tournée">
                    {mission.tournee_id ? <Link href={`/tournees/${mission.tournee_id}`}>{mission.tournee_reference ?? "Tournée"}</Link> : "—"}
                  </td>
                  <td className="num" data-label="Prix HT">{formatCurrency(mission.price)}</td>
                  <td data-label="Suivi">
                    {mission.tracking_token ? (
                      <a href={`/suivi/${mission.tracking_token}`} target="_blank" rel="noreferrer" className="muted-note">
                        Lien de suivi
                      </a>
                    ) : (
                      "—"
                    )}
                    {["Livree", "Echec"].includes(mission.status) ? (
                      <>
                        <br />
                        <Link href={`/missions/${mission.id}/pod`} className="muted-note" title="Preuve de livraison">
                          Preuve (POD)
                        </Link>
                      </>
                    ) : null}
                  </td>
                  <td data-label="État">
                    <StatusPill value={mission.status} />
                    {mission.billing_status === "Facturee" ? <div className="muted-note">Facturée</div> : null}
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
