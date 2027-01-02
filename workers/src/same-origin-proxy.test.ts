import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  isSafeApiPathname,
  MAX_PROXY_API_BODY_BYTES,
  proxyApiRequest,
  resolveUpstreamOrigin,
  rewriteSetCookieForSameOrigin,
} from '../../functions/api/[[path]].ts';

const TEST_UPSTREAM_ORIGIN = 'https://draftwork-api.saikiadhrishit.workers.dev';
const TEST_PROXY_ENV = {
  DRAFTWORK_API_ORIGIN: TEST_UPSTREAM_ORIGIN,
  ALLOWED_UPSTREAM_ORIGINS: TEST_UPSTREAM_ORIGIN,
  PROXY_IP_HMAC_SECRET: 'test-proxy-secret-that-is-at-least-32-bytes-long',
};
import worker from './index.ts';
import type { D1Database, D1PreparedStatement, D1Result, Env } from './types.ts';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as {
  DatabaseSync: new (filename: string) => {
    exec(sql: string): void;
    prepare(sql: string): {
      all(...params: unknown[]): Record<string, unknown>[];
      get(...params: unknown[]): Record<string, unknown> | undefined;
      run(...params: unknown[]): { changes: number };
    };
    close(): void;
  };
};

class FullSqliteD1 implements D1Database {
  public readonly raw: InstanceType<typeof DatabaseSync>;

  constructor() {
    this.raw = new DatabaseSync(':memory:');
    const migrationsDir = path.resolve(process.cwd(), 'database/migrations');
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    for (const file of files) {
      this.raw.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
    }
    this.raw.exec(fs.readFileSync(path.resolve(process.cwd(), 'database/seed.sql'), 'utf8'));
  }

  prepare(query: string): D1PreparedStatement {
    return new Statement(this.raw, query, []);
  }

  async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
    this.raw.exec('BEGIN');
    try {
      const results: D1Result<T>[] = [];
      for (const stmt of statements) {
        const res = await stmt.run();
        results.push({ results: [], success: res.success, meta: res.meta });
      }
      this.raw.exec('COMMIT');
      return results;
    } catch (err) {
      this.raw.exec('ROLLBACK');
      throw err;
    }
  }

  close(): void {
    this.raw.close();
  }
}

class Statement implements D1PreparedStatement {
  constructor(
    private readonly raw: InstanceType<typeof DatabaseSync>,
    private readonly query: string,
    private readonly params: unknown[]
  ) {}

  bind(...values: unknown[]): D1PreparedStatement {
    return new Statement(this.raw, this.query, values);
  }

  async all<T = unknown>(): Promise<{ results: T[] }> {
    return { results: this.raw.prepare(this.query).all(...this.params) as T[] };
  }

  async first<T = unknown>(): Promise<T | null> {
    return (this.raw.prepare(this.query).get(...this.params) ?? null) as T | null;
  }

  async run(): Promise<{ success: boolean; meta: Record<string, unknown> }> {
    const info = this.raw.prepare(this.query).run(...this.params);
    return { success: true, meta: { changes: info.changes } };
  }
}

function makeDualEnv(db: D1Database): Env {
  return {
    DB: db,
    APP_NAME: 'Draftwork',
    ENVIRONMENT: 'production',
    ALLOWED_ORIGINS: 'https://draftwork-ewr.pages.dev,http://localhost:3000',
    APP_PUBLIC_URL: 'https://draftwork-ewr.pages.dev',
    PROXY_IP_HMAC_SECRET: 'test-proxy-secret-that-is-at-least-32-bytes-long',
    SESSION_TRANSPORT: 'dual',
    COOKIE_SAME_SITE: 'none',
  };
}

async function proxyApiRequestWithEdgeIp(
  context: Parameters<typeof proxyApiRequest>[0],
  fetcher: typeof fetch,
): Promise<Response> {
  const headers = new Headers(context.request.headers);
  headers.set('cf-connecting-ip', '198.51.100.88');
  const request = new Request(context.request, { headers });
  return proxyApiRequest({ ...context, request }, fetcher);
}

function extractSessionCookie(headers: Headers): string | null {
  const withHelper = headers as Headers & { getSetCookie?: () => string[] };
  const list = typeof withHelper.getSetCookie === 'function' ? withHelper.getSetCookie() : [];
  const candidates = list.length > 0 ? list : headers.get('set-cookie') ? [headers.get('set-cookie') as string] : [];
  const match = candidates.find((c) => c.startsWith('draftwork_session='));
  return match ?? null;
}

