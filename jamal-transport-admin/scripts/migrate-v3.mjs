/**
 * Migration v3 — Extension table vehicles
 * =========================================
 * Ajoute les champs:
 *   - vin               TEXT   — Code VIN
 *   - acquisition_date  TEXT   — Date d'acquisition (ISO)
 *   - acquisition_type  TEXT   — Achat | Leasing | LOA | LLD
 *   - fuel_type         TEXT   — Diesel | Essence | Hybride | Electrique | GPL
 *   - year              INTEGER — Année du véhicule
 *   - ptac              REAL   — PTAC en tonnes
 *   - registration_doc  TEXT   — PJ carte grise (URL)
 *   - insurance_doc     TEXT   — PJ assurance flotte (URL)
 *   - inspection_doc    TEXT   — PJ contrôle technique (URL)
 *
 * Usage:
 *   node scripts/migrate-v3.mjs
 *   node scripts/migrate-v3.mjs --dry-run
 */

import { DatabaseSync }       from 'node:sqlite';
import { copyFileSync, mkdirSync, existsSync } from 'node:fs';
import path                   from 'node:path';
import { fileURLToPath }      from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DRY_RUN   = process.argv.includes('--dry-run');
const DB_PATH   = process.env.SQLITE_PATH
  ?? path.join(__dirname, '..', 'data', 'jamal-transport.db');

function ok(msg)   { console.log(`  ✓ ${msg}`); }
function warn(msg) { console.log(`  ⚠  ${msg}`); }
function section(t){ console.log(`\n── ${t} ${'─'.repeat(50 - t.length)}`); }

// ── Backup ────────────────────────────────────────────────────────────────────

section('Sauvegarde');

if (!existsSync(DB_PATH)) {
  console.error(`Base introuvable: ${DB_PATH}. Lancez d'abord npm run db:init`);
  process.exit(1);
}

const backupDir  = path.join(__dirname, '..', 'data', 'backups');
const backupPath = path.join(backupDir, `jamal-transport.backup-v3-${Date.now()}.db`);

if (!DRY_RUN) {
  mkdirSync(backupDir, { recursive: true });
  copyFileSync(DB_PATH, backupPath);
  ok(`Backup: ${backupPath}`);
} else {
  warn('[DRY-RUN] Backup ignoré');
}

// ── Connexion ─────────────────────────────────────────────────────────────────

const db = new DatabaseSync(DRY_RUN ? ':memory:' : DB_PATH);
db.exec('PRAGMA foreign_keys = ON');
db.exec('PRAGMA journal_mode = WAL');

// ── Colonnes à ajouter ────────────────────────────────────────────────────────

section('Extension table vehicles');

const existingCols = db.prepare('PRAGMA table_info(vehicles)').all().map(c => c.name);

const newCols = [
  { name: 'vin',              sql: 'ALTER TABLE vehicles ADD COLUMN vin TEXT' },
  { name: 'acquisition_date', sql: 'ALTER TABLE vehicles ADD COLUMN acquisition_date TEXT' },
  { name: 'acquisition_type', sql: 'ALTER TABLE vehicles ADD COLUMN acquisition_type TEXT' },
  { name: 'fuel_type',        sql: 'ALTER TABLE vehicles ADD COLUMN fuel_type TEXT' },
  { name: 'year',             sql: 'ALTER TABLE vehicles ADD COLUMN year INTEGER' },
  { name: 'ptac',             sql: 'ALTER TABLE vehicles ADD COLUMN ptac REAL' },
  { name: 'registration_doc', sql: 'ALTER TABLE vehicles ADD COLUMN registration_doc TEXT' },
  { name: 'insurance_doc',    sql: 'ALTER TABLE vehicles ADD COLUMN insurance_doc TEXT' },
  { name: 'inspection_doc',   sql: 'ALTER TABLE vehicles ADD COLUMN inspection_doc TEXT' },
];

for (const col of newCols) {
  if (existingCols.includes(col.name)) {
    warn(`Colonne ${col.name} déjà présente — ignorée`);
    continue;
  }
  if (!DRY_RUN) {
    db.exec(col.sql);
    ok(`Colonne ${col.name} ajoutée`);
  } else {
    ok(`[DRY-RUN] ${col.sql}`);
  }
}

section('Terminé');
ok('Migration v3 appliquée avec succès');
