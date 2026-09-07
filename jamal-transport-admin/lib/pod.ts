/**
 * lib/pod.ts — lecture d'une preuve de livraison côté exploitation.
 *
 * Le POD est ce qu'on produit au client (ou au tribunal) en cas de litige :
 * qui a réceptionné, quand, où, avec quelle signature, quelles réserves, et
 * la chronologie complète des étapes. Fichiers servis par URL signée courte
 * depuis le bucket privé — jamais d'adresse publique.
 */

import { supa, unwrap } from "@/lib/db";
import { getWorkspace } from "@/lib/workspace";

export type PodView = {
  mission: {
    id: string;
    reference: string;
    status: string;
    delivery_status: string;
    scheduled_date: string;
    scheduled_time: string | null;
    pickup_city: string;
    delivery_city: string;
    cargo_description: string | null;
    client_name: string | null;
    company_name: string | null;
    driver_name: string | null;
    vehicle_plate: string | null;
    delivered_at: string | null;
    tracking_token: string | null;
  };
  pod: {
    id: string;
    receiver_name: string | null;
    result: string;
    result_label: string;
    reserves: string | null;
    signature_url: string | null;
    lat: number | null;
    lng: number | null;
    created_at: string;
  } | null;
  photos: { id: string; file_name: string; url: string | null }[];
  barcodes: string[];
  events: { event_type: string; label: string; failure_reason: string | null; lat: number | null; lng: number | null; at: string }[];
};

const RESULT_LABELS: Record<string, string> = {
  livre: "Livré",
  livre_reserve: "Livré avec réserve",
  partiel: "Livraison partielle (avec réserves)",
  absent: "Client absent — non livré",
  refuse: "Refusé / non livré",
};

const EVENT_LABELS: Record<string, string> = {
  a_enlever: "À enlever",
  enleve: "Enlevé",
  en_transit: "En transit",
  en_livraison: "En livraison",
  livre: "Livré",
  partiel: "Livraison partielle",
  absent: "Client absent",
  echec: "Échec de livraison",
};

export async function getMissionPod(missionId: string): Promise<PodView | null> {
  const ws = await getWorkspace();
  const s = supa();

  const { data: m } = await s
    .from("missions")
    .select(
      "id, reference, status, delivery_status, scheduled_date, scheduled_time, pickup_city, delivery_city, cargo_description, delivered_at, tracking_token, clients(name), companies(name), employees(first_name, last_name), vehicles(plate)"
    )
    .eq("id", missionId)
    .eq("workspace", ws)
    .maybeSingle();
  if (!m) return null;
  const mission = m as any;

  const [{ data: pod }, eventsRes] = await Promise.all([
    s.from("proof_of_delivery").select("*").eq("mission_id", missionId).eq("workspace", ws).maybeSingle(),
    s.from("delivery_events").select("event_type, failure_reason, lat, lng, created_at").eq("mission_id", missionId).eq("workspace", ws).order("created_at", { ascending: true }),
  ]);
  const events = unwrap<any[]>(eventsRes, "pod events");

  let signatureUrl: string | null = null;
  let photos: PodView["photos"] = [];
  let barcodes: string[] = [];

  if (pod) {
    if (pod.signature_path) {
      const { data: signed } = await s.storage.from("pod-proofs").createSignedUrl(pod.signature_path, 600);
      signatureUrl = signed?.signedUrl ?? null;
    }
    const { data: attachments } = await s.from("pod_attachments").select("id, kind, file_path, file_name, barcode").eq("pod_id", pod.id);
    for (const a of attachments ?? []) {
      if (a.kind === "scan") {
        if (a.barcode) barcodes.push(a.barcode);
        continue;
      }
      if (!a.file_path) continue;
      const { data: signed } = await s.storage.from("pod-proofs").createSignedUrl(a.file_path, 600);
      photos.push({ id: a.id, file_name: a.file_name ?? "photo", url: signed?.signedUrl ?? null });
    }
  }

  return {
    mission: {
      id: mission.id,
      reference: mission.reference,
      status: mission.status,
      delivery_status: mission.delivery_status,
      scheduled_date: mission.scheduled_date,
      scheduled_time: mission.scheduled_time,
      pickup_city: mission.pickup_city,
      delivery_city: mission.delivery_city,
      cargo_description: mission.cargo_description ?? null,
      client_name: mission.clients?.name ?? null,
      company_name: mission.companies?.name ?? null,
      driver_name: mission.employees ? `${mission.employees.first_name} ${mission.employees.last_name}` : null,
      vehicle_plate: mission.vehicles?.plate ?? null,
      delivered_at: mission.delivered_at,
      tracking_token: mission.tracking_token,
    },
    pod: pod
      ? {
          id: pod.id,
          receiver_name: pod.receiver_name,
          result: pod.result,
          result_label: RESULT_LABELS[pod.result] ?? pod.result,
          reserves: pod.reserves,
          signature_url: signatureUrl,
          lat: pod.lat,
          lng: pod.lng,
          created_at: pod.created_at,
        }
      : null,
    photos,
    barcodes,
    events: events.map((e) => ({
      event_type: e.event_type,
      label: EVENT_LABELS[e.event_type] ?? e.event_type,
      failure_reason: e.failure_reason ?? null,
      lat: e.lat,
      lng: e.lng,
      at: e.created_at,
    })),
  };
}
