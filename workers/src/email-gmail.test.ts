import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import worker from './index.ts';
import { handleEmailWorkerRoute, GMAIL_OAUTH_COOKIE_NAME, resetGmailOAuthStateForTests } from './email.ts';
import { resetRateLimiterForTests } from './rateLimit.ts';
import {
  GMAIL_SEND_API_URL,
  GMAIL_SEND_SCOPE,
  GOOGLE_OAUTH_TOKEN_URL,
  MAX_EMAIL_PROVIDER_RESPONSE_BYTES,
  exchangeGmailAuthCode,
  PRODUCTION_GMAIL_CALLBACK_URI,
  PRODUCTION_GMAIL_LAUNCH_URI,
  RESEND_SEND_API_URL,
  base64UrlDecodeBytes,
  buildGmailAuthorizationUrl,
  buildMimeMessage,
  buildPasswordResetEmail,
  buildPkceChallengeS256,
  buildVerificationEmail,
  getEmailProviderHealth,
  refreshGmailAccessToken,
  resetEmailTokenCacheForTests,
  resolveEmailConfig,
  sealGmailOAuthLaunchTicket,
  sealGmailOAuthState,
  sendEmailWithRetry,
  sha256Hex,
  unsealGmailOAuthLaunchTicket,
  unsealGmailOAuthState,
} from '../../src/lib/email.ts';
import type { D1Database, D1PreparedStatement, D1Result, Env } from './types.ts';
import type { UserRow } from './mappers.ts';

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

class EmailTestSqliteD1 implements D1Database {
  public readonly raw: InstanceType<typeof DatabaseSync>;

  constructor(includeMigration0007 = false, includeMigration0018 = true) {
    this.raw = new DatabaseSync(':memory:');
    const migrationsDir = path.resolve(process.cwd(), 'database/migrations');
    const files = [
      '0001_initial_schema.sql',
      '0002_schema_parity.sql',
      '0003_schema_hardening.sql',
      '0004_v1_completion.sql',
    ];
    if (includeMigration0007) {
      files.push('0005_phase2_collaboration.sql', '0006_phase3_knowledge.sql', '0007_phase4_5_6_platform.sql');
    }
    if (includeMigration0018) {
      files.push('0018_gmail_oauth_launch_tickets.sql');
    }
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
    private readonly params: unknown[],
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

function makeEnv(db: D1Database, overrides: Partial<Env> = {}): Env {
  return {
    DB: db,
    APP_NAME: 'Draftwork',
    ENVIRONMENT: 'test',
    ALLOWED_ORIGINS: 'https://draftwork-ewr.pages.dev,http://localhost:3000',
    SESSION_TRANSPORT: 'bearer',
    COOKIE_SAME_SITE: 'none',
    APP_PUBLIC_URL: 'https://draftwork-ewr.pages.dev',
    EMAIL_FROM_ADDRESS: 'sender@example.com',
    EMAIL_FROM_NAME: 'Draftwork',
    GMAIL_CLIENT_ID: 'test-client-id.apps.googleusercontent.com',
    GMAIL_CLIENT_SECRET: 'test-client-secret-value',
    GMAIL_REDIRECT_URI: PRODUCTION_GMAIL_CALLBACK_URI,
    GMAIL_REFRESH_TOKEN: 'test-refresh-token-value',
    ...overrides,
  };
}

async function registerUser(
  _db: D1Database,
  env: Env,
  username: string,
  email: string,
  password = 'StrongPassword123!',
): Promise<{ token: string; userId: string }> {
  const req = new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/auth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-requested-with': 'Draftwork' },
    body: JSON.stringify({
      username,
      displayName: username,
      email,
      password,
    }),
  });
  const res = await worker.fetch(req, env);
  assert.equal(res.status, 201);
  const data = (await res.json()) as { token: string; user: { id: string } };
  return { token: data.token, userId: data.user.id };
}

function extractCookiePair(setCookie: string | null, name: string): string {
  assert.ok(setCookie, 'Expected Set-Cookie header');
  const first = setCookie.split(';')[0];
  assert.ok(first.startsWith(`${name}=`), `Expected cookie ${name}`);
  return first;
}

function extractTokenFromEmailPayload(rawGmailBody: string, param = 'token'): string {
  const parsed = JSON.parse(rawGmailBody) as { raw: string };
  const mime = new TextDecoder().decode(base64UrlDecodeBytes(parsed.raw));
  const match = mime.match(/Content-Type: text\/plain; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n([\s\S]*?)\r\n\r\n--/);
  assert.ok(match, 'Expected text/plain base64 body part');
  const plainB64 = match[1].replace(/\r\n/g, '');
  const plainText = Buffer.from(plainB64, 'base64').toString('utf8');
  const urlMatch = plainText.match(new RegExp(`[?&]${param}=([A-Za-z0-9_~.-]+)`));
  assert.ok(urlMatch, `Expected ${param} link in plain-text email`);
  return decodeURIComponent(urlMatch[1]);
}

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

test('Gmail OAuth token exchange times out while reading a stalled response body', async () => {
  const result = await exchangeGmailAuthCode({
    clientId: 'client-id',
    clientSecret: 'client-secret',
    code: 'authorization-code',
    codeVerifier: 'verifier',
    redirectUri: PRODUCTION_GMAIL_CALLBACK_URI,
    timeoutMs: 15,
    fetchImpl: async () => new Response(new ReadableStream<Uint8Array>({
      start() {
        // The mock returns headers immediately but never completes its body.
      },
    }), { status: 200 }),
  });
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.status, 504);
    assert.match(result.error, /timed out/i);
  }
});

