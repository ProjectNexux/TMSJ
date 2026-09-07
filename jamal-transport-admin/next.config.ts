import type { NextConfig } from "next";

/**
 * En-têtes de sécurité appliqués à toute l'app.
 *
 * `frame-ancestors 'none'` empêche qu'une page tierce affiche le back-office
 * dans une iframe : sans cela, un exploitant connecté peut être amené par
 * superposition à soumettre un formulaire d'écriture (seuil de marge, délai de
 * paiement, relance) sans le voir. La protection CSRF native des server actions
 * ne couvre pas ce cas, puisque la soumission part du bon domaine.
 */

/** Origine de Supabase (photos signées, storage) — calculée au build. */
function supabaseOrigin(): string | null {
  const raw = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!raw) return null;
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

/**
 * CSP compatible Next 15 App Router SANS nonce (pas de middleware nonce) :
 * les scripts et styles inline de Next imposent 'unsafe-inline'. Ce que la
 * CSP couvre concrètement :
 *   • Leaflet : servi depuis /vendor (self), tuiles a/b/c.tile.openstreetmap.org ;
 *   • photos / signatures : URL signées Supabase Storage (img-src *.supabase.co
 *     + origine configurée, ex. 127.0.0.1:54321 en local) ;
 *   • prévisualisation des photos d'état des lieux : blob: (URL.createObjectURL) ;
 *   • signature POD : data:image/png (canvas.toDataURL) ;
 *   • uploads : via server actions ⇒ connect-src 'self' ;
 *   • navigation externe (Waze, Google Maps) : de simples liens, pas concernés.
 * En développement, Next a besoin d'eval (HMR) : CSP complète seulement en prod.
 */
function contentSecurityPolicy(): string {
  const supabaseSources = ["https://*.supabase.co", supabaseOrigin()].filter(Boolean).join(" ");
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: https://*.tile.openstreetmap.org ${supabaseSources}`,
    `connect-src 'self' ${supabaseSources}`,
    "font-src 'self' data:",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}

const isProd = process.env.NODE_ENV === "production";

const securityHeaders = [
  { key: "Content-Security-Policy", value: isProd ? contentSecurityPolicy() : "frame-ancestors 'none'" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "same-origin" },
  // HSTS : le navigateur n'accepte plus que HTTPS pendant 2 ans (préchargeable).
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  // Caméra (photos d'état des lieux) et géolocalisation (portail chauffeur)
  // uniquement pour notre origine ; jamais de micro.
  { key: "Permissions-Policy", value: "camera=(self), geolocation=(self), microphone=()" },
];

const nextConfig: NextConfig = {
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
