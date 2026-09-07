"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { guard } from "@/lib/action-guard";
import { supa } from "@/lib/db";
import { getScope, getWorkspace } from "@/lib/workspace";
import { findInScope } from "@/lib/scope";
import { requireBackOffice, requireFinance } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { flashSuccess, setFlash } from "@/lib/flash";
import { detectAndStoreViolations } from "@/lib/rse";

function value(formData: FormData, key: string) {
  const raw = formData.get(key);
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

const KINDS = ["conduite", "travail", "disponibilite", "repos"];

/** Convertit « 2026-08-31T07:30 » saisi en heure de Paris en instant UTC. */
function parisLocalToIso(local: string): string {
  // Secondes optionnelles : certains navigateurs les ajoutent au datetime-local
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2})?$/.exec(local);
  if (!m) throw new Error("Date ou heure invalide.");
  const guess = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00Z`);
  // Offset Paris à cet instant (1 h ou 2 h) : on lit l'heure Paris du candidat
  // et on corrige l'écart. Deux passes suffisent, y compris aux changements d'heure.
  let iso = guess;
  for (let i = 0; i < 2; i++) {
    const parts = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(iso));
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
    const shown = Date.parse(`${get("year")}-${get("month")}-${get("day")}T${get("hour").replace("24", "00")}:${get("minute")}:00Z`);
    iso -= shown - guess;
  }
  return new Date(iso).toISOString();
}

/** Acquitte une infraction : elle sort des notifications, reste dans l'historique. */
export const acknowledgeViolation = guard(async function acknowledgeViolation(formData: FormData) {
  const user = await requireBackOffice();
  const ws = await getWorkspace();
  const scope = await getScope();
  const id = value(formData, "violation_id") ?? "";

  const { data: v } = await supa().from("driving_violations").select("id, employee_id, rule, reference_date").eq("id", id).eq("workspace", ws).maybeSingle();
  if (!v) throw new Error("Infraction introuvable.");
  if (!(await findInScope("employees", v.employee_id, ws, scope))) throw new Error("Hors de ton périmètre.");

  const { error } = await supa()
    .from("driving_violations")
    .update({ acknowledged_at: new Date().toISOString(), acknowledged_by: user.email })
    .eq("id", id)
    .eq("workspace", ws);
  if (error) throw new Error(`Acquittement : ${error.message}`);

  await logAudit("acknowledge_violation", "driving_violations", id, `${v.rule} du ${v.reference_date} · salarié ${v.employee_id}`);
  await flashSuccess("Infraction acquittée.");
  revalidatePath("/social/temps-conduite");
  revalidatePath("/notifications");
});

/** Saisie ou correction manuelle d'un bloc d'activité (chauffeur sans téléphone, oubli…). */
export const addManualActivity = guard(async function addManualActivity(formData: FormData) {
  const user = await requireBackOffice();
  const ws = await getWorkspace();
  const scope = await getScope();

  const employeeId = value(formData, "employee_id") ?? "";
  const kind = value(formData, "kind") ?? "";
  if (!KINDS.includes(kind)) throw new Error("Activité invalide.");
  const emp = await findInScope("employees", employeeId, ws, scope);
  if (!emp) throw new Error("Salarié introuvable ou hors de ton périmètre.");

  const start = parisLocalToIso(value(formData, "started_at") ?? "");
  const end = parisLocalToIso(value(formData, "ended_at") ?? "");
  if (Date.parse(end) <= Date.parse(start)) throw new Error("La fin doit être après le début.");
  if (Date.parse(end) - Date.parse(start) > 24 * 3600000) throw new Error("Un bloc ne peut pas dépasser 24 h.");
  if (Date.parse(end) > Date.now() + 60000) throw new Error("Impossible de saisir dans le futur.");

  // Pas de chevauchement avec un bloc existant : sinon les totaux doublent.
  const { data: overlap } = await supa()
    .from("driver_activities")
    .select("id, kind, started_at, ended_at")
    .eq("workspace", ws)
    .eq("employee_id", employeeId)
    .lt("started_at", end)
    .or(`ended_at.is.null,ended_at.gt.${start}`)
    .limit(1);
  if (overlap && overlap.length > 0) {
    const o = overlap[0];
    throw new Error(`Chevauche un bloc existant (${o.kind} à partir du ${new Date(o.started_at).toLocaleString("fr-FR", { timeZone: "Europe/Paris" })}). Supprime-le d'abord.`);
  }

  const id = randomUUID();
  const { error } = await supa().from("driver_activities").insert({
    id,
    workspace: ws,
    employee_id: employeeId,
    kind,
    started_at: start,
    ended_at: end,
    source: "manual",
    note: value(formData, "note")?.slice(0, 200) ?? null,
  });
  if (error) throw new Error(`Saisie : ${error.message}`);

  await logAudit("add_driver_activity", "driver_activities", id, `${kind} ${start} → ${end} pour ${employeeId} par ${user.email}`);
  await flashSuccess("Bloc d'activité enregistré.");
  revalidatePath("/social/temps-conduite");
});

