import { NextResponse } from "next/server";
import { getTrackingByToken } from "@/lib/tracking";

export const dynamic = "force-dynamic";

/**
 * Suivi client public, en JSON — alimente le rafraîchissement automatique de
 * la page /suivi/<token>. Même source que la page (lib/tracking.ts), donc les
 * mêmes garde-fous : jamais de prix, jamais d'identité ni de téléphone du
 * chauffeur, position uniquement pendant le transport, le jour J, et récente.
 *
 * Route publique (non authentifiée) ⇒ limiteur de débit en mémoire par
 * token + IP : 30 requêtes par minute, au-delà 429. Suffisant pour la page
 * (un appel toutes les 20 s) et pour décourager l'énumération de tokens.
 * En mémoire = par instance serveur : c'est un frein, pas une garantie.
 */
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 30;
const hits = new Map<string, { count: number; resetAt: number }>();

function rateLimited(key: string, now: number): boolean {
  // Nettoyage opportuniste pour que la Map ne grossisse pas indéfiniment.
  if (hits.size > 5000) {
    for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
  }
  const entry = hits.get(key);
  if (!entry || entry.resetAt <= now) {
    hits.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return false;
  }
  entry.count += 1;
  return entry.count > MAX_PER_WINDOW;
}

function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  return (forwarded?.split(",")[0] ?? request.headers.get("x-real-ip") ?? "inconnue").trim();
}

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const now = Date.now();
  if (rateLimited(`${token}|${clientIp(request)}`, now)) {
    return NextResponse.json(
      { error: "too_many_requests" },
      { status: 429, headers: { "Retry-After": "60", "Cache-Control": "no-store" } }
    );
  }

  const data = await getTrackingByToken(token);
  if (!data) return NextResponse.json({ error: "not_found" }, { status: 404, headers: { "Cache-Control": "no-store" } });

  // 15 s de cache navigateur : un rafraîchissement manuel répété ne refrappe
  // pas la base ; « private » = jamais de cache partagé (CDN, proxy).
  return NextResponse.json(data, {
    headers: { "Cache-Control": "private, max-age=15" },
  });
}
