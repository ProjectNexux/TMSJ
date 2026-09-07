import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Fuel, Gauge, MapPin, Phone, PackageOpen } from "lucide-react";
import { getCurrentDriver, getDriverTourneeMissions } from "@/lib/driver";
import { getTourneeChecks } from "@/lib/vehicle-check";
import { NavLinks } from "@/components/nav-links";
import { FuelForm, VehicleCheckForm } from "./vehicle-check-form";
import { formatDate } from "@/lib/format";
import { statusLabel } from "@/components/status-pill";
import { PodCapture } from "./pod-capture";
import { StepButtons } from "./step-buttons";

export const dynamic = "force-dynamic";

const STATUS_LABEL: Record<string, string> = {
  a_enlever: "À enlever",
  enleve: "Enlevé",
  en_transit: "En transit",
  en_livraison: "En livraison",
  livre: "Livré",
  echec: "Non livré",
};

export default async function DriverTourneePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const driver = await getCurrentDriver();
  if (!driver) return null;

  const { tournee, missions } = await getDriverTourneeMissions(driver, id);
  if (!tournee) notFound();
  const checks = await getTourneeChecks(driver.workspace, tournee.id, false);

  return (
    <>
      <Link href="/chauffeur" className="driver-back">
        <ArrowLeft size={16} aria-hidden="true" /> Mes tournées
      </Link>

      <h1 className="driver-title">{tournee.name}</h1>
      <p className="driver-sub">
        {formatDate(tournee.scheduled_date)} · {tournee.reference} · {tournee.vehicle_plate ?? "véhicule ?"}
      </p>

      <div className="driver-card">
        <div className="driver-card-head">
          <strong>Statut de la tournée</strong>
          <span className={`driver-badge ${tournee.status === "En cours" ? "live" : ""}`}>{statusLabel(tournee.status)}</span>
        </div>
        <div className="driver-actions">
          {tournee.status === "Planifiee" ? (
            <VehicleCheckForm tourneeId={tournee.id} phase="depart" plate={tournee.vehicle_plate} lastMileage={tournee.vehicle_mileage ?? null} />
          ) : null}
          {tournee.status === "En cours" ? (
            <VehicleCheckForm tourneeId={tournee.id} phase="retour" plate={tournee.vehicle_plate} lastMileage={checks.depart?.mileage ?? tournee.vehicle_mileage ?? null} />
          ) : null}
        </div>
        {checks.depart || checks.retour || checks.fuel.length > 0 ? (
          <p className="driver-card-meta check-summary">
            <Gauge size={13} aria-hidden="true" />{" "}
            {checks.depart ? `Départ ${checks.depart.mileage.toLocaleString("fr-FR")} km` : "Départ non relevé"}
            {checks.retour ? ` · Retour ${checks.retour.mileage.toLocaleString("fr-FR")} km` : ""}
            {checks.km_real !== null ? ` · ${checks.km_real} km parcourus` : ""}
            {checks.fuel.length > 0 ? ` · ${checks.liters_total.toLocaleString("fr-FR")} L de carburant` : ""}
          </p>
        ) : null}
        {["Planifiee", "En cours"].includes(tournee.status) ? (
          <div className="driver-actions">
            <FuelForm tourneeId={tournee.id} />
          </div>
        ) : null}
        {checks.fuel.length > 0 ? (
          <ul className="fuel-list">
            {checks.fuel.map((f) => (
              <li key={f.id}>
                <Fuel size={13} aria-hidden="true" /> {f.liters.toLocaleString("fr-FR")} L{f.amount !== null ? ` · ${f.amount.toLocaleString("fr-FR")} €` : ""}
                {f.mileage ? ` · ${f.mileage.toLocaleString("fr-FR")} km` : ""}
              </li>
            ))}
          </ul>
        ) : null}
        {tournee.notes ? <p className="driver-card-meta">Note : {tournee.notes}</p> : null}
      </div>

      <h2 className="driver-section">Livraisons ({tournee.missions_done}/{tournee.missions_count})</h2>

      {missions.length === 0 ? (
        <div className="driver-card"><p>Aucune mission rattachée à cette tournée.</p></div>
      ) : (
        missions.map((mission) => {
          const done = mission.delivery_status === "livre" || mission.delivery_status === "echec";
          return (
            <div className={done ? "driver-card done" : "driver-card"} key={mission.id}>
              <div className="driver-card-head">
                <strong>{mission.reference}</strong>
                <span className="driver-badge">{STATUS_LABEL[mission.delivery_status] ?? mission.delivery_status}</span>
              </div>
              <p className="driver-card-title">
                {mission.stop_order ? `${mission.stop_order}. ` : ""}{mission.pickup_city} → {mission.delivery_city}
                {mission.requires_adr ? <span className="driver-adr">ADR</span> : null}
              </p>
              {/* Enlèvement : adresse, contact, heure — le chauffeur part de là. */}
              <p className="driver-card-meta">
                <PackageOpen size={13} aria-hidden="true" /> Enlèvement : {mission.pickup_address ? `${mission.pickup_address}, ` : ""}{mission.pickup_city}
                {mission.pickup_time ? ` · ${mission.pickup_time}` : ""}
              </p>
              {mission.pickup_contact || mission.pickup_phone ? (
                <p className="driver-card-meta">
                  <Phone size={13} aria-hidden="true" /> {mission.pickup_contact ?? "Contact enlèvement"}
                  {mission.pickup_phone ? <> · <a href={`tel:${mission.pickup_phone.replace(/\s/g, "")}`}>{mission.pickup_phone}</a></> : null}
                </p>
              ) : null}
              <p className="driver-card-meta">
                <MapPin size={13} aria-hidden="true" /> Livraison : {mission.delivery_address ? `${mission.delivery_address}, ` : ""}{mission.delivery_city}
              </p>
              {mission.delivery_contact || mission.delivery_phone ? (
                <p className="driver-card-meta">
                  <Phone size={13} aria-hidden="true" /> {mission.delivery_contact ?? "Destinataire"}
                  {mission.delivery_phone ? <> · <a href={`tel:${mission.delivery_phone.replace(/\s/g, "")}`}>{mission.delivery_phone}</a></> : null}
                </p>
              ) : null}
              {!done ? <NavLinks address={mission.delivery_address} city={mission.delivery_city} /> : null}
              {mission.cargo_description || mission.pallets || mission.parcels || mission.weight_kg ? (
                <p className="driver-card-meta">
                  {[mission.cargo_description, mission.pallets ? `${mission.pallets} palette(s)` : null, mission.parcels ? `${mission.parcels} colis` : null, mission.weight_kg ? `${mission.weight_kg} kg` : null]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              ) : null}
              {mission.client_name ? <p className="driver-card-meta">Client : {mission.client_name}{mission.client_order_ref ? ` · réf. ${mission.client_order_ref}` : ""}</p> : null}
              {mission.delivery_window_start || mission.scheduled_time ? (
                <p className="driver-card-meta">
                  Créneau : {mission.delivery_window_start ? `${mission.delivery_window_start}${mission.delivery_window_end ? ` – ${mission.delivery_window_end}` : ""}` : mission.scheduled_time}
                </p>
              ) : null}

              {done ? (
                <p className="driver-done-note">Livraison clôturée · preuve enregistrée</p>
              ) : (
                <>
                  <StepButtons missionId={mission.id} current={mission.delivery_status} />
                  <PodCapture missionId={mission.id} />
                </>
              )}
            </div>
          );
        })
      )}
    </>
  );
}
