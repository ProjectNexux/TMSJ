import { ShieldQuestion } from "lucide-react";

export const dynamic = "force-dynamic";

/**
 * Page de garage pour un compte authentifié mais SANS rôle configuré
 * (créé à la main dans Supabase, ou rôle retiré). Aucune donnée n'est
 * chargée ici : tant qu'un gérant n'a pas posé de rôle, ce compte ne
 * voit rien d'autre que ce message.
 */
export default function ComptePendingPage() {
  return (
    <main className="driver-shell" style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 20 }}>
      <div className="driver-card" style={{ maxWidth: 460, textAlign: "center", display: "grid", gap: 10, justifyItems: "center" }}>
        <ShieldQuestion size={34} aria-hidden="true" />
        <h1 style={{ margin: 0, fontSize: "1.2rem" }}>Compte en attente de configuration</h1>
        <p style={{ margin: 0 }}>
          Ton identifiant fonctionne, mais aucun rôle ne lui a encore été attribué : par sécurité, il n'ouvre
          aucun écran. Demande au gérant du groupe de te donner un accès depuis <strong>Comptes et rôles</strong>
          {" "}(ou <strong>Social → Comptes chauffeurs</strong> pour un chauffeur).
        </p>
        <form action="/login/signout" method="post">
          <button className="driver-button" type="submit">Se déconnecter</button>
        </form>
      </div>
    </main>
  );
}
