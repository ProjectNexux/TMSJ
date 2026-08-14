import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, MapPin, PackageCheck, PlayCircle } from "lucide-react";
import { updateOwnTourneeStatus } from "@/app/chauffeur/actions";
import { getCurrentDriver, getDriverTourneeMissions } from "@/lib/driver";
import { formatDate } from "@/lib/format";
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
          <span className={`driver-badge ${tournee.status === "En cours" ? "live" : ""}`}>{tournee.status}</span>
        </div>
        <div className="driver-actions">
          {tournee.status === "Planifiee" ? (
            <form action={updateOwnTourneeStatus}>
              <input type="hidden" name="tournee_id" value={tournee.id} />
              <input type="hidden" name="status" value="En cours" />
              <button className="driver-button" type="submit">
                <PlayCircle size={16} aria-hidden="true" /> Démarrer la tournée
              </button>
            </form>
          ) : null}
          {tournee.status === "En cours" ? (
            <form action={updateOwnTourneeStatus}>
              <input type="hidden" name="tournee_id" value={tournee.id} />
              <input type="hidden" name="status" value="Terminee" />
              <button className="driver-button secondary" type="submit">
                <PackageCheck size={16} aria-hidden="true" /> Terminer la tournée
              </button>
            </form>
          ) : null}
        </div>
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
                {mission.pickup_city} → {mission.delivery_city}
                {mission.requires_adr ? <span className="driver-adr">ADR</span> : null}
              </p>
              {mission.delivery_address ? (
                <p className="driver-card-meta">
                  <MapPin size={13} aria-hidden="true" />{" "}
                  <a
                    href={`https://maps.google.com/?q=${encodeURIComponent(`${mission.delivery_address} ${mission.delivery_city}`)}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {mission.delivery_address}
                  </a>
                </p>
              ) : null}
              {mission.cargo_description ? <p className="driver-card-meta">{mission.cargo_description}</p> : null}
              {mission.client_name ? <p className="driver-card-meta">Client : {mission.client_name}</p> : null}
              {mission.scheduled_time ? <p className="driver-card-meta">Créneau : {mission.scheduled_time}</p> : null}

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
