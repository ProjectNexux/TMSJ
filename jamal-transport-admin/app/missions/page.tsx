import { Plus } from "lucide-react";
import { assignMission, attachMissionToTournee, createMission, updateMissionStatus } from "@/app/actions";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { StatusPill } from "@/components/status-pill";
import { formatCurrency, formatDate, formatNumber } from "@/lib/format";
import { getSiteOptions } from "@/lib/queries";
import { getDriverOptions, getVehicleOptions } from "@/lib/tournees";
import { getClientOptions, getMissions, getOpenTourneeOptions, missionStats, type MissionRow } from "@/lib/missions";

export const dynamic = "force-dynamic";

export default async function MissionsPage() {
  const missions = await getMissions();
  const clients = await getClientOptions();
  const sites = await getSiteOptions();
  const drivers = await getDriverOptions();
  const vehicles = await getVehicleOptions();
  const tournees = await getOpenTourneeOptions();
  const stats = missionStats(missions);

  const active = missions.filter((m) => m.status === "Affectee" || m.status === "En cours");
  const toAssign = missions.filter((m) => m.status === "Brouillon");
  const history = missions.filter((m) => ["Livree", "Echec", "Annulee"].includes(m.status));

  return (
    <main className="page">
      <PageHeader eyebrow="Exploitation" title="Missions" />

      <section className="stat-grid" aria-label="Indicateurs missions">
        <StatCard label="Missions" value={formatNumber(stats.total)} detail={`${formatNumber(stats.km)} km au total`} tone="blue" />
        <StatCard label="Actives" value={formatNumber(stats.active)} detail="Affectées + en cours" tone="orange" />
        <StatCard label="À affecter" value={formatNumber(stats.to_assign)} detail="Brouillons sans chauffeur" tone="red" />
        <StatCard label="Livrées" value={formatNumber(stats.delivered)} detail={`${formatCurrency(stats.delivered_revenue)} de CA`} tone="green" />
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Créer une mission</h2>
            <p>Un ordre de transport client — affectable à un chauffeur, un véhicule et une tournée</p>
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
            <label htmlFor="scheduled_date">Date</label>
            <input id="scheduled_date" name="scheduled_date" type="date" required />
          </div>
          <div className="field">
            <label htmlFor="scheduled_time">Heure</label>
            <input id="scheduled_time" name="scheduled_time" type="time" />
          </div>
          <div className="field">
            <label htmlFor="pickup_city">Ville d'enlèvement</label>
            <input id="pickup_city" name="pickup_city" required />
          </div>
          <div className="field">
            <label htmlFor="delivery_city">Ville de livraison</label>
            <input id="delivery_city" name="delivery_city" required />
          </div>
          <div className="field">
            <label htmlFor="cargo_description">Marchandise</label>
            <input id="cargo_description" name="cargo_description" placeholder="ex: 12 palettes sec" />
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
          <div className="full">
            <button className="button" type="submit">
              <Plus size={16} aria-hidden="true" />
              Créer la mission
            </button>
          </div>
        </form>
      </section>

      <MissionTable
        title="Missions actives"
        subtitle="Affectées et en cours de réalisation"
        missions={active}
        drivers={drivers}
        vehicles={vehicles}
        tournees={tournees}
      />
      <MissionTable
        title="À affecter"
        subtitle="Brouillons sans chauffeur ni véhicule"
        missions={toAssign}
        drivers={drivers}
        vehicles={vehicles}
        tournees={tournees}
      />
      <MissionTable
        title="Historique"
        subtitle="Missions livrées, en échec ou annulées"
        missions={history}
        drivers={drivers}
        vehicles={vehicles}
        tournees={tournees}
        readonly
      />
    </main>
  );
}

type Option = { id: string; label: string };

