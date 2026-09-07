/**
 * lib/conformite.ts — conformité réglementaire du transporteur.
 *
 * Un transporteur public de marchandises ne peut rouler que s'il est inscrit au
 * registre des transporteurs. Concrètement, trois familles de pièces doivent
 * être valides en permanence, et c'est ce que ce module surveille :
 *
 *   1. LICENCE DE TRANSPORT (dite « licence LOTI » dans le métier)
 *      Une licence par entreprise, et une COPIE CONFORME par véhicule utilisé.
 *      Un véhicule sans copie conforme à bord = infraction en contrôle routier.
 *      Le nombre de copies conformes plafonne donc la flotte exploitable.
 *
 *   2. CONDUCTEURS
 *      Permis à jour, FIMO/FCO (formation obligatoire, recyclage tous les 5 ans)
 *      et carte de conducteur (chronotachygraphe). Ces pièces vivent dans le
 *      dossier salarié (employee_documents) avec leur date d'expiration.
 *
 *   3. SOUS-TRAITANTS
 *      Attestation de vigilance URSSAF, à réclamer tous les 6 mois. Sans elle,
 *      le donneur d'ordre est solidairement responsable des dettes sociales de
 *      son sous-traitant — c'est le risque financier le plus lourd du lot.
 *
 * À cela s'ajoutent les échéances véhicule (contrôle technique, assurance) déjà
 * suivies par le module flotte, que l'on agrège ici pour une vue unique.
 */

import { cache } from "react";
import { MAX_ROWS, unwrap } from "@/lib/db";
import { scopedSupa } from "@/lib/scope";
import { getScope, getWorkspace } from "@/lib/workspace";
import { todayParis } from "@/lib/format";

/** Taille maximale des listes de conformité (sous le plafond Supabase). */
const LIST_LIMIT = MAX_ROWS - 1;

/** Fenêtre d'anticipation : une pièce est « à renouveler » 60 jours avant. */
export const WARNING_DAYS = 60;

export type ExpiryStatus = "Valide" | "A renouveler" | "Expire" | "Manquant";

/**
 * Types de titre : licence de transport intérieur de marchandises (> 3,5 t),
 * licence de transport intérieur « léger » (LCI, ≤ 3,5 t — le cas de Jamal),
 * et commissionnaire de transport pour l'activité d'organisation.
 */
export const LICENCE_KINDS = ["Marchandises", "LCI (leger)", "Commissionnaire"] as const;
export const ATTESTATION_KINDS = [
  "Vigilance URSSAF",
  "Attestation fiscale",
  "Licence de transport",
  "Assurance RC",
  "Kbis",
] as const;

function statusOf(expiresOn: string | null | undefined, today: string, horizon: string): ExpiryStatus {
  if (!expiresOn) return "Manquant";
  if (expiresOn < today) return "Expire";
  if (expiresOn <= horizon) return "A renouveler";
  return "Valide";
}

