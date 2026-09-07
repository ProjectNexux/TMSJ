"use server";

import { guard } from "@/lib/action-guard";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { supa } from "@/lib/db";
import { getScope, getWorkspace } from "@/lib/workspace";
import { assertInScope, findInScope } from "@/lib/scope";
import { requireBackOffice, requireFinance, requireGroupAdmin } from "@/lib/session";
import { computeMissionPrice, describeBreakdown, getPricingProfileForCompany } from "@/lib/pricing";
import { describeConflicts, findConflictsForCandidate, recurrenceDates } from "@/lib/planning";
import { logAudit } from "@/lib/audit";
import { currentPeriod, todayParis } from "@/lib/format";
import { applyTourneeStatus, sortByStopOrder, TOURNEE_STATUSES, type TourneeStatus } from "@/lib/tournees";
import { canTransitionMission, isMissionEditable, MISSION_STATUSES } from "@/lib/missions";
import { headers } from "next/headers";
import { flashSuccess, setFlash } from "@/lib/flash";

/* ── Lecture des formulaires ─────────────────────────────────────────────── */

function value(formData: FormData, key: string) {
  const raw = formData.get(key);
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

/** Date ISO stricte (yyyy-mm-dd, calendrier réel) ou null — jamais une chaîne libre. */
function isoDate(formData: FormData, key: string): string | null {
  const raw = value(formData, key);
  if (!raw) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(`${raw}T00:00:00Z`)) || new Date(`${raw}T00:00:00Z`).toISOString().slice(0, 10) !== raw) {
    throw new Error(`Date invalide pour « ${key} » (attendu AAAA-MM-JJ).`);
  }
  return raw;
}

/** Heure HH:MM (24 h) ou null. */
function timeValue(formData: FormData, key: string): string | null {
  const raw = value(formData, key);
  if (!raw) return null;
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(raw);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new Error(`Heure invalide pour « ${key} » (attendu HH:MM).`);
  return `${m[1].padStart(2, "0")}:${m[2]}`;
}

/** Nombre sûr : NaN/Infinity → fallback, borné à des valeurs raisonnables. */
function numberValue(formData: FormData, key: string, fallback = 0) {
  const raw = value(formData, key);
  if (raw === null) return fallback;
  const n = Number(raw.replace(/\s/g, "").replace(",", "."));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(-10_000_000, Math.min(10_000_000, n));
}

/** Montant / quantité jamais négatif. */
function money(formData: FormData, key: string, fallback = 0) {
  return Math.max(0, numberValue(formData, key, fallback));
}

/** Entier ≥ 0 ou null si vide (palettes, colis, kilométrage…). */
function intValue(formData: FormData, key: string): number | null {
  const raw = value(formData, key);
  if (raw === null) return null;
  const n = Math.round(numberValue(formData, key, Number.NaN));
  if (!Number.isFinite(n)) throw new Error(`Nombre invalide pour « ${key} ».`);
  return Math.max(0, n);
}

/** Valeur d'une liste fermée, sinon erreur explicite. */
function oneOf(formData: FormData, key: string, allowed: readonly string[], fallback: string | null = null): string {
  const raw = value(formData, key) ?? fallback;
  if (raw === null || !allowed.includes(raw)) throw new Error(`Valeur invalide pour « ${key} ».`);
  return raw;
}

/** Case à cocher : le navigateur envoie « on » ; « 1 » accepté pour les appels programmés. */
function checked(formData: FormData, key: string): boolean {
  return ["on", "1", "true"].includes(value(formData, key) ?? "");
}

/**
 * Immatriculation normalisée : « ab 123 cd » → « AB-123-CD ». Sans le
 * format SIV (7 caractères), la plaque est gardée en majuscules telle quelle.
 */
function normalizePlate(raw: string | null): string {
  const compact = (raw ?? "").toUpperCase().replace(/[\s-]/g, "");
  if (!compact) throw new Error("Immatriculation manquante.");
  if (/^[A-Z]{2}\d{3}[A-Z]{2}$/.test(compact)) return `${compact.slice(0, 2)}-${compact.slice(2, 5)}-${compact.slice(5)}`;
  return compact;
}

/** Erreur Postgres « unique_violation » : deux écritures simultanées sur la même ressource. */
function isUniqueViolation(error: { code?: string } | null): boolean {
  return error?.code === "23505";
}

/** Message français d'une double réservation tranchée par la base. */
function bookingConflictMessage(error: { message?: string } | null, date: string): string {
  const m = error?.message ?? "";
  if (m.includes("tournees_one_driver_per_day")) return `Chauffeur déjà affecté à une autre tournée le ${date} — choisis un autre chauffeur.`;
  if (m.includes("tournees_one_vehicle_per_day")) return `Véhicule déjà affecté à une autre tournée le ${date} — choisis un autre véhicule.`;
  return `Conflit d'enregistrement (${m}).`;
}

async function siteCompany(siteId: string | null) {
  if (!siteId) return null;
  const ws = await getWorkspace();
  const { data } = await supa()
    .from("sites")
    .select("company_id")
    .eq("id", siteId)
    .eq("workspace", ws)
    .maybeSingle();
  return data?.company_id ?? null;
}

/**
 * Vérifie qu'une référence (chauffeur, véhicule, client…) appartient à
 * l'espace courant ET au périmètre du compte (société / site). Un chef de
 * site qui pointerait un chauffeur d'un autre site obtient null — comme si la
 * référence n'existait pas.
 */
async function inWorkspace(table: string, id: string | null): Promise<string | null> {
  if (!id) return null;
  const scope = await getScope();
  const found = await findInScope(table, id, scope.workspace, scope);
  return found?.id ?? null;
}

/** Comme inWorkspace mais une référence fournie et hors périmètre est une erreur, pas un « aucun ». */
async function requireInScope(table: string, id: string | null, label: string): Promise<string | null> {
  if (!id) return null;
  const found = await inWorkspace(table, id);
  if (!found) throw new Error(`${label} introuvable dans ton périmètre.`);
  return found;
}

async function insert(table: string, row: Record<string, unknown>) {
  const scope = await getScope();
  // Une écriture hors périmètre est refusée avant d'atteindre la base.
  assertInScope(scope, {
    company_id: (row.company_id as string | null | undefined) ?? null,
    site_id: (row.site_id as string | null | undefined) ?? null,
  });
  const { error } = await supa().from(table).insert({ ...row, workspace: scope.workspace });
  if (error) throw new Error(`Supabase [insert ${table}]: ${error.message}`);
}

function finalize(formData: FormData, defaultPath: string) {
  const target = value(formData, "redirect_to");
  if (target && target.startsWith("/") && !target.startsWith("//") && !target.includes("\\")) {
    revalidatePath(target);
    revalidatePath("/");
    redirect(target);
  }
  revalidatePath("/");
  revalidatePath(defaultPath);
}

/**
 * Sans société/site explicite, une tâche ou un document créé par un gérant de
 * société ou un chef de site est rattaché à SON périmètre (sinon il serait
 * invisible pour lui, filtré par applyScope).
 */
async function scopedOwner(companyId: string | null, siteId: string | null) {
  const scope = await getScope();
  return {
    company_id: companyId ?? (await siteCompany(siteId)) ?? scope.company_id,
    site_id: siteId ?? (scope.role === "chef_site" ? scope.site_id : null),
  };
}

/* ── Pilotage / documents / compta / social / sites ──────────────────────── */

const TASK_STATUSES = ["A faire", "En cours", "Bloque", "Termine"] as const;
const TASK_PRIORITIES = ["Basse", "Moyenne", "Haute", "Critique"] as const;
const LEDGER_TYPES = ["Depense", "Recette"] as const;
const LEDGER_STATUSES = ["A classer", "A valider", "Pret", "Envoye comptable", "Paye"] as const;
const EMPLOYEE_ROLES = ["Chauffeur livreur", "Chef d'equipe", "Exploitant transport", "Assistant administratif", "Responsable site", "Gerant"] as const;
const CONTRACT_TYPES = ["CDI", "CDD", "Interim", "Sous-traitance"] as const;

export const createTask = guard(async function createTask(formData: FormData) {
  await requireBackOffice();
  const siteId = await inWorkspace("sites", value(formData, "site_id"));
  const owner = await scopedOwner(value(formData, "company_id"), siteId);
  const title = value(formData, "title");
  if (!title) throw new Error("Titre manquant.");

  await insert("tasks", {
    id: randomUUID(),
    title,
    domain: value(formData, "domain") ?? "Operations",
    priority: oneOf(formData, "priority", TASK_PRIORITIES, "Moyenne"),
    status: "A faire",
    due_date: isoDate(formData, "due_date"),
    owner: value(formData, "owner") ?? "A assigner",
    company_id: owner.company_id,
    site_id: owner.site_id,
    notes: value(formData, "notes"),
  });

  finalize(formData, "/pilotage");
});

export const updateTaskStatus = guard(async function updateTaskStatus(formData: FormData) {
  await requireBackOffice();
  const scope = await getScope();
  const ws = scope.workspace;
  const id = value(formData, "id") ?? "";
  const status = oneOf(formData, "status", TASK_STATUSES, "A faire");
  // L'id vient du navigateur : on vérifie que la ligne visée est dans le périmètre.
  if (!(await findInScope("tasks", id, ws, scope))) throw new Error("Hors de ton périmètre.");
  const { error } = await supa().from("tasks").update({ status }).eq("id", id).eq("workspace", ws);
  if (error) throw new Error(`Supabase [update tasks]: ${error.message}`);

  finalize(formData, "/pilotage");
});

export const createDocument = guard(async function createDocument(formData: FormData) {
  await requireBackOffice();
  const siteId = await inWorkspace("sites", value(formData, "site_id"));
  const owner = await scopedOwner(value(formData, "company_id"), siteId);
  const title = value(formData, "title");
  if (!title) throw new Error("Titre manquant.");

  await insert("documents", {
    id: randomUUID(),
    title,
    category: value(formData, "category") ?? "Administratif",
    status: value(formData, "status") ?? "A classer",
    due_date: isoDate(formData, "due_date"),
    owner_type: value(formData, "owner_type") ?? "Site",
    owner_name: value(formData, "owner_name") ?? "Non renseigne",
    company_id: owner.company_id,
    site_id: owner.site_id,
    notes: value(formData, "notes"),
  });

  finalize(formData, "/documents");
});

export const createLedgerEntry = guard(async function createLedgerEntry(formData: FormData) {
  await requireFinance();
  const siteId = await inWorkspace("sites", value(formData, "site_id"));
  // Le site impose sa société : un site de Direct Trans ne porte pas une écriture NexRoute.
  const companyId = siteId ? await siteCompany(siteId) : value(formData, "company_id");
  if (!companyId) throw new Error("Société manquante.");
  const rawTax = numberValue(formData, "tax_rate", -1);
  const period = value(formData, "period") ?? currentPeriod();
  if (!/^\d{4}-\d{2}$/.test(period)) throw new Error("Période invalide (attendu AAAA-MM).");
  // Un montant illisible ou nul ne doit pas devenir 0 en silence dans le grand livre.
  const amount = numberValue(formData, "amount", Number.NaN);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("Montant invalide : il doit être supérieur à 0.");
  const label = value(formData, "label");
  if (!label) throw new Error("Libellé manquant.");

  await insert("ledger_entries", {
    id: randomUUID(),
    label,
    type: oneOf(formData, "type", LEDGER_TYPES, "Depense"),
    amount,
    tax_rate: rawTax >= 0 ? Math.min(100, rawTax) : 20,
    status: oneOf(formData, "status", LEDGER_STATUSES, "A classer"),
    period,
    // Date stricte : elle sert de date d'écriture dans l'export cabinet, une
    // chaîne libre ressortirait telle quelle dans la colonne Date du CSV.
    due_date: isoDate(formData, "due_date"),
    company_id: companyId,
    site_id: siteId,
    attachment_required: 1,
  });

  finalize(formData, "/comptabilite");
});

