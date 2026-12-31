/**
 * Cloudflare Pages Function same-origin API proxy:
 *   Browser -> <your-pages-origin>/api/*
 *           -> <DRAFTWORK_API_ORIGIN>/api/*
 *
 * Why this exists:
 * - Brave Shields, Safari ITP, and Firefox ETP block or partition third-party cookies
 *   across separate eTLD+1 registrable domains (e.g. `pages.dev` and `workers.dev`).
 * - Routing `/api/*` through this Pages Function makes authentication and API requests
 *   genuinely first-party (same-origin) so `HttpOnly; Secure; SameSite=Lax; Path=/`
 *   session cookies persist reliably across reloads and browser restarts.
 *
 * Security guarantees:
 * - Fail-closed upstream resolution: requires both `DRAFTWORK_API_ORIGIN` and
 *   `ALLOWED_UPSTREAM_ORIGINS` (never silently falls back to a hardcoded production host).
 * - Strictly proxies `/api/*` paths only; rejects traversal, backslashes, and control chars.
 * - Strips hop-by-hop headers and untrusted client-supplied forwarding IP headers.
 * - Rewrites `draftwork_session` cookies into first-party `HttpOnly; Secure; SameSite=Lax; Path=/`.
 * - Forces `Cache-Control: no-store` on private/authenticated API responses.
 * - Never exposes session tokens in browser JSON responses when `X-Draftwork-Cookie-Only: 1` is sent.
 */
import { parseExactOrigin, resolveConfiguredUpstreamOrigin } from '../../src/lib/runtimeConfig.ts';
import {
  createTrustedProxyIpHeaders,
  TRUSTED_PROXY_IP_HEADERS,
} from '../../src/lib/trustedProxyIp.ts';

export const SESSION_COOKIE_NAME = 'draftwork_session';

const HOP_BY_HOP_HEADERS = new Set<string>([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
  'content-length',
]);

const COOKIE_ONLY_AUTH_PATHS = new Set<string>([
  '/api/auth/login',
  '/api/auth/register',
]);

export const PRIVATE_NO_STORE_PREFIXES = [
  '/api/auth/',
  '/api/wallet',
  '/api/admin/',
  '/api/users/me',
  '/api/dashboard',
  '/api/notifications',
  '/api/network/',
  '/api/academy/',
  '/api/github/',
  '/api/api-keys',
  '/api/ecosystem/me/',
  '/api/realtime/',
  '/api/economy/',
  '/api/ai/',
  '/api/hiring/',
  '/api/freelance/',
  '/api/disputes',
  '/api/attribution-disputes',
  '/api/email/',
  '/api/health',
  '/api/notices/active',
];

export interface ProxyEnv {
  DRAFTWORK_API_ORIGIN?: string;
  ALLOWED_UPSTREAM_ORIGINS?: string;
  ENVIRONMENT?: string;
  APP_PUBLIC_URL?: string;
  PROXY_IP_HMAC_SECRET?: string;
}

export interface PagesFunctionContext {
  request: Request;
  env: ProxyEnv;
}

export function resolveUpstreamOrigin(env?: ProxyEnv): string | null {
  if (!env) return null;
  const result = resolveConfiguredUpstreamOrigin(env);
  return result.ok ? result.origin : null;
}

