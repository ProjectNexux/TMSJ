/**
 * lib/driving-time.ts — temps de conduite, de travail et de repos.
 *
 * LOGIQUE PURE : aucune base, aucune requête. Reçoit des blocs d'activité,
 * rend des totaux et des infractions. C'est ce qui la rend vérifiable
 * (tests Node : /tmp/stack/tests/unit_rse.js).
 *
 * Deux jeux de règles, parce que le droit n'est pas le même :
 *
 *   • « leger » — VUL de moins de 3,5 t (le cas de Jamal). Le règlement
 *     européen sur le tachygraphe ne s'applique pas ; c'est le Code des
 *     transports (L3312-2) et le décret 83-40 pour le personnel roulant
 *     marchandises : 10 h de travail par jour (12 h UNE fois par semaine),
 *     pause 30 min dès 6 h de travail, 45 min au-delà de 9 h (fractions de
 *     15 min au moins), 11 h de repos entre deux journées, 48 h par semaine,
 *     44 h en moyenne sur 12 semaines, repos hebdomadaire 35 h (24 h + 11 h).
 *
 *   • « lourd » — plus de 3,5 t : règlement CE 561/2006. Conduite 9 h par jour
 *     (10 h deux fois par semaine), 4 h 30 de conduite continue puis 45 min de
 *     pause (fractionnable 15 puis 30, dans cet ordre), 56 h par semaine, 90 h
 *     sur deux semaines, repos journalier 11 h (réduit à 9 h au plus 3 fois
 *     par semaine), repos hebdomadaire 45 h (réduit 24 h).
 *
 * Le relevé est DÉCLARATIF (boutons du chauffeur, début/fin de tournée). Il
 * pilote l'exploitation et fiabilise la paie ; il ne remplace pas un
 * tachygraphe en cas de contrôle sur un poids lourd.
 */

export type ActivityKind = "conduite" | "travail" | "disponibilite" | "repos";

export type ActivityBlock = {
  kind: ActivityKind;
  /** ISO timestamps */
  started_at: string;
  ended_at: string | null;
};

export type RuleProfile = "leger" | "lourd";

export const ACTIVITY_LABELS: Record<ActivityKind, string> = {
  conduite: "Conduite",
  travail: "Travail",
  disponibilite: "Disponibilité",
  repos: "Repos",
};

type Rules = {
  label: string;
  /** Ce que la règle « journée » plafonne : conduite seule, ou travail (conduite + travail). */
  daily_metric: "conduite" | "travail";
  daily_max_min: number;
  daily_extended_min: number;
  extended_per_week: number;
  /** Activité continue maximale avant la pause. */
  continuous_max_min: number;
  /** Pause totale due (cumul de fractions d'au moins `break_fraction_min`). */
  break_min: number;
  break_fraction_min: number;
  /** Lourd : la DERNIÈRE fraction doit faire au moins 30 min (15 + 30 dans cet ordre). */
  break_last_fraction_min: number | null;
  /** Leger : au-delà de `break_extended_after_min` de travail, la pause du jour doit totaliser `break_extended_min`. */
  break_extended_after_min: number | null;
  break_extended_min: number | null;
  weekly_max_min: number;
  biweekly_max_min: number | null;
  /** Leger : 44 h en moyenne sur 12 semaines. */
  average_weekly_max_min: number | null;
  daily_rest_min: number;
  /** Lourd : repos réduit à 9 h, au plus `reduced_rest_per_week` fois par semaine. */
  daily_rest_reduced_min: number | null;
  reduced_rest_per_week: number;
  /** Repos hebdomadaire minimal (réduit) : au moins une coupure de cette durée par semaine. */
  weekly_rest_min: number;
  weekly_rest_normal_min: number;
};