export const createEmployee = guard(async function createEmployee(formData: FormData) {
  await requireBackOffice();
  const siteId = await inWorkspace("sites", value(formData, "site_id"));
  if (!siteId) throw new Error("Site introuvable dans ton périmètre.");
  const companyId = await siteCompany(siteId);
  const firstName = value(formData, "first_name");
  const lastName = value(formData, "last_name");
  if (!firstName || !lastName) throw new Error("Nom et prénom obligatoires.");

  await insert("employees", {
    id: randomUUID(),
    first_name: firstName,
    last_name: lastName,
    role: oneOf(formData, "role", EMPLOYEE_ROLES, "Chauffeur livreur"),
    contract_type: oneOf(formData, "contract_type", CONTRACT_TYPES, "CDI"),
    status: "Actif",
    hire_date: isoDate(formData, "hire_date") ?? todayParis(),
    email: value(formData, "email"),
    phone: value(formData, "phone"),
    company_id: companyId,
    site_id: siteId,
    // Le salaire brut alimente le coût chauffeur des tournées : sans lui, les
    // marges affichées sont fausses. Les taux de charges partent des valeurs
    // usuelles (42 % patronal / 22 % salarial), ajustables en pré-paie.
    monthly_gross_salary: money(formData, "monthly_gross_salary") || null,
    meal_allowance_daily: money(formData, "meal_allowance_daily"),
  });

  finalize(formData, "/social");
});

export const createSite = guard(async function createSite(formData: FormData) {
  await requireBackOffice();
  const name = value(formData, "name");
  if (!name) throw new Error("Nom du site manquant.");
  await insert("sites", {
    id: randomUUID(),
    company_id: value(formData, "company_id"),
    name,
    region: value(formData, "region") ?? "Non renseignée",
    mode: value(formData, "mode") ?? "Exploitation directe",
    monthly_routes: Math.round(money(formData, "monthly_routes")),
    vehicles_target: Math.round(money(formData, "vehicles_target")),
    employees_target: Math.round(money(formData, "employees_target")),
    observations: value(formData, "observations"),
  });

  finalize(formData, "/sites");
});

/* ── Clients ─────────────────────────────────────────────────────────────── */

export const createClient = guard(async function createClient(formData: FormData) {
  await requireBackOffice();
  const name = value(formData, "name");
  if (!name) throw new Error("Raison sociale manquante.");
  const companyId = value(formData, "company_id");
  if (!companyId) throw new Error("Société manquante.");
  // Doublon de raison sociale dans la même société : deux fiches = deux factures
  // pour le même client et un CA éclaté. On refuse en pointant la fiche existante.
  const ws = await getWorkspace();
  const { data: sameName } = await supa()
    .from("clients")
    .select("id, name")
    .eq("workspace", ws)
    .eq("company_id", companyId)
    .ilike("name", name.replace(/[%_]/g, ""))
    .limit(1)
    .maybeSingle();
  if (sameName) throw new Error(`« ${sameName.name} » existe déjà pour cette société — ouvre sa fiche plutôt que d'en créer une seconde.`);
  // Deux créations simultanées passeraient toutes les deux ce contrôle :
  // c'est l'index unique (migration 80) qui tranche, on traduit son erreur.
  try {
  await insert("clients", {
    id: randomUUID(),
    company_id: companyId,
    name,
    contact_name: value(formData, "contact_name"),
    email: value(formData, "email"),
    phone: value(formData, "phone"),
    address: value(formData, "address"),
    postal_code: value(formData, "postal_code"),
    city: value(formData, "city"),
    siret: value(formData, "siret"),
    vat_number: value(formData, "vat_number")?.toUpperCase().replace(/\s/g, "") ?? null,
    status: "Actif",
    notes: value(formData, "notes"),
  });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("clients_one_name_per_company")) {
      throw new Error(`« ${name} » existe déjà pour cette société — ouvre sa fiche plutôt que d'en créer une seconde.`);
    }
    throw error;
  }

  finalize(formData, "/clients");
});

/** Archive (ou réactive) un client : archivé, il ne reçoit plus de mission. L'historique reste. */
export const archiveClient = guard(async function archiveClient(formData: FormData) {
  await requireBackOffice();
  const scope = await getScope();
  const id = value(formData, "id") ?? "";
  const status = oneOf(formData, "status", ["Actif", "Archive"], "Archive");
  if (!(await findInScope("clients", id, scope.workspace, scope))) throw new Error("Hors de ton périmètre.");
  const { data, error } = await supa().from("clients").update({ status }).eq("id", id).eq("workspace", scope.workspace).select("name").maybeSingle();
  if (error) throw new Error(`Supabase [client]: ${error.message}`);
  await logAudit("client_status", "clients", id, status);
  await flashSuccess(`${data?.name ?? "Client"} : ${status === "Archive" ? "archivé" : "réactivé"}.`);
  finalize(formData, "/clients");
});

/** Un client archivé (ou hors périmètre) ne peut pas recevoir de mission. */
async function requireActiveClient(clientId: string | null): Promise<{ id: string; company_id: string } | null> {
  if (!clientId) return null;
  const found = await inWorkspace("clients", clientId);
  if (!found) throw new Error("Client introuvable dans ton périmètre.");
  const { data } = await supa().from("clients").select("id, company_id, name, status").eq("id", clientId).maybeSingle();
  if (!data) throw new Error("Client introuvable.");
  if (data.status === "Archive") throw new Error(`Client ${data.name} archivé — réactive-le avant de lui créer une mission.`);
  return { id: data.id, company_id: data.company_id };
}

/* ── Missions ────────────────────────────────────────────────────────────── */

const MISSION_PRIORITIES = ["Urgente", "Haute", "Normale", "Basse"] as const;

/** Champs descriptifs d'une mission, lus et validés d'un formulaire (création et édition). */
function missionFields(formData: FormData) {
  const pickupCity = value(formData, "pickup_city");
  const deliveryCity = value(formData, "delivery_city");
  if (!pickupCity || !deliveryCity) throw new Error("Ville d'enlèvement et ville de livraison obligatoires.");
  const windowStart = timeValue(formData, "delivery_window_start");
  const windowEnd = timeValue(formData, "delivery_window_end");
  if (windowStart && windowEnd && windowEnd < windowStart) throw new Error("Créneau de livraison : la fin précède le début.");
  const scheduledDate = isoDate(formData, "scheduled_date") ?? todayParis();
  const pickupDate = isoDate(formData, "pickup_date");
  if (pickupDate && pickupDate > scheduledDate) throw new Error("La date d'enlèvement ne peut pas être après la date de livraison.");
  return {
    scheduled_date: scheduledDate,
    scheduled_time: timeValue(formData, "scheduled_time"),
    pickup_date: pickupDate,
    pickup_time: timeValue(formData, "pickup_time"),
    delivery_window_start: windowStart,
    delivery_window_end: windowEnd,
    pickup_city: pickupCity,
    pickup_address: value(formData, "pickup_address"),
    pickup_contact: value(formData, "pickup_contact"),
    pickup_phone: value(formData, "pickup_phone"),
    delivery_city: deliveryCity,
    delivery_address: value(formData, "delivery_address"),
    delivery_contact: value(formData, "delivery_contact"),
    delivery_phone: value(formData, "delivery_phone"),
    client_order_ref: value(formData, "client_order_ref"),
    cargo_description: value(formData, "cargo_description"),
    weight_kg: value(formData, "weight_kg") ? money(formData, "weight_kg") : null,
    pallets: intValue(formData, "pallets"),
    parcels: intValue(formData, "parcels"),
    priority: oneOf(formData, "priority", MISSION_PRIORITIES, "Normale"),
    requires_adr: checked(formData, "requires_adr") ? 1 : 0,
    distance_km: money(formData, "distance_km"),
    notes: value(formData, "notes"),
  };
}

/**
 * Prix : saisi manuellement, sinon calculé par la grille tarifaire de la
 * société. Avec 0 km, la grille ne donne que les frais de base : on prévient.
 */
async function missionPrice(formData: FormData, companyId: string | null, distanceKm: number, requiresAdr: boolean, priority: string) {
  let price = money(formData, "price");
  let priceComputed = 0;
  let priceBreakdown: string | null = null;
  let warning: string | null = null;
  if (price === 0 && companyId) {
    const profile = await getPricingProfileForCompany(companyId);
    if (profile) {
      const breakdown = computeMissionPrice(profile, distanceKm, requiresAdr, priority);
      price = breakdown.total;
      priceComputed = 1;
      priceBreakdown = describeBreakdown(breakdown);
      if (distanceKm === 0) warning = "Distance 0 km : le prix calculé se limite aux frais de base — renseigne la distance pour un prix juste.";
    }
  }
  return { price, priceComputed, priceBreakdown, warning };
}

export const createMission = guard(async function createMission(formData: FormData) {
  await requireBackOffice();
  const siteId = await inWorkspace("sites", value(formData, "site_id"));
  if (!siteId) throw new Error("Site introuvable dans ton périmètre.");
  const companyId = await siteCompany(siteId);
  const driverId = await requireInScope("employees", value(formData, "driver_id"), "Chauffeur");
  const vehicleId = await requireInScope("vehicles", value(formData, "vehicle_id"), "Véhicule");
  const client = await requireActiveClient(value(formData, "client_id"));
  if (client && companyId && client.company_id !== companyId) throw new Error("Ce client appartient à une autre société que le site choisi.");
  const fields = missionFields(formData);
  const { price, priceComputed, priceBreakdown, warning } = await missionPrice(formData, companyId, fields.distance_km, fields.requires_adr === 1, fields.priority);

  const id = randomUUID();
  await insert("missions", {
    id,
    company_id: companyId,
    site_id: siteId,
    client_id: client?.id ?? null,
    status: driverId || vehicleId ? "Affectee" : "Brouillon",
    ...fields,
    price,
    price_computed: priceComputed,
    price_breakdown: priceBreakdown,
    driver_id: driverId,
    vehicle_id: vehicleId,
  });

  if (warning) await setFlash({ kind: "warning", message: `Mission créée. ${warning}` });
  else await flashSuccess("Mission créée.");
  finalize(formData, "/missions");
});

/**
 * Édition d'une mission (client, dates, adresses, contacts, marchandise,
 * prix, notes). Refusée si la mission est livrée, annulée ou facturée.
 * Chauffeur / véhicule / tournée passent par assignMission et attachMissionToTournee.
 */
export const updateMission = guard(async function updateMission(formData: FormData) {
  await requireBackOffice();
  const scope = await getScope();
  const ws = scope.workspace;
  const id = value(formData, "id") ?? "";
  if (!(await findInScope("missions", id, ws, scope))) throw new Error("Hors de ton périmètre.");
  const s = supa();
  const { data: current } = await s.from("missions").select("id, reference, status, billing_status, company_id, tournee_id, tournees(scheduled_date)").eq("id", id).eq("workspace", ws).maybeSingle();
  if (!current) throw new Error("Mission introuvable dans cet espace.");
  if (!isMissionEditable(current)) {
    throw new Error(`${current.reference} : mission ${current.billing_status === "Facturee" ? "facturée" : current.status.toLowerCase()} — plus modifiable.`);
  }

  const client = await requireActiveClient(value(formData, "client_id"));
  if (client && client.company_id !== current.company_id) throw new Error("Ce client appartient à une autre société que la mission.");
  const fields = missionFields(formData);
  // Rattachée à une tournée, la mission garde la date de la tournée.
  const tourneeDate = (current as unknown as { tournees?: { scheduled_date: string } | null }).tournees?.scheduled_date;
  if (current.tournee_id && tourneeDate && fields.scheduled_date !== tourneeDate) {
    throw new Error(`Mission rattachée à une tournée du ${tourneeDate} : change la date de la tournée, ou détache la mission.`);
  }
  const { price, priceComputed, priceBreakdown, warning } = await missionPrice(formData, current.company_id, fields.distance_km, fields.requires_adr === 1, fields.priority);

  const { error } = await s
    .from("missions")
    .update({ ...fields, client_id: client?.id ?? null, price, price_computed: priceComputed, price_breakdown: priceBreakdown })
    .eq("id", id)
    .eq("workspace", ws);
  if (error) throw new Error(`Supabase [update mission]: ${error.message}`);

  await logAudit("update_mission", "missions", id, current.reference);
  if (warning) await setFlash({ kind: "warning", message: `${current.reference} mise à jour. ${warning}` });
  else await flashSuccess(`${current.reference} mise à jour.`);
  finalize(formData, `/missions/${id}`);
});

