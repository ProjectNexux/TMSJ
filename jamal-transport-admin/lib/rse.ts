/**
 * lib/rse.ts — accès aux données de temps de conduite (RSE).
 *
 * La logique de calcul est dans lib/driving-time.ts (pure). Ici on lit les
 * blocs d'activité (`driver_activities`), le profil de règles de la société
 * (`companies.rse_profile`) et les infractions mémorisées
 * (`driving_violations`), et on assemble ce que les écrans affichent.
 *
 * Chaîne de bout en bout :
 *   chauffeur (boutons / début-fin de tournée) → driver_activities
 *   → summarizeDriving → écran /social/temps-conduite (temps réel)
 *   → cron quotidien → driving_violations → notifications → acquittement.
 */

import { randomUUID } from "node:crypto";
import { supa, unwrap } from "@/lib/db";
import { scopedSupa } from "@/lib/scope";
import { getScope, getWorkspace } from "@/lib/workspace";
import { parisDateOf, todayParis } from "@/lib/format";
import {
  summarizeDriving,
  weeklyRestViolation,
  averageWeeklyViolation,
  parisMidnightIso,
  type ActivityBlock,
  type ActivityKind,
  type DrivingSummary,
  type RuleProfile,
  type Violation,
} from "@/lib/driving-time";

export const DRIVING_ROLES = ["Chauffeur livreur", "Chef d'equipe"];

export type ActivityRow = ActivityBlock & {
  id: string;
  source: string;
  tournee_id: string | null;
  note: string | null;
};

export function normalizeProfile(value: string | null | undefined): RuleProfile {
  return value === "lourd" ? "lourd" : "leger";
}

