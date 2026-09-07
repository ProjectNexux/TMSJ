/**
 * lib/session.ts — utilisateur courant (Supabase Auth) côté serveur.
 * La protection des routes est faite par middleware.ts ; les gardes ci-dessous
 * protègent les ÉCRITURES (server actions) et les pages sensibles.
 */

import { cache } from "react";
import { currentAuthUser } from "@/lib/supabase-auth";
import { canSeeFinance, getScope, isBackOfficeRole, isGroupAdmin, ROLE_LABELS, type AppModule, type AppRole } from "@/lib/workspace";
import { MODULE_LABELS } from "@/lib/roles";

export type CurrentUser = {
  id: string;
  email: string;
  full_name: string;
  role: AppRole;
  role_label: string;
  /** Périmètre : null = tout le groupe. */
  company_id: string | null;
  site_id: string | null;
  /** Modules activés sur ce compte (voir lib/roles.ts). */
  modules: AppModule[];
  /** = modules.includes("finance") */
  can_see_finance: boolean;
  /** = gérant du groupe ET module « admin » */
  is_group_admin: boolean;
  /** Gérant de groupe ayant choisi une vue société (company_id = vue, pas un droit). */
  view_company: boolean;
};

/** Mémoïsé par requête : layout, gardes de page et actions partagent le même résultat. */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const user = await currentAuthUser();
  if (!user) return null;

  const scope = await getScope();
  const meta = (user.user_metadata ?? {}) as { full_name?: string; display_name?: string };
  return {
    id: user.id,
    email: user.email ?? "",
    full_name: meta.display_name ?? meta.full_name ?? user.email ?? "Utilisateur",
    role: scope.role,
    role_label: ROLE_LABELS[scope.role],
    company_id: scope.company_id,
    site_id: scope.site_id,
    modules: scope.modules,
    can_see_finance: canSeeFinance(scope),
    is_group_admin: isGroupAdmin(scope),
    view_company: scope.view_company,
  };
});

/** Défense en profondeur pour les server actions. */
export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) throw new Error("Non authentifié.");
  if (user.role === "aucun") throw new Error("Compte sans rôle : demande au gérant de te donner un accès.");
  return user;
}

/**
 * Garde de rôle pour tout ce qui touche au back-office (tout sauf chauffeur).
 *
 * Le middleware cloisonne les CHEMINS (/chauffeur ↔ le reste), mais une server
 * action est résolue par son identifiant, pas par l'URL appelée : un compte
 * chauffeur pourrait poster une action back-office depuis une page qui lui est
 * autorisée, et requireUser() n'y verrait qu'un utilisateur authentifié. Le
 * rôle se vérifie donc ici, à la source de l'écriture.
 */
export async function requireBackOffice(): Promise<CurrentUser> {
  const user = await requireUser();
  if (!isBackOfficeRole(user.role)) {
    throw new Error("Accès refusé : cette action est réservée à l'exploitation.");
  }
  return user;
}

/** Garde de module pour les server actions : le module doit être activé sur le compte. */
export async function requireModule(m: AppModule): Promise<CurrentUser> {
  const user = await requireBackOffice();
  if (!user.modules.includes(m)) {
    throw new Error(`Accès refusé : le module ${MODULE_LABELS[m]} n'est pas activé sur ton compte.`);
  }
  return user;
}

/** Finance (facturation, trésorerie, compta, recouvrement, rentabilité) : module « finance ». */
export async function requireFinance(): Promise<CurrentUser> {
  return requireModule("finance");
}

/** Administration des comptes et paramètres du groupe : gérant du groupe avec le module « admin ». */
export async function requireGroupAdmin(): Promise<CurrentUser> {
  const user = await requireBackOffice();
  if (!user.is_group_admin) {
    throw new Error("Accès refusé : réservé au gérant du groupe.");
  }
  return user;
}

/* ── Gardes de PAGE : redirigent au lieu de lever ─────────────────────────── */

import { redirect } from "next/navigation";

/**
 * Gardes de page. Une page ne peut pas poser de cookie (donc pas de flash) :
 * on redirige vers l'accueil avec `?refus=…`, que le tableau de bord affiche.
 */
export async function modulePageGuard(m: AppModule): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.modules.includes(m)) redirect(`/?refus=${m}`);
  return user;
}

export async function financePageGuard(): Promise<CurrentUser> {
  return modulePageGuard("finance");
}

/** Page d'administration : gérant du groupe uniquement. */
export async function groupAdminPageGuard(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.is_group_admin) redirect("/?refus=admin");
  return user;
}

/**
 * Messages du bandeau `/?refus=…`. Un message par module (vérifié par le
 * type : ajouter un module dans lib/roles.ts oblige à écrire son message),
 * plus les refus qui ne sont pas des modules.
 */
export const REFUS_MESSAGES: Record<string, string> = {
  exploitation: "Le module Exploitation n'est pas activé sur ton compte.",
  flotte: "Le module Flotte n'est pas activé sur ton compte.",
  social: "Le module Social n'est pas activé sur ton compte.",
  finance: "Le module Finance n'est pas activé sur ton compte.",
  conformite: "Le module Conformité n'est pas activé sur ton compte.",
  sous_traitance: "Le module Sous-traitance n'est pas activé sur ton compte.",
  admin: "L'administration des comptes est réservée au gérant du groupe (module Admin).",
  perimetre: "Cette donnée est hors de ton périmètre (autre société ou autre site).",
  role: "Cet écran est réservé à l'exploitation.",
} satisfies Record<AppModule | "perimetre" | "role", string>;
