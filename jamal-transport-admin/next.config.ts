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
const securityHeaders = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