test('Pages proxy rejects oversized streaming API bodies before calling the upstream', async () => {
  let upstreamCalled = false;
  const request = new Request('https://draftwork-ewr.pages.dev/api/projects', {
    method: 'POST',
    headers: {
      origin: 'https://draftwork-ewr.pages.dev',
      'content-type': 'application/json',
    },
    body: 'x'.repeat(MAX_PROXY_API_BODY_BYTES + 1),
  });
  assert.equal(request.headers.has('content-length'), false);

  const response = await proxyApiRequest(
    { request, env: TEST_PROXY_ENV },
    async () => {
      upstreamCalled = true;
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  );

  assert.equal(response.status, 413);
  const body = await response.json() as Record<string, unknown>;
  assert.equal(body.error, 'Request payload is too large.');
  assert.equal(body.code, 'PAYLOAD_TOO_LARGE');
  assert.equal(body.layer, 'pages_proxy');
  assert.ok(typeof body.remediation === 'string' && body.remediation.length > 0);
  assert.ok(typeof body.requestId === 'string' && body.requestId.length >= 8);
  assert.equal(response.headers.get('x-request-id'), body.requestId);
  assert.equal(upstreamCalled, false);
});

test('Pages Function proxy: path validation & SSRF upstream allowlist', () => {
  assert.equal(isSafeApiPathname('/api/auth/login'), true);
  assert.equal(isSafeApiPathname('/api/community/topics/subscriptions'), true);
  assert.equal(isSafeApiPathname('/not-api/login'), false);
  assert.equal(isSafeApiPathname('/api/../admin'), false);
  assert.equal(isSafeApiPathname('/api/%2e%2e/secret'), false);
  assert.equal(isSafeApiPathname('/api/foo\\bar'), false);
  assert.equal(isSafeApiPathname('/api/foo\r\nbar'), false);

  assert.equal(resolveUpstreamOrigin({}), null);
  assert.equal(
    resolveUpstreamOrigin({
      DRAFTWORK_API_ORIGIN: 'https://evil.example.com',
      ALLOWED_UPSTREAM_ORIGINS: TEST_UPSTREAM_ORIGIN,
    }),
    null
  );
  assert.equal(
    resolveUpstreamOrigin({
      DRAFTWORK_API_ORIGIN: 'https://draftwork-api.saikiadhrishit.workers.dev/',
      ALLOWED_UPSTREAM_ORIGINS: TEST_UPSTREAM_ORIGIN,
    }),
    'https://draftwork-api.saikiadhrishit.workers.dev'
  );
});

test('Pages proxy: validates preview write origins, rejects cross-site writes, and never invents Origin', async () => {
  const previewOrigin = 'https://preview-abc123.draftwork-ewr.pages.dev';
  let forwardedOrigin: string | null = null;
  let upstreamCalls = 0;

  const previewResponse = await proxyApiRequest(
    {
      request: new Request(`${previewOrigin}/api/academy/profile`, {
        method: 'PUT',
        headers: {
          origin: previewOrigin,
          'content-type': 'application/json',
          'x-requested-with': 'Draftwork',
        },
        body: JSON.stringify({ experienceLevel: 'beginner' }),
      }),
      env: TEST_PROXY_ENV,
    },
    async (_input, init) => {
      upstreamCalls += 1;
      forwardedOrigin = new Headers(init?.headers).get('origin');
      return new Response(JSON.stringify({ profile: null }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  );

  assert.equal(previewResponse.status, 200);
  assert.equal(forwardedOrigin, previewOrigin, 'Pages must preserve the browser Origin for signed Worker validation');
  assert.equal(upstreamCalls, 1);

  const crossSiteResponse = await proxyApiRequest(
    {
      request: new Request('https://draftwork-ewr.pages.dev/api/academy/profile', {
        method: 'PUT',
        headers: {
          origin: 'https://evil.example',
          'content-type': 'application/json',
          'x-requested-with': 'Draftwork',
        },
        body: JSON.stringify({ experienceLevel: 'beginner' }),
      }),
      env: TEST_PROXY_ENV,
    },
    async () => {
      upstreamCalls += 1;
      return new Response('{}', { headers: { 'content-type': 'application/json' } });
    },
  );

  assert.equal(crossSiteResponse.status, 403);
  assert.equal((await crossSiteResponse.json() as { code: string }).code, 'CROSS_ORIGIN_REQUEST_BLOCKED');
  assert.equal(upstreamCalls, 1, 'Cross-site mutations must be rejected before reaching the Worker');

  let missingOrigin: string | null = 'unexpected';
  const missingOriginResponse = await proxyApiRequest(
    {
      request: new Request('https://draftwork-ewr.pages.dev/api/academy/profile', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ experienceLevel: 'beginner' }),
      }),
      env: TEST_PROXY_ENV,
    },
    async (_input, init) => {
      missingOrigin = new Headers(init?.headers).get('origin');
      return new Response(JSON.stringify({ error: 'Missing Origin header for cookie-authenticated mutation.' }), {
        status: 403,
        headers: { 'content-type': 'application/json' },
      });
    },
  );

  assert.equal(missingOriginResponse.status, 403);
  assert.equal(missingOrigin, null, 'The Pages proxy must not synthesize a browser Origin header');
});

test('Pages Function proxy: normalizes draftwork_session cookie to first-party HttpOnly Secure SameSite=Lax', () => {
  const rewritten = rewriteSetCookieForSameOrigin(
    'draftwork_session=abc123; Domain=draftwork-api.saikiadhrishit.workers.dev; Path=/api; HttpOnly; Max-Age=2592000; Secure; SameSite=None; Partitioned'
  );
  assert.equal(
    rewritten,
    'draftwork_session=abc123; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000'
  );
  assert.doesNotMatch(rewritten, /Domain=/i);
  assert.doesNotMatch(rewritten, /SameSite=None/i);
  assert.doesNotMatch(rewritten, /Partitioned/i);

  const cleared = rewriteSetCookieForSameOrigin(
    'draftwork_session=; Path=/; HttpOnly; Max-Age=0; Secure; SameSite=None; Partitioned'
  );
  assert.equal(cleared, 'draftwork_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0');
});

test('Pages Function proxy: rejects invalid paths, fails closed when unconfigured (503), and returns 502 on upstream failure', async () => {
  const badRes = await proxyApiRequest({
    request: new Request('https://draftwork-ewr.pages.dev/api/%2e%2e/etc/passwd'),
    env: TEST_PROXY_ENV,
  });
  assert.equal(badRes.status, 400);

  const unconfiguredRes = await proxyApiRequest({
    request: new Request('https://draftwork-ewr.pages.dev/api/health'),
    env: {},
  });
  assert.equal(unconfiguredRes.status, 503);
  const unconfiguredJson = (await unconfiguredRes.json()) as Record<string, unknown>;
  assert.equal(unconfiguredJson.code, 'UPSTREAM_NOT_CONFIGURED');

  const downRes = await proxyApiRequest(
    {
      request: new Request('https://draftwork-ewr.pages.dev/api/health'),
      env: TEST_PROXY_ENV,
    },
    async () => {
      throw new TypeError('fetch failed');
    }
  );
  assert.equal(downRes.status, 502);
  const downJson = (await downRes.json()) as Record<string, unknown>;
  assert.equal(downJson.status, 'upstream_unavailable');
  assert.equal(downRes.headers.get('cache-control'), 'no-store');
});

test('Pages Function proxy: forwards /api/notices/active, query params, method, body, and handles 204', async () => {
  let seenUrl = '';
  let seenMethod = '';
  let seenBody = '';
  const stubFetch: typeof fetch = async (input, init) => {
    seenUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    seenMethod = String(init?.method ?? 'GET');
    if (init?.body instanceof ArrayBuffer) {
      seenBody = new TextDecoder().decode(init.body);
    }
    if (seenMethod === 'DELETE') {
      return new Response(null, { status: 204 });
    }
    return new Response(JSON.stringify({ notices: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  const noticesRes = await proxyApiRequest(
    {
      request: new Request('https://draftwork-ewr.pages.dev/api/notices/active?env=prod&limit=5'),
      env: TEST_PROXY_ENV,
    },
    stubFetch
  );
  assert.equal(noticesRes.status, 200);
  assert.equal(seenUrl, 'https://draftwork-api.saikiadhrishit.workers.dev/api/notices/active?env=prod&limit=5');
  assert.equal(seenMethod, 'GET');

  const postRes = await proxyApiRequest(
    {
      request: new Request('https://draftwork-ewr.pages.dev/api/community/topics/subscriptions?source=web', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-requested-with': 'Draftwork' },
        body: JSON.stringify({ topicSlug: 'web-platform' }),
      }),
      env: TEST_PROXY_ENV,
    },
    stubFetch
  );
  assert.equal(postRes.status, 200);
  assert.equal(
    seenUrl,
    'https://draftwork-api.saikiadhrishit.workers.dev/api/community/topics/subscriptions?source=web'
  );
  assert.equal(seenMethod, 'POST');
  assert.equal(seenBody, '{"topicSlug":"web-platform"}');

  const delRes = await proxyApiRequest(
    {
      request: new Request('https://draftwork-ewr.pages.dev/api/admin/notices/n-1', {
        method: 'DELETE',
        headers: { 'x-requested-with': 'Draftwork' },
      }),
      env: TEST_PROXY_ENV,
    },
    stubFetch
  );
  assert.equal(delRes.status, 204);
});

test('Worker accepts APP_PUBLIC_URL as an exact CORS/CSRF origin when ALLOWED_ORIGINS is empty', async () => {
  const db = new FullSqliteD1();
  const env = makeDualEnv(db);
  env.ALLOWED_ORIGINS = '';
  const appOrigin = 'https://draftwork-ewr.pages.dev';

  try {
    const preflight = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/academy/profile', {
        method: 'OPTIONS',
        headers: {
          origin: appOrigin,
          'access-control-request-method': 'PUT',
          'access-control-request-headers': 'content-type,x-requested-with',
        },
      }),
      env,
    );
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), appOrigin);

    const acceptedWrite = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/auth/login', {
        method: 'POST',
        headers: { origin: appOrigin, 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'missing@example.invalid', password: 'NotThePassword123!' }),
      }),
      env,
    );
    assert.equal(acceptedWrite.status, 401);
    assert.notEqual((await acceptedWrite.clone().json() as { error?: string }).error, 'Cross-origin request blocked.');

    const rejectedWrite = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/auth/login', {
        method: 'POST',
        headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'missing@example.invalid', password: 'NotThePassword123!' }),
      }),
      env,
    );
    assert.equal(rejectedWrite.status, 403);
    assert.equal((await rejectedWrite.json() as { error: string }).error, 'Cross-origin request blocked.');

    const previewOrigin = 'https://preview-abc123.draftwork-ewr.pages.dev';
    const directPreviewWrite = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/auth/login', {
        method: 'POST',
        headers: { origin: previewOrigin, 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'missing@example.invalid', password: 'NotThePassword123!' }),
      }),
      env,
    );
    assert.equal(directPreviewWrite.status, 403, 'Unsigned preview origins must not be trusted directly');

    const proxiedPreviewWrite = await proxyApiRequestWithEdgeIp(
      {
        request: new Request(`${previewOrigin}/api/auth/login`, {
          method: 'POST',
          headers: {
            origin: previewOrigin,
            'content-type': 'application/json',
            'x-requested-with': 'Draftwork',
          },
          body: JSON.stringify({ email: 'missing@example.invalid', password: 'NotThePassword123!' }),
        }),
        env: TEST_PROXY_ENV,
      },
      async (input, init) => worker.fetch(
        new Request(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url, init),
        env,
      ),
    );
    assert.equal(proxiedPreviewWrite.status, 401, 'Verified Pages preview writes should reach the route after canonical Origin normalization');
  } finally {
    db.close();
  }
});

