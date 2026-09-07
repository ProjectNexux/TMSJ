import "server-only";

/**
 * lib/outbound.ts — envoi d'email et de SMS, sans dépendance.
 *
 * Deux appels HTTP directs : Resend pour l'email, Twilio pour le SMS. Si les
 * clés ne sont pas configurées, l'envoi est simplement « sauté » et le dit —
 * l'app continue de fonctionner, rien ne plante. C'est ce qui permet de
 * déployer d'abord, brancher les fournisseurs ensuite.
 *
 * Variables d'environnement :
 *   RESEND_API_KEY, RESEND_FROM            (ex : "Jamal Transport <alertes@domaine.fr>")
 *   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM (numéro E.164)
 */

export type DispatchResult = { channel: "email" | "sms"; ok: boolean; skipped?: string; error?: string };

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
}

export async function sendEmail(to: string[], subject: string, textBody: string): Promise<DispatchResult> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM;
  if (!key || !from) return { channel: "email", ok: false, skipped: "RESEND_API_KEY / RESEND_FROM non configurés" };
  const recipients = to.map((t) => t.trim()).filter((t) => t.includes("@"));
  if (recipients.length === 0) return { channel: "email", ok: false, skipped: "aucun destinataire" };

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: recipients,
        subject,
        text: textBody,
        html: `<pre style="font-family:system-ui,sans-serif;white-space:pre-wrap;font-size:14px;line-height:1.5">${escapeHtml(textBody)}</pre>`,
      }),
    });
    if (!res.ok) return { channel: "email", ok: false, error: `Resend ${res.status}` };
    return { channel: "email", ok: true };
  } catch (e) {
    return { channel: "email", ok: false, error: e instanceof Error ? e.message : "réseau" };
  }
}

export async function sendSms(to: string[], body: string): Promise<DispatchResult> {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_FROM;
  if (!sid || !token || !from) return { channel: "sms", ok: false, skipped: "TWILIO_* non configurés" };
  const numbers = to.map((t) => t.replace(/\s/g, "")).filter((t) => /^\+\d{8,15}$/.test(t));
  if (numbers.length === 0) return { channel: "sms", ok: false, skipped: "aucun numéro valide (format +33…)" };

  const auth = Buffer.from(`${sid}:${token}`).toString("base64");
  let failures = 0;
  for (const number of numbers) {
    try {
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
        method: "POST",
        headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/x-www-form-urlencoded" },
        // Un SMS = 160 caractères ; au-delà Twilio segmente et facture plus.
        body: new URLSearchParams({ From: from, To: number, Body: body.slice(0, 480) }),
      });
      if (!res.ok) failures += 1;
    } catch {
      failures += 1;
    }
  }
  return failures === numbers.length
    ? { channel: "sms", ok: false, error: "tous les envois ont échoué" }
    : { channel: "sms", ok: true, error: failures > 0 ? `${failures} échec(s)` : undefined };
}
