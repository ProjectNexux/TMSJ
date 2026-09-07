"use client";

import { Globe2 } from "lucide-react";
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { setCompanyView } from "@/app/company-view-actions";

/**
 * Bandeau affiché quand un gérant de groupe consulte un écran « groupe »
 * alors que le sélecteur de la barre latérale est positionné sur UNE société.
 *
 * Sans lui, le Hub affiche « Sociétés 1 » et donne l'impression que les
 * autres sociétés ont disparu. Le bandeau nomme le filtre et l'enlève.
 */
export function ViewFilterNotice({ name }: { name: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <div className="view-filter-notice" role="status">
      <Globe2 size={18} aria-hidden="true" />
      <div>
        <strong>Vue filtrée sur {name}</strong>
        <p>Les autres sociétés du groupe existent toujours : elles sont simplement masquées par le sélecteur de la barre latérale.</p>
      </div>
      <button
        type="button"
        className="button secondary"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            await setCompanyView("");
            router.refresh();
          })
        }
      >
        {pending ? "Chargement…" : "Voir tout le groupe"}
      </button>
    </div>
  );
}
