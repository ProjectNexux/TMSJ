"use client";

import { useFormStatus } from "react-dom";
import type { ReactNode } from "react";

/**
 * Bouton de soumission partagé : désactivé pendant l'action serveur (évite le
 * double clic → double écriture) avec un libellé d'attente. À placer DANS le
 * <form action={…}> concerné. `confirm` demande une confirmation avant envoi.
 * Version commune de app/facturation/pending-button.tsx.
 */
export function PendingButton({
  children,
  className = "button",
  pendingLabel = "En cours…",
  confirm,
  title,
  name,
  value,
}: {
  children: ReactNode;
  className?: string;
  pendingLabel?: string;
  confirm?: string;
  title?: string;
  name?: string;
  value?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      className={className}
      disabled={pending}
      aria-busy={pending}
      title={title}
      name={name}
      value={value}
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