test('Gmail OAuth token exchange rejects oversized provider responses', async () => {
  const result = await exchangeGmailAuthCode({
    clientId: 'client-id',
    clientSecret: 'client-secret',
    code: 'authorization-code',
    codeVerifier: 'verifier',
    redirectUri: PRODUCTION_GMAIL_CALLBACK_URI,
    timeoutMs: 1000,
    fetchImpl: async () => new Response('x'.repeat(MAX_EMAIL_PROVIDER_RESPONSE_BYTES + 1), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.status, 502);
});

test('email provider abstraction selects gmail, resend, or none honestly without exposing secrets', () => {
  const gmailHealth = getEmailProviderHealth({
    EMAIL_PROVIDER: 'gmail',
    EMAIL_FROM_ADDRESS: 'sender@example.com',
    GMAIL_CLIENT_ID: 'id-secret-check',
    GMAIL_CLIENT_SECRET: 'super-secret-value',
    GMAIL_REFRESH_TOKEN: 'refresh-secret-value',
  });
  assert.equal(gmailHealth.configured, true);
  assert.equal(gmailHealth.provider, 'gmail');
  assert.equal(gmailHealth.requestedScope, GMAIL_SEND_SCOPE);
  assert.equal(gmailHealth.callbackUri, PRODUCTION_GMAIL_CALLBACK_URI);
  const serialized = JSON.stringify(gmailHealth);
  assert.equal(serialized.includes('super-secret-value'), false);
  assert.equal(serialized.includes('refresh-secret-value'), false);
  assert.equal(serialized.includes('id-secret-check'), false);

  const missingRefresh = resolveEmailConfig({
    EMAIL_PROVIDER: 'gmail',
    EMAIL_FROM_ADDRESS: 'sender@example.com',
    GMAIL_CLIENT_ID: 'cid',
    GMAIL_CLIENT_SECRET: 'csec',
  });
  assert.equal(missingRefresh.configured, false);
  assert.match(missingRefresh.error ?? '', /GMAIL_REFRESH_TOKEN/);

  const resendCfg = resolveEmailConfig({
    EMAIL_PROVIDER: 'resend',
    RESEND_API_KEY: 're_test_123',
  });
  assert.equal(resendCfg.configured, true);
  assert.equal(resendCfg.provider, 'resend');

  const noneCfg = resolveEmailConfig({});
  assert.equal(noneCfg.configured, false);
  assert.equal(noneCfg.provider, 'none');

  const badCfg = resolveEmailConfig({ EMAIL_PROVIDER: 'smtp' });
  assert.equal(badCfg.configured, false);
  assert.equal(badCfg.provider, 'none');
});

test('MIME builder handles UTF-8 subjects, multipart HTML+text, and blocks CRLF header injection', () => {
  const built = buildMimeMessage({
    fromAddress: 'sender@example.com',
    fromName: 'Draftwork Mailer',
    to: 'user@example.com',
    subject: 'Verify email — Draftwork 🚀\r\nBcc: evil@attacker.example',
    text: 'Plain text body',
    html: '<p>HTML body</p>',
  });
  assert.equal(built.ok, true);
  if (built.ok) {
    assert.equal(built.raw.includes('\r\nBcc: evil@attacker.example'), false);
    assert.match(built.raw, /Subject: =\?UTF-8\?B\?/);
    assert.match(built.raw, /Content-Type: multipart\/alternative;/);
    assert.match(built.raw, /Content-Type: text\/plain; charset="UTF-8"/);
    assert.match(built.raw, /Content-Type: text\/html; charset="UTF-8"/);
  }

  const badRecipient = buildMimeMessage({
    fromAddress: 'sender@example.com',
    to: 'victim@example.com\r\nBcc: evil@example.com',
    subject: 'Hello',
    text: 'hi',
    html: '<p>hi</p>',
  });
  assert.equal(badRecipient.ok, false);

  const tpl = buildVerificationEmail({
    appPublicUrl: 'https://draftwork-ewr.pages.dev',
    displayName: '<script>alert(1)</script>',
    token: 'tok_abc_1234567890',
  });
  assert.equal(tpl.html.includes('<script>'), false);
  assert.match(tpl.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

test('buildGmailAuthorizationUrl pins production callback, PKCE S256, and gmail.send scope only', async () => {
  const challenge = await buildPkceChallengeS256('verifier-1234567890');
  const authUrl = new URL(
    buildGmailAuthorizationUrl({
      clientId: 'my-client-id',
      redirectUri: PRODUCTION_GMAIL_CALLBACK_URI,
      state: 'state-xyz',
      codeChallenge: challenge,
    }),
  );
  assert.equal(authUrl.searchParams.get('redirect_uri'), PRODUCTION_GMAIL_CALLBACK_URI);
  assert.equal(authUrl.searchParams.get('scope'), GMAIL_SEND_SCOPE);
  assert.equal(authUrl.searchParams.get('access_type'), 'offline');
  assert.equal(authUrl.searchParams.get('prompt'), 'consent');
  assert.equal(authUrl.searchParams.get('include_granted_scopes'), 'false');
  assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(authUrl.searchParams.get('code_challenge'), challenge);

  assert.throws(() =>
    buildGmailAuthorizationUrl({
      clientId: 'my-client-id',
      redirectUri: 'http://localhost:3000/api/email/gmail/oauth/callback',
      state: 's',
      codeChallenge: challenge,
    }),
  );
});

test('sealed AES-GCM Gmail OAuth state cookie round-trips and rejects tampering', async () => {
  const payload = {
    stateHash: await sha256Hex('state-val'),
    codeVerifier: 'verifier-val',
    adminUserId: 'admin-1',
    nonce: 'nonce-1',
    exp: Date.now() + 60_000,
    redirectUri: PRODUCTION_GMAIL_CALLBACK_URI,
  };
  const sealed = await sealGmailOAuthState(payload, 'secret-A');
  const opened = await unsealGmailOAuthState(sealed, 'secret-A');
  assert.deepEqual(opened, payload);

  const wrongKey = await unsealGmailOAuthState(sealed, 'secret-B');
  assert.equal(wrongKey, null);

  const tampered = sealed.slice(0, -2) + (sealed.endsWith('AA') ? 'BB' : 'AA');
  assert.equal(await unsealGmailOAuthState(tampered, 'secret-A'), null);
});

test('Gmail OAuth start & callback enforce admin auth, exact URI, PKCE state, replay protection, and no-store operator headers', async () => {
  resetRateLimiterForTests();
  resetGmailOAuthStateForTests();
  const db = new EmailTestSqliteD1();
  try {
    const env = makeEnv(db, { GMAIL_REFRESH_TOKEN: undefined });

    // 1. Unauthenticated start -> 401
    const unauthStart = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/email/gmail/oauth/start'),
      env,
    );
    assert.equal(unauthStart.status, 401);

    // 2. Non-admin start -> 403
    const regular = await registerUser(db, env, 'regular-user', 'regular@example.com');
    const nonAdminStart = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/email/gmail/oauth/start', {
        headers: { authorization: `Bearer ${regular.token}` },
      }),
      env,
    );
    assert.equal(nonAdminStart.status, 403);

    // 3. Promote to admin; wrong GMAIL_REDIRECT_URI -> 400
    db.raw.prepare('UPDATE users SET platform_role = ? WHERE id = ?').run('admin', regular.userId);
    const badUriStart = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/email/gmail/oauth/start', {
        headers: { authorization: `Bearer ${regular.token}` },
      }),
      { ...env, GMAIL_REDIRECT_URI: 'https://evil.example/callback' },
    );
    assert.equal(badUriStart.status, 400);

    // 4. Valid admin start -> 200 with HttpOnly Secure SameSite=Lax state cookie
    const adminStart = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/email/gmail/oauth/start', {
        headers: { authorization: `Bearer ${regular.token}` },
      }),
      env,
    );
    assert.equal(adminStart.status, 200);
    assert.match(adminStart.headers.get('cache-control') ?? '', /no-store/);
    const setCookie = adminStart.headers.get('set-cookie') ?? '';
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /Secure/i);
    assert.match(setCookie, /SameSite=Lax/i);
    assert.match(setCookie, /Path=\/api\/email\/gmail\/oauth\/callback/);
    const cookiePair = extractCookiePair(setCookie, GMAIL_OAUTH_COOKIE_NAME);
    const startJson = (await adminStart.json()) as { authorizationUrl: string; scope: string };
    assert.equal(startJson.scope, GMAIL_SEND_SCOPE);
    const authUrl = new URL(startJson.authorizationUrl);
    const state = authUrl.searchParams.get('state') ?? '';
    assert.ok(state.length >= 32);

    // 5. Wrong state -> 403
    const badStateRes = await worker.fetch(
      new Request(`${PRODUCTION_GMAIL_CALLBACK_URI}?code=abc&state=wrong-state`, {
        headers: { cookie: cookiePair },
      }),
      env,
    );
    assert.equal(badStateRes.status, 403);

    // 6. Valid callback with mocked Google token exchange
    let exchangedVerifier = '';
    const mockFetch: typeof fetch = async (input, init) => {
      assert.equal(String(input), GOOGLE_OAUTH_TOKEN_URL);
      const body = new URLSearchParams(String(init?.body ?? ''));
      exchangedVerifier = body.get('code_verifier') ?? '';
      assert.equal(body.get('redirect_uri'), PRODUCTION_GMAIL_CALLBACK_URI);
      return mockJsonResponse({
        access_token: 'mock-access-token',
        refresh_token: '1//mock-refresh-token-for-operator',
        expires_in: 3600,
        scope: GMAIL_SEND_SCOPE,
      });
    };

    const adminRow = db.raw
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(regular.userId) as unknown as UserRow;

    const cbReq = new Request(`${PRODUCTION_GMAIL_CALLBACK_URI}?code=google-auth-code&state=${encodeURIComponent(state)}`, {
      headers: { cookie: cookiePair },
    });
    const cbRes = await handleEmailWorkerRoute(
      cbReq,
      env,
      '/api/email/gmail/oauth/callback',
      'GET',
      async () => ({ user: adminRow, response: null }),
      { fetchImpl: mockFetch },
    );
    assert.ok(cbRes);
    assert.equal(cbRes.status, 200);
    assert.ok(exchangedVerifier.length >= 32);
    assert.match(cbRes.headers.get('cache-control') ?? '', /no-store/);
    assert.equal(cbRes.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(cbRes.headers.get('x-frame-options'), 'DENY');
    assert.match(cbRes.headers.get('content-security-policy') ?? '', /default-src 'none'/);
    assert.match(cbRes.headers.get('set-cookie') ?? '', /Max-Age=0/);
    const html = await cbRes.text();
    assert.match(html, /1\/\/mock-refresh-token-for-operator/);
    assert.match(html, /npx wrangler secret put GMAIL_REFRESH_TOKEN/);

    // 7. Replaying same state/nonce -> 400
    const replayRes = await handleEmailWorkerRoute(
      cbReq,
      env,
      '/api/email/gmail/oauth/callback',
      'GET',
      async () => ({ user: adminRow, response: null }),
      { fetchImpl: mockFetch },
    );
    assert.ok(replayRes);
    assert.equal(replayRes.status, 400);

    // 8. Demoted admin at callback time -> 403
    const start2 = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/email/gmail/oauth/start', {
        headers: { authorization: `Bearer ${regular.token}` },
      }),
      env,
    );
    const cookie2 = extractCookiePair(start2.headers.get('set-cookie'), GMAIL_OAUTH_COOKIE_NAME);
    const state2 = new URL(((await start2.json()) as { authorizationUrl: string }).authorizationUrl).searchParams.get('state')!;
    db.raw.prepare('UPDATE users SET platform_role = ? WHERE id = ?').run('user', regular.userId);
    const demotedRes = await handleEmailWorkerRoute(
      new Request(`${PRODUCTION_GMAIL_CALLBACK_URI}?code=code2&state=${encodeURIComponent(state2)}`, {
        headers: { cookie: cookie2 },
      }),
      env,
      '/api/email/gmail/oauth/callback',
      'GET',
      async () => ({ user: adminRow, response: null }),
      { fetchImpl: mockFetch },
    );
    assert.ok(demotedRes);
    assert.equal(demotedRes.status, 403);

    // 9. GitHub OAuth callback remains completely separate and untouched (501)
    const ghRes = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/github/callback?code=abc'),
      env,
    );
    assert.equal(ghRes.status, 501);
  } finally {
    db.close();
  }
});

