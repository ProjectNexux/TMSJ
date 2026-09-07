import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { StatusPill } from "@/components/status-pill";
import { formatDate, formatNumber } from "@/lib/format";
import { getCompanyById, getVehiclesByCompany } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function CompanyVehiclesPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [company, vehicles] = await Promise.all([getCompanyById(id), getVehiclesByCompany(id)]);
  if (!company) notFound();
  const maintenance = vehicles.filter((v) => v.status === "Maintenance").length;
  const active = vehicles.filter((v) => v.status === "Actif").length;
  const sitesCovered = new Set(vehicles.map((v) => v.site_name)).size;

  return (
    <main className="page">
      <PageHeader eyebrow={company.name} title="Flotte" />

      <section className="stat-grid">
        <StatCard label="Véhicules" value={formatNumber(vehicles.length)} tone="green" />
        <StatCard label="Actifs" value={formatNumber(active)} tone="blue" />
        <StatCard label="Maintenance" value={formatNumber(maintenance)} tone="orange" />
        <StatCard label="Sites" value={formatNumber(sitesCovered)} tone="red" />
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Flotte detaillee</h2>
            <p>Controles et assurances — {company.name}</p>
          </div>
        </div>
        {vehicles.length > 0 ? (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Immatriculation</th>
                  <th>Modèle</th>
                  <th>Site</th>
                  <th>Kilométrage</th>
                  <th>Contrôle</th>
                  <th>Assurance</th>
                  <th>État</th>
                </tr>
              </thead>
              <tbody>
                {vehicles.map((vehicle) => (
                  <tr key={vehicle.id}>
                    <td className="strong-cell">{vehicle.plate}</td>
                    <td>
                      {vehicle.brand} {vehicle.model}
                    </td>
                    <td>{vehicle.site_name}</td>
                    <td>{formatNumber(vehicle.mileage)} km</td>
                    <td>{formatDate(vehicle.next_inspection)}</td>
                    <td>{formatDate(vehicle.insurance_due_date)}</td>
                    <td>
                      <StatusPill value={vehicle.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted" style={{ fontSize: 14 }}>Aucun vehicule rattache a {company.name}.</p>
        )}
      </section>
    </main>
  );
}
