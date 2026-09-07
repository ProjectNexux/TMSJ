"use server";

import { guard, guardResult } from "@/lib/action-guard";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { supa } from "@/lib/db";
import { getCurrentDriver } from "@/lib/driver";
import { logAudit } from "@/lib/audit";
import { applyTourneeStatus } from "@/lib/tournees";
import { DELIVERY_STEPS } from "@/lib/missions";
import { BUCKET, SIDES, SIDE_LABELS, syncTourneeFuelCost, type Side } from "@/lib/vehicle-check";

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
    .select("id, status, delivery_status, delivered_at, tournee_id, tournees(driver_id, status)")
    .eq("id", missionId)
    .eq("workspace", driver.workspace)
    .maybeSingle();

  const mission = data as any;
  if (!mission || mission.tournees?.driver_id !== driver.employee_id) {
    throw new Error("Cette mission ne vous est pas affectée.");
  }
  // Une tournée close ou une mission annulée ne se livre plus depuis le mobile.
  if (!["Planifiee", "En cours"].includes(mission.tournees?.status)) {
    throw new Error("Cette tournée est terminée ou annulée — contacte l'exploitation.");
  }
  if (mission.status === "Annulee") throw new Error("Mission annulée — contacte l'exploitation.");
  return { driver, mission };
}

/**
 * Progression d'étape : à enlever → enlevé → en transit → en livraison.
 * Seule l'étape SUIVANTE est acceptée : pas de retour en arrière, pas de saut
 * (deux clics rapides ou un onglet resté ouvert ne cassent pas la chronologie).
 */
export const updateDeliveryStep = guardResult(async function updateDeliveryStep(formData: FormData) {
  const missionId = value(formData, "mission_id") ?? "";
  const step = value(formData, "step") ?? "";
  if (!["enleve", "en_transit", "en_livraison"].includes(step)) throw new Error("Étape invalide.");

  const { driver, mission } = await assertOwnMission(missionId);
  const current = String(mission.delivery_status ?? "a_enlever");
  const currentIndex = DELIVERY_STEPS.indexOf(current as (typeof DELIVERY_STEPS)[number]);
  const nextIndex = DELIVERY_STEPS.indexOf(step as (typeof DELIVERY_STEPS)[number]);
  if (["livre", "echec"].includes(current)) throw new Error("Livraison déjà clôturée.");
  if (nextIndex !== currentIndex + 1) {
    throw new Error(`Étape « ${STEP_LABELS[step] ?? step} » impossible depuis « ${STEP_LABELS[current] ?? current} » — recharge la page.`);
  }
  const s = supa();

  // Première étape franchie = mission en cours côté exploitation.
  const patch: Record<string, unknown> = { delivery_status: step };
  if (["Brouillon", "Affectee"].includes(mission.status)) patch.status = "En cours";
  // ETA : estimateEta() a besoin des coordonnées de livraison, que la mission
  // ne stocke pas (adresse texte seulement) — eta reste null pour l'instant.

  // Conditionnée à l'étape lue : si elle a bougé entre-temps, rien n'est écrit.
  const { data: updated, error } = await s
    .from("missions")
    .update(patch)
    .eq("id", missionId)
    .eq("workspace", driver.workspace)
    .eq("delivery_status", current)
    .select("id");
  if (error) throw new Error(`Étape: ${error.message}`);
  if (!updated || updated.length === 0) throw new Error("Étape déjà modifiée — recharge la page.");

  await s.from("delivery_events").insert({
    id: randomUUID(),
    workspace: driver.workspace,
    mission_id: missionId,
    event_type: step,
    lat: coord(formData, "lat"),
    lng: coord(formData, "lng"),
  });

  revalidatePath("/chauffeur");
});

const STEP_LABELS: Record<string, string> = {
  a_enlever: "À enlever",
  enleve: "Enlevé",
  en_transit: "En transit",
  en_livraison: "En livraison",
  livre: "Livré",
  echec: "Non livré",
};

