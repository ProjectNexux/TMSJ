import { DeleteButton } from "@/components/delete-button";
import { financePageGuard } from "@/lib/session";
import Link from "next/link";
import { FileDown, Plus } from "lucide-react";
import { createLedgerEntry, deleteLedgerEntry } from "@/app/actions";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { StatusPill, statusLabel } from "@/components/status-pill";
import { EmptyState } from "@/components/empty-state";
import { PendingButton } from "@/components/pending-button";
import { formatCurrency, formatDate, formatNumber, currentPeriod } from "@/lib/format";
import { getCompanyOptions, getLedgerEntries, getSiteOptions, getTotals } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function AccountingPage() {
  await financePageGuard();
  // Quatre lectures indépendantes, en parallèle.
  const [totals, entries, companies, sites] = await Promise.all([
    getTotals(),
    getLedgerEntries(),
    getCompanyOptions(),
    getSiteOptions(),
  ]);
  const pending = entries.filter((entry) => !["Pret", "Envoye comptable", "Paye"].includes(entry.status)).length;

  return (
    <main className="page">
      <PageHeader eyebrow="Comptabilité" title="Pièces et flux">
        <Link href="/comptabilite/cloture" className="button">
          <FileDown size={16} aria-hidden="true" />
          Clôture mensuelle
        </Link>
      </PageHeader>

      <section className="stat-grid">
        <StatCard label="Recettes" value={formatCurrency(totals.revenue)} detail={`Période ${totals.period}`} tone="green" />
        <StatCard label="Dépenses" value={formatCurrency(totals.expenses)} detail={`Période ${totals.period}`} tone="red" />
        <StatCard label="Solde" value={formatCurrency(totals.revenue - totals.expenses)} detail={`Période ${totals.period}`} tone="blue" />
        <StatCard label="À traiter" value={formatNumber(pending)} tone="orange" />
      </section>

      <section className="grid-2">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Ajouter une pièce</h2>
              <p>Ventilation par société et par site</p>
            </div>
          </div>
          <form action={createLedgerEntry} className="form-grid">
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
              <label htmlFor="company_id">Société</label>
              <select id="company_id" name="company_id" required>
                {companies.map((company) => (
                  <option key={company.id} value={company.id}>
                    {company.label}
                  </option>
                ))}
              </select>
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
              <PendingButton pendingLabel="Ajout…">
                <Plus size={16} aria-hidden="true" />
                Ajouter
              </PendingButton>
            </div>
          </form>
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Flux comptables</h2>
              <p>Pièces des 12 derniers mois, les plus récentes d'abord</p>
            </div>
          </div>
          {entries.length === 0 ? (
            <EmptyState
              title="Aucune pièce comptable sur les 12 derniers mois"
              hint="Saisis la première pièce avec le formulaire ci-contre, ou génère des factures : elles alimentent le grand livre."
              href="/facturation"
              action="Aller à la facturation"
            />
          ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Libellé</th>
                  <th>Société</th>
                  <th>Site</th>
                  <th>Montant</th>
                  <th>Échéance</th>
                  <th>État</th>
                  <th aria-label="Actions"></th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <tr key={entry.id}>
                    <td className="strong-cell">{entry.label}</td>
                    <td>{entry.company_name}</td>
                    <td>{entry.site_name ?? "General"}</td>
                    <td>{formatCurrency(entry.amount)}</td>
                    <td>{formatDate(entry.due_date)}</td>
                    <td>
                      <StatusPill value={entry.status} />
                    </td>
                    <td className="num">
                      {/* Une écriture née d'une facture appartient à la facture :
                          le serveur la protège et renvoie vers l'avoir. */}
                      <DeleteButton action={deleteLedgerEntry} id={entry.id} quoi={`l'écriture « ${entry.label} »`} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
        </div>
      </section>
    </main>
  );
}