test('End-to-end same-origin proxy + Worker cookie auth lifecycle, CSRF, expiry, and CORS', async () => {
  const db = new FullSqliteD1();
  const env = makeDualEnv(db);
  const proxyFetch: typeof fetch = async (input, init) => {
    const req = new Request(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url, init);
    return worker.fetch(req, env);
  };

  try {
    // 1. Register through proxy WITH X-Draftwork-Cookie-Only: 1 -> token MUST be stripped from JSON
    const regRes = await proxyApiRequestWithEdgeIp(
      {
        request: new Request('https://draftwork-ewr.pages.dev/api/auth/register', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-requested-with': 'Draftwork',
            'x-draftwork-cookie-only': '1',
            origin: 'https://draftwork-ewr.pages.dev',
          },
          body: JSON.stringify({
            username: 'shield-user',
            email: 'shield@example.com',
            password: 'StrongPassword123!',
            displayName: 'Shield User',
            skills: ['Security'],
          }),
        }),
        env: TEST_PROXY_ENV,
      },
      proxyFetch
    );
    assert.equal(regRes.status, 201);
    assert.equal(regRes.headers.get('access-control-allow-origin'), null);
    assert.equal(regRes.headers.get('cache-control'), 'no-store');

    const regCookie = extractSessionCookie(regRes.headers);
    assert.ok(regCookie, 'Expected draftwork_session Set-Cookie on register');
    assert.match(regCookie, /HttpOnly/i);
    assert.match(regCookie, /Secure/i);
    assert.match(regCookie, /SameSite=Lax/i);
    assert.match(regCookie, /Path=\//i);
    assert.doesNotMatch(regCookie, /Partitioned/i);
    assert.doesNotMatch(regCookie, /SameSite=None/i);

    const regJson = (await regRes.json()) as Record<string, unknown>;
    assert.equal('token' in regJson, false, 'Raw token must not be exposed to browser JS in cookie-only mode');
    assert.equal((regJson.user as Record<string, unknown>).username, 'shield-user');

    // 2. Non-cookie-only API clients keep backward-compatible { user, token } response
    const apiLoginRes = await proxyApiRequestWithEdgeIp(
      {
        request: new Request('https://draftwork-ewr.pages.dev/api/auth/login', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: 'https://draftwork-ewr.pages.dev',
          },
          body: JSON.stringify({
            email: 'shield@example.com',
            password: 'StrongPassword123!',
          }),
        }),
        env: TEST_PROXY_ENV,
      },
      proxyFetch
    );
    assert.equal(apiLoginRes.status, 200);
    const apiLoginJson = (await apiLoginRes.json()) as Record<string, unknown>;
    assert.equal(typeof apiLoginJson.token, 'string');

    // 3. Browser cookie-only login persists across reload & reopen via cookie alone
    const cookieLoginRes = await proxyApiRequestWithEdgeIp(
      {
        request: new Request('https://draftwork-ewr.pages.dev/api/auth/login', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-requested-with': 'Draftwork',
            'x-draftwork-cookie-only': '1',
            origin: 'https://draftwork-ewr.pages.dev',
          },
          body: JSON.stringify({
            email: 'shield@example.com',
            password: 'StrongPassword123!',
          }),
        }),
        env: TEST_PROXY_ENV,
      },
      proxyFetch
    );
    assert.equal(cookieLoginRes.status, 200);
    const cookieLoginJson = (await cookieLoginRes.json()) as Record<string, unknown>;
    assert.equal('token' in cookieLoginJson, false);
    const sessionCookieHeader = extractSessionCookie(cookieLoginRes.headers)?.split(';')[0] ?? '';
    assert.ok(sessionCookieHeader.startsWith('draftwork_session='));

    // Academy learner-profile writes from a Pages preview must pass through the same
    // signed-origin normalization path as every other cookie-authenticated mutation.
    const previewOrigin = 'https://preview-abc123.draftwork-ewr.pages.dev';
    const academyProfileRes = await proxyApiRequestWithEdgeIp(
      {
        request: new Request(`${previewOrigin}/api/academy/profile`, {
          method: 'PUT',
          headers: {
            'content-type': 'application/json',
            cookie: sessionCookieHeader,
            'x-requested-with': 'Draftwork',
            origin: previewOrigin,
          },
          body: JSON.stringify({
            experienceLevel: 'beginner',
            knownLanguages: [],
            targetLanguages: ['python'],
            goalId: 'python-zero',
            customGoal: '',
            pace: 'steady',
            dailyMinutes: 45,
            explanationStyle: 'step_by_step',
          }),
        }),
        env: TEST_PROXY_ENV,
      },
      proxyFetch,
    );
    assert.equal(academyProfileRes.status, 200);
    const academyProfileJson = await academyProfileRes.json() as {
      profile: { experienceLevel: string; targetLanguages: string[]; goalId: string };
    };
    assert.equal(academyProfileJson.profile.experienceLevel, 'beginner');
    assert.deepEqual(academyProfileJson.profile.targetLanguages, ['python']);
    assert.equal(academyProfileJson.profile.goalId, 'python-zero');

    // Curriculum generation must pass the Pages -> Worker origin/CSRF boundary
    // before AI provider readiness is evaluated. With no provider secrets in this
    // test environment, the expected response is the explicit 503 AI config result,
    // never a 403 Cross-origin request blocked.
    const academyGenerateRes = await proxyApiRequestWithEdgeIp(
      {
        request: new Request(`${previewOrigin}/api/academy/plan/generate`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: sessionCookieHeader,
            'x-requested-with': 'Draftwork',
            origin: previewOrigin,
          },
          body: JSON.stringify({ focus: 'Build a command-line task manager' }),
        }),
        env: TEST_PROXY_ENV,
      },
      proxyFetch,
    );
    assert.equal(academyGenerateRes.status, 503, await academyGenerateRes.clone().text());
    const academyGenerateJson = await academyGenerateRes.json() as { code?: string };
    assert.equal(academyGenerateJson.code, 'ai_not_configured');

    // /api/auth/me with cookie only (no Authorization header)
    const meRes = await proxyApiRequestWithEdgeIp(
      {
        request: new Request('https://draftwork-ewr.pages.dev/api/auth/me', {
          headers: { cookie: sessionCookieHeader },
        }),
        env: TEST_PROXY_ENV,
      },
      proxyFetch
    );
    assert.equal(meRes.status, 200);
    const meJson = (await meRes.json()) as { user: Record<string, unknown> | null };
    assert.equal(meJson.user?.username, 'shield-user');

    // 4. CSRF protection on cookie-authenticated mutations
    const missingHeaderRes = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/community/topics/subscriptions', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: sessionCookieHeader,
          origin: 'https://draftwork-ewr.pages.dev',
        },
        body: JSON.stringify({ topicSlug: 'web-platform' }),
      }),
      env
    );
    assert.equal(missingHeaderRes.status, 403);

    const badOriginRes = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/community/topics/subscriptions', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: sessionCookieHeader,
          'x-requested-with': 'Draftwork',
          origin: 'https://evil-attacker.example',
        },
        body: JSON.stringify({ topicSlug: 'web-platform' }),
      }),
      env
    );
    assert.equal(badOriginRes.status, 403);

    // Referer alone does NOT substitute for a missing Origin header on cookie-authenticated mutations
    const refererOnlyRes = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/community/topics/subscriptions', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: sessionCookieHeader,
          'x-requested-with': 'Draftwork',
          referer: 'https://draftwork-ewr.pages.dev/community',
        },
        body: JSON.stringify({ topicSlug: 'web-platform' }),
      }),
      env
    );
    assert.equal(refererOnlyRes.status, 403);

    // Cross-origin CORS allows only exact ALLOWED_ORIGINS
    const goodCors = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/health', {
        headers: { origin: 'https://draftwork-ewr.pages.dev' },
      }),
      env
    );
    assert.equal(goodCors.headers.get('access-control-allow-origin'), 'https://draftwork-ewr.pages.dev');
    assert.equal(goodCors.headers.get('access-control-allow-credentials'), 'true');

    const badCors = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/health', {
        headers: { origin: 'https://not-allowed.example' },
      }),
      env
    );
    assert.equal(badCors.headers.get('access-control-allow-origin'), null);

    // 5. Logout revokes session server-side and clears cookie
    const logoutRes = await proxyApiRequestWithEdgeIp(
      {
        request: new Request('https://draftwork-ewr.pages.dev/api/auth/logout', {
          method: 'POST',
          headers: {
            cookie: sessionCookieHeader,
            'x-requested-with': 'Draftwork',
            origin: 'https://draftwork-ewr.pages.dev',
          },
        }),
        env: TEST_PROXY_ENV,
      },
      proxyFetch
    );
    assert.equal(logoutRes.status, 200);
    const clearedCookie = extractSessionCookie(logoutRes.headers);
    assert.ok(clearedCookie && /Max-Age=0/i.test(clearedCookie));

    const afterLogoutMe = await proxyApiRequestWithEdgeIp(
      {
        request: new Request('https://draftwork-ewr.pages.dev/api/auth/me', {
          headers: { cookie: sessionCookieHeader },
        }),
        env: TEST_PROXY_ENV,
      },
      proxyFetch
    );
    assert.equal(afterLogoutMe.status, 200);
    assert.equal(((await afterLogoutMe.json()) as { user: unknown }).user, null);
    assert.match(extractSessionCookie(afterLogoutMe.headers) ?? '', /Max-Age=0/i);

    // 6. Expired session returns null / 401 and clears stale cookie
    const relogin = await proxyApiRequestWithEdgeIp(
      {
        request: new Request('https://draftwork-ewr.pages.dev/api/auth/login', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-requested-with': 'Draftwork',
            'x-draftwork-cookie-only': '1',
            origin: 'https://draftwork-ewr.pages.dev',
          },
          body: JSON.stringify({
            email: 'shield@example.com',
            password: 'StrongPassword123!',
          }),
        }),
        env: TEST_PROXY_ENV,
      },
      proxyFetch
    );
    const expiredCookieHeader = extractSessionCookie(relogin.headers)?.split(';')[0] ?? '';
    db.raw.prepare("UPDATE sessions SET expires_at = '2020-01-01T00:00:00.000Z'").run();

    const expiredMe = await proxyApiRequestWithEdgeIp(
      {
        request: new Request('https://draftwork-ewr.pages.dev/api/auth/me', {
          headers: { cookie: expiredCookieHeader },
        }),
        env: TEST_PROXY_ENV,
      },
      proxyFetch
    );
    assert.equal(((await expiredMe.json()) as { user: unknown }).user, null);
    assert.match(extractSessionCookie(expiredMe.headers) ?? '', /Max-Age=0/i);

    const expiredPrivate = await proxyApiRequestWithEdgeIp(
      {
        request: new Request('https://draftwork-ewr.pages.dev/api/organizations', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: expiredCookieHeader,
            'x-requested-with': 'Draftwork',
            origin: 'https://draftwork-ewr.pages.dev',
          },
          body: JSON.stringify({ name: 'Should Fail' }),
        }),
        env: TEST_PROXY_ENV,
      },
      proxyFetch
    );
    assert.equal(expiredPrivate.status, 401);
    assert.match(extractSessionCookie(expiredPrivate.headers) ?? '', /Max-Age=0/i);
  } finally {
    db.close();
  }
});

