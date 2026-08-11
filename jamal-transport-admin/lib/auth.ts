/**
 * lib/auth.ts
 * ═══════════════════════════════════════════════════════════════════════════
 * Gestion des utilisateurs, mots de passe et sessions (stockage Supabase).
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
import { supa } from "@/lib/db";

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
export async function createSession(
  userId: string,
  options: { userAgent?: string; ipAddress?: string } = {},
): Promise<string> {
  const token     = randomBytes(32).toString("hex");
  const hash      = sha256(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_HOURS * 3_600_000).toISOString();

  const { error } = await supa().from("sessions").insert({
    id: randomUUID(),
    user_id: userId,
    token_hash: hash,
    expires_at: expiresAt,
    user_agent: options.userAgent ?? null,
    ip_address: options.ipAddress ?? null,
  });
  if (error) throw new Error(`Supabase [createSession]: ${error.message}`);
  return token;
}

/**
 * Récupère l'utilisateur associé à un token de session valide (non expiré, actif).
 * Retourne null si le token est invalide, expiré ou si l'utilisateur est désactivé.
 */
export async function getSessionUser(token: string): Promise<SessionUser | null> {
  const hash = sha256(token);
  const now  = new Date().toISOString();

  const { data } = await supa()
    .from("sessions")
    .select("expires_at, users(id, email, full_name, role, company_id, is_active)")
    .eq("token_hash", hash)
    .gt("expires_at", now)
    .maybeSingle();

  const user = (data as { users?: SessionUser & { is_active: number } } | null)?.users;
  if (!user || user.is_active !== 1) return null;
  return {
    id:         user.id,
    email:      user.email,
    full_name:  user.full_name,
    role:       user.role,
    company_id: user.company_id,
  };
}

/**
 * Révoque une session (déconnexion).
 */
export async function deleteSession(token: string): Promise<void> {
  await supa().from("sessions").delete().eq("token_hash", sha256(token));
}

/**
 * Supprime toutes les sessions expirées.
 * À appeler périodiquement (ex. via un cron ou en début de requête).
 */
export async function pruneExpiredSessions(): Promise<void> {
  await supa().from("sessions").delete().lt("expires_at", new Date().toISOString());
}

/**
 * Révoque toutes les sessions actives d'un utilisateur (ex. changement de mot de passe).
 */
export async function revokeAllUserSessions(userId: string): Promise<void> {
  await supa().from("sessions").delete().eq("user_id", userId);
}

// ── Gestion utilisateurs ──────────────────────────────────────────────────────

export async function getUserByEmail(email: string): Promise<UserRow | null> {
  const { data } = await supa()
    .from("users")
    .select("id, email, full_name, role, company_id, password_hash, is_active, last_login, created_at")
    .eq("email", email.toLowerCase().trim())
    .eq("is_active", 1)
    .maybeSingle();
  return (data as UserRow | null) ?? null;
}

export async function getUserById(id: string): Promise<SessionUser | null> {
  const { data } = await supa()
    .from("users")
    .select("id, email, full_name, role, company_id")
    .eq("id", id)
    .eq("is_active", 1)
    .maybeSingle();
  return (data as SessionUser | null) ?? null;
}

export async function updateLastLogin(userId: string): Promise<void> {
  await supa().from("users").update({ last_login: new Date().toISOString() }).eq("id", userId);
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
