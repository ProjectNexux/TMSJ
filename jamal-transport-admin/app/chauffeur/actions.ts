"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { supa } from "@/lib/db";
import { getCurrentDriver } from "@/lib/driver";
import { logAudit } from "@/lib/audit";

function value(formData: FormData, key: string) {
  const raw = formData.get(key);
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

function coord(formData: FormData, key: string): number | null {
  const raw = value(formData, key);
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/** Vérifie que la mission appartient bien à une tournée du chauffeur connecté. */
async function assertOwnMission(missionId: string) {
  const driver = await getCurrentDriver();
  if (!driver) throw new Error("Compte chauffeur non reconnu.");

  const { data } = await supa()
    .from("missions")
    .select("id, tournee_id, tournees(driver_id)")
    .eq("id", missionId)
    .eq("workspace", driver.workspace)
    .maybeSingle();

  const mission = data as any;
  if (!mission || mission.tournees?.driver_id !== driver.employee_id) {
    throw new Error("Cette mission ne vous est pas affectée.");
  }
  return { driver, mission };
}

/** Progression d'étape : enlevé → en transit → en livraison. */
export async function updateDeliveryStep(formData: FormData) {
  const missionId = value(formData, "mission_id") ?? "";
  const step = value(formData, "step") ?? "";
  if (!["enleve", "en_transit", "en_livraison"].includes(step)) throw new Error("Étape invalide.");

  const { driver } = await assertOwnMission(missionId);
  const s = supa();

  const { error } = await s
    .from("missions")
    .update({ delivery_status: step })
    .eq("id", missionId)
    .eq("workspace", driver.workspace);
  if (error) throw new Error(`Étape: ${error.message}`);

  await s.from("delivery_events").insert({
    id: randomUUID(),
    workspace: driver.workspace,
    mission_id: missionId,
    event_type: step,
    lat: coord(formData, "lat"),
    lng: coord(formData, "lng"),
  });

  revalidatePath("/chauffeur");
}

/**
 * Preuve de livraison : signature (image data URL), résultat, réserves.
 * La signature est stockée dans le bucket PRIVÉ pod-proofs.
 */
export async function submitPod(formData: FormData) {
  const missionId = value(formData, "mission_id") ?? "";
  const result = value(formData, "result") ?? "livre";
  if (!["livre", "livre_reserve", "refuse"].includes(result)) throw new Error("Résultat invalide.");

  const { driver } = await assertOwnMission(missionId);
  const s = supa();

  const { data: existing } = await s
    .from("proof_of_delivery")
    .select("id")
    .eq("mission_id", missionId)
    .eq("workspace", driver.workspace)
    .maybeSingle();
  if (existing) throw new Error("Une preuve de livraison existe déjà pour cette mission.");

  // Signature manuscrite (data URL PNG) → bucket privé
  let signaturePath: string | null = null;
  const signature = value(formData, "signature");
  if (signature?.startsWith("data:image/png;base64,")) {
    const buffer = Buffer.from(signature.split(",")[1], "base64");
    if (buffer.length > 2 * 1024 * 1024) throw new Error("Signature trop lourde.");
    signaturePath = `${driver.workspace}/${missionId}/signature.png`;
    const { error: upErr } = await s.storage
      .from("pod-proofs")
      .upload(signaturePath, buffer, { contentType: "image/png", upsert: true });
    if (upErr) throw new Error(`Signature: ${upErr.message}`);
  }

  const podId = randomUUID();
  const { error: podError } = await s.from("proof_of_delivery").insert({
    id: podId,
    workspace: driver.workspace,
    mission_id: missionId,
    receiver_name: value(formData, "receiver_name"),
    result,
    reserves: value(formData, "reserves"),
    signature_path: signaturePath,
    lat: coord(formData, "lat"),
    lng: coord(formData, "lng"),
  });
  if (podError) throw new Error(`POD: ${podError.message}`);

  // Photos jointes (bucket privé)
  const photos = formData.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0);
  const ALLOWED_IMAGES = ["image/jpeg", "image/png", "image/webp", "image/heic"];
  for (const [index, photo] of photos.slice(0, 5).entries()) {
    if (photo.size > 8 * 1024 * 1024) continue;
    if (!ALLOWED_IMAGES.includes(photo.type)) continue;
    const path = `${driver.workspace}/${missionId}/photo-${index}-${randomUUID().slice(0, 6)}.jpg`;
    const buffer = Buffer.from(await photo.arrayBuffer());
    const { error: upErr } = await s.storage
      .from("pod-proofs")
      .upload(path, buffer, { contentType: photo.type });
    if (!upErr) {
      await s.from("pod_attachments").insert({
        id: randomUUID(),
        pod_id: podId,
        file_path: path,
        file_name: photo.name.slice(0, 80),
      });
    }
  }

  const failed = result === "refuse";
  const { error: missionError } = await s
    .from("missions")
    .update({
      delivery_status: failed ? "echec" : "livre",
      delivered_at: new Date().toISOString(),
      // Statut dédié : une livraison refusée reste une mission réalisée
      // (elle doit rester visible, facturable et comptée dans les KPI).
      status: failed ? "Echec" : "Livree",
    })
    .eq("id", missionId)
    .eq("workspace", driver.workspace);
  if (missionError) throw new Error(`Mission: ${missionError.message}`);

  await s.from("delivery_events").insert({
    id: randomUUID(),
    workspace: driver.workspace,
    mission_id: missionId,
    event_type: failed ? "echec" : "livre",
    failure_reason: failed ? value(formData, "failure_reason") : null,
    lat: coord(formData, "lat"),
    lng: coord(formData, "lng"),
  });

  await logAudit("submit_pod", "missions", missionId, `${result} par ${driver.first_name} ${driver.last_name}`, driver.workspace);
  revalidatePath("/chauffeur");
}

/** Position GPS du chauffeur (envoyée périodiquement pendant le service). */
export async function pushDriverPosition(lat: number, lng: number, speed?: number) {
  const driver = await getCurrentDriver();
  if (!driver) return;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

  const s = supa();
  const now = new Date().toISOString();

  await s
    .from("employees")
    .update({ last_lat: lat, last_lng: lng, last_position_at: now })
    .eq("id", driver.employee_id);

  await s.from("driver_positions").insert({
    id: randomUUID(),
    workspace: driver.workspace,
    employee_id: driver.employee_id,
    lat,
    lng,
    speed_kmh: Number.isFinite(speed ?? NaN) ? speed : null,
  });
}

/** Démarrer / terminer une tournée depuis le mobile. */
export async function updateOwnTourneeStatus(formData: FormData) {
  const driver = await getCurrentDriver();
  if (!driver) throw new Error("Compte chauffeur non reconnu.");

  const tourneeId = value(formData, "tournee_id") ?? "";
  const status = value(formData, "status") ?? "";
  if (!["En cours", "Terminee"].includes(status)) throw new Error("Statut invalide.");

  // Même garde-fou que côté back-office : une tournée facturée est figée
  const { data: current } = await supa()
    .from("tournees")
    .select("billed_invoice_id")
    .eq("id", tourneeId)
    .eq("workspace", driver.workspace)
    .eq("driver_id", driver.employee_id)
    .maybeSingle();
  if (!current) throw new Error("Tournée introuvable.");
  if (current.billed_invoice_id) throw new Error("Tournée déjà facturée — contacte l'exploitation.");

  const patch: Record<string, unknown> = { status };
  if (status === "En cours") patch.actual_start = new Date().toISOString();
  if (status === "Terminee") patch.actual_end = new Date().toISOString();

  const { error } = await supa()
    .from("tournees")
    .update(patch)
    .eq("id", tourneeId)
    .eq("workspace", driver.workspace)
    .eq("driver_id", driver.employee_id);
  if (error) throw new Error(`Tournée: ${error.message}`);

  revalidatePath("/chauffeur");
}