function daysLeft(expiresOn: string | null | undefined, today: string): number | null {
  if (!expiresOn) return null;
  const a = Date.parse(`${today}T00:00:00Z`);
  const b = Date.parse(`${expiresOn}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((b - a) / 86400000);
}

export type LicenceRow = {
  id: string;
  company_id: string;
  company_name: string;
  licence_number: string;
  kind: string;
  issued_on: string | null;
  expires_on: string | null;
  notes: string | null;
  status: ExpiryStatus;
  days_left: number | null;
  /** Véhicules actifs de la société. */
  vehicles_total: number;
  /** Véhicules actifs disposant d'une copie conforme valide. */
  vehicles_covered: number;
};

export type VehicleCopyRow = {
  id: string;
  plate: string;
  brand: string | null;
  model: string | null;
  status: string;
  company_id: string;
  company_name: string;
  loti_copy_number: string | null;
  loti_copy_expires_on: string | null;
  copy_status: ExpiryStatus;
  days_left: number | null;
  next_inspection: string | null;
  inspection_status: ExpiryStatus;
  insurance_due_date: string | null;
  insurance_status: ExpiryStatus;
};

export type AttestationRow = {
  id: string;
  contractor_id: string;
  contractor_name: string;
  kind: string;
  reference: string | null;
  issued_on: string | null;
  expires_on: string | null;
  notes: string | null;
  status: ExpiryStatus;
  days_left: number | null;
  file_name: string | null;
  /** Lien de téléchargement signé (5 min), null si aucun fichier joint. */
  download_url: string | null;
};

export type ContractorCompliance = {
  contractor_id: string;
  contractor_name: string;
  site_name: string;
  status: string;
  /** Attestation de vigilance la plus récente. */
  vigilance_status: ExpiryStatus;
  vigilance_expires_on: string | null;
  attestations: AttestationRow[];
  /** Tournées confiées à ce sous-traitant sans vigilance valide. */
  exposed_tournees: number;
};

export type DriverCompliance = {
  employee_id: string;
  employee_name: string;
  site_name: string;
  /** Par catégorie réglementaire : FIMO/FCO, carte conducteur, permis. */
  items: { category: string; expires_on: string | null; status: ExpiryStatus; days_left: number | null }[];
  worst: ExpiryStatus;
};

/** Écart entre la flotte en service et les copies conformes enregistrées. */
export type CopyGap = {
  company_id: string;
  company_name: string;
  in_service: number;
  without_copy: number;
  /** Numéro libre suivant, déduit des copies déjà saisies. */
  next_number: number;
  /** Échéance à proposer par défaut : celle de la licence. */
  suggested_expiry: string | null;
};

export type ComplianceData = {
  today: string;
  licences: LicenceRow[];
  vehicles: VehicleCopyRow[];
  gaps: CopyGap[];
  contractors: ContractorCompliance[];
  drivers: DriverCompliance[];
  summary: {
    blocking: number;
    warning: number;
    licences_expired: number;
    vehicles_without_copy: number;
    /** Contrôle technique ou assurance périmés / absents sur un véhicule en service. */
    vehicles_expired_checks: number;
    /** Véhicules en service en défaut, comptés UNE fois quel que soit le motif. */
    vehicles_non_compliant: number;
    contractors_without_vigilance: number;
    drivers_at_risk: number;
  };
};

/**
 * Catégories du dossier salarié qui conditionnent le droit de conduire.
 * « Titre de sejour » en fait partie : un titre expiré expose l'employeur au
 * travail dissimulé, au moins autant qu'une FIMO périmée.
 */
const DRIVER_REGULATORY = [
  "FIMO / FCO",
  "Carte conducteur",
  "Permis B",
  "Permis C",
  "Permis CE",
  "Visite medicale",
  "Titre de sejour",
];

/**
 * Socle exigible selon le profil RSE de la société du conducteur
 * (companies.rse_profile, « leger » par défaut) :
 *   • lourd (> 3,5 t) : FIMO/FCO + carte conducteur (chronotachygraphe)
 *     + visite médicale + permis C ou CE ;
 *   • leger (VUL)     : permis B + visite médicale — pas de FIMO ni de carte.
 * Les permis sont vérifiés à part : pour le lourd, un C OU un CE suffit.
 */
const DRIVER_MANDATORY_HEAVY = ["FIMO / FCO", "Carte conducteur", "Visite medicale"];
const DRIVER_MANDATORY_LIGHT = ["Visite medicale"];

function mandatoryFor(rseProfile: string | null | undefined, has: (category: string) => boolean): string[] {
  const heavy = rseProfile === "lourd";
  const required = [...(heavy ? DRIVER_MANDATORY_HEAVY : DRIVER_MANDATORY_LIGHT)];
  if (heavy) {
    if (!has("Permis C") && !has("Permis CE")) required.push("Permis C");
  } else if (!has("Permis B")) {
    required.push("Permis B");
  }
  return required;
}

/** Rôles qui prennent le volant. */
const DRIVING_ROLES = ["Chauffeur livreur", "Chef d'equipe"];

/** Un véhicule est « en service » s'il roule ou s'apprête à revenir en ligne. */
function isInService(status: string): boolean {
  return status === "Actif" || status === "Maintenance";
}

/** Une copie conforme couvre le véhicule si elle existe ET n'est pas périmée. */
function isCovered(v: { loti_copy_number: string | null; copy_status: ExpiryStatus }): boolean {
  return Boolean(v.loti_copy_number) && (v.copy_status === "Valide" || v.copy_status === "A renouveler");
}

/**
 * Mise en cache pour la durée de la requête : le tableau de bord et le centre
 * de notifications la demandent tous deux pour la même page.
 */
export const getCompliance = cache(async (workspaceOverride?: string): Promise<ComplianceData> => {
  // `workspaceOverride` sert aux tâches planifiées, qui n'ont pas de cookie de session.
  const ws = workspaceOverride ?? (await getWorkspace());
  const s = (await scopedSupa());
  const scope = await getScope();
  const today = todayParis();
  const horizon = new Date(Date.parse(`${today}T00:00:00Z`) + WARNING_DAYS * 86400000)
    .toISOString()
    .slice(0, 10);

  // Les tables sans colonne de périmètre (attestations, dossiers salariés)
  // sont filtrées par JOINTURE EMBARQUÉE sur leur parent (`!inner` + filtre
  // sur ses colonnes), jamais par une liste d'ids réinjectée en `.in()`.
  const scopeOn = (parent: string, cols: { company: string; site: string }): { column: string; value: string } | null => {
    if (scope.role === "chef_site" && scope.site_id) return { column: `${parent}.${cols.site}`, value: scope.site_id };
    if ((scope.role === "chef_site" || scope.role === "gerant_societe") && scope.company_id) {
      return { column: `${parent}.${cols.company}`, value: scope.company_id };
    }
    return null;
  };
  const attestationScope = scopeOn("contractors", { site: "site_id", company: "sites.company_id" });
  let attestationsQ = s.from("contractor_attestations").select("*, contractors!inner(site_id, sites!inner(company_id))").eq("workspace", ws);
  if (attestationScope) attestationsQ = attestationsQ.eq(attestationScope.column, attestationScope.value);
  // `contractors` n'a qu'un site : un gérant de société est filtré par la
  // société de ce site (TABLE_SCOPE ne connaît que le site).
  let contractorsQ = s.from("contractors").select("id, name, status, site_id, sites!inner(name, company_id)").eq("workspace", ws);
  if (scope.role === "gerant_societe" && scope.company_id) contractorsQ = contractorsQ.eq("sites.company_id", scope.company_id);
  const docScope = scopeOn("employees", { site: "site_id", company: "company_id" });
  let docsQ = s
    .from("employee_documents")
    .select("id, employee_id, category, expires_on, employees!inner(first_name, last_name, status, role, company_id, site_id, sites(name))")
    .eq("workspace", ws)
    .in("category", DRIVER_REGULATORY);
  if (docScope) docsQ = docsQ.eq(docScope.column, docScope.value);

  const [licencesRes, vehiclesRes, companiesRes, attestationsRes, contractorsRes, tourneesRes, docsRes, driversRes] =
    await Promise.all([
      s.from("transport_licences").select("*").eq("workspace", ws).limit(LIST_LIMIT),
      s
        .from("vehicles")
        .select("id, plate, brand, model, status, company_id, loti_copy_number, loti_copy_expires_on, next_inspection, insurance_due_date")
        .eq("workspace", ws)
        .limit(LIST_LIMIT),
      s.from("companies").select("id, name, rse_profile"),
      attestationsQ.limit(LIST_LIMIT),
      contractorsQ.limit(LIST_LIMIT),
      // Un an d'horizon suffit : au-delà, la vigilance aura été redemandée.
      s
        .from("tournees")
        .select("id, contractor_id, scheduled_date, status")
        .eq("workspace", ws)
        .not("contractor_id", "is", null)
        .neq("status", "Annulee")
        .gte("scheduled_date", today)
        .lte("scheduled_date", new Date(Date.parse(`${today}T00:00:00Z`) + 365 * 86400000).toISOString().slice(0, 10))
        .limit(LIST_LIMIT),
      docsQ.limit(LIST_LIMIT),
      s
        .from("employees")
        .select("id, first_name, last_name, role, company_id, sites(name)")
        .eq("workspace", ws)
        .eq("status", "Actif")
        .in("role", DRIVING_ROLES)
        .limit(LIST_LIMIT),
    ]);

  const licencesRaw = unwrap<any[]>(licencesRes, "licences");
  const vehiclesRaw = unwrap<any[]>(vehiclesRes, "vehicles compliance");
  const companies = unwrap<any[]>(companiesRes, "companies");
  const contractorsRaw = unwrap<any[]>(contractorsRes, "contractors");
  const attestationsRaw = unwrap<any[]>(attestationsRes, "attestations");
  const tournees = unwrap<any[]>(tourneesRes, "contractor tournees");
  const docs = unwrap<any[]>(docsRes, "driver docs");
  const activeDrivers = unwrap<any[]>(driversRes, "active drivers");

  const companyName = new Map<string, string>(companies.map((c) => [c.id, c.name]));
  const companyProfile = new Map<string, string>(companies.map((c) => [c.id, c.rse_profile ?? "leger"]));

  // ── Véhicules : copie conforme + échéances ────────────────────────────────
  const vehicles: VehicleCopyRow[] = vehiclesRaw
    .map((v) => ({
      id: v.id,
      plate: v.plate,
      brand: v.brand ?? null,
      model: v.model ?? null,
      status: v.status ?? "",
      company_id: v.company_id,
      company_name: companyName.get(v.company_id) ?? "",
      loti_copy_number: v.loti_copy_number ?? null,
      loti_copy_expires_on: v.loti_copy_expires_on ?? null,
      copy_status: v.loti_copy_number
        ? statusOf(v.loti_copy_expires_on, today, horizon)
        : ("Manquant" as ExpiryStatus),
      // Pas de « 505 jours restants » sur une copie qui n'existe pas.
      days_left: v.loti_copy_number ? daysLeft(v.loti_copy_expires_on, today) : null,
      next_inspection: v.next_inspection ?? null,
      inspection_status: statusOf(v.next_inspection, today, horizon),
      insurance_due_date: v.insurance_due_date ?? null,
      insurance_status: statusOf(v.insurance_due_date, today, horizon),
    }))
    .sort((a, b) => a.company_name.localeCompare(b.company_name) || a.plate.localeCompare(b.plate));

  // ── Licences + couverture de la flotte ────────────────────────────────────
  const licences: LicenceRow[] = licencesRaw
    .map((l) => {
      // Même définition de « flotte » que le tableau des écarts et que le
      // résumé : sans cela, le même écran affiche trois chiffres différents.
      const fleet = vehicles.filter((v) => v.company_id === l.company_id && isInService(v.status));
      return {
        id: l.id,
        company_id: l.company_id,
        company_name: companyName.get(l.company_id) ?? "",
        licence_number: l.licence_number,
        kind: l.kind ?? "Marchandises",
        issued_on: l.issued_on ?? null,
        expires_on: l.expires_on ?? null,
        notes: l.notes ?? null,
        status: statusOf(l.expires_on, today, horizon),
        days_left: daysLeft(l.expires_on, today),
        vehicles_total: fleet.length,
        vehicles_covered: fleet.filter(isCovered).length,
      };
    })
    .sort((a, b) => a.company_name.localeCompare(b.company_name) || a.kind.localeCompare(b.kind));

  // ── Écart flotte / copies conformes, par société ──────────────────────────
  const gaps: CopyGap[] = companies
    .map((c) => {
      const ofCompany = vehicles.filter((v) => v.company_id === c.id);
      const inService = ofCompany.filter((v) => isInService(v.status));
      // Numérotation calculée sur TOUS les véhicules, y compris sortis du parc :
      // un véhicule vendu garde son numéro de copie auprès de la DREAL, le
      // réattribuer créerait un doublon.
      const numbers = ofCompany
        .map((v) => Number(String(v.loti_copy_number ?? "").match(/(\d+)\s*$/)?.[1] ?? NaN))
        .filter((n) => Number.isFinite(n));
      const licence = licences.find((l) => l.company_id === c.id) ?? null;

      return {
        company_id: c.id,
        company_name: c.name,
        in_service: inService.length,
        without_copy: inService.filter((v) => !isCovered(v)).length,
        next_number: numbers.length > 0 ? Math.max(...numbers) + 1 : 1,
        suggested_expiry: licence?.expires_on ?? null,
      };
    })
    .sort((a, b) => b.without_copy - a.without_copy || a.company_name.localeCompare(b.company_name));

  // ── Sous-traitants : attestation de vigilance ─────────────────────────────
  // URLs signées courtes (5 min) : le fichier reste privé, le lien expire
  // vite. Signées EN UNE FOIS pour tout le lot (plus de N+1 requêtes).
  const filePaths = attestationsRaw.map((a) => a.file_path).filter((p): p is string => Boolean(p));
  const signedByPath = new Map<string, string>();
  if (filePaths.length > 0) {
    const { data: signed, error } = await s.storage.from("attestations").createSignedUrls(filePaths, 300);
    if (error) throw new Error(`Supabase [attestations signed urls]: ${error.message}`);
    for (const item of signed ?? []) {
      if (item.path && item.signedUrl && !item.error) signedByPath.set(item.path, item.signedUrl);
    }
  }
  const attestationsByContractor = new Map<string, AttestationRow[]>();
  for (const a of attestationsRaw) {
    const row: AttestationRow = {
      file_name: a.file_name ?? null,
      download_url: a.file_path ? (signedByPath.get(a.file_path) ?? null) : null,
      id: a.id,
      contractor_id: a.contractor_id,
      contractor_name: "",
      kind: a.kind ?? "Vigilance URSSAF",
      reference: a.reference ?? null,
      issued_on: a.issued_on ?? null,
      expires_on: a.expires_on ?? null,
      notes: a.notes ?? null,
      status: statusOf(a.expires_on, today, horizon),
      days_left: daysLeft(a.expires_on, today),
    };
    const list = attestationsByContractor.get(a.contractor_id) ?? [];
    list.push(row);
    attestationsByContractor.set(a.contractor_id, list);
  }

  const contractors: ContractorCompliance[] = contractorsRaw
    .map((c) => {
      const list = (attestationsByContractor.get(c.id) ?? [])
        .map((a) => ({ ...a, contractor_name: c.name }))
        .sort((a, b) => (b.expires_on ?? "").localeCompare(a.expires_on ?? ""));
      const vigilance = list.filter((a) => a.kind === "Vigilance URSSAF")[0] ?? null;
      const vigilanceStatus: ExpiryStatus = vigilance ? vigilance.status : "Manquant";
      const exposed =
        vigilanceStatus === "Valide" || vigilanceStatus === "A renouveler"
          ? 0
          : tournees.filter((t) => t.contractor_id === c.id).length;

      return {
        contractor_id: c.id,
        contractor_name: c.name,
        site_name: c.sites?.name ?? "",
        status: c.status ?? "",
        vigilance_status: vigilanceStatus,
        vigilance_expires_on: vigilance?.expires_on ?? null,
        attestations: list,
        exposed_tournees: exposed,
      };
    })
    .sort((a, b) => b.exposed_tournees - a.exposed_tournees || a.contractor_name.localeCompare(b.contractor_name));

  // ── Conducteurs : pièces réglementaires ───────────────────────────────────
  const driverMap = new Map<string, DriverCompliance>();
  const rank: Record<ExpiryStatus, number> = { Valide: 0, "A renouveler": 1, Manquant: 2, Expire: 3 };
  for (const d of docs) {
    if (!DRIVER_REGULATORY.includes(d.category)) continue;
    const emp = d.employees;
    if (!emp || emp.status !== "Actif") continue;
    // Même périmètre que la requête des conducteurs : une visite médicale
    // expirée chez un salarié administratif n'est pas un risque de conduite.
    if (!DRIVING_ROLES.includes(emp.role)) continue;

    const entry: DriverCompliance = driverMap.get(d.employee_id) ?? {
      employee_id: d.employee_id,
      employee_name: `${emp.first_name} ${emp.last_name}`,
      site_name: emp.sites?.name ?? "",
      items: [],
      worst: "Valide",
    };
    const status = statusOf(d.expires_on, today, horizon);
    entry.items.push({ category: d.category, expires_on: d.expires_on ?? null, status, days_left: daysLeft(d.expires_on, today) });
    if (rank[status] > rank[entry.worst]) entry.worst = status;
    driverMap.set(d.employee_id, entry);
  }
  // Un chauffeur actif SANS aucune pièce au dossier était jusqu'ici invisible :
  // il n'apparaissait dans aucune ligne de employee_documents. On part donc de
  // la liste des conducteurs, et on marque « Manquant » chaque pièce du socle
  // qui n'a pas été déposée.
  for (const emp of activeDrivers) {
    const entry: DriverCompliance = driverMap.get(emp.id) ?? {
      employee_id: emp.id,
      employee_name: `${emp.first_name} ${emp.last_name}`,
      site_name: emp.sites?.name ?? "",
      items: [],
      worst: "Valide",
    };
    const has = (category: string) => entry.items.some((i) => i.category === category);
    for (const category of mandatoryFor(companyProfile.get(emp.company_id), has)) {
      if (has(category)) continue;
      entry.items.push({ category, expires_on: null, status: "Manquant", days_left: null });
      if (rank.Manquant > rank[entry.worst]) entry.worst = "Manquant";
    }
    entry.items.sort((a, b) => a.category.localeCompare(b.category));
    driverMap.set(emp.id, entry);
  }

  const drivers = [...driverMap.values()]
    .map((d) => ({ ...d, items: [...d.items].sort((a, b) => a.category.localeCompare(b.category)) }))
    .sort((a, b) => rank[b.worst] - rank[a.worst] || a.employee_name.localeCompare(b.employee_name));

  const inServiceVehicles = vehicles.filter((v) => isInService(v.status));
  const vehiclesWithoutCopy = inServiceVehicles.filter((v) => !isCovered(v)).length;
  // Un contrôle technique ou une assurance périmés interdisent la route : ils
  // comptent parmi les points bloquants, au même titre qu'une copie manquante.
  const ko = (s: ExpiryStatus) => s === "Expire" || s === "Manquant";
  const vehiclesExpiredChecks = inServiceVehicles.filter(
    (v) => ko(v.inspection_status) || ko(v.insurance_status)
  ).length;
  // Compteur d'écran : un VÉHICULE non conforme, pas une somme de motifs — un
  // camion sans copie ET sans assurance ne doit compter qu'une fois.
  const vehiclesNonCompliant = inServiceVehicles.filter(
    (v) => !isCovered(v) || ko(v.inspection_status) || ko(v.insurance_status)
  ).length;
  const licencesExpired = licences.filter((l) => l.status === "Expire" || l.status === "Manquant").length;
  const contractorsKo = contractors.filter(
    (c) => c.status !== "Inactif" && (c.vigilance_status === "Expire" || c.vigilance_status === "Manquant")
  ).length;
  // « Manquant » compte autant que « Expire » : une FIMO jamais déposée est
  // aussi bloquante qu'une FIMO périmée.
  const driversKo = drivers.filter((d) => d.worst === "Expire" || d.worst === "Manquant").length;

  const warning =
    licences.filter((l) => l.status === "A renouveler").length +
    inServiceVehicles.filter(
      (v) =>
        v.copy_status === "A renouveler" ||
        v.inspection_status === "A renouveler" ||
        v.insurance_status === "A renouveler"
    ).length +
    contractors.filter((c) => c.vigilance_status === "A renouveler").length +
    drivers.filter((d) => d.worst === "A renouveler").length;

  return {
    today,
    licences,
    vehicles,
    gaps,
    contractors,
    drivers,
    summary: {
      blocking: licencesExpired + vehiclesNonCompliant + contractorsKo + driversKo,
      warning,
      licences_expired: licencesExpired,
      vehicles_without_copy: vehiclesWithoutCopy,
      vehicles_expired_checks: vehiclesExpiredChecks,
      vehicles_non_compliant: vehiclesNonCompliant,
      contractors_without_vigilance: contractorsKo,
      drivers_at_risk: driversKo,
    },
  };
});
