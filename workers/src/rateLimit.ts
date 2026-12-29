import { sha256Hex } from './crypto.ts';
import type { D1Database } from './types.ts';

/**
 * Distributed D1-backed atomic rate limiter with bounded in-memory fallback.
 *
 * Security properties:
 * - Derives client IP strictly from Cloudflare's edge `cf-connecting-ip` header.
 *   Never trusts client-supplied `x-forwarded-for`, `x-real-ip`, `forwarded`, or
 *   `true-client-ip` headers.
 * - Keys are truncated SHA-256 hashes of (bucket + ':' + clientIp) so raw IP
 *   addresses are never stored in D1 or retained in memory/logs.
 * - Uses a single atomic D1 `INSERT ... SELECT ... RETURNING` against timestamped
 *   events, preserving an exact rolling window under concurrent requests.
 * - Gracefully falls back to the in-memory per-isolate limiter only when no D1
 *   binding is supplied (e.g. local unit tests or dev without DB).
 */

interface BucketEntry {
  timestamps: number[];
}

export interface RateLimitPolicy {
  bucket: string;
  maxRequests: number;
  windowMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
  unavailable?: boolean;
}

export const RATE_LIMIT_POLICIES: Record<'auth' | 'ai' | 'mutation', RateLimitPolicy> = {
  auth: { bucket: 'auth', maxRequests: 15, windowMs: 15 * 60 * 1000 },
  ai: { bucket: 'ai', maxRequests: 25, windowMs: 60 * 1000 },
  mutation: { bucket: 'mutation', maxRequests: 60, windowMs: 60 * 1000 },
};

const MAX_KEYS = 2000;
const store = new Map<string, BucketEntry>();
let opsSinceCleanup = 0;

export function resetRateLimiterForTests(): void {
  store.clear();
  opsSinceCleanup = 0;
}

/**
 * Extract trusted client IP strictly from Cloudflare's verified edge header.
 * Untrusted client-supplied forwarding headers are intentionally ignored.
 */
function isSafeClientIp(value: string): boolean {
  return value.length > 0 && value.length <= 128 && /^[0-9a-fA-F:.]+$/.test(value);
}

export function extractTrustedClientIp(request: Request, verifiedProxyIp?: string): string {
  // Only callers that have already verified the Pages HMAC may provide this override.
  if (verifiedProxyIp && isSafeClientIp(verifiedProxyIp)) return verifiedProxyIp;
  const cfIp = request.headers.get('cf-connecting-ip')?.trim();
  if (cfIp && isSafeClientIp(cfIp)) return cfIp;
  return 'unknown';
}

async function computeBucketKey(policy: RateLimitPolicy, clientIp: string): Promise<string> {
  const rawHash = await sha256Hex(`${policy.bucket}:${clientIp}`);
  return rawHash.slice(0, 32);
}

/** In-memory per-isolate sliding-window rate limiter (used as fallback when DB is unavailable). */
export async function checkRateLimit(
  request: Request,
  policy: RateLimitPolicy,
  nowMs = Date.now(),
  verifiedProxyIp?: string,
): Promise<RateLimitResult> {
  const clientIp = extractTrustedClientIp(request, verifiedProxyIp);
  const key = await computeBucketKey(policy, clientIp);
  const cutoff = nowMs - policy.windowMs;

  let entry = store.get(key);
  if (!entry) {
    if (store.size >= MAX_KEYS) {
      const oldestKey = store.keys().next().value;
      if (oldestKey !== undefined) {
        store.delete(oldestKey);
      }
    }
    entry = { timestamps: [] };
    store.set(key, entry);
  }

  entry.timestamps = entry.timestamps.filter((ts) => ts > cutoff);

  if (entry.timestamps.length >= policy.maxRequests) {
    const oldestInWindow = entry.timestamps[0] ?? nowMs;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldestInWindow + policy.windowMs - nowMs) / 1000));
    return { allowed: false, retryAfterSeconds };
  }

  entry.timestamps.push(nowMs);
  return { allowed: true, retryAfterSeconds: 0 };
}

/**
 * Atomic D1-backed distributed rate limiter shared across all Cloudflare isolates.
 * Falls back to `checkRateLimit` when `db` is undefined or if the migration table
 * has not yet been applied in a minimal test environment.
 */
export async function checkDistributedRateLimit(
  db: D1Database | undefined,
  request: Request,
  policy: RateLimitPolicy,
  nowMs = Date.now(),
  verifiedProxyIp?: string,
  allowMemoryFallback = true,
): Promise<RateLimitResult> {
  if (!db) {
    if (!allowMemoryFallback) return { allowed: false, retryAfterSeconds: 60, unavailable: true };
    return checkRateLimit(request, policy, nowMs, verifiedProxyIp);
  }

  const clientIp = extractTrustedClientIp(request, verifiedProxyIp);
  const key = await computeBucketKey(policy, clientIp);
  const cutoff = nowMs - policy.windowMs;
  const expiresAtMs = nowMs + policy.windowMs;

  try {
    // A single INSERT ... SELECT statement atomically checks the current rolling
    // window and records an event only when capacity remains. Unlike a fixed
    // counter, a later request cannot be forgotten when the oldest event expires.
    const admitted = await db.prepare(
      `INSERT INTO rate_limit_events (id, bucket_key, created_at_ms, expires_at_ms)
       SELECT ?1, ?2, ?3, ?4
       WHERE (
         SELECT COUNT(*) FROM rate_limit_events
         WHERE bucket_key = ?2 AND created_at_ms > ?5
       ) < ?6
       RETURNING created_at_ms`,
    ).bind(crypto.randomUUID(), key, nowMs, expiresAtMs, cutoff, policy.maxRequests)
      .first<{ created_at_ms: number }>();

    opsSinceCleanup += 1;
    if (opsSinceCleanup >= 200) {
      opsSinceCleanup = 0;
      void db.prepare('DELETE FROM rate_limit_events WHERE expires_at_ms <= ?').bind(nowMs).run().catch(() => {});
    }

    if (admitted) return { allowed: true, retryAfterSeconds: 0 };

    const oldest = await db.prepare(
      'SELECT MIN(created_at_ms) AS oldest_at FROM rate_limit_events WHERE bucket_key = ? AND created_at_ms > ?',
    ).bind(key, cutoff).first<{ oldest_at: number | null }>();

    const oldestAt = Number(oldest?.oldest_at);
    if (!Number.isFinite(oldestAt)) {
      // Fail closed on an unexpected storage inconsistency instead of bypassing
      // a distributed limit with an isolate-local fallback.
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(policy.windowMs / 1000)) };
    }
    const retryAfterSeconds = Math.max(1, Math.ceil((oldestAt + policy.windowMs - nowMs) / 1000));
    return { allowed: false, retryAfterSeconds };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/no such table/i.test(message)) {
      // Migration 0032 is mandatory in production. Never silently downgrade a
      // distributed production limit to an isolate-local bucket.
      if (!allowMemoryFallback) return { allowed: false, retryAfterSeconds: 60, unavailable: true };
      return checkRateLimit(request, policy, nowMs, verifiedProxyIp);
    }
    throw err;
  }
}
