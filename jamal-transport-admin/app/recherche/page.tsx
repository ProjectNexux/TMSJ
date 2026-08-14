import Link from "next/link";
import { Search } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { supa } from "@/lib/db";
import { getWorkspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";

type Hit = { kind: string; id: string; label: string; sublabel: string; href: string };

export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q } = await searchParams;
  const query = (q ?? "").trim();
  let hits: Hit[] = [];

  if (query.length >= 2) {
    const ws = await getWorkspace();
    const { data } = await supa().rpc("global_search", { ws, q: query });
    hits = (data as Hit[]) ?? [];
  }

  return (
    <main className="page">
      <PageHeader eyebrow="Navigation" title="Recherche" />

      <section className="panel">
        <form method="get" className="inline-form search-form">
          <input name="q" defaultValue={query} placeholder="Salarié, plaque, mission, tournée, client, facture…" autoFocus />
          <button className="button" type="submit"><Search size={16} aria-hidden="true" />Rechercher</button>
        </form>

        {query.length >= 2 ? (
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Type</th><th>Résultat</th><th>Détail</th><th></th></tr></thead>
              <tbody>
                {hits.length === 0 ? (
                  <tr><td colSpan={4}>Aucun résultat pour « {query} »</td></tr>
                ) : (
                  hits.map((h) => (
                    <tr key={`${h.kind}-${h.id}`}>
                      <td>{h.kind}</td>
                      <td className="strong-cell">{h.label}</td>
                      <td>{h.sublabel}</td>
                      <td><Link href={h.href} className="button ghost">Ouvrir</Link></td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted-note">Saisis au moins 2 caractères.</p>
        )}
      </section>
    </main>
  );
}
