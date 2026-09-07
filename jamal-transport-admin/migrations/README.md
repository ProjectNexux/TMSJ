# Migrations SQL de l'audit pré-bêta (septembre 2026)

**Déjà appliquées sur ta base Supabase `kuesdjrmeyhfyuismzvw` (TMSJa)** — ce dossier
est la copie de référence, à rejouer seulement sur une nouvelle base (nouveau
projet Supabase, base de test) ou si tu restaures une sauvegarde antérieure.

Ordre d'application (chaque fichier est idempotent, rejouable sans risque) :

| Fichier | Ce qu'il fait |
|---|---|
| `10_facturation.sql` | Brouillons sans numéro, numérotation à l'émission, avoirs, encaissement atomique, un seul compte par défaut, index anti-double-encaissement |
| `20_exploitation.sql` | Mode de facturation des tournées, annulation motivée, km réels, modèle de mission enrichi (créneaux, contacts, palettes, réf. commande, ordre de passage), n° TVA et archivage client, part carburant véhicule, index anti-double-réservation chauffeur/véhicule, unicité état des lieux et POD |
| `30_perf.sql` | 25 index, vue de rentabilité et agrégats SQL (tournées, grand livre, factures, alertes de marge) |
| `40_social.sql` | Pré-paie : origine des heures, champs saisis à la main, bornes, réparation des paniers repas mis à 0 par l'ancien bug |
| `50_scope.sql` | Société sur le journal d'audit + verrouillage des droits d'exécution |
| `60_agregats_volume.sql` | Agrégats pour les gros volumes : chauffeurs poids lourds, CA par client, activité chauffeur du mois |
| `70_search_path.sql` | Hygiène : `search_path` figé sur toutes les fonctions |

Application manuelle : dashboard Supabase → SQL Editor → coller le contenu → Run,
dans l'ordre des numéros.
