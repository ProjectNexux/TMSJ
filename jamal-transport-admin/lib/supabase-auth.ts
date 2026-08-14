/**
 * lib/supabase-auth.ts — authentification via Supabase Auth.
 * Les comptes vivent dans Authentication → Users du dashboard Supabase ;
 * les sessions sont des cookies gérés par @supabase/ssr.
 *
 * NB : ce client (clé publique) ne sert QUE pour l'auth. L'accès aux données
 * reste sur le client serveur à clé secrète (lib/db.ts) — les tables ont RLS
 * activé sans policy publique.
 */

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

function publicKey() {
  const key =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!key) throw new Error("Clé publique Supabase manquante dans .env.local");
  return key;
}

export async function createSupabaseServerClient() {
  const store = await cookies();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!url) throw new Error("NEXT_PUBLIC_SUPABASE_URL manquante dans .env.local");

  return createServerClient(url, publicKey(), {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (cookiesToSet) => {
        try {
          cookiesToSet.forEach(({ name, value, options }) => store.set(name, value, options));
        } catch {
          // setAll appelé depuis un Server Component : ignoré, le middleware rafraîchit.
        }
      },
    },
  });
}
