import { NextResponse } from "next/server";
import { getPayrollLines } from "@/lib/payroll";
import { requireFinance } from "@/lib/session";
import { csvNumber, currentPeriod, toCsv } from "@/lib/format";

/** Export CSV des variables de pré-paie — fichier à transmettre au cabinet. */
export async function GET(request: Request) {
  // Accès refusé → 403 propre plutôt qu'une erreur 500
  try {
    await requireFinance();
  } catch {
    return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
  }
  const { searchParams } = new URL(request.url);
  const raw = searchParams.get("period") ?? "";
  const period = /^\d{4}-\d{2}$/.test(raw) ? raw : currentPeriod();

  const lines = await getPayrollLines(period);

  const header = [
    "Nom", "Prenom", "Poste", "Site", "Periode",
    "Brut base", "Jours travailles", "Heures supp", "HS 25%", "HS 50%",
    "Prime", "Retenue", "Absences (h)", "Panier repas", "Frais km",
    "Brut soumis", "Net a verser (estimation)", "Cout employeur (estimation)", "Statut",
  ];

  const rows = lines.map(({ employee, variables, computation }) => [
    employee.last_name,
    employee.first_name,
    employee.role,
    employee.site_name,
    period,
    csvNumber(computation.base_salary),
    variables.worked_days,
    variables.overtime_hours,
    computation.overtime_hours_25,
    computation.overtime_hours_50,
    csvNumber(variables.bonus_amount),
    csvNumber(variables.deductions),
    variables.unpaid_absence_hours,
    csvNumber(computation.meal_allowance),
    csvNumber(computation.km_allowance),
    csvNumber(computation.gross_taxable),
    csvNumber(computation.net_payable),
    csvNumber(computation.total_employer_cost),
    variables.status,
  ]);

  // Sérialisation commune (lib/format.ts) : anti-injection de formule tableur,
  // sans casser les montants négatifs que le tableur doit lire comme nombres.
  return new NextResponse(toCsv([header, ...rows]), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="pre-paie-${period}.csv"`,
      "Cache-Control": "private, no-store, max-age=0",
    },
  });
}
