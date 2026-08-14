"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { supa } from "@/lib/db";
import { generateInvoiceForClient } from "@/lib/invoices";
import { getWorkspace } from "@/lib/workspace";
import { requireBackOffice } from "@/lib/session";

function value(formData: FormData, key: string) {
  const raw = formData.get(key);
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

/** Préfacturation : génère la facture d'un client pour une période. */
export async function generateInvoiceAction(formData: FormData) {
  await requireBackOffice();
  const period = value(formData, "period") ?? new Date().toISOString().slice(0, 7);
  const clientId = value(formData, "client_id");
  if (!clientId) throw new Error("Client manquant.");

  const invoiceId = await generateInvoiceForClient(period, clientId);
  revalidatePath("/facturation");
  redirect(`/facturation/${invoiceId}`);
}

/**
 * Changement de statut d'une facture.
 * Passage à « Payée » → encaissement réel en trésorerie (dédupliqué) +
 * écriture Recette en comptabilité : la chaîne facture → trésorerie → compta.
 */
export async function updateInvoiceStatus(formData: FormData) {
  await requireBackOffice();
  const ws = await getWorkspace();
  const s = supa();
  const id = value(formData, "id") ?? "";
  const status = value(formData, "status") ?? "Brouillon";
  if (!["Brouillon", "Envoyee", "Payee", "Annulee"].includes(status)) throw new Error("Statut invalide.");

  // Une facture payée ne peut pas être annulée directement
  const { data: before } = await s
    .from("invoices")
    .select("status")
    .eq("id", id)
    .eq("workspace", ws)
    .maybeSingle();
  if (!before) throw new Error("Facture introuvable dans cet espace.");
  if (before.status === "Payee" && status !== "Payee") {
    throw new Error("Facture déjà payée — son statut ne peut plus être modifié.");
  }

  const { data: invoice, error } = await s
    .from("invoices")
    .update({ status })
    .eq("id", id)
    .eq("workspace", ws)
    .select("id, invoice_number, client_name, company_id, total_ttc, total_ht, tva_rate, period")
    .maybeSingle();
  if (error) throw new Error(`Supabase [update invoice]: ${error.message}`);

  if (status === "Annulee" && invoice) {
    const { data: freed } = await s
      .from("tournees")
      .update({ billed_invoice_id: null })
      .eq("billed_invoice_id", invoice.id)
      .select("id");
    const freedIds = (freed ?? []).map((t) => t.id);
    if (freedIds.length > 0) {
      await s.from("missions").update({ billing_status: "A facturer" }).in("tournee_id", freedIds);
    }
  }

  if (status === "Payee" && invoice) {
    const today = new Date().toISOString().slice(0, 10);

    // Encaissement en trésorerie (une seule fois par facture)
    const { data: existing } = await s
      .from("cash_transactions")
      .select("id")
      .eq("workspace", ws)
      .eq("source", "invoice")
      .eq("source_id", invoice.id)
      .maybeSingle();

    if (!existing) {
      const { data: account } = await s
        .from("cash_accounts")
        .select("id")
        .eq("workspace", ws)
        .order("is_default", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!account) {
        throw new Error(
          "Aucun compte bancaire : crée-en un dans Trésorerie avant de marquer une facture payée."
        );
      }

      const { error: txError } = await s.from("cash_transactions").insert({
        id: randomUUID(),
        workspace: ws,
        account_id: account?.id ?? null,
        label: `Facture ${invoice.invoice_number} · ${invoice.client_name ?? "client"}`,
        category: "Facture client",
        amount: invoice.total_ttc,
        date: today,
        source: "invoice",
        source_id: invoice.id,
      });
      if (txError) throw new Error(`Trésorerie: ${txError.message}`);
      if (account) {
        const { error: balError } = await s.rpc("increment_cash_balance", {
          p_account_id: account.id,
          p_delta: invoice.total_ttc,
        });
        if (balError) throw new Error(`Solde: ${balError.message}`);
      }

      // Écriture comptable Recette
      const { error: ledgerError } = await s.from("ledger_entries").insert({
        id: randomUUID(),
        workspace: ws,
        company_id: invoice.company_id,
        site_id: null,
        label: `Facture ${invoice.invoice_number} encaissée`,
        type: "Recette",
        amount: invoice.total_ht,
        tax_rate: invoice.tva_rate,
        status: "Pret",
        period: invoice.period ?? today.slice(0, 7),
        due_date: null,
        attachment_required: 0,
        // Origine tracée : l'export cabinet exclut cette écriture, sinon la
        // facture partirait deux fois (une fois depuis `invoices`, une fois
        // ici) et le CA comme la TVA collectée seraient doublés.
        source: "invoice",
        source_id: invoice.id,
      });
      if (ledgerError) throw new Error(`Comptabilité: ${ledgerError.message}`);
    }
  }

  revalidatePath("/facturation");
  revalidatePath(`/facturation/${id}`);
  revalidatePath("/tresorerie");
  revalidatePath("/comptabilite");
}

/** Sauvegarde des mentions vendeur d'une société (paramètres de facturation). */
export async function saveInvoiceSettings(formData: FormData) {
  await requireBackOffice();
  const ws = await getWorkspace();
  const companyId = value(formData, "company_id");
  if (!companyId) throw new Error("Société manquante.");

  const row = {
    workspace: ws,
    company_id: companyId,
    legal_name: value(formData, "legal_name") ?? "",
    address: value(formData, "address"),
    siret: value(formData, "siret"),
    vat_number: value(formData, "vat_number"),
    iban: value(formData, "iban"),
    prefix: value(formData, "prefix") ?? "FAC",
    tva_rate: Number(value(formData, "tva_rate") ?? 20),
  };

  const s = supa();
  const { data: existing } = await s
    .from("invoice_settings")
    .select("id")
    .eq("workspace", ws)
    .eq("company_id", companyId)
    .maybeSingle();

  const { error } = existing
    ? await s.from("invoice_settings").update(row).eq("id", existing.id)
    : await s.from("invoice_settings").insert({ id: randomUUID(), ...row });
  if (error) throw new Error(`Supabase [invoice settings]: ${error.message}`);

  revalidatePath("/facturation/parametres");
}
