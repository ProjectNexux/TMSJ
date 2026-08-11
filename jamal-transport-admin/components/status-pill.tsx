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
  Critique: "danger"
};

export function StatusPill({ value }: { value: string }) {
  return <span className={`status ${toneByStatus[value] ?? "muted"}`}>{value}</span>;
}
