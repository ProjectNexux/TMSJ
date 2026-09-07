import { notFound } from "next/navigation";
import { financePageGuard } from "@/lib/session";
import { Plus } from "lucide-react";
import { createLedgerEntry } from "@/app/actions";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { StatusPill, statusLabel } from "@/components/status-pill";
import { formatCurrency, formatDate, formatNumber, currentPeriod } from "@/lib/format";
import {
  getCompanyById,
  getLedgerByCompanyFull,
  getSiteOptionsByCompany,
} from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function CompanyAccountingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await financePageGuard();
  const { id } = await params;
  const [company, entries, sites] = await Promise.all([getCompanyById(id), getLedgerByCompanyFull(id), getSiteOptionsByCompany(id)]);
  if (!company) notFound();

  // Totaux du mois courant, agrégés en SQL (ledger_totals) — même chiffre que
  // le hub et le tableau de bord société.
  const revenues = company.revenue;
  const expenses = company.expenses;
  const pending = entries.filter((e) => !["Pret", "Envoye comptable", "Paye"].includes(e.status)).length;
  const solde = revenues - expenses;

  return (
    <main className="page">
      <PageHeader eyebrow={company.name} title="Comptabilité" />

      <section className="stat-grid">
        <StatCard label="Recettes" value={formatCurrency(revenues)} detail={`Période ${company.period}`} tone="green" />
        <StatCard label="Dépenses" value={formatCurrency(expenses)} detail={`Période ${company.period}`} tone="red" />
        <StatCard label="Solde" value={formatCurrency(solde)} detail={`Période ${company.period}`} tone="blue" />
        <StatCard label="À traiter" value={formatNumber(pending)} tone="orange" />
      </section>

      <section className="grid-2">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Ajouter une pièce</h2>
              <p>Ventilation interne — {company.name}</p>
            </div>
          </div>
          <form action={createLedgerEntry} className="form-grid">
            <input type="hidden" name="company_id" value={id} />
            <input type="hidden" name="redirect_to" value={`/societes/${id}/comptabilite`} />
            <div className="field full">
              <label htmlFor="label">Libellé</label>
              <input id="label" name="label" required />
            </div>
            <div className="field">
              <label htmlFor="type">Type</label>
              <select id="type" name="type" defaultValue="Depense">
                <option value="Depense">Dépense</option>
                <option>Recette</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="amount">Montant HT</label>
              <input id="amount" name="amount" inputMode="decimal" required />
            </div>
            <div className="field">
              <label htmlFor="tax_rate">TVA</label>
              <select id="tax_rate" name="tax_rate" defaultValue="20">
                <option value="20">20 %</option>
                <option value="10">10 %</option>
                <option value="5.5">5,5 %</option>
                <option value="0">0 %</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="period">Période</label>
              <input id="period" name="period" defaultValue={currentPeriod()} required />
            </div>
            <div className="field">
              <label htmlFor="site_id">Site</label>
              <select id="site_id" name="site_id" defaultValue="">
                <option value="">Société seulement</option>
                {sites.map((site) => (
                  <option key={site.id} value={site.id}>
                    {site.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="status">État</label>
              <select id="status" name="status" defaultValue="A classer">
                {["A classer", "A valider", "Pret", "Envoye comptable", "Paye"].map((v) => (
                  <option key={v} value={v}>{statusLabel(v)}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="due_date">Échéance</label>
              <input id="due_date" name="due_date" type="date" />
            </div>
            <div className="full">
              <button className="button" type="submit">
                <Plus size={16} aria-hidden="true" />
                Ajouter
              </button>
            </div>
          </form>
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Flux comptables</h2>
              <p>{entries.length} piece{entries.length > 1 ? "s" : ""} — {company.name}</p>
            </div>
          </div>
          {entries.length > 0 ? (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Libellé</th>
                    <th>Type</th>
                    <th>Site</th>
                    <th>Montant</th>
                    <th>Échéance</th>
                    <th>État</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((entry) => (
                    <tr key={entry.id}>
                      <td className="strong-cell">{entry.label}</td>
                      <td>{entry.type}</td>
                      <td>{entry.site_name ?? "General"}</td>
                      <td>{formatCurrency(entry.amount)}</td>
                      <td>{formatDate(entry.due_date)}</td>
                      <td>
                        <StatusPill value={entry.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted" style={{ fontSize: 14 }}>Aucune ecriture pour {company.name}.</p>
          )}
        </div>
      </section>
    </main>
  );
}
