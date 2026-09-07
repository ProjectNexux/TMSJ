import { NextResponse } from "next/server";
import { requireBackOffice } from "@/lib/session";

/**
 * Recherche d'entreprise par SIRET/SIREN via l'annuaire public de l'État
 * (recherche-entreprises.api.gouv.fr — gratuit, sans clé).
 *
 * Sert au remplissage automatique de la fiche client : on tape le numéro,
 * la raison sociale et l'adresse arrivent toutes seules. L'appel part du
 * SERVEUR : le navigateur ne parle jamais directement à l'annuaire.
 */
export async function GET(request: Request) {
  await requireBackOffice();

  const { searchParams } = new URL(request.url);
  const raw = (searchParams.get("siret") ?? "").replace(/[\s.]/g, "");

  if (!/^\d{9}$|^\d{14}$/.test(raw)) {
    return NextResponse.json(
      { error: "Tape un SIREN (9 chiffres) ou un SIRET (14 chiffres)." },
      { status: 400 }
    );
  }

  try {
    const res = await fetch(
      `https://recherche-entreprises.api.gouv.fr/search?q=${raw}&page=1&per_page=1`,
      { headers: { Accept: "application/json" }, cache: "no-store" }
    );
    if (!res.ok) throw new Error(`annuaire ${res.status}`);
    const data = (await res.json()) as any;

    const hit = data?.results?.[0];
    if (!hit) {
      return NextResponse.json(
        { error: "Aucune entreprise trouvée pour ce numéro." },
        { status: 404 }
      );
    }

    // Si le numéro tapé est le SIRET d'un établissement secondaire, on prend
    // l'adresse de CET établissement, pas celle du siège.
    const etab = Array.isArray(hit.matching_etablissements)
      ? hit.matching_etablissements.find((e: any) => e?.siret === raw) ?? null
      : null;
    const src = etab ?? hit.siege ?? {};

    const addressParts = [src.numero_voie, src.indice_repetition, src.type_voie, src.libelle_voie]
      .filter(Boolean)
      .join(" ");

    return NextResponse.json({
      name: hit.nom_raison_sociale ?? hit.nom_complet ?? "",
      siret: src.siret ?? (raw.length === 14 ? raw : ""),
      address: addressParts || src.adresse || "",
      postal_code: src.code_postal ?? "",
      city: src.libelle_commune ?? "",
    });
  } catch {
    return NextResponse.json(
      { error: "Annuaire des entreprises injoignable — réessaie dans un instant." },
      { status: 502 }
    );
  }
}
