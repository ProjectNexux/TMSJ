/**
 * lib/accounting-export.ts — dossier mensuel pour le cabinet comptable.
 *
 * Le transporteur ne tient pas sa compta : il envoie chaque mois au cabinet les
 * ventes, les achats et les mouvements de banque. Ce module produit ces trois
 * journaux en écritures équilibrées (débit = crédit), au plan comptable général :
 *
 *   Journal VE (ventes)  411 Clients            D  TTC
 *                        706 Prestations              C  HT
 *                        44571 TVA collectée          C  TVA
 *                        (un AVOIR passe en sens inverse : 706/44571 au débit,
 *                        411 au crédit, montants en valeur absolue)
 *
 *   Journal AC (achats)  6xx Charges           D  HT
 *                        44566 TVA déductible   D  TVA
 *                        401 Fournisseurs             C  TTC
 *
 *   Journal BQ (banque)  512 Banque            D  encaissement
 *                        411 Clients                  C  encaissement
 *                        (et l'inverse pour un décaissement)
 *
 * Le fichier est un CSV ; chaque ligne est une ligne d'écriture, les colonnes
 * suivent l'ordre habituel d'un import cabinet (journal, date, compte, libellé,
 * débit, crédit, pièce).
 */

import { unwrap } from "@/lib/db";
import { scopedSupa } from "@/lib/scope";
import { getScope, getWorkspace } from "@/lib/workspace";
import { nextPeriodStart } from "@/lib/format";

export type JournalCode = "VE" | "AC" | "BQ";

export type EntryLine = {
  journal: JournalCode;
  date: string;
  piece: string;
  account: string;
  account_label: string;
  label: string;
  debit: number;
  credit: number;
  company_name: string;
};

export type AccountingExport = {
  period: string;
  lines: EntryLine[];
  totals: { debit: number; credit: number; balanced: boolean };
  counts: {
    /** Factures clients du journal des ventes. */
    invoices: number;
    /** Avoirs du journal des ventes (contrepassés). */
    credit_notes: number;
    /** Produits saisis à la main (indemnité, subvention…), hors facture. */
    other_income: number;
    purchases: number;
    bank: number;
  };
  /** Contrôles à lever avant d'envoyer au cabinet. */
  warnings: string[];
};

/** Comptes de charge par nature — mappage simple, ajustable avec le cabinet. */
const EXPENSE_ACCOUNTS: { match: RegExp; account: string; label: string }[] = [
  { match: /carburant|gazole|gasoil|essence|adblue/i, account: "606100", label: "Carburants" },
  { match: /péage|peage|autoroute/i, account: "624100", label: "Péages et transports" },
  { match: /assurance/i, account: "616000", label: "Primes d'assurance" },
  { match: /entretien|réparation|reparation|maintenance|pneu/i, account: "615500", label: "Entretien véhicules" },
  { match: /loyer|location|leasing|lld|loa/i, account: "613000", label: "Locations" },
  { match: /sous-?trait/i, account: "611000", label: "Sous-traitance générale" },
  { match: /salaire|paie|rémunération|remuneration/i, account: "641000", label: "Rémunérations du personnel" },
  // Motif ancré : « recharge », « surcharge » ou « décharge » ne doivent pas
  // atterrir en charges sociales.
  { match: /urssaf|cotisation|charges? (sociale|patronale)/i, account: "645000", label: "Charges sociales" },
  { match: /télé|tele|internet|téléphone|telephone/i, account: "626000", label: "Frais postaux et télécom" },
  { match: /honoraire|comptable|avocat|expert/i, account: "622600", label: "Honoraires" },
];

function expenseAccount(label: string): { account: string; label: string } {
  const hit = EXPENSE_ACCOUNTS.find((e) => e.match.test(label));
  return hit ? { account: hit.account, label: hit.label } : { account: "628000", label: "Divers charges externes" };
}

const round2 = (v: number) => Math.round((v ?? 0) * 100) / 100;

