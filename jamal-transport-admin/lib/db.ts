/**
 * lib/db.ts
 * ═══════════════════════════════════════════════════════════════════════════
 * Couche base de données — Supabase (Postgres).
 *
 * L'app est entièrement server-rendered : ce client n'est instancié que côté
 * serveur, avec la clé secrète (service role). Les tables ont RLS activé sans
 * policy anon → seule la clé secrète permet l'accès.
 *
 * Variables d'environnement requises (.env.local) :
 *   NEXT_PUBLIC_SUPABASE_URL   — URL du projet (https://xxx.supabase.co)
 *   SUPABASE_SECRET_KEY        — clé secrète (sb_secret_...) ou service_role
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let client: SupabaseClient | undefined;

export function supa(): SupabaseClient {
  if (client) return client;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url) throw new Error("NEXT_PUBLIC_SUPABASE_URL manquante dans .env.local");
  if (!key) {
    throw new Error(
      "SUPABASE_SECRET_KEY manquante dans .env.local — copiez la clé secrète depuis le dashboard Supabase (Settings → API keys)."
    );
  }

  client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}

/** Lance une erreur lisible si une requête Supabase échoue. */
export function unwrap<T>(result: { data: T | null; error: { message: string } | null }, context: string): T {
  if (result.error) throw new Error(`Supabase [${context}]: ${result.error.message}`);
  return (result.data ?? []) as T;
}
