import { Trash2 } from "lucide-react";
import { PendingButton } from "@/components/pending-button";

/**
 * Bouton de suppression de ligne, identique partout.
 *
 * La confirmation est OBLIGATOIRE : la suppression est le seul geste de
 * l'application qui ne se rattrape pas. Le texte doit nommer ce qui va
 * disparaître, pas demander « êtes-vous sûr ? ».
 *
 * Le refus, lui, vient du serveur : l'action vérifie ce qui dépend de l'objet
 * et renvoie un message qui dit quoi faire à la place (archiver, annuler…).
 */
export function DeleteButton({
  action,
  id,
  quoi,
  redirectTo,
  compact = true,
}: {
  /** Server action à appeler ; elle reçoit `id` dans le FormData. */
  action: (formData: FormData) => void | Promise<void>;
  id: string;
  /** Ce qui va disparaître, à la première personne du texte : « le site Rungis ». */
  quoi: string;
  redirectTo?: string;
  /** false = bouton avec libellé visible (fiche), true = icône seule (tableau). */
  compact?: boolean;
}) {
  return (
    <form action={action} className="inline-form">
      <input type="hidden" name="id" value={id} />
      {redirectTo ? <input type="hidden" name="redirect_to" value={redirectTo} /> : null}
      <PendingButton
        className="button delete"
        pendingLabel="Suppression…"
        confirm={`Supprimer ${quoi} ? Cette action est définitive.`}
        title={`Supprimer ${quoi}`}
      >
        <Trash2 size={compact ? 14 : 16} aria-hidden="true" />
        {compact ? null : "Supprimer"}
      </PendingButton>
    </form>
  );
}