test('Phase 1 security diagnostics: trailing-slash APP_PUBLIC_URL, distinct boundary codes/layers, requestId, zero secret leakage, and /api/health readiness', async () => {
  const db = new FullSqliteD1();
  const baseEnv = makeDualEnv(db);
  const env: Env = {
    ...baseEnv,
    ENVIRONMENT: 'production',
    APP_PUBLIC_URL: 'https://draftwork-ewr.pages.dev/', // trailing slash must normalize cleanly
    ALLOWED_ORIGINS: '', // rely solely on canonical APP_PUBLIC_URL
  };
  const proxyFetch: typeof fetch = async (input, init) => {
    const req = new Request(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url, init);
    return worker.fetch(req, env);
  };

  try {
    // 1. Trailing-slash APP_PUBLIC_URL works for both canonical and signed preview origins
    const previewOrigin = 'https://preview-slash.draftwork-ewr.pages.dev';
    const previewRes = await proxyApiRequestWithEdgeIp(
      {
        request: new Request(`${previewOrigin}/api/academy/profile`, {
          method: 'PUT',
          headers: {
            'content-type': 'application/json',
            'x-requested-with': 'Draftwork',
            'x-request-id': 'req-phase1-preview-01',
            origin: previewOrigin,
          },
          body: JSON.stringify({ experienceLevel: 'beginner' }),
        }),
        env: TEST_PROXY_ENV,
      },
      proxyFetch,
    );
    assert.equal(previewRes.status, 401, 'Signed preview origin must pass CSRF/origin check even with trailing slash APP_PUBLIC_URL');
    assert.equal(previewRes.headers.get('x-request-id'), 'req-phase1-preview-01');
    const authJson = await previewRes.json() as Record<string, unknown>;
    assert.equal(authJson.code, 'AUTH_REQUIRED');
    assert.equal(authJson.layer, 'worker_auth');
    assert.equal(authJson.requestId, 'req-phase1-preview-01');

    // 2. Pages proxy cross-origin rejection identifies layer=pages_proxy and includes requestId
    const pagesCrossOrigin = await proxyApiRequestWithEdgeIp(
      {
        request: new Request('https://draftwork-ewr.pages.dev/api/academy/plan/generate', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: 'https://evil.example',
            'x-request-id': 'req-phase1-pages-403',
          },
          body: JSON.stringify({ focus: 'test' }),
        }),
        env: TEST_PROXY_ENV,
      },
      proxyFetch,
    );
    assert.equal(pagesCrossOrigin.status, 403);
    assert.equal(pagesCrossOrigin.headers.get('x-request-id'), 'req-phase1-pages-403');
    const pagesJson = await pagesCrossOrigin.json() as Record<string, unknown>;
    assert.equal(pagesJson.code, 'CROSS_ORIGIN_REQUEST_BLOCKED');
    assert.equal(pagesJson.layer, 'pages_proxy');
    assert.equal(pagesJson.requestId, 'req-phase1-pages-403');
    assert.ok(typeof pagesJson.remediation === 'string' && pagesJson.remediation.length > 0);

    // 3. Worker direct cross-origin rejection identifies layer=worker_csrf and distinct code
    const workerCrossOrigin = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/academy/plan/generate', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://evil.example',
          'x-request-id': 'req-phase1-worker-403',
        },
        body: JSON.stringify({ focus: 'test' }),
      }),
      env,
    );
    assert.equal(workerCrossOrigin.status, 403);
    const workerJson = await workerCrossOrigin.json() as Record<string, unknown>;
    assert.equal(workerJson.error, 'Cross-origin request blocked.');
    assert.equal(workerJson.code, 'WORKER_ORIGIN_NOT_ALLOWED');
    assert.equal(workerJson.layer, 'worker_csrf');
    assert.equal(workerJson.requestId, 'req-phase1-worker-403');

    // 4. Worker missing origin config emits WORKER_ORIGIN_CONFIG_MISSING (distinct from malicious origin)
    const missingCfgWorker = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/academy/plan/generate', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://draftwork-ewr.pages.dev',
        },
        body: JSON.stringify({ focus: 'test' }),
      }),
      { ...env, APP_PUBLIC_URL: '', ALLOWED_ORIGINS: '' },
    );
    assert.equal(missingCfgWorker.status, 403);
    const missingCfgJson = await missingCfgWorker.json() as Record<string, unknown>;
    assert.equal(missingCfgJson.code, 'WORKER_ORIGIN_CONFIG_MISSING');
    assert.equal(missingCfgJson.layer, 'worker_csrf');
    assert.ok(missingCfgJson.requestId);

    // 5. Mismatched PROXY_IP_HMAC_SECRET fails closed with 503 + proxy_signature_invalid and NEVER leaks the secret
    const mismatchedProxy = await proxyApiRequestWithEdgeIp(
      {
        request: new Request(`${previewOrigin}/api/academy/profile`, {
          method: 'PUT',
          headers: {
            'content-type': 'application/json',
            origin: previewOrigin,
            'x-requested-with': 'Draftwork',
          },
          body: JSON.stringify({ experienceLevel: 'beginner' }),
        }),
        env: {
          ...TEST_PROXY_ENV,
          PROXY_IP_HMAC_SECRET: 'different-proxy-secret-at-least-32-bytes-long',
        },
      },
      proxyFetch,
    );
    assert.equal(mismatchedProxy.status, 503);
    const mismatchText = await mismatchedProxy.text();
    assert.doesNotMatch(mismatchText, /different-proxy-secret/);
    assert.doesNotMatch(mismatchText, /test-proxy-secret/);
    const mismatchJson = JSON.parse(mismatchText) as Record<string, unknown>;
    assert.equal(mismatchJson.code, 'PROXY_IP_VERIFICATION_UNAVAILABLE');
    assert.equal(mismatchJson.diagnosticCode, 'proxy_signature_invalid');
    assert.equal(mismatchJson.layer, 'worker_proxy_verification');
    assert.ok(mismatchJson.requestId);

    // 6. Read-only /api/health reports originConfig and academyAi readiness with zero secrets
    const healthRes = await proxyApiRequestWithEdgeIp(
      {
        request: new Request('https://draftwork-ewr.pages.dev/api/health'),
        env: TEST_PROXY_ENV,
      },
      proxyFetch,
    );
    assert.equal(healthRes.status, 200);
    const healthText = await healthRes.text();
    assert.doesNotMatch(healthText, /test-proxy-secret/);
    const healthJson = JSON.parse(healthText) as {
      configReadiness: {
        originConfig: {
          ready: boolean;
          appPublicUrlConfigured: boolean;
          appPublicUrlValid: boolean;
          appPublicUrlTrailingSlashNormalized: boolean;
          effectiveAllowedOriginsCount: number;
          proxyHmacSecretConfigured: boolean;
        };
        academyAi: { configured: boolean; diagnosticCode: string };
      };
    };
    assert.equal(healthJson.configReadiness.originConfig.ready, true);
    assert.equal(healthJson.configReadiness.originConfig.appPublicUrlConfigured, true);
    assert.equal(healthJson.configReadiness.originConfig.appPublicUrlValid, true);
    assert.equal(healthJson.configReadiness.originConfig.appPublicUrlTrailingSlashNormalized, true);
    assert.equal(healthJson.configReadiness.originConfig.effectiveAllowedOriginsCount, 1);
    assert.equal(healthJson.configReadiness.originConfig.proxyHmacSecretConfigured, true);
    assert.equal(healthJson.configReadiness.academyAi.configured, false);
    assert.equal(healthJson.configReadiness.academyAi.diagnosticCode, 'MISSING_PROVIDER');

    // 7. /api/capabilities agrees with resolveAiProviderConfig (GEMINI_API_KEY alone without provider/model is NOT ready)
    const capRes = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/capabilities'),
      { ...env, GEMINI_API_KEY: 'orphan-gemini-key-secret' },
    );
    assert.equal(capRes.status, 200);
    const capText = await capRes.text();
    assert.doesNotMatch(capText, /orphan-gemini-key-secret/);
    const capJson = JSON.parse(capText) as { capabilities: { academyAi: { available: boolean; mode: string } } };
    assert.equal(capJson.capabilities.academyAi.available, false);
    assert.equal(capJson.capabilities.academyAi.mode, 'unconfigured');
  } finally {
    db.close();
  }
});

