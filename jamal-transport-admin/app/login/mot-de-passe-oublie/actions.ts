"use server";

import { headers } from "next/headers";
import { createSupabaseServerClient } from "@/lib/supabase-auth";

export type ForgotState = { done?: boolean; error?: string } | undefined;

/**
 * Envoie le lien de réinitialisation. La réponse est TOUJOURS la même, que
 * l'adresse existe ou non : on ne révèle pas à un inconnu quels emails ont
 * un compte chez nous.
 */
export async function requestPasswordReset(_prev: ForgotState, formData: FormData): Promise<ForgotState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (!email || !email.includes("@")) return { error: "Indique ton adresse email." };

  const h = await headers();
  const origin =
    process.env.NEXT_PUBLIC_SITE_URL ??
    h.get("origin") ??
    `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000"}`;

  const supabase = await createSupabaseServerClient();
  // Le lien reçu passe par /auth/callback (qui écrit la session) puis
  // atterrit sur la page de nouveau mot de passe.
  await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${origin}/auth/callback?next=/auth/reset-password`,
  });

  // Même en cas d'erreur Supabase (adresse inconnue, quota), on affiche le
  // même message : c'est voulu.
  return { done: true };
}
