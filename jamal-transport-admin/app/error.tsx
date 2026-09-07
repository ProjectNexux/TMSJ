"use client";

import { useEffect } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

/**
 * Frontière d'erreur : affiche les messages métier levés au rendu d'une page
 * (« Tournée déjà facturée », « Salarié introuvable dans cet espace »…) au
 * lieu de l'écran générique de Next.js.
 *
 * Ce qui n'est JAMAIS montré : un message technique (Supabase, Postgres,
 * réseau). Il révèle des noms de tables ou de contraintes sans aider
 * l'utilisateur. On affiche alors un message générique + l'identifiant de
 * corrélation (`digest`) que Next inscrit aussi dans les journaux serveur,
 * pour retrouver la trace complète.
 */
const TECHNICAL = /supabase|postgres|pgrst|duplicate key|violates|constraint|relation "|syntax error|fetch failed|econn|timeout|jwt|server components render|digest property/i;

function isTechnical(error: Error & { digest?: string }): boolean {
  if (!error.message) return true;
  if (TECHNICAL.test(error.message)) return true;
  // En production, Next remplace le message des erreurs serveur par un texte
  // anglais générique : on le remplace par le nôtre.
  return process.env.NODE_ENV === "production" && /^an error occurred/i.test(error.message);
}

export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const technical = isTechnical(error);

  useEffect(() => {
    // Trace côté navigateur avec l'identifiant : utile pour le support.
    console.error("[page]", error.digest ?? "sans digest", error.message);
  }, [error]);

  return (
    <main className="page">
      <div className="panel error-panel">
        <h2><AlertTriangle size={18} aria-hidden="true" /> Action impossible</h2>
        <p className="error-message">
          {technical ? "Une erreur technique est survenue — rien n'a été enregistré." : error.message}
        </p>
        <p className="muted-note">
          {technical
            ? "Réessaie dans un instant. Si le problème persiste, signale-le en indiquant la référence ci-dessous."
            : "Corrige le point signalé puis réessaie. Si le message n'est pas clair, note-le et signale-le."}
          {error.digest ? <> Référence : <code>{error.digest}</code></> : null}
        </p>
        <button className="button" type="button" onClick={reset}>
          <RotateCcw size={16} aria-hidden="true" /> Réessayer
        </button>
      </div>
    </main>
  );
}
