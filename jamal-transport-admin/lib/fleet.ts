/**
 * lib/fleet.ts — flotte avancée : maintenance + alertes d'échéances.
 * Les coûts (monthly_cost, cost_per_km) alimentent la rentabilité des tournées.
 */

import { supa, unwrap } from "@/lib/db";
import { getWorkspace } from "@/lib/workspace";

export const MAINTENANCE_TYPES = [
  "Revision",
  "Pneus",
  "Freins",
  "Controle technique",
  "Vidange",
  "Batterie",
  "Carrosserie",
  "Autre",
];

export type MaintenanceRow = {
  id: string;
  vehicle_id: string;
  vehicle_plate: string;
  type: string;
  date: string;
  cost: number;
  mileage: number | null;
  provider: string | null;
  next_date: string | null;
  notes: string | null;
};

export async function getMaintenanceRecords(limit = 50): Promise<MaintenanceRow[]> {
  const ws = await getWorkspace();
  const rows = unwrap<any[]>(
    await supa()
      .from("maintenance_records")
      .select("*, vehicles(plate)")
      .eq("workspace", ws)
      .order("date", { ascending: false })
      .limit(limit),
    "maintenance"
  );
  return rows.map(({ vehicles: v, ...m }) => ({ ...m, vehicle_plate: v?.plate ?? "" }));
}

export type FleetAlert = {
  vehicle_id: string;
  plate: string;
  site_name: string;
  kind: "Controle technique" | "Assurance" | "Entretien";
  due_date: string;
  overdue: boolean;
};

/** Échéances CT / assurance / prochain entretien sous 30 jours (ou dépassées). */
export async function getFleetAlerts(): Promise<FleetAlert[]> {
  const ws = await getWorkspace();
  const [vehiclesRes, maintenanceRes] = await Promise.all([
    supa()
      .from("vehicles")
      .select("id, plate, next_inspection, insurance_due_date, sites(name)")
      .eq("workspace", ws),
    supa().from("maintenance_records").select("vehicle_id, next_date").eq("workspace", ws),
  ]);

  const vehicles = unwrap<any[]>(vehiclesRes, "vehicles alerts");
  const maintenance = unwrap<any[]>(maintenanceRes, "maintenance alerts");

  const today = new Date().toISOString().slice(0, 10);
  const horizon = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  const alerts: FleetAlert[] = [];

  const push = (v: any, kind: FleetAlert["kind"], due: string | null) => {
    if (!due) return;
    if (due <= horizon) {
      alerts.push({
        vehicle_id: v.id,
        plate: v.plate,
        site_name: v.sites?.name ?? "",
        kind,
        due_date: due,
        overdue: due < today,
      });
    }
  };

  for (const v of vehicles) {
    push(v, "Controle technique", v.next_inspection);
    push(v, "Assurance", v.insurance_due_date);
    // La prochaine échéance d'entretien = la plus proche À VENIR ; sinon la
    // plus récente échue (une vieille date ne doit pas alerter éternellement).
    const nexts = maintenance
      .filter((m) => m.vehicle_id === v.id && m.next_date)
      .map((m) => m.next_date as string)
      .sort();
    const future = nexts.filter((d) => d >= today);
    const next = future.length > 0 ? future[0] : nexts[nexts.length - 1];
    if (next) push(v, "Entretien", next);
  }

  return alerts.sort((a, b) => a.due_date.localeCompare(b.due_date));
}