/**
 * Changement de statut d'une mission, selon la machine d'états de
 * lib/missions.ts (Brouillon → Affectee → En cours → Livree | Echec ;
 * Annulee depuis tout état non terminal ; Echec → Affectee pour une nouvelle
 * présentation). Une mission facturée est figée. Annulee exige un motif.
 */
export const updateMissionStatus = guard(async function updateMissionStatus(formData: FormData) {
  await requireBackOffice();
  const scope = await getScope();
  const ws = scope.workspace;
  const status = oneOf(formData, "status", MISSION_STATUSES);
  const id = value(formData, "id") ?? "";
  // L'id vient du navigateur : la mission visée doit être dans le périmètre.
  if (!(await findInScope("missions", id, ws, scope))) throw new Error("Hors de ton périmètre.");
  const s = supa();

  const { data: mission } = await s
    .from("missions")
    .select("id, reference, status, billing_status, delivery_status, delivered_at, tournee_id, driver_id, vehicle_id")
    .eq("id", id)
    .eq("workspace", ws)
    .maybeSingle();
  if (!mission) throw new Error("Mission introuvable dans cet espace.");
  if (mission.billing_status === "Facturee") throw new Error(`${mission.reference} est facturée — annule d'abord la facture.`);
  if (mission.status === status) throw new Error(`${mission.reference} est déjà « ${status} ».`);
  if (!canTransitionMission(mission.status, status)) {
    throw new Error(`Passage « ${mission.status} » → « ${status} » impossible pour ${mission.reference}.`);
  }
  if (status === "Affectee" && !mission.driver_id && !mission.vehicle_id && !mission.tournee_id) {
    throw new Error(`${mission.reference} : affecte d'abord un chauffeur, un véhicule ou une tournée.`);
  }

  // Statut métier et étape de livraison restent cohérents (suivi client).
  const now = new Date().toISOString();
  const patch: Record<string, unknown> = { status };
  let delivery: string = mission.delivery_status ?? "a_enlever";
  if (status === "Livree") delivery = "livre";
  else if (status === "Echec") delivery = "echec";
  else if (status === "En cours" && delivery === "a_enlever") delivery = "enleve";
  else if (status === "Affectee") {
    // Nouvelle présentation après un échec : on repart du début.
    delivery = "a_enlever";
    patch.delivered_at = null;
    patch.failure_reason = null;
  }
  if (status === "Annulee") {
    const reason = value(formData, "cancel_reason");
    if (!reason) throw new Error("Le motif d'annulation est obligatoire.");
    patch.cancel_reason = reason.slice(0, 300);
    patch.cancelled_at = now;
  }
  if (status === "Echec") patch.failure_reason = value(formData, "failure_reason")?.slice(0, 200) ?? "Échec constaté par l'exploitation";
  const changed = delivery !== mission.delivery_status;
  if (changed) patch.delivery_status = delivery;
  if ((delivery === "livre" || delivery === "echec") && (changed || !mission.delivered_at)) patch.delivered_at = now;

  // Conditionnée au statut lu : deux clics simultanés, un seul passe.
  const { data: updated, error } = await s.from("missions").update(patch).eq("id", id).eq("workspace", ws).eq("status", mission.status).select("id");
  if (error) throw new Error(`Supabase [update missions]: ${error.message}`);
  if (!updated || updated.length === 0) throw new Error(`${mission.reference} : statut déjà modifié par quelqu'un d'autre — recharge la page.`);

  if (changed) {
    await s.from("delivery_events").insert({
      id: randomUUID(),
      workspace: ws,
      mission_id: id,
      event_type: delivery,
      failure_reason: status === "Echec" ? (patch.failure_reason as string) : null,
      lat: null,
      lng: null,
    });
  }

  await logAudit("mission_status", "missions", id, `${mission.reference} → ${status}`);
  await flashSuccess(`${mission.reference} : ${status}.`);
  finalize(formData, `/missions/${id}`);
});

export const assignMission = guard(async function assignMission(formData: FormData) {
  await requireBackOffice();
  const scope = await getScope();
  const ws = scope.workspace;
  const id = value(formData, "id") ?? "";
  // La mission visée doit être dans le périmètre, et le chauffeur / véhicule aussi.
  if (!(await findInScope("missions", id, ws, scope))) throw new Error("Hors de ton périmètre.");
  const driverId = await requireInScope("employees", value(formData, "driver_id"), "Chauffeur");
  const vehicleId = await requireInScope("vehicles", value(formData, "vehicle_id"), "Véhicule");

  const { data: mission } = await supa()
    .from("missions")
    .select("id, reference, status, billing_status, tournee_id")
    .eq("id", id)
    .eq("workspace", ws)
    .maybeSingle();
  if (!mission) throw new Error("Mission introuvable dans cet espace.");
  if (mission.billing_status === "Facturee") throw new Error(`${mission.reference} est facturée — affectation figée.`);
  if (mission.tournee_id) throw new Error("Cette mission suit sa tournée : change le chauffeur de la tournée.");
  if (["Livree", "Annulee"].includes(mission.status)) throw new Error(`${mission.reference} est ${mission.status.toLowerCase()} — plus d'affectation possible.`);

  // Une mission déjà partie ou en échec garde son statut ; un brouillon devient affecté.
  const frozen = ["En cours", "Echec"].includes(mission.status);
  const { error } = await supa()
    .from("missions")
    .update({
      driver_id: driverId,
      vehicle_id: vehicleId,
      status: frozen ? mission.status : driverId || vehicleId ? "Affectee" : "Brouillon",
    })
    .eq("id", id)
    .eq("workspace", ws);
  if (error) throw new Error(`Supabase [assign mission]: ${error.message}`);

  await flashSuccess(`${mission.reference} affectée.`);
  finalize(formData, `/missions/${id}`);
});

/**
 * Rattache une mission à une tournée : la mission hérite du chauffeur,
 * du véhicule et de la date. La tournée doit être de la même société,
 * ouverte (Planifiée / En cours) et non facturée ; la mission ne doit être
 * ni livrée, ni en échec, ni annulée, ni facturée.
 */
