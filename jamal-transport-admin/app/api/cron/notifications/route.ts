import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { supa } from "@/lib/db";
import { isCronAuthorized, WORKSPACES } from "@/lib/cron-auth";
import { getNotifications, type Notification } from "@/lib/notifications";
import { sendEmail, sendSms } from "@/lib/outbound";
import { logAudit } from "@/lib/audit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

type Settings = {
  workspace: string;
  email_to: string | null;
  sms_to: string | null;
  send_email: boolean;
  send_sms: boolean;
  sms_danger_only: boolean;
};

const split = (v: string | null) => (v ?? "").split(/[,;\n]/).map((s) => s.trim()).filter(Boolean);

function digestText(items: Notification[], appUrl: string): string {
  const byLevel = { danger: items.filter((i) => i.level === "danger"), warning: items.filter((i) => i.level === "warning") };
  const lines: string[] = ["Jamal Transport — nouvelles alertes", ""];
  if (byLevel.danger.length) {
    lines.push(`BLOQUANT (${byLevel.danger.length})`);
    for (const i of byLevel.danger) lines.push(`  • ${i.title} — ${i.detail}`);
    lines.push("");
  }
  if (byLevel.warning.length) {
    lines.push(`À TRAITER (${byLevel.warning.length})`);
    for (const i of byLevel.warning) lines.push(`  • ${i.title} — ${i.detail}`);
    lines.push("");
  }
  lines.push(`Tout voir : ${appUrl}/notifications`);
  return lines.join("\n");
}

/**
 * Envoi quotidien des alertes par email / SMS (planifié dans vercel.json).
 *
 * Le centre de notifications calcule déjà tout (même clé stable par alerte) :
 * ici on ne fait qu'expédier ce qui est NOUVEAU — une clé déjà envoyée sur un
 * canal ne repart pas. Si la situation évolue, la clé change et l'alerte est
 * renvoyée : c'est exactement ce qu'on veut.
 */
export async function GET(request: Request) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const s = supa();
  const appUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://jamal-transport.vercel.app";
  const report: Record<string, unknown> = {};

  for (const ws of WORKSPACES) {
    const { data: settings } = await s.from("notification_settings").select("*").eq("workspace", ws).maybeSingle();
    const cfg = settings as Settings | null;
    if (!cfg || (!cfg.send_email && !cfg.send_sms)) {
      report[ws] = "désactivé";
      continue;
    }

    const feed = await getNotifications(ws);
    const candidates = feed.items.filter((i) => i.level !== "info");
    if (candidates.length === 0) {
      report[ws] = "rien à envoyer";
      continue;
    }

    const { data: sent } = await s
      .from("notification_dispatches")
      .select("alert_key, channel")
      .eq("workspace", ws)
      .in("alert_key", candidates.map((c) => c.alert_key));
    const already = new Set((sent ?? []).map((r) => `${r.channel}:${r.alert_key}`));

    const forEmail = cfg.send_email ? candidates.filter((c) => !already.has(`email:${c.alert_key}`)) : [];
    const forSms = cfg.send_sms
      ? candidates.filter((c) => !already.has(`sms:${c.alert_key}`) && (!cfg.sms_danger_only || c.level === "danger"))
      : [];

    const results: Record<string, unknown> = { email: "—", sms: "—" };

    if (forEmail.length > 0) {
      const r = await sendEmail(
        split(cfg.email_to),
        `[Jamal Transport] ${forEmail.filter((i) => i.level === "danger").length} bloquant(s), ${forEmail.length} alerte(s)`,
        digestText(forEmail, appUrl)
      );
      results.email = r.ok ? `${forEmail.length} envoyée(s)` : (r.skipped ?? r.error);
      if (r.ok) {
        await s.from("notification_dispatches").insert(
          forEmail.map((i) => ({ id: randomUUID(), workspace: ws, alert_key: i.alert_key, channel: "email" }))
        );
      }
    }

    if (forSms.length > 0) {
      // Un SMS court : le nombre et les 3 premières, le reste est dans l'app.
      const head = forSms.slice(0, 3).map((i) => `• ${i.title}`).join("\n");
      const more = forSms.length > 3 ? `\n… et ${forSms.length - 3} autre(s)` : "";
      const r = await sendSms(split(cfg.sms_to), `Jamal Transport — ${forSms.length} alerte(s) :\n${head}${more}\n${appUrl}/notifications`);
      results.sms = r.ok ? `${forSms.length} envoyée(s)` : (r.skipped ?? r.error);
      if (r.ok) {
        await s.from("notification_dispatches").insert(
          forSms.map((i) => ({ id: randomUUID(), workspace: ws, alert_key: i.alert_key, channel: "sms" }))
        );
      }
    }

    report[ws] = results;
    await logAudit("notifications_cron", "system", null, JSON.stringify(results), ws);
  }

  return NextResponse.json({ ok: true, report });
}
