/**
 * lib/audit.ts — journal d'audit : qui a fait quoi, quand.
 * Écrit sur les actions sensibles (facturation, paie, suppressions, POD).
 * L'écriture ne doit jamais faire échouer l'action métier → erreurs avalées ici.
 *
 * Chaque entrée porte la société concernée (`company_id`) : un gérant de
 * société ne relit que le journal de SA société (TABLE_SCOPE.audit_log,
 * lib/scope.ts). Les entrées sans société (tâches système) ne sont visibles
 * que du gérant de groupe.
 */

import { randomUUID } from "node:crypto";
import { supa, unwrap } from "@/lib/db";
import { scopedSupa } from "@/lib/scope";
import { getScope } from "@/lib/workspace";

/**
 * @param companyId société concernée par l'action. Absent = société du
 *   périmètre courant (gérant de société, chef de site, ou vue société du
 *   gérant de groupe) ; `null` explicite = entrée « groupe » (sans société).
 */
export async function logAudit(
  action: string,
  entity: string,
  entityId: string | null,
  detail?: string,
  workspaceOverride?: string,
  companyId?: string | null
): Promise<void> {
  try {
    const scope = await getScope();
    const ws = workspaceOverride ?? scope.workspace;
    const { error } = await supa().from("audit_log").insert({
      id: randomUUID(),
      workspace: ws,
      actor_email: scope.email ?? "système",
      action,
      entity,
      entity_id: entityId,
      detail: detail ?? null,
      company_id: companyId === undefined ? scope.company_id : companyId,
    });
    if (error) console.error("[audit]", error.message);
  } catch (e) {
    // journal best-effort : ne bloque jamais l'action métier, mais on trace.
    console.error("[audit]", e instanceof Error ? e.message : e);
  }
}

export type AuditRow = {
  id: string;
  actor_email: string | null;
  action: string;
  entity: string | null;
  entity_id: string | null;
  detail: string | null;
  company_id: string | null;
  created_at: string;
};

/** Journal visible dans le périmètre courant (filtré par scopedSupa). */
export async function getAuditLog(limit = 200): Promise<AuditRow[]> {
  const ws = (await getScope()).workspace;
  return unwrap<AuditRow[]>(
    await (await scopedSupa())
      .from("audit_log")
      .select("*")
      .eq("workspace", ws)
      .order("created_at", { ascending: false })
      .limit(limit),
    "audit log"
  );
}