export const attachMissionToTournee = guard(async function attachMissionToTournee(formData: FormData) {
  await requireBackOffice();
  const scope = await getScope();
  const ws = scope.workspace;
  const missionId = value(formData, "id") ?? "";
  const tourneeId = value(formData, "tournee_id");
  // Les deux ids viennent du navigateur : mission ET tournée doivent être
  // dans le périmètre du compte.
  if (!(await findInScope("missions", missionId, ws, scope))) throw new Error("Hors de ton périmètre.");
  if (tourneeId && !(await findInScope("tournees", tourneeId, ws, scope))) throw new Error("Hors de ton périmètre.");

  const { data: current } = await supa()
    .from("missions")
    .select("reference, status, billing_status, company_id, tournee_id, tournees(billed_invoice_id)")
    .eq("id", missionId)
    .eq("workspace", ws)
    .maybeSingle();
  const mission = current as { reference: string; status: string; billing_status: string; company_id: string; tournee_id: string | null; tournees?: { billed_invoice_id: string | null } | null } | null;
  if (!mission) throw new Error("Mission introuvable dans cet espace.");
  if (mission.billing_status === "Facturee") throw new Error(`${mission.reference} est facturée — rattachement figé.`);
  if (["Livree", "Echec", "Annulee"].includes(mission.status)) {
    throw new Error(`${mission.reference} est ${mission.status.toLowerCase()} — elle ne change plus de tournée.`);
  }
  // Une mission dont la tournée est facturée ne peut ni être détachée ni déplacée.
  if (mission.tournee_id && mission.tournees?.billed_invoice_id) {
    throw new Error("Mission rattachée à une tournée facturée — annule d'abord la facture.");
  }

  if (!tourneeId) {
    if (!mission.tournee_id) {
      finalize(formData, `/missions/${missionId}`);
      return;
    }
    const { error } = await supa()
      .from("missions")
      .update({ tournee_id: null, stop_order: null, billing_status: "A facturer" })
      .eq("id", missionId)
      .eq("workspace", ws);
    if (error) throw new Error(`Supabase [detach mission]: ${error.message}`);
    await flashSuccess(`${mission.reference} détachée de sa tournée.`);
    finalize(formData, `/missions/${missionId}`);
    return;
  }

  const { data: tournee, error: tourneeError } = await supa()
    .from("tournees")
    .select("reference, company_id, driver_id, vehicle_id, scheduled_date, status, billed_invoice_id")
    .eq("id", tourneeId)
    .eq("workspace", ws)
    .maybeSingle();
  if (tourneeError || !tournee) throw new Error("Tournée introuvable dans cet espace.");
  if (tournee.company_id !== mission.company_id) throw new Error(`${tournee.reference} appartient à une autre société que la mission.`);
  if (tournee.billed_invoice_id) throw new Error(`${tournee.reference} est facturée — plus de rattachement possible.`);
  if (!["Planifiee", "En cours"].includes(tournee.status)) {
    throw new Error(`${tournee.reference} n'est plus ouverte (terminée ou annulée).`);
  }

  // Nouvel arrêt = dernier de la tournée.
  const { data: last } = await supa().from("missions").select("stop_order").eq("workspace", ws).eq("tournee_id", tourneeId).order("stop_order", { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
  const { error } = await supa()
    .from("missions")
    .update({
      tournee_id: tourneeId,
      stop_order: (last?.stop_order ?? 0) + 1,
      driver_id: tournee.driver_id,
      vehicle_id: tournee.vehicle_id,
      scheduled_date: tournee.scheduled_date,
      status: mission.status === "Brouillon" ? "Affectee" : mission.status,
    })
    .eq("id", missionId)
    .eq("workspace", ws);
  if (error) throw new Error(`Supabase [attach mission]: ${error.message}`);

  await flashSuccess(`${mission.reference} rattachée à ${tournee.reference}.`);
  finalize(formData, `/missions/${missionId}`);
});

/** Monte ou descend une mission dans l'ordre de passage de sa tournée. */
export const moveMissionInTournee = guard(async function moveMissionInTournee(formData: FormData) {
  await requireBackOffice();
  const scope = await getScope();
  const ws = scope.workspace;
  const missionId = value(formData, "id") ?? "";
  const direction = oneOf(formData, "direction", ["up", "down"]);
  if (!(await findInScope("missions", missionId, ws, scope))) throw new Error("Hors de ton périmètre.");
  const s = supa();
  const { data: mission } = await s.from("missions").select("id, tournee_id, tournees(reference, status, billed_invoice_id)").eq("id", missionId).eq("workspace", ws).maybeSingle();
  const m = mission as { id: string; tournee_id: string | null; tournees?: { reference: string; status: string; billed_invoice_id: string | null } | null } | null;
  if (!m?.tournee_id) throw new Error("Mission sans tournée.");
  if (m.tournees?.billed_invoice_id || !["Planifiee", "En cours"].includes(m.tournees?.status ?? "")) {
    throw new Error("Tournée close ou facturée — ordre figé.");
  }

  const { data: rows } = await s.from("missions").select("id, stop_order, scheduled_time, reference").eq("workspace", ws).eq("tournee_id", m.tournee_id).neq("status", "Annulee");
  const ordered = ((rows ?? []) as { id: string; stop_order: number | null; scheduled_time: string | null; reference: string }[]).sort(sortByStopOrder);
  const index = ordered.findIndex((r) => r.id === missionId);
  const target = direction === "up" ? index - 1 : index + 1;
  if (index < 0 || target < 0 || target >= ordered.length) {
    finalize(formData, `/tournees/${m.tournee_id}`);
    return;
  }
  [ordered[index], ordered[target]] = [ordered[target], ordered[index]];
  // On renumérote toute la tournée : les ordres deviennent 1..n sans trou.
  for (const [i, row] of ordered.entries()) {
    if (row.stop_order !== i + 1) await s.from("missions").update({ stop_order: i + 1 }).eq("id", row.id).eq("workspace", ws);
  }
  finalize(formData, `/tournees/${m.tournee_id}`);
});

/* ── Tournées ────────────────────────────────────────────────────────────── */

/** Un véhicule hors service ou au contrôle technique expiré ne part pas en tournée. */
async function assertVehicleUsable(vehicleId: string | null) {
  if (!vehicleId) return;
  const ws = await getWorkspace();
  const { data: v } = await supa()
    .from("vehicles")
    .select("plate, status, next_inspection")
    .eq("id", vehicleId)
    .eq("workspace", ws)
    .maybeSingle();
  if (!v) throw new Error("Véhicule introuvable dans cet espace.");
  const ctExpired = Boolean(v.next_inspection && v.next_inspection < todayParis());
  if (ctExpired || v.status !== "Actif") {
    const why = [ctExpired ? "contrôle technique expiré" : null, v.status !== "Actif" ? "hors service" : null]
      .filter(Boolean)
      .join(" / ");
    throw new Error(`Véhicule ${v.plate} : ${why} — choisis un autre véhicule`);
  }
}

function tourneeReference(date: string) {
  return `T-${date.slice(2, 4)}${date.slice(5, 7)}-${randomUUID().slice(0, 6).toUpperCase()}`;
}

export const createTournee = guard(async function createTournee(formData: FormData) {
  await requireBackOffice();
  const siteId = await inWorkspace("sites", value(formData, "site_id"));
  if (!siteId) throw new Error("Site introuvable dans ton périmètre.");
  const companyId = await siteCompany(siteId);
  const driverId = await requireInScope("employees", value(formData, "driver_id"), "Chauffeur");
  const vehicleId = await requireInScope("vehicles", value(formData, "vehicle_id"), "Véhicule");
  await assertVehicleUsable(vehicleId);
  const clientId = await requireInScope("clients", value(formData, "client_id"), "Client");
  const name = value(formData, "name");
  if (!name) throw new Error("Nom de la tournée manquant.");
  const date = isoDate(formData, "scheduled_date") ?? todayParis();
  const hours = numberValue(formData, "hours_estimated", -1);
  const reference = value(formData, "reference") ?? tourneeReference(date);

  // Conflit vérifié AVANT d'écrire : un chauffeur ou un camion déjà pris ce
  // jour-là (ou un chauffeur absent) bloque la création, avec la cause.
  const conflicts = await findConflictsForCandidate({ scheduled_date: date, driver_id: driverId, vehicle_id: vehicleId });
  if (conflicts.length > 0) throw new Error(`Impossible de créer la tournée : ${describeConflicts(conflicts)}.`);

  const scope = await getScope();
  assertInScope(scope, { company_id: companyId, site_id: siteId });
  const { error } = await supa().from("tournees").insert({
    id: randomUUID(),
    workspace: scope.workspace,
    company_id: companyId,
    site_id: siteId,
    reference,
    name,
    scheduled_date: date,
    status: "Planifiee",
    driver_id: driverId,
    vehicle_id: vehicleId,
    client_id: clientId,
    billing_mode: oneOf(formData, "billing_mode", ["forfait", "missions"], "forfait"),
    km_estimated: money(formData, "km_estimated"),
    hours_estimated: hours >= 0 ? Math.min(24, hours) : 7,
    revenue_flat: money(formData, "revenue_flat"),
    revenue_km_rate: money(formData, "revenue_km_rate"),
    toll_cost: money(formData, "toll_cost"),
    notes: value(formData, "notes"),
  });
  // Deux créations simultanées avec le même chauffeur : la base tranche.
  if (isUniqueViolation(error)) throw new Error(bookingConflictMessage(error, date));
  if (error) throw new Error(`Supabase [insert tournees]: ${error.message}`);

  await flashSuccess(`${reference} planifiée.`);
  finalize(formData, "/tournees");
});

/**
 * Changement de statut d'une tournée (back-office). Terminer sans état des
 * lieux de retour exige « forcer » + une remarque ; annuler exige un motif.
 */
export const updateTourneeStatus = guard(async function updateTourneeStatus(formData: FormData) {
  await requireBackOffice();
  const scope = await getScope();
  const status = value(formData, "status") ?? "";
  if (!TOURNEE_STATUSES.includes(status as TourneeStatus)) throw new Error("Statut invalide.");
  const id = value(formData, "id") ?? "";
  if (!(await findInScope("tournees", id, scope.workspace, scope))) throw new Error("Tournée introuvable dans cet espace.");

  // Cascade missions + temps de conduite : logique partagée avec le portail
  // chauffeur. Côté back-office, des livraisons ouvertes n'empêchent pas de
  // terminer — on prévient seulement.
  const { reference, warning } = await applyTourneeStatus(supa(), scope.workspace, id, status as TourneeStatus, {
    strict: false,
    force: checked(formData, "force"),
    forceNote: value(formData, "force_note"),
    cancelReason: value(formData, "cancel_reason"),
  });
  await logAudit("tournee_status", "tournees", id, `${reference} → ${status}${checked(formData, "force") ? " (forcé)" : ""}`);
  if (warning) await setFlash({ kind: "warning", message: warning });
  else await flashSuccess(`${reference} : ${status}.`);

  finalize(formData, `/tournees/${id}`);
});

/** Tournée existante, non facturée, dans le périmètre — ou erreur. */
async function editableTournee(id: string) {
  const scope = await getScope();
  if (!(await findInScope("tournees", id, scope.workspace, scope))) throw new Error("Tournée introuvable dans cet espace.");
  const { data: current } = await supa()
    .from("tournees")
    .select("id, reference, status, scheduled_date, driver_id, vehicle_id, billed_invoice_id")
    .eq("id", id)
    .eq("workspace", scope.workspace)
    .maybeSingle();
  if (!current) throw new Error("Tournée introuvable dans cet espace.");
  if (current.billed_invoice_id) throw new Error("Tournée déjà facturée — annule d'abord la facture pour la modifier.");
  return { scope, current };
}

/**
 * Modification d'une tournée existante (client, estimation, tarifs, mode de
 * facturation, coûts, sous-traitant, notes). Chauffeur/véhicule passent par
 * assignTournee, la date par rescheduleTournee. Refusée si facturée.
 */
export const updateTournee = guard(async function updateTournee(formData: FormData) {
  await requireBackOffice();
  const id = value(formData, "id") ?? "";
  const { scope, current } = await editableTournee(id);

  const hours = numberValue(formData, "hours_estimated", -1);
  const { error } = await supa()
    .from("tournees")
    .update({
      client_id: await requireInScope("clients", value(formData, "client_id"), "Client"),
      contractor_id: await requireInScope("contractors", value(formData, "contractor_id"), "Sous-traitant"),
      billing_mode: oneOf(formData, "billing_mode", ["forfait", "missions"], "forfait"),
      km_estimated: money(formData, "km_estimated"),
      hours_estimated: hours >= 0 ? Math.min(24, hours) : 7,
      revenue_flat: money(formData, "revenue_flat"),
      revenue_km_rate: money(formData, "revenue_km_rate"),
      surcharge_fuel: money(formData, "surcharge_fuel"),
      other_revenue: money(formData, "other_revenue"),
      toll_cost: money(formData, "toll_cost"),
      subcontractor_cost: money(formData, "subcontractor_cost"),
      misc_cost: money(formData, "misc_cost"),
      notes: value(formData, "notes"),
    })
    .eq("id", id)
    .eq("workspace", scope.workspace);
  if (error) throw new Error(`Supabase [update tournée]: ${error.message}`);

  await logAudit("update_tournee", "tournees", id, current.reference);
  await flashSuccess(`${current.reference} mise à jour.`);
  finalize(formData, `/tournees/${id}`);
});

/**
 * Changement de date d'une tournée planifiée : refusé si le chauffeur ou le
 * véhicule est déjà pris (ou absent) ce jour-là. Les missions suivent.
 */
export const rescheduleTournee = guard(async function rescheduleTournee(formData: FormData) {
  await requireBackOffice();
  const id = value(formData, "id") ?? "";
  const { scope, current } = await editableTournee(id);
  if (current.status !== "Planifiee") throw new Error(`${current.reference} n'est plus planifiée — sa date est figée.`);
  const date = isoDate(formData, "scheduled_date");
  if (!date) throw new Error("Nouvelle date manquante.");
  if (date === current.scheduled_date) throw new Error("La tournée est déjà à cette date.");

  const conflicts = await findConflictsForCandidate({ scheduled_date: date, driver_id: current.driver_id, vehicle_id: current.vehicle_id, excludeTourneeId: id });
  if (conflicts.length > 0) throw new Error(`Changement de date refusé : ${describeConflicts(conflicts)}.`);

  const s = supa();
  const { error } = await s.from("tournees").update({ scheduled_date: date }).eq("id", id).eq("workspace", scope.workspace).eq("status", "Planifiee");
  if (isUniqueViolation(error)) throw new Error(bookingConflictMessage(error, date));
  if (error) throw new Error(`Supabase [reschedule]: ${error.message}`);
  await s.from("missions").update({ scheduled_date: date }).eq("workspace", scope.workspace).eq("tournee_id", id).not("status", "in", '("Livree","Echec","Annulee")');

  await logAudit("reschedule_tournee", "tournees", id, `${current.reference} : ${current.scheduled_date} → ${date}`);
  await flashSuccess(`${current.reference} déplacée au ${date}.`);
  finalize(formData, `/tournees/${id}`);
});

/**
 * (Ré)affectation du chauffeur et du véhicule d'une tournée existante — depuis
 * la vue par chauffeur du planning ou la fiche tournée. Refusée si la tournée
 * est facturée ou close, ou si la ressource est déjà prise ce jour-là. Les
 * missions rattachées suivent (elles héritent de l'affectation).
 */
export const assignTournee = guard(async function assignTournee(formData: FormData) {
  await requireBackOffice();
  const id = value(formData, "tournee_id") ?? "";
  // Tournée, chauffeur et véhicule doivent tous être dans le périmètre.
  const { scope, current } = await editableTournee(id);
  const ws = scope.workspace;
  const driverId = await requireInScope("employees", value(formData, "driver_id"), "Chauffeur");
  const vehicleId = await requireInScope("vehicles", value(formData, "vehicle_id"), "Véhicule");
  await assertVehicleUsable(vehicleId);
  if (current.status === "Terminee" || current.status === "Annulee") {
    throw new Error("Tournée terminée ou annulée — plus d'affectation possible.");
  }

  const conflicts = await findConflictsForCandidate({
    scheduled_date: current.scheduled_date,
    driver_id: driverId,
    vehicle_id: vehicleId,
    excludeTourneeId: id,
  });
  if (conflicts.length > 0) throw new Error(`Affectation refusée : ${describeConflicts(conflicts)}.`);

  const s = supa();
  const { error } = await s
    .from("tournees")
    .update({ driver_id: driverId, vehicle_id: vehicleId })
    .eq("id", id)
    .eq("workspace", ws);
  if (isUniqueViolation(error)) throw new Error(bookingConflictMessage(error, current.scheduled_date));
  if (error) throw new Error(`Supabase [assign tournée]: ${error.message}`);

  // Les missions de la tournée héritent de la nouvelle affectation.
  await s
    .from("missions")
    .update({ driver_id: driverId, vehicle_id: vehicleId })
    .eq("workspace", ws)
    .eq("tournee_id", id);

  await logAudit("assign_tournee", "tournees", id, `${current.reference} → chauffeur ${driverId ?? "aucun"} · véhicule ${vehicleId ?? "aucun"}`);
  await flashSuccess(`${current.reference} affectée.`);
  finalize(formData, "/planning");
});

/* ── Flotte : véhicules, coûts, maintenance ──────────────────────────────── */

const VEHICLE_STATUSES = ["Actif", "Maintenance", "Immobilise", "Sorti"] as const;

/** Année de mise en circulation plausible, ou null. */
function vehicleYear(formData: FormData): number | null {
  const raw = value(formData, "year");
  if (!raw) return null;
  const year = Math.round(numberValue(formData, "year", 0));
  const max = Number(todayParis().slice(0, 4)) + 1;
  if (year < 1980 || year > max) throw new Error(`Année invalide (entre 1980 et ${max}).`);
  return year;
}

/** Part carburant (0..100 %) du coût kilométrique, ou undefined si absente du formulaire. */
function fuelSharePct(formData: FormData): number | undefined {
  if (value(formData, "fuel_share_pct") === null) return undefined;
  return Math.min(100, money(formData, "fuel_share_pct"));
}

export const createVehicle = guard(async function createVehicle(formData: FormData) {
  await requireBackOffice();
  const siteId = await inWorkspace("sites", value(formData, "site_id"));
  if (!siteId) throw new Error("Site introuvable dans ton périmètre.");
  const companyId = await siteCompany(siteId);

  await insert("vehicles", {
    id: randomUUID(),
    company_id: companyId,
    site_id: siteId,
    plate: normalizePlate(value(formData, "plate")),
    brand: value(formData, "brand") ?? "Non renseigné",
    model: value(formData, "model") ?? "",
    status: oneOf(formData, "status", VEHICLE_STATUSES, "Actif"),
    mileage: Math.round(money(formData, "mileage")),
    next_inspection: isoDate(formData, "next_inspection"),
    insurance_due_date: isoDate(formData, "insurance_due_date"),
    fuel_type: value(formData, "fuel_type"),
    year: vehicleYear(formData),
    monthly_cost: money(formData, "monthly_cost"),
    cost_per_km: money(formData, "cost_per_km"),
    fuel_share_pct: fuelSharePct(formData) ?? 60,
  });

  finalize(formData, "/vehicules");
});

/**
 * Coûts, statut, kilométrage et échéances d'un véhicule. Un véhicule qui
 * passe « Sorti » ou « Immobilise » est retiré de ses tournées à venir et
 * de leurs missions (elles restent à réaffecter).
 */
export const saveVehicleCosts = guard(async function saveVehicleCosts(formData: FormData) {
  await requireBackOffice();
  const scope = await getScope();
  const ws = scope.workspace;
  const id = value(formData, "id") ?? "";
  if (!(await findInScope("vehicles", id, ws, scope))) throw new Error("Hors de ton périmètre.");
  const s = supa();
  const { data: vehicle } = await s.from("vehicles").select("plate, status, mileage").eq("id", id).eq("workspace", ws).maybeSingle();
  if (!vehicle) throw new Error("Véhicule introuvable dans cet espace.");

  const status = oneOf(formData, "status", VEHICLE_STATUSES, vehicle.status);
  const patch: Record<string, unknown> = {
    monthly_cost: money(formData, "monthly_cost"),
    cost_per_km: money(formData, "cost_per_km"),
    status,
  };
  const share = fuelSharePct(formData);
  if (share !== undefined) patch.fuel_share_pct = share;
  // Kilométrage : vide = inchangé (jamais écrasé par 0) ; un recul du compteur
  // demande une confirmation explicite (erreur de saisie le plus souvent).
  const mileage = intValue(formData, "mileage");
  if (mileage !== null) {
    if (mileage < (vehicle.mileage ?? 0) && !checked(formData, "confirm_mileage")) {
      throw new Error(`Kilométrage ${mileage} inférieur au compteur actuel (${vehicle.mileage}) — coche « confirmer » si c'est voulu.`);
    }
    patch.mileage = mileage;
  }
  // Échéances réglementaires : mises à jour seulement si renseignées.
  const nextInspection = isoDate(formData, "next_inspection");
  const insuranceDue = isoDate(formData, "insurance_due_date");
  if (nextInspection) patch.next_inspection = nextInspection;
  if (insuranceDue) patch.insurance_due_date = insuranceDue;

  const { error } = await s.from("vehicles").update(patch).eq("id", id).eq("workspace", ws);
  if (error) throw new Error(`Supabase [vehicle costs]: ${error.message}`);

  let released = 0;
  if ((status === "Sorti" || status === "Immobilise") && vehicle.status !== status) {
    const { data: tours } = await s.from("tournees").select("id").eq("workspace", ws).eq("vehicle_id", id).in("status", ["Planifiee", "En cours"]);
    const tourIds = (tours ?? []).map((t) => t.id as string);
    released = tourIds.length;
    if (tourIds.length > 0) await s.from("tournees").update({ vehicle_id: null }).eq("workspace", ws).in("id", tourIds);
    await s.from("missions").update({ vehicle_id: null }).eq("workspace", ws).eq("vehicle_id", id).not("status", "in", '("Livree","Echec","Annulee")');
  }

  await logAudit("vehicle_update", "vehicles", id, `${vehicle.plate} → ${status}${released ? ` · ${released} tournée(s) sans véhicule` : ""}`);
  if (released > 0) {
    await setFlash({ kind: "warning", message: `${vehicle.plate} : ${status}. ${released} tournée(s) à venir sans véhicule — à réaffecter.` });
  } else {
    await flashSuccess(`${vehicle.plate} mis à jour.`);
  }
  finalize(formData, "/vehicules");
});

/** Échéances CT / assurance (et kilométrage) d'un véhicule, sans toucher aux coûts. */
export const updateVehicleDeadlines = guard(async function updateVehicleDeadlines(formData: FormData) {
  await requireBackOffice();
  const ws = await getWorkspace();
  const vehicleId = await inWorkspace("vehicles", value(formData, "id"));
  if (!vehicleId) throw new Error("Véhicule introuvable dans cet espace.");

  const patch: Record<string, unknown> = {};
  const nextInspection = isoDate(formData, "next_inspection");
  const insuranceDue = isoDate(formData, "insurance_due_date");
  const mileage = intValue(formData, "mileage");
  if (nextInspection) patch.next_inspection = nextInspection;
  if (insuranceDue) patch.insurance_due_date = insuranceDue;
  if (mileage !== null) patch.mileage = mileage;
  if (Object.keys(patch).length === 0) throw new Error("Renseigne au moins une échéance.");

  const { error } = await supa().from("vehicles").update(patch).eq("id", vehicleId).eq("workspace", ws);
  if (error) throw new Error(`Supabase [vehicle deadlines]: ${error.message}`);

  finalize(formData, "/vehicules");
});

export const createMaintenance = guard(async function createMaintenance(formData: FormData) {
  await requireBackOffice();
  const vehicleId = await inWorkspace("vehicles", value(formData, "vehicle_id"));
  if (!vehicleId) throw new Error("Véhicule introuvable dans cet espace.");

  const type = value(formData, "type") ?? "Autre";
  const nextDate = isoDate(formData, "next_date");
  const km = intValue(formData, "mileage");

  await insert("maintenance_records", {
    id: randomUUID(),
    vehicle_id: vehicleId,
    type,
    date: isoDate(formData, "date") ?? todayParis(),
    cost: money(formData, "cost"),
    mileage: km || null,
    provider: value(formData, "provider"),
    next_date: nextDate,
    notes: value(formData, "notes"),
  });

  const ws = await getWorkspace();
  // Un contrôle technique saisi avec sa prochaine échéance met à jour le véhicule.
  if (type === "Controle technique" && nextDate) {
    await supa().from("vehicles").update({ next_inspection: nextDate }).eq("id", vehicleId).eq("workspace", ws);
  }

  // Le kilométrage saisi met à jour le véhicule s'il est plus récent.
  if (km && km > 0) {
    await supa().from("vehicles").update({ mileage: km }).eq("id", vehicleId).eq("workspace", ws).lt("mileage", km);
  }

  finalize(formData, "/vehicules");
});

/* ── Dossier salarié (bucket privé) ──────────────────────────────────────── */

export const uploadEmployeeDocument = guard(async function uploadEmployeeDocument(formData: FormData) {
  await requireBackOffice();
  const ws = await getWorkspace();
  const employeeId = await inWorkspace("employees", value(formData, "employee_id"));
  if (!employeeId) throw new Error("Salarié introuvable dans cet espace.");

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) throw new Error("Fichier manquant.");
  if (file.size > 10 * 1024 * 1024) throw new Error("Fichier trop lourd (10 Mo max).");
  const ALLOWED = ["image/jpeg", "image/png", "image/webp", "image/heic", "application/pdf"];
  if (!ALLOWED.includes(file.type)) throw new Error("Format accepté : JPEG, PNG, WEBP, HEIC ou PDF.");
  // Validé AVANT l'envoi du fichier : une date fausse ne laisse pas un orphelin dans le bucket.
  const expiresOn = isoDate(formData, "expires_on");

  const docId = randomUUID();
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80);
  const path = `${ws}/${employeeId}/${docId}-${safeName}`;

  const buffer = Buffer.from(await file.arrayBuffer());
  const { error: uploadError } = await supa()
    .storage.from("employee-docs")
    .upload(path, buffer, { contentType: file.type });
  if (uploadError) throw new Error(`Stockage: ${uploadError.message}`);

  await insert("employee_documents", {
    id: docId,
    employee_id: employeeId,
    category: value(formData, "category") ?? "Autre",
    file_path: path,
    file_name: safeName,
    expires_on: expiresOn,
    notes: value(formData, "notes"),
  });

  finalize(formData, "/social/dossiers");
});