/**
 * Preuve de livraison : signature (image data URL), résultat, réserves.
 * Résultats : livre, livre_reserve, partiel (réserves obligatoires),
 * absent (client absent → mission en échec), refuse.
 * La signature est stockée dans le bucket PRIVÉ pod-proofs. Si une preuve
 * existe déjà (double envoi, deuxième onglet), elle est reprise et mise à
 * jour — jamais dupliquée (index unique sur mission_id).
 */
const POD_RESULTS = ["livre", "livre_reserve", "partiel", "absent", "refuse"] as const;

export const submitPod = guardResult(async function submitPod(formData: FormData) {
  const missionId = value(formData, "mission_id") ?? "";
  const result = value(formData, "result") ?? "livre";
  if (!(POD_RESULTS as readonly string[]).includes(result)) throw new Error("Résultat invalide.");
  const reserves = value(formData, "reserves")?.slice(0, 500) ?? null;
  if ((result === "partiel" || result === "livre_reserve") && !reserves) {
    throw new Error("Précise les réserves (colis manquants, abîmés…) pour une livraison partielle ou avec réserve.");
  }
  const failed = result === "refuse" || result === "absent";
  const failureReason = failed ? (result === "absent" ? "Client absent" : (value(formData, "failure_reason") ?? "Marchandise refusée")).slice(0, 200) : null;

  const { driver, mission } = await assertOwnMission(missionId);
  const s = supa();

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

  const podRow = {
    receiver_name: value(formData, "receiver_name"),
    result,
    reserves,
    signature_path: signaturePath,
    lat: coord(formData, "lat"),
    lng: coord(formData, "lng"),
  };
  const { data: existing } = await s
    .from("proof_of_delivery")
    .select("id")
    .eq("mission_id", missionId)
    .eq("workspace", driver.workspace)
    .maybeSingle();
  let podId = existing?.id ?? randomUUID();
  if (existing) {
    const { error } = await s.from("proof_of_delivery").update(podRow).eq("id", existing.id).eq("workspace", driver.workspace);
    if (error) throw new Error(`POD: ${error.message}`);
  } else {
    const { error: podError } = await s.from("proof_of_delivery").insert({ id: podId, workspace: driver.workspace, mission_id: missionId, ...podRow });
    if (podError && podError.code === "23505") {
      // Deux envois simultanés : le premier a créé la preuve, on la reprend.
      const { data: raced } = await s.from("proof_of_delivery").select("id").eq("mission_id", missionId).eq("workspace", driver.workspace).maybeSingle();
      if (!raced) throw new Error("POD: conflit d'enregistrement, réessaie.");
      podId = raced.id;
      const { error } = await s.from("proof_of_delivery").update(podRow).eq("id", podId);
      if (error) throw new Error(`POD: ${error.message}`);
    } else if (podError) {
      throw new Error(`POD: ${podError.message}`);
    }
  }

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

  // Codes-barres scannés : une pièce jointe « scan » par code, sans fichier.
  const barcodes = String(formData.get("barcodes") ?? "")
    .split("\n")
    .map((c) => c.trim())
    .filter((c) => c.length > 0 && c.length <= 64)
    .slice(0, 20);
  if (barcodes.length > 0) {
    await s.from("pod_attachments").insert(
      barcodes.map((code) => ({ id: randomUUID(), pod_id: podId, kind: "scan", barcode: code, file_path: null, file_name: `scan ${code}` }))
    );
  }

  const { error: missionError } = await s
    .from("missions")
    .update({
      delivery_status: failed ? "echec" : "livre",
      delivered_at: mission.delivered_at ?? new Date().toISOString(),
      // Statut dédié : une livraison refusée reste une mission réalisée
      // (elle doit rester visible, facturable et comptée dans les KPI).
      status: failed ? "Echec" : "Livree",
      failure_reason: failureReason,
    })
    .eq("id", missionId)
    .eq("workspace", driver.workspace);
  if (missionError) throw new Error(`Mission: ${missionError.message}`);

  // Événement de la chronologie : absent / partiel gardent leur propre type.
  const eventType = result === "absent" ? "absent" : result === "partiel" ? "partiel" : failed ? "echec" : "livre";
  await s.from("delivery_events").insert({
    id: randomUUID(),
    workspace: driver.workspace,
    mission_id: missionId,
    event_type: eventType,
    failure_reason: failureReason,
    lat: coord(formData, "lat"),
    lng: coord(formData, "lng"),
  });

  await logAudit("submit_pod", "missions", missionId, `${result}${existing ? " (mise à jour)" : ""}`, driver.workspace);
  revalidatePath("/chauffeur");
});

