import Link from "next/link";
import { ArrowLeft, UserRound } from "lucide-react";
import { getCurrentDriver, getDriverProfile } from "@/lib/driver";

export const dynamic = "force-dynamic";

function frDate(iso: string | null) {
  if (!iso) return "—";
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

/** Fiche du chauffeur, en lecture : pour vérifier ce que l'entreprise a de lui. */
export default async function DriverProfilePage() {
  const driver = await getCurrentDriver();
  if (!driver) return null;
  const p = await getDriverProfile(driver);
  if (!p) return null;

  const rows: [string, string][] = [
    ["Nom", `${p.first_name} ${p.last_name}`],
    ["Poste", p.role],
    ["Contrat", p.contract_type],
    ["Entré le", frDate(p.hire_date)],
    ["Société", p.company_name],
    ["Site", p.site_name],
    ["Téléphone", p.phone ?? "—"],
    ["Email", p.email ?? "—"],
    ["Identifiant de connexion", p.login_email],
  ];

  return (
    <div className="driver-section">
      <Link href="/chauffeur" className="driver-back">
        <ArrowLeft size={16} aria-hidden="true" /> Mes tournées
      </Link>
      <h1 className="driver-title">
        <UserRound size={20} aria-hidden="true" /> Mon profil
      </h1>
      <div className="driver-card">
        <dl className="tracking-info">
          {rows.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <p className="driver-card-meta">
          Une erreur ? Signale-la à l&apos;exploitation : c&apos;est elle qui met ta fiche à jour. Pour changer de mot de
          passe, déconnecte-toi puis utilise « Mot de passe oublié ».
        </p>
      </div>
    </div>
  );
}