export const RULES: Record<RuleProfile, Rules> = {
  leger: {
    label: "VUL < 3,5 t — Code des transports (personnel roulant)",
    daily_metric: "travail",
    daily_max_min: 10 * 60,
    daily_extended_min: 12 * 60,
    extended_per_week: 1,
    continuous_max_min: 6 * 60,
    break_min: 30,
    break_fraction_min: 15,
    break_last_fraction_min: null,
    break_extended_after_min: 9 * 60,
    break_extended_min: 45,
    weekly_max_min: 48 * 60,
    biweekly_max_min: null,
    average_weekly_max_min: 44 * 60,
    daily_rest_min: 11 * 60,
    daily_rest_reduced_min: null,
    reduced_rest_per_week: 0,
    weekly_rest_min: 35 * 60,
    weekly_rest_normal_min: 35 * 60,
  },
  lourd: {
    label: "Poids lourd — règlement CE 561/2006",
    daily_metric: "conduite",
    daily_max_min: 9 * 60,
    daily_extended_min: 10 * 60,
    extended_per_week: 2,
    continuous_max_min: 270,
    break_min: 45,
    break_fraction_min: 15,
    break_last_fraction_min: 30,
    break_extended_after_min: null,
    break_extended_min: null,
    weekly_max_min: 56 * 60,
    biweekly_max_min: 90 * 60,
    average_weekly_max_min: null,
    daily_rest_min: 11 * 60,
    daily_rest_reduced_min: 9 * 60,
    reduced_rest_per_week: 3,
    weekly_rest_min: 24 * 60,
    weekly_rest_normal_min: 45 * 60,
  },
};

export const RULE_LABELS: Record<string, string> = {
  journee: "Durée journalière dépassée",
  continue: "Pause obligatoire non prise",
  semaine: "Durée hebdomadaire dépassée",
  deux_semaines: "Durée sur deux semaines dépassée",
  moyenne: "Moyenne hebdomadaire dépassée",
  repos: "Repos quotidien insuffisant",
  repos_hebdo: "Repos hebdomadaire insuffisant",
};

const minutes = (a: string, b: string) => Math.max(0, (Date.parse(b) - Date.parse(a)) / 60000);

/** Lundi de la semaine contenant `day` (YYYY-MM-DD). */
export function mondayOfDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return day;
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** Jour calendaire (Paris) d'un instant. */
export function parisDay(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}

/** Instant UTC de minuit (Paris) du jour `day` — sert de borne de fenêtre. */
export function parisMidnightIso(day: string): string {
  for (const offset of [2, 1]) {
    const iso = new Date(Date.parse(`${day}T00:00:00Z`) - offset * 3600000).toISOString();
    if (parisDay(iso) === day) return iso;
  }
  return `${day}T00:00:00Z`;
}

/** Coupe un bloc en morceaux par jour calendaire (Paris) pour les totaux journaliers. */
function splitByDay(block: ActivityBlock, now: string): { day: string; kind: ActivityKind; start: string; end: string }[] {
  const end = block.ended_at ?? now;
  const parts: { day: string; kind: ActivityKind; start: string; end: string }[] = [];
  let cursor = block.started_at;
  let guard = 0;
  while (Date.parse(cursor) < Date.parse(end) && guard++ < 60) {
    const day = parisDay(cursor);
    // minuit Paris suivant : on avance jour par jour en UTC puis on ajuste
    const nextMidnight = new Date(Date.parse(`${day}T00:00:00Z`) + 86400000);
    // Trouve l'instant UTC correspondant à minuit Paris du jour suivant
    const probe = new Date(nextMidnight.getTime() - 3 * 3600000); // -3h : avant minuit Paris quel que soit le DST
    let boundary = probe.getTime();
    while (parisDay(new Date(boundary).toISOString()) === day) boundary += 5 * 60000;
    const segmentEnd = Math.min(boundary, Date.parse(end));
    parts.push({ day, kind: block.kind, start: cursor, end: new Date(segmentEnd).toISOString() });
    cursor = new Date(segmentEnd).toISOString();
  }
  return parts;
}

