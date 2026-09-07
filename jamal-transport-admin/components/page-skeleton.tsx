/**
 * Squelette de page (classe `.loading-skeleton`) : affiché par les
 * `loading.tsx` des écrans lourds pendant le rendu serveur, et en repli
 * `<Suspense>` du tableau de bord. Volontairement absent des routes qui
 * répondent 404 (`notFound()`) : un squelette streamé y transformerait le
 * 404 en 200.
 */
export function PageSkeleton({ cards = 4 }: { cards?: number }) {
  return (
    <main className="page" aria-busy="true" aria-label="Chargement">
      <div className="loading-skeleton loading-title" />
      <div className="stat-grid">
        {Array.from({ length: cards }, (_, i) => (
          <div className="loading-skeleton loading-card" key={i} />
        ))}
      </div>
      <div className="loading-skeleton loading-panel" />
    </main>
  );
}
