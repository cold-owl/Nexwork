import { parseCanonicalAppOrigin, parseExactOrigin } from '../../src/lib/runtimeConfig.ts';
import type { CookieSameSiteMode, Env, SessionTransportMode } from './types.ts';

export const SESSION_COOKIE_NAME = 'draftwork_session';
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
export const CSRF_HEADER_NAME = 'x-requested-with';
export const CSRF_HEADER_VALUE = 'Draftwork';
export const MAX_JSON_BODY_BYTES = 1024 * 1024; // 1 MB

type OriginConfig = Pick<Env, 'ALLOWED_ORIGINS'> & Partial<Pick<Env, 'APP_PUBLIC_URL'>>;
type CorsConfig = OriginConfig & Pick<Env, 'SESSION_TRANSPORT'>;

export function parseAllowedOrigins(env: OriginConfig): string[] {
  const allowed = new Set<string>();
  for (const rawOrigin of (env.ALLOWED_ORIGINS ?? '').split(',')) {
    const exact = parseExactOrigin(rawOrigin);
    if (exact) {
      allowed.add(exact);
    }
  }
  const canonicalAppOrigin = parseCanonicalAppOrigin(env.APP_PUBLIC_URL);
  if (canonicalAppOrigin) {
    allowed.add(canonicalAppOrigin);
  }
  return [...allowed];
}

export function resolveSessionTransport(env: Pick<Env, 'SESSION_TRANSPORT'>): SessionTransportMode {
  if (env.SESSION_TRANSPORT === 'cookie' || env.SESSION_TRANSPORT === 'dual') {
    return env.SESSION_TRANSPORT;
  }
  return 'bearer';
}

export function resolveCookieSameSite(env: Pick<Env, 'COOKIE_SAME_SITE'>): CookieSameSiteMode {
  return env.COOKIE_SAME_SITE === 'lax' ? 'lax' : 'none';
}

export function getAllowedOrigin(request: Request, env: OriginConfig): string | null {
  const origin = request.headers.get('origin');
  if (!origin) return null;
  const allowlist = parseAllowedOrigins(env);
  return allowlist.includes(origin) ? origin : null;
}

export function resolveRequestId(request: Request): string {
  const incoming = request.headers.get('x-request-id')?.trim();
  if (incoming && /^[a-zA-Z0-9._:-]{8,128}$/.test(incoming)) {
    return incoming;
  }
  return crypto.randomUUID();
}