export type DaySummary = {
  day: string;
  conduite_min: number;
  travail_min: number;
  disponibilite_min: number;
  repos_min: number;
  /** Conduite + travail : l'amplitude d'activité de la journée. */
  activite_min: number;
  /** Plus longue séquence d'activité sans pause suffisante. */
  longest_continuous_min: number;
  /** Pause comptabilisée dans la journée (fractions d'au moins 15 min). */
  pause_min: number;
  first_activity_at: string | null;
  last_activity_at: string | null;
};

export type Violation = {
  rule: string;
  severity: "warning" | "danger";
  reference_date: string;
  detail: string;
};

export type DrivingSummary = {
  profile: RuleProfile;
  days: DaySummary[];
  week_activite_min: number;
  week_conduite_min: number;
  /** Ce qu'il reste avant la pause obligatoire, en minutes (0 = pause due). */
  minutes_before_break: number;
  /** Ce qu'il reste sur la journée en cours. */
  minutes_left_today: number;
  current_kind: ActivityKind | null;
  current_since: string | null;
  violations: Violation[];
};

type Part = { kind: ActivityKind; start: string; end: string };

/**
 * Séquence d'activité continue et pauses fractionnées.
 *
 * Le compteur d'activité repart à zéro quand la pause CUMULÉE depuis la
 * dernière remise à zéro atteint `break_min` ; seules les fractions d'au
 * moins `break_fraction_min` comptent (un arrêt de 5 min n'est pas une
 * pause). Pour le poids lourd, la dernière fraction doit faire 30 min
 * (15 + 30 dans cet ordre, CE 561/2006 art. 7). Un trou sans aucun bloc
 * (téléphone rangé, activité clôturée) compte comme une pause.
 */
function continuousSequence(parts: Part[], rules: Rules, now: string | null): { longest: number; current: number; pause_total: number } {
  const sorted = [...parts].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  let longest = 0;
  let current = 0;
  let pauseAcc = 0;
  let pauseTotal = 0;
  let prevEnd: string | null = null;

  const addPause = (d: number) => {
    if (d < rules.break_fraction_min) return;
    pauseAcc += d;
    pauseTotal += d;
    const lastOk = rules.break_last_fraction_min === null || d >= rules.break_last_fraction_min || d >= rules.break_min;
    if (pauseAcc >= rules.break_min && lastOk) {
      current = 0;
      pauseAcc = 0;
    }
  };

  for (const p of sorted) {
    if (prevEnd) addPause(minutes(prevEnd, p.start));
    const d = minutes(p.start, p.end);
    const counts = rules.daily_metric === "conduite" ? p.kind === "conduite" : p.kind === "conduite" || p.kind === "travail";
    if (counts) {
      current += d;
      longest = Math.max(longest, current);
    } else if (p.kind === "repos" || p.kind === "disponibilite") {
      addPause(d);
    }
    prevEnd = p.end;
  }
  // Rien en cours depuis un moment : ce trou est une pause (état « maintenant »).
  if (now && prevEnd && Date.parse(now) > Date.parse(prevEnd)) addPause(minutes(prevEnd, now));
  return { longest, current, pause_total: pauseTotal };
}

function summarizeDay(day: string, parts: Part[], rules: Rules): DaySummary {
  const sorted = [...parts].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const sum = (k: ActivityKind) => sorted.filter((p) => p.kind === k).reduce((s, p) => s + minutes(p.start, p.end), 0);
  const seq = continuousSequence(sorted, rules, null);
  const active = sorted.filter((p) => p.kind !== "repos");
  return {
    day,
    conduite_min: sum("conduite"),
    travail_min: sum("travail"),
    disponibilite_min: sum("disponibilite"),
    repos_min: sum("repos"),
    activite_min: sum("conduite") + sum("travail"),
    longest_continuous_min: seq.longest,
    pause_min: seq.pause_total,
    first_activity_at: active[0]?.start ?? null,
    last_activity_at: active.length ? active[active.length - 1].end : null,
  };
}

