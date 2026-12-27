/**
 * Cloudflare Pages Function same-origin API proxy:
 *   Browser -> https://draftwork-ewr.pages.dev/api/*
 *           -> https://draftwork-api.saikiadhrishit.workers.dev/api/*
 *
 * Why this exists:
 * - Brave Shields, Safari ITP, and Firefox ETP block or partition third-party cookies
 *   across `pages.dev` and `workers.dev` (different eTLD+1 registrable domains).
 * - Routing `/api/*` through this Pages Function makes authentication and API requests
 *   genuinely first-party (same-origin) so `HttpOnly; Secure; SameSite=Lax; Path=/`
 *   session cookies persist reliably across reloads and browser restarts.
 *
 * Security guarantees:
 * - Hardcoded upstream allowlist (no SSRF / open-proxy target injection).
 * - Strictly proxies `/api/*` paths only; rejects traversal or control characters.
 * - Rewrites `draftwork_session` cookies into first-party `HttpOnly; Secure; SameSite=Lax; Path=/`.
 * - Preserves `Origin`, `Referer`, `Authorization`, `Cookie`, `X-Requested-With`, and `X-Request-Id`.
 * - Never exposes session tokens in browser JSON responses when `X-Draftwork-Cookie-Only: 1` is sent.
 */

export const DEFAULT_UPSTREAM_WORKER_ORIGIN = 'https://draftwork-api.saikiadhrishit.workers.dev';
export const SESSION_COOKIE_NAME = 'draftwork_session';

const ALLOWED_UPSTREAM_ORIGINS = new Set<string>([
  'https://draftwork-api.saikiadhrishit.workers.dev',
]);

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

export interface ProxyEnv {
  DRAFTWORK_API_ORIGIN?: string;
}

export interface PagesFunctionContext {
  request: Request;
  env: ProxyEnv;
}

export function resolveUpstreamOrigin(env?: ProxyEnv): string {
  const candidate = env?.DRAFTWORK_API_ORIGIN?.trim().replace(/\/+$/, '');
  if (candidate && ALLOWED_UPSTREAM_ORIGINS.has(candidate)) {
    return candidate;
  }
  return DEFAULT_UPSTREAM_WORKER_ORIGIN;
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
 * a first-party cookie on `draftwork-ewr.pages.dev` even under Brave Shields.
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
]);

function buildUpstreamHeaders(request: Request, incomingUrl: URL): Headers {
  const out = new Headers();
  request.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (HOP_BY_HOP_HEADERS.has(lower)) return;
    if (UNTRUSTED_FORWARDING_HEADERS.has(lower)) return;
    if (lower.startsWith('cf-')) return;
    out.set(key, value);
  });

  // Derive forwarded client IP strictly from Cloudflare's edge header (never client-supplied headers)
  const clientIp = request.headers.get('cf-connecting-ip')?.trim();
  if (clientIp) {
    out.set('x-forwarded-for', clientIp);
  }

  // Ensure mutating same-origin requests carry an exact Origin for Worker CSRF enforcement
  const method = request.method.toUpperCase();
  const isMutating = method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
  if (isMutating && !out.has('origin')) {
    out.set('origin', incomingUrl.origin);
  }

  return out;
}

export async function proxyApiRequest(
  context: PagesFunctionContext,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const { request, env } = context;
  const incomingUrl = new URL(request.url);

  if (!isSafeApiPathname(incomingUrl.pathname)) {
    return new Response(JSON.stringify({ error: 'Invalid API path.' }), {
      status: 400,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'x-content-type-options': 'nosniff',
        'cache-control': 'no-store',
      },
    });
  }

  const upstreamOrigin = resolveUpstreamOrigin(env);
  const upstreamUrl = new URL(`${incomingUrl.pathname}${incomingUrl.search}`, upstreamOrigin);
  if (upstreamUrl.origin !== upstreamOrigin) {
    return new Response(JSON.stringify({ error: 'Invalid API target.' }), {
      status: 400,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'x-content-type-options': 'nosniff',
        'cache-control': 'no-store',
      },
    });
  }

  const method = request.method.toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';
  const requestBody = hasBody ? await request.arrayBuffer() : undefined;
  const cookieOnlyRequested =
    request.headers.get('x-draftwork-cookie-only') === '1' &&
    COOKIE_ONLY_AUTH_PATHS.has(incomingUrl.pathname);

  let upstreamResponse: Response;
  try {
    upstreamResponse = await fetchImpl(upstreamUrl.toString(), {
      method,
      headers: buildUpstreamHeaders(request, incomingUrl),
      body: requestBody && requestBody.byteLength > 0 ? requestBody : undefined,
      redirect: 'manual',
    });
  } catch {
    return new Response(
      JSON.stringify({
        error: 'Unable to reach Draftwork API right now. Please try again in a moment.',
        status: 'upstream_unavailable',
      }),
      {
        status: 502,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'x-content-type-options': 'nosniff',
          'cache-control': 'no-store',
        },
      },
    );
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
  if (incomingUrl.pathname.startsWith('/api/auth/')) {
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
