/**
 * lib/session.ts — utilisateur courant (Supabase Auth) côté serveur.
 * La protection des routes est faite par middleware.ts.
 */

import { createSupabaseServerClient } from "@/lib/supabase-auth";
import { getAppRole } from "@/lib/workspace";

export type CurrentUser = {
  id: string;
  email: string;
  full_name: string;
};

export async function getCurrentUser(): Promise<CurrentUser | null> {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const meta = (user.user_metadata ?? {}) as { full_name?: string; display_name?: string };
  return {
    id: user.id,
    email: user.email ?? "",
    full_name: meta.display_name ?? meta.full_name ?? user.email ?? "Utilisateur",
  };
}

/** Défense en profondeur pour les server actions. */
export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) throw new Error("Non authentifié.");
  return user;
}

/**
 * Garde de rôle pour tout ce qui touche au back-office.
 *
 * Le middleware cloisonne les CHEMINS (/chauffeur ↔ le reste), mais une server
 * action est résolue par son identifiant, pas par l'URL appelée : un compte
 * chauffeur pourrait poster une action back-office depuis une page qui lui est
 * autorisée, et requireUser() n'y verrait qu'un utilisateur authentifié. Le
 * rôle se vérifie donc ici, à la source de l'écriture.
 */
export async function requireBackOffice(): Promise<CurrentUser> {
  const user = await requireUser();
  if ((await getAppRole()) !== "back_office") {
    throw new Error("Accès refusé : cette action est réservée à l'exploitation.");
  }
  return user;
}
