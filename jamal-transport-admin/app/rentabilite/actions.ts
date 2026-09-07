"use server";

import { guard } from "@/lib/action-guard";
import { revalidatePath } from "next/cache";
import { supa } from "@/lib/db";
import { requireGroupAdmin } from "@/lib/session";
import { logAudit } from "@/lib/audit";

/**
 * Seuil d'alerte de marge d'une société : en dessous, une tournée remonte dans
 * « Tournées sous le seuil ». Le seuil est porté par la société (et non global)
 * car chaque structure a ses propres coûts fixes.
 *
 * Note : `companies` est une table commune aux deux espaces (demo/reel) — c'est
 * le seul référentiel partagé, comme les sites. Le seuil est donc lui aussi
 * commun, ce qui est voulu : c'est un paramètre de la société, pas de l'activité.
 */
export const saveMarginThreshold = guard(async function saveMarginThreshold(formData: FormData) {
  await requireGroupAdmin();

  const companyId = String(formData.get("company_id") ?? "").trim();
  if (!companyId) throw new Error("Société manquante.");

  const raw = String(formData.get("margin_alert_pct") ?? "").replace(",", ".");
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) throw new Error("Seuil invalide.");
  const pct = Math.max(0, Math.min(100, Math.round(parsed * 10) / 10));

  const { data, error } = await supa()
    .from("companies")
    .update({ margin_alert_pct: pct })
    .eq("id", companyId)
    .select("id, name")
    .maybeSingle();
  if (error) throw new Error(`Supabase [margin threshold]: ${error.message}`);
  if (!data) throw new Error("Société introuvable.");

  // `companies` étant commune aux deux espaces, le changement se répercute sur
  // l'espace réel même s'il est fait depuis le compte de test : la trace est
  // donc écrite dans les DEUX journaux, sinon la modification serait invisible
  // côté réel.
  const detail = `Seuil d'alerte de marge de ${data.name} → ${pct} % (paramètre commun aux deux espaces)`;
  await logAudit("update", "companies", companyId, detail, "demo");
  await logAudit("update", "companies", companyId, detail, "reel");

  revalidatePath("/rentabilite");
  revalidatePath("/");
});
