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
  assert.deepEqual(await response.json(), {
    error: 'Request payload is too large.',
    code: 'PAYLOAD_TOO_LARGE',
  });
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