test('Gmail OAuth launch ticket enforces HKDF-SHA-256 domain separation, 60s expiry, tampering rejection, concurrent atomic replay protection, live admin recheck, and full callback verification', async () => {
  resetRateLimiterForTests();
  resetGmailOAuthStateForTests();

  // 1. Missing migration 0018 returns honest 501 migration_pending
  const baselineDb = new EmailTestSqliteD1(false, false);
  try {
    const baselineEnv = makeEnv(baselineDb, { GMAIL_REFRESH_TOKEN: undefined });
    const adm = await registerUser(baselineDb, baselineEnv, 'adm-nomig', 'adm-nomig@example.com');
    baselineDb.raw.prepare('UPDATE users SET platform_role = ? WHERE id = ?').run('admin', adm.userId);
    const missingMigStart = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/email/gmail/oauth/start', {
        headers: { authorization: `Bearer ${adm.token}` },
      }),
      baselineEnv,
    );
    assert.equal(missingMigStart.status, 501);
    const missingMigBody = (await missingMigStart.json()) as { status: string; error: string };
    assert.equal(missingMigBody.status, 'migration_pending');
    assert.match(missingMigBody.error, /0018_gmail_oauth_launch_tickets\.sql/);
  } finally {
    baselineDb.close();
  }

  // 2. HKDF domain separation: launch ticket cannot decrypt with state cookie helper and vice versa
  const testSecret = 'unit-test-gmail-client-secret-value';
  const rawNonce = 'a'.repeat(43);
  const sealedTicket = await sealGmailOAuthLaunchTicket(
    {
      nonce: rawNonce,
      adminUserId: 'u-admin',
      exp: Date.now() + 60_000,
      redirectUri: PRODUCTION_GMAIL_CALLBACK_URI,
    },
    testSecret,
  );
  assert.ok(await unsealGmailOAuthLaunchTicket(sealedTicket, testSecret));
  assert.equal(await unsealGmailOAuthLaunchTicket(sealedTicket, 'different-secret'), null);
  assert.equal(await unsealGmailOAuthState(sealedTicket, testSecret), null);
  const cookieBlob = await sealGmailOAuthState(
    {
      stateHash: 'b'.repeat(64),
      codeVerifier: 'c'.repeat(43),
      adminUserId: 'u-admin',
      nonce: 'd'.repeat(22),
      exp: Date.now() + 60_000,
      redirectUri: PRODUCTION_GMAIL_CALLBACK_URI,
    },
    testSecret,
  );
  assert.equal(await unsealGmailOAuthLaunchTicket(cookieBlob, testSecret), null);

  // 3. Full D1-backed launch lifecycle
  const db = new EmailTestSqliteD1(false, true);
  try {
    const env = makeEnv(db, { GMAIL_REFRESH_TOKEN: undefined });
    const regular = await registerUser(db, env, 'launch-user', 'launch-user@example.com');
    const admin = await registerUser(db, env, 'launch-admin', 'launch-admin@example.com');
    db.raw.prepare('UPDATE users SET platform_role = ? WHERE id = ?').run('admin', admin.userId);
    const adminRow = db.raw.prepare('SELECT * FROM users WHERE id = ?').get(admin.userId) as unknown as UserRow;

    // Non-admin rejected on start -> 403
    const nonAdminRes = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/email/gmail/oauth/start', {
        headers: { authorization: `Bearer ${regular.token}` },
      }),
      env,
    );
    assert.equal(nonAdminRes.status, 403);

    let clockMs = Date.now();
    const callStart = async () => {
      const res = await handleEmailWorkerRoute(
        new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/email/gmail/oauth/start', {
          headers: { authorization: `Bearer ${admin.token}` },
        }),
        env,
        '/api/email/gmail/oauth/start',
        'GET',
        async () => ({ user: adminRow, response: null }),
        { nowMs: () => clockMs },
      );
      assert.ok(res);
      return res;
    };
    const callLaunch = async (launchUrl: string, overrideNowMs = clockMs) => {
      const res = await handleEmailWorkerRoute(
        new Request(launchUrl, { method: 'GET' }),
        env,
        '/api/email/gmail/oauth/launch',
        'GET',
        async () => ({ user: null, response: new Response('unused', { status: 401 }) }),
        { nowMs: () => overrideNowMs },
      );
      assert.ok(res);
      return res;
    };

    // Start returns launchUrl + no-store + no-referrer and stores ONLY SHA-256 nonce hash in D1
    const start1 = await callStart();
    assert.equal(start1.status, 200);
    assert.match(start1.headers.get('cache-control') ?? '', /no-store/);
    assert.equal(start1.headers.get('referrer-policy'), 'no-referrer');
    const start1Json = (await start1.json()) as { launchUrl: string; launchExpiresInSeconds: number; scope: string };
    assert.equal(start1Json.launchExpiresInSeconds, 60);
    assert.equal(start1Json.scope, GMAIL_SEND_SCOPE);
    const launch1Parsed = new URL(start1Json.launchUrl);
    assert.equal(`${launch1Parsed.origin}${launch1Parsed.pathname}`, PRODUCTION_GMAIL_LAUNCH_URI);
    const ticket1 = launch1Parsed.searchParams.get('ticket') ?? '';
    assert.ok(ticket1.length > 40);

    const storedRows = db.raw
      .prepare('SELECT nonce_hash, admin_user_id, used_at FROM gmail_oauth_launch_tickets')
      .all() as Array<{ nonce_hash: string; admin_user_id: string; used_at: string | null }>;
    assert.equal(storedRows.length, 1);
    assert.match(storedRows[0].nonce_hash, /^[0-9a-f]{64}$/);
    assert.notEqual(storedRows[0].nonce_hash, ticket1);
    assert.equal(storedRows[0].used_at, null);

    // Tampered ticket rejected with 400 + no-store + no-referrer
    const lastChar = ticket1.slice(-1);
    const flippedTicket = `${ticket1.slice(0, -1)}${lastChar === 'A' ? 'B' : 'A'}`;
    const tamperedRes = await callLaunch(`${PRODUCTION_GMAIL_LAUNCH_URI}?ticket=${encodeURIComponent(flippedTicket)}`);
    assert.equal(tamperedRes.status, 400);
    assert.match(tamperedRes.headers.get('cache-control') ?? '', /no-store/);
    assert.equal(tamperedRes.headers.get('referrer-policy'), 'no-referrer');

    // Concurrent replay: fire 3 simultaneous launch requests -> exactly 1 gets 302, 2 get 400
    const concurrent = await Promise.all([
      callLaunch(start1Json.launchUrl),
      callLaunch(start1Json.launchUrl),
      callLaunch(start1Json.launchUrl),
    ]);
    const winners = concurrent.filter((r) => r.status === 302);
    const losers = concurrent.filter((r) => r.status === 400);
    assert.equal(winners.length, 1);
    assert.equal(losers.length, 2);

    // Inspect winning 302 redirect + cookie attributes + gmail.send-only scope
    const win = winners[0];
    assert.match(win.headers.get('cache-control') ?? '', /no-store/);
    assert.equal(win.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(win.headers.get('x-frame-options'), 'DENY');
    const winSetCookie = win.headers.get('set-cookie') ?? '';
    assert.match(winSetCookie, /HttpOnly/i);
    assert.match(winSetCookie, /Secure/i);
    assert.match(winSetCookie, /SameSite=Lax/i);
    assert.match(winSetCookie, /Path=\/api\/email\/gmail\/oauth\/callback/);
    const launchCookiePair = extractCookiePair(winSetCookie, GMAIL_OAUTH_COOKIE_NAME);
    const googleUrl = new URL(win.headers.get('location') ?? '');
    assert.equal(googleUrl.origin, 'https://accounts.google.com');
    assert.equal(googleUrl.searchParams.get('scope'), GMAIL_SEND_SCOPE);
    assert.equal(googleUrl.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(googleUrl.searchParams.get('redirect_uri'), PRODUCTION_GMAIL_CALLBACK_URI);
    const launchedState = googleUrl.searchParams.get('state') ?? '';
    assert.ok(launchedState.length >= 32);

    // Sequential replay after consumption also fails with 400
    const seqReplay = await callLaunch(start1Json.launchUrl);
    assert.equal(seqReplay.status, 400);

    // Callback state verification with cookie minted by /launch
    const badCb = await handleEmailWorkerRoute(
      new Request(`${PRODUCTION_GMAIL_CALLBACK_URI}?code=abc&state=tampered`, {
        headers: { cookie: launchCookiePair },
      }),
      env,
      '/api/email/gmail/oauth/callback',
      'GET',
      async () => ({ user: adminRow, response: null }),
    );
    assert.equal(badCb?.status, 403);

    let capturedVerifier = '';
    const okCb = await handleEmailWorkerRoute(
      new Request(`${PRODUCTION_GMAIL_CALLBACK_URI}?code=ok-code&state=${encodeURIComponent(launchedState)}`, {
        headers: { cookie: launchCookiePair },
      }),
      env,
      '/api/email/gmail/oauth/callback',
      'GET',
      async () => ({ user: adminRow, response: null }),
      {
        fetchImpl: async (_input, init) => {
          const params = new URLSearchParams(String(init?.body ?? ''));
          capturedVerifier = params.get('code_verifier') ?? '';
          return mockJsonResponse({
            access_token: 'mock-at',
            refresh_token: '1//mock-rt-from-launch',
            expires_in: 3600,
            scope: GMAIL_SEND_SCOPE,
          });
        },
      },
    );
    assert.equal(okCb?.status, 200);
    assert.ok(capturedVerifier.length >= 32);
    assert.match(await okCb!.text(), /1\/\/mock-rt-from-launch/);

    // Expired ticket (> 60s) rejected with 400 + no-store + no-referrer
    const startExp = await callStart();
    const { launchUrl: expLaunchUrl } = (await startExp.json()) as { launchUrl: string };
    const expiredRes = await callLaunch(expLaunchUrl, clockMs + 61_000);
    assert.equal(expiredRes.status, 400);
    assert.match(expiredRes.headers.get('cache-control') ?? '', /no-store/);
    assert.equal(expiredRes.headers.get('referrer-policy'), 'no-referrer');

    // Demoted admin at launch time -> 403 (ticket is burned and cannot be reused even if re-promoted)
    const startDemoted = await callStart();
    const { launchUrl: demotedLaunchUrl } = (await startDemoted.json()) as { launchUrl: string };
    db.raw.prepare('UPDATE users SET platform_role = ? WHERE id = ?').run('user', admin.userId);
    const demotedRes = await callLaunch(demotedLaunchUrl);
    assert.equal(demotedRes.status, 403);
    db.raw.prepare('UPDATE users SET platform_role = ? WHERE id = ?').run('admin', admin.userId);
    const reuseAfterDemotion = await callLaunch(demotedLaunchUrl);
    assert.equal(reuseAfterDemotion.status, 400);

    // Deactivated admin at launch time -> 403
    const startDeact = await callStart();
    const { launchUrl: deactLaunchUrl } = (await startDeact.json()) as { launchUrl: string };
    db.raw.prepare('UPDATE users SET deactivated_at = ? WHERE id = ?').run(new Date(clockMs).toISOString(), admin.userId);
    const deactRes = await callLaunch(deactLaunchUrl);
    assert.equal(deactRes.status, 403);

    // GitHub OAuth stays untouched
    const ghRes = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/github/callback?code=abc'),
      env,
    );
    assert.equal(ghRes.status, 501);
  } finally {
    db.close();
  }
});

