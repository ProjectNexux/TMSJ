/**
 * Migration v2 — Restructuration multi-tenant
 * ============================================
 * Ajoute:
 *   - Table `users`   (hub_admin | company_admin | company_user)
 *   - Table `sessions` (tokens SHA-256, TTL 8h)
 *   - Table `audit_log` (traçabilité user/company/action)
 *
 * Renforce:
 *   - `tasks.company_id`     NOT NULL + FK CASCADE
 *   - `documents.company_id` NOT NULL + FK CASCADE
 *   - 22 index de performance sur toutes les FK et colonnes de filtre
 *
 * Usage:
 *   node scripts/migrate-v2.mjs           # migration standard
 *   node scripts/migrate-v2.mjs --dry-run # simulation sans écriture
 */

import { DatabaseSync }        from 'node:sqlite';
import { randomUUID }          from 'node:crypto';
import { scryptSync, randomBytes, createHash } from 'node:crypto';
import path                    from 'node:path';
import { existsSync, copyFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath }       from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DRY_RUN   = process.argv.includes('--dry-run');
const DB_PATH   = process.env.SQLITE_PATH
  ?? path.join(__dirname, '..', 'data', 'jamal-transport.db');

// ── Helpers ───────────────────────────────────────────────────────────────────

function log(msg)  { console.log(`  ${msg}`); }
function ok(msg)   { console.log(`  ✓ ${msg}`); }
function warn(msg) { console.log(`  ⚠  ${msg}`); }
function section(t){ console.log(`\n── ${t} ${'─'.repeat(50 - t.length)}`); }

function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

// ── Backup ────────────────────────────────────────────────────────────────────

section('Sauvegarde');

if (!existsSync(DB_PATH)) {
  console.error(`Base introuvable: ${DB_PATH}. Lancez d'abord npm run db:init`);
  process.exit(1);
}

const backupDir  = path.join(__dirname, '..', 'data', 'backups');
const backupPath = path.join(backupDir, `jamal-transport.backup-${Date.now()}.db`);

if (!DRY_RUN) {
  mkdirSync(backupDir, { recursive: true });
  copyFileSync(DB_PATH, backupPath);
  ok(`Backup: ${backupPath}`);
} else {
  warn(`[DRY-RUN] Backup ignoré`);
}

// ── Connexion ─────────────────────────────────────────────────────────────────

const db = new DatabaseSync(DRY_RUN ? ':memory:' : DB_PATH);
db.exec('PRAGMA foreign_keys = OFF'); // désactivé pendant la migration
db.exec('PRAGMA journal_mode = WAL');