function MissionTable({
  title,
  subtitle,
  missions,
  drivers,
  vehicles,
  tournees,
  readonly = false,
}: {
  title: string;
  subtitle: string;
  missions: MissionRow[];
  drivers: Option[];
  vehicles: Option[];
  tournees: Option[];
  readonly?: boolean;
}) {
  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2>{title}</h2>
          <p>{subtitle}</p>
        </div>
      </div>
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Référence</th>
              <th>Client</th>
              <th>Trajet</th>
              <th>Date</th>
              <th>Chauffeur / Véhicule</th>
              <th>Tournée</th>
              <th>Prix HT</th>
              <th>Suivi client</th>
              <th>État</th>
              {readonly ? null : <th>Actions</th>}
            </tr>
          </thead>
          <tbody>
            {missions.length === 0 ? (
              <tr><td colSpan={readonly ? 9 : 10}>Aucune mission</td></tr>
            ) : (
              missions.map((mission) => (
                <tr key={mission.id}>
                  <td className="strong-cell">
                    {mission.reference}
                    {mission.priority !== "Normale" ? (
                      <div className="muted-note">
                        <StatusPill value={mission.priority} />
                      </div>
                    ) : null}
                  </td>
                  <td>{mission.client_name ?? "—"}</td>
                  <td>
                    {mission.pickup_city} → {mission.delivery_city}
                    {mission.cargo_description ? <div className="muted-note">{mission.cargo_description}</div> : null}
                  </td>
                  <td>
                    {formatDate(mission.scheduled_date)}
                    {mission.scheduled_time ? <div className="muted-note">{mission.scheduled_time}</div> : null}
                  </td>
                  <td>
                    {readonly ? (
                      <>
                        {mission.driver_name ?? "Non affecté"}
                        <div className="muted-note">{mission.vehicle_plate ?? ""}</div>
                      </>
                    ) : (
                      <form action={assignMission} className="inline-form">
                        <input type="hidden" name="id" value={mission.id} />
                        <select name="driver_id" defaultValue={mission.driver_id ?? ""} aria-label="Chauffeur">
                          <option value="">Chauffeur…</option>
                          {drivers.map((d) => (
                            <option key={d.id} value={d.id}>{d.label}</option>
                          ))}
                        </select>
                        <select name="vehicle_id" defaultValue={mission.vehicle_id ?? ""} aria-label="Véhicule">
                          <option value="">Véhicule…</option>
                          {vehicles.map((v) => (
                            <option key={v.id} value={v.id}>{v.label}</option>
                          ))}
                        </select>
                        <button className="button ghost" type="submit">OK</button>
                      </form>
                    )}
                  </td>
                  <td>
                    {readonly ? (
                      mission.tournee_reference ?? "—"
                    ) : (
                      <form action={attachMissionToTournee} className="inline-form">
                        <input type="hidden" name="id" value={mission.id} />
                        <select name="tournee_id" defaultValue={mission.tournee_id ?? ""} aria-label="Tournée">
                          <option value="">Aucune</option>
                          {tournees.map((t) => (
                            <option key={t.id} value={t.id}>{t.label}</option>
                          ))}
                        </select>
                        <button className="button ghost" type="submit">OK</button>
                      </form>
                    )}
                  </td>
                  <td>{formatCurrency(mission.price)}</td>
                  <td>
                    {mission.tracking_token ? (
                      <a href={`/suivi/${mission.tracking_token}`} target="_blank" rel="noreferrer" className="muted-note">
                        Lien de suivi
                      </a>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td><StatusPill value={mission.status} /></td>
                  {readonly ? null : (
                    <td>
                      <form action={updateMissionStatus} className="inline-form">
                        <input type="hidden" name="id" value={mission.id} />
                        <select name="status" defaultValue={mission.status} aria-label="Statut">
                          <option>Brouillon</option>
                          <option>Affectee</option>
                          <option>En cours</option>
                          <option>Livree</option>
                          <option>Echec</option>
                          <option>Annulee</option>
                        </select>
                        <button className="button ghost" type="submit">OK</button>
                      </form>
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