/**
 * Résume l'activité d'un chauffeur et détecte les infractions sur la période
 * couverte par les blocs (une semaine, ou deux pour la règle bi-hebdo).
 * `now` sert à clore le bloc en cours.
 */
export function summarizeDriving(blocks: ActivityBlock[], profile: RuleProfile, now: string): DrivingSummary {
  const rules = RULES[profile];
  const parts = blocks.flatMap((b) => splitByDay(b, now));
  const byDay = new Map<string, Part[]>();
  for (const p of parts) byDay.set(p.day, [...(byDay.get(p.day) ?? []), p]);
  const days = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, list]) => summarizeDay(day, list, rules));

  const violations: Violation[] = [];
  const open = blocks.find((b) => !b.ended_at) ?? null;
  const metric = (d: DaySummary) => (rules.daily_metric === "conduite" ? d.conduite_min : d.activite_min);

  // Journée
  let extendedUsed = 0;
  for (const d of days) {
    const m = metric(d);
    if (m > rules.daily_extended_min) {
      violations.push({ rule: "journee", severity: "danger", reference_date: d.day, detail: `${fmt(m)} d'activité (plafond absolu ${fmt(rules.daily_extended_min)})` });
    } else if (m > rules.daily_max_min) {
      extendedUsed += 1;
      if (extendedUsed > rules.extended_per_week) {
        violations.push({ rule: "journee", severity: "danger", reference_date: d.day, detail: `${fmt(m)} — journée prolongée utilisée plus de ${rules.extended_per_week} fois cette semaine` });
      } else {
        violations.push({ rule: "journee", severity: "warning", reference_date: d.day, detail: `${fmt(m)} (au-delà de ${fmt(rules.daily_max_min)}, dans la limite de ${fmt(rules.daily_extended_min)})` });
      }
    }
    if (d.longest_continuous_min > rules.continuous_max_min) {
      const split = rules.break_last_fraction_min !== null ? ` (ou ${rules.break_fraction_min} + ${rules.break_last_fraction_min})` : "";
      violations.push({ rule: "continue", severity: "danger", reference_date: d.day, detail: `${fmt(d.longest_continuous_min)} sans pause de ${rules.break_min} min${split} (maximum ${fmt(rules.continuous_max_min)})` });
    } else if (
      rules.break_extended_after_min !== null &&
      rules.break_extended_min !== null &&
      d.activite_min > rules.break_extended_after_min &&
      d.pause_min < rules.break_extended_min
    ) {
      // VUL : au-delà de 9 h de travail, la pause du jour doit totaliser 45 min.
      violations.push({ rule: "continue", severity: "danger", reference_date: d.day, detail: `${fmt(d.activite_min)} de travail avec ${fmt(d.pause_min)} de pause (${rules.break_extended_min} min dues au-delà de ${fmt(rules.break_extended_after_min)})` });
    }
  }

  // Repos quotidien : sur les blocs BRUTS (non coupés à minuit, sinon une
  // tournée de nuit produirait un faux « 0 h de repos »). Une amplitude va du
  // premier début à la dernière fin ; le repos dans les 24 h qui suivent son
  // début vaut min(trou suivant, 24 h − amplitude). Il doit faire 11 h ; le
  // poids lourd peut le réduire à 9 h au plus 3 fois par semaine.
  const minRest = rules.daily_rest_reduced_min ?? rules.daily_rest_min;
  // Un trou plus court que ça n'est pas un repos : il reste dans l'amplitude.
  const gapClosesSpan = Math.max(60, minRest - 120);
  const active = blocks
    .filter((b) => b.kind !== "repos")
    .map((b) => ({ start: b.started_at, end: b.ended_at ?? now }))
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const spans: { start: string; end: string; gap: number | null }[] = [];
  for (const a of active) {
    const last = spans[spans.length - 1];
    if (last && minutes(last.end, a.start) >= gapClosesSpan) {
      last.gap = minutes(last.end, a.start);
      spans.push({ start: a.start, end: a.end, gap: null });
    } else if (last) {
      last.end = Date.parse(a.end) > Date.parse(last.end) ? a.end : last.end;
    } else {
      spans.push({ start: a.start, end: a.end, gap: null });
    }
  }
  const reducedByWeek = new Map<string, number>();
  for (const sp of spans) {
    const span = minutes(sp.start, sp.end);
    const restWindow = 24 * 60 - span;
    // Dernière amplitude, suite inconnue : on ne juge que si elle est déjà trop longue.
    const rest = sp.gap === null ? restWindow : Math.min(sp.gap, restWindow);
    if (sp.gap === null && rest >= minRest) continue;
    const day = parisDay(sp.start);
    if (rest < minRest) {
      violations.push({
        rule: "repos",
        severity: rest < minRest - 120 ? "danger" : "warning",
        reference_date: day,
        detail: `${fmt(span)} d'amplitude, ${fmt(Math.max(0, rest))} de repos (minimum ${fmt(minRest)}${rules.daily_rest_reduced_min !== null ? ` réduit, ${fmt(rules.daily_rest_min)} normal` : ""})`,
      });
    } else if (rest < rules.daily_rest_min) {
      const week = mondayOfDay(day);
      const n = (reducedByWeek.get(week) ?? 0) + 1;
      reducedByWeek.set(week, n);
      if (n > rules.reduced_rest_per_week) {
        violations.push({
          rule: "repos",
          severity: "danger",
          reference_date: day,
          detail: `Repos réduit de ${fmt(rest)} — ${n}e de la semaine (${rules.reduced_rest_per_week} maximum entre deux repos hebdomadaires)`,
        });
      }
    }
  }

  // Semaine (les blocs reçus couvrent au plus la fenêtre demandée : une semaine ou deux)
  // Datée du lundi de la fenêtre : une seule infraction par semaine, même si
  // le dépassement grossit chaque jour (le détail est mis à jour, pas dupliqué).
  const weekTotal = days.reduce((s, d) => s + metric(d), 0);
  const weekKey = days.length > 0 ? mondayOfDay(days[0].day) : mondayOfDay(parisDay(now));
  if (days.length > 0 && days.length <= 7 && weekTotal > rules.weekly_max_min) {
    violations.push({ rule: "semaine", severity: "danger", reference_date: weekKey, detail: `${fmt(weekTotal)} sur la semaine (maximum ${fmt(rules.weekly_max_min)})` });
  }
  if (rules.biweekly_max_min !== null && days.length > 7 && weekTotal > rules.biweekly_max_min) {
    violations.push({ rule: "deux_semaines", severity: "danger", reference_date: weekKey, detail: `${fmt(weekTotal)} sur deux semaines (maximum ${fmt(rules.biweekly_max_min)})` });
  }

  // État courant (séquence en cours sur les parts du jour, trou jusqu'à maintenant compris)
  const today = parisDay(now);
  const todaySummary = days.find((d) => d.day === today);
  const continuousNow = todaySummary ? continuousSequence(byDay.get(today) ?? [], rules, open ? null : now).current : 0;

  return {
    profile,
    days,
    week_activite_min: days.reduce((s, d) => s + d.activite_min, 0),
    week_conduite_min: days.reduce((s, d) => s + d.conduite_min, 0),
    minutes_before_break: Math.max(0, rules.continuous_max_min - continuousNow),
    minutes_left_today: Math.max(0, rules.daily_max_min - (todaySummary ? metric(todaySummary) : 0)),
    current_kind: open?.kind ?? null,
    current_since: open?.started_at ?? null,
    violations,
  };
}