export function isSafeApiPathname(pathname: string): boolean {
  if (!pathname.startsWith('/api/')) return false;
  if (pathname.includes('\\') || /[\r\n\0]/.test(pathname)) return false;
  try {
    const decoded = decodeURIComponent(pathname);
    if (!decoded.startsWith('/api/')) return false;
    if (decoded.split('/').some((seg) => seg === '..')) return false;
    if (decoded.includes('\\') || /[\r\n\0]/.test(decoded)) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Converts an upstream `draftwork_session` Set-Cookie header into a strict
 * first-party same-origin cookie: `HttpOnly; Secure; SameSite=Lax; Path=/`.
 * Strips `Domain`, `SameSite=None`, and `Partitioned` so browsers store it as
 * a first-party cookie on the Pages origin even under strict tracking protection.
 */
export function rewriteSetCookieForSameOrigin(rawCookie: string): string {
  const segments = rawCookie
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length === 0) return rawCookie;

  const [nameValue, ...attrs] = segments;
  const eqIdx = nameValue.indexOf('=');
  if (eqIdx === -1) return rawCookie;
  const cookieName = nameValue.slice(0, eqIdx).trim();

  if (cookieName !== SESSION_COOKIE_NAME) {
    // Non-session cookies (if any) stay strictly scoped by stripping Domain
    const filtered = attrs.filter((a) => !/^domain=/i.test(a));
    return [nameValue, ...filtered].join('; ');
  }

  let maxAgeAttr: string | null = null;
  let expiresAttr: string | null = null;
  for (const attr of attrs) {
    if (/^max-age=/i.test(attr)) maxAgeAttr = attr;
    else if (/^expires=/i.test(attr)) expiresAttr = attr;
  }

  const normalized = [nameValue, 'Path=/', 'HttpOnly', 'Secure', 'SameSite=Lax'];
  if (maxAgeAttr) normalized.push(maxAgeAttr);
  else if (expiresAttr) normalized.push(expiresAttr);
  return normalized.join('; ');
}

function getSetCookieHeaders(headers: Headers): string[] {
  const withHelper = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof withHelper.getSetCookie === 'function') {
    const list = withHelper.getSetCookie();
    if (Array.isArray(list) && list.length > 0) return list;
  }
  const single = headers.get('set-cookie');
  return single ? [single] : [];
}

const UNTRUSTED_FORWARDING_HEADERS = new Set<string>([
  'x-forwarded-for',
  'x-real-ip',
  'forwarded',
  'true-client-ip',
  'x-client-ip',
  TRUSTED_PROXY_IP_HEADERS.ip,
  TRUSTED_PROXY_IP_HEADERS.timestamp,
  TRUSTED_PROXY_IP_HEADERS.signature,
  TRUSTED_PROXY_IP_HEADERS.hop,
]);

async function buildUpstreamHeaders(request: Request, incomingUrl: URL, env: ProxyEnv): Promise<Headers> {
  const out = new Headers();
  request.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (HOP_BY_HOP_HEADERS.has(lower)) return;
    if (UNTRUSTED_FORWARDING_HEADERS.has(lower)) return;
    if (lower.startsWith('cf-')) return;
    out.set(key, value);
  });

  // Mark this as a Pages proxy hop even when signing is misconfigured, so the
  // Worker can fail closed on mutations instead of sharing the "unknown" IP bucket.
  out.set(TRUSTED_PROXY_IP_HEADERS.hop, 'pages');

  // Sign Cloudflare's edge-observed IP for the cross-zone Worker hop. The Worker
  // verifies the HMAC before using it; unsigned forwarding headers are never trusted.
  const signedIpHeaders = await createTrustedProxyIpHeaders(
    env.PROXY_IP_HMAC_SECRET ?? '',
    request.headers.get('cf-connecting-ip'),
    request.method,
    incomingUrl.pathname,
  );
  signedIpHeaders?.forEach((value, key) => out.set(key, value));

  // Preserve the browser's same-origin proof, but normalize Pages preview hosts to the
  // canonical app origin understood by the Worker. Never synthesize Origin when the
  // browser omitted it: cookie-authenticated writes must still fail closed without it.
  const method = request.method.toUpperCase();
  const isMutating = method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
  const browserOrigin = request.headers.get('origin');
  const canonicalAppOrigin = parseExactOrigin(env.APP_PUBLIC_URL);
  if (isMutating && browserOrigin && parseExactOrigin(browserOrigin) === incomingUrl.origin && canonicalAppOrigin) {
    out.set('origin', canonicalAppOrigin);
  }

  return out;
}

function errorResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
    },
  });
}

