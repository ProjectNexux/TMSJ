/**
 * lib/workspace.ts — espace de données, rôle et périmètre du compte connecté.
 *
 * Deux espaces cohabitent dans la même base :
 *   • "demo" : les données fictives de simulation (compte test)
 *   • "reel" : les vraies données de Jamal (compte jamal)
 * Seules les sociétés sont communes ; tout le reste est filtré par `workspace`.
 *
 * RÔLES (du plus large au plus étroit) :
 *   • gerant_groupe   : tout le groupe, tous les écrans, administration des comptes
 *   • gerant_societe  : une société (company_id) — tous les écrans, données de sa société
 *   • chef_site       : un site (site_id) — exploitation, social, flotte de son site
 *   • chauffeur       : ses tournées, sur son téléphone
 * « back_office » (historique) équivaut à gerant_groupe.
 *
 * SÉCURITÉ : espace, rôle et périmètre sont lus dans app_metadata, que
 * l'utilisateur NE PEUT PAS modifier (contrairement à user_metadata). Toute
 * écriture de ces champs passe par la clé secrète côté serveur.
 */

import { cache } from "react";
import { cookies } from "next/headers";
import { currentAuthUser } from "@/lib/supabase-auth";
import { supa } from "@/lib/db";

export type Workspace = "demo" | "reel";
export type { AppRole, AppModule } from "@/lib/roles";
export { ROLE_LABELS, MODULE_LABELS, ROLE_DEFAULT_MODULES, normalizeRole, modulesFor } from "@/lib/roles";
import { normalizeRole, modulesFor, type AppRole, type AppModule } from "@/lib/roles";

export type Scope = {
  workspace: Workspace;
  role: AppRole;
  /** Société imposée (gerant_societe, chef_site), null = tout le groupe. */
  company_id: string | null;
  /** Site imposé (chef_site), null = toute la société. */
  site_id: string | null;
  user_id: string | null;
  email: string | null;
  /** Modules activés sur ce compte (app_metadata.modules, sinon défauts du rôle). */
  modules: AppModule[];
  /**
   * Vrai quand un gérant de GROUPE a choisi une société dans le sélecteur de
   * la barre latérale : `company_id` est alors une simple vue (cookie), pas un
   * droit — le rôle reste gerant_groupe, seules les listes se restreignent.
   */
  view_company: boolean;
};

/** Cookie de la « vue société » du gérant de groupe (voir app/company-view-actions.ts). */
export const COMPANY_VIEW_COOKIE = "tmsj_company";

/**
 * Société choisie dans le sélecteur, si elle existe vraiment. Un cookie
 * forgé ou périmé (société supprimée) est simplement ignoré : la vue retombe
 * sur « toutes les sociétés ». Réservé au gérant de groupe.
 */
async function viewedCompanyId(): Promise<string | null> {
  let raw: string | undefined;
  try {
    raw = (await cookies()).get(COMPANY_VIEW_COOKIE)?.value;
  } catch {
    // Hors contexte de requête (tâche planifiée) : pas de vue.
    return null;
  }
  if (!raw || !/^[A-Za-z0-9_-]{1,80}$/.test(raw)) return null;
  const { data } = await supa().from("companies").select("id").eq("id", raw).maybeSingle();
  return data ? String((data as { id: string }).id) : null;
}


const readScope = cache(async (): Promise<Scope> => {
  const user = await currentAuthUser();
  const meta = (user?.app_metadata ?? {}) as {
    workspace?: string;
    app_role?: string;
    company_id?: string;
    site_id?: string;
    modules?: unknown;
  };
  let role = normalizeRole(meta.app_role);
  // Périmètre incomplet = aucun accès (fail-closed) : un gérant de société
  // sans société, un chef de site sans site, ou un espace inconnu ne doivent
  // jamais retomber sur un accès plus large que prévu.
  if (
    (role === "gerant_societe" && !meta.company_id) ||
    (role === "chef_site" && !meta.site_id) ||
    (meta.workspace !== undefined && meta.workspace !== "demo" && meta.workspace !== "reel")
  ) {
    role = "aucun";
  }
  // Un gérant de groupe n'a jamais de périmètre imposé, même si un champ
  // traîne dans app_metadata ; il peut en revanche CHOISIR une vue société.
  const viewed = role === "gerant_groupe" ? await viewedCompanyId() : null;
  return {
    // « demo » par défaut seulement quand le champ est absent — une valeur
    // inconnue a déjà fait tomber le rôle à « aucun » ci-dessus.
    workspace: meta.workspace === "reel" ? "reel" : "demo",
    role,
    company_id:
      role === "gerant_societe" || role === "chef_site" ? (meta.company_id ?? null) : viewed,
    site_id: role === "chef_site" ? (meta.site_id ?? null) : null,
    user_id: user?.id ?? null,
    email: user?.email ?? null,
    modules: modulesFor(role, meta.modules),
    view_company: viewed !== null,
  };
});

/** Espace du compte connecté — mis en cache pour la durée de la requête. */
export async function getWorkspace(): Promise<Workspace> {
  return (await readScope()).workspace;
}

export async function getAppRole(): Promise<AppRole> {
  return (await readScope()).role;
}

/** Rôle + périmètre du compte connecté. */
export async function getScope(): Promise<Scope> {
  return readScope();
}

/** Les rôles qui ouvrent le back-office (tout sauf chauffeur). */
export function isBackOfficeRole(role: AppRole): boolean {
  // Liste EXPLICITE : un rôle inconnu ou absent (« aucun ») n'ouvre rien.
  return role === "gerant_groupe" || role === "gerant_societe" || role === "chef_site";
}

/** Le module `m` est-il activé ? Accepte un Scope ou directement la liste des modules. */
export function hasModule(source: Pick<Scope, "modules"> | AppModule[], m: AppModule): boolean {
  const modules = Array.isArray(source) ? source : source.modules;
  return modules.includes(m);
}

/**
 * Finance (compta, trésorerie, recouvrement, rentabilité) : module « finance ».
 * Sans liste explicite, on retombe sur les défauts du rôle (gérants seulement).
 */
export function canSeeFinance(source: AppRole | Pick<Scope, "modules"> | AppModule[]): boolean {
  const modules = typeof source === "string" ? modulesFor(source) : Array.isArray(source) ? source : source.modules;
  return modules.includes("finance");
}

/** Administration des comptes : gérant du groupe AVEC le module « admin ». */
export function isGroupAdmin(source: AppRole | Pick<Scope, "role" | "modules">): boolean {
  const role = typeof source === "string" ? source : source.role;
  const modules = typeof source === "string" ? modulesFor(source) : source.modules;
  return role === "gerant_groupe" && modules.includes("admin");
}