/** Position GPS du chauffeur (envoyée périodiquement pendant le service). */
export const pushDriverPosition = guard(async function pushDriverPosition(lat: number, lng: number, speed?: number) {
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
});

/* ── Temps de conduite (RSE) ───────────────────────────────────────────────── */

const ACTIVITY_KINDS = ["conduite", "travail", "disponibilite", "repos"] as const;
type ActivityKind = (typeof ACTIVITY_KINDS)[number];

/**
 * Ferme l'activité en cours et en ouvre une nouvelle. L'index unique
 * `driver_activities_one_open` garantit qu'il n'y a jamais deux blocs ouverts
 * pour un même chauffeur, même en cas de double clic.
 */
async function openActivity(ws: string, employeeId: string, kind: ActivityKind, source: "driver" | "tournee", tourneeId: string | null) {
  const s = supa();
  const now = new Date().toISOString();

  const { data: open, error: readError } = await s
    .from("driver_activities")
    .select("id, kind, started_at, tournee_id")
    .eq("workspace", ws)
    .eq("employee_id", employeeId)
    .is("ended_at", null)
    .maybeSingle();
  if (readError) throw new Error(`Activité : ${readError.message}`);

  // Même activité déjà en cours : rien à faire (évite les blocs vides). Si ce
  // bloc a été ouvert à la main (sans tournée) et qu'une tournée démarre, on
  // le rattache à la tournée pour que le temps de conduite lui soit imputé.
  if (open?.kind === kind) {
    if (tourneeId && !open.tournee_id) {
      const { error } = await s.from("driver_activities").update({ tournee_id: tourneeId, source }).eq("id", open.id).is("ended_at", null);
      if (error) throw new Error(`Activité : ${error.message}`);
    }
    if (!tourneeId || !open.tournee_id || open.tournee_id === tourneeId) return;
    // Bloc ouvert pour une AUTRE tournée : on le ferme et on en ouvre un neuf.
  }

  if (open) {
    const { error } = await s.from("driver_activities").update({ ended_at: now }).eq("id", open.id).is("ended_at", null);
    if (error) throw new Error(`Activité : ${error.message}`);
  }

  const { error } = await s.from("driver_activities").insert({
    id: randomUUID(),
    workspace: ws,
    employee_id: employeeId,
    kind,
    started_at: now,
    ended_at: null,
    source,
    tournee_id: tourneeId,
  });
  if (error) {
    // Course entre deux clics : un autre bloc vient d'être ouvert, on le laisse.
    if (error.code === "23505") return;
    throw new Error(`Activité : ${error.message}`);
  }
}

/** Boutons Conduite / Travail / Disponibilité / Repos du portail chauffeur. */
export const switchActivity = guard(async function switchActivity(formData: FormData) {
  const driver = await getCurrentDriver();
  if (!driver) throw new Error("Compte chauffeur non reconnu.");
  const kind = value(formData, "kind") ?? "";
  if (!(ACTIVITY_KINDS as readonly string[]).includes(kind)) throw new Error("Activité invalide.");
  await openActivity(driver.workspace, driver.employee_id, kind as ActivityKind, "driver", null);
  revalidatePath("/chauffeur", "layout");
});

/* ── État des lieux véhicule + carburant ───────────────────────────────────── */


