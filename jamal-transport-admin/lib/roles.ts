/**
 * lib/roles.ts — vocabulaire des rôles, sans aucune dépendance serveur :
 * importable aussi bien par les composants client que par le serveur.
 */
/** « aucun » = compte sans rôle configuré : AUCUN accès tant qu'un gérant n'a rien posé. */
export type AppRole = "gerant_groupe" | "gerant_societe" | "chef_site" | "chauffeur" | "aucun";

export const ROLE_LABELS: Record<AppRole, string> = {
  gerant_groupe: "Gérant du groupe",
  gerant_societe: "Gérant de société",
  chef_site: "Chef de site",
  chauffeur: "Chauffeur",
  aucun: "Sans rôle (aucun accès)",
};

/**
 * Principe du moindre privilège : seul un rôle EXPLICITE ouvre des droits.
 * Un compte créé à la main dans Supabase sans app_metadata n'a droit à rien
 * (avant, l'absence de rôle donnait « gérant du groupe » — trou de sécurité).
 */
export function normalizeRole(raw: unknown): AppRole {
  if (raw === "chauffeur") return "chauffeur";
  if (raw === "gerant_societe") return "gerant_societe";
  if (raw === "chef_site") return "chef_site";
  if (raw === "gerant_groupe" || raw === "back_office") return "gerant_groupe"; // back_office = ancien nom
  return "aucun";
}

/* ── Modules « à la carte » ──────────────────────────────────────────────── */

/**
 * Un module = un ensemble d'écrans activable compte par compte.
 * Le rôle fixe les modules PAR DÉFAUT ; `app_metadata.modules` (posé par le
 * serveur, jamais par l'utilisateur) permet d'ajuster compte par compte.
 * Le portail chauffeur n'est pas un module : un chauffeur n'en a aucun.
 */
export type AppModule =
  | "exploitation"
  | "flotte"
  | "social"
  | "finance"
  | "conformite"
  | "sous_traitance"
  | "admin";

export const ALL_MODULES: AppModule[] = [
  "exploitation",
  "flotte",
  "social",
  "finance",
  "conformite",
  "sous_traitance",
  "admin",
];

export const MODULE_LABELS: Record<AppModule, string> = {
  exploitation: "Exploitation",
  flotte: "Flotte",
  social: "Social",
  finance: "Finance",
  conformite: "Conformité",
  sous_traitance: "Sous-traitance",
  admin: "Admin",
};

/** Ce que chaque module ouvre (affiché dans l'administration des comptes). */
export const MODULE_HELP: Record<AppModule, string> = {
  exploitation: "Planning, tournées, missions, clients, documents, pilotage",
  flotte: "Véhicules",
  social: "Salariés, pré-paie, temps de conduite, comptes chauffeurs",
  finance: "Tarifs, facturation, trésorerie, rentabilité, recouvrement, comptabilité, journal d'audit",
  conformite: "Conformité",
  sous_traitance: "Sous-traitance",
  admin: "Comptes et rôles",
};

export const ROLE_DEFAULT_MODULES: Record<AppRole, AppModule[]> = {
  gerant_groupe: [...ALL_MODULES],
  gerant_societe: ALL_MODULES.filter((m) => m !== "admin"),
  chef_site: ["exploitation", "flotte", "social", "conformite", "sous_traitance"],
  chauffeur: [],
  aucun: [],
};

export function isAppModule(raw: unknown): raw is AppModule {
  return typeof raw === "string" && (ALL_MODULES as string[]).includes(raw);
}

/**
 * Modules effectifs d'un compte : la liste explicite (`app_metadata.modules`)
 * si elle existe, sinon les modules par défaut du rôle.
 *   • un chauffeur n'a jamais de module ;
 *   • « admin » (gérer les comptes) reste réservé au gérant du groupe.
 */
export function modulesFor(role: AppRole, explicit?: unknown): AppModule[] {
  if (role === "chauffeur" || role === "aucun") return [];
  // Seule l'ABSENCE de liste rend les défauts du rôle :
  // une valeur corrompue ne rend pas les droits par défaut.
  const base: AppModule[] =
    explicit === undefined
      ? [...ROLE_DEFAULT_MODULES[role]]
      : Array.isArray(explicit)
        ? ALL_MODULES.filter((m) => explicit.includes(m))
        : [];
  return role === "gerant_groupe" ? base : base.filter((m) => m !== "admin");
}