test('End-to-end Academy curriculum generation persists schema v3 plan to D1 through signed Pages proxy', async () => {
  const db = new FullSqliteD1();
  const aiSecret = 'sk-test-academy-provider-secret-never-leak';
  const env: Env = {
    ...makeDualEnv(db),
    ENVIRONMENT: 'production',
    ACADEMY_AI_PROVIDER: 'gemini',
    ACADEMY_AI_MODEL: 'gemini-test-model',
    ACADEMY_AI_API_KEY: aiSecret,
  };
  const originalFetch = globalThis.fetch;
  const makeCp = (k: string) => ({
    title: `Verify ${k}`,
    instructions: `Answer both questions to complete ${k}.`,
    passingThresholdPct: 75,
    maxAttemptsPerWindow: 3,
    retryCooldownMinutes: 10,
    questions: [
      {
        id: `${k}-q1`,
        prompt: `Core principle for ${k}?`,
        options: ['Accurate Python behavior', 'Random side effects', 'Undefined state', 'Ignored inputs'],
        answerIndex: 0,
        explanation: `Verified ${k} concept.`,
      },
      {
        id: `${k}-q2`,
        prompt: `Best verification practice for ${k}?`,
        options: ['Guess silently', 'Check with explicit assertions', 'Skip boundary cases', 'Ignore errors'],
        answerIndex: 1,
        explanation: `Verified ${k} practice.`,
      },
    ],
  });
  const modelPlan = {
    schemaVersion: 3,
    title: 'Proxy-Verified Python Curriculum',
    summary: 'A practical path from Python fundamentals to a tested command-line application.',
    targetOutcome: 'Design, implement, test and package a small maintainable task manager.',
    estimatedWeeks: 4,
    tracks: [{
      name: 'Python Application Engineering',
      paradigm: 'Procedural to modular programming',
      difficulty: 'beginner',
      summary: 'Learn Python by incrementally building a real task manager.',
      ecosystem: 'Python 3 and the standard library',
      lessons: [
        {
          key: 'values-and-output',
          title: 'Values and Program Output',
          stage: 'foundation',
          difficulty: 'beginner',
          estimatedMinutes: 25,
          prerequisiteKeys: [],
          objectives: ['Represent task names as strings', 'Print readable task summaries'],
          explanation: 'Python programs transform values into useful results. A string is a sequence of characters, and print writes a readable representation to standard output. Start with a small task title and trace how the value moves from assignment to output.',
          codeLanguage: 'python',
          codeTitle: 'A first task label',
          code: 'task = "Read a chapter"\nprint(task)',
          walkthrough: ['Assign a string to task.', 'Pass that value to print.', 'Observe the exact output.'],
          concepts: ['strings', 'output'],
          videoSearchQuery: 'Python strings and print beginner tutorial',
          exercise: {
            kind: 'mcq',
            question: 'What does print(task) display when task contains the string "Read a chapter"?',
            options: ['The variable name task', 'Read a chapter', 'The number of characters only', 'An empty line'],
            answerIndex: 1,
            explanation: 'print evaluates the variable and displays the string value stored in it.',
            hints: ['Trace the assignment before the print call.'],
          },
          checkpoint: makeCp('values-and-output'),
        },
        {
          key: 'collections',
          title: 'Store Multiple Tasks',
          stage: 'understanding',
          difficulty: 'beginner',
          estimatedMinutes: 30,
          prerequisiteKeys: ['values-and-output'],
          objectives: ['Store multiple tasks in a list', 'Access an item by its zero-based index'],
          explanation: 'A list keeps an ordered sequence of values. Indexing starts at zero, so the first item is at index 0 and the second item is at index 1. Lists are useful when the application must preserve the order in which tasks were added.',
          codeLanguage: 'python',
          codeTitle: 'A small task list',
          code: 'tasks = ["Read", "Build", "Review"]\nprint(tasks[1])',
          walkthrough: ['Create the ordered list.', 'Select index 1.', 'Print the selected value.'],
          concepts: ['lists', 'indexing'],
          videoSearchQuery: 'Python lists and indexing tutorial',
          exercise: {
            kind: 'mcq',
            question: 'Which value is selected by tasks[1] in ["Read", "Build", "Review"]?',
            options: ['Read', 'Build', 'Review', 'The list length'],
            answerIndex: 1,
            explanation: 'List indexing is zero-based: index 0 is Read and index 1 is Build.',
            hints: ['Count indexes starting at zero.'],
          },
          checkpoint: makeCp('collections'),
        },
        {
          key: 'functions',
          title: 'Extract Reusable Operations',
          stage: 'guided_practice',
          difficulty: 'beginner',
          estimatedMinutes: 35,
          prerequisiteKeys: ['collections'],
          objectives: ['Define a function with def', 'Return a value for another part of the program'],
          explanation: 'Functions give a name to a reusable operation. Parameters provide inputs and return sends a result back to the caller. A function that returns a value is easier to test and compose than one that only prints a message.',
          codeLanguage: 'python',
          codeTitle: 'A task label helper',
          code: 'def format_task(name):\n    return f"[ ] {name}"',
          walkthrough: ['Define format_task.', 'Accept the task name.', 'Return the formatted label.'],
          concepts: ['functions', 'return-values'],
          videoSearchQuery: 'Python functions parameters return tutorial',
          exercise: {
            kind: 'mcq',
            question: 'What does return do inside a Python function?',
            options: ['Always prints to the terminal', 'Sends a result back to the caller', 'Restarts the Python interpreter', 'Creates a new module'],
            answerIndex: 1,
            explanation: 'return ends the current function call and provides the specified value to the caller.',
            hints: ['Think about the value assigned by result = format_task("Read").'],
          },
          checkpoint: makeCp('functions'),
        },
        {
          key: 'testing',
          title: 'Test the Task Logic',
          stage: 'assessment',
          difficulty: 'beginner',
          estimatedMinutes: 40,
          prerequisiteKeys: ['functions'],
          objectives: ['Check a function against expected values', 'Include at least one boundary case'],
          explanation: 'Tests turn assumptions into executable checks. A useful unit test gives the function a known input and compares its result with the exact expected output. Boundary cases such as empty strings reveal behavior that ordinary examples can miss.',
          codeLanguage: 'python',
          codeTitle: 'An exact assertion',
          code: 'assert format_task("Read") == "[ ] Read"',
          walkthrough: ['Call the helper with known input.', 'Compare actual and expected values.', 'Let the assertion fail when they differ.'],
          concepts: ['unit-testing', 'assertions'],
          videoSearchQuery: 'Python unit testing assert beginner',
          exercise: {
            kind: 'mcq',
            question: 'What happens when a Python assert condition evaluates to False?',
            options: ['The test is silently marked as passed', 'An AssertionError is raised', 'The function returns None automatically', 'The program repeats the assertion forever'],
            answerIndex: 1,
            explanation: 'A failed assert raises AssertionError, making the unexpected behavior visible.',
            hints: ['Recall the exception raised by a failed assertion.'],
          },
          checkpoint: makeCp('testing'),
        },
      ],
    }],
  };

  let aiCalls = 0;
  globalThis.fetch = async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('generativelanguage.googleapis.com')) {
      aiCalls += 1;
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(modelPlan) }] } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    throw new Error(`Unexpected external fetch: ${url}`);
  };

  const proxyFetch: typeof fetch = async (input, init) => {
    const req = new Request(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url, init);
    return worker.fetch(req, env);
  };

  try {
    const previewOrigin = 'https://preview-e2e.draftwork-ewr.pages.dev';
    const reg = await proxyApiRequestWithEdgeIp(
      {
        request: new Request(`${previewOrigin}/api/auth/register`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-requested-with': 'Draftwork',
            'x-draftwork-cookie-only': '1',
            origin: previewOrigin,
          },
          body: JSON.stringify({
            username: 'academy-e2e',
            email: 'academy-e2e@example.com',
            password: 'StrongPassword123!',
            displayName: 'Academy E2E',
            skills: ['Python'],
          }),
        }),
        env: TEST_PROXY_ENV,
      },
      proxyFetch,
    );
    assert.equal(reg.status, 201);
    const cookie = extractSessionCookie(reg.headers)?.split(';')[0] ?? '';
    assert.ok(cookie.startsWith('draftwork_session='));

    const saveProfile = await proxyApiRequestWithEdgeIp(
      {
        request: new Request(`${previewOrigin}/api/academy/profile`, {
          method: 'PUT',
          headers: {
            'content-type': 'application/json',
            cookie,
            'x-requested-with': 'Draftwork',
            origin: previewOrigin,
          },
          body: JSON.stringify({
            experienceLevel: 'beginner',
            knownLanguages: [],
            targetLanguages: ['python'],
            goalId: 'python-zero',
            customGoal: 'Build a CLI',
            pace: 'steady',
            dailyMinutes: 45,
            explanationStyle: 'step_by_step',
          }),
        }),
        env: TEST_PROXY_ENV,
      },
      proxyFetch,
    );
    assert.equal(saveProfile.status, 200);

    const genRes = await proxyApiRequestWithEdgeIp(
      {
        request: new Request(`${previewOrigin}/api/academy/plan/generate`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie,
            'x-requested-with': 'Draftwork',
            origin: previewOrigin,
          },
          body: JSON.stringify({ focus: 'Build a clean Python CLI' }),
        }),
        env: TEST_PROXY_ENV,
      },
      proxyFetch,
    );
    assert.equal(genRes.status, 201, await genRes.clone().text());
    assert.equal(aiCalls, 1);
    const genText = await genRes.text();
    assert.doesNotMatch(genText, new RegExp(aiSecret));
    const genJson = JSON.parse(genText) as { plan: { id: string; title: string; schemaVersion: number } };
    assert.equal(genJson.plan.schemaVersion, 3);
    assert.equal(genJson.plan.title, 'Proxy-Verified Python Curriculum');

    const getPlan = await proxyApiRequestWithEdgeIp(
      {
        request: new Request(`${previewOrigin}/api/academy/plan`, {
          headers: { cookie },
        }),
        env: TEST_PROXY_ENV,
      },
      proxyFetch,
    );
    assert.equal(getPlan.status, 200);
    const getPlanJson = await getPlan.json() as { plan: { id: string; title: string } | null };
    assert.equal(getPlanJson.plan?.id, genJson.plan.id);
    assert.equal(getPlanJson.plan?.title, 'Proxy-Verified Python Curriculum');
  } finally {
    globalThis.fetch = originalFetch;
    db.close();
  }
});
