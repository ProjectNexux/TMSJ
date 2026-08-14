import Link from "next/link";
import { FileDown, Plus } from "lucide-react";
import { createLedgerEntry } from "@/app/actions";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { StatusPill } from "@/components/status-pill";
import { formatCurrency, formatDate, formatNumber, currentPeriod } from "@/lib/format";
import { getCompanyOptions, getLedgerEntries, getSiteOptions, getTotals } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function AccountingPage() {
  const totals = await getTotals();
  const entries = await getLedgerEntries();
  const companies = await getCompanyOptions();
  const sites = await getSiteOptions();
  const pending = entries.filter((entry) => !["Pret", "Envoye comptable", "Paye"].includes(entry.status)).length;

  return (
    <main className="page">
      <PageHeader eyebrow="Comptabilite" title="Pieces et flux">
        <Link href="/comptabilite/cloture" className="button">
          <FileDown size={16} aria-hidden="true" />
          Cloture mensuelle
        </Link>
      </PageHeader>

      <section className="stat-grid">
        <StatCard label="Recettes" value={formatCurrency(totals.revenue)} tone="green" />
        <StatCard label="Depenses" value={formatCurrency(totals.expenses)} tone="red" />
        <StatCard label="Solde" value={formatCurrency(totals.revenue - totals.expenses)} tone="blue" />
        <StatCard label="A traiter" value={formatNumber(pending)} tone="orange" />
      </section>

      <section className="grid-2">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Ajouter une piece</h2>
              <p>Ventilation par societe et par site</p>
            </div>
          </div>
          <form action={createLedgerEntry} className="form-grid">
            <div className="field full">
              <label htmlFor="label">Libelle</label>
              <input id="label" name="label" required />
            </div>
            <div className="field">
              <label htmlFor="type">Type</label>
              <select id="type" name="type" defaultValue="Depense">
                <option>Depense</option>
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
              <label htmlFor="period">Periode</label>
              <input id="period" name="period" defaultValue={currentPeriod()} required />
            </div>
            <div className="field">
              <label htmlFor="company_id">Societe</label>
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
                <option value="">Societe seulement</option>
                {sites.map((site) => (
                  <option key={site.id} value={site.id}>
                    {site.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="status">Etat</label>
              <select id="status" name="status" defaultValue="A classer">
                <option>A classer</option>
                <option>A valider</option>
                <option>Pret</option>
                <option>Envoye comptable</option>
                <option>Paye</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="due_date">Echeance</label>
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
              <p>Pieces ventilees</p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Libelle</th>
                  <th>Societe</th>
                  <th>Site</th>
                  <th>Montant</th>
                  <th>Echeance</th>
                  <th>Etat</th>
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
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </main>
  );
}
