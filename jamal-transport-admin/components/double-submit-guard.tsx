"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

/**
 * Garde globale anti double-soumission (monté dans app/layout.tsx, donc actif
 * aussi sur le portail chauffeur).
 *
 * Problème résolu : un double clic sur « Ajouter » (ou un clic pendant que
 * la server action tourne) envoyait deux fois le formulaire ⇒ deux lignes.
 *
 * Fonctionnement : à l'événement `submit` (phase de capture, donc avant les
 * gestionnaires React), on désactive les boutons `type=submit` du formulaire
 * dans un `setTimeout(0)` — APRÈS que le navigateur / React ont constitué le
 * FormData (sinon la valeur du bouton cliqué manquerait). Les boutons sont
 * réactivés :
 *   • au `reset` du formulaire (React 19 remet à zéro un formulaire après
 *     une action réussie) ;
 *   • au changement de page (`usePathname`) ;
 *   • au plus tard après 8 s (action lente ou échouée sans navigation).
 *
 * Exclusions : un formulaire portant `data-no-guard` est ignoré (recherche,
 * filtres GET, formulaires qui gèrent eux-mêmes leur état `pending`).
 *
 * Limite connue : l'attribut `disabled` est posé directement sur le DOM.
 * React ne le connaît pas et ne le retirera pas de lui-même ; un bouton qui
 * rend `disabled={pending}` (useFormStatus) le remettra à jour lui-même à la
 * fin de l'action, ce qui est le comportement voulu.
 */
const RELEASE_AFTER_MS = 8000;

type Guarded = { buttons: HTMLButtonElement[]; timer: number };
const active = new Map<HTMLFormElement, Guarded>();

function release(form: HTMLFormElement) {
  const g = active.get(form);
  if (!g) return;
  window.clearTimeout(g.timer);
  g.buttons.forEach((b) => {
    b.disabled = false;
    b.removeAttribute("data-guard-disabled");
  });
  active.delete(form);
}

function releaseAll() {
  Array.from(active.keys()).forEach(release);
}

export function DoubleSubmitGuard() {
  const pathname = usePathname();

  useEffect(() => {
    function onSubmit(event: Event) {
      const form = event.target;
      if (!(form instanceof HTMLFormElement) || form.hasAttribute("data-no-guard")) return;
      if (event.defaultPrevented) return;
      if (active.has(form)) {
        // Deuxième soumission pendant que la première tourne (touche Entrée,
        // clic sur un autre bouton) : on la bloque.
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      const buttons = Array.from(form.querySelectorAll<HTMLButtonElement>("button[type=submit], button:not([type])")).filter(
        (b) => !b.disabled
      );
      const timer = window.setTimeout(() => release(form), RELEASE_AFTER_MS);
      active.set(form, { buttons, timer });
      // Après la collecte du FormData (valeur du bouton cliqué incluse).
      window.setTimeout(() => {
        if (!active.has(form)) return;
        buttons.forEach((b) => {
          b.disabled = true;
          b.setAttribute("data-guard-disabled", "1");
        });
      }, 0);
    }
    function onReset(event: Event) {
      if (event.target instanceof HTMLFormElement) release(event.target);
    }
    document.addEventListener("submit", onSubmit, true);
    document.addEventListener("reset", onReset, true);
    return () => {
      document.removeEventListener("submit", onSubmit, true);
      document.removeEventListener("reset", onReset, true);
      releaseAll();
    };
  }, []);

  // Changement de page : les formulaires précédents n'ont plus de raison d'être bloqués.
  useEffect(() => {
    releaseAll();
  }, [pathname]);

  return null;
}
