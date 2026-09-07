import "server-only";

/**
 * Origine réellement demandée par le navigateur. Derrière un proxy (Vercel,
 * nginx) `request.url` peut dire « localhost » : on préfère l'URL publique
 * configurée, puis les en-têtes forwardés.
 */
export function requestOrigin(request: Request): string {
  if (process.env.NEXT_PUBLIC_SITE_URL) return process.env.NEXT_PUBLIC_SITE_URL.replace(/\/$/, "");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const proto =
    request.headers.get("x-forwarded-proto") ?? (host?.startsWith("localhost") || host?.startsWith("127.") ? "http" : "https");
  return host ? `${proto}://${host}` : new URL(request.url).origin;
}
