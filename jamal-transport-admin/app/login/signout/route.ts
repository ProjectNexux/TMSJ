import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createSupabaseServerClient } from "@/lib/supabase-auth";
import { requestOrigin } from "@/lib/request-origin";
import { COMPANY_VIEW_COOKIE } from "@/lib/workspace";

/**
 * Déconnexion : POST uniquement (formulaires du shell, du portail chauffeur
 * et de la page d'attente). Un simple lien GET forgé depuis un site tiers
 * (image, iframe) pourrait sinon déconnecter l'exploitant à son insu (CSRF).
 */
export async function POST(request: Request) {
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut();
  // La vue société du gérant de groupe ne doit pas survivre à la session.
  (await cookies()).delete(COMPANY_VIEW_COOKIE);
  return NextResponse.redirect(new URL("/login", requestOrigin(request)), { status: 303 });
}

function methodNotAllowed() {
  return NextResponse.json({ error: "method_not_allowed" }, { status: 405, headers: { Allow: "POST" } });
}

export const GET = methodNotAllowed;
export const HEAD = methodNotAllowed;
export const PUT = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const PATCH = methodNotAllowed;
