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

/**
 * Plafond de lignes de Supabase hébergé (`max_rows`) : au-delà, PostgREST
 * tronque SANS erreur. Une liste de 1 000 lignes exactement est donc presque
 * toujours une liste tronquée — et un total calculé dessus est faux.
 */
export const MAX_ROWS = 1000;

/**
 * Lance une erreur lisible si une requête Supabase échoue — ou si elle a
 * atteint le plafond de lignes : on préfère une page en erreur à un KPI faux.
 * Toute lecture doit donc être fenêtrée (dates, `.limit()` < 1000, `pageRange`)
 * ou remplacée par une agrégation SQL (`rpc`).
 */
export function unwrap<T>(result: { data: T | null; error: { message: string } | null }, context: string): T {
  if (result.error) throw new Error(`Supabase [${context}]: ${result.error.message}`);
  const data = result.data;
  if (Array.isArray(data) && data.length >= MAX_ROWS) {
    throw new Error(
      `Supabase [${context}]: résultat tronqué à ${MAX_ROWS} lignes — ajouter une fenêtre ou une agrégation SQL`
    );
  }
  return (data ?? []) as T;
}

/**
 * Bornes `.range(from, to)` d'une page (1 = première). La taille est plafonnée
 * sous MAX_ROWS pour rester compatible avec `unwrap`.
 */
export function pageRange(page: number, size: number): { from: number; to: number; page: number; size: number } {
  const safeSize = Math.max(1, Math.min(MAX_ROWS - 1, Math.floor(size) || 1));
  const safePage = Math.max(1, Math.floor(page) || 1);
  const from = (safePage - 1) * safeSize;
  return { from, to: from + safeSize - 1, page: safePage, size: safeSize };
}

