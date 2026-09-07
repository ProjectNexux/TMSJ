/**
 * lib/pricing.ts — grille tarifaire (modèle Pikka, réécrit).
 *
 * Prix d'une mission = frais fixes + km × tarif/km,
 *   + majoration ADR (marchandises dangereuses),
 *   + surcharge gazole indexée : si le prix du litre dépasse la référence,
 *     +X % par tranche de 0,10 € de dépassement,
 *   × multiplicateur si la mission est urgente.
 * Utilisé par createMission quand aucun prix n'est saisi.
 */

import { supa, unwrap } from "@/lib/db";
import { scopedSupa } from "@/lib/scope";
import { getWorkspace } from "@/lib/workspace";

export type PricingProfile = {
  id: string;
  company_id: string;
  base_fee: number;
  per_km: number;
  adr_surcharge_pct: number;
  urgent_multiplier: number;
  fuel_reference_price: number;
  fuel_current_price: number;
  fuel_step_pct: number;
  company_name: string;
};

export type PriceBreakdown = {
  base: number;
  km_part: number;
  adr_part: number;
  fuel_surcharge_pct: number;
  fuel_part: number;
  urgent_multiplier: number;
  total: number;
};

export async function getPricingProfiles(): Promise<PricingProfile[]> {
  const ws = await getWorkspace();
  // Liste d'écran : un gérant de société ne voit que SA grille tarifaire.
  const rows = unwrap<any[]>(
    await (await scopedSupa()).from("pricing_profiles").select("*, companies(name)").eq("workspace", ws),
    "pricing profiles"
  );
  return rows
    .map(({ companies: c, ...p }) => ({ ...p, company_name: c?.name ?? "" }))
    .sort((a, b) => a.company_name.localeCompare(b.company_name)) as PricingProfile[];
}

export async function getPricingProfileForCompany(companyId: string): Promise<PricingProfile | null> {
  const ws = await getWorkspace();
  const { data } = await supa()
    .from("pricing_profiles")
    .select("*")
    .eq("workspace", ws)
    .eq("company_id", companyId)
    .maybeSingle();
  return (data as PricingProfile | null) ?? null;
}

export function computeMissionPrice(
  profile: Pick<
    PricingProfile,
    "base_fee" | "per_km" | "adr_surcharge_pct" | "urgent_multiplier" | "fuel_reference_price" | "fuel_current_price" | "fuel_step_pct"
  >,
  km: number,
  requiresAdr: boolean,
  priority: string
): PriceBreakdown {
  const base = profile.base_fee;
  const kmPart = km * profile.per_km;
  let subtotal = base + kmPart;

  const adrPart = requiresAdr ? subtotal * (profile.adr_surcharge_pct / 100) : 0;
  subtotal += adrPart;

  // Surcharge gazole indexée
  // Calcul en centimes entiers : Math.floor(0.0999.../0.1) donnait 0 palier au lieu de 1
  const excessCents = Math.max(0, Math.round(profile.fuel_current_price * 100) - Math.round(profile.fuel_reference_price * 100));
  const fuelSurchargePct = Math.floor(excessCents / 10) * profile.fuel_step_pct;
  const fuelPart = subtotal * (fuelSurchargePct / 100);
  subtotal += fuelPart;

  const multiplier = priority === "Urgente" ? profile.urgent_multiplier : 1;
  const total = Math.round(subtotal * multiplier * 100) / 100;

  return {
    base,
    km_part: Math.round(kmPart * 100) / 100,
    adr_part: Math.round(adrPart * 100) / 100,
    fuel_surcharge_pct: fuelSurchargePct,
    fuel_part: Math.round(fuelPart * 100) / 100,
    urgent_multiplier: multiplier,
    total,
  };
}

export function describeBreakdown(b: PriceBreakdown): string {
  const parts = [`base ${b.base}€`, `km ${b.km_part}€`];
  if (b.adr_part > 0) parts.push(`ADR ${b.adr_part}€`);
  if (b.fuel_part > 0) parts.push(`gazole +${b.fuel_surcharge_pct}% (${b.fuel_part}€)`);
  if (b.urgent_multiplier !== 1) parts.push(`urgence ×${b.urgent_multiplier}`);
  return parts.join(" + ");
}
