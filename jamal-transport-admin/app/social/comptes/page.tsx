import { groupAdminPageGuard } from "@/lib/session";
import Link from "next/link";
import { ArrowLeft, KeyRound, UserX } from "lucide-react";
import { createDriverAccount, revokeDriverAccount, sendDriverResetLink } from "@/app/actions";
import { PageHeader } from "@/components/page-header";
import { formatNumber } from "@/lib/format";
import { supa } from "@/lib/db";
import { getWorkspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export default async function DriverAccountsPage() {
  await groupAdminPageGuard();
  const ws = await getWorkspace();
  const { data } = await supa()
    .from("employees")
    .select("id, first_name, last_name, role, email, auth_user_id, sites(name)")
    .eq("workspace", ws)
    // Présents ou en absence : un salarié en arrêt garde son accès
    .in("status", ["Actif", "Absence"])
    .in("role", ["Chauffeur livreur", "Chef d'equipe"]);

  const employees = ((data as any[]) ?? []).map((e) => ({
    ...e,
    site_name: e.sites?.name ?? "",
  })).sort((a, b) => a.last_name.localeCompare(b.last_name));

  const withAccount = employees.filter((e) => e.auth_user_id);
  const without = employees.filter((e) => !e.auth_user_id);

  return (
    <main className="page">
      <PageHeader eyebrow="RH & social" title="Comptes chauffeurs" />
      <p>
        <Link href="/social" className="button secondary">
          <ArrowLeft size={16} aria-hidden="true" /> Retour au social
        </Link>
      </p>
      <p className="muted-note">
        Un compte chauffeur donne accès au portail mobile <code>/chauffeur</code> : ses tournées, la progression des
        livraisons et la preuve de livraison. Le chauffeur ne voit que ses propres tournées, jamais le back-office.
      </p>

      <section className="stat-grid">
        <article className="stat-card"><span>Chauffeurs actifs</span><strong>{formatNumber(employees.length)}</strong></article>
        <article className="stat-card"><span>Comptes créés</span><strong>{formatNumber(withAccount.length)}</strong></article>
        <article className="stat-card"><span>Sans accès mobile</span><strong>{formatNumber(without.length)}</strong></article>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Créer un accès mobile</h2>
            <p>Choisis un salarié, définis ses identifiants — communique-les lui de vive voix</p>
          </div>
        </div>
        <form action={createDriverAccount} className="form-grid">
          <div className="field">
            <label htmlFor="c_emp">Salarié</label>
            <select id="c_emp" name="employee_id" required>
              {without.length === 0 ? <option value="">Tous les chauffeurs ont un compte</option> : null}
              {without.map((e) => (
                <option key={e.id} value={e.id}>{e.first_name} {e.last_name} — {e.site_name}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="c_email">Email de connexion</label>
            <input id="c_email" name="email" type="email" placeholder="prenom.nom@transport.local" required />
          </div>
          <div className="field">
            <label htmlFor="c_pwd">Mot de passe (8 caractères min.)</label>
            <input id="c_pwd" name="password" type="text" minLength={8} required />
          </div>
          <div className="field">
            <label htmlFor="c_name">Nom affiché</label>
            <input id="c_name" name="full_name" placeholder="Prénom Nom" />
          </div>
          <div className="full">
            <button className="button" type="submit" disabled={without.length === 0}>
              <KeyRound size={16} aria-hidden="true" /> Créer le compte
            </button>
          </div>
        </form>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Accès existants</h2>
            <p>Révoquer supprime le compte de connexion, pas le salarié</p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Salarié</th><th>Site</th><th>Email de connexion</th><th></th></tr></thead>
            <tbody>
              {withAccount.length === 0 ? (
                <tr><td colSpan={4}>Aucun compte chauffeur pour l'instant</td></tr>
              ) : (
                withAccount.map((e) => (
                  <tr key={e.id}>
                    <td className="strong-cell">{e.first_name} {e.last_name}</td>
                    <td>{e.site_name}</td>
                    <td>{e.email ?? "—"}</td>
                    <td>
                      <div className="panel-actions">
                        <form action={sendDriverResetLink}>
                          <input type="hidden" name="employee_id" value={e.id} />
                          <button className="button ghost" type="submit" title="Lui envoyer un lien pour choisir un nouveau mot de passe">
                            <KeyRound size={14} aria-hidden="true" /> Nouveau mot de passe
                          </button>
                        </form>
                        <form action={revokeDriverAccount}>
                          <input type="hidden" name="employee_id" value={e.id} />
                          <button className="button ghost" type="submit" title="Révoquer l'accès">
                            <UserX size={14} aria-hidden="true" /> Révoquer
                          </button>
                        </form>
                      </div>
                    </td>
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
