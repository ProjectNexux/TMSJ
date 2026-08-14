/**
 * lib/workspace.ts — espace de données et rôle du compte connecté.
 *
 * Deux espaces cohabitent dans la même base :
 *   • "demo" : les données fictives de simulation (compte test)
 *   • "reel" : les vraies données de Jamal (compte jamal)
 * Seules les sociétés sont communes ; tout le reste est filtré par `workspace`.
 *
 * SÉCURITÉ : l'espace et le rôle sont lus dans app_metadata, que l'utilisateur
 * NE PEUT PAS modifier (contrairement à user_metadata, réécrivable via l'API
 * auth avec sa propre session). Toute écriture de ces champs passe par la clé
 * secrète côté serveur.
 */

import { cache } from "react";
import { createSupabaseServerClient } from "@/lib/supabase-auth";

export type Workspace = "demo" | "reel";
export type AppRole = "back_office" | "chauffeur";

type Claims = { workspace: Workspace; role: AppRole };

const readClaims = cache(async (): Promise<Claims> => {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const meta = (user?.app_metadata ?? {}) as { workspace?: string; app_role?: string };
  return {
    workspace: meta.workspace === "reel" ? "reel" : "demo",
    role: meta.app_role === "chauffeur" ? "chauffeur" : "back_office",
  };
});

/** Espace du compte connecté — mis en cache pour la durée de la requête. */
export async function getWorkspace(): Promise<Workspace> {
  return (await readClaims()).workspace;
}

export async function getAppRole(): Promise<AppRole> {
  return (await readClaims()).role;
}
