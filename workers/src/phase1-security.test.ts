import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { proxyApiRequest } from '../../functions/api/[[path]].ts';
import worker from './index.ts';
import {
  checkDistributedRateLimit,
  checkRateLimit,
  extractTrustedClientIp,
  resetRateLimiterForTests,
} from './rateLimit.ts';
import { extractSessionToken, verifyCsrf } from './http.ts';
import {
  createTrustedProxyIpHeaders,
  verifyTrustedProxyIpHeaders,
} from '../../src/lib/trustedProxyIp.ts';
import type { D1Database } from './types.ts';

function createRateLimitD1() {
  const db = new DatabaseSync(':memory:');
  const sql = fs.readFileSync(
    path.resolve(process.cwd(), 'database/migrations/0029_distributed_rate_limits.sql'),
    'utf8',
  );
  db.exec(sql);
  db.exec(fs.readFileSync(
    path.resolve(process.cwd(), 'database/migrations/0032_sliding_rate_limit_events.sql'),
    'utf8',
  ));
  const d1 = {
    prepare(query: string) {
      let bound: unknown[] = [];
      return {
        bind(...args: unknown[]) {
          bound = args;
          return this;
        },
        async first<T>() {
          const stmt = db.prepare(query);
          const row = stmt.get(...(bound as never[]));
          return (row as T | undefined) ?? null;
        },
        async run() {
          const stmt = db.prepare(query);
          const info = stmt.run(...(bound as never[]));
          return { success: true, meta: { changes: Number(info.changes) } };
        },
        async all<T>() {
          const stmt = db.prepare(query);
          return { results: stmt.all(...(bound as never[])) as T[] };
        },
      };
    },
  } as unknown as D1Database;
  return { db, d1 };
}

