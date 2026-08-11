import { PageHeader } from "@/components/page-header";
import { StatusPill } from "@/components/status-pill";
import { formatDate, formatNumber } from "@/lib/format";
import { getTotals, getVehicles } from "@/lib/queries";
import { StatCard } from "@/components/stat-card";

export const dynamic = "force-dynamic";

export default async function VehiclesPage() {
  const totals = await getTotals();
  const vehicles = await getVehicles();
  const maintenance = vehicles.filter((vehicle) => vehicle.status === "Maintenance").length;

  return (
    <main className="page">
      <PageHeader eyebrow="Flotte" title="Vehicules" />

      <section className="stat-grid">
        <StatCard label="Vehicules suivis" value={formatNumber(totals.vehicles)} tone="green" />
        <StatCard label="En maintenance" value={formatNumber(maintenance)} tone="orange" />
        <StatCard label="Sites" value={formatNumber(totals.sites)} tone="blue" />
        <StatCard label="Tournees / mois" value={formatNumber(totals.monthly_routes)} tone="red" />
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Flotte detaillee</h2>
            <p>Vehicules, controles et assurances</p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Immatriculation</th>
                <th>Modele</th>
                <th>Annee</th>
                <th>VIN</th>
                <th>Carburant</th>
                <th>PTAC</th>
                <th>Acquisition</th>
                <th>Societe</th>
                <th>Site</th>
                <th>Kilometrage</th>
                <th>Controle</th>
                <th>Assurance</th>
                <th>PJ</th>
                <th>Etat</th>
              </tr>
            </thead>
            <tbody>
              {vehicles.map((vehicle) => (
                <tr key={vehicle.id}>
                  <td className="strong-cell">{vehicle.plate}</td>
                  <td>
                    {vehicle.brand} {vehicle.model}
                  </td>
                  <td>{vehicle.year ?? "—"}</td>
                  <td style={{ fontFamily: "monospace", fontSize: 12 }}>
                    {vehicle.vin ?? "—"}
                  </td>
                  <td>{vehicle.fuel_type ?? "—"}</td>
                  <td>{vehicle.ptac != null ? `${vehicle.ptac} t` : "—"}</td>
                  <td>
                    {vehicle.acquisition_type ?? "—"}
                    {vehicle.acquisition_date ? ` (${formatDate(vehicle.acquisition_date)})` : ""}
                  </td>
                  <td>{vehicle.company_name}</td>
                  <td>{vehicle.site_name}</td>
                  <td>{formatNumber(vehicle.mileage)} km</td>
                  <td>{formatDate(vehicle.next_inspection)}</td>
                  <td>{formatDate(vehicle.insurance_due_date)}</td>
                  <td>
                    <span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {vehicle.registration_doc && (
                        <a href={vehicle.registration_doc} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>CG</a>
                      )}
                      {vehicle.insurance_doc && (
                        <a href={vehicle.insurance_doc} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>Ass.</a>
                      )}
                      {vehicle.inspection_doc && (
                        <a href={vehicle.inspection_doc} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>CT</a>
                      )}
                      {!vehicle.registration_doc && !vehicle.insurance_doc && !vehicle.inspection_doc && "—"}
                    </span>
                  </td>
                  <td>
                    <StatusPill value={vehicle.status} />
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