// En mode dry-run, copier les données depuis la vraie BDD pour tester
if (DRY_RUN) {
  const src = new DatabaseSync(DB_PATH);
  const tables = src.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
  for (const { name } of tables) {
    const info = src.prepare(`PRAGMA table_info(${name})`).all();
    const cols = info.map(c => c.name).join(', ');
    const rows = src.prepare(`SELECT * FROM ${name}`).all();
    // Recréer la table (simpliste, juste pour le dry-run)
    const sql = src.prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND name=?`).get(name);
    if (sql?.sql) {
      try { db.exec(sql.sql); } catch (_) { /* ignore */ }
    }
    const stmt = db.prepare(`INSERT OR IGNORE INTO ${name} (${cols}) VALUES (${cols.split(', ').map(() => '?').join(',')})`);
    for (const row of rows) stmt.run(...cols.split(', ').map(c => row[c]));
  }
  warn('[DRY-RUN] Données copiées en mémoire — aucune écriture sur le disque');
}

// ── 1. Tables d'authentification ──────────────────────────────────────────────

section('Tables d\'authentification');

/**
 * users
 * ─────
 * role = 'hub_admin'    → company_id NULL   → accès à toutes les sociétés (Hub)
 * role = 'company_admin'→ company_id défini → admin d'une société
 * role = 'company_user' → company_id défini → utilisateur standard d'une société
 *
 * Isolation: toute requête métier doit filtrer sur company_id côté applicatif.
 * Le Hub (hub_admin) est le seul à pouvoir interroger sans filtre.
 */
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id            TEXT PRIMARY KEY,
    email         TEXT NOT NULL UNIQUE,
    full_name     TEXT NOT NULL,
    role          TEXT NOT NULL
                  CHECK(role IN ('hub_admin','company_admin','company_user')),
    company_id    TEXT REFERENCES companies(id) ON DELETE SET NULL,
    -- NULL autorisé uniquement pour hub_admin (vérifié par le trigger ci-dessous)
    password_hash TEXT NOT NULL,
    is_active     INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)),
    created_at    TEXT NOT NULL
                  DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    last_login    TEXT
  )
`);
ok('Table users');

/**
 * Trigger: empêche un utilisateur non hub_admin d'avoir company_id NULL,
 * et empêche un hub_admin d'avoir un company_id.
 */
db.exec(`
  CREATE TRIGGER IF NOT EXISTS trg_users_role_company_insert
  BEFORE INSERT ON users
  BEGIN
    SELECT RAISE(ABORT, 'company_user/company_admin doit avoir un company_id')
    WHERE NEW.role IN ('company_admin','company_user') AND NEW.company_id IS NULL;

    SELECT RAISE(ABORT, 'hub_admin ne doit pas avoir de company_id')
    WHERE NEW.role = 'hub_admin' AND NEW.company_id IS NOT NULL;
  END
`);

db.exec(`
  CREATE TRIGGER IF NOT EXISTS trg_users_role_company_update
  BEFORE UPDATE ON users
  BEGIN
    SELECT RAISE(ABORT, 'company_user/company_admin doit avoir un company_id')
    WHERE NEW.role IN ('company_admin','company_user') AND NEW.company_id IS NULL;

    SELECT RAISE(ABORT, 'hub_admin ne doit pas avoir de company_id')
    WHERE NEW.role = 'hub_admin' AND NEW.company_id IS NOT NULL;
  END
`);
ok('Triggers contrôle cohérence role/company_id');

/**
 * sessions
 * ────────
 * token_hash = SHA-256 du token brut transmis au client (jamais stocké en clair).
 * TTL : 8 heures. Les sessions expirées sont purgées automatiquement (cron ou
 * appel explicite à pruneExpiredSessions()).
 */
db.exec(`
  CREATE TABLE IF NOT EXISTS sessions (
    id          TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash  TEXT NOT NULL UNIQUE,
    expires_at  TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    user_agent  TEXT,
    ip_address  TEXT
  )
`);
ok('Table sessions');

/**
 * audit_log
 * ─────────
 * Trace chaque action sensible: création/modification/suppression de données,
 * connexions, changements de rôle, etc.
 * user_id / company_id mis à NULL sur suppression (SET NULL) pour conserver
 * l'historique même si l'utilisateur est supprimé.
 */
db.exec(`
  CREATE TABLE IF NOT EXISTS audit_log (
    id          TEXT PRIMARY KEY,
    user_id     TEXT REFERENCES users(id)     ON DELETE SET NULL,
    company_id  TEXT REFERENCES companies(id) ON DELETE SET NULL,
    action      TEXT NOT NULL,
    table_name  TEXT,
    record_id   TEXT,
    details     TEXT,
    ip_address  TEXT,
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
  )
`);
ok('Table audit_log');

// ── 2. Renforcement tasks (company_id NOT NULL) ───────────────────────────────

section('Renforcement table tasks');

const nullTasks = db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE company_id IS NULL").get();
if (nullTasks.n > 0) {
  log(`${nullTasks.n} tâche(s) sans company_id → backfill depuis site_id`);
  db.exec(`
    UPDATE tasks
    SET company_id = (SELECT company_id FROM sites WHERE id = tasks.site_id)
    WHERE company_id IS NULL AND site_id IS NOT NULL
  `);

  const remaining = db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE company_id IS NULL").get();
  if (remaining.n > 0) {
    warn(`${remaining.n} tâche(s) toujours sans company_id — suppression pour cohérence`);
    db.exec("DELETE FROM tasks WHERE company_id IS NULL");
  }
}

// Recréer tasks avec company_id NOT NULL
db.exec(`
  CREATE TABLE IF NOT EXISTS tasks_v2 (
    id          TEXT PRIMARY KEY,
    company_id  TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    site_id     TEXT REFERENCES sites(id) ON DELETE SET NULL,
    title       TEXT NOT NULL,
    domain      TEXT NOT NULL,
    priority    TEXT NOT NULL CHECK(priority IN ('Basse','Moyenne','Haute','Critique')),
    status      TEXT NOT NULL CHECK(status IN ('A faire','En cours','Bloque','Termine')),
    due_date    TEXT,
    owner       TEXT NOT NULL,
    notes       TEXT,
    created_by  TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    updated_at  TEXT
  )
`);

const taskCols = db.prepare("PRAGMA table_info(tasks)").all().map(c => c.name);
const taskColsNew = ['id','company_id','site_id','title','domain','priority','status','due_date','owner','notes','created_at'];
// Copier les colonnes communes
const commonTaskCols = taskColsNew.filter(c => taskCols.includes(c));
db.exec(`
  INSERT OR IGNORE INTO tasks_v2 (${commonTaskCols.join(',')})
  SELECT ${commonTaskCols.join(',')} FROM tasks
  WHERE company_id IS NOT NULL
`);

const taskCount = db.prepare("SELECT COUNT(*) AS n FROM tasks_v2").get();
db.exec("DROP TABLE tasks");
db.exec("ALTER TABLE tasks_v2 RENAME TO tasks");
ok(`Table tasks recréée (${taskCount.n} enregistrements, company_id NOT NULL)`);

// ── 3. Renforcement documents (company_id NOT NULL) ───────────────────────────

section('Renforcement table documents');

// Backfill company_id depuis les FK disponibles
db.exec(`
  UPDATE documents
  SET company_id = (SELECT company_id FROM sites WHERE id = documents.site_id)
  WHERE company_id IS NULL AND site_id IS NOT NULL
`);
db.exec(`
  UPDATE documents
  SET company_id = (SELECT company_id FROM employees WHERE id = documents.employee_id)
  WHERE company_id IS NULL AND employee_id IS NOT NULL
`);
db.exec(`
  UPDATE documents
  SET company_id = (SELECT company_id FROM vehicles WHERE id = documents.vehicle_id)
  WHERE company_id IS NULL AND vehicle_id IS NOT NULL
`);

const nullDocs = db.prepare("SELECT COUNT(*) AS n FROM documents WHERE company_id IS NULL").get();
if (nullDocs.n > 0) {
  warn(`${nullDocs.n} document(s) sans company_id — suppression`);
  db.exec("DELETE FROM documents WHERE company_id IS NULL");
}

db.exec(`
  CREATE TABLE IF NOT EXISTS documents_v2 (
    id              TEXT PRIMARY KEY,
    company_id      TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    title           TEXT NOT NULL,
    category        TEXT NOT NULL,
    status          TEXT NOT NULL,
    due_date        TEXT,
    owner_type      TEXT NOT NULL,
    owner_name      TEXT NOT NULL,
    site_id         TEXT REFERENCES sites(id)        ON DELETE SET NULL,
    employee_id     TEXT REFERENCES employees(id)    ON DELETE SET NULL,
    vehicle_id      TEXT REFERENCES vehicles(id)     ON DELETE SET NULL,
    contractor_id   TEXT REFERENCES contractors(id)  ON DELETE SET NULL,
    notes           TEXT,
    created_by      TEXT REFERENCES users(id)        ON DELETE SET NULL,
    created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    updated_at      TEXT
  )
`);

const docColsOld = db.prepare("PRAGMA table_info(documents)").all().map(c => c.name);
const docColsNew = ['id','company_id','title','category','status','due_date','owner_type','owner_name','site_id','employee_id','vehicle_id','contractor_id','notes','created_at'];
const commonDocCols = docColsNew.filter(c => docColsOld.includes(c));
db.exec(`
  INSERT OR IGNORE INTO documents_v2 (${commonDocCols.join(',')})
  SELECT ${commonDocCols.join(',')} FROM documents
  WHERE company_id IS NOT NULL
`);

const docCount = db.prepare("SELECT COUNT(*) AS n FROM documents_v2").get();
db.exec("DROP TABLE documents");
db.exec("ALTER TABLE documents_v2 RENAME TO documents");
ok(`Table documents recréée (${docCount.n} enregistrements, company_id NOT NULL)`);

// ── 4. Index de performance ───────────────────────────────────────────────────

section('Index de performance');

const indexes = [
  // Auth
  ['idx_users_email',          'users(email)'],
  ['idx_users_company',        'users(company_id)'],
  ['idx_users_role',           'users(role)'],
  ['idx_sessions_token',       'sessions(token_hash)'],
  ['idx_sessions_user',        'sessions(user_id)'],
  ['idx_sessions_expires',     'sessions(expires_at)'],
  // Audit
  ['idx_audit_user',           'audit_log(user_id)'],
  ['idx_audit_company',        'audit_log(company_id)'],
  ['idx_audit_created',        'audit_log(created_at DESC)'],
  ['idx_audit_action',         'audit_log(action)'],
  // Données métier — isolation par société
  ['idx_sites_company',        'sites(company_id)'],
  ['idx_employees_company',    'employees(company_id)'],
  ['idx_employees_site',       'employees(site_id)'],
  ['idx_vehicles_company',     'vehicles(company_id)'],
  ['idx_vehicles_site',        'vehicles(site_id)'],
  ['idx_documents_company',    'documents(company_id)'],
  ['idx_documents_site',       'documents(site_id)'],
  ['idx_documents_status',     'documents(company_id, status)'],
  ['idx_ledger_company',       'ledger_entries(company_id)'],
  ['idx_ledger_period',        'ledger_entries(company_id, period)'],
  ['idx_tasks_company',        'tasks(company_id)'],
  ['idx_tasks_status',         'tasks(company_id, status)'],
  ['idx_contractors_site',     'contractors(site_id)'],
  ['idx_absences_employee',    'absences(employee_id)'],
  ['idx_payroll_employee',     'payroll_variables(employee_id)'],
  ['idx_route_metrics_site',   'route_metrics(site_id)'],
  ['idx_route_metrics_period', 'route_metrics(site_id, period)'],
];

for (const [name, cols] of indexes) {
  db.exec(`CREATE INDEX IF NOT EXISTS ${name} ON ${cols}`);
}
ok(`${indexes.length} index créés/vérifiés`);

// ── 5. Seed utilisateurs de démonstration ─────────────────────────────────────

section('Utilisateurs de démonstration');

const companies = db.prepare('SELECT id, name FROM companies ORDER BY name').all();

const demoUsers = [
  {
    email:     'admin@jamal-transport.fr',
    full_name: 'Administrateur Hub',
    role:      'hub_admin',
    company_id: null,
    password:  'Admin2026!',
  },
];

for (const company of companies) {
  const slug = company.name.toLowerCase().replace(/[^a-z0-9]/g, '-');
  demoUsers.push({
    email:     `admin@${slug}.fr`,
    full_name: `Admin ${company.name}`,
    role:      'company_admin',
    company_id: company.id,
    password:  'Admin2026!',
  }, {
    email:     `user@${slug}.fr`,
    full_name: `Utilisateur ${company.name}`,
    role:      'company_user',
    company_id: company.id,
    password:  'User2026!',
  });
}

const insertUser = db.prepare(`
  INSERT OR IGNORE INTO users (id, email, full_name, role, company_id, password_hash)
  VALUES (?, ?, ?, ?, ?, ?)
`);

let created = 0;
for (const u of demoUsers) {
  const res = insertUser.run(
    randomUUID(),
    u.email,
    u.full_name,
    u.role,
    u.company_id,
    hashPassword(u.password),
  );
  if (res.changes > 0) {
    ok(`${u.role.padEnd(14)} ${u.email.padEnd(42)} mot de passe: ${u.password}`);
    created++;
  } else {
    log(`(déjà existant) ${u.email}`);
  }
}

if (created === 0) log('Tous les utilisateurs existaient déjà.');

// ── 6. Réactivation FK + vérification ────────────────────────────────────────

section('Vérification intégrité');

db.exec('PRAGMA foreign_keys = ON');

const fkCheck = db.prepare('PRAGMA foreign_key_check').all();
if (fkCheck.length > 0) {
  warn(`Violations FK détectées: ${JSON.stringify(fkCheck)}`);
} else {
  ok('Aucune violation de contrainte FK');
}

const integrityCheck = db.prepare('PRAGMA integrity_check').all();
if (integrityCheck[0]?.integrity_check !== 'ok') {
  warn(`Problème d'intégrité: ${JSON.stringify(integrityCheck)}`);
} else {
  ok('Intégrité SQLite: OK');
}

// ── Résumé ────────────────────────────────────────────────────────────────────

section('Résumé');

const tableStats = [
  'companies','sites','employees','vehicles','documents','ledger_entries',
  'tasks','contractors','absences','payroll_variables','route_metrics',
  'users','sessions','audit_log',
].map(t => {
  try {
    const n = db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
    return `${t.padEnd(22)} ${String(n).padStart(5)} lignes`;
  } catch (_) {
    return `${t.padEnd(22)} (table absente)`;
  }
});

tableStats.forEach(s => log(s));

if (DRY_RUN) {
  console.log('\n⚠  [DRY-RUN] Aucune modification appliquée à la base réelle.');
} else {
  console.log('\n✅  Migration v2 terminée avec succès.');
  console.log(`   Base: ${DB_PATH}`);
  console.log(`   Backup: ${backupPath}`);
}
