"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { supa } from "@/lib/db";
import { getWorkspace } from "@/lib/workspace";
import { requireBackOffice } from "@/lib/session";

function value(formData: FormData, key: string) {
  const raw = formData.get(key);
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

function num(formData: FormData, key: string) {
  const raw = value(formData, key);
  return raw ? Number(raw.replace(",", ".")) : 0;
}

export async function createCashAccount(formData: FormData) {
  await requireBackOffice();
  const ws = await getWorkspace();
  const { error } = await supa().from("cash_accounts").insert({
    id: randomUUID(),
    workspace: ws,
    name: value(formData, "name"),
    bank: value(formData, "bank"),
    balance: num(formData, "balance"),
    is_default: value(formData, "is_default") ? 1 : 0,
  });
  if (error) throw new Error(`Supabase [cash account]: ${error.message}`);
  revalidatePath("/tresorerie");
}

/** Mouvement réalisé — met aussi à jour le solde du compte. */
export async function createCashTransaction(formData: FormData) {
  await requireBackOffice();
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

  const { error } = await s.from("cash_transactions").insert({
    id: randomUUID(),
    workspace: ws,
    account_id: accountId,
    label: value(formData, "label"),
    category: value(formData, "category") ?? "Autre",
    amount,
    date: value(formData, "date") ?? new Date().toISOString().slice(0, 10),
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
}

export async function createCashForecast(formData: FormData) {
  await requireBackOffice();
  const ws = await getWorkspace();
  const direction = value(formData, "direction") === "out" ? -1 : 1;
  const { error } = await supa().from("cash_forecast").insert({
    id: randomUUID(),
    workspace: ws,
    label: value(formData, "label"),
    category: value(formData, "category") ?? "Autre",
    amount: direction * Math.abs(num(formData, "amount")),
    expected_date: value(formData, "expected_date") ?? new Date().toISOString().slice(0, 10),
  });
  if (error) throw new Error(`Supabase [forecast]: ${error.message}`);
  revalidatePath("/tresorerie");
}

/** Marque une prévision manuelle comme réalisée → crée le mouvement réel. */
export async function markForecastDone(formData: FormData) {
  await requireBackOffice();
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
    .eq("done", 0)
    .select("id");
  if (!claimed || claimed.length === 0) return;

  const { data: account } = await s
    .from("cash_accounts")
    .select("id")
    .eq("workspace", ws)
    .order("is_default", { ascending: false })
    .limit(1)
    .maybeSingle();

  const { error: txError } = await s.from("cash_transactions").insert({
    id: randomUUID(),
    workspace: ws,
    account_id: account?.id ?? null,
    label: forecast.label,
    category: forecast.category,
    amount: forecast.amount,
    date: new Date().toISOString().slice(0, 10),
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
}
