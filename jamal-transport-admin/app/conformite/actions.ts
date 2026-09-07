"use server";

import { guard } from "@/lib/action-guard";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { supa } from "@/lib/db";
import { getScope, getWorkspace, type Scope } from "@/lib/workspace";
import { requireModule } from "@/lib/session";
import { assertInScope, findInScope } from "@/lib/scope";
import { logAudit } from "@/lib/audit";
import { flashSuccess } from "@/lib/flash";
import { ATTESTATION_KINDS, LICENCE_KINDS } from "@/lib/conformite";

function value(formData: FormData, key: string) {
  const raw = formData.get(key);
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

/**
 * `date` + N mois, jour borné au dernier jour du mois cible : 31/08 + 6 mois
 * = 28/02 (et non 03/03 comme le ferait setUTCMonth qui déborde).
 * Testée par /tmp/stack/tests/unit_payroll.js (copie de la fonction).
 */
function addMonthsClamped(date: string, months: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

/**
 * Une société n'a pas de colonne workspace : le périmètre se vérifie sur
 * l'id (gérant de société / chef de site = sa société uniquement).
 */
async function companyInScope(companyId: string, scope: Scope) {
  const { data: company } = await supa().from("companies").select("id, name").eq("id", companyId).maybeSingle();
  if (!company) throw new Error("Société introuvable.");
  assertInScope(scope, { company_id: companyId });
  return company as { id: string; name: string };
}

/** Date ISO stricte — évite d'écrire n'importe quoi dans une colonne texte. */
function dateValue(formData: FormData, key: string): string | null {
  const raw = value(formData, key);
  if (!raw) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw new Error(`Date invalide pour « ${key} ».`);
  return raw;
}

/** Enregistre ou met à jour la licence de transport d'une société. */
export const saveLicence = guard(async function saveLicence(formData: FormData) {
  await requireModule("conformite");
  const ws = await getWorkspace();
  const scope = await getScope();
  const s = supa();

  const companyId = value(formData, "company_id");
  if (!companyId) throw new Error("Société manquante.");
  const company = await companyInScope(companyId, scope);

  const kind = value(formData, "kind") ?? "Marchandises";
  if (!(LICENCE_KINDS as readonly string[]).includes(kind)) throw new Error("Type de licence invalide.");

  const licenceNumber = value(formData, "licence_number");
  if (!licenceNumber) throw new Error("Numéro de licence manquant.");

  const row = {
    workspace: ws,
    company_id: companyId,
    licence_number: licenceNumber,
    kind,
    issued_on: dateValue(formData, "issued_on"),
    expires_on: dateValue(formData, "expires_on"),
    notes: value(formData, "notes"),
  };

  // Une société n'a qu'UN titre par type. Sans cette recherche, corriger une
  // date d'échéance créait une seconde licence et laissait l'ancienne, expirée,
  // alerter indéfiniment dans le centre de notifications.
  const explicitId = value(formData, "id");
  // Une licence désignée par id doit appartenir à la société en question (et donc au périmètre).
  const { data: existing } = explicitId
    ? await s.from("transport_licences").select("id").eq("id", explicitId).eq("workspace", ws).eq("company_id", companyId).maybeSingle()
    : await s
        .from("transport_licences")
        .select("id")
        .eq("workspace", ws)
        .eq("company_id", companyId)
        .eq("kind", kind)
        .maybeSingle();

  const licenceId = existing?.id ?? randomUUID();
  const { error } = existing
    ? await s.from("transport_licences").update(row).eq("id", licenceId).eq("workspace", ws)
    : await s.from("transport_licences").insert({ id: licenceId, ...row });
  if (error) throw new Error(`Supabase [licence]: ${error.message}`);

  await logAudit(
    "conformite",
    "transport_licences",
    licenceId,
    `${existing ? "Mise à jour" : "Création"} licence ${kind} ${licenceNumber} · ${company.name}`
  );
  revalidatePath("/conformite");
  revalidatePath("/notifications");
});

/**
 * Copie conforme d'un véhicule : c'est le document qui autorise CE camion à
 * rouler sous la licence de l'entreprise. Il doit être à bord en permanence.
 */
export const saveVehicleLotiCopy = guard(async function saveVehicleLotiCopy(formData: FormData) {
  await requireModule("conformite");
  const ws = await getWorkspace();
  const scope = await getScope();

  const vehicleId = value(formData, "vehicle_id");
  if (!vehicleId) throw new Error("Véhicule manquant.");
  if (!(await findInScope("vehicles", vehicleId, ws, scope))) throw new Error("Véhicule introuvable ou hors de ton périmètre.");

  const { data, error } = await supa()
    .from("vehicles")
    .update({
      loti_copy_number: value(formData, "loti_copy_number"),
      loti_copy_expires_on: dateValue(formData, "loti_copy_expires_on"),
    })
    .eq("id", vehicleId)
    .eq("workspace", ws)
    .select("id, plate")
    .maybeSingle();
  if (error) throw new Error(`Supabase [copie conforme]: ${error.message}`);
  if (!data) throw new Error("Véhicule introuvable dans cet espace.");

  await logAudit("conformite", "vehicles", vehicleId, `Copie conforme mise à jour · ${data.plate}`);
  revalidatePath("/conformite");
  revalidatePath("/vehicules");
});

/**
 * Enregistrement en série des copies conformes d'une société.
 *
 * La DREAL délivre les copies conformes numérotées de 1 à N avec la licence.
 * L'app n'invente donc rien : l'exploitant saisit le préfixe, le numéro de
 * départ et l'échéance, et les copies sont affectées dans l'ordre des plaques
 * aux véhicules qui n'en ont pas encore. On refuse d'écraser une copie déjà
 * saisie, et on plafonne à ce que la licence autorise si le nombre est connu.
 */
export const assignLotiCopies = guard(async function assignLotiCopies(formData: FormData) {
  await requireModule("conformite");
  const ws = await getWorkspace();
  const scope = await getScope();
  const s = supa();

  const companyId = value(formData, "company_id");
  if (!companyId) throw new Error("Société manquante.");
  const company = await companyInScope(companyId, scope);

  const prefix = (value(formData, "prefix") ?? "CC").slice(0, 24);
  if (!/^[A-Za-z0-9\/\-. ]+$/.test(prefix)) throw new Error("Préfixe invalide.");

  const startRaw = Number(value(formData, "start_number") ?? "1");
  if (!Number.isFinite(startRaw)) throw new Error("Numéro de départ invalide.");
  const start = Math.max(1, Math.min(9999, Math.round(startRaw)));

  const expiresOn = dateValue(formData, "expires_on");
  if (!expiresOn) throw new Error("Échéance manquante : une copie conforme suit la validité de la licence.");

  const maxRaw = value(formData, "max_copies");
  const maxCopies = maxRaw ? Math.max(1, Math.min(999, Math.round(Number(maxRaw)))) : null;
  if (maxRaw && !Number.isFinite(Number(maxRaw))) throw new Error("Nombre de copies invalide.");

  // Véhicules en service, sans copie conforme, dans cette société et cet espace
  // (un chef de site : ceux de son site seulement).
  let targetsQuery = s
    .from("vehicles")
    .select("id, plate")
    .eq("workspace", ws)
    .eq("company_id", companyId)
    .in("status", ["Actif", "Maintenance"]);
  if (scope.role === "chef_site" && scope.site_id) targetsQuery = targetsQuery.eq("site_id", scope.site_id);
  const { data: targets, error: readError } = await targetsQuery
    .is("loti_copy_number", null)
    .order("plate", { ascending: true });
  if (readError) throw new Error(`Supabase [lecture véhicules]: ${readError.message}`);

  const list = (targets ?? []).slice(0, maxCopies ?? undefined);
  if (list.length === 0) {
    throw new Error("Aucun véhicule en service sans copie conforme dans cette société.");
  }

  let assigned = 0;
  for (const [index, vehicle] of list.entries()) {
    const number = `${prefix}-${String(start + index).padStart(2, "0")}`;
    // `is null` dans le filtre : deux gestionnaires en parallèle ne peuvent pas
    // attribuer deux fois la même copie au même véhicule.
    const { data: updated } = await s
      .from("vehicles")
      .update({ loti_copy_number: number, loti_copy_expires_on: expiresOn })
      .eq("id", vehicle.id)
      .eq("workspace", ws)
      .is("loti_copy_number", null)
      .select("id");
    if (updated && updated.length > 0) assigned += 1;
  }

  await logAudit(
    "conformite",
    "vehicles",
    companyId,
    `${assigned} copie(s) conforme(s) enregistrée(s) · ${company.name} · ${prefix}-${start} → ${prefix}-${start + assigned - 1}, échéance ${expiresOn}`
  );

  revalidatePath("/conformite");
  revalidatePath("/vehicules");
  revalidatePath("/notifications");
});

/**
 * Attestation d'un sous-traitant. L'attestation de vigilance URSSAF a une
 * validité de 6 mois : sans elle, le donneur d'ordre est solidairement
 * responsable des dettes sociales du sous-traitant.
 */
export const saveContractorAttestation = guard(async function saveContractorAttestation(formData: FormData) {
  await requireModule("conformite");
  const ws = await getWorkspace();
  const scope = await getScope();
  const s = supa();

  const contractorId = value(formData, "contractor_id");
  if (!contractorId) throw new Error("Sous-traitant manquant.");
  // Espace ET périmètre (un chef de site ne dépose que pour les sous-traitants de son site).
  if (!(await findInScope("contractors", contractorId, ws, scope))) throw new Error("Sous-traitant introuvable ou hors de ton périmètre.");
  const { data: contractor } = await s.from("contractors").select("id, name").eq("id", contractorId).eq("workspace", ws).maybeSingle();
  if (!contractor) throw new Error("Sous-traitant introuvable dans cet espace.");

  const kind = value(formData, "kind") ?? "Vigilance URSSAF";
  if (!(ATTESTATION_KINDS as readonly string[]).includes(kind)) throw new Error("Type d'attestation invalide.");

  // Validation des dates AVANT tout envoi de fichier.
  const issuedOn = dateValue(formData, "issued_on");
  if (!issuedOn) throw new Error("Date de délivrance manquante : indique quand la pièce a été émise.");
  let expiresOn = dateValue(formData, "expires_on");
  // Vigilance URSSAF : 6 mois de validité si l'échéance n'est pas saisie.
  if (!expiresOn && kind === "Vigilance URSSAF") {
    expiresOn = addMonthsClamped(issuedOn, 6);
  }
  if (!expiresOn) throw new Error(`Échéance manquante : indique jusqu'à quand la pièce « ${kind} » est valable.`);
  if (expiresOn < issuedOn) throw new Error("L'échéance ne peut pas précéder la date de délivrance.");

  // Le PDF reçu est conservé dans un bucket PRIVÉ : c'est la pièce qu'on
  // produit en cas de contrôle URSSAF, elle doit être retrouvable des années
  // après, et jamais accessible par une URL publique.
  const attestationId = randomUUID();
  let filePath: string | null = null;
  let fileName: string | null = null;
  const file = formData.get("file");
  if (file instanceof File && file.size > 0) {
    const ALLOWED = ["application/pdf", "image/jpeg", "image/png"];
    if (!ALLOWED.includes(file.type)) throw new Error("Pièce jointe : PDF, JPG ou PNG uniquement.");
    if (file.size > 10 * 1024 * 1024) throw new Error("Pièce jointe trop lourde (10 Mo maximum).");
    const ext = file.type === "application/pdf" ? "pdf" : file.type === "image/png" ? "png" : "jpg";
    filePath = `${ws}/${contractorId}/${attestationId}.${ext}`;
    fileName = file.name.slice(0, 120);
    const { error: upErr } = await s.storage
      .from("attestations")
      .upload(filePath, Buffer.from(await file.arrayBuffer()), { contentType: file.type, upsert: false });
    if (upErr) throw new Error(`Envoi du fichier : ${upErr.message}`);
  }

  const { error } = await s.from("contractor_attestations").insert({
    id: attestationId,
    workspace: ws,
    contractor_id: contractorId,
    kind,
    reference: value(formData, "reference"),
    issued_on: issuedOn,
    expires_on: expiresOn,
    notes: value(formData, "notes"),
    file_path: filePath,
    file_name: fileName,
  });
  if (error) {
    if (filePath) await s.storage.from("attestations").remove([filePath]);
    throw new Error(`Supabase [insert attestation]: ${error.message}`);
  }

  await logAudit("conformite", "contractor_attestations", contractorId, `${kind} · ${contractor.name}${fileName ? ` · ${fileName}` : ""}`);
  await flashSuccess(`${kind} enregistrée pour ${contractor.name}${expiresOn ? ` — valable jusqu'au ${expiresOn}` : ""}.`);
  revalidatePath("/conformite");
  revalidatePath("/sous-traitance");
});
