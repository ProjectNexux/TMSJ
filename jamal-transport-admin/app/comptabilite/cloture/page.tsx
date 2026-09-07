import { financePageGuard } from "@/lib/session";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, Download } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { buildAccountingExport } from "@/lib/accounting-export";
import { getCompanyThresholds } from "@/lib/analytics";
import { currentPeriod, formatCurrencyExact, formatDate, formatNumber } from "@/lib/format";

export const dynamic = "force-dynamic";

/** Mois précédent (yyyy-mm) — la clôture se fait toujours sur le mois écoulé. */
function shiftPeriod(period: string, months: number): string {
  const [y, m] = period.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + months, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

const JOURNAL_LABELS: Record<string, string> = {
  VE: "Ventes",
  AC: "Achats",
  BQ: "Banque",
};

export default async function CloturePage({
  searchParams,
}: {
  searchParams: Promise<{ periode?: string; societe?: string }>;
}) {
  await financePageGuard();
  const { periode, societe } = await searchParams;
  const period = periode && /^\d{4}-\d{2}$/.test(periode) ? periode : shiftPeriod(currentPeriod(), -1);

  const companies = await getCompanyThresholds();
  const companyId = societe && companies.some((c) => c.id === societe) ? societe : undefined;
  const data = await buildAccountingExport(period, companyId);

  const link = (p: string, c?: string) =>
    `/comptabilite/cloture?periode=${p}${c ? `&societe=${c}` : ""}`;

  const byJournal = (["VE", "AC", "BQ"] as const).map((code) => {
    const lines = data.lines.filter((l) => l.journal === code);
    return {
      code,
      label: JOURNAL_LABELS[code],
      lines: lines.length,
      debit: lines.reduce((sum, l) => sum + l.debit, 0),
      credit: lines.reduce((sum, l) => sum + l.credit, 0),
    };
  });

  return (
    <main className="page">
      <PageHeader eyebrow="Comptabilité" title={`Clôture mensuelle · ${period}`}>
        <Link href="/comptabilite" className="button secondary">
          <ArrowLeft size={16} aria-hidden="true" />
          Pièces et flux
        </Link>
        <a className="button" href={`/comptabilite/export?period=${period}${companyId ? `&societe=${companyId}` : ""}`}>
          <Download size={16} aria-hidden="true" />
          Export cabinet (CSV)
        </a>
      </PageHeader>

      <nav className="period-switch" aria-label="Choix du mois">
        <Link href={link(shiftPeriod(period, -1), companyId)} className="period-chip">
          ← {shiftPeriod(period, -1)}
        </Link>
        <Link href={link(period, companyId)} className="period-chip active">
          {period}
        </Link>
        <Link href={link(shiftPeriod(period, 1), companyId)} className="period-chip">
          {shiftPeriod(period, 1)} →
        </Link>
      </nav>

      <nav className="period-switch" aria-label="Filtrer par société">
        <Link href={link(period)} className={!companyId ? "period-chip active" : "period-chip"}>
          Toutes les sociétés
        </Link>
        {companies.map((c) => (
          <Link key={c.id} href={link(period, c.id)} className={companyId === c.id ? "period-chip active" : "period-chip"}>
            {c.name}
          </Link>
        ))}
      </nav>

      <section className="stat-grid" aria-label="Contrôles de clôture">
        <StatCard
          label="Factures de vente"
          value={formatNumber(data.counts.invoices)}
          detail={[
            data.counts.credit_notes > 0 ? `+ ${formatNumber(data.counts.credit_notes)} avoir(s)` : null,
            data.counts.other_income > 0 ? `+ ${formatNumber(data.counts.other_income)} produit(s) hors facture` : null,
          ]
            .filter(Boolean)
            .join(" · ") || "Hors brouillons (les factures annulées par avoir restent)"}
          tone="blue"
        />
        <StatCard label="Dépenses" value={formatNumber(data.counts.purchases)} detail="Pièces d'achat de la période" tone="orange" />
        <StatCard label="Mouvements bancaires" value={formatNumber(data.counts.bank)} detail="Encaissements et décaissements" tone="neutral" />
        <StatCard
          label="Équilibre"
          value={data.totals.balanced ? "Équilibré" : "Déséquilibré"}
          detail={`${formatCurrencyExact(data.totals.debit)} débit · ${formatCurrencyExact(data.totals.credit)} crédit`}
          tone={data.totals.balanced ? "green" : "red"}
        />
      </section>

      {data.warnings.length > 0 ? (
        <section className="panel conflict-panel">
          <div className="panel-header">
            <div>
              <h2>
                <AlertTriangle size={16} aria-hidden="true" /> À vérifier avant l'envoi
              </h2>
              <p>Le cabinet refusera un dossier incomplet — mieux vaut corriger ici</p>
            </div>
          </div>
          <ul className="metric-list">
            {data.warnings.map((w, i) => (
              <li className="metric-row" key={i}>
                <span>{w}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Journaux du mois</h2>
            <p>Ventes, achats et banque — chaque écriture est équilibrée en partie double</p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Journal</th>
                <th>Lignes</th>
                <th>Débit</th>
                <th>Crédit</th>
              </tr>
            </thead>
            <tbody>
              {byJournal.map((j) => (
                <tr key={j.code}>
                  <td className="strong-cell">
                    {j.code} · {j.label}
                  </td>
                  <td>{formatNumber(j.lines)}</td>
                  <td>{formatCurrencyExact(j.debit)}</td>
                  <td>{formatCurrencyExact(j.credit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Détail des écritures</h2>
            <p>Aperçu de ce que contiendra le fichier transmis au cabinet</p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Journal</th>
                <th>Date</th>
                <th>Pièce</th>
                <th>Compte</th>
                <th>Libellé</th>
                <th>Débit</th>
                <th>Crédit</th>
              </tr>
            </thead>
            <tbody>
              {data.lines.length === 0 ? (
                <tr>
                  <td colSpan={7} className="muted-note">Aucune écriture sur ce mois.</td>
                </tr>
              ) : (
                data.lines.slice(0, 200).map((l, i) => (
                  <tr key={`${l.piece}-${l.account}-${i}`}>
                    <td>{l.journal}</td>
                    <td>{formatDate(l.date)}</td>
                    <td>{l.piece}</td>
                    <td className="strong-cell">
                      {l.account}
                      <br />
                      <span className="muted-note">{l.account_label}</span>
                    </td>
                    <td>{l.label}</td>
                    <td>{l.debit ? formatCurrencyExact(l.debit) : ""}</td>
                    <td>{l.credit ? formatCurrencyExact(l.credit) : ""}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {data.lines.length > 200 ? (
          <p className="muted-note">
            200 lignes affichées sur {formatNumber(data.lines.length)} — le fichier CSV contient l'intégralité.
          </p>
        ) : null}
      </section>
    </main>
  );
}
