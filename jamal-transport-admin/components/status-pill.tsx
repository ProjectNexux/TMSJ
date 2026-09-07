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
  /* Conformité : états d'échéance des pièces réglementaires */
  "A renouveler": "warning",
  Expire: "danger",
  /* Pilotage financier et notifications */
  "Sous seuil": "danger",
  "Sans chauffeur": "warning",
  "A perte": "danger",
  Bloquant: "danger",
  Information: "info",
  "Mise en demeure": "danger",
  "Relance 1": "warning",
  "Relance 2": "warning",
  Sorti: "muted"
};

/**
 * Les statuts sont stockés SANS accent en base (valeurs techniques stables) ;
 * ils s'affichent avec leur orthographe française. Ne jamais utiliser ces
 * libellés pour comparer ou écrire un statut.
 */
const labelByStatus: Record<string, string> = {
  Planifiee: "Planifiée",
  Terminee: "Terminée",
  Annulee: "Annulée",
  Affectee: "Affectée",
  Livree: "Livrée",
  Echec: "Échec",
  Envoyee: "Envoyée",
  Payee: "Payée",
  Valide: "Validé",
  Pret: "Prêt",
  "Pret paie": "Prêt paie",
  "Envoye comptable": "Envoyé comptable",
  Termine: "Terminé",
  "A faire": "À faire",
  "A traiter": "À traiter",
  "A revoir": "À revoir",
  "A classer": "À classer",
  "A valider": "À valider",
  "A renouveler": "À renouveler",
  "A facturer": "À facturer",
  "A perte": "À perte",
  "Expire bientot": "Expire bientôt",
  Expire: "Expiré",
  Bloque: "Bloqué",
  Facturee: "Facturée",
  Immobilise: "Immobilisé",
  Reserve: "Réservé",
  Vendu: "Vendu"
};

/** Libellé affichable d'un statut (accentué) — sans changer la valeur stockée. */
export function statusLabel(value: string): string {
  return labelByStatus[value] ?? value;
}

export function StatusPill({ value }: { value: string }) {
  return <span className={`status ${toneByStatus[value] ?? "muted"}`}>{statusLabel(value)}</span>;
}

/**
 * Libellés affichables des catégories de pièces et de documents.
 * Comme pour les statuts, la valeur stockée reste sans accent : seul
 * l'affichage est corrigé, aucune migration n'est nécessaire.
 */
const labelByCategory: Record<string, string> = {
  "Visite medicale": "Visite médicale",
  "Titre de sejour": "Titre de séjour",
  "Carte grise": "Carte grise",
  "Controle technique": "Contrôle technique",
  "Copie conforme": "Copie conforme",
  Operations: "Opérations",
  "Vigilance URSSAF": "Vigilance URSSAF",
  "Attestation formation": "Attestation formation",
  "Assurance RC pro": "Assurance RC pro",
  "Licence de transport": "Licence de transport",
  "Kbis": "Kbis",
  "Attestation fiscale": "Attestation fiscale",
  "Attestation sociale": "Attestation sociale",
  Societe: "Société",
  Salarie: "Salarié",
  Vehicule: "Véhicule",
  "Sous-traitant": "Sous-traitant",
  Revision: "Révision",
  Entretien: "Entretien",
  Assurance: "Assurance",
  "Non renseigne": "Non renseigné",
  "Reglementaire": "Réglementaire",
  "Securite": "Sécurité",
  "Qualite": "Qualité",
};

/** Libellé affichable d'une catégorie de document — sans changer la valeur stockée. */
export function categoryLabel(value: string | null | undefined): string {
  if (!value) return "—";
  return labelByCategory[value] ?? value;
}
