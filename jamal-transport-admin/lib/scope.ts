/**
 * lib/scope.ts — application du périmètre (société / site) aux lectures et
 * aux écritures.
 *
 * Le rôle est dans le JWT (lib/workspace.ts). Ici on le traduit en filtres :
 *   • gerant_societe → `.eq("company_id", …)` sur les tables qui ont une société
 *   • chef_site      → `.eq("site_id", …)` sur celles qui ont un site, sinon
 *                      repli sur la société du site
 * Un gérant de groupe ne subit aucun filtre… sauf s'il a choisi une « vue
 * société » dans la barre latérale (scope.view_company) : les lectures sont
 * alors filtrées exactement comme pour un gérant de société.
 *
 * Toute liste du back-office passe par `applyScope`, et toute écriture par
 * `assertInScope` : un chef de site ne peut ni voir ni créer hors de son site.
 */

import { supa } from "@/lib/db";
import { getScope, type Scope } from "@/lib/workspace";

/**
 * Colonnes de périmètre par table. Une table absente n'est pas filtrée.
 * `company: "id"` = la table EST la société (companies) ; `site: "id"` = la
 * table est le site. `noWorkspace` : la table n'a pas de colonne workspace
 * (les sociétés sont communes aux espaces demo/reel).
 */
const TABLE_SCOPE: Record<string, { company?: string; site?: string; noWorkspace?: boolean }> = {
  companies: { company: "id", noWorkspace: true },
  tournees: { company: "company_id", site: "site_id" },
  missions: { company: "company_id", site: "site_id" },
  employees: { company: "company_id", site: "site_id" },
  vehicles: { company: "company_id", site: "site_id" },
  sites: { company: "company_id", site: "id" },
  contractors: { site: "site_id" },
  tasks: { company: "company_id", site: "site_id" },
  documents: { company: "company_id", site: "site_id" },
  ledger_entries: { company: "company_id", site: "site_id" },
  clients: { company: "company_id" },
  invoices: { company: "company_id" },
  invoice_settings: { company: "company_id" },
  transport_licences: { company: "company_id" },
  pricing_profiles: { company: "company_id" },
  // Journal d'audit : les entrées sans société (tâches système, actions du
  // groupe) ne sont visibles que du gérant de groupe (eq exclut les null).
  audit_log: { company: "company_id" },
};

type Filterable = { eq: (column: string, value: string) => unknown };

/**
 * Ajoute le filtre de périmètre à une requête Supabase déjà filtrée par
 * espace. Retourne la requête pour chaînage.
 */
export function applyScope<Q extends Filterable>(query: Q, table: string, scope: Scope): Q {
  const cols = TABLE_SCOPE[table];
  if (!cols) return query;

  if (scope.role === "chef_site" && scope.site_id && cols.site) {
    return query.eq(cols.site, scope.site_id) as Q;
  }
  // company_id est posé pour gerant_societe, chef_site (repli) et pour un
  // gérant de groupe en vue société (readScope garantit null sinon).
  if (scope.company_id && cols.company) {
    return query.eq(cols.company, scope.company_id) as Q;
  }
  return query;
}

// NB : pas de raccourci `async scoped(query)` — un builder Supabase est
// « thenable », le renvoyer depuis une fonction async EXÉCUTE la requête.
// Pour une lecture filtrée, utiliser `scopedSupa()` ci-dessous.

/**
 * Refuse une écriture hors périmètre. À appeler avec les colonnes de la ligne
 * qu'on s'apprête à insérer ou modifier.
 */
export function assertInScope(scope: Scope, row: { company_id?: string | null; site_id?: string | null }): void {
  if (scope.role === "chef_site" && scope.site_id) {
    if (row.site_id && row.site_id !== scope.site_id) {
      throw new Error("Hors de ton périmètre : cette donnée appartient à un autre site.");
    }
    if (!row.site_id && row.company_id && scope.company_id && row.company_id !== scope.company_id) {
      throw new Error("Hors de ton périmètre : cette donnée appartient à une autre société.");
    }
    return;
  }
  if (scope.company_id) {
    // Gérant de société, ou gérant de groupe en vue société : la vue est
    // cohérente de bout en bout (on ne modifie pas ce qu'on ne voit pas).
    if (row.company_id && row.company_id !== scope.company_id) {
      throw new Error("Hors de ton périmètre : cette donnée appartient à une autre société.");
    }
  }
}

/**
 * Vérifie qu'un enregistrement existant (par id) est dans l'espace ET le
 * périmètre. Retourne la ligne (company_id / site_id) ou null.
 */
export async function findInScope(
  table: string,
  id: string,
  workspace: string,
  scope: Scope
): Promise<{ id: string; company_id: string | null; site_id: string | null } | null> {
  const cols = TABLE_SCOPE[table];
  const select = ["id", cols?.company && cols.company !== "id" ? cols.company : null, cols?.site && cols.site !== "id" ? cols.site : null]
    .filter(Boolean)
    .join(", ");
  let query = supa().from(table).select(select).eq("id", id);
  if (!cols?.noWorkspace) query = query.eq("workspace", workspace);
  const { data } = await query.maybeSingle();
  if (!data) return null;
  const row = data as unknown as Record<string, string | null>;
  const normalized = {
    id: String(row.id),
    company_id: cols?.company ? (cols.company === "id" ? String(row.id) : (row[cols.company] ?? null)) : null,
    site_id: cols?.site ? (cols.site === "id" ? String(row.id) : (row[cols.site] ?? null)) : null,
  };
  try {
    assertInScope(scope, normalized);
  } catch {
    return null;
  }
  return normalized;
}

/* ── Client Supabase à périmètre automatique ─────────────────────────────── */

import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Retourne le client habituel quand le compte voit tout le groupe ; sinon un
 * client dont chaque `.from(table).select(...)` reçoit d'office le filtre de
 * périmètre (société ou site). Les écritures (insert/update/delete) ne sont
 * pas touchées : elles sont gardées par `assertInScope` dans les actions.
 *
 * À utiliser dans toutes les LECTURES du back-office : `await scopedSupa()`.
 */
export async function scopedSupa(): Promise<SupabaseClient> {
  const scope = await getScope();
  const client = supa();
  if (!scope.company_id && !scope.site_id) return client;

  return new Proxy(client, {
    get(target, prop, receiver) {
      if (prop === "from") {
        return (table: string) => {
          const builder = target.from(table);
          return new Proxy(builder, {
            get(b, p) {
              const v = Reflect.get(b, p, b);
              if (p === "select" && typeof v === "function") {
                return (...args: unknown[]) => applyScope((v as (...a: unknown[]) => Filterable).apply(b, args), table, scope);
              }
              return typeof v === "function" ? v.bind(b) : v;
            },
          });
        };
      }
      const v = Reflect.get(target, prop, receiver);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

/**
 * Ids des salariés visibles dans le périmètre courant, ou null si le compte
 * voit tout le groupe. Certaines tables (absences, variables de paie,
 * documents salariés) ne portent ni société ni site : leur seul rattachement
 * est l'employee_id, qu'on restreint donc via les salariés du périmètre.
 */
export async function scopedEmployeeIds(ws: string): Promise<string[] | null> {
  const scope = await getScope();
  if (!scope.company_id && !scope.site_id) return null;
  const { data, error } = await (await scopedSupa()).from("employees").select("id").eq("workspace", ws);
  if (error) throw new Error(`Supabase [scoped employees]: ${error.message}`);
  return ((data ?? []) as { id: string }[]).map((e) => e.id);
}
