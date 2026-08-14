/**
 * lib/audit.ts — journal d'audit : qui a fait quoi, quand.
 * Écrit sur les actions sensibles (facturation, paie, suppressions, POD).
 * L'écriture ne doit jamais faire échouer l'action métier → erreurs avalées ici.
 */

import { randomUUID } from "node:crypto";
import { supa, unwrap } from "@/lib/db";
import { getWorkspace } from "@/lib/workspace";
import { getCurrentUser } from "@/lib/session";

export async function logAudit(
  action: string,
  entity: string,
  entityId: string | null,
  detail?: string,
  workspaceOverride?: string
): Promise<void> {
  try {
    const [detected, user] = await Promise.all([getWorkspace(), getCurrentUser()]);
    const ws = workspaceOverride ?? detected;
    await supa().from("audit_log").insert({
      id: randomUUID(),
      workspace: ws,
      actor_email: user?.email ?? "système",
      action,
      entity,
      entity_id: entityId,
      detail: detail ?? null,
    });
  } catch {
    // journal best-effort : ne bloque jamais l'action métier
  }
}

export type AuditRow = {
  id: string;
  actor_email: string | null;
  action: string;
  entity: string | null;
  entity_id: string | null;
  detail: string | null;
  created_at: string;
};

export async function getAuditLog(limit = 200): Promise<AuditRow[]> {
  const ws = await getWorkspace();
  return unwrap<AuditRow[]>(
    await supa()
      .from("audit_log")
      .select("*")
      .eq("workspace", ws)
      .order("created_at", { ascending: false })
      .limit(limit),
    "audit log"
  );
}
