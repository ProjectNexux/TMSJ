import Link from "next/link";
import type { ReactNode } from "react";
import { LogOut, Truck } from "lucide-react";
import { getCurrentDriver } from "@/lib/driver";
import { GeolocationTracker } from "./geolocation-tracker";

export const dynamic = "force-dynamic";

export default async function DriverLayout({ children }: { children: ReactNode }) {
  const driver = await getCurrentDriver();

  return (
    <div className="driver-shell">
      <header className="driver-topbar">
        <Link href="/chauffeur" className="driver-brand">
          <Truck size={18} aria-hidden="true" />
          <span>{driver ? `${driver.first_name} ${driver.last_name}` : "Espace chauffeur"}</span>
        </Link>
        <form action="/login/signout" method="post">
          <button className="logout-button" type="submit" title="Se déconnecter">
            <LogOut size={16} aria-hidden="true" />
          </button>
        </form>
      </header>

      {driver ? <GeolocationTracker /> : null}

      <div className="driver-content">
        {driver ? (
          children
        ) : (
          <div className="driver-card">
            <h1>Compte non relié</h1>
            <p>
              Ce compte n'est associé à aucun salarié. Demande à l'exploitation de relier ton compte
              depuis Social → Comptes chauffeurs.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