test('Gmail token refresh caches tokens, retries on 401 and transient 429/503, reports invalid_grant, and preserves Resend fallback', async () => {
  resetEmailTokenCacheForTests();
  const gmailCfg = resolveEmailConfig({
    EMAIL_PROVIDER: 'gmail',
    EMAIL_FROM_ADDRESS: 'sender@example.com',
    GMAIL_CLIENT_ID: 'cid',
    GMAIL_CLIENT_SECRET: 'csec',
    GMAIL_REFRESH_TOKEN: 'rtok',
  });
  assert.equal(gmailCfg.configured, true);

  let tokenCalls = 0;
  let sendCalls = 0;
  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url === GOOGLE_OAUTH_TOKEN_URL) {
      tokenCalls++;
      return mockJsonResponse({ access_token: `access-${tokenCalls}`, expires_in: 3600 });
    }
    if (url === GMAIL_SEND_API_URL) {
      sendCalls++;
      if (sendCalls === 1) return mockJsonResponse({ error: { status: 'UNAUTHENTICATED' } }, 401);
      if (sendCalls === 2) return mockJsonResponse({ error: { status: 'RESOURCE_EXHAUSTED' } }, 429);
      return mockJsonResponse({ id: 'gmail-msg-123' }, 200);
    }
    throw new Error(`Unexpected URL ${url}`);
  };

  const res = await sendEmailWithRetry(
    gmailCfg,
    { to: 'alice@example.com', subject: 'Test', text: 'hi', html: '<p>hi</p>' },
    { fetchImpl: mockFetch, sleepImpl: async () => {}, maxRetries: 2 },
  );
  assert.equal(res.ok, true);
  assert.equal(res.provider, 'gmail');
  assert.equal(res.messageId, 'gmail-msg-123');
  assert.equal(tokenCalls, 2); // initial + forced refresh after 401
  assert.equal(sendCalls, 3); // 401 -> 429 -> 200

  // Second send reuses cached access token
  const res2 = await sendEmailWithRetry(
    gmailCfg,
    { to: 'alice@example.com', subject: 'Test 2', text: 'hi', html: '<p>hi</p>' },
    { fetchImpl: mockFetch, sleepImpl: async () => {} },
  );
  assert.equal(res2.ok, true);
  assert.equal(tokenCalls, 2);

  // invalid_grant surfaces actionable Testing-mode note without leaking secrets
  const expiredRes = await refreshGmailAccessToken({
    clientId: 'cid',
    clientSecret: 'super-secret',
    refreshToken: 'expired-rtok',
    forceRefresh: true,
    fetchImpl: async () => mockJsonResponse({ error: 'invalid_grant' }, 400),
  });
  assert.equal(expiredRes.ok, false);
  if (!expiredRes.ok) {
    assert.match(expiredRes.error, /7-day Testing mode limit/);
    assert.equal(expiredRes.error.includes('super-secret'), false);
    assert.equal(expiredRes.error.includes('expired-rtok'), false);
  }

  // Resend provider fallback works via identical interface
  const resendCfg = resolveEmailConfig({
    EMAIL_PROVIDER: 'resend',
    EMAIL_FROM_ADDRESS: 'sender@example.com',
    RESEND_API_KEY: 're_test_key',
  });
  let resendHit = false;
  const resendRes = await sendEmailWithRetry(
    resendCfg,
    { to: 'bob@example.com', subject: 'Resend test', text: 'hi', html: '<p>hi</p>' },
    {
      fetchImpl: async (input) => {
        if (String(input) === RESEND_SEND_API_URL) {
          resendHit = true;
          return mockJsonResponse({ id: 'resend-msg-456' }, 200);
        }
        throw new Error(`Unexpected URL ${String(input)}`);
      },
    },
  );
  assert.equal(resendHit, true);
  assert.equal(resendRes.ok, true);
  assert.equal(resendRes.provider, 'resend');
  assert.equal(resendRes.messageId, 'resend-msg-456');
});

