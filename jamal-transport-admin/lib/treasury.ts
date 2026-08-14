/**
 * lib/treasury.ts — trésorerie (modèle Pikka, réécrit).
 *
 * Lien avec la facturation : chaque facture non payée devient un encaissement
 * prévisionnel « auto » à échéance (due_date, sinon émission + 30 j). Quand la
 * facture passe « Payée », l'encaissement réel est créé en trésorerie et une
 * écriture Recette part en comptabilité (voir app/facturation/actions.ts).
 */

import { supa, unwrap } from "@/lib/db";
import { getWorkspace } from "@/lib/workspace";

export type CashAccount = {
  id: string;
  name: string;
  bank: string | null;
  balance: number;
  is_default: number;
};

export type CashTransaction = {
  id: string;
  account_id: string | null;
  account_name: string | null;
  label: string;
  category: string;
  amount: number;
  date: string;
  source: string;
};

export type ForecastItem = {
  id: string;
  label: string;
  category: string;
  amount: number;
  expected_date: string;
  auto: boolean; // issu d'une facture (non stocké) vs prévision manuelle
};

export const CASH_CATEGORIES_IN = ["Facture client", "Subvention", "Remboursement", "Autre recette"];
export const CASH_CATEGORIES_OUT = [
  "Salaires",
  "Charges sociales",
  "Carburant",
  "Loyer",
  "Fournisseur",
  "TVA / URSSAF",
  "Entretien vehicule",
  "Assurance",
  "Autre",
];

export async function getCashAccounts(): Promise<CashAccount[]> {
  const ws = await getWorkspace();
  const rows = unwrap<any[]>(
    await supa().from("cash_accounts").select("*").eq("workspace", ws),
    "cash accounts"
  );
  return rows.sort((a, b) => b.is_default - a.is_default || a.name.localeCompare(b.name));
}

export async function getCashTransactions(limit = 60): Promise<CashTransaction[]> {
  const ws = await getWorkspace();
  const rows = unwrap<any[]>(
    await supa()
      .from("cash_transactions")
      .select("*, cash_accounts(name)")
      .eq("workspace", ws)
      .order("date", { ascending: false })
      .limit(limit),
    "cash transactions"
  );
  return rows.map(({ cash_accounts: a, ...t }) => ({ ...t, account_name: a?.name ?? null }));
}

/** Prévisions : manuelles (table) + automatiques (factures non payées). */
export async function getForecast(): Promise<ForecastItem[]> {
  const ws = await getWorkspace();
  const s = supa();

  const [manualRes, invoicesRes] = await Promise.all([
    s.from("cash_forecast").select("*").eq("workspace", ws).eq("done", 0),
    s
      .from("invoices")
      .select("id, invoice_number, client_name, total_ttc, issue_date, due_date, status")
      .eq("workspace", ws)
      .eq("status", "Envoyee"),
  ]);

  const manual = unwrap<any[]>(manualRes, "cash forecast").map((f) => ({
    id: f.id,
    label: f.label,
    category: f.category,
    amount: f.amount,
    expected_date: f.expected_date,
    auto: false,
  }));

  const fromInvoices = unwrap<any[]>(invoicesRes, "invoice forecast").map((inv) => {
    const fallback = inv.issue_date
      ? new Date(new Date(`${inv.issue_date}T00:00:00`).getTime() + 30 * 86400000)
          .toISOString()
          .slice(0, 10)
      : new Date().toISOString().slice(0, 10);
    return {
      id: `inv-${inv.id}`,
      label: `Facture ${inv.invoice_number} · ${inv.client_name ?? "client"}`,
      category: "Facture client",
      amount: inv.total_ttc,
      expected_date: inv.due_date ?? fallback,
      auto: true,
    };
  });

  return [...manual, ...fromInvoices].sort((a, b) => a.expected_date.localeCompare(b.expected_date));
}

export type TreasurySummary = {
  total_balance: number;
  month_in: number;
  month_out: number;
  projected_30d: number;
};

export function treasurySummary(
  accounts: CashAccount[],
  transactions: CashTransaction[],
  forecast: ForecastItem[],
  month: string
): TreasurySummary {
  const totalBalance = accounts.reduce((s, a) => s + a.balance, 0);
  const ofMonth = transactions.filter((t) => t.date.startsWith(month));
  const horizon = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  const upcoming = forecast.filter((f) => f.expected_date <= horizon);
  return {
    total_balance: totalBalance,
    month_in: ofMonth.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0),
    month_out: ofMonth.filter((t) => t.amount < 0).reduce((s, t) => s + t.amount, 0),
    projected_30d: totalBalance + upcoming.reduce((s, f) => s + f.amount, 0),
  };
}

export type WeeklyBucket = {
  week_start: string;
  inflow: number;
  outflow: number;
  projected_balance: number;
};

/** Projection sur 13 semaines à partir du solde actuel et des prévisions. */
export function weeklyProjection(accounts: CashAccount[], forecast: ForecastItem[]): WeeklyBucket[] {
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const dow = start.getUTCDay() === 0 ? 7 : start.getUTCDay();
  start.setUTCDate(start.getUTCDate() - dow + 1); // lundi (UTC) de la semaine courante

  let running = accounts.reduce((s, a) => s + a.balance, 0);
  const buckets: WeeklyBucket[] = [];

  for (let week = 0; week < 13; week++) {
    const weekStart = new Date(start.getTime() + week * 7 * 86400000);
    const weekEnd = new Date(weekStart.getTime() + 7 * 86400000);
    const startIso = weekStart.toISOString().slice(0, 10);
    const endIso = weekEnd.toISOString().slice(0, 10);

    // Les échéances en retard (avant cette semaine) sont rattachées à la 1re semaine
    const items = forecast.filter((f) =>
      week === 0 ? f.expected_date < endIso : f.expected_date >= startIso && f.expected_date < endIso
    );
    const inflow = items.filter((f) => f.amount > 0).reduce((s, f) => s + f.amount, 0);
    const outflow = items.filter((f) => f.amount < 0).reduce((s, f) => s + f.amount, 0);
    running += inflow + outflow;

    buckets.push({ week_start: startIso, inflow, outflow, projected_balance: running });
  }

  return buckets;
}
