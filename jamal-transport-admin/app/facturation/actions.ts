"use server";

import { guard } from "@/lib/action-guard";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { supa } from "@/lib/db";
import { generateInvoiceForClient, MAX_PAYMENT_TERMS_DAYS } from "@/lib/invoices";
import { getScope, getWorkspace } from "@/lib/workspace";
import { assertInScope, findInScope } from "@/lib/scope";
import { requireFinance } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { currentPeriod, todayParis } from "@/lib/format";

function value(formData: FormData, key: string) {
  const raw = formData.get(key);
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

/** Date ISO stricte (yyyy-mm-dd) ou null — jamais une chaîne libre. */
function isoDate(formData: FormData, key: string): string | null {
  const raw = value(formData, key);
  if (!raw) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw new Error(`Date invalide pour « ${key} ».`);
  return raw;
}

/** Pages à rafraîchir après toute écriture sur une facture. */
function revalidateInvoice(id: string) {
  revalidatePath("/facturation");
  revalidatePath(`/facturation/${id}`);
  revalidatePath(`/facturation/${id}/imprimer`);
  revalidatePath("/facturation/prefacturation");
  revalidatePath("/recouvrement");
  revalidatePath("/tresorerie");
  revalidatePath("/comptabilite");
}

/** Préfacturation : génère le brouillon de facture d'un client pour une période. */
export const generateInvoiceAction = guard(async function generateInvoiceAction(formData: FormData) {
  await requireFinance();
  const period = value(formData, "period") ?? currentPeriod();
  const clientId = value(formData, "client_id");
  const companyId = value(formData, "company_id");
  if (!clientId) throw new Error("Client manquant.");
  if (!companyId) throw new Error("Société manquante.");
  // La société vient du formulaire : un gérant de société ne facture que pour la sienne.
  const scope = await getScope();
  if (scope.company_id && companyId !== scope.company_id) throw new Error("Hors de ton périmètre.");

  const invoiceId = await generateInvoiceForClient(period, clientId, companyId);
  await logAudit("create", "invoices", invoiceId, `Brouillon généré (période ${period})`);
  revalidateInvoice(invoiceId);
  redirect(`/facturation/${invoiceId}`);
});

/**
 * Transitions autorisées par ce formulaire. « Payée » passe par l'encaissement
 * (markInvoicePaid) ; une facture émise ne s'annule que par un avoir
 * (createCreditNote). Payée et Annulée sont terminaux.
 */
const TRANSITIONS: Record<string, string[]> = {
  Brouillon: ["Envoyee", "Annulee"],
  Envoyee: [],
  Payee: [],
  Annulee: [],
};

function refusalMessage(from: string, to: string): string {
  if (from === to) return "";
  if (from === "Payee") return "Facture payée : elle ne peut plus changer de statut (annulation par avoir uniquement).";
  if (from === "Annulee") return "Facture annulée : plus aucun changement possible.";
  if (from === "Envoyee" && to === "Payee") return "Utilise « Encaisser » pour marquer la facture payée (date + compte bancaire).";
  if (from === "Envoyee" && to === "Annulee") return "Une facture émise ne s'annule pas : émets un avoir.";
  if (from === "Envoyee" && to === "Brouillon") return "Une facture émise (numérotée) ne redevient pas brouillon.";
  return `Passage ${from} → ${to} impossible.`;
}

/**
 * Changement de statut d'un BROUILLON : émission (numéro + date d'émission +
 * échéance, en une transaction SQL) ou annulation (libère tournées/missions).
 */
export const updateInvoiceStatus = guard(async function updateInvoiceStatus(formData: FormData) {
  await requireFinance();
  const scope = await getScope();
  const ws = scope.workspace;
  const s = supa();
  const id = value(formData, "id") ?? "";
  const status = value(formData, "status") ?? "";
  if (!["Brouillon", "Envoyee", "Payee", "Annulee"].includes(status)) throw new Error("Statut invalide.");
  // L'id vient du navigateur : la facture visée doit être dans le périmètre.
  if (!(await findInScope("invoices", id, ws, scope))) throw new Error("Hors de ton périmètre.");

  const { data: before } = await s
    .from("invoices")
    .select("id, status, kind, company_id, invoice_number")
    .eq("id", id)
    .eq("workspace", ws)
    .maybeSingle();
  if (!before) throw new Error("Facture introuvable dans cet espace.");
  if (before.kind === "avoir") throw new Error("Un avoir ne change pas de statut.");
  if (before.status === status) {
    revalidateInvoice(id);
    return;
  }
  if (!TRANSITIONS[before.status]?.includes(status)) throw new Error(refusalMessage(before.status, status));

  if (status === "Envoyee") {
    // Émission : numéro, date du jour, échéance = délai client plafonné à 30 j.
    const [{ data: settings }, { data: client }] = await Promise.all([
      s.from("invoice_settings").select("prefix").eq("workspace", ws).eq("company_id", before.company_id).maybeSingle(),
      s.from("invoices").select("clients(payment_terms_days)").eq("id", id).maybeSingle(),
    ]);
    const clientTerms = (client as { clients?: { payment_terms_days?: number | null } | null } | null)?.clients?.payment_terms_days;
    const rawTerms = Number(clientTerms ?? MAX_PAYMENT_TERMS_DAYS);
    const dueDays = Math.max(0, Math.min(MAX_PAYMENT_TERMS_DAYS, Number.isFinite(rawTerms) ? Math.round(rawTerms) : MAX_PAYMENT_TERMS_DAYS));
    const { data: issued, error } = await s.rpc("issue_invoice", {
      p_workspace: ws,
      p_invoice_id: id,
      p_prefix: settings?.prefix ?? "FAC",
      p_issue_date: todayParis(),
      p_due_days: dueDays,
    });
    if (error) {
      if (error.message.includes("FACTURE_NON_BROUILLON")) throw new Error("Cette facture a déjà été émise.");
      throw new Error(`Émission: ${error.message}`);
    }
    await logAudit("emission", "invoices", id, `Facture ${(issued as { invoice_number?: string } | null)?.invoice_number ?? ""} émise`);
  }

  if (status === "Annulee") {
    // Update conditionnel : un brouillon émis entre-temps n'est pas annulé.
    const { data: cancelled, error } = await s
      .from("invoices")
      .update({ status: "Annulee" })
      .eq("id", id)
      .eq("workspace", ws)
      .eq("status", "Brouillon")
      .select("id");
    if (error) throw new Error(`Supabase [update invoice]: ${error.message}`);
    if (!cancelled || cancelled.length === 0) throw new Error("Cette facture n'est plus un brouillon : émets un avoir pour l'annuler.");

    // Le brouillon annulé libère ses tournées et missions : à nouveau facturables.
    const { data: freed } = await s.from("tournees").update({ billed_invoice_id: null }).eq("billed_invoice_id", id).eq("workspace", ws).select("id");
    const freedIds = (freed ?? []).map((t) => t.id);
    if (freedIds.length > 0) {
      await s.from("missions").update({ billing_status: "A facturer" }).eq("workspace", ws).in("tournee_id", freedIds);
    }
    const { data: missionLines } = await s.from("invoice_lines").select("mission_id").eq("invoice_id", id).not("mission_id", "is", null);
    const missionIds = (missionLines ?? []).map((l) => l.mission_id as string);
    if (missionIds.length > 0) {
      await s.from("missions").update({ billing_status: "A facturer" }).eq("workspace", ws).in("id", missionIds);
    }
    await logAudit("annulation", "invoices", id, "Brouillon annulé");
  }

  revalidateInvoice(id);
});

/**
 * Encaissement : Envoyée → Payée + mouvement de trésorerie + écriture Recette,
 * en UNE transaction SQL (`mark_invoice_paid`). Deux clics simultanés : le
 * second échoue (FACTURE_NON_ENVOYEE) et n'écrit rien.
 */
export const markInvoicePaid = guard(async function markInvoicePaid(formData: FormData) {
  const user = await requireFinance();
  const scope = await getScope();
  const ws = scope.workspace;
  const s = supa();
  const id = value(formData, "id") ?? "";
  if (!(await findInScope("invoices", id, ws, scope))) throw new Error("Hors de ton périmètre.");

  const paidOn = isoDate(formData, "paid_on") ?? todayParis();
  if (paidOn > todayParis()) throw new Error("La date d'encaissement ne peut pas être dans le futur.");

  // Compte : celui du formulaire, sinon le compte par défaut, sinon le premier.
  const { data: accounts, error: accError } = await s
    .from("cash_accounts")
    .select("id")
    .eq("workspace", ws)
    .order("is_default", { ascending: false })
    .order("created_at", { ascending: true });
  if (accError) throw new Error(`Supabase [cash accounts]: ${accError.message}`);
  const requested = value(formData, "account_id");
  const account = requested ? (accounts ?? []).find((a) => a.id === requested) : (accounts ?? [])[0];
  if (!account) {
    throw new Error(
      requested
        ? "Compte bancaire introuvable dans cet espace."
        : "Aucun compte bancaire : crée-en un dans Trésorerie avant d'encaisser une facture."
    );
  }

  const { error } = await s.rpc("mark_invoice_paid", {
    p_workspace: ws,
    p_invoice_id: id,
    p_paid_on: paidOn,
    p_account_id: account.id,
    p_actor: user.email,
  });
  if (error) {
    if (error.message.includes("FACTURE_NON_ENVOYEE")) throw new Error("Seule une facture envoyée et non encore payée peut être encaissée.");
    if (error.message.includes("COMPTE_INTROUVABLE")) throw new Error("Compte bancaire introuvable dans cet espace.");
    throw new Error(`Encaissement: ${error.message}`);
  }
  revalidateInvoice(id);
});

/**
 * Avoir : annule une facture émise (Envoyée ou Payée). L'avoir reprend les
 * lignes en négatif, est numéroté (série AV-<préfixe>) et émis immédiatement ;
 * la facture d'origine passe Annulée et ses tournées/missions sont libérées
 * pour être refacturées. Transaction SQL `create_credit_note`.
 */
export const createCreditNote = guard(async function createCreditNote(formData: FormData) {
  const user = await requireFinance();
  const scope = await getScope();
  const ws = scope.workspace;
  const s = supa();
  const id = value(formData, "id") ?? "";
  const inScope = await findInScope("invoices", id, ws, scope);
  if (!inScope) throw new Error("Hors de ton périmètre.");

  const { data: settings } = await s
    .from("invoice_settings")
    .select("prefix")
    .eq("workspace", ws)
    .eq("company_id", inScope.company_id ?? "")
    .maybeSingle();

  const { data: credit, error } = await s.rpc("create_credit_note", {
    p_workspace: ws,
    p_invoice_id: id,
    p_prefix: settings?.prefix ?? "FAC",
    p_issue_date: todayParis(),
    p_actor: user.email,
  });
  if (error) {
    if (error.message.includes("AVOIR_SUR_AVOIR")) throw new Error("Un avoir ne s'annule pas par un autre avoir.");
    if (error.message.includes("FACTURE_NON_EMISE")) throw new Error("Seule une facture émise (envoyée ou payée) et non déjà annulée peut faire l'objet d'un avoir.");
    throw new Error(`Avoir: ${error.message}`);
  }
  const creditId = (credit as { id?: string } | null)?.id;
  revalidateInvoice(id);
  if (creditId) {
    revalidateInvoice(creditId);
    redirect(`/facturation/${creditId}`);
  }
});

const PREFIX_RE = /^[A-Z0-9]{1,6}$/;
const TVA_RATES = [0, 5.5, 10, 20];

/** Sauvegarde des mentions vendeur d'une société (paramètres de facturation). */
export const saveInvoiceSettings = guard(async function saveInvoiceSettings(formData: FormData) {
  await requireFinance();
  const scope = await getScope();
  const ws = await getWorkspace();
  const companyId = value(formData, "company_id");
  if (!companyId) throw new Error("Société manquante.");
  // La société vient du formulaire : un gérant de société ne modifie que la sienne.
  assertInScope(scope, { company_id: companyId });
  const s = supa();
  const { data: company } = await s.from("companies").select("id").eq("id", companyId).maybeSingle();
  if (!company) throw new Error("Société introuvable.");

  const prefix = (value(formData, "prefix") ?? "FAC").toUpperCase();
  if (!PREFIX_RE.test(prefix)) throw new Error("Préfixe invalide : 1 à 6 lettres majuscules ou chiffres (ex. FAC, NEX).");

  // Taux de TVA : un des taux français en vigueur.
  const tvaRaw = value(formData, "tva_rate");
  const tvaRate = tvaRaw === null ? 20 : Number(tvaRaw.replace(",", "."));
  if (!TVA_RATES.includes(tvaRate)) throw new Error("Taux de TVA invalide : 0, 5,5, 10 ou 20 %.");

  const vatRegime = value(formData, "vat_regime") ?? "encaissements";
  if (!["encaissements", "debits"].includes(vatRegime)) throw new Error("Régime de TVA invalide.");

  const row = {
    workspace: ws,
    company_id: companyId,
    legal_name: value(formData, "legal_name") ?? "",
    address: value(formData, "address"),
    siret: value(formData, "siret"),
    vat_number: value(formData, "vat_number"),
    iban: value(formData, "iban"),
    prefix,
    tva_rate: tvaRate,
    legal_form: value(formData, "legal_form"),
    capital: value(formData, "capital"),
    rcs: value(formData, "rcs"),
    vat_regime: vatRegime,
  };
  if (!row.legal_name) throw new Error("Raison sociale manquante.");

  const { data: existing } = await s
    .from("invoice_settings")
    .select("id")
    .eq("workspace", ws)
    .eq("company_id", companyId)
    .maybeSingle();

  const { error } = existing
    ? await s.from("invoice_settings").update(row).eq("id", existing.id).eq("company_id", companyId)
    : await s.from("invoice_settings").insert({ id: randomUUID(), ...row });
  if (error) {
    // Contrainte unique (workspace, prefix) : deux sociétés ne partagent pas une série de numéros.
    if (error.code === "23505" || /prefix/i.test(error.message)) {
      throw new Error(`Le préfixe ${prefix} est déjà utilisé par une autre société de l'espace.`);
    }
    throw new Error(`Supabase [invoice settings]: ${error.message}`);
  }

  await logAudit("update", "invoice_settings", companyId, `Paramètres de facturation (préfixe ${prefix}, TVA ${tvaRate} %)`);
  revalidatePath("/facturation/parametres");
});
