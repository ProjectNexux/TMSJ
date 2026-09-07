/**
 * middleware.ts — protection des routes via Supabase Auth.
 *
 * • /login et /suivi/<token> sont publics (le suivi client n'expose que des
 *   informations non sensibles — voir lib/tracking.ts)
 * • un compte chauffeur (app_metadata.app_role = "chauffeur" — jamais
 *   user_metadata, qui est réinscriptible par l'utilisateur) est cantonné à
 *   /chauffeur ; le back-office lui est fermé, et inversement.
 *
 * Le middleware ne cloisonne que les CHEMINS. Les écritures du back-office sont
 * en plus gardées à la source par requireBackOffice() (lib/session.ts) : une
 * server action est résolue par son identifiant, pas par l'URL appelée.
 */

import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// /vendor : fichiers statiques embarqués (Leaflet), servis sans session.
const PUBLIC_PREFIXES = ["/login", "/suivi", "/auth", "/api/suivi", "/api/cron", "/vendor"];

export async function middleware(request: NextRequest) {
  let response = NextResponse.next({ request });
  const { pathname } = request.nextUrl;

  const isPublic = PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  // La déconnexion vit sous /login mais ne doit JAMAIS être court-circuitée
  // par la redirection « déjà connecté » (sinon le bouton ne fait rien).
  const isSignOut = pathname.startsWith("/login/signout");
  const isLoginPage = pathname.startsWith("/login") && !isSignOut;
  const isDriverArea = pathname.startsWith("/chauffeur");

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!url || !key) {
    return isPublic ? response : NextResponse.redirect(new URL("/login", request.url));
  }

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (cookiesToSet) => {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options)
        );
      },
    },
  });

  // getUser() valide le JWT auprès du serveur Supabase (pas juste le cookie).
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Pages publiques par nature (suivi client) ou de transition (liens email,
  // définition du mot de passe, déconnexion) : jamais redirigées.
  // /api/cron est protégé par son propre secret (lib/cron-auth.ts), pas par une session.
  if (
    pathname.startsWith("/suivi") ||
    pathname.startsWith("/api/suivi") ||
    pathname.startsWith("/api/cron") ||
    pathname.startsWith("/auth") ||
    pathname.startsWith("/vendor") ||
    isSignOut
  )
    return response;

  if (!user) {
    return isLoginPage ? response : NextResponse.redirect(new URL("/login", request.url));
  }

  // Rôle lu dans app_metadata : non modifiable par l'utilisateur
  const meta = (user.app_metadata ?? {}) as { app_role?: string; company_id?: string; site_id?: string };
  const rawRole = meta.app_role;
  const isDriver = rawRole === "chauffeur";
  // Moindre privilège : un compte SANS rôle configuré n'entre nulle part.
  // Périmètre incomplet = aucun accès (fail-closed) — même règle que
  // readScope() (lib/workspace.ts) : un gérant de société sans société ou un
  // chef de site sans site est traité comme un compte sans rôle.
  const hasRole =
    ["chauffeur", "gerant_societe", "chef_site", "gerant_groupe", "back_office"].includes(rawRole ?? "") &&
    !(rawRole === "gerant_societe" && !meta.company_id) &&
    !(rawRole === "chef_site" && !meta.site_id);
  if (!hasRole) {
    return pathname.startsWith("/compte-en-attente")
      ? response
      : NextResponse.redirect(new URL("/compte-en-attente", request.url));
  }
  if (pathname.startsWith("/compte-en-attente")) {
    return NextResponse.redirect(new URL(isDriver ? "/chauffeur" : "/", request.url));
  }

  if (isLoginPage) {
    return NextResponse.redirect(new URL(isDriver ? "/chauffeur" : "/", request.url));
  }
  // Cloisonnement chauffeur ↔ back-office
  if (isDriver && !isDriverArea) return NextResponse.redirect(new URL("/chauffeur", request.url));
  if (!isDriver && isDriverArea) return NextResponse.redirect(new URL("/", request.url));

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon\\.ico|.*\\.(?:png|jpg|svg|ico|webp)$).*)"],
};
