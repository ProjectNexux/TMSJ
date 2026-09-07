import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { getCurrentDriver, getDriverTournees } from "@/lib/driver";
import { formatDate, todayParis } from "@/lib/format";
import { statusLabel } from "@/components/status-pill";

export const dynamic = "force-dynamic";

export default async function DriverHomePage() {
  const driver = await getCurrentDriver();
  if (!driver) return null;
  const tournees = await getDriverTournees(driver);

  const today = todayParis();
  const upcoming = tournees.filter((t) => t.scheduled_date >= today);
  const past = tournees.filter((t) => t.scheduled_date < today);

  return (
    <>
      <h1 className="driver-title">Mes tournées</h1>
      <p className="driver-sub">{driver.site_name}</p>

      {upcoming.length === 0 ? (
        <div className="driver-card"><p>Aucune tournée planifiée pour le moment.</p></div>
      ) : (
        upcoming.map((t) => (
          <Link href={`/chauffeur/tournee/${t.id}`} className="driver-card link" key={t.id}>
            <div className="driver-card-head">
              <strong>{formatDate(t.scheduled_date)}</strong>
              <span className={`driver-badge ${t.status === "En cours" ? "live" : ""}`}>{statusLabel(t.status)}</span>
            </div>
            <p className="driver-card-title">{t.name}</p>
            <p className="driver-card-meta">
              {t.reference} · {t.vehicle_plate ?? "véhicule non affecté"}
            </p>
            <p className="driver-card-meta">
              {t.missions_done}/{t.missions_count} livraison(s) traitée(s)
            </p>
            <ChevronRight size={18} aria-hidden="true" className="driver-card-arrow" />
          </Link>
        ))
      )}

      {past.length > 0 ? (
        <>
          <h2 className="driver-section">Derniers jours</h2>
          {past.map((t) => (
            <Link href={`/chauffeur/tournee/${t.id}`} className="driver-card link muted" key={t.id}>
              <div className="driver-card-head">
                <strong>{formatDate(t.scheduled_date)}</strong>
                <span className="driver-badge">{statusLabel(t.status)}</span>
              </div>
              <p className="driver-card-title">{t.name}</p>
              <p className="driver-card-meta">{t.missions_done}/{t.missions_count} traitée(s)</p>
            </Link>
          ))}
        </>
      ) : null}
    </>
  );
}