/** Construit les journaux du mois `period` (yyyy-mm) pour l'espace courant. */
export async function buildAccountingExport(period: string, companyId?: string): Promise<AccountingExport> {
  const ws = await getWorkspace();
  // Lectures dans le périmètre du compte, et société IMPOSÉE par le scope :
  // un gérant de société n'exporte jamais le dossier d'une autre société,
  // quel que soit le paramètre posté.
  const scope = await getScope();
  if (scope.company_id) companyId = scope.company_id;
  const s = await scopedSupa();
  const from = `${period}-01`;
  // Borne haute EXCLUSIVE : `${period}-31` n'existe pas en février et ferait
  // échouer la requête dès que les colonnes de date quitteront le type texte.
  const before = nextPeriodStart(period);

  // Pièces émises du mois : factures Envoyée/Payée, factures annulées PAR AVOIR
  // (elles ont bien été émises — l'avoir les contrepasse), et tous les avoirs.
  // Restent hors export : les brouillons (pas de numéro) et les annulations
  // sans avoir (brouillons annulés).
  let invoicesQuery = s
    .from("invoices")
    .select("id, invoice_number, issue_date, status, kind, credited_by_invoice_id, total_ht, total_tva, total_ttc, client_name, company_id, companies(name)")
    .eq("workspace", ws)
    .gte("issue_date", from)
    .lt("issue_date", before)
    .neq("status", "Brouillon")
    .not("invoice_number", "is", null)
    .or("status.neq.Annulee,credited_by_invoice_id.not.is.null");

  let ledgerQuery = s
    .from("ledger_entries")
    .select("id, label, type, amount, tax_rate, status, period, due_date, source, company_id, companies(name)")
    .eq("workspace", ws)
    .eq("period", period);

  const bankQuery = s
    .from("cash_transactions")
    .select("id, label, category, amount, date, source, source_id, cash_accounts(name)")
    .eq("workspace", ws)
    .gte("date", from)
    .lt("date", before);

  if (companyId) {
    invoicesQuery = invoicesQuery.eq("company_id", companyId);
    ledgerQuery = ledgerQuery.eq("company_id", companyId);
  }

  const [invRes, ledRes, bankRes] = await Promise.all([invoicesQuery, ledgerQuery, bankQuery]);
  const invoices = unwrap<any[]>(invRes, "export invoices");
  const ledgerAll = unwrap<any[]>(ledRes, "export ledger");
  const bankAll = unwrap<any[]>(bankRes, "export bank");
  const ledger = ledgerAll.filter((e) => e.type === "Depense");
  // Les recettes ISSUES D'UNE FACTURE sont déjà portées par le journal des
  // ventes : les reprendre ici doublerait le CA et la TVA collectée. Seuls les
  // produits saisis à la main (indemnité, subvention, refacturation) restent.
  const ledgerIncome = ledgerAll.filter((e) => e.type === "Recette" && e.source !== "invoice");

  // `cash_transactions` ne porte pas de société : le seul rattachement fiable
  // est l'origine du mouvement (une facture encaissée). Quand un filtre société
  // est demandé, on ne garde que les mouvements rattachables à cette société —
  // envoyer au cabinet d'une société la banque des deux autres serait une fuite.
  let bank = bankAll;
  let bankDropped = 0;
  if (companyId) {
    const companyInvoiceIds = new Set(invoices.map((i) => i.id));
    // On ne peut rattacher un encaissement qu'aux factures qu'il pourrait
    // solder : celles émises au plus tard à la fin de la période exportée.
    const { data: allCompanyInvoices, error: invIdsError } = await s
      .from("invoices")
      .select("id")
      .eq("workspace", ws)
      .eq("company_id", companyId)
      .lt("issue_date", before)
      .limit(5000);
    if (invIdsError) throw new Error(`Supabase [factures société]: ${invIdsError.message}`);
    for (const row of allCompanyInvoices ?? []) companyInvoiceIds.add(row.id);

    bank = bankAll.filter((t) => t.source === "invoice" && companyInvoiceIds.has(t.source_id));
    bankDropped = bankAll.length - bank.length;
  }

  const lines: EntryLine[] = [];
  const warnings: string[] = [];

  /** Ne retient une date que si elle est bien dans le mois exporté. */
  const inPeriod = (d: string | null | undefined): string | null =>
    d && /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= from && d < before ? d : null;

  // ── Journal des ventes ────────────────────────────────────────────────────
  for (const inv of invoices) {
    const company = inv.companies?.name ?? "";
    const isCredit = inv.kind === "avoir";
    const ht = round2(inv.total_ht);
    const tva = round2(inv.total_tva);
    const ttc = round2(inv.total_ttc);

    // Contrôle HT + TVA = TTC : valable en signé, donc aussi pour un avoir.
    if (Math.abs(ht + tva - ttc) > 0.02) {
      warnings.push(`${isCredit ? "Avoir" : "Facture"} ${inv.invoice_number} : HT + TVA (${(ht + tva).toFixed(2)}) ≠ TTC (${ttc.toFixed(2)}).`);
    }
    if (isCredit && ttc > 0) {
      warnings.push(`Avoir ${inv.invoice_number} : montant positif inattendu — à vérifier.`);
    }

    const label = `${isCredit ? "Avoir " : ""}${inv.invoice_number} · ${inv.client_name ?? "Client"}`;
    // Un avoir (montants négatifs) est passé en sens inverse, en valeur absolue :
    // le cabinet ne reçoit jamais de débit ou de crédit négatif.
    const flip = ttc < 0;
    const [aTtc, aHt, aTva] = [Math.abs(ttc), Math.abs(ht), Math.abs(tva)];
    const entry = (account: string, account_label: string, amount: number, side: "debit" | "credit") => {
      const realSide = flip ? (side === "debit" ? "credit" : "debit") : side;
      lines.push({
        journal: "VE", date: inv.issue_date, piece: inv.invoice_number, account, account_label, label,
        debit: realSide === "debit" ? amount : 0, credit: realSide === "credit" ? amount : 0, company_name: company,
      });
    };
    entry("411000", "Clients", aTtc, "debit");
    entry("706000", "Prestations de transport", aHt, "credit");
    if (aTva !== 0) entry("445710", "TVA collectée", aTva, "credit");
  }

  // ── Journal des achats ────────────────────────────────────────────────────
  for (const entry of ledger) {
    const company = entry.companies?.name ?? "";
    const ht = round2(entry.amount);
    const tva = round2(ht * ((entry.tax_rate ?? 0) / 100));
    const ttc = round2(ht + tva);
    const account = expenseAccount(entry.label ?? "");
    const piece = `ACH-${String(entry.id).slice(0, 8).toUpperCase()}`;
    const label = entry.label ?? "Dépense";

    if (entry.status !== "Pret" && entry.status !== "Envoye comptable" && entry.status !== "Paye") {
      warnings.push(`Dépense « ${label} » : statut « ${entry.status ?? "?"} » — pièce justificative à confirmer.`);
    }

    // Date de la pièce si elle est connue ET si elle tombe dans le mois : une
    // écriture datée hors période fait rejeter le dossier par le cabinet.
    const date = inPeriod(entry.due_date) ?? `${period}-01`;

    lines.push({ journal: "AC", date, piece, account: account.account, account_label: account.label, label, debit: ht, credit: 0, company_name: company });
    if (tva !== 0) {
      lines.push({ journal: "AC", date, piece, account: "445660", account_label: "TVA déductible", label, debit: tva, credit: 0, company_name: company });
    }
    lines.push({ journal: "AC", date, piece, account: "401000", account_label: "Fournisseurs", label, debit: 0, credit: ttc, company_name: company });
  }

  // ── Journal des ventes : recettes hors facture ────────────────────────────
  // Indemnité d'assurance, subvention, refacturation exceptionnelle : ce sont
  // des produits, ils doivent partir au cabinet. Les ignorer silencieusement
  // faisait dire à l'écran « rien à transmettre » alors que des milliers
  // d'euros de produit existaient en base.
  for (const entry of ledgerIncome) {
    const company = entry.companies?.name ?? "";
    const ht = round2(entry.amount);
    const tva = round2(ht * ((entry.tax_rate ?? 0) / 100));
    const ttc = round2(ht + tva);
    const piece = `REC-${String(entry.id).slice(0, 8).toUpperCase()}`;
    const label = entry.label ?? "Recette";
    const date = inPeriod(entry.due_date) ?? `${period}-01`;

    lines.push({ journal: "VE", date, piece, account: "411000", account_label: "Clients", label, debit: ttc, credit: 0, company_name: company });
    lines.push({ journal: "VE", date, piece, account: "758000", account_label: "Produits divers de gestion", label, debit: 0, credit: ht, company_name: company });
    if (tva !== 0) {
      lines.push({ journal: "VE", date, piece, account: "445710", account_label: "TVA collectée", label, debit: 0, credit: tva, company_name: company });
    }
  }

  // ── Journal de banque ─────────────────────────────────────────────────────
  for (const tx of bank) {
    const amount = round2(tx.amount);
    if (amount === 0) continue;
    const piece = `BQ-${String(tx.id).slice(0, 8).toUpperCase()}`;
    const label = `${tx.label ?? "Mouvement"}${tx.cash_accounts?.name ? ` · ${tx.cash_accounts.name}` : ""}`;
    // Une facture encaissée solde le compte client ; le reste passe par un
    // compte d'attente que le cabinet ventilera.
    const counterpart =
      tx.source === "invoice"
        ? { account: "411000", label: "Clients" }
        : { account: "471000", label: "Compte d'attente" };

    if (amount > 0) {
      lines.push(
        { journal: "BQ", date: tx.date, piece, account: "512000", account_label: "Banque", label, debit: amount, credit: 0, company_name: "" },
        { journal: "BQ", date: tx.date, piece, account: counterpart.account, account_label: counterpart.label, label, debit: 0, credit: amount, company_name: "" }
      );
    } else {
      const abs = Math.abs(amount);
      lines.push(
        { journal: "BQ", date: tx.date, piece, account: counterpart.account, account_label: counterpart.label, label, debit: abs, credit: 0, company_name: "" },
        { journal: "BQ", date: tx.date, piece, account: "512000", account_label: "Banque", label, debit: 0, credit: abs, company_name: "" }
      );
    }
  }

  if (bankDropped > 0) {
    warnings.push(
      `${bankDropped} mouvement(s) bancaire(s) non rattachable(s) à cette société ont été exclus (les comptes bancaires ne sont pas ventilés par société). Exporte sans filtre société pour le journal de banque complet.`
    );
  }

  const debit = round2(lines.reduce((sum, l) => sum + l.debit, 0));
  const credit = round2(lines.reduce((sum, l) => sum + l.credit, 0));
  if (Math.abs(debit - credit) > 0.02) {
    warnings.push(`Déséquilibre débit/crédit de ${(debit - credit).toFixed(2)} € — à corriger avant envoi.`);
  }
  if (lines.length === 0) {
    warnings.push("Aucune écriture sur cette période : rien à transmettre au cabinet.");
  }

  return {
    period,
    lines: lines.sort((a, b) => a.journal.localeCompare(b.journal) || a.date.localeCompare(b.date) || a.piece.localeCompare(b.piece)),
    totals: { debit, credit, balanced: Math.abs(debit - credit) <= 0.02 },
    counts: {
      invoices: invoices.filter((i) => i.kind !== "avoir").length,
      credit_notes: invoices.filter((i) => i.kind === "avoir").length,
      other_income: ledgerIncome.length,
      purchases: ledger.length,
      bank: bank.length,
    },
    warnings,
  };
}
