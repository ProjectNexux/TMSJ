import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase-auth";
import { requestOrigin } from "@/lib/request-origin";

/**
 * Point d'arrivée unique des liens envoyés par email : réinitialisation de
 * mot de passe, invitation, lien magique.
 *
 * Supabase y renvoie soit `?code=` (flux PKCE), soit `?token_hash=&type=`
 * (ancien flux). Dans les deux cas on obtient une session, écrite en cookie
 * — ce qui n'est possible que dans un Route Handler, pas dans une page —
 * puis on continue vers `next`.
 *
 * `next` est borné à un chemin interne : impossible de forger un lien qui
 * renverrait vers un domaine tiers après authentification.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const origin = requestOrigin(request);
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type");
  const rawNext = url.searchParams.get("next") ?? "/";
  const next = rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : "/";

  const supabase = await createSupabaseServerClient();

  let failed = false;
  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    failed = Boolean(error);
  } else if (tokenHash && (type === "recovery" || type === "invite" || type === "magiclink" || type === "email")) {
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
    failed = Boolean(error);
  } else {
    failed = true;
  }

  if (failed) {
    return NextResponse.redirect(new URL("/login/mot-de-passe-oublie?error=lien_expire", origin));
  }
  return NextResponse.redirect(new URL(next, origin));
}
