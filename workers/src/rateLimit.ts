import { sha256Hex } from './crypto.ts';

/**
 * Lightweight per-isolate sliding-window rate limiter.
 *
 * Keys are truncated SHA-256 hashes of (bucket + ':' + clientIp) so raw IP
 * addresses are never retained in memory or written to logs.
 *
 * NOTE: Because KV and Durable Objects are deferred in this phase, this limiter
 * applies per Cloudflare isolate to block single-POP bursts immediately. Before
 * public launch, pair it with Cloudflare WAF Rate Limiting Rules or a KV/DO limiter
 * for global cross-region enforcement.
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

export const RATE_LIMIT_POLICIES: Record<'auth' | 'mutation', RateLimitPolicy> = {
  auth: { bucket: 'auth', maxRequests: 15, windowMs: 15 * 60 * 1000 },
  mutation: { bucket: 'mutation', maxRequests: 60, windowMs: 60 * 1000 },
};

const MAX_KEYS = 2000;
const store = new Map<string, BucketEntry>();

export function resetRateLimiterForTests(): void {
  store.clear();
}

export async function checkRateLimit(
  request: Request,
  policy: RateLimitPolicy,
  nowMs = Date.now(),
): Promise<RateLimitResult> {
  const clientIp =
    request.headers.get('cf-connecting-ip') ??
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    'local';

  const rawHash = await sha256Hex(`${policy.bucket}:${clientIp}`);
  const key = rawHash.slice(0, 24);
  const cutoff = nowMs - policy.windowMs;

  let entry = store.get(key);
  if (!entry) {
    // Bound memory usage by evicting oldest entry when full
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
