import { Plus, Wrench } from "lucide-react";
import { createMaintenance, createVehicle, saveVehicleCosts } from "@/app/actions";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { StatusPill } from "@/components/status-pill";
import { formatCurrency, formatDate, formatNumber } from "@/lib/format";
import { getSiteOptions, getVehicles } from "@/lib/queries";
import { getFleetAlerts, getMaintenanceRecords, MAINTENANCE_TYPES } from "@/lib/fleet";

export const dynamic = "force-dynamic";

export default async function VehiclesPage() {
  const vehicles = await getVehicles(200);
  const sites = await getSiteOptions();
  const alerts = await getFleetAlerts();
  const maintenance = await getMaintenanceRecords();
  const active = vehicles.filter((v) => v.status === "Actif").length;
  const inMaintenance = vehicles.filter((v) => v.status === "Maintenance").length;

  return (
    <main className="page">
      <PageHeader eyebrow="Flotte" title="Vehicules" />

      <section className="stat-grid" aria-label="Indicateurs flotte">
        <StatCard label="Véhicules" value={formatNumber(vehicles.length)} detail={`${formatNumber(active)} actifs`} tone="blue" />
        <StatCard label="En maintenance" value={formatNumber(inMaintenance)} detail="Immobilisés" tone="orange" />
        <StatCard label="Alertes échéances" value={formatNumber(alerts.length)} detail="CT, assurance, entretien sous 30 j" tone={alerts.length > 0 ? "red" : "green"} />
        <StatCard label="Interventions suivies" value={formatNumber(maintenance.length)} detail="Carnet de maintenance" tone="green" />
      </section>

      {alerts.length > 0 ? (
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2>Échéances à traiter</h2>
              <p>Contrôles techniques, assurances et entretiens sous 30 jours (ou dépassés)</p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr><th>Véhicule</th><th>Site</th><th>Type</th><th>Échéance</th><th>État</th></tr>
              </thead>
              <tbody>
                {alerts.map((alert) => (
                  <tr key={`${alert.vehicle_id}-${alert.kind}`}>
                    <td className="strong-cell">{alert.plate}</td>
                    <td>{alert.site_name}</td>
                    <td>{alert.kind}</td>
                    <td>{formatDate(alert.due_date)}</td>
                    <td><StatusPill value={alert.overdue ? "Manquant" : "Expire bientot"} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <section className="grid-2">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Ajouter un véhicule</h2>
              <p>Avec ses coûts d'exploitation — ils alimentent la rentabilité des tournées</p>
            </div>
          </div>
          <form action={createVehicle} className="form-grid">
            <div className="field">
              <label htmlFor="plate">Immatriculation</label>
              <input id="plate" name="plate" placeholder="AA-123-BB" required />
            </div>
            <div className="field">
              <label htmlFor="v_site">Site</label>
              <select id="v_site" name="site_id" required>
                {sites.length === 0 ? <option value="">Crée d'abord un site</option> : null}
                {sites.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="brand">Marque</label>
              <input id="brand" name="brand" placeholder="Renault" />
            </div>
            <div className="field">
              <label htmlFor="model">Modèle</label>
              <input id="model" name="model" placeholder="Master" />
            </div>
            <div className="field">
              <label htmlFor="mileage">Kilométrage</label>
              <input id="mileage" name="mileage" type="number" min="0" defaultValue={0} />
            </div>
            <div className="field">
              <label htmlFor="fuel_type">Énergie</label>
              <select id="fuel_type" name="fuel_type" defaultValue="Diesel">
                <option>Diesel</option>
                <option>Electrique</option>
                <option>Hybride</option>
                <option>GPL</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="next_inspection">Prochain CT</label>
              <input id="next_inspection" name="next_inspection" type="date" />
            </div>
            <div className="field">
              <label htmlFor="insurance_due_date">Fin d'assurance</label>
              <input id="insurance_due_date" name="insurance_due_date" type="date" />
            </div>
            <div className="field">
              <label htmlFor="monthly_cost">Coût fixe mensuel (€)</label>
              <input id="monthly_cost" name="monthly_cost" type="number" step="1" min="0" defaultValue={890} />
            </div>
            <div className="field">
              <label htmlFor="cost_per_km">Coût au km (€/km)</label>
              <input id="cost_per_km" name="cost_per_km" type="number" step="0.01" min="0" defaultValue={0.28} />
            </div>
            <div className="full">
              <button className="button" type="submit"><Plus size={16} aria-hidden="true" />Ajouter</button>
            </div>
          </form>
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Saisir une intervention</h2>
              <p>Révision, pneus, freins, CT… — alimente le carnet et les échéances</p>
            </div>
          </div>
          <form action={createMaintenance} className="form-grid">
            <div className="field">
              <label htmlFor="m_vehicle">Véhicule</label>
              <select id="m_vehicle" name="vehicle_id" required>
                {vehicles.map((v) => <option key={v.id} value={v.id}>{v.plate} · {v.brand} {v.model}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="m_type">Type</label>
              <select id="m_type" name="type" defaultValue="Revision">
                {MAINTENANCE_TYPES.map((t) => <option key={t}>{t}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="m_date">Date</label>
              <input id="m_date" name="date" type="date" required />
            </div>
            <div className="field">
              <label htmlFor="m_cost">Coût HT (€)</label>
              <input id="m_cost" name="cost" type="number" step="1" min="0" defaultValue={0} />
            </div>
            <div className="field">
              <label htmlFor="m_mileage">Km au compteur</label>
              <input id="m_mileage" name="mileage" type="number" min="0" />
            </div>
            <div className="field">
              <label htmlFor="m_provider">Prestataire</label>
              <input id="m_provider" name="provider" />
            </div>
            <div className="field">
              <label htmlFor="m_next">Prochaine échéance</label>
              <input id="m_next" name="next_date" type="date" />
            </div>
            <div className="full">
              <button className="button" type="submit"><Wrench size={16} aria-hidden="true" />Enregistrer l'intervention</button>
            </div>
          </form>
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Flotte et coûts d'exploitation</h2>
            <p>Statut, kilométrage et coûts modifiables en ligne — utilisés par la marge des tournées</p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Immatriculation</th>
                <th>Modèle</th>
                <th>Site</th>
                <th>CT</th>
                <th>Assurance</th>
                <th>Statut / Km / Coût mois / Coût km</th>
              </tr>
            </thead>
            <tbody>
              {vehicles.length === 0 ? (
                <tr><td colSpan={6}>Aucun véhicule dans cet espace — ajoute le premier ci-dessus</td></tr>
              ) : (
                vehicles.map((vehicle) => (
                  <tr key={vehicle.id}>
                    <td className="strong-cell">{vehicle.plate}</td>
                    <td>{vehicle.brand} {vehicle.model}</td>
                    <td>{vehicle.site_name}</td>
                    <td>{formatDate(vehicle.next_inspection)}</td>
                    <td>{formatDate(vehicle.insurance_due_date)}</td>
                    <td>
                      <form action={saveVehicleCosts} className="inline-form">
                        <input type="hidden" name="id" value={vehicle.id} />
                        <select name="status" defaultValue={vehicle.status} aria-label="Statut" title="Statut">
                          <option>Actif</option>
                          <option>Maintenance</option>
                          <option>Hors service</option>
                        </select>
                        <input name="mileage" type="number" min="0" defaultValue={vehicle.mileage} aria-label="Kilométrage" title="Kilométrage" />
                        <input name="monthly_cost" type="number" step="1" min="0" defaultValue={(vehicle as any).monthly_cost ?? 0} aria-label="Coût mensuel" title="Coût fixe mensuel (€)" />
                        <input name="cost_per_km" type="number" step="0.01" min="0" defaultValue={(vehicle as any).cost_per_km ?? 0} aria-label="Coût au km" title="Coût au km (€/km)" />
                        <button className="button ghost" type="submit">OK</button>
                      </form>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Carnet de maintenance</h2>
            <p>Historique des interventions de la flotte</p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr><th>Date</th><th>Véhicule</th><th>Type</th><th>Coût</th><th>Km</th><th>Prestataire</th><th>Prochaine échéance</th></tr>
            </thead>
            <tbody>
              {maintenance.length === 0 ? (
                <tr><td colSpan={7}>Aucune intervention enregistrée</td></tr>
              ) : (
                maintenance.map((m) => (
                  <tr key={m.id}>
                    <td>{formatDate(m.date)}</td>
                    <td className="strong-cell">{m.vehicle_plate}</td>
                    <td>{m.type}</td>
                    <td>{formatCurrency(m.cost)}</td>
                    <td>{m.mileage ? formatNumber(m.mileage) : "—"}</td>
                    <td>{m.provider ?? "—"}</td>
                    <td>{m.next_date ? formatDate(m.next_date) : "—"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
