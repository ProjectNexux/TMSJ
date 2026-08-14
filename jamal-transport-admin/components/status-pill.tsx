const toneByStatus: Record<string, string> = {
  Actif: "good",
  Valide: "good",
  Pret: "good",
  "Pret paie": "good",
  "Envoye comptable": "good",
  Termine: "good",
  "En cours": "info",
  Planifiee: "info",
  Terminee: "good",
  Annulee: "muted",
  Affectee: "info",
  Livree: "good",
  Echec: "danger",
  Brouillon: "warning",
  Envoyee: "info",
  Payee: "good",
  Urgente: "danger",
  Basse: "muted",
  Moyenne: "info",
  "A faire": "warning",
  "A traiter": "warning",
  "A revoir": "warning",
  "A classer": "warning",
  "A valider": "warning",
  "Expire bientot": "warning",
  Haute: "warning",
  Maintenance: "warning",
  Absence: "warning",
  Manquant: "danger",
  Bloque: "danger",
  Critique: "danger",
  /* Conformite : etats d'echeance des pieces reglementaires */
  "A renouveler": "warning",
  Expire: "danger",
  /* Pilotage financier et notifications */
  "Sous seuil": "danger",
  "A perte": "danger",
  Bloquant: "danger",
  Information: "info",
  "Mise en demeure": "danger",
  "Relance 1": "warning",
  "Relance 2": "warning"
};

export function StatusPill({ value }: { value: string }) {
  return <span className={`status ${toneByStatus[value] ?? "muted"}`}>{value}</span>;
}