test('Proxy strips spoofed forwarding headers and preserves verified cf-connecting-ip only', async () => {
  const captured: { headers: Headers | null } = { headers: null };
  const request = new Request('https://draftwork-ewr.pages.dev/api/health', {
    method: 'GET',
    headers: {
      'x-forwarded-for': '203.0.113.99, 198.51.100.1',
      'x-real-ip': '203.0.113.77',
      'forwarded': 'for=203.0.113.55',
      'true-client-ip': '203.0.113.44',
      'cf-connecting-ip': '192.0.2.10',
    },
  });

  const res = await proxyApiRequest(
    {
      request,
      env: {
        DRAFTWORK_API_ORIGIN: 'https://api.example.test',
        ALLOWED_UPSTREAM_ORIGINS: 'https://api.example.test',
        PROXY_IP_HMAC_SECRET: 'test-proxy-secret-that-is-at-least-32-bytes-long',
      },
    },
    async (_url, init) => {
      captured.headers = new Headers(init?.headers);
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  );
  assert.equal(res.status, 200);
  assert.ok(captured.headers);
  assert.equal(captured.headers.get('x-nexwork-proxy-client-ip'), '192.0.2.10');
  assert.ok(captured.headers.get('x-nexwork-proxy-signature'));
  assert.equal(captured.headers.get('x-forwarded-for'), null);
  assert.equal(captured.headers.get('x-real-ip'), null);
  assert.equal(captured.headers.get('forwarded'), null);
  assert.equal(captured.headers.get('true-client-ip'), null);
  assert.equal(captured.headers.get('x-nexwork-proxy-hop'), 'pages');
  assert.equal(
    await verifyTrustedProxyIpHeaders(
      captured.headers,
      'test-proxy-secret-that-is-at-least-32-bytes-long',
      'GET',
      '/api/health',
    ),
    '192.0.2.10',
  );
});

test('Signed proxy IP metadata is method/path/age bound and rejects spoofed or replayed headers', async () => {
  const secret = 'test-proxy-secret-that-is-at-least-32-bytes-long';
  const signed = await createTrustedProxyIpHeaders(secret, '198.51.100.25', 'POST', '/api/auth/login', 1_700_000_000_000);
  assert.ok(signed);
  assert.equal(await verifyTrustedProxyIpHeaders(signed, secret, 'POST', '/api/auth/login', 1_700_000_030_000), '198.51.100.25');
  assert.equal(await verifyTrustedProxyIpHeaders(signed, secret, 'GET', '/api/auth/login', 1_700_000_030_000), null);
  assert.equal(await verifyTrustedProxyIpHeaders(signed, secret, 'POST', '/api/projects', 1_700_000_030_000), null);
  assert.equal(await verifyTrustedProxyIpHeaders(signed, 'wrong-secret-of-sufficient-length', 'POST', '/api/auth/login', 1_700_000_030_000), null);
  assert.equal(await verifyTrustedProxyIpHeaders(signed, secret, 'POST', '/api/auth/login', 1_700_000_061_000), null);

  const spoofed = new Headers(signed);
  spoofed.set('x-nexwork-proxy-client-ip', '203.0.113.90');
  assert.equal(await verifyTrustedProxyIpHeaders(spoofed, secret, 'POST', '/api/auth/login', 1_700_000_030_000), null);
  assert.equal(await createTrustedProxyIpHeaders('short', '198.51.100.25', 'GET', '/api/health'), null);
});

test('Rate limiter ignores spoofed X-Forwarded-For and enforces D1 limits atomically under concurrency', async () => {
  resetRateLimiterForTests();
  const spoof1 = new Request('https://api.example/api/auth/login', {
    method: 'POST',
    headers: { 'x-forwarded-for': '1.2.3.4' },
  });
  const spoof2 = new Request('https://api.example/api/auth/login', {
    method: 'POST',
    headers: { 'x-forwarded-for': '5.6.7.8' },
  });
  assert.equal(extractTrustedClientIp(spoof1), 'unknown');
  assert.equal(extractTrustedClientIp(spoof2), 'unknown');

  // Even rotating X-Forwarded-For hits the exact same 'unknown' bucket
  const policy = { bucket: 'spoof-test', maxRequests: 2, windowMs: 60_000 };
  assert.equal((await checkRateLimit(spoof1, policy, 1000)).allowed, true);
  assert.equal((await checkRateLimit(spoof2, policy, 1001)).allowed, true);
  assert.equal((await checkRateLimit(new Request('https://api.example/api/auth/login', { headers: { 'x-forwarded-for': '9.9.9.9' } }), policy, 1002)).allowed, false);

  const { db, d1 } = createRateLimitD1();
  try {
    const distPolicy = { bucket: 'dist-auth', maxRequests: 3, windowMs: 60_000 };
    const makeReq = () =>
      new Request('https://api.example/api/auth/login', {
        method: 'POST',
        headers: { 'cf-connecting-ip': '198.51.100.25' },
      });

    // Fire 8 concurrent requests; strictly 3 should pass
    const results = await Promise.all(
      Array.from({ length: 8 }, () => checkDistributedRateLimit(d1, makeReq(), distPolicy, 10_000)),
    );
    const allowedCount = results.filter((r) => r.allowed).length;
    const blockedCount = results.filter((r) => !r.allowed).length;
    assert.equal(allowedCount, 3);
    assert.equal(blockedCount, 5);

    // After window elapses, requests are allowed again
    const afterWindow = await checkDistributedRateLimit(d1, makeReq(), distPolicy, 71_000);
    assert.equal(afterWindow.allowed, true);

    // Raw IP addresses must never appear in rate-limit keys.
    const rows = db.prepare('SELECT bucket_key FROM rate_limit_events').all() as Array<{ bucket_key: string }>;
    assert.ok(rows.length >= 1);
    for (const row of rows) assert.doesNotMatch(row.bucket_key, /198\.51\.100\.25/);

    // Exact rolling window: expiring the first event must not discard later requests.
    const staggeredPolicy = { bucket: 'staggered-auth', maxRequests: 3, windowMs: 60_000 };
    const staggeredReq = () => new Request('https://api.example/api/auth/login', {
      method: 'POST',
      headers: { 'cf-connecting-ip': '198.51.100.26' },
    });
    assert.equal((await checkDistributedRateLimit(d1, staggeredReq(), staggeredPolicy, 0)).allowed, true);
    assert.equal((await checkDistributedRateLimit(d1, staggeredReq(), staggeredPolicy, 20_000)).allowed, true);
    assert.equal((await checkDistributedRateLimit(d1, staggeredReq(), staggeredPolicy, 40_000)).allowed, true);
    assert.equal((await checkDistributedRateLimit(d1, staggeredReq(), staggeredPolicy, 60_001)).allowed, true);
    const stillFull = await checkDistributedRateLimit(d1, staggeredReq(), staggeredPolicy, 70_001);
    assert.equal(stillFull.allowed, false);
    assert.equal(stillFull.retryAfterSeconds, 10);
    assert.equal((await checkDistributedRateLimit(d1, staggeredReq(), staggeredPolicy, 80_001)).allowed, true);
  } finally {
    db.close();
  }
});

test('CSRF strictly rejects missing, null, mismatched, and port-mismatched Origins on cookie mutations', () => {
  const env = {
    ALLOWED_ORIGINS: 'https://draftwork-ewr.pages.dev',
    SESSION_TRANSPORT: 'dual' as const,
  };

  // Absent Origin with valid X-Requested-With MUST still be blocked
  const missingOrigin = new Request('https://api.example/api/projects', {
    method: 'POST',
    headers: { 'x-requested-with': 'Draftwork' },
  });
  assert.equal(verifyCsrf(missingOrigin, env, 'cookie').ok, false);

  // Referer alone does NOT substitute for missing Origin
  const refererOnly = new Request('https://api.example/api/projects', {
    method: 'POST',
    headers: {
      referer: 'https://draftwork-ewr.pages.dev/dashboard',
      'x-requested-with': 'Draftwork',
    },
  });
  assert.equal(verifyCsrf(refererOnly, env, 'cookie').ok, false);

  // 'null', wrong port, and spoofed host origins are blocked
  for (const badOrigin of [
    'null',
    'https://draftwork-ewr.pages.dev:8443',
    'https://draftwork-ewr.pages.dev.evil.example',
    'http://draftwork-ewr.pages.dev',
    'http://localhost:3000',
  ]) {
    const req = new Request('https://api.example/api/projects', {
      method: 'POST',
      headers: { origin: badOrigin, 'x-requested-with': 'Draftwork' },
    });
    assert.equal(verifyCsrf(req, env, 'cookie').ok, false, `Expected origin "${badOrigin}" to be blocked`);
  }

  // Exact matching Origin + CSRF header succeeds
  const valid = new Request('https://api.example/api/projects', {
    method: 'POST',
    headers: { origin: 'https://draftwork-ewr.pages.dev', 'x-requested-with': 'Draftwork' },
  });
  assert.equal(verifyCsrf(valid, env, 'cookie').ok, true);
});

test('Session extraction in dual mode consistently prioritizes explicit Bearer over cookie', () => {
  const req = new Request('https://api.example/api/auth/me', {
    headers: {
      authorization: 'Bearer explicit-bearer-tok',
      cookie: 'draftwork_session=ambient-cookie-tok',
    },
  });
  const extracted = extractSessionToken(req, { SESSION_TRANSPORT: 'dual' });
  assert.equal(extracted.source, 'bearer');
  assert.equal(extracted.token, 'explicit-bearer-tok');

  const cookieOnlyReq = new Request('https://api.example/api/auth/me', {
    headers: { cookie: 'draftwork_session=ambient-cookie-tok' },
  });
  const cookieExtracted = extractSessionToken(cookieOnlyReq, { SESSION_TRANSPORT: 'dual' });
  assert.equal(cookieExtracted.source, 'cookie');
  assert.equal(cookieExtracted.token, 'ambient-cookie-tok');
});


test('Production limits fail closed without D1 event storage and Pages proxy fails closed without its HMAC secret', async () => {
  resetRateLimiterForTests();
  const request = new Request('https://api.example/api/auth/login', {
    method: 'POST',
    headers: { 'x-forwarded-for': '203.0.113.8' },
  });
  const unavailable = await checkDistributedRateLimit(
    undefined,
    request,
    { bucket: 'production-auth', maxRequests: 2, windowMs: 60_000 },
    10_000,
    undefined,
    false,
  );
  assert.deepEqual(unavailable, { allowed: false, retryAfterSeconds: 60, unavailable: true });

  const { db, d1 } = createRateLimitD1();
  try {
    const env = {
      DB: d1,
      APP_NAME: 'Draftwork',
      ENVIRONMENT: 'production',
      ALLOWED_ORIGINS: 'https://draftwork-ewr.pages.dev',
      SESSION_TRANSPORT: 'dual' as const,
      COOKIE_SAME_SITE: 'none' as const,
    };
    const upstreamRequest = new Request('https://draftwork-ewr.pages.dev/api/auth/login', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://draftwork-ewr.pages.dev',
        'cf-connecting-ip': '203.0.113.9',
      },
      body: JSON.stringify({ email: 'nobody@example.test', password: 'bad-password' }),
    });
    const response = await proxyApiRequest(
      {
        request: upstreamRequest,
        env: {
          DRAFTWORK_API_ORIGIN: 'https://draftwork-api.example.test',
          ALLOWED_UPSTREAM_ORIGINS: 'https://draftwork-api.example.test',
          // Intentionally no PROXY_IP_HMAC_SECRET.
        },
      },
      async (url, init) => worker.fetch(new Request(url, init), env),
    );
    assert.equal(response.status, 503);
    const body = await response.json() as { code?: string };
    assert.equal(body.code, 'PROXY_IP_VERIFICATION_UNAVAILABLE');
  } finally {
    db.close();
  }
});
