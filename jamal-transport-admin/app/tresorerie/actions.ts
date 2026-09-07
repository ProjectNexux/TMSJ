"use server";

/**
 * Trésorerie — actions d'écriture.
 *
 * PÉRIMÈTRE : les comptes bancaires et les mouvements sont GLOBAUX à l'espace
 * (pas de company_id : la banque d'un groupe n'est pas ventilée par société).
 * Décision : la trésorerie est réservée au module « finance » (requireFinance)
 * et les écritures sont refusées aux chefs de site, dont le périmètre est un
 * site — un compte de site ne doit pas pouvoir mouvementer la banque du groupe.
 */

import { guard } from "@/lib/action-guard";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { supa } from "@/lib/db";
import { getWorkspace } from "@/lib/workspace";
import { requireFinance } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { todayParis } from "@/lib/format";

/** Module finance + rôle gérant (groupe ou société) : pas d'écriture de trésorerie pour un chef de site. */
async function requireTreasuryWriter() {
  const user = await requireFinance();
  if (user.role === "chef_site") {
    throw new Error("Accès refusé : la trésorerie (comptes et mouvements du groupe) est réservée aux gérants.");
  }
  return user;
}

/** Date ISO stricte (yyyy-mm-dd), sinon aujourd'hui. */
function dateValue(formData: FormData, key: string): string {
  const raw = value(formData, key);
  if (!raw) return todayParis();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw new Error("Date invalide.");
  return raw;
}

