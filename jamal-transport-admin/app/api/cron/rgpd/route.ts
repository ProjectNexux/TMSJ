import { NextResponse } from "next/server";
import { supa } from "@/lib/db";
import { isCronAuthorized } from "@/lib/cron-auth";
import { logAudit } from "@/lib/audit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Purge RGPD quotidienne (planifiée dans vercel.json, 03h00 UTC).
 * Ce qui est effacé et après combien de temps est fixé par la fonction SQL
 * rgpd_purge ; les durées peuvent être surchargées par variables d'env.
 */
export async function GET(request: Request) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const days = (name: string, fallback: number) => {
    const n = Number(process.env[name]);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : fallback;
  };

  const { data, error } = await supa().rpc("rgpd_purge", {
    p_positions_days: days("RGPD_POSITIONS_DAYS", 90),
    p_event_geo_days: days("RGPD_EVENT_GEO_DAYS", 365),
    p_notif_reads_days: days("RGPD_NOTIF_READS_DAYS", 180),
    p_dispatch_days: days("RGPD_DISPATCH_DAYS", 365),
    p_audit_days: days("RGPD_AUDIT_DAYS", 1095),
  });

  if (error) {
    await logAudit("rgpd_purge", "system", null, `ÉCHEC : ${error.message}`, "reel");
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }

  // La purge est globale (toutes tables, tous espaces) : tracée dans les deux journaux.
  const summary = JSON.stringify(data);
  await logAudit("rgpd_purge", "system", null, summary, "demo");
  await logAudit("rgpd_purge", "system", null, summary, "reel");

  return NextResponse.json({ ok: true, result: data });
}
