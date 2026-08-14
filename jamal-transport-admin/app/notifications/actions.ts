"use server";

import { revalidatePath } from "next/cache";
import { requireBackOffice } from "@/lib/session";
import { markAllRead, markNotificationRead } from "@/lib/notifications";

export async function markRead(formData: FormData) {
  await requireBackOffice();
  const key = String(formData.get("alert_key") ?? "").trim();
  if (!key) throw new Error("Notification manquante.");

  await markNotificationRead(key);
  revalidatePath("/notifications");
  revalidatePath("/");
}

export async function markEverythingRead(formData: FormData) {
  await requireBackOffice();
  const raw = String(formData.get("alert_keys") ?? "");
  // Les clés sont sérialisées séparées par « | » : aucune ne contient ce caractère.
  const keys = raw.split("|").map((k) => k.trim()).filter(Boolean);
  if (keys.length === 0) return;

  await markAllRead(keys);
  revalidatePath("/notifications");
  revalidatePath("/");
}