export const deleteEmployeeDocument = guard(async function deleteEmployeeDocument(formData: FormData) {
  await requireBackOffice();
  const scope = await getScope();
  const ws = scope.workspace;
  const id = value(formData, "id") ?? "";

  const { data: doc } = await supa()
    .from("employee_documents")
    .select("file_path, employee_id")
    .eq("id", id)
    .eq("workspace", ws)
    .maybeSingle();
  if (!doc) throw new Error("Document introuvable.");
  // La table ne porte pas de société : le périmètre passe par le salarié.
  if (!(await findInScope("employees", doc.employee_id, ws, scope))) throw new Error("Hors de ton périmètre.");

  await supa().storage.from("employee-docs").remove([doc.file_path]);
  const { error } = await supa().from("employee_documents").delete().eq("id", id).eq("workspace", ws);
  if (error) throw new Error(`Supabase [delete doc]: ${error.message}`);

  await logAudit("delete_employee_document", "employee_documents", id, undefined);
  finalize(formData, "/social/dossiers");
});

/* ── Grille tarifaire ────────────────────────────────────────────────────── */

export const savePricingProfile = guard(async function savePricingProfile(formData: FormData) {
  await requireFinance();
  const scope = await getScope();
  const ws = scope.workspace;
  const companyId = value(formData, "company_id");
  if (!companyId) throw new Error("Société manquante.");
  // Un gérant de société ne modifie que SA grille (l'id vient du navigateur).
  assertInScope(scope, { company_id: companyId, site_id: null });

  const row = {
    workspace: ws,
    company_id: companyId,
    base_fee: money(formData, "base_fee"),
    per_km: money(formData, "per_km"),
    adr_surcharge_pct: money(formData, "adr_surcharge_pct"),
    urgent_multiplier: Math.max(1, numberValue(formData, "urgent_multiplier", 1)),
    fuel_reference_price: money(formData, "fuel_reference_price", 1.6),
    fuel_current_price: money(formData, "fuel_current_price", 1.6),
    fuel_step_pct: money(formData, "fuel_step_pct", 0.5),
  };

  const s = supa();
  const { data: existing } = await s
    .from("pricing_profiles")
    .select("id")
    .eq("workspace", ws)
    .eq("company_id", companyId)
    .maybeSingle();

  const { error } = existing
    ? await s.from("pricing_profiles").update(row).eq("id", existing.id).eq("workspace", ws)
    : await s.from("pricing_profiles").insert({ id: randomUUID(), ...row });
  if (error) throw new Error(`Supabase [pricing]: ${error.message}`);

  await logAudit("pricing_profile", "pricing_profiles", existing?.id ?? companyId, companyId);
  finalize(formData, "/tarifs");
});