/** Supprime un bloc (saisie manuelle ou erreur du chauffeur). Tracé dans le journal. */
export const deleteActivity = guard(async function deleteActivity(formData: FormData) {
  const user = await requireBackOffice();
  const ws = await getWorkspace();
  const scope = await getScope();
  const id = value(formData, "activity_id") ?? "";

  const { data: a } = await supa().from("driver_activities").select("id, employee_id, kind, started_at, ended_at, source").eq("id", id).eq("workspace", ws).maybeSingle();
  if (!a) throw new Error("Bloc introuvable.");
  if (!(await findInScope("employees", a.employee_id, ws, scope))) throw new Error("Hors de ton périmètre.");

  const { error } = await supa().from("driver_activities").delete().eq("id", id).eq("workspace", ws);
  if (error) throw new Error(`Suppression : ${error.message}`);

  await logAudit("delete_driver_activity", "driver_activities", id, `${a.kind} ${a.started_at} → ${a.ended_at ?? "en cours"} (${a.source}) supprimé par ${user.email}`);
  await flashSuccess("Bloc supprimé.");
  revalidatePath("/social/temps-conduite");
});

/** Clôt l'activité en cours d'un chauffeur qui a oublié de passer en repos. */
export const closeOpenActivity = guard(async function closeOpenActivity(formData: FormData) {
  const user = await requireBackOffice();
  const ws = await getWorkspace();
  const scope = await getScope();
  const employeeId = value(formData, "employee_id") ?? "";
  if (!(await findInScope("employees", employeeId, ws, scope))) throw new Error("Salarié introuvable ou hors de ton périmètre.");

  const { data, error } = await supa()
    .from("driver_activities")
    .update({ ended_at: new Date().toISOString() })
    .eq("workspace", ws)
    .eq("employee_id", employeeId)
    .is("ended_at", null)
    .select("id");
  if (error) throw new Error(`Clôture : ${error.message}`);
  if (!data || data.length === 0) {
    await setFlash({ kind: "warning", message: "Aucune activité en cours pour ce chauffeur." });
  } else {
    await logAudit("close_driver_activity", "driver_activities", data[0].id, `clôturé par ${user.email}`);
    await flashSuccess("Activité clôturée : le chauffeur est hors service.");
  }
  revalidatePath("/social/temps-conduite");
  revalidatePath("/chauffeur", "layout");
});

/** Profil de règles d'une société : VUL (< 3,5 t) ou poids lourd. */
export const setCompanyRseProfile = guard(async function setCompanyRseProfile(formData: FormData) {
  const user = await requireFinance();
  const scope = await getScope();
  const companyId = value(formData, "company_id") ?? "";
  const profile = value(formData, "rse_profile") === "lourd" ? "lourd" : "leger";
  if (scope.role === "gerant_societe" && scope.company_id !== companyId) throw new Error("Hors de ton périmètre.");

  const { error } = await supa().from("companies").update({ rse_profile: profile }).eq("id", companyId);
  if (error) throw new Error(`Profil : ${error.message}`);

  await logAudit("set_rse_profile", "companies", companyId, `${profile} par ${user.email}`);
  await flashSuccess(profile === "lourd" ? "Règles poids lourd (CE 561/2006) appliquées." : "Règles VUL (Code du travail) appliquées.");
  revalidatePath("/social/temps-conduite");
});

/** Lance la détection des infractions maintenant (le cron le fait chaque nuit). */
export const recomputeViolations = guard(async function recomputeViolations() {
  await requireFinance();
  const ws = await getWorkspace();
  const r = await detectAndStoreViolations(ws);
  await flashSuccess(`${r.drivers} chauffeur(s) analysé(s) · ${r.found} infraction(s) sur 2 semaines · ${r.inserted} nouvelle(s), ${r.updated} mise(s) à jour.`);
  revalidatePath("/social/temps-conduite");
  revalidatePath("/notifications");
});
