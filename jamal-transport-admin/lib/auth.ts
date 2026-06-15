/**
 * lib/auth.ts
 * ═══════════════════════════════════════════════════════════════════════════
 * Gestion des utilisateurs, mots de passe et sessions.
 *
 * Architecture de sécurité
 * ────────────────────────
 * • Mots de passe  : scrypt(password, salt, N=16384) — résistant force brute
 * • Sessions       : token aléatoire 32 octets → SHA-256 en BDD (jamais stocké en clair)
 * • Isolation      : hub_admin → company_id NULL → accès total
 *                    company_admin/company_user → company_id défini → 1 société
 * • TTL session    : SESSION_TTL_HOURS (défaut 8h)
 * • Purge auto     : pruneExpiredSessions() à appeler périodiquement
 */

import {
  randomBytes,
  scryptSync,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import { randomUUID } from "node:crypto";
import { one, run } from "@/lib/db";

// ── Types publics ─────────────────────────────────────────────────────────────

export type UserRole = "hub_admin" | "company_admin" | "company_user";

/**
 * SessionUser : données utilisateur embarquées dans la session.
 * Jamais de password_hash côté client.
 */
export type SessionUser = {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  /** NULL uniquement pour hub_admin */
  company_id: string | null;
};

/** Ligne complète de la table users (usage interne uniquement) */
export type UserRow = SessionUser & {
  password_hash: string;
  is_active: number;
  last_login: string | null;
  created_at: string;
};

// ── Constantes ────────────────────────────────────────────────────────────────

const SESSION_TTL_HOURS = 8;
const SCRYPT_KEYLEN     = 64;
const SCRYPT_PARAMS     = { N: 16384, r: 8, p: 1 };

// ── Mots de passe ─────────────────────────────────────────────────────────────

/**
 * Hache un mot de passe avec scrypt + sel aléatoire 16 octets.
 * Format stocké : "<salt_hex>:<hash_hex>"
 */
export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(
    password,
    salt,
    SCRYPT_KEYLEN,
    SCRYPT_PARAMS,
  ).toString("hex");
  return `${salt}:${hash}`;
}

/**
 * Vérifie un mot de passe en comparaison temps-constant (résistant timing attack).
 */
export function verifyPassword(password: string, stored: string): boolean {
  const [salt, expected] = stored.split(":");
  if (!salt || !expected) return false;
  let actual: Buffer;
  try {
    actual = scryptSync(password, salt, SCRYPT_KEYLEN, SCRYPT_PARAMS);
  } catch {
    return false;
  }
  const expectedBuf = Buffer.from(expected, "hex");
  if (actual.length !== expectedBuf.length) return false;
  return timingSafeEqual(actual, expectedBuf);
}

// ── Sessions ──────────────────────────────────────────────────────────────────

function sha256(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Crée une session en base et retourne le token brut (à transmettre au client).
 * En base ne sont stockés que le hash SHA-256 et les métadonnées.
 */
export function createSession(
  userId: string,
  options: { userAgent?: string; ipAddress?: string } = {},
): string {
  const token    = randomBytes(32).toString("hex");
  const hash     = sha256(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_HOURS * 3_600_000).toISOString();

  run(
    `INSERT INTO sessions (id, user_id, token_hash, expires_at, user_agent, ip_address)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [randomUUID(), userId, hash, expiresAt, options.userAgent ?? null, options.ipAddress ?? null],
  );
  return token;
}

/**
 * Récupère l'utilisateur associé à un token de session valide (non expiré, actif).
 * Retourne null si le token est invalide, expiré ou si l'utilisateur est désactivé.
 */
export function getSessionUser(token: string): SessionUser | null {
  const hash = sha256(token);
  const now  = new Date().toISOString();

  const row = one<SessionUser & { expires_at: string }>(
    `SELECT
       u.id, u.email, u.full_name, u.role, u.company_id,
       s.expires_at
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?
       AND s.expires_at > ?
       AND u.is_active = 1`,
    [hash, now],
  );
  if (!row) return null;
  return {
    id:         row.id,
    email:      row.email,
    full_name:  row.full_name,
    role:       row.role,
    company_id: row.company_id,
  };
}

/**
 * Révoque une session (déconnexion).
 */
export function deleteSession(token: string): void {
  run("DELETE FROM sessions WHERE token_hash = ?", [sha256(token)]);
}

/**
 * Supprime toutes les sessions expirées.
 * À appeler périodiquement (ex. via un cron ou en début de requête).
 */
export function pruneExpiredSessions(): void {
  run("DELETE FROM sessions WHERE expires_at < ?", [new Date().toISOString()]);
}

/**
 * Révoque toutes les sessions actives d'un utilisateur (ex. changement de mot de passe).
 */
export function revokeAllUserSessions(userId: string): void {
  run("DELETE FROM sessions WHERE user_id = ?", [userId]);
}

// ── Gestion utilisateurs ──────────────────────────────────────────────────────

export function getUserByEmail(email: string): UserRow | null {
  return (
    one<UserRow>(
      `SELECT id, email, full_name, role, company_id,
              password_hash, is_active, last_login, created_at
       FROM users
       WHERE email = ? AND is_active = 1`,
      [email.toLowerCase().trim()],
    ) ?? null
  );
}

export function getUserById(id: string): SessionUser | null {
  return (
    one<SessionUser>(
      `SELECT id, email, full_name, role, company_id
       FROM users
       WHERE id = ? AND is_active = 1`,
      [id],
    ) ?? null
  );
}

export function updateLastLogin(userId: string): void {
  run("UPDATE users SET last_login = ? WHERE id = ?", [
    new Date().toISOString(),
    userId,
  ]);
}

// ── Permissions en ligne ──────────────────────────────────────────────────────

/**
 * Vérifie si l'utilisateur peut accéder aux données d'une société.
 * hub_admin → toujours true
 * company_admin/company_user → uniquement leur société
 */
export function canAccessCompany(
  user: SessionUser,
  companyId: string,
): boolean {
  if (user.role === "hub_admin") return true;
  return user.company_id === companyId;
}

export function isHubAdmin(user: SessionUser): boolean {
  return user.role === "hub_admin";
}

/**
 * Lance une erreur si l'utilisateur ne peut pas accéder à la société.
 * Utiliser dans les Server Actions et les routes API.
 */
export function assertCompanyAccess(
  user: SessionUser,
  companyId: string,
): void {
  if (!canAccessCompany(user, companyId)) {
    throw new Error(
      "Accès refusé : vous n'êtes pas autorisé à accéder à cette société.",
    );
  }
}