/* ── Planning : tournées récurrentes ─────────────────────────────────────── */

export const createRecurringTournees = guard(async function createRecurringTournees(formData: FormData) {
  await requireBackOffice();
  const scope = await getScope();
  const ws = scope.workspace;
  const siteId = await inWorkspace("sites", value(formData, "site_id"));
  if (!siteId) throw new Error("Site introuvable dans ton périmètre.");
  const companyId = await siteCompany(siteId);
  const driverId = await requireInScope("employees", value(formData, "driver_id"), "Chauffeur");
  const vehicleId = await requireInScope("vehicles", value(formData, "vehicle_id"), "Véhicule");
  await assertVehicleUsable(vehicleId);
  const clientId = await requireInScope("clients", value(formData, "client_id"), "Client");
  const name = value(formData, "name");
  if (!name) throw new Error("Nom de la tournée manquant.");

  const startDate = isoDate(formData, "scheduled_date") ?? todayParis();
  const type = oneOf(formData, "recurrence_type", ["quotidien", "hebdomadaire", "mensuel"], "hebdomadaire") as "quotidien" | "hebdomadaire" | "mensuel";
  const count = Math.max(1, Math.min(120, Math.round(numberValue(formData, "occurrences", 1))));
  const skipWeekends = Boolean(value(formData, "skip_weekends"));
  const groupId = randomUUID();
  // Jour d'ancrage mensuel = jour de départ (31 → 28/02 → 31/03), voir recurrenceDates.
  const dates = recurrenceDates(startDate, type, count, skipWeekends);
  const hours = numberValue(formData, "hours_estimated", -1);
  assertInScope(scope, { company_id: companyId, site_id: siteId });

  const rows = dates.map((date, index) => ({
    id: randomUUID(),
    workspace: ws,
    company_id: companyId,
    site_id: siteId,
    reference: tourneeReference(date),
    name: dates.length > 1 ? `${name} (${index + 1}/${dates.length})` : name,
    scheduled_date: date,
    status: "Planifiee",
    driver_id: driverId,
    vehicle_id: vehicleId,
    client_id: clientId,
    recurrence_group_id: dates.length > 1 ? groupId : null,
    billing_mode: oneOf(formData, "billing_mode", ["forfait", "missions"], "forfait"),
    km_estimated: money(formData, "km_estimated"),
    hours_estimated: hours >= 0 ? Math.min(24, hours) : 7,
    revenue_flat: money(formData, "revenue_flat"),
    revenue_km_rate: money(formData, "revenue_km_rate"),
    toll_cost: money(formData, "toll_cost"),
    notes: value(formData, "notes"),
  }));

  if (rows.length === 0) throw new Error("Aucune date générée — vérifie la date de départ et la récurrence.");

  // Les dates où le chauffeur ou le camion est déjà pris (ou le chauffeur
  // absent) sont SAUTÉES, pas écrites en doublon : on crée ce qui est possible
  // et on annonce le reste. Insertion ligne par ligne : si la base refuse une
  // date (double réservation simultanée), seule cette date est sautée.
  const kept: string[] = [];
  const skipped: string[] = [];
  for (const row of rows) {
    const conflicts = await findConflictsForCandidate({ scheduled_date: row.scheduled_date, driver_id: driverId, vehicle_id: vehicleId });
    if (conflicts.length > 0) {
      skipped.push(`${row.scheduled_date} (${describeConflicts(conflicts.slice(0, 1))})`);
      continue;
    }
    const { error } = await supa().from("tournees").insert(row);
    if (isUniqueViolation(error)) {
      skipped.push(`${row.scheduled_date} (${bookingConflictMessage(error, row.scheduled_date)})`);
      continue;
    }
    if (error) throw new Error(`Supabase [tournées récurrentes]: ${error.message}`);
    kept.push(row.scheduled_date);
  }
  if (kept.length === 0) throw new Error(`Aucune tournée créée : toutes les dates sont en conflit — ${skipped.slice(0, 3).join(", ")}.`);

  await logAudit("create_tournees_recurrentes", "tournees", groupId, `${kept.length} tournées du ${kept[0]} au ${kept[kept.length - 1]}${skipped.length ? ` · ${skipped.length} date(s) sautée(s) pour conflit` : ""}`);
  if (skipped.length > 0) {
    await setFlash({ kind: "warning", message: `${kept.length} tournée(s) créée(s). ${skipped.length} date(s) sautée(s) pour conflit : ${skipped.slice(0, 3).join(", ")}${skipped.length > 3 ? "…" : ""}` });
  } else {
    await flashSuccess(`${kept.length} tournée(s) planifiée(s).`);
  }
  finalize(formData, "/planning");
});

/* ── Comptes chauffeurs (portail mobile) ─────────────────────────────────── */

export const createDriverAccount = guard(async function createDriverAccount(formData: FormData) {
  await requireGroupAdmin();
  const ws = await getWorkspace();
  const employeeId = await inWorkspace("employees", value(formData, "employee_id"));
  if (!employeeId) throw new Error("Salarié introuvable dans cet espace.");

  // Toutes les vérifications AVANT la première écriture (compte Auth).
  const email = (value(formData, "email") ?? "").toLowerCase();
  const password = value(formData, "password") ?? "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 8) throw new Error("Email valide requis et mot de passe d'au moins 8 caractères.");

  const { data: target } = await supa()
    .from("employees")
    .select("auth_user_id, status, role")
    .eq("id", employeeId)
    .eq("workspace", ws)
    .maybeSingle();
  if (!target) throw new Error("Salarié introuvable dans cet espace.");
  if (target.auth_user_id) throw new Error("Ce salarié a déjà un compte — révoque-le d'abord pour en créer un autre.");
  if (target.status === "Sorti") throw new Error("Salarié sorti : pas de compte mobile.");
  if (!["Chauffeur livreur", "Chef d'equipe"].includes(target.role)) {
    throw new Error("Le portail mobile est réservé aux chauffeurs et chefs d'équipe.");
  }

  const admin = supa();
  const { data: created, error: authError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    // Rôle et espace dans app_metadata : forcés côté serveur, le chauffeur ne
    // peut pas les modifier depuis son navigateur (contrairement à user_metadata).
    app_metadata: { app_role: "chauffeur", workspace: ws },
    user_metadata: { full_name: value(formData, "full_name") ?? email },
  });
  if (authError) throw new Error(`Compte: ${authError.message}`);

  const { error } = await admin
    .from("employees")
    .update({ auth_user_id: created.user.id, email })
    .eq("id", employeeId)
    .eq("workspace", ws)
    .is("auth_user_id", null);
  if (error) {
    // Pas de compte Auth orphelin : on défait ce qu'on vient de créer.
    await admin.auth.admin.deleteUser(created.user.id);
    throw new Error(`Liaison salarié: ${error.message}`);
  }

  await logAudit("create_driver_account", "employees", employeeId, undefined);
  finalize(formData, "/social/comptes");
});

export const revokeDriverAccount = guard(async function revokeDriverAccount(formData: FormData) {
  await requireGroupAdmin();
  const ws = await getWorkspace();
  const employeeId = value(formData, "employee_id") ?? "";

  const admin = supa();
  const { data: employee } = await admin
    .from("employees")
    .select("auth_user_id")
    .eq("id", employeeId)
    .eq("workspace", ws)
    .maybeSingle();
  if (!employee?.auth_user_id) throw new Error("Aucun compte lié à ce salarié.");

  await admin.auth.admin.deleteUser(employee.auth_user_id);
  await admin.from("employees").update({ auth_user_id: null }).eq("id", employeeId).eq("workspace", ws);

  await logAudit("revoke_driver_account", "employees", employeeId, undefined);
  finalize(formData, "/social/comptes");
});

/**
 * Envoie au chauffeur un lien pour redéfinir son mot de passe — le même
 * chemin que « mot de passe oublié », déclenché par l'exploitant. Évite de
 * passer par la console Supabase, et ne montre jamais le mot de passe à
 * personne.
 */
export const sendDriverResetLink = guard(async function sendDriverResetLink(formData: FormData) {
  await requireBackOffice();
  const scope = await getScope();
  const ws = scope.workspace;
  const employeeId = value(formData, "employee_id") ?? "";
  // Pas de lien de réinitialisation pour un salarié hors périmètre.
  if (!(await findInScope("employees", employeeId, ws, scope))) throw new Error("Hors de ton périmètre.");

  const admin = supa();
  const { data: employee } = await admin
    .from("employees")
    .select("auth_user_id")
    .eq("id", employeeId)
    .eq("workspace", ws)
    .maybeSingle();
  if (!employee?.auth_user_id) throw new Error("Aucun compte lié à ce salarié.");

  const { data: authUser } = await admin.auth.admin.getUserById(employee.auth_user_id);
  const email = authUser?.user?.email;
  if (!email) throw new Error("Ce compte n'a pas d'adresse email.");

  const h = await headers();
  const origin =
    process.env.NEXT_PUBLIC_SITE_URL ??
    h.get("origin") ??
    `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000"}`;

  const { error } = await admin.auth.resetPasswordForEmail(email, {
    redirectTo: `${origin}/auth/callback?next=/auth/reset-password`,
  });
  if (error) throw new Error(`Envoi impossible : ${error.message}`);

  await logAudit("driver_reset_link", "employees", employeeId, "Lien de réinitialisation envoyé");
  await flashSuccess(`Lien envoyé à ${email} — valable une heure.`);
  finalize(formData, "/social/comptes");
});

/**
 * Changement d'état d'un salarié. « Sorti » retire le salarié des tournées et
 * de la paie à venir, révoque son accès mobile, mais garde tout l'historique
 * (obligation légale). C'est le préalable à l'anonymisation RGPD.
 */
