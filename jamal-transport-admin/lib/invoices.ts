/**
 * lib/invoices.ts — facturation + préfacturation.
 *
 * La chaîne logique (modèle Pikka, réécrit) :
 *   Tournée terminée (avec client) → préfacturation (groupée par client)
 *   → génération d'une facture par client, 1 ligne par tournée
 *   → la tournée est marquée facturée (billed_invoice_id)
 *   → la facture non payée devient un encaissement prévisionnel en trésorerie
 *   → la facture payée crée l'encaissement réel + l'écriture comptable.
 */

import { randomUUID } from "node:crypto";
import { supa, unwrap } from "@/lib/db";
import { getWorkspace } from "@/lib/workspace";
import { nextPeriodStart } from "@/lib/format";

export type InvoiceRow = {
  id: string;
  invoice_number: string;
  status: string;
  issue_date: string;
  due_date: string | null;
  period: string | null;
  tva_rate: number;
  total_ht: number;
  total_tva: number;
  total_ttc: number;
  company_id: string;
  client_id: string | null;
  client_name: string | null;
  seller_name: string | null;
  company_name: string;
  lines_count: number;
};

export type InvoiceLine = {
  id: string;
  label: string;
  quantity: number;
  unit_price: number;
  total_ht: number;
  position: number;
};

export type InvoiceDetail = InvoiceRow & {
  seller_address: string | null;
  seller_siret: string | null;
  seller_vat: string | null;
  seller_iban: string | null;
  client_address: string | null;
  client_siret: string | null;
  notes: string | null;
  lines: InvoiceLine[];
};

export type InvoiceSettings = {
  id: string;
  company_id: string;
  legal_name: string;
  address: string | null;
  siret: string | null;
  vat_number: string | null;
  iban: string | null;
  prefix: string;
  tva_rate: number;
  company_name: string;
};

export async function getInvoices(): Promise<InvoiceRow[]> {
  const ws = await getWorkspace();
  const rows = unwrap<any[]>(
    await supa()
      .from("invoices")
      .select("*, companies(name), invoice_lines(id)")
      .eq("workspace", ws),
    "invoices"
  );

  return rows
    .map(({ companies: c, invoice_lines: lines, ...inv }) => ({
      ...inv,
      company_name: c?.name ?? "",
      lines_count: lines?.length ?? 0,
    }))
    .sort((a, b) => (b.invoice_number ?? "").localeCompare(a.invoice_number ?? "")) as InvoiceRow[];
}

export async function getInvoiceById(id: string): Promise<InvoiceDetail | null> {
  const ws = await getWorkspace();
  const { data } = await supa()
    .from("invoices")
    .select("*, companies(name), invoice_lines(*)")
    .eq("workspace", ws)
    .eq("id", id)
    .maybeSingle();
  if (!data) return null;

  const { companies: c, invoice_lines: lines, ...inv } = data as any;
  return {
    ...inv,
    company_name: c?.name ?? "",
    lines_count: lines?.length ?? 0,
    lines: (lines ?? []).sort((a: InvoiceLine, b: InvoiceLine) => a.position - b.position),
  };
}

export type InvoiceTotals = {
  count: number;
  total_ttc: number;
  paid_ttc: number;
  pending_ttc: number;
  drafts: number;
};

export function invoiceTotals(invoices: InvoiceRow[]): InvoiceTotals {
  const valid = invoices.filter((i) => i.status !== "Annulee");
  return {
    count: valid.length,
    total_ttc: valid.reduce((sum, i) => sum + i.total_ttc, 0),
    paid_ttc: valid.filter((i) => i.status === "Payee").reduce((sum, i) => sum + i.total_ttc, 0),
    pending_ttc: valid.filter((i) => i.status === "Envoyee").reduce((sum, i) => sum + i.total_ttc, 0),
    drafts: valid.filter((i) => i.status === "Brouillon").length,
  };
}