export function applySecurityAndCorsHeaders(
  headers: Headers,
  request: Request,
  env: CorsConfig,
  noStore = false,
): void {
  headers.set('x-content-type-options', 'nosniff');
  if (!headers.has('referrer-policy')) {
    headers.set('referrer-policy', 'strict-origin-when-cross-origin');
  }
  if (!headers.has('x-request-id')) {
    headers.set('x-request-id', resolveRequestId(request));
  }
  if (noStore) {
    headers.set('cache-control', 'no-store');
  }

  const matchedOrigin = getAllowedOrigin(request, env);
  headers.append('vary', 'Origin');
  if (matchedOrigin) {
    headers.set('access-control-allow-origin', matchedOrigin);
    if (resolveSessionTransport(env) !== 'bearer') {
      headers.set('access-control-allow-credentials', 'true');
    }
    headers.set('access-control-allow-methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
    headers.set(
      'access-control-allow-headers',
      'Content-Type, Authorization, X-Requested-With, X-Request-Id',
    );
    headers.set('access-control-expose-headers', 'X-Request-Id');
    headers.set('access-control-max-age', '600');
  }
}

export function jsonResponse(
  data: unknown,
  status: number,
  request: Request,
  env: CorsConfig,
  options?: { noStore?: boolean; extraHeaders?: Record<string, string>; setCookie?: string },
): Response {
  const headers = new Headers(options?.extraHeaders);
  headers.set('content-type', 'application/json; charset=utf-8');
  if (options?.setCookie) {
    headers.append('set-cookie', options.setCookie);
  }
  applySecurityAndCorsHeaders(headers, request, env, options?.noStore ?? false);
  return new Response(JSON.stringify(data), { status, headers });
}

export function preflightResponse(
  request: Request,
  env: CorsConfig,
): Response {
  const origin = request.headers.get('origin');
  if (origin && !getAllowedOrigin(request, env)) {
    return new Response(null, { status: 403 });
  }
  const headers = new Headers();
  applySecurityAndCorsHeaders(headers, request, env, false);
  return new Response(null, { status: 204, headers });
}

export function parseCookieToken(request: Request): string | undefined {
  const cookieHeader = request.headers.get('cookie');
  if (!cookieHeader) return undefined;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const name = pair.slice(0, idx).trim();
    if (name === SESSION_COOKIE_NAME) {
      const value = pair.slice(idx + 1).trim();
      if (!value) return undefined;
      try {
        return decodeURIComponent(value);
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

export function extractBearerToken(request: Request): string | undefined {
  const header = request.headers.get('authorization');
  if (!header) return undefined;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || undefined;
}

export function extractSessionToken(
  request: Request,
  env: Pick<Env, 'SESSION_TRANSPORT'>,
): { token: string | undefined; source: 'cookie' | 'bearer' | 'none' } {
  const mode = resolveSessionTransport(env);
  if (mode === 'cookie') {
    const token = parseCookieToken(request);
    return token ? { token, source: 'cookie' } : { token: undefined, source: 'none' };
  }
  if (mode === 'dual') {
    // Consistent cross-runtime precedence with Express preview (server.ts):
    // explicit Authorization: Bearer takes precedence over ambient session cookies.
    const bearer = extractBearerToken(request);
    if (bearer) return { token: bearer, source: 'bearer' };
    const cookieToken = parseCookieToken(request);
    return cookieToken ? { token: cookieToken, source: 'cookie' } : { token: undefined, source: 'none' };
  }
  const bearer = extractBearerToken(request);
  return bearer ? { token: bearer, source: 'bearer' } : { token: undefined, source: 'none' };
}

export function buildSessionCookie(
  token: string,
  env: Pick<Env, 'COOKIE_SAME_SITE'>,
): string {
  const sameSite = resolveCookieSameSite(env);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'Secure',
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (sameSite === 'lax') {
    parts.push('SameSite=Lax');
  } else {
    parts.push('SameSite=None', 'Partitioned');
  }
  return parts.join('; ');
}

export function buildClearSessionCookie(env: Pick<Env, 'COOKIE_SAME_SITE'>): string {
  const sameSite = resolveCookieSameSite(env);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Secure',
    'Max-Age=0',
  ];
  if (sameSite === 'lax') {
    parts.push('SameSite=Lax');
  } else {
    parts.push('SameSite=None', 'Partitioned');
  }
  return parts.join('; ');
}

export function isMutatingMethod(method: string): boolean {
  return method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
}

export type CsrfErrorCode =
  | 'WORKER_ORIGIN_CONFIG_MISSING'
  | 'WORKER_ORIGIN_NULL'
  | 'WORKER_ORIGIN_MALFORMED'
  | 'WORKER_ORIGIN_NOT_ALLOWED'
  | 'WORKER_ORIGIN_MISSING'
  | 'WORKER_CSRF_HEADER_MISSING'
  | 'WORKER_CSRF_HEADER_INVALID';

export type CsrfVerificationResult =
  | { ok: true }
  | { ok: false; code: CsrfErrorCode; layer: 'worker_csrf'; error: string; remediation: string };

/**
 * Validates Origin allowlist and custom CSRF header for mutating requests.
 * - Cross-origin requests with an Origin header MUST match ALLOWED_ORIGINS or
 *   canonical APP_PUBLIC_URL exactly (including scheme, host, and port). `null`
 *   or malformed origins are rejected.
 * - Cookie-authenticated mutations MUST present both an exact allowed Origin header
 *   AND X-Requested-With: Draftwork. Referer and X-Requested-With alone never substitute for Origin.
 * - Bearer-authenticated mutations validate Origin when present.
 */
export function verifyCsrf(
  request: Request,
  env: CorsConfig,
  authSource: 'cookie' | 'bearer' | 'none',
): CsrfVerificationResult {
  if (!isMutatingMethod(request.method)) {
    return { ok: true };
  }

  const origin = request.headers.get('origin');
  let matchedOrigin: string | null = null;
  if (origin !== null) {
    if (!origin || origin === 'null') {
      return {
        ok: false,
        code: 'WORKER_ORIGIN_NULL',
        layer: 'worker_csrf',
        error: 'Cross-origin request blocked.',
        remediation: 'Open Draftwork directly on the official application origin and reload the page.',
      };
    }
    if (!parseExactOrigin(origin)) {
      return {
        ok: false,
        code: 'WORKER_ORIGIN_MALFORMED',
        layer: 'worker_csrf',
        error: 'Cross-origin request blocked.',
        remediation: 'Ensure the browser sends a valid exact scheme://host[:port] Origin header.',
      };
    }
    const allowlist = parseAllowedOrigins(env);
    if (allowlist.length === 0) {
      return {
        ok: false,
        code: 'WORKER_ORIGIN_CONFIG_MISSING',
        layer: 'worker_csrf',
        error: 'Cross-origin request blocked.',
        remediation: 'Configure APP_PUBLIC_URL and ALLOWED_ORIGINS in the Worker environment settings.',
      };
    }
    if (!allowlist.includes(origin)) {
      return {
        ok: false,
        code: 'WORKER_ORIGIN_NOT_ALLOWED',
        layer: 'worker_csrf',
        error: 'Cross-origin request blocked.',
        remediation: 'Use the official Draftwork origin or verify APP_PUBLIC_URL, ALLOWED_ORIGINS, and Pages proxy HMAC signing.',
      };
    }
    matchedOrigin = origin;
  }

  const csrfHeader = request.headers.get(CSRF_HEADER_NAME);
  if (authSource === 'cookie') {
    if (!matchedOrigin) {
      return {
        ok: false,
        code: 'WORKER_ORIGIN_MISSING',
        layer: 'worker_csrf',
        error: 'Missing Origin header for cookie-authenticated mutation.',
        remediation: 'Reload the page and retry from the official Draftwork origin so the browser includes the Origin header.',
      };
    }
    if (csrfHeader !== CSRF_HEADER_VALUE) {
      return {
        ok: false,
        code: 'WORKER_CSRF_HEADER_MISSING',
        layer: 'worker_csrf',
        error: 'Missing CSRF protection header.',
        remediation: 'Reload the page to restore the latest Draftwork client bundle and retry.',
      };
    }
  } else if (origin && csrfHeader && csrfHeader !== CSRF_HEADER_VALUE) {
    return {
      ok: false,
      code: 'WORKER_CSRF_HEADER_INVALID',
      layer: 'worker_csrf',
      error: 'Invalid CSRF protection header.',
      remediation: 'Reload the page to restore the latest Draftwork client bundle and retry.',
    };
  }

  return { ok: true };
}

export async function readBoundedTextBody(
  request: Request,
  maxBytes = MAX_JSON_BODY_BYTES,
): Promise<{ ok: true; text: string } | { ok: false; status: number; error: string }> {
  const byteLimit = Number.isSafeInteger(maxBytes) && maxBytes >= 0 ? maxBytes : MAX_JSON_BODY_BYTES;
  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader !== null) {
    const length = Number(contentLengthHeader);
    if (!Number.isSafeInteger(length) || length < 0) {
      return { ok: false, status: 400, error: 'Invalid Content-Length header.' };
    }
    if (length > byteLimit) {
      return { ok: false, status: 413, error: 'Request payload is too large.' };
    }
  }

  // Enforce the byte cap while consuming the stream. Never buffer an unbounded
  // chunked/no-Content-Length request before deciding whether to reject it.
  const body = request.body;
  if (!body) return { ok: true, text: '' };

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > byteLimit) {
        await reader.cancel().catch(() => {});
        return { ok: false, status: 413, error: 'Request payload is too large.' };
      }
      chunks.push(value);
    }
  } catch {
    await reader.cancel().catch(() => {});
    return { ok: false, status: 400, error: 'Unable to read request body.' };
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // A cancelled or failed stream may already have released its reader.
    }
  }

  if (totalBytes === 0) return { ok: true, text: '' };
  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(bytes) };
}

export async function readJsonBody<T = Record<string, unknown>>(
  request: Request,
): Promise<{ ok: true; data: T } | { ok: false; status: number; error: string }> {
  const bounded = await readBoundedTextBody(request);
  if (!bounded.ok) return bounded;
  if (!bounded.text.trim()) return { ok: true, data: {} as T };
  try {
    return { ok: true, data: JSON.parse(bounded.text) as T };
  } catch {
    return { ok: false, status: 400, error: 'Invalid JSON request body.' };
  }
}