function value(formData: FormData, key: string) {
  const raw = formData.get(key);
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

/** Nombre fini (virgule française acceptée), borné ; sinon 0. */
function num(formData: FormData, key: string) {
  const raw = value(formData, key);
  const n = raw ? Number(raw.replace(/\s/g, "").replace(",", ".")) : 0;
  if (!Number.isFinite(n)) return 0;
  return Math.max(-10_000_000, Math.min(10_000_000, n));
}

export const createCashAccount = guard(async function createCashAccount(formData: FormData) {
  await requireTreasuryWriter();
  const ws = await getWorkspace();
  const s = supa();
  const name = value(formData, "name");
  if (!name) throw new Error("Nom du compte manquant.");
  const id = randomUUID();
  const makeDefault = Boolean(value(formData, "is_default"));

  // Un seul compte par défaut par espace (index unique partiel en base) : le
  // nouveau compte par défaut remplace l'ancien.
  if (makeDefault) {
    const { error: resetError } = await s.from("cash_accounts").update({ is_default: 0 }).eq("workspace", ws).eq("is_default", 1);
    if (resetError) throw new Error(`Supabase [cash account default]: ${resetError.message}`);
  }
  const { error } = await s.from("cash_accounts").insert({
    id,
    workspace: ws,
    name,
    bank: value(formData, "bank"),
    balance: num(formData, "balance"),
    is_default: makeDefault ? 1 : 0,
  });
  if (error) throw new Error(`Supabase [cash account]: ${error.message}`);
  await logAudit("create", "cash_accounts", id, `Compte « ${name} »${makeDefault ? " (par défaut)" : ""}`);
  revalidatePath("/tresorerie");
});

/** Rend un compte « par défaut » (et retire ce statut aux autres comptes de l'espace). */
export const setDefaultCashAccount = guard(async function setDefaultCashAccount(formData: FormData) {
  await requireTreasuryWriter();
  const ws = await getWorkspace();
  const s = supa();
  const id = value(formData, "id") ?? "";
  const { data: account } = await s.from("cash_accounts").select("id, name").eq("id", id).eq("workspace", ws).maybeSingle();
  if (!account) throw new Error("Compte bancaire introuvable dans cet espace.");

  const { error: resetError } = await s.from("cash_accounts").update({ is_default: 0 }).eq("workspace", ws).eq("is_default", 1).neq("id", id);
  if (resetError) throw new Error(`Supabase [cash account default]: ${resetError.message}`);
  const { error } = await s.from("cash_accounts").update({ is_default: 1 }).eq("id", id).eq("workspace", ws);
  if (error) throw new Error(`Supabase [cash account default]: ${error.message}`);
  await logAudit("update", "cash_accounts", id, `Compte par défaut → « ${account.name} »`);
  revalidatePath("/tresorerie");
});

/** Mouvement réalisé — met aussi à jour le solde du compte. */
export const createCashTransaction = guard(async function createCashTransaction(formData: FormData) {
  await requireTreasuryWriter();
  const ws = await getWorkspace();
  const s = supa();
  const rawAccountId = value(formData, "account_id");
  // Le compte doit appartenir à l'espace courant
  let accountId: string | null = null;
  if (rawAccountId) {
    const { data: account } = await s
      .from("cash_accounts")
      .select("id")
      .eq("id", rawAccountId)
      .eq("workspace", ws)
      .maybeSingle();
    if (!account) throw new Error("Compte bancaire introuvable dans cet espace.");
    accountId = account.id;
  }
  const direction = value(formData, "direction") === "out" ? -1 : 1;
  const amount = direction * Math.abs(num(formData, "amount"));
  if (amount === 0) throw new Error("Montant manquant.");
  const label = value(formData, "label");
  if (!label) throw new Error("Libellé manquant.");

  const { error } = await s.from("cash_transactions").insert({
    id: randomUUID(),
    workspace: ws,
    account_id: accountId,
    label,
    category: value(formData, "category") ?? "Autre",
    amount,
    date: dateValue(formData, "date"),
    source: "manual",
  });
  if (error) throw new Error(`Supabase [cash tx]: ${error.message}`);

  if (accountId) {
    const { error: balError } = await s.rpc("increment_cash_balance", {
      p_account_id: accountId,
      p_delta: amount,
    });
    if (balError) throw new Error(`Solde: ${balError.message}`);
  }

  revalidatePath("/tresorerie");
});

export const createCashForecast = guard(async function createCashForecast(formData: FormData) {
  await requireTreasuryWriter();
  const ws = await getWorkspace();
  const direction = value(formData, "direction") === "out" ? -1 : 1;
  const amount = direction * Math.abs(num(formData, "amount"));
  if (amount === 0) throw new Error("Montant manquant.");
  const label = value(formData, "label");
  if (!label) throw new Error("Libellé manquant.");
  const { error } = await supa().from("cash_forecast").insert({
    id: randomUUID(),
    workspace: ws,
    label,
    category: value(formData, "category") ?? "Autre",
    amount,
    expected_date: dateValue(formData, "expected_date"),
  });
  if (error) throw new Error(`Supabase [forecast]: ${error.message}`);
  revalidatePath("/tresorerie");
});

/** Marque une prévision manuelle comme réalisée → crée le mouvement réel. */
export const markForecastDone = guard(async function markForecastDone(formData: FormData) {
  await requireTreasuryWriter();
  const ws = await getWorkspace();
  const s = supa();
  const id = value(formData, "id") ?? "";

  const { data: forecast } = await s
    .from("cash_forecast")
    .select("*")
    .eq("id", id)
    .eq("workspace", ws)
    .maybeSingle();
  if (!forecast || forecast.done) return;

  // Marquage conditionnel : évite le double encaissement en cas de double clic
  const { data: claimed } = await s
    .from("cash_forecast")
    .update({ done: 1 })
    .eq("id", id)
    .eq("workspace", ws)
    .eq("done", 0)
    .select("id");
  if (!claimed || claimed.length === 0) return;

  // Compte par défaut, sinon le plus ancien.
  const { data: account } = await s
    .from("cash_accounts")
    .select("id")
    .eq("workspace", ws)
    .order("is_default", { ascending: false })
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  const { error: txError } = await s.from("cash_transactions").insert({
    id: randomUUID(),
    workspace: ws,
    account_id: account?.id ?? null,
    label: forecast.label,
    category: forecast.category,
    amount: forecast.amount,
    date: todayParis(),
    source: "manual",
    source_id: forecast.id,
  });
  if (txError) throw new Error(`Trésorerie: ${txError.message}`);
  if (account) {
    const { error: balError } = await s.rpc("increment_cash_balance", {
      p_account_id: account.id,
      p_delta: forecast.amount,
    });
    if (balError) throw new Error(`Solde: ${balError.message}`);
  }

  revalidatePath("/tresorerie");
});
