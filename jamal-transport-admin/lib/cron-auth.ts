import "server-only";
import { timingSafeEqual } from "node:crypto";

/**
 * Authentification des tâches planifiées (/api/cron/*).
 *
 * Vercel appelle ces routes avec `Authorization: Bearer <CRON_SECRET>` ; on
 * compare en temps constant. Sans CRON_SECRET configuré, la route refuse
 * tout : une tâche automatique ouverte à tous serait pire qu'absente.
 */
export function isCronAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const header = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  if (header.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(header), Buffer.from(expected));
}

export const WORKSPACES = ["demo", "reel"] as const;
