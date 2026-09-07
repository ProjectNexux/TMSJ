import { groupAdminPageGuard } from "@/lib/session";
import { MailPlus, ShieldCheck } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { StatusPill } from "@/components/status-pill";
import { formatNumber, parisDateOf, formatDate } from "@/lib/format";
import { listAccounts } from "@/lib/admin-users";
import { getCompanyOptions, getSiteOptions } from "@/lib/queries";
import { getDriverOptions } from "@/lib/tournees";
import { ROLE_LABELS, type AppRole } from "@/lib/workspace";
import { ALL_MODULES, MODULE_HELP, MODULE_LABELS, ROLE_DEFAULT_MODULES } from "@/lib/roles";
import { RoleScopeFields } from "./role-scope-fields";
import { deleteUser, inviteUser, resendInvite, toggleUserActive, updateUserRole } from "./actions";

export const dynamic = "force-dynamic";

const ROLES: AppRole[] = ["gerant_groupe", "gerant_societe", "chef_site", "chauffeur"];

const ROLE_HELP: Record<AppRole, string> = {
  gerant_groupe: "Voit tout, administre les comptes et les paramètres.",
  gerant_societe: "Tout sur SA société : exploitation, social, flotte, finance.",
  chef_site: "Exploitation, social et flotte de SON site. Pas la finance.",
  chauffeur: "Son portail mobile : ses tournées, ses documents.",
  aucun: "Compte non configuré : aucun accès tant qu'un rôle n'est pas posé.",
};

