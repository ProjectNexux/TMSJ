"use client";

import { useFormStatus } from "react-dom";
import type { ReactNode } from "react";

/**
 * Bouton de soumission qui se désactive pendant l'action serveur : évite le
 * double clic (double encaissement, double émission). À placer DANS le
 * <form action={…}> concerné. `confirm` demande une confirmation avant envoi.
 */
export function PendingButton({
  children,
  className = "button",
  pendingLabel = "En cours…",
  confirm,
  title,
}: {
  children: ReactNode;
  className?: string;
  pendingLabel?: string;
  confirm?: string;
  title?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      className={className}
      disabled={pending}
      aria-busy={pending}
      title={title}
      onClick={(event) => {
        if (pending) {
          event.preventDefault();
          return;
        }
        if (confirm && !window.confirm(confirm)) event.preventDefault();
      }}
    >
      {pending ? pendingLabel : children}
    </button>
  );
}
