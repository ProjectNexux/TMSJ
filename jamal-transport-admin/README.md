# Jamal Transport Admin

Application Next.js pour piloter l'administratif, le social, la comptabilité et l'exploitation transport de NexRoute, Direct Trans et Vecta Express.

## Démarrage

```bash
npm install
npm run db:init
npm run dev
```

Puis ouvrir `http://localhost:3000`.

## Base de données

La base est un fichier SQLite local: `data/jamal-transport.db`.

Pour repartir de zéro:

```bash
npm run db:reset
```

## Modules inclus

- Tableau de bord consolidé
- Sociétés et sites
- RH et social
- Véhicules
- Documents administratifs
- Comptabilité
- Sous-traitance Rungis
- Pilotage des tâches
