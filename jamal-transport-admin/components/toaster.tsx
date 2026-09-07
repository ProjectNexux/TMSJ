"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import type { Flash } from "@/lib/flash";

const COOKIE = "jt_flash";

/** Lit le cookie de message et l'efface aussitôt (il ne doit être vu qu'une fois). */
function takeCookieFlash(): Flash | null {
  const row = document.cookie.split("; ").find((c) => c.startsWith(`${COOKIE}=`));
  if (!row) return null;
  document.cookie = `${COOKIE}=; Max-Age=0; Path=/; SameSite=Lax`;
  try {
    const parsed = JSON.parse(decodeURIComponent(row.slice(COOKIE.length + 1))) as Partial<Flash>;
    if (parsed && typeof parsed.message === "string" && parsed.kind) return { kind: parsed.kind, message: parsed.message };
  } catch {
    /* cookie corrompu : ignoré */
  }
  return null;
}

/**
 * Bandeau de message éphémère (aucune dépendance).
 *
 * Deux sources, parce qu'une server action ne re-rend pas toujours le layout :
 *   • le flash lu côté serveur au chargement de la page (`flash`) ;
 *   • le cookie déposé par une action, relu ici juste après (sinon le message
 *     n'était jamais affiché, et restait 30 s à réapparaître ailleurs).
 * Dans les deux cas le cookie est effacé dès l'affichage.
 */
export function Toaster({ flash }: { flash: Flash | null }) {
  const [current, setCurrent] = useState<Flash | null>(null);
  const timer = useRef<number | null>(null);

  function show(next: Flash) {
    setCurrent(next);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCurrent(null), next.kind === "error" ? 9000 : 5000);
  }

  // Message rendu par le serveur : on l'affiche et on retire le cookie.
  useEffect(() => {
    takeCookieFlash();
    if (flash) show(flash);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flash?.kind, flash?.message]);

  // Message déposé par une action pendant que la page est ouverte.
  useEffect(() => {
    const id = window.setInterval(() => {
      const next = takeCookieFlash();
      if (next) show(next);
    }, 250); // rapide : le message doit apparaître juste après l'action, pas une seconde plus tard
    return () => {
      window.clearInterval(id);
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, []);

  if (!current) return null;

  const Icon =
    current.kind === "success" ? CheckCircle2 : current.kind === "error" ? XCircle : current.kind === "warning" ? AlertTriangle : Info;

  return (
    <div className={`toast toast-${current.kind}`} role={current.kind === "error" ? "alert" : "status"}>
      <Icon size={18} aria-hidden="true" />
      <span>{current.message}</span>
      <button type="button" className="toast-close" onClick={() => setCurrent(null)} aria-label="Fermer">
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
