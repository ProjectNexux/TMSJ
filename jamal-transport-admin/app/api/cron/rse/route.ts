import { NextResponse } from "next/server";
import { isCronAuthorized, WORKSPACES } from "@/lib/cron-auth";
import { detectAndStoreViolations } from "@/lib/rse";
import { logAudit } from "@/lib/audit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Contrôle quotidien des temps de conduite et de repos (vercel.json, 04h00
 * UTC, avant l'envoi des notifications de 06h00 pour que les infractions de
 * la veille soient dans le digest du matin).
 */
export async function GET(request: Request) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const report: Record<string, unknown> = {};
  for (const ws of WORKSPACES) {
    try {
      const r = await detectAndStoreViolations(ws);
      report[ws] = r;
      if (r.inserted > 0) {
        await logAudit("rse_check", "system", null, `${r.inserted} nouvelle(s) infraction(s) sur ${r.drivers} chauffeur(s)`, ws);
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      report[ws] = { error: message };
      await logAudit("rse_check", "system", null, `ÉCHEC : ${message}`, ws);
    }
  }
  return NextResponse.json({ ok: true, report });
}
