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
 * - Uses atomic D1 SQLite upsert (`INSERT ... ON CONFLICT DO UPDATE ... RETURNING`)
 *   so concurrent requests across isolates cannot bypass limits.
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
export function extractTrustedClientIp(request: Request): string {
  const cfIp = request.headers.get('cf-connecting-ip')?.trim();
  if (cfIp && cfIp.length <= 128 && !/[\r\n\0]/.test(cfIp)) {
    return cfIp;
  }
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
): Promise<RateLimitResult> {
  const clientIp = extractTrustedClientIp(request);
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
): Promise<RateLimitResult> {
  if (!db) {
    return checkRateLimit(request, policy, nowMs);
  }

  const clientIp = extractTrustedClientIp(request);
  const key = await computeBucketKey(policy, clientIp);
  const cutoff = nowMs - policy.windowMs;
  const expiresAtMs = nowMs + policy.windowMs;

  try {
    const row = await db
      .prepare(
        `INSERT INTO rate_limit_buckets (bucket_key, window_start_ms, request_count, expires_at_ms)
         VALUES (?1, ?2, 1, ?3)
         ON CONFLICT(bucket_key) DO UPDATE SET
           window_start_ms = CASE WHEN rate_limit_buckets.window_start_ms <= ?4 THEN ?2 ELSE rate_limit_buckets.window_start_ms END,
           request_count = CASE
             WHEN rate_limit_buckets.window_start_ms <= ?4 THEN 1
             WHEN rate_limit_buckets.request_count < ?5 + 1 THEN rate_limit_buckets.request_count + 1
             ELSE rate_limit_buckets.request_count
           END,
           expires_at_ms = CASE WHEN rate_limit_buckets.window_start_ms <= ?4 THEN ?3 ELSE rate_limit_buckets.expires_at_ms END
         RETURNING window_start_ms, request_count`,
      )
      .bind(key, nowMs, expiresAtMs, cutoff, policy.maxRequests)
      .first<{ window_start_ms: number; request_count: number }>();

    opsSinceCleanup += 1;
    if (opsSinceCleanup >= 200) {
      opsSinceCleanup = 0;
      void db.prepare('DELETE FROM rate_limit_buckets WHERE expires_at_ms < ?').bind(nowMs).run().catch(() => {});
    }

    if (!row) {
      return checkRateLimit(request, policy, nowMs);
    }

    const count = Number(row.request_count);
    const windowStart = Number(row.window_start_ms);
    if (count > policy.maxRequests) {
      const retryAfterSeconds = Math.max(1, Math.ceil((windowStart + policy.windowMs - nowMs) / 1000));
      return { allowed: false, retryAfterSeconds };
    }

    return { allowed: true, retryAfterSeconds: 0 };
  } catch (err) {
    // Only fall back when the table is missing in minimal unit-test fixtures
    const message = err instanceof Error ? err.message : String(err);
    if (/no such table/i.test(message)) {
      return checkRateLimit(request, policy, nowMs);
    }
    throw err;
  }
}
