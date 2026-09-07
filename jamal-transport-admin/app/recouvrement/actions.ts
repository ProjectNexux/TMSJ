"use server";

import { guard } from "@/lib/action-guard";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { supa } from "@/lib/db";
import { getScope } from "@/lib/workspace";
import { findInScope } from "@/lib/scope";
import { requireFinance } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { MAX_PAYMENT_TERMS_DAYS } from "@/lib/invoices";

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
export const logReminder = guard(async function logReminder(formData: FormData) {
  await requireFinance();
  const scope = await getScope();
  const ws = scope.workspace;
  const s = supa();

  const invoiceId = value(formData, "invoice_id");
  if (!invoiceId) throw new Error("Facture manquante.");
  // L'id vient du navigateur : la facture doit être dans le périmètre du compte.
  if (!(await findInScope("invoices", invoiceId, ws, scope))) throw new Error("Hors de ton périmètre.");

  const level = Number(value(formData, "level") ?? "1");
  if (![1, 2, 3].includes(level)) throw new Error("Niveau de relance invalide.");

  const channel = value(formData, "channel") ?? "email";
  if (!["email", "téléphone", "courrier", "LRAR"].includes(channel)) {
    throw new Error("Canal de relance invalide.");
  }

  // La facture doit exister dans l'espace courant et être encore due.
  const { data: invoice } = await s
    .from("invoices")
    .select("id, invoice_number, status, kind")
    .eq("id", invoiceId)
    .eq("workspace", ws)
    .maybeSingle();
  if (!invoice) throw new Error("Facture introuvable dans cet espace.");
  if (invoice.kind === "avoir") throw new Error("Un avoir ne se relance pas.");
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
});

/**
 * Délai de paiement contractuel d'un client. En transport de marchandises, le
 * Code de commerce (art. L441-11) plafonne le délai à 30 jours à compter de la
 * date d'émission de la facture : on refuse toute valeur au-delà.
 */
export const saveClientPaymentTerms = guard(async function saveClientPaymentTerms(formData: FormData) {
  await requireFinance();
  const scope = await getScope();
  const ws = scope.workspace;

  const clientId = value(formData, "client_id");
  if (!clientId) throw new Error("Client manquant.");
  // Le client visé doit être dans le périmètre (société) du compte.
  if (!(await findInScope("clients", clientId, ws, scope))) throw new Error("Hors de ton périmètre.");

  const parsed = Number((value(formData, "payment_terms_days") ?? "30").replace(",", "."));
  if (!Number.isFinite(parsed) || parsed < 0) throw new Error("Délai invalide.");
  if (parsed > MAX_PAYMENT_TERMS_DAYS) {
    throw new Error(`Délai de paiement plafonné à ${MAX_PAYMENT_TERMS_DAYS} jours en transport de marchandises (art. L441-11 C. com.).`);
  }
  const days = Math.round(parsed);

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
});
