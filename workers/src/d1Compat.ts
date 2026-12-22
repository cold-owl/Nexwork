/**
 * Shared helpers for D1-backed Cloudflare Worker handlers that coexist safely
 * with unmigrated production D1 baselines (`0001–0004`).
 */

export function isMissingSchemaError(err: unknown): boolean {
  if (!err) return false;
  const msg = err instanceof Error ? err.message : String(err);
  return /no such table|no such column|SQLITE_ERROR.*table|no such trigger/i.test(msg);
}

export function isUniqueConstraintError(err: unknown): boolean {
  if (!err) return false;
  const msg = err instanceof Error ? err.message : String(err);
  return /UNIQUE constraint failed|SQLITE_CONSTRAINT_UNIQUE|PRIMARY KEY/i.test(msg);
}

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function normalizeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}
