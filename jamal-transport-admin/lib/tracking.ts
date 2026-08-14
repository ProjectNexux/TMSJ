/**
 * lib/tracking.ts — suivi client public par token (modèle Pikka, réécrit).
 *
 * Le lien /suivi/<token> est public : on ne renvoie donc QUE le strict
 * nécessaire — jamais de prix, de marge, de coût, ni l'identité du chauffeur.
 * La position du véhicule n'est révélée que pendant le transport.
 */

import { supa } from "@/lib/db";

export const DELIVERY_STEPS = [
  { key: "a_enlever", label: "À enlever" },
  { key: "enleve", label: "Enlevé" },
  { key: "en_transit", label: "En transit" },
  { key: "en_livraison", label: "En livraison" },
  { key: "livre", label: "Livré" },
] as const;

export type PublicTracking = {
  reference: string;
  delivery_status: string;
  status_label: string;
  step_index: number;
  pickup_city: string;
  delivery_city: string;
  scheduled_date: string;
  scheduled_time: string | null;
  eta: string | null;
  delivered_at: string | null;
  failed: boolean;
  /** Position seulement pendant le transport */
  position: { lat: number; lng: number; at: string | null } | null;
  events: { label: string; at: string }[];
};

const LABELS: Record<string, string> = {
  a_enlever: "À enlever",
  enleve: "Enlevé",
  en_transit: "En transit",
  en_livraison: "En livraison",
  livre: "Livré",
  echec: "Livraison non réalisée",
};

export async function getTrackingByToken(token: string): Promise<PublicTracking | null> {
  if (!/^[a-f0-9]{16,32}$/.test(token)) return null;

  const s = supa();
  const { data } = await s
    .from("missions")
    .select(
      "id, reference, delivery_status, pickup_city, delivery_city, scheduled_date, scheduled_time, eta, delivered_at, employees(last_lat, last_lng, last_position_at)"
    )
    .eq("tracking_token", token)
    .maybeSingle();

  if (!data) return null;
  const m = data as any;

  // La position n'est révélée que pendant le transport ET le jour de la
  // livraison : une mission oubliée « en transit » ne géolocalise pas le
  // chauffeur indéfiniment.
  const todayIso = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
  const inTransit =
    (m.delivery_status === "en_transit" || m.delivery_status === "en_livraison") &&
    m.scheduled_date === todayIso;
  const stepIndex = DELIVERY_STEPS.findIndex((s) => s.key === m.delivery_status);

  const { data: events } = await s
    .from("delivery_events")
    .select("event_type, created_at")
    .eq("mission_id", m.id)
    .order("created_at", { ascending: true });

  return {
    reference: m.reference,
    delivery_status: m.delivery_status,
    status_label: LABELS[m.delivery_status] ?? m.delivery_status,
    step_index: stepIndex >= 0 ? stepIndex : 0,
    pickup_city: m.pickup_city,
    delivery_city: m.delivery_city,
    scheduled_date: m.scheduled_date,
    scheduled_time: m.scheduled_time,
    eta: m.eta,
    delivered_at: m.delivered_at,
    failed: m.delivery_status === "echec",
    position:
      inTransit &&
      m.employees?.last_lat &&
      m.employees?.last_lng &&
      m.employees?.last_position_at &&
      Date.now() - new Date(m.employees.last_position_at).getTime() < 30 * 60_000
        ? { lat: m.employees.last_lat, lng: m.employees.last_lng, at: m.employees.last_position_at }
        : null,
    events: (events ?? []).map((e: any) => ({
      label: LABELS[e.event_type] ?? e.event_type,
      at: e.created_at,
    })),
  };
}

/** ETA simple : distance à vol d'oiseau × 1,3 (facteur route) ÷ 45 km/h. */
export function estimateEta(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number
): string {
  const R = 6371;
  const toRad = (v: number) => (v * Math.PI) / 180;
  const dLat = toRad(toLat - fromLat);
  const dLng = toRad(toLng - fromLng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(fromLat)) * Math.cos(toRad(toLat)) * Math.sin(dLng / 2) ** 2;
  const km = 2 * R * Math.asin(Math.sqrt(a)) * 1.3;
  const minutes = Math.round((km / 45) * 60);
  const eta = new Date(Date.now() + minutes * 60000);
  return eta.toISOString();
}
