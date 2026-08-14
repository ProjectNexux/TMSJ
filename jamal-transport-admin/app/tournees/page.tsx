import { Plus } from "lucide-react";
import { createTournee, updateTourneeStatus } from "@/app/actions";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { StatusPill } from "@/components/status-pill";
import { formatCurrency, formatDate, formatNumber, pct } from "@/lib/format";
import { getSiteOptions } from "@/lib/queries";
import { getClientOptions } from "@/lib/missions";
import { getDriverOptions, getTournees, getVehicleOptions, totalsOf } from "@/lib/tournees";

export const dynamic = "force-dynamic";

export default async function TourneesPage() {
  const tournees = await getTournees();
  const drivers = await getDriverOptions();
  const vehicles = await getVehicleOptions();
  const sites = await getSiteOptions();
  const clientOptions = await getClientOptions();
  const totals = totalsOf(tournees);

  return (
    <main className="page">
      <PageHeader eyebrow="Exploitation" title="Tournees" />

      <section className="stat-grid" aria-label="Indicateurs tournees">
        <StatCard label="Tournees" value={formatNumber(totals.count)} detail={`${formatNumber(totals.km)} km planifies`} tone="blue" />
        <StatCard label="Chiffre d'affaires" value={formatCurrency(totals.revenue)} detail="Revenu des tournees" tone="green" />
        <StatCard label="Couts" value={formatCurrency(totals.cost)} detail="Chauffeurs + vehicules + peages" tone="orange" />
        <StatCard
          label="Marge"
          value={formatCurrency(totals.margin)}
          detail={`${pct(totals.margin_pct)} de marge`}
          tone={totals.margin >= 0 ? "green" : "red"}
        />
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Planifier une tournee</h2>
            <p>Le chauffeur vient du module social, le vehicule de la flotte — la rentabilite se calcule automatiquement</p>
          </div>
        </div>
        <form action={createTournee} className="form-grid">
          <div className="field">
            <label htmlFor="name">Nom de la tournee</label>
            <input id="name" name="name" placeholder="ex: IDF Nord - boucle A" required />
          </div>
          <div className="field">
            <label htmlFor="site_id">Site</label>
            <select id="site_id" name="site_id" required>
              {sites.length === 0 ? <option value="">Crée d'abord un site</option> : null}
              {sites.map((site) => (
                <option key={site.id} value={site.id}>
                  {site.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="scheduled_date">Date</label>
            <input id="scheduled_date" name="scheduled_date" type="date" required />
          </div>
          <div className="field">
            <label htmlFor="driver_id">Chauffeur (social)</label>
            <select id="driver_id" name="driver_id" defaultValue="">
              <option value="">Non affecte</option>
              {drivers.map((driver) => (
                <option key={driver.id} value={driver.id}>
                  {driver.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="vehicle_id">Vehicule (flotte)</label>
            <select id="vehicle_id" name="vehicle_id" defaultValue="">
              <option value="">Non affecte</option>
              {vehicles.map((vehicle) => (
                <option key={vehicle.id} value={vehicle.id}>
                  {vehicle.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="client_id">Client (pour facturation)</label>
            <select id="client_id" name="client_id" defaultValue="">
              <option value="">Aucun</option>
              {clientOptions.map((c) => (
                <option key={c.id} value={c.id}>{c.label}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="km_estimated">Km estimes</label>
            <input id="km_estimated" name="km_estimated" type="number" step="1" min="0" defaultValue={150} />
          </div>
          <div className="field">
            <label htmlFor="hours_estimated">Heures estimees</label>
            <input id="hours_estimated" name="hours_estimated" type="number" step="0.5" min="0" defaultValue={7} />
          </div>
          <div className="field">
            <label htmlFor="revenue_flat">Forfait jour (€)</label>
            <input id="revenue_flat" name="revenue_flat" type="number" step="1" min="0" defaultValue={520} />
          </div>
          <div className="field">
            <label htmlFor="revenue_km_rate">Tarif km facture (€/km)</label>
            <input id="revenue_km_rate" name="revenue_km_rate" type="number" step="0.01" min="0" defaultValue={0.3} />
          </div>
          <div className="field">
            <label htmlFor="toll_cost">Peages (€)</label>
            <input id="toll_cost" name="toll_cost" type="number" step="1" min="0" defaultValue={0} />
          </div>
          <div className="full">
            <button className="button" type="submit">
              <Plus size={16} aria-hidden="true" />
              Planifier
            </button>
          </div>
        </form>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Tournees et rentabilite</h2>
            <p>Revenu vs cout chauffeur + vehicule + peages, par tournee</p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Reference</th>
                <th>Tournee</th>
                <th>Date</th>
                <th>Chauffeur</th>
                <th>Vehicule</th>
                <th>Km</th>
                <th>CA</th>
                <th>Couts</th>
                <th>Marge</th>
                <th>Etat</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {tournees.map((tournee) => (
                <tr key={tournee.id}>
                  <td className="strong-cell">{tournee.reference}</td>
                  <td>
                    {tournee.name}
                    <div className="muted-note">
                      {tournee.company_name} · {tournee.site_name}
                      {tournee.contractor_name ? ` · ST: ${tournee.contractor_name}` : ""}
                    </div>
                  </td>
                  <td>{formatDate(tournee.scheduled_date)}</td>
                  <td>{tournee.driver_name ?? "Non affecte"}</td>
                  <td>{tournee.vehicle_plate ?? "Non affecte"}</td>
                  <td>{formatNumber(tournee.km_estimated)}</td>
                  <td>{formatCurrency(tournee.profitability.revenue)}</td>
                  <td>{formatCurrency(tournee.profitability.total_cost)}</td>
                  <td className={tournee.profitability.margin >= 0 ? "margin-positive" : "margin-negative"}>
                    {formatCurrency(tournee.profitability.margin)}
                    <div className="muted-note">
                      {tournee.profitability.revenue > 0 ? pct(tournee.profitability.margin_pct) : "aucun tarif saisi"}
                    </div>
                  </td>
                  <td>
                    <StatusPill value={tournee.status} />
                  </td>
                  <td>
                    <form action={updateTourneeStatus} className="inline-form">
                      <input type="hidden" name="id" value={tournee.id} />
                      <select name="status" defaultValue={tournee.status} aria-label="Changer le statut">
                        <option>Planifiee</option>
                        <option>En cours</option>
                        <option>Terminee</option>
                        <option>Annulee</option>
                      </select>
                      <button className="button ghost" type="submit">
                        OK
                      </button>
                    </form>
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
