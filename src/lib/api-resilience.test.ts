import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ApiError,
  apiRequest,
  buildApiUrl,
  isSameOriginApi,
  resolveApiBaseUrl,
  setAuthToken,
} from '../services/api.ts';

test('same-origin API enforcement: /api/notices/active, all HTTP methods, blocks direct Worker URLs', async () => {
  const originalFetch = globalThis.fetch;
  setAuthToken(null);

  try {
    assert.equal(isSameOriginApi(), true);
    // Even if a stale VITE_API_BASE_URL is supplied, browser API base stays strictly same-origin
    assert.equal(resolveApiBaseUrl('https://draftwork-api.saikiadhrishit.workers.dev'), '');
    assert.equal(resolveApiBaseUrl('http://localhost:8787'), '');
    assert.equal(buildApiUrl('/api/notices/active'), '/api/notices/active');
    assert.equal(buildApiUrl('api/community?q=workers&limit=5'), '/api/community?q=workers&limit=5');

    // Direct cross-origin / Worker URLs and protocol-relative URLs are strictly rejected
    assert.throws(() => buildApiUrl('https://draftwork-api.saikiadhrishit.workers.dev/api/notices/active'));
    assert.throws(() => buildApiUrl('//draftwork-api.saikiadhrishit.workers.dev/api/auth/me'));
    assert.throws(() => buildApiUrl('/not-api/health'));

    // Every HTTP method (GET, POST, PUT, PATCH, DELETE) calls relative /api/* with credentials: 'include'
    const captured: Array<{ url: string; method: string; credentials?: RequestCredentials; csrf: string | null }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      captured.push({
        url: String(input),
        method: String(init?.method ?? 'GET'),
        credentials: init?.credentials,
        csrf: headers.get('X-Requested-With'),
      });
      return new Response(JSON.stringify({ ok: true, notices: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    await apiRequest('/api/notices/active');
    await apiRequest('/api/community/topics/subscriptions', { method: 'POST', body: JSON.stringify({ topicSlug: 'web-platform' }) });
    await apiRequest('/api/mentorship/profile', { method: 'PUT', body: JSON.stringify({ roleMode: 'mentor' }) });
    await apiRequest('/api/admin/notices/n-1', { method: 'PATCH', body: JSON.stringify({ isActive: false }) });
    await apiRequest('/api/admin/notices/n-1', { method: 'DELETE' });

    assert.equal(captured.length, 5);
    assert.equal(captured[0].url, '/api/notices/active');
    for (const req of captured) {
      assert.ok(req.url.startsWith('/api/'), `Expected relative /api/* path, got ${req.url}`);
      assert.equal(req.url.includes('draftwork-api.saikiadhrishit.workers.dev'), false);
      assert.equal(req.credentials, 'include');
    }
    for (const req of captured.slice(1)) {
      assert.equal(req.csrf, 'Draftwork');
    }
  } finally {
    globalThis.fetch = originalFetch;
    setAuthToken(null);
  }
});

test('apiRequest sends X-Draftwork-Cookie-Only on same-origin auth and handles blocked requests gracefully', async () => {
  const originalFetch = globalThis.fetch;
  setAuthToken(null);
  let calls = 0;

  try {
    let capturedHeaders: Headers | null = null;
    let capturedCredentials: RequestCredentials | undefined;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls += 1;
      capturedHeaders = new Headers(init?.headers);
      capturedCredentials = init?.credentials;
      return new Response(JSON.stringify({ user: { id: 'u-1', username: 'coldowl' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const loginRes = await apiRequest<{ user: { username: string }; token?: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'coldowl@example.com', password: 'Password123!' }),
    });
    assert.equal(loginRes.user.username, 'coldowl');
    assert.equal(loginRes.token, undefined);
    const headersToCheck = capturedHeaders as Headers | null;
    assert.ok(headersToCheck, 'Expected request headers to be captured');
    assert.equal(headersToCheck.get('X-Draftwork-Cookie-Only'), '1');
    assert.equal(headersToCheck.get('X-Requested-With'), 'Draftwork');
    assert.equal(capturedCredentials, 'include');

    // Blocked external/content-blocker network failure produces clear ApiError with no retry loop
    calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;

    await assert.rejects(
      () => apiRequest('/api/community'),
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.status, 0);
        assert.match(err.message, /privacy\/content-blocker/i);
        return true;
      }
    );
    assert.equal(calls, 1, 'Blocked requests must fail cleanly without endless retries');

    // AbortError passes through untouched
    globalThis.fetch = (async () => {
      throw new DOMException('Aborted', 'AbortError');
    }) as typeof fetch;

    await assert.rejects(
      () => apiRequest('/api/community'),
      (err: unknown) => err instanceof DOMException && err.name === 'AbortError'
    );
  } finally {
    globalThis.fetch = originalFetch;
    setAuthToken(null);
  }
});

test('cookie-only login and registration omit stale bearer credentials', async () => {
  const originalFetch = globalThis.fetch;
  const captured: Array<{ url: string; authorization: string | null; cookieOnly: string | null }> = [];
  setAuthToken('previous-account-bearer-token');

  try {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      captured.push({
        url: String(input),
        authorization: headers.get('Authorization'),
        cookieOnly: headers.get('X-Draftwork-Cookie-Only'),
      });
      return new Response(JSON.stringify({ user: { id: 'next-user', username: 'next-user' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    await apiRequest('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'next@example.test', password: 'TestPassword123!' }),
    });
    await apiRequest('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        displayName: 'Next User',
        username: 'next-user',
        email: 'next@example.test',
        password: 'TestPassword123!',
        skills: [],
      }),
    });
    await apiRequest('/api/auth/me');

    assert.equal(captured.length, 3);
    assert.equal(captured[0].authorization, null);
    assert.equal(captured[1].authorization, null);
    assert.equal(captured[0].cookieOnly, '1');
    assert.equal(captured[1].cookieOnly, '1');
    assert.equal(captured[2].authorization, 'Bearer previous-account-bearer-token');
  } finally {
    globalThis.fetch = originalFetch;
    setAuthToken(null);
  }
});

test('apiRequest rejects successful SPA HTML fallbacks instead of returning null', async () => {
  const originalFetch = globalThis.fetch;
  setAuthToken(null);
  try {
    globalThis.fetch = (async () => new Response(
      '<!doctype html><html><body>Draftwork app</body></html>',
      { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } },
    )) as typeof fetch;

    await assert.rejects(
      () => apiRequest('/api/projects?regression=spa-fallback'),
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.status, 200);
        assert.match(err.message, /non-JSON response/i);
        return true;
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
    setAuthToken(null);
  }
});

test('apiRequest accepts valid JSON vendor content types and handles 204 responses', async () => {
  const originalFetch = globalThis.fetch;
  setAuthToken(null);
  try {
    globalThis.fetch = (async () => new Response('{"ok":true}', {
      status: 200,
      headers: { 'content-type': 'application/problem+json' },
    })) as typeof fetch;
    const value = await apiRequest<{ ok: boolean }>('/api/test/vendor-json');
    assert.equal(value.ok, true);

    globalThis.fetch = (async () => new Response(null, { status: 204 })) as typeof fetch;
    const empty = await apiRequest<undefined>('/api/test/no-content');
    assert.equal(empty, undefined);
  } finally {
    globalThis.fetch = originalFetch;
    setAuthToken(null);
  }
});

test('public/_headers keeps the app CSP strict and confines dynamic execution to the opaque Academy sandbox', () => {
  const headersPath = path.resolve(process.cwd(), 'public/_headers');
  const content = fs.readFileSync(headersPath, 'utf8');
  const [appRules, sandboxRules = ''] = content.split('/academy-sandbox.html');

  assert.match(appRules, /connect-src 'self' wss:\/\/draftwork-api\.saikiadhrishit\.workers\.dev(?:;|\s|$)/);
  assert.doesNotMatch(appRules, /connect-src[^;\n]*https:\/\/[^;\n]*workers\.dev/i);
  assert.doesNotMatch(appRules, /connect-src[^;\n]*wss:\/\/(?!draftwork-api\.saikiadhrishit\.workers\.dev)[^;\n]+/i);
  assert.match(appRules, /script-src 'self' 'wasm-unsafe-eval'(?:;|\s|$)/);
  assert.doesNotMatch(appRules, /script-src[^;\n]*'unsafe-eval'(?:\s|;)/);
  assert.match(appRules, /worker-src 'self' blob:(?:;|\s|$)/);
  assert.match(appRules, /frame-src 'self' https:\/\/www\.youtube-nocookie\.com(?:;|\s|$)/);
  assert.match(appRules, /object-src 'none'(?:;|\s|$)/);
  assert.match(appRules, /frame-ancestors 'none'(?:;|\s|$)/);
  assert.match(appRules, /base-uri 'self'(?:;|\s|$)/);
  assert.doesNotMatch(content, /fonts\.googleapis\.com|fonts\.gstatic\.com/i);
  assert.doesNotMatch(content, /interest-cohort/i);
  assert.match(content, /Permissions-Policy:\s*camera=\(\),\s*microphone=\(\),\s*geolocation=\(\)/);

  assert.match(sandboxRules, /! Content-Security-Policy/);
  assert.match(sandboxRules, /script-src 'unsafe-inline' 'unsafe-eval'/);
  assert.match(sandboxRules, /worker-src blob:/);
  assert.match(sandboxRules, /connect-src 'none'/);
  assert.match(sandboxRules, /frame-ancestors 'self'/);
  assert.match(sandboxRules, /sandbox allow-scripts/);
  assert.match(sandboxRules, /! X-Frame-Options/);
  assert.match(sandboxRules, /X-Frame-Options: SAMEORIGIN/);
});