const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];
const MAX_PHOTO = 12 * 1024 * 1024;

function photoOf(formData: FormData, key: string): File | null {
  const f = formData.get(key);
  return f instanceof File && f.size > 0 ? f : null;
}

async function uploadPhoto(path: string, file: File): Promise<void> {
  if (file.size > MAX_PHOTO) throw new Error(`Photo trop lourde (${Math.round(file.size / 1e6)} Mo, maximum 12 Mo).`);
  if (!IMAGE_TYPES.includes(file.type)) throw new Error("Format de photo non pris en charge (JPEG, PNG, WebP, HEIC).");
  const buffer = Buffer.from(await file.arrayBuffer());
  const { error } = await supa().storage.from(BUCKET).upload(path, buffer, { contentType: file.type, upsert: true });
  if (error) throw new Error(`Photo : ${error.message}`);
}

function mileageOf(formData: FormData): number {
  const raw = (value(formData, "mileage") ?? "").replace(/\s/g, "").replace(",", ".");
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n) || n <= 0 || n > 3_000_000) throw new Error("Kilométrage invalide.");
  return n;
}

/** Charge la tournée du chauffeur (avec véhicule) ou refuse. */
async function ownTournee(driver: NonNullable<Awaited<ReturnType<typeof getCurrentDriver>>>, tourneeId: string) {
  const { data } = await supa()
    .from("tournees")
    .select("id, reference, status, vehicle_id, billed_invoice_id, vehicles(plate, mileage)")
    .eq("id", tourneeId)
    .eq("workspace", driver.workspace)
    .eq("driver_id", driver.employee_id)
    .maybeSingle();
  if (!data) throw new Error("Tournée introuvable.");
  return data as any as { id: string; reference: string; status: string; vehicle_id: string | null; billed_invoice_id: string | null; vehicles: { plate: string; mileage: number } | null };
}

/**
 * Enregistre un état des lieux (4 photos + km) puis, selon la phase, démarre
 * ou termine la tournée. Tout ce qui peut refuser (kilométrage, livraisons
 * ouvertes) est vérifié AVANT d'envoyer les photos. Si un état des lieux de
 * la même phase existe déjà (double clic, deuxième onglet), il est réutilisé
 * tel quel : rien n'est ré-uploadé ni dupliqué (index unique tournee/phase).
 */