/**
 * Repos hebdomadaire : dans une semaine TERMINÉE où le chauffeur a travaillé,
 * il doit exister une coupure sans activité d'au moins `weekly_rest_min`
 * (24 h PL réduit, 35 h VUL) qui touche la semaine. Les blocs reçus doivent
 * couvrir au moins la veille du lundi ; la coupure qui suit le dernier bloc
 * est mesurée jusqu'à `now` (un lundi non encore chargé ne crée donc jamais
 * de fausse alerte). Rendu en warning : le relevé est déclaratif.
 */
export function weeklyRestViolation(blocks: ActivityBlock[], weekStart: string, profile: RuleProfile, now: string): Violation | null {
  const rules = RULES[profile];
  const ws = Date.parse(parisMidnightIso(weekStart));
  const weekEndDay = new Date(ws + 7 * 86400000 + 3 * 3600000).toISOString().slice(0, 10);
  const we = Date.parse(parisMidnightIso(weekEndDay));
  if (Date.parse(now) < we) return null; // semaine en cours : on ne juge pas encore

  const active = blocks
    .filter((b) => b.kind !== "repos")
    .map((b) => ({ start: Date.parse(b.started_at), end: Date.parse(b.ended_at ?? now) }))
    .sort((a, b) => a.start - b.start);
  if (!active.some((a) => a.end > ws && a.start < we)) return null; // pas travaillé cette semaine

  // Intervalles fusionnés, puis coupures entre eux (+ avant le premier bloc
  // depuis la veille du lundi, + après le dernier jusqu'à maintenant).
  const merged: { start: number; end: number }[] = [];
  for (const a of active) {
    const last = merged[merged.length - 1];
    if (last && a.start <= last.end) last.end = Math.max(last.end, a.end);
    else merged.push({ ...a });
  }
  const gaps: { start: number; end: number }[] = [{ start: ws - 86400000, end: merged[0].start }];
  for (let i = 0; i + 1 < merged.length; i++) gaps.push({ start: merged[i].end, end: merged[i + 1].start });
  gaps.push({ start: merged[merged.length - 1].end, end: Date.parse(now) });

  const required = rules.weekly_rest_min * 60000;
  const longest = gaps
    .filter((g) => g.end > ws && g.start < we)
    .reduce((m, g) => Math.max(m, g.end - g.start), 0);
  if (longest >= required) return null;
  return {
    rule: "repos_hebdo",
    severity: "warning",
    reference_date: weekStart,
    detail: `Plus longue coupure ${fmt(longest / 60000)} sur la semaine (minimum ${fmt(rules.weekly_rest_min)}${rules.weekly_rest_normal_min !== rules.weekly_rest_min ? ` réduit, ${fmt(rules.weekly_rest_normal_min)} normal` : ""})`,
  };
}