export const updateEmployeeStatus = guard(async function updateEmployeeStatus(formData: FormData) {
  await requireBackOffice();
  const scope = await getScope();
  const ws = scope.workspace;
  const employeeId = value(formData, "employee_id") ?? "";
  const status = oneOf(formData, "status", ["Actif", "Absence", "Sorti"]);
  // Sortir un salarié (et couper son accès) reste limité au périmètre du compte.
  if (!(await findInScope("employees", employeeId, ws, scope))) throw new Error("Hors de ton périmètre.");

  const admin = supa();
  const { data: emp, error } = await admin
    .from("employees")
    .update({ status })
    .eq("id", employeeId)
    .eq("workspace", ws)
    .select("id, first_name, last_name, auth_user_id")
    .maybeSingle();
  if (error) throw new Error(`Supabase [employee status]: ${error.message}`);
  if (!emp) throw new Error("Salarié introuvable dans cet espace.");

  let toReassign = 0;
  if (status === "Sorti") {
    if (emp.auth_user_id) {
      // Un salarié parti ne garde pas de porte d'entrée dans l'app.
      await admin.auth.admin.deleteUser(emp.auth_user_id);
      await admin.from("employees").update({ auth_user_id: null }).eq("id", employeeId).eq("workspace", ws);
    }

    // Ses tournées à venir / en cours repassent « Non affecté », missions comprises.
    const { data: tours } = await admin
      .from("tournees")
      .select("id")
      .eq("workspace", ws)
      .eq("driver_id", employeeId)
      .in("status", ["Planifiee", "En cours"]);
    const tourIds = (tours ?? []).map((t) => t.id as string);
    toReassign = tourIds.length;
    if (tourIds.length > 0) {
      await admin.from("tournees").update({ driver_id: null }).eq("workspace", ws).in("id", tourIds);
      await admin
        .from("missions")
        .update({ driver_id: null })
        .eq("workspace", ws)
        .in("tournee_id", tourIds)
        .not("status", "in", '("Livree","Echec")');
    }
    await admin
      .from("missions")
      .update({ driver_id: null })
      .eq("workspace", ws)
      .eq("driver_id", employeeId)
      .not("status", "in", '("Livree","Echec")');

    // Plus de bloc d'activité ouvert pour un chauffeur parti.
    await admin
      .from("driver_activities")
      .update({ ended_at: new Date().toISOString() })
      .eq("workspace", ws)
      .eq("employee_id", employeeId)
      .is("ended_at", null);
  }

  // Journal sans identité : l'entity_id suffit à retrouver le salarié.
  await logAudit("employee_status", "employees", employeeId, `→ ${status}${toReassign ? ` · ${toReassign} tournée(s) désaffectée(s)` : ""}`);
  if (toReassign > 0) {
    await setFlash({ kind: "warning", message: `${emp.first_name} ${emp.last_name} : ${status}. ${toReassign} tournée(s) à réaffecter.` });
  } else {
    await flashSuccess(`${emp.first_name} ${emp.last_name} : ${status}.`);
  }
  finalize(formData, "/social");
});

/**
 * Anonymisation RGPD d'un salarié SORTI : identité pseudonymisée, contacts et
 * positions GPS effacés. Irréversible. Les tournées et la paie restent
 * rattachées à « Salarié anonymisé » — la loi impose de les conserver.
 */
export const anonymizeEmployee = guard(async function anonymizeEmployee(formData: FormData) {
  await requireGroupAdmin();
  const ws = await getWorkspace();
  const employeeId = value(formData, "employee_id") ?? "";
  if (value(formData, "confirm") !== "ANONYMISER") {
    throw new Error("Tape ANONYMISER dans le champ de confirmation pour valider — l'opération est irréversible.");
  }

  const admin = supa();
  const { data: emp } = await admin
    .from("employees")
    .select("id, status")
    .eq("id", employeeId)
    .eq("workspace", ws)
    .maybeSingle();
  if (!emp) throw new Error("Salarié introuvable dans cet espace.");
  if (emp.status !== "Sorti") throw new Error("Seul un salarié « Sorti » peut être anonymisé — change d'abord son état.");

  // Les fichiers du dossier (permis, contrat…) sont des données personnelles : supprimés du stockage.
  const { data: docs } = await admin.from("employee_documents").select("id, file_path").eq("workspace", ws).eq("employee_id", employeeId);
  const paths = (docs ?? []).map((d) => d.file_path).filter(Boolean);
  if (paths.length > 0) await admin.storage.from("employee-docs").remove(paths);
  await admin.from("employee_documents").delete().eq("workspace", ws).eq("employee_id", employeeId);

  const { data, error } = await admin.rpc("rgpd_anonymize_employee", { p_employee_id: employeeId, p_workspace: ws });
  if (error) throw new Error(`Anonymisation : ${error.message}`);

  // Jamais le nom dans le journal : ce serait recréer la donnée qu'on efface.
  await logAudit("rgpd_anonymize", "employees", employeeId, JSON.stringify(data));
  await flashSuccess("Salarié anonymisé. Son historique de tournées et de paie est conservé sans identité.");
  finalize(formData, "/social");
});

/* ── SUPPRESSION ──────────────────────────────────────────────────────────
 *
 * Trois principes, dans cet ordre :
 *
 *  1. On ne supprime JAMAIS ce qui a une valeur comptable ou réglementaire.
 *     Une facture émise, un avoir, une écriture issue d'une facture, un bloc
 *     de temps de conduite : ça se corrige, ça ne s'efface pas.
 *
 *  2. On supprime ce qui est une ERREUR DE SAISIE dont rien ne dépend.
 *     Un site créé par erreur, un doublon de véhicule, un brouillon de mission.
 *
 *  3. Quand quelque chose dépend de l'objet, on REFUSE en disant quoi, et on
 *     propose l'alternative (archiver, passer « Sorti », annuler).
 *
 * Le point 3 n'est pas cosmétique : la base est câblée en CASCADE. Supprimer
 * un site effacerait en chaîne ses salariés, ses véhicules et ses tournées
 * sans un mot. Les compteurs ci-dessous sont donc la seule protection réelle.
 */

/** Compte les lignes liées, en ne demandant que le nombre (head: true). */
async function countRefs(table: string, column: string, id: string, ws: string): Promise<number> {
  const { count, error } = await supa()
    .from(table)
    .select("id", { count: "exact", head: true })
    .eq(column, id)
    .eq("workspace", ws);
  if (error) throw new Error(`Supabase [count ${table}]: ${error.message}`);
  return count ?? 0;
}

/** Pour invoice_lines, seule table liée à ne pas porter de colonne workspace. */
async function countRefsNoWs(table: string, column: string, id: string): Promise<number> {
  const { count, error } = await supa()
    .from(table)
    .select("id", { count: "exact", head: true })
    .eq(column, id);
  if (error) throw new Error(`Supabase [count ${table}]: ${error.message}`);
  return count ?? 0;
}

/**
 * Construit le refus. `liens` = [libellé, nombre]. On nomme ce qui bloque
 * plutôt que d'afficher « suppression impossible » tout court.
 */
function refuseIfLinked(quoi: string, liens: [string, number][], alternative: string) {
  const bloquants = liens.filter(([, n]) => n > 0);
  if (bloquants.length === 0) return;
  const detail = bloquants.map(([l, n]) => `${n} ${l}${n > 1 ? "s" : ""}`).join(", ");
  throw new Error(`Suppression impossible : ${quoi} porte encore ${detail}. ${alternative}`);
}

/** Supprime une ligne et trace l'opération. */
async function hardDelete(table: string, id: string, ws: string, action: string, detail?: string) {
  const { error } = await supa().from(table).delete().eq("id", id).eq("workspace", ws);
  if (error) throw new Error(`Supabase [delete ${table}]: ${error.message}`);
  await logAudit(action, table, id, detail);
}

/* ── Site ─────────────────────────────────────────────────────────────────
 * Le plus dangereux : la base cascade vers salariés, véhicules, tournées et
 * sous-traitants. On exige un site entièrement vide.
 */
export const deleteSite = guard(async function deleteSite(formData: FormData) {
  await requireBackOffice();
  const scope = await getScope();
  const ws = scope.workspace;
  const id = value(formData, "id") ?? "";

  const site = await findInScope("sites", id, ws, scope);
  if (!site) throw new Error("Site introuvable ou hors de ton périmètre.");

  refuseIfLinked(
    "ce site",
    [
      ["salarié", await countRefs("employees", "site_id", id, ws)],
      ["véhicule", await countRefs("vehicles", "site_id", id, ws)],
      ["tournée", await countRefs("tournees", "site_id", id, ws)],
      ["mission", await countRefs("missions", "site_id", id, ws)],
      ["sous-traitant", await countRefs("contractors", "site_id", id, ws)],
    ],
    "Déplace ou supprime-les d'abord."
  );

  await hardDelete("sites", id, ws, "delete_site", value(formData, "name") ?? undefined);
  finalize(formData, "/sites");
});

/* ── Salarié ──────────────────────────────────────────────────────────────
 * Un salarié qui a roulé porte des blocs de conduite et des variables de
 * paie : ce sont des pièces réglementaires. On refuse et on oriente vers le
 * statut « Sorti », qui conserve l'historique.
 */
export const deleteEmployee = guard(async function deleteEmployee(formData: FormData) {
  await requireBackOffice();
  const scope = await getScope();
  const ws = scope.workspace;
  const id = value(formData, "id") ?? "";

  const emp = await findInScope("employees", id, ws, scope);
  if (!emp) throw new Error("Salarié introuvable ou hors de ton périmètre.");

  const { data: lie } = await supa().from("employees").select("auth_user_id").eq("id", id).maybeSingle();
  if (lie?.auth_user_id) {
    throw new Error("Suppression impossible : un compte de connexion est rattaché à ce salarié. Détache le compte dans « Comptes chauffeurs », ou passe-le en « Sorti ».");
  }

  refuseIfLinked(
    "ce salarié",
    [
      ["tournée", await countRefs("tournees", "driver_id", id, ws)],
      ["mission", await countRefs("missions", "driver_id", id, ws)],
      ["bloc de conduite", await countRefs("driver_activities", "employee_id", id, ws)],
      ["variable de paie", await countRefs("payroll_variables", "employee_id", id, ws)],
      ["pièce au dossier", await countRefs("employee_documents", "employee_id", id, ws)],
      ["absence", await countRefs("absences", "employee_id", id, ws)],
    ],
    "Passe-le plutôt en « Sorti » : l'historique est conservé et il disparaît des listes."
  );

  await hardDelete("employees", id, ws, "delete_employee", value(formData, "name") ?? undefined);
  finalize(formData, "/social");
});

/* ── Véhicule ─────────────────────────────────────────────────────────────
 * Le carnet d'entretien et les états des lieux sont la mémoire du camion.
 */
export const deleteVehicle = guard(async function deleteVehicle(formData: FormData) {
  await requireBackOffice();
  const scope = await getScope();
  const ws = scope.workspace;
  const id = value(formData, "id") ?? "";

  const veh = await findInScope("vehicles", id, ws, scope);
  if (!veh) throw new Error("Véhicule introuvable ou hors de ton périmètre.");

  refuseIfLinked(
    "ce véhicule",
    [
      ["tournée", await countRefs("tournees", "vehicle_id", id, ws)],
      ["mission", await countRefs("missions", "vehicle_id", id, ws)],
      ["intervention", await countRefs("maintenance_records", "vehicle_id", id, ws)],
      ["état des lieux", await countRefs("vehicle_checks", "vehicle_id", id, ws)],
      ["plein", await countRefs("fuel_entries", "vehicle_id", id, ws)],
    ],
    "Passe-le plutôt en « Vendu » ou « Immobilise » : la flotte garde sa mémoire."
  );

  await hardDelete("vehicles", id, ws, "delete_vehicle", value(formData, "plate") ?? undefined);
  finalize(formData, "/vehicules");
});

/* ── Client ───────────────────────────────────────────────────────────────
 * Une facture émise doit rester rattachée à son client : on refuse dès
 * qu'une facture existe, même annulée par avoir.
 */