export async function getInvoiceSettings(): Promise<InvoiceSettings[]> {
  const ws = await getWorkspace();
  const rows = unwrap<any[]>(
    await supa().from("invoice_settings").select("*, companies(name)").eq("workspace", ws),
    "invoice settings"
  );
  return rows
    .map(({ companies: c, ...s }) => ({ ...s, company_name: c?.name ?? "" }))
    .sort((a, b) => a.company_name.localeCompare(b.company_name)) as InvoiceSettings[];
}

/* ── Préfacturation ───────────────────────────────────────────────────────── */

export type BillableTournee = {
  id: string;
  reference: string;
  name: string;
  scheduled_date: string;
  company_id: string;
  client_id: string;
  client_name: string;
  revenue_ht: number;
};

export type BillableGroup = {
  client_id: string;
  client_name: string;
  company_id: string;
  tournees: BillableTournee[];
  total_ht: number;
};

/** Revenu HT d'une tournée : forfait + km facturés + majorations. */
function tourneeRevenue(t: any): number {
  return (
    (t.revenue_flat ?? 0) +
    (t.km_estimated ?? 0) * (t.revenue_km_rate ?? 0) +
    (t.surcharge_fuel ?? 0) +
    (t.other_revenue ?? 0)
  );
}

/**
 * Tournées terminées, rattachées à un client, non encore facturées, sur une
 * période (yyyy-mm). Les tournées sans client ne sont pas facturables — elles
 * apparaissent dans le compteur `without_client` pour alerter l'exploitant.
 */
export async function getBillableTournees(period: string): Promise<{
  groups: BillableGroup[];
  without_client: number;
}> {
  const ws = await getWorkspace();
  const rows = unwrap<any[]>(
    await supa()
      .from("tournees")
      .select("id, reference, name, scheduled_date, company_id, client_id, revenue_flat, km_estimated, revenue_km_rate, surcharge_fuel, other_revenue, billed_invoice_id, clients(name)")
      .eq("workspace", ws)
      .eq("status", "Terminee")
      .is("billed_invoice_id", null)
      .gte("scheduled_date", `${period}-01`)
      .lt("scheduled_date", nextPeriodStart(period)),
    "billable tournees"
  );

  const withClient = rows.filter((t) => t.client_id);
  // Clé (client + société) : un client servi par deux sociétés du groupe donne
  // deux factures, avec les bonnes mentions légales pour chacune.
  const groups = new Map<string, BillableGroup>();
  for (const t of withClient) {
    const key = `${t.client_id}::${t.company_id}`;
    const entry: BillableTournee = {
      id: t.id,
      reference: t.reference,
      name: t.name,
      scheduled_date: t.scheduled_date,
      company_id: t.company_id,
      client_id: t.client_id,
      client_name: t.clients?.name ?? "Client inconnu",
      revenue_ht: tourneeRevenue(t),
    };
    const group: BillableGroup = groups.get(key) ?? {
      client_id: t.client_id,
      client_name: entry.client_name,
      company_id: t.company_id,
      tournees: [],
      total_ht: 0,
    };
    group.tournees.push(entry);
    group.total_ht += entry.revenue_ht;
    groups.set(key, group);
  }

  return {
    groups: [...groups.values()].sort((a, b) => a.client_name.localeCompare(b.client_name)),
    without_client: rows.length - withClient.length,
  };
}

/**
 * Génère une facture pour un client à partir de ses tournées facturables.
 * 1 ligne par tournée ; les mentions vendeur/client sont figées dans la facture.
 */
