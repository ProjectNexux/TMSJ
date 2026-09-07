import Link from "next/link";
import { financePageGuard } from "@/lib/session";
import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/empty-state";
import { formatDateTime, formatNumber } from "@/lib/format";
import { pageRange, supa, unwrap } from "@/lib/db";
import { scopedSupa } from "@/lib/scope";
import { getWorkspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;

type AuditRow = {
  id: string;
  actor_email: string | null;
  action: string;
  entity: string | null;
  entity_id: string | null;
  detail: string | null;
  created_at: string;
};

/**
 * Journal paginé (50 par page), filtrable par action, lu via `scopedSupa()` :
 * `audit_log` porte la société concernée (company_id, migration 50_scope) et
 * fait partie du périmètre — un gérant de société ne voit que ses entrées.
 */
async function loadAudit(page: number, action: string) {
  const ws = await getWorkspace();
  const s = await scopedSupa();
  const range = pageRange(page, PAGE_SIZE);
  let q = s.from("audit_log").select("*", { count: "exact" }).eq("workspace", ws);
  if (action) q = q.eq("action", action);
  const [rowsRes, actionsRes] = await Promise.all([
    q.order("created_at", { ascending: false }).order("id", { ascending: false }).range(range.from, range.to),
    supa().rpc("audit_actions", { ws }),
  ]);
  const rows = unwrap<AuditRow[]>(rowsRes, "audit log");
  const actions = unwrap<{ action: string }[]>(actionsRes, "audit actions").map((a) => a.action);
  return { rows, total: rowsRes.count ?? 0, actions, page: range.page };
}

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ page?: string; action?: string }> }) {
  await financePageGuard();
  const { page: pageParam, action: actionParam } = await searchParams;
  const action = (actionParam ?? "").trim().slice(0, 80);
  const { rows, total, actions, page } = await loadAudit(Number(pageParam ?? 1), action);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const href = (p: number) => `/audit?page=${p}${action ? `&action=${encodeURIComponent(action)}` : ""}`;

  return (
    <main className="page">
      <PageHeader eyebrow="Sécurité" title="Journal d'audit" />
      <p className="muted-note">
        Trace des actions sensibles : facturation, paie, comptes chauffeurs, preuves de livraison, suppressions.
        {" "}{formatNumber(total)} entrée(s){action ? ` pour « ${action} »` : ""} · heure de Paris.
      </p>

      <section className="panel">
        <form method="get" className="inline-form" aria-label="Filtrer par action">
          <label htmlFor="action" className="muted-note">Action</label>
          <select id="action" name="action" defaultValue={action}>
            <option value="">Toutes les actions</option>
            {actions.map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>
          <button className="compact-button" type="submit">Filtrer</button>
          {action ? <Link href="/audit" className="compact-button">Effacer</Link> : null}
        </form>

        {rows.length === 0 ? (
          <EmptyState
            title={action ? `Aucune action « ${action} » enregistrée` : "Aucune action enregistrée pour l'instant"}
            hint="Les écritures sensibles (factures, paie, comptes, suppressions) apparaîtront ici au fil de l'activité."
            href={action ? "/audit" : undefined}
            action={action ? "Voir tout le journal" : undefined}
          />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr><th>Date</th><th>Utilisateur</th><th>Action</th><th>Objet</th><th>Détail</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{formatDateTime(r.created_at)}</td>
                    <td className="strong-cell">{r.actor_email ?? "—"}</td>
                    <td>
                      <Link href={`/audit?action=${encodeURIComponent(r.action)}`}>{r.action}</Link>
                    </td>
                    <td>{r.entity}{r.entity_id ? ` · ${r.entity_id.slice(0, 8)}` : ""}</td>
                    <td>{r.detail ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {pages > 1 ? (
          <nav className="period-switch" aria-label="Pagination du journal">
            {page > 1 ? <Link href={href(page - 1)} className="period-chip">← Précédente</Link> : null}
            <span className="muted-note">Page {formatNumber(page)} / {formatNumber(pages)}</span>
            {page < pages ? <Link href={href(page + 1)} className="period-chip">Suivante →</Link> : null}
          </nav>
        ) : null}
      </section>
    </main>
  );
}
