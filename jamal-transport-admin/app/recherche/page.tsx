import Link from "next/link";
import { Search } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { supa } from "@/lib/db";
import { getScope, getWorkspace } from "@/lib/workspace";
import { getCurrentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

type Hit = { kind: string; id: string; label: string; sublabel: string; href: string };

export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q } = await searchParams;
  const query = (q ?? "").trim();
  let hits: Hit[] = [];

  if (query.length >= 2) {
    const [ws, scope, user] = await Promise.all([getWorkspace(), getScope(), getCurrentUser()]);
    // La recherche respecte le périmètre (société / site) de l'utilisateur
    const { data } = await supa().rpc("global_search", {
      ws,
      q: query,
      p_company: scope.company_id,
      p_site: scope.site_id,
    });
    hits = (data as Hit[]) ?? [];
    // Les factures ne sont visibles que par les gérants
    if (!user?.can_see_finance) hits = hits.filter((h) => h.kind !== "Facture");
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