async function recordCheckAndTransition(formData: FormData, phase: "depart" | "retour") {
  const driver = await getCurrentDriver();
  if (!driver) throw new Error("Compte chauffeur non reconnu.");
  const tourneeId = value(formData, "tournee_id") ?? "";
  const t = await ownTournee(driver, tourneeId);
  const target = phase === "depart" ? "En cours" : "Terminee";
  // Déjà fait (l'autre clic est passé) : on ne refuse pas, il n'y a rien à refaire.
  if (t.status === target) return;
  if (phase === "depart" && t.status !== "Planifiee") throw new Error("Cette tournée est déjà démarrée.");
  if (phase === "retour" && t.status !== "En cours") throw new Error("Cette tournée n'est pas en cours.");
  if (t.billed_invoice_id) throw new Error("Tournée déjà facturée — contacte l'exploitation.");

  const s = supa();
  const { data: existing } = await s
    .from("vehicle_checks")
    .select("id, mileage")
    .eq("workspace", driver.workspace)
    .eq("tournee_id", tourneeId)
    .eq("phase", phase)
    .maybeSingle();

  // Un relevé existant fait foi : on garde SON kilométrage.
  const mileage = existing ? existing.mileage : mileageOf(formData);

  let depMileage: number | null = null;
  if (phase === "retour") {
    const { data: dep } = await s
      .from("vehicle_checks")
      .select("mileage")
      .eq("workspace", driver.workspace)
      .eq("tournee_id", tourneeId)
      .eq("phase", "depart")
      .maybeSingle();
    depMileage = dep?.mileage ?? null;
    if (!existing && depMileage !== null && mileage < depMileage) {
      throw new Error(`Le kilométrage retour (${mileage}) ne peut pas être inférieur au départ (${depMileage}).`);
    }
    if (!existing && depMileage !== null && mileage - depMileage > 2000) throw new Error("Plus de 2 000 km sur une tournée : vérifie le kilométrage saisi.");

    // Livraisons ouvertes : refus AVANT d'uploader quoi que ce soit.
    const { data: open } = await s
      .from("missions")
      .select("id")
      .eq("workspace", driver.workspace)
      .eq("tournee_id", tourneeId)
      .neq("status", "Annulee")
      .not("delivery_status", "in", '("livre","echec")');
    if ((open ?? []).length > 0) {
      throw new Error(`${open!.length} livraison(s) non clôturée(s) : termine-les ou annule-les d'abord.`);
    }
  } else if (!existing && t.vehicles && mileage < t.vehicles.mileage - 50) {
    throw new Error(`Le compteur du véhicule était à ${t.vehicles.mileage} km : vérifie le kilométrage saisi.`);
  }

  let checkId = existing?.id ?? null;
  let createdHere = false;
  const paths: string[] = [];
  if (!checkId) {
    // Toutes les faces sont obligatoires : c'est la preuve de l'état du véhicule.
    const photos: { side: Side; file: File }[] = [];
    for (const side of SIDES) {
      const file = photoOf(formData, `photo_${side}`);
      if (!file) throw new Error(`Photo manquante : ${SIDE_LABELS[side]}.`);
      photos.push({ side, file });
    }
    for (const p of photos) {
      const path = `${driver.workspace}/${tourneeId}/${phase}/${p.side}.jpg`;
      await uploadPhoto(path, p.file);
      paths.push(path);
    }
    const newId = randomUUID();
    const { error } = await s.from("vehicle_checks").insert({
      id: newId,
      workspace: driver.workspace,
      tournee_id: tourneeId,
      vehicle_id: t.vehicle_id,
      employee_id: driver.employee_id,
      phase,
      mileage,
      notes: value(formData, "notes")?.slice(0, 300) ?? null,
      lat: coord(formData, "lat"),
      lng: coord(formData, "lng"),
    });
    if (error && error.code === "23505") {
      // L'autre clic vient de créer le relevé : on le réutilise.
      const { data: raced } = await s.from("vehicle_checks").select("id").eq("workspace", driver.workspace).eq("tournee_id", tourneeId).eq("phase", phase).maybeSingle();
      if (!raced) throw new Error("État des lieux : conflit d'enregistrement, réessaie.");
      checkId = raced.id;
    } else if (error) {
      throw new Error(`État des lieux : ${error.message}`);
    } else {
      checkId = newId;
      createdHere = true;
      await s.from("vehicle_check_photos").insert(photos.map((p, i) => ({ id: randomUUID(), check_id: newId, side: p.side, file_path: paths[i] })));
    }
  }

  try {
    await applyTourneeStatus(s, driver.workspace, tourneeId, target, {
      strict: true,
      driverId: driver.employee_id,
    });
  } catch (e) {
    // La tournée est déjà dans l'état visé (autre clic passé) : c'est bon.
    const { data: now } = await s.from("tournees").select("status").eq("id", tourneeId).eq("workspace", driver.workspace).maybeSingle();
    if (now?.status === target) {
      revalidatePath("/chauffeur", "layout");
      return;
    }
    // Transition refusée pour une autre raison : on retire CE relevé (pas un
    // relevé antérieur) pour laisser le chauffeur corriger.
    if (createdHere && checkId) {
      await s.from("vehicle_checks").delete().eq("id", checkId);
      if (paths.length > 0) await s.storage.from(BUCKET).remove(paths);
    }
    throw e;
  }

  // km réels de la tournée (retour − départ) : alimente la rentabilité.
  if (phase === "retour" && depMileage !== null) {
    await s.from("tournees").update({ km_real: Math.max(0, mileage - depMileage) }).eq("id", tourneeId).eq("workspace", driver.workspace);
  }
  // Le compteur du véhicule suit le dernier relevé.
  if (t.vehicle_id) {
    await s.from("vehicles").update({ mileage }).eq("id", t.vehicle_id).eq("workspace", driver.workspace).lt("mileage", mileage);
  }
  await openActivity(driver.workspace, driver.employee_id, phase === "depart" ? "conduite" : "repos", "tournee", tourneeId);
  await logAudit(
    phase === "depart" ? "tournee_depart" : "tournee_retour",
    "tournees",
    tourneeId,
    `${t.reference} · ${mileage} km${createdHere ? ` · ${SIDES.length} photos` : " · relevé existant"}`,
    driver.workspace
  );
  revalidatePath("/chauffeur", "layout");
}

