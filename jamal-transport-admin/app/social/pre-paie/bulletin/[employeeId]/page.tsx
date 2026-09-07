import { financePageGuard } from "@/lib/session";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { PrintButton } from "@/components/print-button";
import { StatusPill } from "@/components/status-pill";
import { currentPeriod, formatCurrencyExact, formatNumber } from "@/lib/format";
import { OT25_RATE, OT50_RATE, getPayrollLines } from "@/lib/payroll";

export const dynamic = "force-dynamic";

function monthLabel(period: string) {
  const [y, m] = period.split("-").map(Number);
  return new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric" }).format(new Date(Date.UTC(y, m - 1, 1)));
}

/**
 * Bulletin de pré-paie d'un salarié pour un mois : le même calcul que le
 * tableau de pré-paie (lib/payroll.ts), présenté ligne à ligne. C'est le
 * document qu'on montre au salarié qui conteste, et qu'on joint au dossier
 * envoyé au cabinet — qui, lui, établit le bulletin officiel.
 */
export default async function BulletinPage({
  params,
  searchParams,
}: {
  params: Promise<{ employeeId: string }>;
  searchParams: Promise<{ period?: string }>;
}) {
  await financePageGuard();
  const { employeeId } = await params;
  const { period: raw } = await searchParams;
  const period = raw && /^\d{4}-\d{2}$/.test(raw) ? raw : currentPeriod();

  const lines = await getPayrollLines(period);
  const line = lines.find((l) => l.employee.id === employeeId);
  if (!line) notFound();

  const { employee, variables: v, computation: c } = line;
  const rows: { label: string; detail?: string; amount: number; kind?: "plus" | "minus" | "total" | "info" }[] = [
    {
      label: "Salaire de base",
      detail: `${formatNumber(employee.contract_hours)} h × ${formatCurrencyExact(c.hourly_rate)}/h`,
      amount: c.base_salary,
      kind: "plus",
    },
  ];
  if (c.absence_deduction > 0) {
    rows.push({
      label: "Absence non rémunérée",
      detail: `${formatNumber(v.unpaid_absence_hours)} h × ${formatCurrencyExact(c.hourly_rate)}`,
      amount: -c.absence_deduction,
      kind: "minus",
    });
  }
  if (c.overtime_hours_25 > 0) {
    rows.push({
      label: `Heures supplémentaires +${Math.round((OT25_RATE - 1) * 100)} %`,
      detail: `${formatNumber(c.overtime_hours_25)} h × ${formatCurrencyExact(c.hourly_rate * OT25_RATE)} (jusqu'à ${c.ot25_threshold} h)`,
      amount: c.overtime_hours_25 * c.hourly_rate * OT25_RATE,
      kind: "plus",
    });
  }
  if (c.overtime_hours_50 > 0) {
    rows.push({
      label: `Heures supplémentaires +${Math.round((OT50_RATE - 1) * 100)} %`,
      detail: `${formatNumber(c.overtime_hours_50)} h × ${formatCurrencyExact(c.hourly_rate * OT50_RATE)}`,
      amount: c.overtime_hours_50 * c.hourly_rate * OT50_RATE,
      kind: "plus",
    });
  }
  if (c.bonus > 0) rows.push({ label: "Primes", amount: c.bonus, kind: "plus" });
  rows.push({ label: "Brut soumis à cotisations", amount: c.gross_taxable, kind: "total" });
  rows.push({
    label: "Cotisations salariales (estimation)",
    detail: `${formatNumber(employee.employee_charges_pct)} % du brut`,
    amount: -c.employee_charges,
    kind: "minus",
  });
  rows.push({ label: "Net avant indemnités", amount: c.net_before_allowances, kind: "total" });
  if (c.meal_allowance > 0) {
    rows.push({
      label: "Indemnités repas (panier)",
      detail: v.meal_allowance_amount !== null ? "montant saisi" : `${formatNumber(v.worked_days)} jour(s) × ${formatCurrencyExact(employee.meal_allowance_daily)}`,
      amount: c.meal_allowance,
      kind: "plus",
    });
  }
  if (c.km_allowance > 0) rows.push({ label: "Indemnités kilométriques", amount: c.km_allowance, kind: "plus" });
  if (c.deductions > 0) rows.push({ label: "Retenue / acompte", amount: -c.deductions, kind: "minus" });

  return (
    <main className="page">
      <div className="page-header no-print">
        <div>
          <span className="eyebrow">Social · Pré-paie</span>
          <h1>Bulletin de pré-paie</h1>
        </div>
        <div className="page-actions">
          <Link href={`/social/pre-paie?period=${period}`} className="button secondary">
            <ArrowLeft size={16} aria-hidden="true" />
            Retour à la pré-paie
          </Link>
          <PrintButton />
        </div>
      </div>

      <section className="panel invoice-sheet">
        <div className="invoice-head">
          <div>
            <h2>
              {employee.first_name} {employee.last_name}
            </h2>
            <p className="muted-note">
              {employee.role} · {employee.site_name}
            </p>
          </div>
          <div className="invoice-meta">
            <div>
              <dt>Période</dt>
              <dd>{monthLabel(period)}</dd>
            </div>
            <div>
              <dt>Jours travaillés</dt>
              <dd>{formatNumber(v.worked_days)}</dd>
            </div>
            <div>
              <dt>État</dt>
              <dd>
                <StatusPill value={v.status} />
              </dd>
            </div>
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Rubrique</th>
                <th>Détail</th>
                <th>Montant</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={`${r.label}-${i}`} className={r.kind === "total" ? "invoice-grand" : undefined}>
                  <td className={r.kind === "total" ? "strong-cell" : undefined}>{r.label}</td>
                  <td className="muted-note">{r.detail ?? ""}</td>
                  <td className={r.kind === "minus" ? "margin-negative" : r.kind === "total" ? "strong-cell" : undefined}>
                    {formatCurrencyExact(r.amount)}
                  </td>
                </tr>
              ))}
              <tr className="invoice-grand">
                <td className="strong-cell">NET À VERSER (estimation)</td>
                <td></td>
                <td className="strong-cell">{formatCurrencyExact(c.net_payable)}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="invoice-totals">
          <h3>Coût employeur</h3>
          <div className="metric-list">
            <div className="metric-row">
              <span>Brut soumis à cotisations</span>
              <strong>{formatCurrencyExact(c.gross_taxable)}</strong>
            </div>
            <div className="metric-row">
              <span>Charges patronales ({formatNumber(employee.employer_charges_pct)} %)</span>
              <strong>{formatCurrencyExact(c.employer_charges)}</strong>
            </div>
            <div className="metric-row">
              <span>Indemnités (repas + km)</span>
              <strong>{formatCurrencyExact(c.meal_allowance + c.km_allowance)}</strong>
            </div>
            <div className="metric-row">
              <span>
                <strong>Coût total du mois</strong>
              </span>
              <strong>{formatCurrencyExact(c.total_employer_cost)}</strong>
            </div>
          </div>
        </div>

        {v.auto_filled_at ? (
          <p className="muted-note">
            Jours et heures issus des tournées terminées ({formatNumber(v.tournees_done)} tournée(s),{" "}
            {formatNumber(v.tms_hours)} h) — modifiables dans le tableau de pré-paie.
          </p>
        ) : null}

        <p className="invoice-footer">
          Document indicatif établi par l&apos;exploitation à partir des variables du mois. Il ne remplace pas le
          bulletin de paie officiel, établi par le cabinet de paie à partir de ces mêmes variables.
        </p>
      </section>
    </main>
  );
}
