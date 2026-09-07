import "server-only";
import { revalidatePath } from "next/cache";
import { setFlash } from "@/lib/flash";

/**
 * lib/action-guard.ts — enveloppe des server actions.
 *
 * Toute erreur métier lancée dans l'action (« Société manquante », « Date
 * invalide », « Accès refusé »…) devient un bandeau d'erreur discret au lieu
 * d'une page d'erreur plein écran. Les redirections Next (qui sont
 * techniquement des exceptions) passent, elles, sans être interceptées.
 *
 * Usage :
 *   export const createTask = guard(async function createTask(formData) { … });
 */

type ActionFn<A extends unknown[]> = (...args: A) => Promise<unknown>;

function isNextControlFlow(error: unknown): boolean {
  const digest = (error as { digest?: unknown } | null)?.digest;
  return typeof digest === "string" && (digest.startsWith("NEXT_REDIRECT") || digest.startsWith("NEXT_NOT_FOUND"));
}

export type ActionResult = { ok: true } | { ok: false; error: string };

/**
 * Variante pour les composants client (portail chauffeur) : l'erreur est
 * RENVOYÉE au lieu d'être déposée dans un cookie flash, pour être affichée
 * dans le formulaire sans le fermer.
 */
export function guardResult<A extends unknown[]>(fn: ActionFn<A>): (...args: A) => Promise<ActionResult> {
  return async (...args: A) => {
    try {
      await fn(...args);
      return { ok: true };
    } catch (error) {
      if (isNextControlFlow(error)) throw error;
      const message =
        error instanceof Error && error.message
          ? error.message
          : "Une erreur est survenue — rien n'a été enregistré.";
      console.error("[action]", message);
      return { ok: false, error: message };
    }
  };
}

export function guard<A extends unknown[]>(fn: ActionFn<A>): (...args: A) => Promise<void> {
  return async (...args: A) => {
    try {
      await fn(...args);
    } catch (error) {
      if (isNextControlFlow(error)) throw error;

      const message =
        error instanceof Error && error.message
          ? error.message
          : "Une erreur est survenue — rien n'a été enregistré.";

      // Trace serveur conservée (utile en production), message propre côté écran.
      console.error("[action]", message);
      await setFlash({ kind: "error", message });
      // Force le re-rendu du layout pour que le bandeau apparaisse sans rechargement.
      revalidatePath("/", "layout");
    }
  };
}