/**
 * Moyenne hebdomadaire (VUL : 44 h sur 12 semaines). On ne dispose souvent
 * que de quelques semaines : le résultat est un warning indicatif tant que
 * les 12 semaines ne sont pas observées.
 */
export function averageWeeklyViolation(weekTotalsMin: number[], profile: RuleProfile, referenceDate: string): Violation | null {
  const rules = RULES[profile];
  if (rules.average_weekly_max_min === null || weekTotalsMin.length === 0) return null;
  const avg = weekTotalsMin.reduce((s, x) => s + x, 0) / weekTotalsMin.length;
  if (avg <= rules.average_weekly_max_min) return null;
  const partial = weekTotalsMin.length < 12 ? ` — indicatif, ${weekTotalsMin.length} semaine(s) observée(s) sur 12` : "";
  return {
    rule: "moyenne",
    severity: "warning",
    reference_date: referenceDate,
    detail: `${fmt(avg)} en moyenne par semaine (maximum ${fmt(rules.average_weekly_max_min)})${partial}`,
  };
}

/** « 4 h 30 » */
export function fmt(min: number): string {
  const total = Math.round(min); // arrondi AVANT la division, sinon « 3 h 60 »
  const h = Math.floor(total / 60);
  const m = total % 60;
  return m === 0 ? `${h} h` : `${h} h ${String(m).padStart(2, "0")}`;
}