export async function proxyApiRequest(
  context: PagesFunctionContext,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const { request, env } = context;
  const incomingUrl = new URL(request.url);

  if (!isSafeApiPathname(incomingUrl.pathname)) {
    return errorResponse(400, { error: 'Invalid API path.', code: 'INVALID_API_PATH' });
  }

  const upstreamResolved = resolveConfiguredUpstreamOrigin(env ?? {});
  if (!upstreamResolved.ok) {
    return errorResponse(503, {
      error: upstreamResolved.error,
      code: upstreamResolved.code,
    });
  }

  const upstreamOrigin = upstreamResolved.origin;
  const upstreamUrl = new URL(`${incomingUrl.pathname}${incomingUrl.search}`, upstreamOrigin);
  if (upstreamUrl.origin !== upstreamOrigin) {
    return errorResponse(400, { error: 'Invalid API target.', code: 'INVALID_API_TARGET' });
  }

  const method = request.method.toUpperCase();
  const isMutating = method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
  const browserOrigin = request.headers.get('origin');
  if (isMutating && browserOrigin !== null && parseExactOrigin(browserOrigin) !== incomingUrl.origin) {
    return errorResponse(403, {
      error: 'Cross-origin request blocked.',
      code: 'CROSS_ORIGIN_REQUEST_BLOCKED',
    });
  }

  const hasBody = method !== 'GET' && method !== 'HEAD';
  const requestBody = hasBody ? await request.arrayBuffer() : undefined;
  const cookieOnlyRequested =
    request.headers.get('x-draftwork-cookie-only') === '1' &&
    COOKIE_ONLY_AUTH_PATHS.has(incomingUrl.pathname);

  let upstreamResponse: Response;
  try {
    upstreamResponse = await fetchImpl(upstreamUrl.toString(), {
      method,
      headers: await buildUpstreamHeaders(request, incomingUrl, env),
      body: requestBody && requestBody.byteLength > 0 ? requestBody : undefined,
      redirect: 'manual',
    });
  } catch {
    return errorResponse(502, {
      error: 'Unable to reach Draftwork API right now. Please try again in a moment.',
      status: 'upstream_unavailable',
    });
  }

  const responseHeaders = new Headers();
  upstreamResponse.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (HOP_BY_HOP_HEADERS.has(lower)) return;
    if (lower === 'set-cookie') return;
    // Strip upstream cross-origin CORS headers on same-origin responses to avoid confusion
    if (lower.startsWith('access-control-')) return;
    responseHeaders.set(key, value);
  });

  responseHeaders.set('x-content-type-options', 'nosniff');
  if (!responseHeaders.has('referrer-policy')) {
    responseHeaders.set('referrer-policy', 'strict-origin-when-cross-origin');
  }

  const isPrivatePath =
    PRIVATE_NO_STORE_PREFIXES.some((prefix) => incomingUrl.pathname.startsWith(prefix)) ||
    request.headers.has('authorization') ||
    request.headers.has('cookie');
  if (isPrivatePath || !responseHeaders.has('cache-control')) {
    responseHeaders.set('cache-control', 'no-store');
  }

  const setCookies = getSetCookieHeaders(upstreamResponse.headers);
  let hasSessionCookie = false;
  for (const rawCookie of setCookies) {
    const rewritten = rewriteSetCookieForSameOrigin(rawCookie);
    if (rewritten.startsWith(`${SESSION_COOKIE_NAME}=`)) {
      hasSessionCookie = true;
    }
    responseHeaders.append('set-cookie', rewritten);
  }

  // When the browser frontend opts into cookie-only mode and the upstream actually issued
  // an HttpOnly session cookie, strip the raw `token` field so JS never touches it.
  if (
    cookieOnlyRequested &&
    hasSessionCookie &&
    upstreamResponse.ok &&
    (upstreamResponse.headers.get('content-type') ?? '').includes('application/json')
  ) {
    const payload = (await upstreamResponse.json()) as Record<string, unknown>;
    if ('token' in payload) {
      delete payload.token;
    }
    responseHeaders.delete('content-length');
    return new Response(JSON.stringify(payload), {
      status: upstreamResponse.status,
      headers: responseHeaders,
    });
  }

  const responseBody =
    upstreamResponse.status === 204 || upstreamResponse.status === 304 ? null : upstreamResponse.body;

  return new Response(responseBody, {
    status: upstreamResponse.status,
    headers: responseHeaders,
  });
}

export const onRequest = (context: PagesFunctionContext): Promise<Response> => {
  return proxyApiRequest(context);
};
