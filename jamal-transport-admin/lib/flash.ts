import "server-only";
import { cookies } from "next/headers";

/**
 * lib/flash.ts — message éphémère après une action serveur.
 *
 * Le problème résolu : une server action qui échoue lançait une exception,
 * et Next affichait la page d'erreur plein écran (app/error.tsx) — pour une
 * date mal saisie. Ici, l'action dépose un message dans un cookie de 30 s ;
 * le layout racine le lit au rendu suivant et le passe au petit bandeau
 * client (components/toaster.tsx). Le message survit à une redirection.
 *
 * Le cookie est lisible par le navigateur : le bandeau client l'affiche puis
 * l'efface immédiatement. Il ne contient que le texte montré à l'écran.
 */

export type FlashKind = "success" | "error" | "info" | "warning";
export type Flash = { kind: FlashKind; message: string };

export const FLASH_COOKIE = "jt_flash";
const COOKIE = FLASH_COOKIE;
const KINDS: FlashKind[] = ["success", "error", "info", "warning"];

export async function setFlash(flash: Flash): Promise<void> {
  const store = await cookies();
  store.set(COOKIE, JSON.stringify({ kind: flash.kind, message: flash.message.slice(0, 400) }), {
    // Lisible par le navigateur : c'est le bandeau (components/toaster.tsx) qui
    // l'affiche et l'efface. Sans cela, un message déposé par une action qui ne
    // re-rend pas le layout n'était jamais montré (bug vu à l'audit), et le
    // cookie restait 30 s, faisant réapparaître l'erreur sur les pages suivantes.
    // Le contenu n'est pas sensible : c'est le texte affiché à l'écran.
    httpOnly: false,
    sameSite: "lax",
    path: "/",
    maxAge: 30,
  });
}

/** Lit puis efface le message. À appeler dans le layout racine (RSC). */
export async function consumeFlash(): Promise<Flash | null> {
  const store = await cookies();
  const raw = store.get(COOKIE)?.value;
  if (!raw) return null;
  try {
    store.delete(COOKIE);
  } catch {
    // Pendant le rendu d'une page, Next refuse d'écrire un cookie : le bandeau
    // client l'efface (document.cookie) dès qu'il l'a affiché.
    // Pendant le rendu d'une page, Next refuse d'écrire un cookie : c'est le
    // client (components/toaster.tsx) qui appelle POST /api/flash pour
    // l'effacer réellement, sinon le message réapparaîtrait sur les pages
    // suivantes pendant 30 s.
  }
  try {
    const parsed = JSON.parse(raw) as Partial<Flash>;
    if (parsed && typeof parsed.message === "string" && KINDS.includes(parsed.kind as FlashKind)) {
      return { kind: parsed.kind as FlashKind, message: parsed.message };
    }
  } catch {
    /* cookie corrompu : ignoré */
  }
  return null;
}

export const flashSuccess = (message: string) => setFlash({ kind: "success", message });
export const flashError = (message: string) => setFlash({ kind: "error", message });
export const flashInfo = (message: string) => setFlash({ kind: "info", message });
export const flashWarning = (message: string) => setFlash({ kind: "warning", message });