export const deleteClient = guard(async function deleteClient(formData: FormData) {
  await requireBackOffice();
  const scope = await getScope();
  const ws = scope.workspace;
  const id = value(formData, "id") ?? "";

  const cli = await findInScope("clients", id, ws, scope);
  if (!cli) throw new Error("Client introuvable ou hors de ton périmètre.");

  refuseIfLinked(
    "ce client",
    [
      ["facture", await countRefs("invoices", "client_id", id, ws)],
      ["mission", await countRefs("missions", "client_id", id, ws)],
      ["tournée", await countRefs("tournees", "client_id", id, ws)],
    ],
    "Archive-le plutôt : il sort des listes de saisie et ses factures restent intactes."
  );

  await hardDelete("clients", id, ws, "delete_client", value(formData, "name") ?? undefined);
  finalize(formData, "/clients");
});

/* ── Sous-traitant ────────────────────────────────────────────────────────── */
export const deleteContractor = guard(async function deleteContractor(formData: FormData) {
  await requireBackOffice();
  const scope = await getScope();
  const ws = scope.workspace;
  const id = value(formData, "id") ?? "";

  const { data: ct } = await supa().from("contractors").select("id, site_id, name").eq("id", id).eq("workspace", ws).maybeSingle();
  if (!ct) throw new Error("Sous-traitant introuvable.");
  if (!(await findInScope("sites", ct.site_id, ws, scope))) throw new Error("Hors de ton périmètre.");

  refuseIfLinked(
    "ce sous-traitant",
    [
      ["tournée confiée", await countRefs("tournees", "contractor_id", id, ws)],
      ["attestation", await countRefs("contractor_attestations", "contractor_id", id, ws)],
      ["document", await countRefs("documents", "contractor_id", id, ws)],
    ],
    "Passe-le plutôt en « Inactif »."
  );

  await hardDelete("contractors", id, ws, "delete_contractor", ct.name);
  finalize(formData, "/sous-traitance");
});

/* ── Mission ──────────────────────────────────────────────────────────────
 * Une mission facturée porte une ligne de facture : l'effacer ferait mentir
 * la facture. Seuls un brouillon ou une mission annulée s'effacent.
 */
export const deleteMission = guard(async function deleteMission(formData: FormData) {
  await requireBackOffice();
  const scope = await getScope();
  const ws = scope.workspace;
  const id = value(formData, "id") ?? "";

  const { data: m } = await supa().from("missions").select("id, reference, status, company_id, site_id").eq("id", id).eq("workspace", ws).maybeSingle();
  if (!m) throw new Error("Mission introuvable.");
  assertInScope(scope, { company_id: m.company_id, site_id: m.site_id });

  if (!["Brouillon", "Annulee"].includes(m.status)) {
    throw new Error(`Suppression impossible : la mission ${m.reference} est « ${m.status} ». Annule-la d'abord — une livraison réalisée reste dans l'historique.`);
  }
  if ((await countRefsNoWs("invoice_lines", "mission_id", id)) > 0) {
    throw new Error(`Suppression impossible : la mission ${m.reference} figure sur une facture. Émets un avoir si la facture est fausse.`);
  }

  await hardDelete("missions", id, ws, "delete_mission", m.reference);
  finalize(formData, "/missions");
});

/* ── Tournée ──────────────────────────────────────────────────────────────
 * Même logique : une tournée réalisée ou facturée reste. On n'efface qu'une
 * tournée planifiée par erreur, vide de missions.
 */
export const deleteTournee = guard(async function deleteTournee(formData: FormData) {
  await requireBackOffice();
  const scope = await getScope();
  const ws = scope.workspace;
  const id = value(formData, "id") ?? "";

  const { data: t } = await supa()
    .from("tournees")
    .select("id, reference, status, company_id, site_id, billed_invoice_id")
    .eq("id", id).eq("workspace", ws).maybeSingle();
  if (!t) throw new Error("Tournée introuvable.");
  assertInScope(scope, { company_id: t.company_id, site_id: t.site_id });

  if (t.billed_invoice_id) {
    throw new Error(`Suppression impossible : la tournée ${t.reference} est facturée. Émets un avoir si la facture est fausse.`);
  }
  if (!["Planifiee", "Annulee"].includes(t.status)) {
    throw new Error(`Suppression impossible : la tournée ${t.reference} est « ${t.status} ». Annule-la d'abord — une journée réalisée reste dans l'historique.`);
  }

  refuseIfLinked(
    `la tournée ${t.reference}`,
    [
      ["mission rattachée", await countRefs("missions", "tournee_id", id, ws)],
      ["état des lieux", await countRefs("vehicle_checks", "tournee_id", id, ws)],
      ["plein", await countRefs("fuel_entries", "tournee_id", id, ws)],
    ],
    "Détache-les d'abord."
  );

  await hardDelete("tournees", id, ws, "delete_tournee", t.reference);
  finalize(formData, "/tournees");
});

/* ── Trésorerie ───────────────────────────────────────────────────────────
 * Un mouvement issu d'un encaissement de facture n'est pas une saisie : il
 * est le reflet d'une facture payée. On ne l'efface pas ici.
 */
export const deleteCashAccount = guard(async function deleteCashAccount(formData: FormData) {
  await requireFinance();
  const ws = await getWorkspace();
  const id = value(formData, "id") ?? "";

  const { data: acc } = await supa().from("cash_accounts").select("id, name").eq("id", id).eq("workspace", ws).maybeSingle();
  if (!acc) throw new Error("Compte introuvable.");

  refuseIfLinked(
    "ce compte",
    [
      ["mouvement", await countRefs("cash_transactions", "account_id", id, ws)],
      ["facture encaissée", await countRefs("invoices", "paid_account_id", id, ws)],
    ],
    "Un compte qui a servi ne s'efface pas : il porte l'historique bancaire."
  );

  await hardDelete("cash_accounts", id, ws, "delete_cash_account", acc.name);
  finalize(formData, "/tresorerie");
});

export const deleteCashTransaction = guard(async function deleteCashTransaction(formData: FormData) {
  await requireFinance();
  const ws = await getWorkspace();
  const id = value(formData, "id") ?? "";

  const { data: tx } = await supa().from("cash_transactions").select("id, label, source").eq("id", id).eq("workspace", ws).maybeSingle();
  if (!tx) throw new Error("Mouvement introuvable.");
  // « manual » = saisi ici ; « invoice » = reflet d'un encaissement de facture.
  if (tx.source && tx.source !== "manual") {
    throw new Error("Suppression impossible : ce mouvement vient d'un encaissement de facture. Passe par un avoir si la facture est fausse.");
  }

  await hardDelete("cash_transactions", id, ws, "delete_cash_transaction", tx.label);
  finalize(formData, "/tresorerie");
});

export const deleteCashForecast = guard(async function deleteCashForecast(formData: FormData) {
  await requireFinance();
  const ws = await getWorkspace();
  const id = value(formData, "id") ?? "";
  const { data: f } = await supa().from("cash_forecast").select("id, label").eq("id", id).eq("workspace", ws).maybeSingle();
  if (!f) throw new Error("Prévision introuvable.");
  await hardDelete("cash_forecast", id, ws, "delete_cash_forecast", f.label);
  finalize(formData, "/tresorerie");
});

/* ── Comptabilité ─────────────────────────────────────────────────────────
 * Une écriture née d'une facture appartient à la facture.
 */
export const deleteLedgerEntry = guard(async function deleteLedgerEntry(formData: FormData) {
  await requireFinance();
  const scope = await getScope();
  const ws = scope.workspace;
  const id = value(formData, "id") ?? "";

  const { data: e } = await supa().from("ledger_entries").select("id, label, source, status, company_id, site_id").eq("id", id).eq("workspace", ws).maybeSingle();
  if (!e) throw new Error("Écriture introuvable.");
  assertInScope(scope, { company_id: e.company_id, site_id: e.site_id });

  if (e.source) {
    throw new Error("Suppression impossible : cette écriture vient d'une facture. Elle disparaîtra d'elle-même si tu émets un avoir.");
  }
  if (e.status === "Paye") {
    throw new Error("Suppression impossible : cette écriture est déjà payée. Passe-la en « A classer » si c'est une erreur, ou saisis une écriture inverse.");
  }

  await hardDelete("ledger_entries", id, ws, "delete_ledger_entry", e.label);
  finalize(formData, "/comptabilite");
});

/* ── Petits objets sans dépendance ───────────────────────────────────────── */

export const deleteTask = guard(async function deleteTask(formData: FormData) {
  await requireBackOffice();
  const scope = await getScope();
  const ws = scope.workspace;
  const id = value(formData, "id") ?? "";
  const { data: t } = await supa().from("tasks").select("id, title, company_id, site_id").eq("id", id).eq("workspace", ws).maybeSingle();
  if (!t) throw new Error("Tâche introuvable.");
  assertInScope(scope, { company_id: t.company_id, site_id: t.site_id });
  await hardDelete("tasks", id, ws, "delete_task", t.title);
  finalize(formData, "/pilotage");
});

export const deleteDocument = guard(async function deleteDocument(formData: FormData) {
  await requireBackOffice();
  const scope = await getScope();
  const ws = scope.workspace;
  const id = value(formData, "id") ?? "";
  const { data: d } = await supa().from("documents").select("id, title, company_id, site_id").eq("id", id).eq("workspace", ws).maybeSingle();
  if (!d) throw new Error("Document introuvable.");
  assertInScope(scope, { company_id: d.company_id, site_id: d.site_id });
  await hardDelete("documents", id, ws, "delete_document", d.title);
  finalize(formData, "/documents");
});

export const deleteMaintenanceRecord = guard(async function deleteMaintenanceRecord(formData: FormData) {
  await requireBackOffice();
  const scope = await getScope();
  const ws = scope.workspace;
  const id = value(formData, "id") ?? "";
  const { data: m } = await supa().from("maintenance_records").select("id, vehicle_id, type").eq("id", id).eq("workspace", ws).maybeSingle();
  if (!m) throw new Error("Intervention introuvable.");
  if (!(await findInScope("vehicles", m.vehicle_id, ws, scope))) throw new Error("Hors de ton périmètre.");
  await hardDelete("maintenance_records", id, ws, "delete_maintenance_record", m.type);
  finalize(formData, "/vehicules");
});

/* ── Sous-traitant : création ─────────────────────────────────────────────
 * Manquait à l'appel : les partenaires n'existaient que par le jeu de
 * données. On peut désormais en déclarer un depuis l'écran Sous-traitance.
 */
export const createContractor = guard(async function createContractor(formData: FormData) {
  await requireBackOffice();
  const scope = await getScope();
  const ws = scope.workspace;

  const name = value(formData, "name");
  const siteId = value(formData, "site_id");
  if (!name) throw new Error("Nom du sous-traitant manquant.");
  if (!siteId) throw new Error("Site de rattachement manquant.");
  if (!(await findInScope("sites", siteId, ws, scope))) throw new Error("Site inconnu ou hors de ton périmètre.");

  const nombre = (key: string, defaut = 0) => {
    const raw = value(formData, key);
    if (!raw) return defaut;
    const n = Number(raw.replace(",", "."));
    if (!Number.isFinite(n) || n < 0) throw new Error(`Valeur invalide pour « ${key} ».`);
    return Math.round(n);
  };

  const { error } = await supa().from("contractors").insert({
    id: randomUUID(),
    workspace: ws,
    site_id: siteId,
    name,
    contact_name: value(formData, "contact_name"),
    monthly_routes: nombre("monthly_routes"),
    vehicles: nombre("vehicles"),
    employees: nombre("employees"),
    status: "Actif",
    notes: value(formData, "notes"),
  });
  if (error) throw new Error(`Supabase [insert contractors]: ${error.message}`);

  await logAudit("create_contractor", "contractors", name, undefined);
  flashSuccess(`Sous-traitant « ${name} » ajouté.`);
  finalize(formData, "/sous-traitance");
});
