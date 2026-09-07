/**
 * lib/admin-users.ts — lecture des comptes de l'espace courant.
 *
 * Les comptes vivent dans Supabase Auth ; leur rôle, leur espace et leur
 * périmètre sont dans app_metadata (non modifiable par l'utilisateur). On les
 * liste via l'API admin (clé secrète, serveur uniquement) et on ne montre que
 * ceux de l'espace du gérant connecté.
 */

import { supa } from "@/lib/db";
import { getWorkspace, normalizeRole, ROLE_LABELS, type AppRole } from "@/lib/workspace";
import { modulesFor, type AppModule } from "@/lib/roles";

/**
 * Nombre de gérants du groupe ACTIFS avec le module « admin » dans l'espace,
 * hors `excludeUserId`. Sert à refuser de rétrograder, suspendre ou supprimer
 * le dernier compte capable d'administrer les accès (sinon plus personne ne
 * pourrait en recréer un).
 */
export async function countOtherGroupAdmins(ws: string, excludeUserId: string): Promise<number> {
  const { data, error } = await supa().auth.admin.listUsers({ page: 1, perPage: 500 });
  if (error) throw new Error(`Comptes : ${error.message}`);
  return (data?.users ?? []).filter((u) => {
    if (u.id === excludeUserId) return false;
    const meta = (u.app_metadata ?? {}) as { workspace?: string; app_role?: string; modules?: unknown };
    if (meta.workspace !== ws) return false;
    const role = normalizeRole(meta.app_role);
    if (role !== "gerant_groupe" || !modulesFor(role, meta.modules).includes("admin")) return false;
    const bannedUntil = (u as { banned_until?: string | null }).banned_until;
    return !bannedUntil || new Date(bannedUntil).getTime() < Date.now();
  }).length;
}

export async function assertNotLastGroupAdmin(ws: string, targetUserId: string, what: string): Promise<void> {
  if ((await countOtherGroupAdmins(ws, targetUserId)) === 0) {
    throw new Error(`Impossible de ${what} : c'est le dernier gérant du groupe avec le module Admin. Nomme d'abord un autre gérant du groupe.`);
  }
}

export type AccountRow = {
  id: string;
  email: string;
  full_name: string;
  role: AppRole;
  role_label: string;
  /** Modules activés (explicites dans app_metadata, sinon défauts du rôle). */
  modules: AppModule[];
  company_id: string | null;
  company_name: string | null;
  site_id: string | null;
  site_name: string | null;
  employee_id: string | null;
  employee_name: string | null;
  active: boolean;
  invited_pending: boolean;
  last_sign_in_at: string | null;
  created_at: string;
};

export async function listAccounts(): Promise<AccountRow[]> {
  const ws = await getWorkspace();
  const s = supa();

  const [{ data: page }, companiesRes, sitesRes, employeesRes] = await Promise.all([
    s.auth.admin.listUsers({ page: 1, perPage: 500 }),
    s.from("companies").select("id, name"),
    s.from("sites").select("id, name").eq("workspace", ws),
    s.from("employees").select("id, first_name, last_name, auth_user_id").eq("workspace", ws).not("auth_user_id", "is", null),
  ]);

  const companyName = new Map((companiesRes.data ?? []).map((c) => [c.id, c.name]));
  const siteName = new Map((sitesRes.data ?? []).map((c) => [c.id, c.name]));
  const employeeByUser = new Map((employeesRes.data ?? []).map((e) => [e.auth_user_id, e]));

  return (page?.users ?? [])
    .filter((u) => (u.app_metadata as { workspace?: string })?.workspace === ws)
    .map((u) => {
      const meta = (u.app_metadata ?? {}) as { app_role?: string; company_id?: string; site_id?: string; modules?: unknown };
      const role = normalizeRole(meta.app_role);
      const emp = employeeByUser.get(u.id);
      const bannedUntil = (u as { banned_until?: string | null }).banned_until;
      return {
        id: u.id,
        email: u.email ?? "",
        full_name: ((u.user_metadata ?? {}) as { full_name?: string }).full_name ?? u.email ?? "",
        role,
        role_label: ROLE_LABELS[role],
        modules: modulesFor(role, meta.modules),
        company_id: meta.company_id ?? null,
        company_name: meta.company_id ? (companyName.get(meta.company_id) ?? null) : null,
        site_id: meta.site_id ?? null,
        site_name: meta.site_id ? (siteName.get(meta.site_id) ?? null) : null,
        employee_id: emp?.id ?? null,
        employee_name: emp ? `${emp.first_name} ${emp.last_name}` : null,
        active: !bannedUntil || new Date(bannedUntil).getTime() < Date.now(),
        invited_pending: Boolean(u.invited_at) && !u.last_sign_in_at,
        last_sign_in_at: u.last_sign_in_at ?? null,
        created_at: u.created_at,
      };
    })
    .sort((a, b) => a.role.localeCompare(b.role) || a.email.localeCompare(b.email));
}
