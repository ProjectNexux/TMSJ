import { NextResponse } from "next/server";
import { requireFinance } from "@/lib/session";
import { buildAccountingExport } from "@/lib/accounting-export";
import { getCompanyThresholds } from "@/lib/analytics";
import { csvNumber, currentPeriod, toCsv } from "@/lib/format";

/** Export CSV du dossier mensuel — fichier à transmettre au cabinet comptable. */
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

  const companyParam = searchParams.get("societe");
  const companies = await getCompanyThresholds();
  const companyId = companies.some((c) => c.id === companyParam) ? (companyParam as string) : undefined;

  const data = await buildAccountingExport(period, companyId);

  const header = ["Journal", "Date", "Piece", "Compte", "Libelle compte", "Libelle ecriture", "Debit", "Credit", "Societe"];
  const body = data.lines.map((l) => [
    l.journal,
    l.date,
    l.piece,
    l.account,
    l.account_label,
    l.label,
    l.debit ? csvNumber(l.debit) : "",
    l.credit ? csvNumber(l.credit) : "",
    l.company_name,
  ]);

  return new NextResponse(toCsv([header, ...body]), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="journaux-${period}.csv"`,
      "Cache-Control": "private, no-store, max-age=0",
    },
  });
}
