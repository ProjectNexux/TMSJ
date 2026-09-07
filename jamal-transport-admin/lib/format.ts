export function formatNumber(value: number | null | undefined) {
  return new Intl.NumberFormat("fr-FR").format(value ?? 0);
}

/** Montants d'affichage (tableaux de bord, listes) — arrondis à l'euro. */
export function formatCurrency(value: number | null | undefined) {
  return new Intl.NumberFormat("fr-FR", {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: 0
  }).format(value ?? 0);
}

/**
 * Montants comptables (factures, préfacturation) — 2 décimales obligatoires :
 * le TTC affiché doit toujours être égal au HT + TVA affichés.
 */
export function formatCurrencyExact(value: number | null | undefined) {
  return new Intl.NumberFormat("fr-FR", {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(value ?? 0);
}

export function formatDate(value: string | null | undefined) {
  if (!value) return "Non renseigné";
  return new Intl.DateTimeFormat("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
  }).format(new Date(`${value}T00:00:00`));
}

/** Horodatage (ISO/UTC) affiché en heure de Paris : « 05/09/2026 14:32 ». */
export function formatDateTime(value: string | null | undefined) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  }).format(d);
}

/** Date `yyyy-mm-dd` décalée de `days` jours (calcul calendaire, sans fuseau). */
export function addDaysIso(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
}

/** Premier jour du mois, `months` mois avant `date` (fenêtres glissantes). */
export function monthsBefore(date: string, months: number): string {
  const [y, m] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 - months, 1)).toISOString().slice(0, 10);
}

export function pct(value: number | null | undefined) {
  return `${(value ?? 0).toLocaleString("fr-FR", {
    maximumFractionDigits: 1,
    minimumFractionDigits: 1
  })} %`;
}

/** Date du jour en heure de Paris (et non UTC) — bornes de périodes fiables. */
export function todayParis(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
}

/** Mois courant (yyyy-mm) en heure de Paris — remplace les périodes figées. */
export function currentPeriod(): string {
  return todayParis().slice(0, 7);
}

/** Date d'un timestamp (ISO/UTC) ramenée au jour calendaire parisien. */
export function parisDateOf(timestamp: string | null | undefined): string | null {
  if (!timestamp) return null;
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(d);
}

/** Premier jour du mois suivant — borne haute EXCLUSIVE d'une période yyyy-mm.
 *  Évite les `${period}-31` qui n'existent pas en février et qui casseraient
 *  dès que les colonnes de date passeront du type texte au type date. */
export function nextPeriodStart(period: string): string {
  const [y, m] = period.split("-").map(Number);
  const d = new Date(Date.UTC(y, m, 1));
  return d.toISOString().slice(0, 10);
}

/**
 * Cellule CSV sûre.
 * Deux pièges couverts :
 *  • injection de formule tableur : une valeur TEXTE commençant par = + - @,
 *    ou par un blanc que le tableur supprime avant d'évaluer, est préfixée
 *    d'une apostrophe ;
 *  • les NOMBRES négatifs ne doivent PAS être préfixés, sinon le tableur les
 *    lit comme du texte et les exclut silencieusement des totaux.
 */
export function csvCell(value: unknown): string {
  const raw = String(value ?? "");
  // Un nombre reste un nombre : le préfixer d'une apostrophe le transformerait
  // en texte et il disparaîtrait silencieusement des totaux de la colonne.
  if (/^-?\d+([.,]\d+)?$/.test(raw)) return `"${raw}"`;

  let s = raw.replace(/^[\s\u0000-\u001F]+/, "").replaceAll('"', '""');
  if (/^[=+\-@]/.test(s)) s = `'${s}`;
  return `"${s}"`;
}

/**
 * Nombre destiné à un CSV point-virgule ouvert dans un tableur français :
 * séparateur décimal VIRGULE, sans séparateur de milliers. Avec un point,
 * Excel FR lit la valeur comme du texte et l'exclut des sommes.
 */
export function csvNumber(value: number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "";
  return value.toFixed(decimals).replace(".", ",");
}

/** Sérialise un tableau de lignes en CSV point-virgule avec BOM (Excel FR). */
export function toCsv(rows: unknown[][]): string {
  return `﻿${rows.map((r) => r.map(csvCell).join(";")).join("\r\n")}`;
}
