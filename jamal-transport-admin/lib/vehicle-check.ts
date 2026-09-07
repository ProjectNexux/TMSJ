/**
 * lib/vehicle-check.ts — état des lieux véhicule et carburant.
 *
 * Chaîne : le chauffeur démarre sa tournée en photographiant le véhicule
 * (avant, droite, gauche, arrière) et en saisissant le kilométrage ; il
 * refait la même chose au retour ; entre les deux il déclare ses pleins
 * (litres, montant, photo du compteur de la pompe avant / après).
 *
 * Ce que ça alimente : le kilométrage réel du véhicule (`vehicles.mileage`),
 * les km réels de la tournée, et le coût carburant réel de la tournée
 * (`tournees.fuel_cost_override`) qui remplace l'estimation dans la
 * rentabilité. Les photos vivent dans le bucket PRIVÉ `vehicle-checks`.
 */

import { supa, unwrap } from "@/lib/db";

export const BUCKET = "vehicle-checks";
export const SIDES = ["avant", "droite", "gauche", "arriere"] as const;
export type Side = (typeof SIDES)[number];
export const SIDE_LABELS: Record<Side, string> = {
  avant: "Face avant",
  droite: "Côté droit",
  gauche: "Côté gauche",
  arriere: "Arrière",
};

export type CheckPhoto = { side: string; url: string | null };
export type VehicleCheck = {
  id: string;
  phase: "depart" | "retour";
  mileage: number;
  notes: string | null;
  created_at: string;
  driver_name: string | null;
  photos: CheckPhoto[];
};
export type FuelEntry = {
  id: string;
  liters: number;
  amount: number | null;
  mileage: number | null;
  notes: string | null;
  created_at: string;
  driver_name: string | null;
  photo_before_url: string | null;
  photo_after_url: string | null;
};
export type TourneeChecks = {
  depart: VehicleCheck | null;
  retour: VehicleCheck | null;
  fuel: FuelEntry[];
  /** km réels = retour − départ, quand les deux existent. */
  km_real: number | null;
  liters_total: number;
  fuel_amount_total: number;
};

async function signed(path: string | null, seconds = 600): Promise<string | null> {
  if (!path) return null;
  const { data } = await supa().storage.from(BUCKET).createSignedUrl(path, seconds);
  return data?.signedUrl ?? null;
}

const nameOf = (e: any) => (e ? `${e.first_name} ${e.last_name}` : null);

/** Tout ce qui a été relevé sur une tournée (état des lieux + pleins), avec URLs signées. */
export async function getTourneeChecks(ws: string, tourneeId: string, withUrls = true): Promise<TourneeChecks> {
  const s = supa();
  const [checksRes, fuelRes] = await Promise.all([
    s
      .from("vehicle_checks")
      .select("id, phase, mileage, notes, created_at, employees(first_name, last_name), vehicle_check_photos(side, file_path)")
      .eq("workspace", ws)
      .eq("tournee_id", tourneeId),
    s
      .from("fuel_entries")
      .select("id, liters, amount, mileage, notes, created_at, photo_before_path, photo_after_path, employees(first_name, last_name)")
      .eq("workspace", ws)
      .eq("tournee_id", tourneeId)
      .order("created_at", { ascending: true }),
  ]);
  const checks = unwrap<any[]>(checksRes, "vehicle checks");
  const fuelRows = unwrap<any[]>(fuelRes, "fuel entries");

  const toCheck = async (c: any): Promise<VehicleCheck> => ({
    id: c.id,
    phase: c.phase,
    mileage: c.mileage,
    notes: c.notes,
    created_at: c.created_at,
    driver_name: nameOf(c.employees),
    photos: await Promise.all(
      (c.vehicle_check_photos ?? []).map(async (p: any) => ({ side: p.side, url: withUrls ? await signed(p.file_path) : null }))
    ),
  });
  const depart = checks.find((c) => c.phase === "depart");
  const retour = checks.find((c) => c.phase === "retour");
  const fuel: FuelEntry[] = await Promise.all(
    fuelRows.map(async (f) => ({
      id: f.id,
      liters: Number(f.liters),
      amount: f.amount === null ? null : Number(f.amount),
      mileage: f.mileage,
      notes: f.notes,
      created_at: f.created_at,
      driver_name: nameOf(f.employees),
      photo_before_url: withUrls ? await signed(f.photo_before_path) : null,
      photo_after_url: withUrls ? await signed(f.photo_after_path) : null,
    }))
  );
  const d = depart ? await toCheck(depart) : null;
  const r = retour ? await toCheck(retour) : null;
  return {
    depart: d,
    retour: r,
    fuel,
    km_real: d && r ? Math.max(0, r.mileage - d.mileage) : null,
    liters_total: fuel.reduce((a, f) => a + f.liters, 0),
    fuel_amount_total: fuel.reduce((a, f) => a + (f.amount ?? 0), 0),
  };
}

/**
 * Résumé léger pour la liste des tournées (sans URLs signées), filtré par la
 * MÊME fenêtre de dates que la liste — via la tournée embarquée. Jamais
 * `.in(ids)` avec des centaines d'ids : l'URL PostgREST explosait (HTTP 500).
 */
export async function getChecksSummary(ws: string, window: { from: string; to: string }): Promise<Map<string, { depart: number | null; retour: number | null; liters: number }>> {
  const map = new Map<string, { depart: number | null; retour: number | null; liters: number }>();
  const s = supa();
  const [checksRes, fuelRes] = await Promise.all([
    s
      .from("vehicle_checks")
      .select("tournee_id, phase, mileage, tournees!inner(scheduled_date)")
      .eq("workspace", ws)
      .gte("tournees.scheduled_date", window.from)
      .lte("tournees.scheduled_date", window.to),
    s
      .from("fuel_entries")
      .select("tournee_id, liters, tournees!inner(scheduled_date)")
      .eq("workspace", ws)
      .gte("tournees.scheduled_date", window.from)
      .lte("tournees.scheduled_date", window.to),
  ]);
  for (const c of unwrap<any[]>(checksRes, "checks summary")) {
    const e = map.get(c.tournee_id) ?? { depart: null, retour: null, liters: 0 };
    if (c.phase === "depart") e.depart = c.mileage;
    else e.retour = c.mileage;
    map.set(c.tournee_id, e);
  }
  for (const f of unwrap<any[]>(fuelRes, "fuel summary")) {
    if (!f.tournee_id) continue;
    const e = map.get(f.tournee_id) ?? { depart: null, retour: null, liters: 0 };
    e.liters += Number(f.liters);
    map.set(f.tournee_id, e);
  }
  return map;
}

/** Coût carburant réel d'une tournée = somme des montants déclarés (null si aucun montant). */
export async function syncTourneeFuelCost(ws: string, tourneeId: string): Promise<void> {
  const s = supa();
  const rows = unwrap<{ amount: number | null }[]>(
    await s.from("fuel_entries").select("amount").eq("workspace", ws).eq("tournee_id", tourneeId),
    "fuel sync"
  );
  const withAmount = rows.filter((r) => r.amount !== null);
  const total = withAmount.reduce((a, r) => a + Number(r.amount), 0);
  await s
    .from("tournees")
    .update({ fuel_cost_override: withAmount.length > 0 ? Math.round(total * 100) / 100 : null })
    .eq("id", tourneeId)
    .eq("workspace", ws);
}