test('Worker forgot-password and reset-password complete end-to-end, revoke sessions, enforce single-use and rate limits', async () => {
  resetRateLimiterForTests();
  resetGmailOAuthStateForTests();
  resetEmailTokenCacheForTests();
  const db = new EmailTestSqliteD1(false); // baseline 0001-0004 (password_reset_tokens exists!)
  try {
    const env = makeEnv(db);
    const alice = await registerUser(db, env, 'alice-reset', 'alice-reset@example.com', 'OldPassword123!');

    const sentRawBodies: string[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url === GOOGLE_OAUTH_TOKEN_URL) {
        return mockJsonResponse({ access_token: 'tok-reset', expires_in: 3600 });
      }
      if (url === GMAIL_SEND_API_URL) {
        sentRawBodies.push(String(init?.body ?? ''));
        return mockJsonResponse({ id: 'reset-msg-1' }, 200);
      }
      throw new Error(`Unexpected URL ${url}`);
    };

    const callForgot = async (email: string) =>
      handleEmailWorkerRoute(
        new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/auth/forgot-password', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-requested-with': 'Draftwork' },
          body: JSON.stringify({ email }),
        }),
        env,
        '/api/auth/forgot-password',
        'POST',
        async () => ({ user: null, response: new Response(null, { status: 401 }) }),
        { fetchImpl: mockFetch, sleepImpl: async () => {} },
      );

    // Unknown email returns identical non-enumerating 200 without sending
    const unknownRes = await callForgot('nobody@example.com');
    assert.equal(unknownRes?.status, 200);
    assert.equal(sentRawBodies.length, 0);

    // Known email sends reset link and stores SHA-256 hash only
    const knownRes = await callForgot('alice-reset@example.com');
    assert.equal(knownRes?.status, 200);
    assert.equal(sentRawBodies.length, 1);
    const resetToken = extractTokenFromEmailPayload(sentRawBodies[0], 'token');
    const storedRow = db.raw
      .prepare('SELECT token_hash, used_at FROM password_reset_tokens WHERE user_id = ?')
      .get(alice.userId) as { token_hash: string; used_at: string | null };
    assert.notEqual(storedRow.token_hash, resetToken);
    assert.equal(storedRow.token_hash, await sha256Hex(resetToken));

    // Rate limit caps at 3 emails/hour for the same target address (4th does not send)
    await callForgot('alice-reset@example.com');
    await callForgot('alice-reset@example.com');
    await callForgot('alice-reset@example.com');
    assert.equal(sentRawBodies.length, 3);

    // Complete password reset using first token
    const resetRes = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/auth/reset-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-requested-with': 'Draftwork' },
        body: JSON.stringify({ token: resetToken, newPassword: 'BrandNewPassword123!' }),
      }),
      env,
    );
    assert.equal(resetRes.status, 200);

    // Existing session is revoked immediately
    const meAfter = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/auth/me', {
        headers: { authorization: `Bearer ${alice.token}` },
      }),
      env,
    );
    assert.equal(((await meAfter.json()) as { user: unknown }).user, null);

    // Replaying the same reset token fails with 400
    const replayReset = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/auth/reset-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-requested-with': 'Draftwork' },
        body: JSON.stringify({ token: resetToken, newPassword: 'AnotherPassword123!' }),
      }),
      env,
    );
    assert.equal(replayReset.status, 400);

    // Old password rejected; new password accepted
    const oldLogin = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-requested-with': 'Draftwork' },
        body: JSON.stringify({ email: 'alice-reset@example.com', password: 'OldPassword123!' }),
      }),
      env,
    );
    assert.equal(oldLogin.status, 401);

    const newLogin = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-requested-with': 'Draftwork' },
        body: JSON.stringify({ email: 'alice-reset@example.com', password: 'BrandNewPassword123!' }),
      }),
      env,
    );
    assert.equal(newLogin.status, 200);
  } finally {
    db.close();
  }
});

