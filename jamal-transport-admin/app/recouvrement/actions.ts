"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { supa } from "@/lib/db";
import { getWorkspace } from "@/lib/workspace";
import { requireBackOffice } from "@/lib/session";
import { logAudit } from "@/lib/audit";

function value(formData: FormData, key: string) {
  const raw = formData.get(key);
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

/**
 * Trace une relance envoyée. On ne pousse pas d'email depuis l'app : le texte
 * est copié dans la messagerie du gestionnaire, puis la relance est enregistrée
 * ici — c'est cette trace qui fait foi en cas de contentieux et qui pilote
 * l'escalade (niveau 1 → 2 → mise en demeure).
 */
export async function logReminder(formData: FormData) {
  await requireBackOffice();
  const ws = await getWorkspace();
  const s = supa();

  const invoiceId = value(formData, "invoice_id");
  if (!invoiceId) throw new Error("Facture manquante.");

  const level = Number(value(formData, "level") ?? "1");
  if (![1, 2, 3].includes(level)) throw new Error("Niveau de relance invalide.");

  const channel = value(formData, "channel") ?? "email";
  if (!["email", "téléphone", "courrier", "LRAR"].includes(channel)) {
    throw new Error("Canal de relance invalide.");
  }

  // La facture doit exister dans l'espace courant et être encore due.
  const { data: invoice } = await s
    .from("invoices")
    .select("id, invoice_number, status")
    .eq("id", invoiceId)
    .eq("workspace", ws)
    .maybeSingle();
  if (!invoice) throw new Error("Facture introuvable dans cet espace.");
  if (invoice.status !== "Envoyee") {
    throw new Error("Seule une facture envoyée et non encaissée peut être relancée.");
  }

  const { error } = await s.from("invoice_reminders").insert({
    id: randomUUID(),
    workspace: ws,
    invoice_id: invoiceId,
    level,
    channel,
    note: value(formData, "note"),
  });
  if (error) throw new Error(`Supabase [insert invoice_reminders]: ${error.message}`);

  await logAudit(
    "relance",
    "invoices",
    invoiceId,
    `Relance niveau ${level} (${channel}) sur ${invoice.invoice_number}`
  );

  revalidatePath("/recouvrement");
  revalidatePath("/facturation");
}

/**
 * Délai de paiement contractuel d'un client. Entre professionnels, le Code de
 * commerce plafonne le délai à 60 jours (ou 45 jours fin de mois) ; le transport
 * de marchandises est encadré plus strictement encore à 30 jours.
 */
export async function saveClientPaymentTerms(formData: FormData) {
  await requireBackOffice();
  const ws = await getWorkspace();

  const clientId = value(formData, "client_id");
  if (!clientId) throw new Error("Client manquant.");

  const parsed = Number(value(formData, "payment_terms_days") ?? "30");
  if (!Number.isFinite(parsed)) throw new Error("Délai invalide.");
  const days = Math.max(0, Math.min(120, Math.round(parsed)));

  const { data, error } = await supa()
    .from("clients")
    .update({ payment_terms_days: days })
    .eq("id", clientId)
    .eq("workspace", ws)
    .select("id, name")
    .maybeSingle();
  if (error) throw new Error(`Supabase [payment terms]: ${error.message}`);
  if (!data) throw new Error("Client introuvable dans cet espace.");

  await logAudit("update", "clients", clientId, `Délai de paiement → ${days} jours`);

  revalidatePath("/recouvrement");
  revalidatePath("/clients");
}
