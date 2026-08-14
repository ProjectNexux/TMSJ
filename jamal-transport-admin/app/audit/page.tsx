import { PageHeader } from "@/components/page-header";
import { formatNumber } from "@/lib/format";
import { getAuditLog } from "@/lib/audit";

export const dynamic = "force-dynamic";

function when(iso: string) {
  return new Intl.DateTimeFormat("fr-FR", {
    day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(new Date(iso));
}

export default async function AuditPage() {
  const rows = await getAuditLog(300);

  return (
    <main className="page">
      <PageHeader eyebrow="Sécurité" title="Journal d'audit" />
      <p className="muted-note">
        Trace des actions sensibles : facturation, paie, comptes chauffeurs, preuves de livraison, suppressions.
        {" "}{formatNumber(rows.length)} entrée(s).
      </p>

      <section className="panel">
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr><th>Date</th><th>Utilisateur</th><th>Action</th><th>Objet</th><th>Détail</th></tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr><td colSpan={5}>Aucune action enregistrée pour l'instant</td></tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.id}>
                    <td>{when(r.created_at)}</td>
                    <td className="strong-cell">{r.actor_email ?? "—"}</td>
                    <td>{r.action}</td>
                    <td>{r.entity}{r.entity_id ? ` · ${r.entity_id.slice(0, 8)}` : ""}</td>
                    <td>{r.detail ?? "—"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
