import { NextResponse } from "next/server";
import { requireFinance } from "@/lib/session";
import { getAnalytics, getCompanyThresholds, isRangeKey, resolveRange, type AnalyticsRow } from "@/lib/analytics";
import { csvNumber, todayParis, toCsv } from "@/lib/format";

const AXES = ["client", "vehicule", "chauffeur", "societe"] as const;
type AxisParam = (typeof AXES)[number];

/** Export CSV de l'analyse de rentabilité, axe par axe. */
export async function GET(request: Request) {
  // Accès refusé → 403 propre plutôt qu'une erreur 500
  try {
    await requireFinance();
  } catch {
    return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
  }
  const { searchParams } = new URL(request.url);

  const rangeParam = searchParams.get("periode") ?? "mois";
  const range = isRangeKey(rangeParam) ? rangeParam : "mois";
  const { from, to } = resolveRange(range, todayParis());

  const axisParam = searchParams.get("axe") ?? "client";
  const axis: AxisParam = (AXES as readonly string[]).includes(axisParam) ? (axisParam as AxisParam) : "client";

  // Même validation que la page : le paramètre société est confronté au
  // référentiel avant d'atteindre la requête.
  const companyParam = searchParams.get("societe");
  const companies = await getCompanyThresholds();
  const companyId = companies.some((c) => c.id === companyParam) ? (companyParam as string) : undefined;

  const data = await getAnalytics(from, to, companyId);

  const source: Record<AxisParam, AnalyticsRow[]> = {
    client: data.by_client,
    vehicule: data.by_vehicle,
    chauffeur: data.by_driver,
    societe: data.by_company,
  };
  const rows = source[axis];

  const header = [
    "Axe", "Libelle", "Detail", "Debut", "Fin",
    "Tournees", "Km", "Heures", "CA HT", "Cout", "Marge", "Marge %",
    "Marge / tournee", "CA / km", "Part du CA %", "Sous le seuil",
  ];

  const body = rows.map((r) => [
    axis,
    r.label,
    r.sublabel ?? "",
    from,
    to,
    r.tournees,
    Math.round(r.km),
    csvNumber(r.hours, 1),
    csvNumber(r.revenue),
    csvNumber(r.cost),
    csvNumber(r.margin),
    // Pas de CA : « 0,0 » laisserait croire à l'équilibre, on laisse vide.
    csvNumber(r.margin_pct, 1),
    csvNumber(r.margin_per_tournee),
    csvNumber(r.revenue_per_km, 3),
    csvNumber(r.share_pct, 1),
    r.below_threshold ? "oui" : "non",
  ]);

  return new NextResponse(toCsv([header, ...body]), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="rentabilite-${axis}-${from}_${to}.csv"`,
      // CA, coûts et marges : jamais mis en cache par un proxy ou le navigateur.
      "Cache-Control": "private, no-store, max-age=0",
    },
  });
}
