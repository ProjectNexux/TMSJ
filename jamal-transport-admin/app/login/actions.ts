"use server";

import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase-auth";

export async function login(_prevState: { error?: string } | undefined, formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");

  if (!email || !password) return { error: "Email et mot de passe requis." };

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) return { error: "Identifiants incorrects." };

  // Même page de connexion pour tout le monde : c'est le rôle du compte qui
  // décide de la destination — portail mobile pour un chauffeur, back-office
  // pour l'exploitation.
  const role = (data.user?.app_metadata as { app_role?: string } | undefined)?.app_role;
  redirect(role === "chauffeur" ? "/chauffeur" : "/");
}