export async function generateInvoiceForClient(period: string, clientId: string): Promise<string> {
  const ws = await getWorkspace();
  const s = supa();

  const { groups } = await getBillableTournees(period);
  const group = groups.find((g) => g.client_id === clientId);
  if (!group || group.tournees.length === 0) throw new Error("Aucune tournée facturable pour ce client.");

  const [{ data: client }, { data: settings }] = await Promise.all([
    s.from("clients").select("*").eq("id", clientId).eq("workspace", ws).maybeSingle(),
    s.from("invoice_settings").select("*").eq("workspace", ws).eq("company_id", group.company_id).maybeSingle(),
  ]);

  if (!settings) {
    throw new Error(
      "Mentions légales manquantes : renseigne les paramètres de facturation de cette société (Facturation → Paramètres)."
    );
  }
  const tvaRate = settings.tva_rate ?? 20;
  const prefix = settings.prefix ?? "FAC";
  const { data: numberData, error: numberError } = await s.rpc("next_invoice_number", {
    ws,
    prefix,
  });
  if (numberError) throw new Error(`Numérotation: ${numberError.message}`);

  // Le total doit être la somme des lignes ARRONDIES, sinon le pied de facture
  // ne recolle pas au détail (écart d'un ou deux centimes) et le journal des
  // ventes crédite un montant que le détail ne justifie pas.
  const lineAmounts = group.tournees.map((t) => Math.round(t.revenue_ht * 100) / 100);
  const totalHt = Math.round(lineAmounts.reduce((sum, v) => sum + v, 0) * 100) / 100;
  const totalTva = Math.round(totalHt * tvaRate) / 100;
  const issueDate = new Date().toISOString().slice(0, 10);
  // L'échéance suit le délai contractuel du client (Recouvrement → délais de
  // paiement). Aucun re-plafonnement ici : c'est la valeur enregistrée qui fait
  // foi, sinon la facture porterait une échéance et le recouvrement en
  // calculerait une autre. Le contrôle de légalité se fait à la saisie.
  const termDays = Math.max(0, Math.min(120, Math.round(client?.payment_terms_days ?? 30)));
  const dueDate = new Date(Date.now() + termDays * 86400000).toISOString().slice(0, 10);
  const invoiceId = randomUUID();

  const { error: invError } = await s.from("invoices").insert({
    id: invoiceId,
    workspace: ws,
    company_id: group.company_id,
    client_id: clientId,
    invoice_number: numberData as string,
    status: "Brouillon",
    issue_date: issueDate,
    due_date: dueDate,
    period,
    tva_rate: tvaRate,
    total_ht: totalHt,
    total_tva: totalTva,
    total_ttc: Math.round((totalHt + totalTva) * 100) / 100,
    seller_name: settings?.legal_name ?? null,
    seller_address: settings?.address ?? null,
    seller_siret: settings?.siret ?? null,
    seller_vat: settings?.vat_number ?? null,
    seller_iban: settings?.iban ?? null,
    client_name: client?.name ?? group.client_name,
    client_address: client ? [client.address, [client.postal_code, client.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") : null,
    client_siret: client?.siret ?? null,
  });
  if (invError) throw new Error(`Facture: ${invError.message}`);

  const lines = group.tournees.map((t, index) => ({
    id: randomUUID(),
    invoice_id: invoiceId,
    label: `Tournée ${t.reference} · ${t.name} (${t.scheduled_date})`,
    quantity: 1,
    unit_price: lineAmounts[index],
    total_ht: lineAmounts[index],
    tournee_id: t.id,
    position: index,
  }));
  const { error: linesError } = await s.from("invoice_lines").insert(lines);
  if (linesError) throw new Error(`Lignes: ${linesError.message}`);

  // Revendication atomique : seules les tournées encore non facturées sont prises.
  const { data: claimed, error: markError } = await s
    .from("tournees")
    .update({ billed_invoice_id: invoiceId })
    .in("id", group.tournees.map((t) => t.id))
    .eq("workspace", ws)
    .is("billed_invoice_id", null)
    .select("id");
  if (markError) throw new Error(`Marquage tournées: ${markError.message}`);

  if (!claimed || claimed.length !== group.tournees.length) {
    // Course détectée (double clic / autre onglet) : on annule cette facture.
    await s.from("invoices").delete().eq("id", invoiceId);
    throw new Error("Ces tournées viennent d'être facturées — recharge la page.");
  }

  // Les missions rattachées aux tournées facturées passent « Facturée »
  await s
    .from("missions")
    .update({ billing_status: "Facturee" })
    .eq("workspace", ws)
    .in("tournee_id", claimed.map((t) => t.id));

  return invoiceId;
}
