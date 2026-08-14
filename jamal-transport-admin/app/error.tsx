"use client";

import { AlertTriangle, RotateCcw } from "lucide-react";

/**
 * Frontière d'erreur : affiche les messages métier levés par les server actions
 * (« Tournée déjà facturée », « Salarié introuvable dans cet espace »…) au lieu
 * de l'écran générique de Next.js.
 */
export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="page">
      <div className="panel error-panel">
        <h2><AlertTriangle size={18} aria-hidden="true" /> Action impossible</h2>
        <p className="error-message">{error.message || "Une erreur est survenue."}</p>
        <p className="muted-note">
          Corrige le point signalé puis réessaie. Si le message n'est pas clair, note-le et signale-le.
        </p>
        <button className="button" type="button" onClick={reset}>
          <RotateCcw size={16} aria-hidden="true" /> Réessayer
        </button>
      </div>
    </main>
  );
}
