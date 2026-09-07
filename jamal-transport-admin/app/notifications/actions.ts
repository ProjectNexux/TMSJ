"use server";

import { guard } from "@/lib/action-guard";
import { revalidatePath } from "next/cache";
import { requireBackOffice } from "@/lib/session";
import { supa } from "@/lib/db";
import { getWorkspace } from "@/lib/workspace";
import { flashSuccess } from "@/lib/flash";
import { markAllRead, markNotificationRead } from "@/lib/notifications";

export const markRead = guard(async function markRead(formData: FormData) {
  await requireBackOffice();
  const key = String(formData.get("alert_key") ?? "").trim();
  if (!key) throw new Error("Notification manquante.");

  await markNotificationRead(key);
  revalidatePath("/notifications");
  revalidatePath("/");
});

export const markEverythingRead = guard(async function markEverythingRead(formData: FormData) {
  await requireBackOffice();
  const raw = String(formData.get("alert_keys") ?? "");
  // Les clés sont sérialisées séparées par « | » : aucune ne contient ce caractère.
  const keys = raw.split("|").map((k) => k.trim()).filter(Boolean);
  if (keys.length === 0) return;

  await markAllRead(keys);
  revalidatePath("/notifications");
  revalidatePath("/");
});


/**
 * Qui reçoit les alertes par email / SMS pour cet espace. Une seule ligne par
 * espace ; les envois eux-mêmes partent chaque matin (tâche planifiée).
 */
export const saveNotificationSettings = guard(async function saveNotificationSettings(formData: FormData) {
  await requireBackOffice();
  const ws = await getWorkspace();
  const clean = (v: FormDataEntryValue | null) =>
    String(v ?? "").split(/[,;\n]/).map((x) => x.trim()).filter(Boolean).join(", ");

  const emails = clean(formData.get("email_to"));
  const phones = clean(formData.get("sms_to"));
  if (emails.split(", ").some((e) => e && !e.includes("@"))) throw new Error("Une adresse email est invalide.");
  if (phones.split(", ").some((p) => p && !/^\+\d{8,15}$/.test(p.replace(/\s/g, "")))) {
    throw new Error("Un numéro est invalide : format international attendu, ex. +33612345678.");
  }

  const { error } = await supa().from("notification_settings").upsert(
    {
      workspace: ws,
      email_to: emails || null,
      sms_to: phones || null,
      send_email: formData.get("send_email") === "on",
      send_sms: formData.get("send_sms") === "on",
      sms_danger_only: formData.get("sms_danger_only") === "on",
      updated_at: new Date().toISOString(),
    },
    { onConflict: "workspace" }
  );
  if (error) throw new Error(`Supabase [notification_settings]: ${error.message}`);

  await flashSuccess("Réglages d'envoi enregistrés. Les alertes partent chaque matin vers 8 h.");
  revalidatePath("/notifications");
});
