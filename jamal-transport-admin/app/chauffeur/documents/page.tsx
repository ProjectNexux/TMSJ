import { categoryLabel } from "@/components/status-pill";
import Link from "next/link";
import { ArrowLeft, FileText } from "lucide-react";
import { getCurrentDriver, getDriverDocuments } from "@/lib/driver";

export const dynamic = "force-dynamic";

function frDate(iso: string | null) {
  if (!iso) return "—";
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

/**
 * « Mes documents » : le chauffeur voit ses propres pièces et leurs dates —
 * il sait lui-même que sa FIMO expire dans 40 jours, sans attendre qu'on le
 * relance. Il ne peut rien y déposer ni modifier : c'est l'exploitation qui
 * tient le dossier.
 */
export default async function DriverDocumentsPage() {
  const driver = await getCurrentDriver();
  if (!driver) return null;
  const docs = await getDriverDocuments(driver);
  const alerts = docs.filter((d) => d.status === "Expire" || d.status === "A renouveler");

  return (
    <div className="driver-section">
      <Link href="/chauffeur" className="driver-back">
        <ArrowLeft size={16} aria-hidden="true" /> Mes tournées
      </Link>
      <h1 className="driver-title">Mes documents</h1>
      <p className="driver-sub">
        {alerts.length > 0
          ? `${alerts.length} pièce(s) à renouveler — vois avec l'exploitation.`
          : "Tout est à jour."}
      </p>

      {docs.length === 0 ? (
        <div className="driver-card">
          <p>Aucun document dans ton dossier pour l&apos;instant. Ton exploitant y dépose permis, FIMO/FCO, carte conducteur, contrat…</p>
        </div>
      ) : (
        docs.map((d) => (
          <div className="driver-card" key={d.id}>
            <div className="driver-card-head">
              <span className="driver-card-title">
                <FileText size={16} aria-hidden="true" /> {categoryLabel(d.category)}
              </span>
              <span className={`driver-badge ${d.status === "Expire" ? "danger" : d.status === "A renouveler" ? "warning" : "ok"}`}>
                {d.status === "Expire"
                  ? "Expiré"
                  : d.status === "A renouveler"
                    ? `Expire dans ${d.days_left} j`
                    : d.status === "Valide"
                      ? "Valide"
                      : "Sans échéance"}
              </span>
            </div>
            <p className="driver-card-meta">
              {d.file_name}
              {d.expires_on ? ` · valable jusqu'au ${frDate(d.expires_on)}` : ""}
            </p>
            {d.download_url ? (
              <a className="driver-button ghost" href={d.download_url} target="_blank" rel="noreferrer">
                Ouvrir
              </a>
            ) : null}
          </div>
        ))
      )}
    </div>
  );
}
