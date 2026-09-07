# TMSJ — Jamal Transport

Logiciel de gestion de transport (TMS) du groupe Jamal Transport : Direct Trans,
NexRoute et Vecta Express.

Il couvre la chaîne complète — commande client, tournée, exécution par le
chauffeur sur téléphone, facturation, encaissement — et les obligations qui
vont avec : temps de conduite, conformité réglementaire, préparation de la paie.

## Sommaire

- [Ce que fait l'application](#ce-que-fait-lapplication)
- [Pile technique](#pile-technique)
- [Démarrer en local](#démarrer-en-local)
- [Variables d'environnement](#variables-denvironnement)
- [Déployer sur Vercel](#déployer-sur-vercel)
- [Les deux espaces de données](#les-deux-espaces-de-données)
- [Rôles et permissions](#rôles-et-permissions)

## Ce que fait l'application

**Exploitation** — planning hebdomadaire, tournées et missions, sous-traitance,
affectation chauffeur / véhicule avec détection des conflits.

**Portail chauffeur** — application mobile séparée : pointage d'activité
(conduite, travail, disponibilité, repos), état des lieux photo au départ et au
retour, suivi des livraisons, preuve de livraison, déclaration des pleins.

**Finance** — préfacturation, facturation avec mentions légales, avoirs,
recouvrement avec balance âgée, trésorerie et projection 13 semaines,
comptabilité, rentabilité par client, véhicule, chauffeur et société.

**Social et conformité** — dossiers salariés, temps de conduite avec détection
automatique des infractions (Code du travail pour le VUL, règlement CE 561/2006
pour le poids lourd), licences de transport, copies conformes, attestations de
vigilance des sous-traitants, préparation des variables de paie.

## Pile technique

| | |
|---|---|
| Framework | Next.js 15 (App Router, Server Actions) |
| Langage | TypeScript |
| Base de données | Supabase (PostgreSQL) |
| Authentification | Supabase Auth |
| Fichiers | Supabase Storage (buckets privés) |
| Hébergement | Vercel |

Node.js 20 ou plus est requis.

## Démarrer en local

```bash
npm install
cp .env.example .env.local   # puis remplir les valeurs
npm run dev
```

L'application démarre sur `http://localhost:3000`.

Les autres commandes :

```bash
npm run build   # compilation de production
npm start       # sert la compilation de production
npm run check   # lint
```

## Variables d'environnement

Le détail de chaque variable — à quoi elle sert, comment la générer — est dans
[`.env.example`](.env.example). En résumé :

**Obligatoires**

| Variable | Rôle |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | URL du projet Supabase |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Clé publique (navigateur) |
| `SUPABASE_SECRET_KEY` | Clé serveur — contourne RLS, ne jamais exposer |
| `APP_ENC_KEY` | Chiffrement des données sensibles (32 octets base64) |
| `CRON_SECRET` | Protège les routes `/api/cron/*` |
| `NEXT_PUBLIC_SITE_URL` | URL publique, utilisée dans les liens d'invitation |

**Optionnelles** — `RESEND_*` pour les emails, `TWILIO_*` pour les SMS. Sans
elles l'application fonctionne : les alertes restent dans le centre de
notifications au lieu de partir par email ou par SMS.

> **`APP_ENC_KEY` ne se régénère pas.** Si elle change, les données déjà
> chiffrées en base deviennent illisibles. Au moment du déploiement, reprends
> exactement celle qui est déjà en service.

## Déployer sur Vercel

1. **Importer le dépôt** — Vercel → *Add New Project* → ce dépôt.

2. **Régler le dossier racine.** Le projet Next.js n'est pas à la racine du
   dépôt : mettre **Root Directory = `jamal-transport-admin`**. C'est l'erreur
   la plus fréquente ; sans ça le build échoue sans message clair.

3. **Renseigner les variables d'environnement** (tableau ci-dessus), pour
   *Production* et *Preview*.

4. **Déployer.** Le framework est détecté automatiquement, aucune commande de
   build à personnaliser.

5. **Déclarer l'URL dans Supabase.** Dashboard Supabase →
   *Authentication → URL Configuration* : ajouter l'URL Vercel comme *Site URL*
   et dans les *Redirect URLs*. Sans cette étape, les invitations de comptes et
   les réinitialisations de mot de passe renvoient vers `localhost`.

6. **Mettre `NEXT_PUBLIC_SITE_URL` à jour** avec l'URL de production, puis
   redéployer pour qu'elle soit prise en compte.

### Tâches planifiées

Trois tâches sont déclarées dans [`vercel.json`](vercel.json) :

| Route | Fréquence | Rôle |
|---|---|---|
| `/api/cron/notifications` | 06:00 | Recalcule les alertes du jour |
| `/api/cron/rgpd` | 03:00 | Purge les données arrivées à échéance |
| `/api/cron/rse` | 04:00 | Détecte les infractions au temps de conduite |

Vercel les appelle avec `CRON_SECRET` en en-tête. Le nombre et la fréquence
autorisés dépendent du plan Vercel : vérifier dans *Settings → Cron Jobs* après
le premier déploiement que les trois sont bien actives.

## Les deux espaces de données

L'application héberge deux jeux de données étanches dans la même base, séparés
par la colonne `workspace` :

- **`demo`** — données fictives, pour se former sans rien casser ;
- **`reel`** — les données de production.

Chaque compte est rattaché à un espace via `app_metadata.workspace`. Un compte
branché sur un espace vide affiche une application vide : c'est une base neuve,
pas une panne.

## Rôles et permissions

| Rôle | Périmètre |
|---|---|
| `gerant_groupe` | Toutes les sociétés |
| `gerant_societe` | Sa société |
| `chef_site` | Son site |
| `chauffeur` | Portail mobile, ses propres tournées uniquement |

Le rôle fixe les modules accessibles par défaut ; ils sont ajustables compte par
compte depuis *Réglages → Comptes et rôles*. Le périmètre est appliqué côté
serveur à chaque requête — il ne dépend jamais de ce que le navigateur envoie.
