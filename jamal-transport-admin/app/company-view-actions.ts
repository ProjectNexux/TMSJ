"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { supa } from "@/lib/db";
import { guard } from "@/lib/action-guard";
import { requireUser } from "@/lib/session";
import { COMPANY_VIEW_COOKIE } from "@/lib/workspace";

/**
 * « Vue société » du gérant de groupe (sélecteur de la barre latérale).
 *
 * Le choix est un simple cookie lu par readScope() (lib/workspace.ts) : la
 * société choisie devient le company_id du périmètre, donc toutes les listes
 * et tous les indicateurs se restreignent d'eux-mêmes. Ce n'est PAS un droit
 * : un gérant de société n'a pas de sélecteur, et un cookie forgé par un
 * autre rôle est ignoré par readScope.
 *
 * @param companyId id de la société, ou "" pour « Toutes les sociétés ».
 */
export const setCompanyView = guard(async function setCompanyView(companyId: string) {
  const user = await requireUser();
  if (user.role !== "gerant_groupe") throw new Error("Le choix de la société est réservé au gérant du groupe.");

  const store = await cookies();
  if (!companyId) {
    store.delete(COMPANY_VIEW_COOKIE);
  } else {
    const { data } = await supa().from("companies").select("id").eq("id", companyId).maybeSingle();
    if (!data) throw new Error("Société inconnue.");
    store.set(COMPANY_VIEW_COOKIE, companyId, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
    });
  }
  // Tout l'écran dépend du périmètre : on re-rend le layout entier.
  revalidatePath("/", "layout");
});
