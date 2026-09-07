import { financePageGuard } from "@/lib/session";
import Link from "next/link";
import { ArrowLeft, Download, Lock, RefreshCcw } from "lucide-react";
import { lockPeriod, recalcFromTournees, resetManualFields, saveEmployeePay, savePayrollVariables } from "./actions";
import { PageHeader } from "@/components/page-header";
import { StatusPill } from "@/components/status-pill";
import { currentPeriod, formatCurrency, formatCurrencyExact, formatNumber } from "@/lib/format";
import { getPayrollLines, ot25Threshold, payrollTotals, weeksInPeriod, type AutoField } from "@/lib/payroll";

const AUTO_LABELS: Record<AutoField, string> = { worked_days: "jours", overtime_hours: "h. supp", unpaid_absence_hours: "h. absence" };
const SOURCE_LABELS = { reel: "réel", estime: "estimé", mixte: "réel + estimé" } as const;

export const dynamic = "force-dynamic";

export default async function PrePaiePage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string }>;
}) {
  await financePageGuard();
  const { period: raw } = await searchParams;
  const period = raw && /^\d{4}-\d{2}$/.test(raw) ? raw : currentPeriod();
  const lines = await getPayrollLines(period);
  const totals = payrollTotals(lines);
  const locked = lines.length > 0 && lines.every((l) => l.variables.status === "Pret paie");
  const weeks = weeksInPeriod(period);
  const threshold = ot25Threshold(period);

  return (
    <main className="page">
      <PageHeader eyebrow="RH & social" title="Pré-paie" />
      <p>
        <Link href="/social" className="button secondary">
          <ArrowLeft size={16} aria-hidden="true" />
          Retour au social
        </Link>
      </p>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Variables de paie — {period} {locked ? "· période verrouillée" : ""}</h2>
            <p>
              Estimations indicatives à transmettre au cabinet de paie · HS +25 % les 8 premières heures de chaque semaine
              ({weeks} semaines ce mois = {threshold} h), +50 % au-delà — approximation mensuelle, la saisie par semaine viendra après la bêta.
            </p>
          </div>
          <div className="panel-actions">
            <form method="get" className="inline-form">
              <input type="month" name="period" defaultValue={period} aria-label="Période" />
              <button className="button ghost" type="submit">Changer</button>
            </form>
            <form action={recalcFromTournees}>
              <input type="hidden" name="period" value={period} />
              <button className="button secondary" type="submit" title="Alimente jours, heures et absences depuis le relevé des chauffeurs et les tournées réalisées ; les champs saisis à la main sont conservés">
                <RefreshCcw size={16} aria-hidden="true" />
                Recalculer depuis les tournées
              </button>
            </form>
            <a className="button secondary" href={`/social/pre-paie/export?period=${period}`}>
              <Download size={16} aria-hidden="true" />
              Export CSV
            </a>
            <form action={lockPeriod}>
              <input type="hidden" name="period" value={period} />
              <button className="button" type="submit" title="Toutes les lignes passent en Prêt paie">
                <Lock size={16} aria-hidden="true" />
                Verrouiller
              </button>
            </form>
          </div>
        </div>

        <section className="stat-grid">
          <article className="stat-card"><span>Salariés actifs</span><strong>{formatNumber(totals.employees)}</strong></article>
          <article className="stat-card"><span>Brut soumis</span><strong>{formatCurrency(totals.gross_taxable)}</strong></article>
          <article className="stat-card"><span>Heures supp.</span><strong>{formatNumber(totals.overtime_hours)}</strong></article>
          <article className="stat-card"><span>Net à verser</span><strong>{formatCurrency(totals.net_payable)}</strong></article>
          <article className="stat-card"><span>Coût employeur</span><strong>{formatCurrency(totals.employer_cost)}</strong></article>
        </section>

        <div className="table-wrap">
          <table className="data-table payroll-table">
            <thead>
              <tr>
                <th>Salarié</th>
                <th>Brut base</th>
                <th>Jours</th>
                <th>H. supp</th>
                <th>Prime</th>
                <th>Retenue</th>
                <th>Panier</th>
                <th>Net à verser</th>
                <th>Coût employeur</th>
                <th>Source</th>
                <th>État</th>
              </tr>
            </thead>
            <tbody>
              {lines.length === 0 ? (
                <tr><td colSpan={11}>Aucun salarié actif dans cet espace</td></tr>
              ) : (
                lines.map(({ employee, variables, computation }) => (
                  <tr key={employee.id}>
                    <td className="strong-cell">
                      <Link href={`/social/pre-paie/bulletin/${employee.id}?period=${period}`} title="Voir le bulletin de pré-paie">
                        {employee.first_name} {employee.last_name}
                      </Link>
                      <div className="muted-note">
                        {employee.role} · {employee.site_name}
                        {employee.status === "Sorti" ? <> · <StatusPill value="Sorti" /></> : null}
                      </div>
                    </td>
                    <td>
                      <details>
                        <summary>
                          {formatCurrency(computation.base_salary)}
                          {computation.base_salary === 0 ? <span className="muted-note"> — à renseigner</span> : null}
                        </summary>
                        {/* Profil de paie : c'est ici qu'on fixe le brut d'un
                            salarié déjà créé — il alimente le coût chauffeur
                            des tournées, donc toutes les marges. */}
                        <form action={saveEmployeePay} className="inline-form payroll-form">
                          <input type="hidden" name="employee_id" value={employee.id} />
                          <input
                            name="monthly_gross_salary"
                            type="number"
                            step="0.01"
                            min="0"
                            defaultValue={employee.monthly_gross_salary ?? ""}
                            aria-label="Brut mensuel"
                            title="Salaire brut mensuel (€)"
                            placeholder="Brut €"
                          />
                          <input
                            name="employer_charges_pct"
                            type="number"
                            step="0.1"
                            min="0"
                            max="80"
                            defaultValue={employee.employer_charges_pct}
                            aria-label="Charges patronales %"
                            title="Charges patronales (%)"
                          />
                          <input
                            name="employee_charges_pct"
                            type="number"
                            step="0.1"
                            min="0"
                            max="50"
                            defaultValue={employee.employee_charges_pct}
                            aria-label="Charges salariales %"
                            title="Charges salariales (%)"
                          />
                          <input
                            name="contract_hours"
                            type="number"
                            step="0.01"
                            min="0"
                            defaultValue={employee.contract_hours}
                            aria-label="Heures contractuelles"
                            title="Heures contractuelles mensuelles (151,67 = 35 h)"
                            placeholder="151.67"
                          />
                          <input
                            name="meal_allowance_daily"
                            type="number"
                            step="0.01"
                            min="0"
                            defaultValue={employee.meal_allowance_daily}
                            aria-label="Panier / jour"
                            title="Panier repas par jour (€)"
                          />
                          <button className="button ghost" type="submit">OK</button>
                        </form>
                      </details>
                    </td>
                    {variables.status === "Pret paie" ? (
                      <>
                        <td>{formatNumber(variables.worked_days)}</td>
                        <td>{formatNumber(variables.overtime_hours)}</td>
                        <td>{formatCurrency(variables.bonus_amount)}</td>
                        <td>{formatCurrency(variables.deductions)}</td>
                        <td>{formatCurrency(computation.meal_allowance)}</td>
                      </>
                    ) : (
                      <td colSpan={5}>
                        <form action={savePayrollVariables} className="inline-form payroll-form">
                          <input type="hidden" name="employee_id" value={employee.id} />
                          <input type="hidden" name="period" value={period} />
                          <input name="worked_days" type="number" step="0.5" min="0" defaultValue={variables.worked_days} aria-label="Jours" title="Jours travaillés" />
                          <input name="overtime_hours" type="number" step="0.5" min="0" defaultValue={variables.overtime_hours} aria-label="Heures supp" title="Heures supplémentaires" />
                          <input name="bonus_amount" type="number" step="0.01" min="0" defaultValue={variables.bonus_amount} aria-label="Prime" title="Prime (€)" />
                          <input name="deductions" type="number" step="0.01" min="0" defaultValue={variables.deductions} aria-label="Retenue" title="Retenue (€)" />
                          <input name="unpaid_absence_hours" type="number" step="0.5" min="0" defaultValue={variables.unpaid_absence_hours} aria-label="H. absence" title="Heures d'absence non payées" />
                          <input name="km_allowance" type="number" step="0.01" min="0" defaultValue={variables.km_allowance} aria-label="Frais km" title="Indemnités km (€)" />
                          {/* Panier : vide = automatique (jours × panier/jour), un montant = saisie manuelle */}
                          <input
                            name="meal_allowance_amount"
                            type="number"
                            step="0.01"
                            min="0"
                            defaultValue={variables.meal_allowance_amount ?? ""}
                            placeholder={`auto ${formatCurrency(computation.meal_allowance)}`}
                            aria-label="Panier repas"
                            title="Panier repas du mois (€) — vide = calcul automatique jours × panier/jour"
                          />
                          {/* Le montant calculé était seulement en « placeholder » : invisible dès qu'on lit le tableau. */}
                          {variables.meal_allowance_amount === null ? (
                            <span className="muted-note" title="Panier repas calculé : jours travaillés × panier/jour">
                              panier {formatCurrencyExact(computation.meal_allowance)}
                            </span>
                          ) : null}
                          <button className="button ghost" type="submit">OK</button>
                        </form>
                        {variables.manual_fields.length > 0 ? (
                          <form action={resetManualFields} className="inline-form">
                            <input type="hidden" name="employee_id" value={employee.id} />
                            <input type="hidden" name="period" value={period} />
                            <span className="muted-note">Saisi à la main : {variables.manual_fields.map((f) => AUTO_LABELS[f]).join(", ")} (conservé au recalcul)</span>
                            <button className="link-button" type="submit" title="Le prochain recalcul reprendra ces champs">remettre en automatique</button>
                          </form>
                        ) : null}
                      </td>
                    )}
                    <td className="strong-cell">{formatCurrency(computation.net_payable)}</td>
                    <td>{formatCurrency(computation.total_employer_cost)}</td>
                    <td>
                      {variables.auto_filled_at ? (
                        <span className="muted-note">
                          Auto · {variables.tournees_done} tournée(s), {formatNumber(variables.tms_hours)} h
                          {variables.tms_hours_source ? ` (${SOURCE_LABELS[variables.tms_hours_source]})` : ""}
                        </span>
                      ) : (
                        <span className="muted-note">Manuel</span>
                      )}
                    </td>
                    <td><StatusPill value={variables.status} /></td>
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