/** Lundi (Paris) de la semaine contenant `day` (YYYY-MM-DD). */
export function mondayOf(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return mondayOf(todayParis());
  const dow = (d.getUTCDay() + 6) % 7; // lundi = 0
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return addDays(todayParis(), n);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Minuit Paris d'un jour, en UTC — borne de fenêtre (le découpage exact est fait par summarizeDriving). */
const parisDayStartIso = parisMidnightIso;

/**
 * `.in("employee_id", ids)` passe par l'URL : au-delà d'une centaine d'ids
 * (≈ 400 chauffeurs) PostgREST refuse la requête. On interroge par lots.
 */
export const ID_BATCH = 100;
export async function inBatches<T>(ids: string[], run: (batch: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += ID_BATCH) out.push(...(await run(ids.slice(i, i + ID_BATCH))));
  return out;
}

async function loadBlocks(ws: string, employeeIds: string[], fromDay: string, toDayExclusive: string): Promise<Map<string, ActivityRow[]>> {
  const map = new Map<string, ActivityRow[]>();
  if (employeeIds.length === 0) return map;
  const fromIso = parisDayStartIso(fromDay);
  const toIso = parisDayStartIso(toDayExclusive);

  // Un bloc compte s'il chevauche la fenêtre : commencé avant la fin ET
  // (non terminé OU terminé après le début).
  const rows = await inBatches(employeeIds, async (batch) =>
    unwrap<any[]>(
      await supa()
        .from("driver_activities")
        .select("id, employee_id, kind, started_at, ended_at, source, tournee_id, note")
        .eq("workspace", ws)
        .in("employee_id", batch)
        .lt("started_at", toIso)
        .or(`ended_at.is.null,ended_at.gte.${fromIso}`)
        .order("started_at", { ascending: true }),
      "driver activities"
    )
  );

  for (const r of rows) {
    const list = map.get(r.employee_id) ?? [];
    list.push({ id: r.id, kind: r.kind, started_at: r.started_at, ended_at: r.ended_at, source: r.source, tournee_id: r.tournee_id, note: r.note });
    map.set(r.employee_id, list);
  }
  return map;
}

/**
 * PTAC > 3,5 t ⇒ poids lourd. La colonne `vehicles.ptac` est saisie en
 * tonnes (3.5, 7.2) ; on accepte aussi une saisie en kg (3500, 7200).
 */
export function isHeavyPtac(ptac: number | null | undefined): boolean {
  if (ptac === null || ptac === undefined) return false;
  return ptac >= 100 ? ptac > 3500 : ptac > 3.5;
}

/**
 * Chauffeurs ayant conduit un poids lourd (PTAC > 3,5 t) sur une tournée de
 * la fenêtre : une seule requête pour tous. Le profil de la société reste le
 * défaut ; un VUL-iste qui prend un porteur passe aux règles CE 561/2006
 * pour toute la fenêtre (règle la plus stricte, pas de mélange de profils
 * dans une même semaine).
 */
async function heavyDriversInWindow(ws: string, employeeIds: string[], fromDay: string, toDayExclusive: string): Promise<Set<string>> {
  const heavy = new Set<string>();
  if (employeeIds.length === 0) return heavy;
  // Agrégation en base (fonction heavy_drivers) : charger les tournées de la
  // fenêtre ne passe pas à l'échelle d'une messagerie (des milliers de lignes).
  const { data, error } = await supa().rpc("heavy_drivers", {
    p_workspace: ws,
    p_from: fromDay,
    p_to_exclusive: toDayExclusive,
  });
  if (error) throw new Error(`Supabase [heavy_drivers]: ${error.message}`);
  const wanted = new Set(employeeIds);
  for (const row of (data ?? []) as { driver_id: string }[]) {
    if (wanted.has(row.driver_id)) heavy.add(row.driver_id);
  }
  return heavy;
}

function profileFor(companyProfile: string | null | undefined, employeeId: string, heavy: Set<string>): RuleProfile {
  return heavy.has(employeeId) ? "lourd" : normalizeProfile(companyProfile);
}

/** Tronque les blocs à la fenêtre [fromIso, toIso) pour que les totaux hebdo restent justes. */
function clipBlocks(blocks: ActivityBlock[], fromDay: string, toDayExclusive: string, now: string): ActivityBlock[] {
  const from = Date.parse(parisDayStartIso(fromDay));
  const to = Math.min(Date.parse(parisDayStartIso(toDayExclusive)), Date.parse(now));
  const out: ActivityBlock[] = [];
  for (const b of blocks) {
    const s = Math.max(Date.parse(b.started_at), from);
    const rawEnd = b.ended_at ? Date.parse(b.ended_at) : Date.parse(now);
    const e = Math.min(rawEnd, to);
    if (e <= s) continue;
    // On garde ended_at null pour le bloc en cours (état « en ce moment »)
    const stillOpen = !b.ended_at && rawEnd <= to;
    out.push({ kind: b.kind, started_at: new Date(s).toISOString(), ended_at: stillOpen ? null : new Date(e).toISOString() });
  }
  return out;
}

/**
 * Résumé d'une semaine [weekStart, weekStart+7). Les règles journée /
 * pause / semaine sont calculées sur la semaine seule (sinon un 8e jour
 * fausserait le plafond hebdomadaire) ; le repos entre le dimanche
 * précédent et le lundi est vérifié à part, avec la veille.
 */
function summarizeWeek(rows: ActivityBlock[], weekStart: string, profile: RuleProfile, now: string): DrivingSummary {
  const weekEnd = addDays(weekStart, 7);
  const week = summarizeDriving(clipBlocks(rows, weekStart, weekEnd, now), profile, now);
  const bridge = summarizeDriving(clipBlocks(rows, addDays(weekStart, -1), addDays(weekStart, 1), now), profile, now);
  const seen = new Set(week.violations.map((v) => `${v.rule}|${v.reference_date}`));
  const restViolations = bridge.violations.filter(
    (v) => v.rule === "repos" && v.reference_date >= addDays(weekStart, -1) && !seen.has(`${v.rule}|${v.reference_date}`)
  );
  // Repos hebdomadaire : sur les blocs bruts (la coupure peut chevaucher le lundi suivant).
  const weeklyRest = weeklyRestViolation(rows, weekStart, profile, now);
  // Le bloc en cours a été tronqué au début de la fenêtre : on rend son vrai début.
  const rawOpen = rows.find((b) => !b.ended_at) ?? null;
  return {
    ...week,
    current_kind: rawOpen?.kind ?? null,
    current_since: rawOpen?.started_at ?? null,
    violations: [...restViolations, ...week.violations, ...(weeklyRest ? [weeklyRest] : [])],
  };
}

/* ── Portail chauffeur ─────────────────────────────────────────────────────── */

export type DriverRseStatus = {
  profile: RuleProfile;
  current_kind: ActivityKind | null;
  current_since: string | null;
  minutes_before_break: number;
  minutes_left_today: number;
  today_activite_min: number;
  today_conduite_min: number;
  week_activite_min: number;
  week_conduite_min: number;
  today_violations: Violation[];
};

/** État RSE du chauffeur connecté, pour la barre d'activité du mobile. */
export async function getDriverRseStatus(ws: string, employeeId: string): Promise<DriverRseStatus> {
  const s = supa();
  const now = new Date().toISOString();
  const today = todayParis();
  const monday = mondayOf(today);

  const [{ data: emp }, heavy, blocksMap] = await Promise.all([
    s.from("employees").select("company_id, companies(rse_profile)").eq("id", employeeId).maybeSingle(),
    heavyDriversInWindow(ws, [employeeId], addDays(monday, -1), addDays(today, 1)),
    // Semaine en cours + la veille (pour le repos entre deux journées)
    loadBlocks(ws, [employeeId], addDays(monday, -1), addDays(today, 1)),
  ]);
  const profile = profileFor((emp as any)?.companies?.rse_profile, employeeId, heavy);
  const blocks = blocksMap.get(employeeId) ?? [];
  const summary = summarizeWeek(blocks, monday, profile, now);
  const todaySummary = summary.days.find((d) => d.day === today);

  return {
    profile,
    current_kind: summary.current_kind,
    current_since: summary.current_since,
    minutes_before_break: summary.minutes_before_break,
    minutes_left_today: summary.minutes_left_today,
    today_activite_min: todaySummary?.activite_min ?? 0,
    today_conduite_min: todaySummary?.conduite_min ?? 0,
    week_activite_min: summary.week_activite_min,
    week_conduite_min: summary.week_conduite_min,
    // Le repos est daté du début de l'amplitude : une nuit débordante est
    // datée de la veille, on la montre quand même.
    today_violations: summary.violations.filter((v) => v.reference_date === today || (v.rule === "repos" && v.reference_date === addDays(today, -1))),
  };
}

/* ── Back-office ───────────────────────────────────────────────────────────── */

export type DriverWeek = {
  employee_id: string;
  name: string;
  company_name: string;
  site_id: string;
  site_name: string;
  profile: RuleProfile;
  summary: DrivingSummary;
  activities: ActivityRow[];
  /** Nombre d'infractions mémorisées non acquittées (toutes dates). */
  open_violations: number;
  /** Infractions calculées à l'instant sur la semaine affichée (le contrôle nocturne n'a pas forcément tourné). */
  live_violations: number;
};

export type StoredViolation = {
  id: string;
  employee_id: string;
  driver_name: string;
  rule: string;
  severity: "warning" | "danger";
  reference_date: string;
  detail: string | null;
  acknowledged_at: string | null;
  acknowledged_by: string | null;
};

export type RseOverview = {
  week_start: string;
  week_end: string;
  days: string[];
  drivers: DriverWeek[];
  violations: StoredViolation[];
  companies: { id: string; name: string; rse_profile: RuleProfile }[];
  /** Sites du périmètre, pour le filtre de l'écran. */
  sites: { id: string; name: string; company_name: string }[];
  /** Filtres appliqués (renvoyés tels quels pour l'écran). */
  site_id: string | null;
  employee_id: string | null;
};

export type RseOverviewFilters = { week?: string | null; site?: string | null; employee?: string | null };

/**
 * Vue hebdomadaire des chauffeurs du périmètre, filtrable par site et par
 * chauffeur (`?site`, `?employee`) : à 50+ chauffeurs, tout charger d'un
 * coup rendait l'écran illisible et lent.
 */
export async function getRseOverview(filters: RseOverviewFilters | string | null = null): Promise<RseOverview> {
  const f: RseOverviewFilters = typeof filters === "string" || filters === null ? { week: filters } : filters;
  const ws = await getWorkspace();
  const scope = await getScope();
  const db = await scopedSupa();
  const now = new Date().toISOString();
  const today = todayParis();
  const weekStart = f.week && /^\d{4}-\d{2}-\d{2}$/.test(f.week) ? mondayOf(f.week) : mondayOf(today);
  const weekEndExclusive = addDays(weekStart, 7);
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const siteId = f.site && /^[\w-]{1,64}$/.test(f.site) ? f.site : null;
  const employeeId = f.employee && /^[\w-]{1,64}$/.test(f.employee) ? f.employee : null;

  let employeesQuery = db
    .from("employees")
    .select("id, first_name, last_name, status, site_id, companies(name, rse_profile), sites(name)")
    .eq("workspace", ws)
    .in("role", DRIVING_ROLES)
    .neq("status", "Sorti")
    .order("last_name", { ascending: true });
  if (siteId) employeesQuery = employeesQuery.eq("site_id", siteId);
  if (employeeId) employeesQuery = employeesQuery.eq("id", employeeId);

  const [employeesRes, companiesRes, sitesRes] = await Promise.all([
    employeesQuery,
    (scope.company_id
      ? db.from("companies").select("id, name, rse_profile").eq("id", scope.company_id)
      : db.from("companies").select("id, name, rse_profile")
    ).order("name", { ascending: true }),
    db.from("sites").select("id, name, companies(name)").eq("workspace", ws).order("name", { ascending: true }),
  ]);
  const employees = unwrap<any[]>(employeesRes, "rse employees");
  const companies = unwrap<any[]>(companiesRes, "rse companies");
  const sites = unwrap<any[]>(sitesRes, "rse sites");
  const ids = employees.map((e) => e.id);

  // Veille incluse pour le repos entre deux journées ; lendemain inclus pour
  // le repos hebdomadaire qui se termine le lundi suivant.
  const from = addDays(weekStart, -1);
  const toExclusive = addDays(weekEndExclusive, 1);
  const [blocks, heavy, violationsRows, openRows] = await Promise.all([
    loadBlocks(ws, ids, from, toExclusive),
    heavyDriversInWindow(ws, ids, from, toExclusive),
    inBatches(ids, async (batch) =>
      unwrap<any[]>(
        await supa()
          .from("driving_violations")
          .select("id, employee_id, rule, severity, reference_date, detail, acknowledged_at, acknowledged_by")
          .eq("workspace", ws)
          .in("employee_id", batch)
          .gte("reference_date", addDays(weekStart, -28))
          .order("reference_date", { ascending: false }),
        "driving violations"
      )
    ),
    inBatches(ids, async (batch) =>
      unwrap<any[]>(
        await supa().from("driving_violations").select("employee_id").eq("workspace", ws).in("employee_id", batch).is("acknowledged_at", null),
        "open violations"
      )
    ),
  ]);
  const openCounts = new Map<string, number>();
  for (const r of openRows) openCounts.set(r.employee_id, (openCounts.get(r.employee_id) ?? 0) + 1);

  const drivers: DriverWeek[] = employees.map((e) => {
    const profile = profileFor(e.companies?.rse_profile, e.id, heavy);
    const rows = blocks.get(e.id) ?? [];
    const summary = summarizeWeek(rows, weekStart, profile, now);
    return {
      employee_id: e.id,
      name: `${e.first_name} ${e.last_name}`,
      company_name: e.companies?.name ?? "",
      site_id: e.site_id,
      site_name: e.sites?.name ?? "",
      profile,
      summary,
      activities: rows.filter((r) => {
        const d = parisDateOf(r.started_at) ?? "";
        return d >= weekStart && d < weekEndExclusive;
      }),
      open_violations: openCounts.get(e.id) ?? 0,
      live_violations: summary.violations.length,
    };
  });

  const nameOf = new Map(drivers.map((d) => [d.employee_id, d.name]));
  const violations: StoredViolation[] = violationsRows.map((v) => ({
    id: v.id,
    employee_id: v.employee_id,
    driver_name: nameOf.get(v.employee_id) ?? v.employee_id,
    rule: v.rule,
    severity: v.severity === "danger" ? "danger" : "warning",
    reference_date: v.reference_date,
    detail: v.detail,
    acknowledged_at: v.acknowledged_at,
    acknowledged_by: v.acknowledged_by,
  }));

  return {
    week_start: weekStart,
    week_end: addDays(weekStart, 6),
    days,
    drivers,
    violations,
    companies: companies.map((c) => ({ id: c.id, name: c.name, rse_profile: normalizeProfile(c.rse_profile) })),
    sites: sites.map((x) => ({ id: x.id, name: x.name, company_name: x.companies?.name ?? "" })),
    site_id: siteId,
    employee_id: employeeId,
  };
}

/* ── Détection et mémorisation des infractions (cron + bouton) ─────────────── */

/**
 * Recalcule les infractions des 14 derniers jours pour tous les chauffeurs de
 * l'espace et les enregistre. Une infraction déjà connue (même chauffeur, même
 * règle, même date) n'est PAS réécrite : son acquittement est conservé.
 */
export async function detectAndStoreViolations(ws: string): Promise<{ drivers: number; found: number; inserted: number; updated: number }> {
  const s = supa();
  const now = new Date().toISOString();
  const today = todayParis();
  const monday = mondayOf(today);
  // Deux semaines pleines alignées sur le lundi : semaine précédente + semaine en cours.
  const from = addDays(monday, -8);
  const toExclusive = addDays(today, 1);

  const employees = unwrap<any[]>(
    await s.from("employees").select("id, companies(rse_profile)").eq("workspace", ws).in("role", DRIVING_ROLES).neq("status", "Sorti"),
    "rse employees"
  );
  const ids = employees.map((e) => e.id);
  const [blocks, heavy] = await Promise.all([loadBlocks(ws, ids, from, toExclusive), heavyDriversInWindow(ws, ids, from, toExclusive)]);

  const found: { employee_id: string; v: Violation }[] = [];
  for (const e of employees) {
    const rows = blocks.get(e.id) ?? [];
    if (rows.length === 0) continue;
    const profile = profileFor(e.companies?.rse_profile, e.id, heavy);

    // Semaine en cours et semaine précédente ; puis la fenêtre de 14 jours
    // pour la règle « deux semaines » des poids lourds et la moyenne des VUL.
    const weekTotals: number[] = [];
    for (const weekStart of [monday, addDays(monday, -7)]) {
      const sum = summarizeWeek(rows, weekStart, profile, now);
      for (const v of sum.violations) found.push({ employee_id: e.id, v });
      if (weekStart !== monday) weekTotals.push(sum.week_activite_min); // semaine en cours incomplète : exclue de la moyenne
    }
    if (profile === "lourd") {
      const sum = summarizeDriving(clipBlocks(rows, addDays(monday, -7), toExclusive, now), profile, now);
      for (const v of sum.violations.filter((x) => x.rule === "deux_semaines")) found.push({ employee_id: e.id, v });
    } else {
      const avg = averageWeeklyViolation(weekTotals, profile, addDays(monday, -7));
      if (avg) found.push({ employee_id: e.id, v: avg });
    }
  }

  // Dédoublonnage (une même journée peut apparaître dans deux fenêtres)
  const unique = new Map<string, { employee_id: string; v: Violation }>();
  for (const f of found) unique.set(`${f.employee_id}|${f.v.rule}|${f.v.reference_date}`, f);

  let inserted = 0;
  let updated = 0;
  if (unique.size > 0) {
    // Déjà connues ? On met à jour gravité et détail (une journée qui
    // s'allonge passe de « à surveiller » à « bloquant ») sans créer de
    // doublon ; l'acquittement est conservé sauf si la gravité monte.
    const existing = unwrap<any[]>(
      await s
        .from("driving_violations")
        .select("id, employee_id, rule, reference_date, severity, detail, acknowledged_at")
        .eq("workspace", ws)
        .gte("reference_date", addDays(from, -1)),
      "existing violations"
    );
    const known = new Map(existing.map((r) => [`${r.employee_id}|${r.rule}|${r.reference_date}`, r]));

    const toInsert: Record<string, unknown>[] = [];
    for (const [key, f] of unique) {
      const prev = known.get(key);
      if (!prev) {
        toInsert.push({ id: randomUUID(), workspace: ws, employee_id: f.employee_id, rule: f.v.rule, severity: f.v.severity, reference_date: f.v.reference_date, detail: f.v.detail });
        continue;
      }
      if (prev.severity === f.v.severity && prev.detail === f.v.detail) continue;
      const escalated = prev.severity === "warning" && f.v.severity === "danger";
      const patch: Record<string, unknown> = { severity: f.v.severity, detail: f.v.detail };
      if (escalated && prev.acknowledged_at) {
        patch.acknowledged_at = null;
        patch.acknowledged_by = null;
      }
      const { error } = await s.from("driving_violations").update(patch).eq("id", prev.id);
      if (error) throw new Error(`Infractions : ${error.message}`);
      updated += 1;
    }
    if (toInsert.length > 0) {
      const { error } = await s.from("driving_violations").insert(toInsert);
      if (error) throw new Error(`Infractions : ${error.message}`);
      inserted = toInsert.length;
    }
  }

  return { drivers: employees.length, found: unique.size, inserted, updated };
}

/**
 * Infractions non acquittées de l'espace, limitées au périmètre du compte
 * (pour le centre de notifications). Sans session (cron), périmètre = tout.
 */
export async function getOpenViolations(ws: string): Promise<StoredViolation[]> {
  const db = await scopedSupa();
  const inScope = unwrap<{ id: string }[]>(
    await db.from("employees").select("id").eq("workspace", ws).in("role", DRIVING_ROLES).neq("status", "Sorti"),
    "rse employees in scope"
  );
  if (inScope.length === 0) return [];

  const rows = (
    await inBatches(
      inScope.map((e) => e.id),
      async (batch) =>
        unwrap<any[]>(
          await supa()
            .from("driving_violations")
            .select("id, employee_id, rule, severity, reference_date, detail, acknowledged_at, acknowledged_by, employees(first_name, last_name)")
            .eq("workspace", ws)
            .in("employee_id", batch)
            .is("acknowledged_at", null)
            .order("reference_date", { ascending: false })
            .limit(50),
          "open driving violations"
        )
    )
  )
    .sort((a, b) => String(b.reference_date).localeCompare(String(a.reference_date)))
    .slice(0, 50);
  return rows.map((v) => ({
    id: v.id,
    employee_id: v.employee_id,
    driver_name: v.employees ? `${v.employees.first_name} ${v.employees.last_name}` : v.employee_id,
    rule: v.rule,
    severity: v.severity === "danger" ? "danger" : "warning",
    reference_date: v.reference_date,
    detail: v.detail,
    acknowledged_at: v.acknowledged_at,
    acknowledged_by: v.acknowledged_by,
  }));
}
