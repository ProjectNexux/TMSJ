"use server";

import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase-auth";
import { logAudit } from "@/lib/audit";

export type ResetState = { error?: string } | undefined;

/**
 * Définit le nouveau mot de passe. Fonctionne pour l'utilisateur qui arrive
 * d'un lien de réinitialisation (session de récupération) comme pour un
 * invité qui active son compte.
 */
export async function updatePassword(_prev: ResetState, formData: FormData): Promise<ResetState> {
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");

  if (password.length < 8) return { error: "8 caractères minimum." };
  if (password !== confirm) return { error: "Les deux mots de passe ne correspondent pas." };

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Lien expiré ou déjà utilisé — redemande un email de réinitialisation." };

  const { error } = await supabase.auth.updateUser({ password });
  if (error) return { error: "Impossible d'enregistrer ce mot de passe. Réessaie." };

  await logAudit("password_reset", "auth", user.id, `Mot de passe redéfini pour ${user.email ?? "?"}`);

  const role = (user.app_metadata as { app_role?: string } | undefined)?.app_role;
  redirect(role === "chauffeur" ? "/chauffeur" : "/");
}