export default async function AdminUsersPage() {
  const me = await groupAdminPageGuard();
  const [accounts, companies, sites, drivers] = await Promise.all([
    listAccounts(),
    getCompanyOptions(),
    getSiteOptions(),
    getDriverOptions(),
  ]);

  const active = accounts.filter((a) => a.active).length;
  const pending = accounts.filter((a) => a.invited_pending).length;

  return (
    <main className="page">
      <PageHeader eyebrow="Administration" title="Comptes et rôles" />

      <section className="stat-grid" aria-label="Comptes">
        <StatCard label="Comptes" value={formatNumber(accounts.length)} detail={`${formatNumber(active)} actif(s)`} tone="blue" />
        <StatCard label="Invitations en attente" value={formatNumber(pending)} detail="Lien envoyé, pas encore connecté" tone={pending > 0 ? "orange" : "green"} />
        <StatCard label="Chauffeurs" value={formatNumber(accounts.filter((a) => a.role === "chauffeur").length)} detail="Accès mobile" tone="neutral" />
        <StatCard label="Gérants et chefs de site" value={formatNumber(accounts.filter((a) => a.role !== "chauffeur").length)} detail="Accès back-office" tone="neutral" />
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>
              <ShieldCheck size={16} aria-hidden="true" /> Qui voit quoi
            </h2>
            <p>Le rôle fixe les modules par défaut et le périmètre (société, site) fixe les données visibles dedans. Les modules s&apos;ajustent ensuite compte par compte.</p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Rôle</th>
                <th>Ce qu'il peut faire</th>
                <th>Modules par défaut</th>
              </tr>
            </thead>
            <tbody>
              {ROLES.map((r) => (
                <tr key={r}>
                  <td className="strong-cell">{ROLE_LABELS[r]}</td>
                  <td>{ROLE_HELP[r]}</td>
                  <td className="muted-note">{ROLE_DEFAULT_MODULES[r].length ? ROLE_DEFAULT_MODULES[r].map((m) => MODULE_LABELS[m]).join(" · ") : "— (portail mobile)"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Module</th>
                <th>Écrans ouverts</th>
              </tr>
            </thead>
            <tbody>
              {ALL_MODULES.map((m) => (
                <tr key={m}>
                  <td className="strong-cell">{MODULE_LABELS[m]}</td>
                  <td>{MODULE_HELP[m]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>
              <MailPlus size={16} aria-hidden="true" /> Inviter quelqu'un
            </h2>
            <p>Il reçoit un email avec un lien pour choisir son mot de passe. Aucun mot de passe ne transite par toi.</p>
          </div>
        </div>
        <form action={inviteUser} className="form-grid">
          <div className="field">
            <label htmlFor="inv_email">Email</label>
            <input id="inv_email" name="email" type="email" required placeholder="prenom.nom@…" />
          </div>
          <div className="field">
            <label htmlFor="inv_name">Nom affiché</label>
            <input id="inv_name" name="full_name" placeholder="Prénom Nom" />
          </div>
          <RoleScopeFields
            idPrefix="inv"
            companies={companies}
            sites={sites}
            drivers={drivers}
            defaultRole="chef_site"
          />
          <div className="full">
            <button className="button" type="submit">
              <MailPlus size={16} aria-hidden="true" />
              Envoyer l&apos;invitation
            </button>
          </div>
        </form>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Comptes de cet espace</h2>
            <p>Suspendre coupe l&apos;accès sans rien effacer ; supprimer est définitif (le salarié, lui, reste).</p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Compte</th>
                <th>Rôle et périmètre</th>
                <th>Modules</th>
                <th>Dernière connexion</th>
                <th>État</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {accounts.map((a) => (
                <tr key={a.id} className={a.active ? undefined : "muted"}>
                  <td className="strong-cell">
                    {a.full_name}
                    <div className="muted-note">{a.email}</div>
                    {a.employee_name ? <div className="muted-note">Salarié : {a.employee_name}</div> : null}
                  </td>
                  <td>
                    {a.id === me.id ? (
                      <>
                        <StatusPill value="Actif" /> {a.role_label} <span className="muted-note">(toi)</span>
                      </>
                    ) : a.role === "chauffeur" ? (
                      // Un compte chauffeur ne change pas de rôle : il se gère côté Social
                      <>
                        {a.role_label}
                        <div className="muted-note">Compte chauffeur — géré depuis Social → Comptes chauffeurs</div>
                      </>
                    ) : (
                      <details>
                        <summary>
                          {a.role_label}
                          {a.company_name ? ` · ${a.company_name}` : ""}
                          {a.site_name ? ` · ${a.site_name}` : ""}
                        </summary>
                        <form action={updateUserRole} className="form-grid">
                          <input type="hidden" name="user_id" value={a.id} />
                          <RoleScopeFields
                            idPrefix={`u-${a.id.slice(0, 6)}`}
                            companies={companies}
                            sites={sites}
                            drivers={drivers}
                            defaultRole={a.role}
                            defaultCompanyId={a.company_id}
                            defaultSiteId={a.site_id}
                            defaultModules={a.modules}
                            hideDriver
                          />
                          <div className="full">
                            <button className="compact-button" type="submit">Enregistrer le rôle et les modules</button>
                          </div>
                        </form>
                      </details>
                    )}
                  </td>
                  <td className="muted-note">
                    {a.role === "chauffeur" ? "Portail mobile" : a.modules.length ? a.modules.map((m) => MODULE_LABELS[m]).join(" · ") : "Aucun module"}
                  </td>
                  <td className="muted-note">
                    {a.last_sign_in_at ? formatDate(parisDateOf(a.last_sign_in_at)) : a.invited_pending ? "Jamais — invitation en attente" : "Jamais"}
                  </td>
                  <td>
                    <StatusPill value={a.active ? "Actif" : "Bloque"} />
                  </td>
                  <td>
                    {a.id === me.id ? (
                      <span className="muted-note">—</span>
                    ) : (
                      <div className="panel-actions">
                        <form action={toggleUserActive}>
                          <input type="hidden" name="user_id" value={a.id} />
                          <input type="hidden" name="activate" value={a.active ? "0" : "1"} />
                          <button className="compact-button" type="submit">{a.active ? "Suspendre" : "Réactiver"}</button>
                        </form>
                        <form action={resendInvite}>
                          <input type="hidden" name="user_id" value={a.id} />
                          <button className="compact-button" type="submit" title="Renvoyer un lien de connexion">Renvoyer un lien</button>
                        </form>
                        <details>
                          <summary className="muted-note">Supprimer</summary>
                          <form action={deleteUser} className="inline-form">
                            <input type="hidden" name="user_id" value={a.id} />
                            <input name="confirm" placeholder="Tape SUPPRIMER" aria-label="Confirmation" />
                            <button className="compact-button" type="submit">Confirmer</button>
                          </form>
                        </details>
                      </div>
                    )}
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
