"use client";

/**
 * Dernier filet (erreur dans le layout racine lui-même). Jamais le message
 * brut : seulement la référence de corrélation, retrouvable dans les
 * journaux serveur.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="fr">
      <body style={{ fontFamily: "system-ui", padding: "48px", background: "#0b1220", color: "#e2e8f0" }}>
        <h1 style={{ fontSize: "1.2rem" }}>Erreur inattendue</h1>
        <p style={{ color: "#f87171" }}>
          Une erreur technique est survenue — rien n&apos;a été enregistré.
          {error.digest ? <> Référence : <code>{error.digest}</code></> : null}
        </p>
        <button
          onClick={reset}
          style={{ padding: "10px 18px", borderRadius: 10, border: "none", background: "#2563eb", color: "#fff", cursor: "pointer" }}
        >
          Réessayer
        </button>
      </body>
    </html>
  );
}