/** Démarrer la tournée = état des lieux de départ (photos + km). */
export const startTourneeWithCheck = guardResult(async function startTourneeWithCheck(formData: FormData) {
  await recordCheckAndTransition(formData, "depart");
});

/** Terminer la tournée = état des lieux de retour (photos + km). */
export const endTourneeWithCheck = guardResult(async function endTourneeWithCheck(formData: FormData) {
  await recordCheckAndTransition(formData, "retour");
});

/** Plein de carburant : litres (+ montant), photo du compteur avant et après. */
export const addFuelEntry = guardResult(async function addFuelEntry(formData: FormData) {
  const driver = await getCurrentDriver();
  if (!driver) throw new Error("Compte chauffeur non reconnu.");
  const tourneeId = value(formData, "tournee_id") ?? "";
  const t = await ownTournee(driver, tourneeId);
  if (!["Planifiee", "En cours"].includes(t.status)) throw new Error("La tournée est close : plein impossible.");

  const liters = Number((value(formData, "liters") ?? "").replace(",", "."));
  if (!Number.isFinite(liters) || liters <= 0 || liters > 500) throw new Error("Litrage invalide (entre 0 et 500 L).");
  const amountRaw = value(formData, "amount");
  const amount = amountRaw ? Number(amountRaw.replace(/\s/g, "").replace(",", ".")) : null;
  if (amount !== null && (!Number.isFinite(amount) || amount < 0 || amount > 5000)) throw new Error("Montant invalide.");
  const mileageRaw = value(formData, "mileage");
  const mileage = mileageRaw ? Math.round(Number(mileageRaw.replace(/\s/g, ""))) : null;
  if (mileage !== null && (!Number.isFinite(mileage) || mileage <= 0)) throw new Error("Kilométrage invalide.");

  const before = photoOf(formData, "photo_before");
  const after = photoOf(formData, "photo_after");
  if (!before || !after) throw new Error("Les deux photos de la pompe (avant et après le plein) sont obligatoires.");

  const id = randomUUID();
  const beforePath = `${driver.workspace}/${tourneeId}/carburant/${id}-avant.jpg`;
  const afterPath = `${driver.workspace}/${tourneeId}/carburant/${id}-apres.jpg`;
  await uploadPhoto(beforePath, before);
  await uploadPhoto(afterPath, after);

  const { error } = await supa().from("fuel_entries").insert({
    id,
    workspace: driver.workspace,
    tournee_id: tourneeId,
    vehicle_id: t.vehicle_id,
    employee_id: driver.employee_id,
    liters,
    amount,
    mileage,
    photo_before_path: beforePath,
    photo_after_path: afterPath,
    notes: value(formData, "notes")?.slice(0, 200) ?? null,
  });
  if (error) throw new Error(`Carburant : ${error.message}`);

  // Le coût carburant réel remplace l'estimation dans la rentabilité.
  await syncTourneeFuelCost(driver.workspace, tourneeId);
  await logAudit("fuel_entry", "tournees", tourneeId, `${liters} L${amount !== null ? ` · ${amount} €` : ""}`, driver.workspace);
  revalidatePath("/chauffeur", "layout");
});