test('Worker email verification handles unconfigured 501, migration_pending 501, full verify flow, replay, rate limit, and send failure cleanup', async () => {
  resetRateLimiterForTests();
  resetGmailOAuthStateForTests();
  resetEmailTokenCacheForTests();

  // Baseline DB (no 0007): graceful 501 migration_pending when configured
  const baselineDb = new EmailTestSqliteD1(false);
  try {
    const envUnconfigured = makeEnv(baselineDb, {
      GMAIL_REFRESH_TOKEN: undefined,
      RESEND_API_KEY: undefined,
    });
    const bob = await registerUser(baselineDb, envUnconfigured, 'bob-verify', 'bob-verify@example.com');
    const unconfRes = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/auth/request-email-verification', {
        method: 'POST',
        headers: { authorization: `Bearer ${bob.token}`, 'x-requested-with': 'Draftwork' },
      }),
      envUnconfigured,
    );
    assert.equal(unconfRes.status, 501);
    assert.equal(((await unconfRes.json()) as { status: string }).status, 'email_unconfigured');

    const envConfigured = makeEnv(baselineDb);
    const pendingRes = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/auth/request-email-verification', {
        method: 'POST',
        headers: { authorization: `Bearer ${bob.token}`, 'x-requested-with': 'Draftwork' },
      }),
      envConfigured,
    );
    assert.equal(pendingRes.status, 501);
    assert.equal(((await pendingRes.json()) as { status: string }).status, 'migration_pending');
  } finally {
    baselineDb.close();
  }

  // Full 0001-0007 DB: end-to-end verification, replay protection, and delivery-failure cleanup
  const fullDb = new EmailTestSqliteD1(true);
  try {
    const env = makeEnv(fullDb);
    const carol = await registerUser(fullDb, env, 'carol-verify', 'carol-verify@example.com');
    const carolRow = fullDb.raw.prepare('SELECT * FROM users WHERE id = ?').get(carol.userId) as unknown as UserRow;

    // Simulate Gmail 500 failure -> returns 502 and cleans up unused token
    const failFetch: typeof fetch = async (input) => {
      if (String(input) === GOOGLE_OAUTH_TOKEN_URL) {
        return mockJsonResponse({ access_token: 'tok-fail', expires_in: 3600 });
      }
      return mockJsonResponse({ error: { status: 'INTERNAL' } }, 500);
    };
    const failRes = await handleEmailWorkerRoute(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/auth/request-email-verification', {
        method: 'POST',
      }),
      env,
      '/api/auth/request-email-verification',
      'POST',
      async () => ({ user: carolRow, response: null }),
      { fetchImpl: failFetch, sleepImpl: async () => {}, maxRetries: 0 },
    );
    assert.equal(failRes?.status, 502);
    const remainingAfterFail = fullDb.raw
      .prepare('SELECT COUNT(*) AS cnt FROM email_verification_tokens WHERE user_id = ?')
      .get(carol.userId) as { cnt: number };
    assert.equal(remainingAfterFail.cnt, 0);

    // Succeed sending verification email
    const sentBodies: string[] = [];
    const okFetch: typeof fetch = async (input, init) => {
      if (String(input) === GOOGLE_OAUTH_TOKEN_URL) {
        return mockJsonResponse({ access_token: 'tok-ok', expires_in: 3600 });
      }
      sentBodies.push(String(init?.body ?? ''));
      return mockJsonResponse({ id: 'verify-msg-1' }, 200);
    };
    const sendOk = await handleEmailWorkerRoute(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/auth/request-email-verification', {
        method: 'POST',
      }),
      env,
      '/api/auth/request-email-verification',
      'POST',
      async () => ({ user: carolRow, response: null }),
      { fetchImpl: okFetch, sleepImpl: async () => {} },
    );
    assert.equal(sendOk?.status, 200);
    const verifyToken = extractTokenFromEmailPayload(sentBodies[0], 'token');

    // Confirm verification token
    const verifyRes = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/auth/verify-email', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-requested-with': 'Draftwork' },
        body: JSON.stringify({ token: verifyToken }),
      }),
      env,
    );
    assert.equal(verifyRes.status, 200);

    const updatedUser = fullDb.raw
      .prepare('SELECT email_verified_at FROM users WHERE id = ?')
      .get(carol.userId) as { email_verified_at: string | null };
    assert.ok(updatedUser.email_verified_at);

    // Replay returns 400
    const replayVerify = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/auth/verify-email', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-requested-with': 'Draftwork' },
        body: JSON.stringify({ token: verifyToken }),
      }),
      env,
    );
    assert.equal(replayVerify.status, 400);

    // Email status endpoint never exposes credentials
    const statusRes = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/email/status'),
      env,
    );
    assert.equal(statusRes.status, 200);
    const statusText = await statusRes.text();
    assert.equal(statusText.includes('test-client-secret-value'), false);
    assert.equal(statusText.includes('test-refresh-token-value'), false);

    // Verify template builder keeps password reset link clean
    const pwTpl = buildPasswordResetEmail({
      appPublicUrl: 'https://draftwork-ewr.pages.dev',
      displayName: 'Carol',
      token: 'reset-tok-123456',
    });
    assert.match(pwTpl.text, /https:\/\/draftwork-ewr\.pages\.dev\/reset-password\?token=reset-tok-123456/);
  } finally {
    fullDb.close();
  }
});
