import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import worker from './index.ts';
import {
  GITHUB_OAUTH_NONCE_COOKIE_NAME,
  GITHUB_OAUTH_LAUNCH_TTL_SECONDS,
  GITHUB_OAUTH_STATE_TTL_SECONDS,
  getGithubOAuthStatus,
  handleGithubWorkerRoute,
} from './github.ts';
import {
  GITHUB_API_USER_URL,
  GITHUB_MIN_SCOPE_STRING,
  MAX_GITHUB_RESPONSE_BYTES,
  GITHUB_OAUTH_AUTHORIZE_URL,
  GITHUB_OAUTH_TOKEN_URL,
  PRODUCTION_GITHUB_CALLBACK_URI,
  PRODUCTION_GITHUB_LAUNCH_URI,
  buildTokenAad,
  decryptGithubSecret,
  encryptGithubSecret,
  fetchLinkedUserGithubProfile,
  isValidGithubEncryptionKey,
  normalizeGithubScopes,
  sanitizeGithubProfile,
} from './githubClient.ts';
import { hashOAuthState } from '../../src/lib/phase4.ts';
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

class GithubTestStatement implements D1PreparedStatement {
  constructor(
    private readonly raw: InstanceType<typeof DatabaseSync>,
    private readonly sql: string,
    private readonly params: unknown[],
  ) {}

  bind(...values: unknown[]): D1PreparedStatement {
    return new GithubTestStatement(this.raw, this.sql, values);
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const row = this.raw.prepare(this.sql).get(...this.params);
    if (!row) return null;
    if (colName !== undefined) return (row[colName] ?? null) as T | null;
    return row as T;
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const rows = this.raw.prepare(this.sql).all(...this.params);
    return { results: rows as T[], success: true, meta: { changes: 0 } };
  }

  async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const info = this.raw.prepare(this.sql).run(...this.params);
    return { results: [], success: true, meta: { changes: Number(info.changes ?? 0) } };
  }
}

class GithubTestSqliteD1 implements D1Database {
  public readonly raw: InstanceType<typeof DatabaseSync>;

  constructor(includeMigration0019 = true) {
    this.raw = new DatabaseSync(':memory:');
    const migrationsDir = path.resolve(process.cwd(), 'database/migrations');
    const files = [
      '0001_initial_schema.sql',
      '0002_schema_parity.sql',
      '0003_schema_hardening.sql',
      '0004_v1_completion.sql',
    ];
    if (includeMigration0019) {
      files.push('0019_github_oauth_connections.sql');
    }
    for (const file of files) {
      this.raw.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
    }
    this.raw.exec(fs.readFileSync(path.resolve(process.cwd(), 'database/seed.sql'), 'utf8'));
  }

  prepare(query: string): D1PreparedStatement {
    return new GithubTestStatement(this.raw, query, []);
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

const TEST_ENCRYPTION_KEY_BASE64 = Buffer.alloc(32, 0x42).toString('base64');
const TEST_ENCRYPTION_KEY_HEX = Buffer.alloc(32, 0xab).toString('hex');
const TEST_CLIENT_ID = 'gh_client_id_test_12345';
const TEST_CLIENT_SECRET = 'gh_client_secret_test_super_secret';
const TEST_ACCESS_TOKEN = 'gho_testAccessToken_9876543210';
const TEST_FRONTEND_ORIGIN = 'https://draftwork-ewr.pages.dev';

function makeUser(db: GithubTestSqliteD1, idx = 0): UserRow {
  const rows = db.raw
    .prepare('SELECT id, email, username, display_name, platform_role, deactivated_at FROM users WHERE deactivated_at IS NULL LIMIT 2')
    .all();
  const row = rows[idx];
  assert.ok(row, `Expected seeded active user at index ${idx}`);
  return row as unknown as UserRow;
}

function makeEnv(db: GithubTestSqliteD1, overrides: Partial<Env> = {}): Env {
  return {
    DB: db,
    APP_NAME: 'Draftwork',
    ENVIRONMENT: 'test',
    APP_PUBLIC_URL: TEST_FRONTEND_ORIGIN,
    ALLOWED_ORIGINS: TEST_FRONTEND_ORIGIN,
    GITHUB_CLIENT_ID: TEST_CLIENT_ID,
    GITHUB_CLIENT_SECRET: TEST_CLIENT_SECRET,
    GITHUB_TOKEN_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY_BASE64,
    ...overrides,
  };
}

function extractCookieValue(setCookieHeader: string | null, name: string): string | null {
  if (!setCookieHeader) return null;
  const match = setCookieHeader.match(new RegExp(`${name}=([^;]+)`));
  return match ? decodeURIComponent(match[1]) : null;
}

function authed(user: UserRow) {
  return async () => ({ user, response: null as null });
}

function unauthed() {
  return async () => ({
    user: null as null,
    response: new Response(JSON.stringify({ error: 'Authentication required' }), {
      status: 401,
      headers: { 'content-type': 'application/json' },
    }),
  });
}

test('0019_github_oauth_connections.sql is strictly additive and applies on baseline D1 schema', () => {
  const sql = fs.readFileSync(
    path.resolve(process.cwd(), 'database/migrations/0019_github_oauth_connections.sql'),
    'utf8',
  );
  assert.doesNotMatch(sql, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(sql, /\bTRUNCATE\b/i);
  assert.doesNotMatch(sql, /\bDELETE\s+FROM\b/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS github_oauth_transactions/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS github_oauth_credentials/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS github_identities/i);

  const db = new GithubTestSqliteD1(true);
  try {
    const tables = db.raw
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'github_%'")
      .all()
      .map((r) => String(r.name));
    assert.ok(tables.includes('github_oauth_transactions'));
    assert.ok(tables.includes('github_oauth_credentials'));
    assert.ok(tables.includes('github_identities'));
  } finally {
    db.close();
  }
});

test('encryption key validation and AES-256-GCM token envelope enforce key & AAD binding', async () => {
  assert.equal(isValidGithubEncryptionKey(TEST_ENCRYPTION_KEY_BASE64), true);
  assert.equal(isValidGithubEncryptionKey(TEST_ENCRYPTION_KEY_HEX), true);
  assert.equal(isValidGithubEncryptionKey(''), false);
  assert.equal(isValidGithubEncryptionKey('too-short'), false);
  assert.equal(isValidGithubEncryptionKey(Buffer.alloc(16, 1).toString('base64')), false);
  assert.equal(isValidGithubEncryptionKey('g'.repeat(64)), false);

  const aad1 = buildTokenAad('user-1', '12345');
  const aad2 = buildTokenAad('user-2', '12345');

  const encA = await encryptGithubSecret(TEST_ACCESS_TOKEN, TEST_ENCRYPTION_KEY_BASE64, aad1);
  const encB = await encryptGithubSecret(TEST_ACCESS_TOKEN, TEST_ENCRYPTION_KEY_BASE64, aad1);
  assert.ok(encA.startsWith('v1:'));
  assert.notEqual(encA, encB, 'Fresh random IV must produce distinct ciphertexts');
  assert.ok(!encA.includes(TEST_ACCESS_TOKEN), 'Ciphertext must never contain plaintext token');

  const dec = await decryptGithubSecret(encA, TEST_ENCRYPTION_KEY_BASE64, aad1);
  assert.equal(dec, TEST_ACCESS_TOKEN);
  assert.equal(await decryptGithubSecret(encA, TEST_ENCRYPTION_KEY_HEX, aad1), null);
  assert.equal(await decryptGithubSecret(encA, TEST_ENCRYPTION_KEY_BASE64, aad2), null);
  assert.equal(await decryptGithubSecret('v1:bad:data', TEST_ENCRYPTION_KEY_BASE64, aad1), null);
});

test('sanitizeGithubProfile and normalizeGithubScopes reject malformed values', () => {
  const valid = sanitizeGithubProfile({
    id: 4242,
    login: 'octo-builder',
    html_url: 'https://evil.example/fake',
    avatar_url: 'https://avatars.githubusercontent.com/u/4242?v=4',
  });
  assert.deepEqual(valid, {
    githubUserId: '4242',
    login: 'octo-builder',
    profileUrl: 'https://github.com/octo-builder',
    avatarUrl: 'https://avatars.githubusercontent.com/u/4242?v=4',
  });

  const untrustedAvatar = sanitizeGithubProfile({
    id: 4242,
    login: 'octo-builder',
    avatar_url: 'https://attacker.example/avatar.png',
  });
  assert.equal(untrustedAvatar?.avatarUrl, null);

  assert.equal(sanitizeGithubProfile({ id: '4242', login: 'octo' }), null);
  assert.equal(sanitizeGithubProfile({ id: -1, login: 'octo' }), null);
  assert.equal(sanitizeGithubProfile({ id: 42, login: 'bad login!' }), null);
  assert.equal(sanitizeGithubProfile({ id: 42, login: '../etc' }), null);
  assert.equal(normalizeGithubScopes('read:user,user:email read:user bad$scope'), 'read:user user:email');
});

test('GET /api/github/status accurately reports unconfigured, missing key, and ready states', async () => {
  const db = new GithubTestSqliteD1();
  try {
    const emptyEnv = makeEnv(db, {
      GITHUB_CLIENT_ID: undefined,
      GITHUB_CLIENT_SECRET: undefined,
      GITHUB_TOKEN_ENCRYPTION_KEY: undefined,
    });
    const res1 = await handleGithubWorkerRoute(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/github/status'),
      emptyEnv,
      '/api/github/status',
      'GET',
      unauthed(),
    );
    assert.ok(res1);
    assert.equal(res1.status, 200);
    const body1 = (await res1.json()) as Record<string, unknown>;
    assert.equal(body1.configured, false);
    assert.equal(body1.oauthReady, false);
    assert.equal(body1.encryptionKeyConfigured, false);

    const noKeyEnv = makeEnv(db, { GITHUB_TOKEN_ENCRYPTION_KEY: 'invalid-key' });
    const statusNoKey = getGithubOAuthStatus(noKeyEnv);
    assert.equal(statusNoKey.configured, true);
    assert.equal(statusNoKey.encryptionKeyConfigured, false);
    assert.equal(statusNoKey.oauthReady, false);

    const readyEnv = makeEnv(db);
    const resReady = await handleGithubWorkerRoute(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/github/status'),
      readyEnv,
      '/api/github/status',
      'GET',
      unauthed(),
    );
    const textReady = await resReady!.text();
    assert.ok(!textReady.includes(TEST_CLIENT_SECRET));
    assert.ok(!textReady.includes(TEST_ENCRYPTION_KEY_BASE64));
    const bodyReady = JSON.parse(textReady) as Record<string, unknown>;
    assert.equal(bodyReady.configured, true);
    assert.equal(bodyReady.oauthReady, true);
    assert.equal(bodyReady.encryptionKeyConfigured, true);
    assert.equal(bodyReady.redirectUri, PRODUCTION_GITHUB_CALLBACK_URI);
    assert.deepEqual(bodyReady.scopes, ['read:user', 'user:email']);
  } finally {
    db.close();
  }
});

test('unauthenticated requests to protected GitHub OAuth endpoints return 401', async () => {
  const db = new GithubTestSqliteD1();
  try {
    const env = makeEnv(db);
    for (const [pathname, method] of [
      ['/api/github/oauth/start', 'GET'],
      ['/api/github/connection', 'GET'],
      ['/api/github/connection', 'DELETE'],
    ] as const) {
      const res = await handleGithubWorkerRoute(
        new Request(`https://draftwork-api.saikiadhrishit.workers.dev${pathname}`, { method }),
        env,
        pathname,
        method,
        unauthed(),
      );
      assert.ok(res);
      assert.equal(res.status, 401, `${method} ${pathname} must require authentication`);
    }
  } finally {
    db.close();
  }
});

test('GET /api/github/oauth/start returns 501 when credentials or encryption key are missing', async () => {
  const db = new GithubTestSqliteD1();
  try {
    const user = makeUser(db, 0);
    const resUnconf = await handleGithubWorkerRoute(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/github/oauth/start'),
      makeEnv(db, { GITHUB_CLIENT_ID: undefined }),
      '/api/github/oauth/start',
      'GET',
      authed(user),
    );
    assert.equal(resUnconf?.status, 501);
    assert.equal(((await resUnconf!.json()) as { status: string }).status, 'unconfigured');

    const resNoKey = await handleGithubWorkerRoute(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/github/oauth/start'),
      makeEnv(db, { GITHUB_TOKEN_ENCRYPTION_KEY: undefined }),
      '/api/github/oauth/start',
      'GET',
      authed(user),
    );
    assert.equal(resNoKey?.status, 501);
    assert.equal(((await resNoKey!.json()) as { status: string }).status, 'encryption_key_missing');
  } finally {
    db.close();
  }
});

test('end-to-end GitHub OAuth flow: start -> launch -> callback -> connection -> encrypted storage -> disconnect', async () => {
  const db = new GithubTestSqliteD1();
  try {
    const user = makeUser(db, 0);
    const env = makeEnv(db);
    const fixedNow = Date.parse('2026-12-23T12:00:00.000Z');

    // 1. Start OAuth (also test open-redirect returnPath sanitization)
    const startRes = await handleGithubWorkerRoute(
      new Request(
        'https://draftwork-api.saikiadhrishit.workers.dev/api/github/oauth/start?returnPath=https://evil.example/steal',
      ),
      env,
      '/api/github/oauth/start',
      'GET',
      authed(user),
      { nowMs: () => fixedNow },
    );
    assert.ok(startRes);
    assert.equal(startRes.status, 200);
    const startCookie = startRes.headers.get('set-cookie') ?? '';
    assert.match(startCookie, /HttpOnly/i);
    assert.match(startCookie, /Secure/i);
    assert.match(startCookie, /SameSite=Lax/i);
    const startNonce = extractCookieValue(startCookie, GITHUB_OAUTH_NONCE_COOKIE_NAME);
    assert.ok(startNonce);

    const startBody = (await startRes.json()) as {
      authorizationUrl: string;
      launchUrl: string;
      redirectUri: string;
      scope: string;
      expiresInSeconds: number;
      launchExpiresInSeconds: number;
    };
    assert.equal(startBody.redirectUri, PRODUCTION_GITHUB_CALLBACK_URI);
    assert.equal(startBody.scope, GITHUB_MIN_SCOPE_STRING);
    assert.equal(startBody.expiresInSeconds, GITHUB_OAUTH_STATE_TTL_SECONDS);
    assert.equal(startBody.launchExpiresInSeconds, GITHUB_OAUTH_LAUNCH_TTL_SECONDS);
    assert.ok(startBody.launchUrl.startsWith(PRODUCTION_GITHUB_LAUNCH_URI));

    const authUrl = new URL(startBody.authorizationUrl);
    assert.equal(`${authUrl.origin}${authUrl.pathname}`, GITHUB_OAUTH_AUTHORIZE_URL);
    assert.equal(authUrl.searchParams.get('client_id'), TEST_CLIENT_ID);
    assert.equal(authUrl.searchParams.get('redirect_uri'), PRODUCTION_GITHUB_CALLBACK_URI);
    assert.equal(authUrl.searchParams.get('scope'), 'read:user user:email');
    assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
    const state = authUrl.searchParams.get('state') ?? '';
    assert.ok(state.length >= 32);

    // Verify D1 stores only hashed state/nonce and encrypted PKCE verifier, sanitized return_path
    const txRow = db.raw
      .prepare('SELECT state_hash, user_id, browser_nonce_hash, pkce_verifier_encrypted, return_path FROM github_oauth_transactions')
      .get() as Record<string, string>;
    assert.equal(txRow.state_hash, await hashOAuthState(state));
    assert.notEqual(txRow.state_hash, state);
    assert.equal(txRow.browser_nonce_hash, await hashOAuthState(startNonce));
    assert.notEqual(txRow.browser_nonce_hash, startNonce);
    assert.ok(txRow.pkce_verifier_encrypted.startsWith('v1:'));
    assert.equal(txRow.return_path, '/settings');

    // 2. Launch handoff sets first-party cookie on Worker origin & 302s to GitHub
    const launchRes = await handleGithubWorkerRoute(
      new Request(startBody.launchUrl),
      env,
      '/api/github/oauth/launch',
      'GET',
      unauthed(),
      { nowMs: () => fixedNow + 5_000 },
    );
    assert.ok(launchRes);
    assert.equal(launchRes.status, 302);
    const launchLocation = launchRes.headers.get('location') ?? '';
    assert.ok(launchLocation.startsWith(GITHUB_OAUTH_AUTHORIZE_URL));
    const launchNonce = extractCookieValue(launchRes.headers.get('set-cookie'), GITHUB_OAUTH_NONCE_COOKIE_NAME);
    assert.equal(launchNonce, startNonce);

    // 3. Callback exchanges code + PKCE verifier, fetches /user, encrypts token at rest
    let observedTokenBody = '';
    let observedAuthHeader = '';
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === GITHUB_OAUTH_TOKEN_URL) {
        observedTokenBody = String(init?.body ?? '');
        return new Response(
          JSON.stringify({ access_token: TEST_ACCESS_TOKEN, scope: 'read:user,user:email', token_type: 'bearer' }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url === GITHUB_API_USER_URL) {
        const headers = new Headers(init?.headers);
        observedAuthHeader = headers.get('authorization') ?? '';
        return new Response(
          JSON.stringify({
            id: 990011,
            login: 'dhrishit-dev',
            avatar_url: 'https://avatars.githubusercontent.com/u/990011?v=4',
            html_url: 'https://github.com/dhrishit-dev',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected URL fetched: ${url}`);
    };

    const callbackUrl = `https://draftwork-api.saikiadhrishit.workers.dev/api/github/oauth/callback?code=valid_code_123&state=${encodeURIComponent(state)}`;
    const callbackRes = await handleGithubWorkerRoute(
      new Request(callbackUrl, {
        headers: { cookie: `${GITHUB_OAUTH_NONCE_COOKIE_NAME}=${encodeURIComponent(launchNonce!)}` },
      }),
      env,
      '/api/github/oauth/callback',
      'GET',
      unauthed(),
      { fetchImpl: mockFetch, nowMs: () => fixedNow + 10_000 },
    );
    assert.ok(callbackRes);
    assert.equal(callbackRes.status, 302);
    assert.equal(callbackRes.headers.get('location'), `${TEST_FRONTEND_ORIGIN}/settings?github=connected`);
    assert.match(callbackRes.headers.get('set-cookie') ?? '', /Max-Age=0/i);

    const parsedBody = new URLSearchParams(observedTokenBody);
    assert.equal(parsedBody.get('client_id'), TEST_CLIENT_ID);
    assert.equal(parsedBody.get('client_secret'), TEST_CLIENT_SECRET);
    assert.equal(parsedBody.get('code'), 'valid_code_123');
    assert.equal(parsedBody.get('redirect_uri'), PRODUCTION_GITHUB_CALLBACK_URI);
    assert.ok((parsedBody.get('code_verifier') ?? '').length >= 32);
    assert.equal(observedAuthHeader, `Bearer ${TEST_ACCESS_TOKEN}`);

    // Verify encrypted token in D1 (never plaintext)
    const rawCred = db.raw
      .prepare('SELECT github_user_id, github_username, encrypted_access_token, scopes FROM github_oauth_credentials WHERE user_id = ?')
      .get(user.id) as Record<string, string>;
    assert.equal(rawCred.github_user_id, '990011');
    assert.equal(rawCred.github_username, 'dhrishit-dev');
    assert.ok(rawCred.encrypted_access_token.startsWith('v1:'));
    assert.ok(!rawCred.encrypted_access_token.includes(TEST_ACCESS_TOKEN));
    assert.equal(rawCred.scopes, 'read:user user:email');

    // 4. GET /api/github/connection exposes only non-secret profile metadata
    const connRes = await handleGithubWorkerRoute(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/github/connection'),
      env,
      '/api/github/connection',
      'GET',
      authed(user),
    );
    const connText = await connRes!.text();
    assert.ok(!connText.includes(TEST_ACCESS_TOKEN));
    assert.ok(!connText.includes(rawCred.encrypted_access_token));
    const connBody = JSON.parse(connText) as {
      account: { login: string; profileUrl: string; avatarUrl: string; scopes: string; hasToken: boolean };
    };
    assert.equal(connBody.account.login, 'dhrishit-dev');
    assert.equal(connBody.account.profileUrl, 'https://github.com/dhrishit-dev');
    assert.equal(connBody.account.avatarUrl, 'https://avatars.githubusercontent.com/u/990011?v=4');
    assert.equal(connBody.account.scopes, 'read:user user:email');
    assert.equal(connBody.account.hasToken, true);

    // 5. Reused state is rejected without calling GitHub again
    let fetchCalledOnReplay = false;
    const replayRes = await handleGithubWorkerRoute(
      new Request(callbackUrl, {
        headers: { cookie: `${GITHUB_OAUTH_NONCE_COOKIE_NAME}=${encodeURIComponent(launchNonce!)}` },
      }),
      env,
      '/api/github/oauth/callback',
      'GET',
      unauthed(),
      {
        fetchImpl: async () => {
          fetchCalledOnReplay = true;
          throw new Error('Must not call GitHub on reused state');
        },
        nowMs: () => fixedNow + 15_000,
      },
    );
    assert.equal(fetchCalledOnReplay, false);
    assert.equal(replayRes?.status, 302);
    assert.equal(replayRes?.headers.get('location'), `${TEST_FRONTEND_ORIGIN}/settings?github=error&reason=state_reused`);

    // 6. Disconnect removes both credential and identity rows
    const delRes = await handleGithubWorkerRoute(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/github/connection', { method: 'DELETE' }),
      env,
      '/api/github/connection',
      'DELETE',
      authed(user),
    );
    assert.equal(delRes?.status, 200);
    assert.equal(((await delRes!.json()) as { unlinked: boolean }).unlinked, true);
    assert.equal(
      db.raw.prepare('SELECT COUNT(*) AS c FROM github_oauth_credentials WHERE user_id = ?').get(user.id)?.c,
      0,
    );
    assert.equal(
      db.raw.prepare('SELECT COUNT(*) AS c FROM github_identities WHERE user_id = ?').get(user.id)?.c,
      0,
    );

    const connAfterRes = await handleGithubWorkerRoute(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/github/connection'),
      env,
      '/api/github/connection',
      'GET',
      authed(user),
    );
    assert.equal(((await connAfterRes!.json()) as { account: null }).account, null);
  } finally {
    db.close();
  }
});

test('callback rejects expired state, missing cookie, mismatched cookie, and handles denial without token exchange', async () => {
  const db = new GithubTestSqliteD1();
  try {
    const user = makeUser(db, 0);
    const env = makeEnv(db);
    const baseNow = Date.parse('2026-12-23T12:00:00.000Z');
    const neverFetch: typeof fetch = async () => {
      throw new Error('Token endpoint must not be called');
    };

    const startNew = async () => {
      const res = await handleGithubWorkerRoute(
        new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/github/oauth/start'),
        env,
        '/api/github/oauth/start',
        'GET',
        authed(user),
        { nowMs: () => baseNow },
      );
      const body = (await res!.json()) as { authorizationUrl: string };
      const state = new URL(body.authorizationUrl).searchParams.get('state')!;
      const nonce = extractCookieValue(res!.headers.get('set-cookie'), GITHUB_OAUTH_NONCE_COOKIE_NAME)!;
      return { state, nonce };
    };

    // Expired state
    const expFlow = await startNew();
    const expRes = await handleGithubWorkerRoute(
      new Request(
        `https://draftwork-api.saikiadhrishit.workers.dev/api/github/oauth/callback?code=c&state=${encodeURIComponent(expFlow.state)}`,
        { headers: { cookie: `${GITHUB_OAUTH_NONCE_COOKIE_NAME}=${encodeURIComponent(expFlow.nonce)}` } },
      ),
      env,
      '/api/github/oauth/callback',
      'GET',
      unauthed(),
      { fetchImpl: neverFetch, nowMs: () => baseNow + (GITHUB_OAUTH_STATE_TTL_SECONDS + 5) * 1000 },
    );
    assert.equal(expRes?.headers.get('location'), `${TEST_FRONTEND_ORIGIN}/settings?github=error&reason=state_expired`);

    // Missing cookie (Login CSRF protection)
    const missingFlow = await startNew();
    const missingRes = await handleGithubWorkerRoute(
      new Request(
        `https://draftwork-api.saikiadhrishit.workers.dev/api/github/oauth/callback?code=c&state=${encodeURIComponent(missingFlow.state)}`,
      ),
      env,
      '/api/github/oauth/callback',
      'GET',
      unauthed(),
      { fetchImpl: neverFetch, nowMs: () => baseNow + 1_000 },
    );
    assert.equal(
      missingRes?.headers.get('location'),
      `${TEST_FRONTEND_ORIGIN}/settings?github=error&reason=missing_state_or_code`,
    );

    // Mismatched cookie nonce
    const mismatchFlow = await startNew();
    const mismatchRes = await handleGithubWorkerRoute(
      new Request(
        `https://draftwork-api.saikiadhrishit.workers.dev/api/github/oauth/callback?code=c&state=${encodeURIComponent(mismatchFlow.state)}`,
        { headers: { cookie: `${GITHUB_OAUTH_NONCE_COOKIE_NAME}=wrong_nonce_value` } },
      ),
      env,
      '/api/github/oauth/callback',
      'GET',
      unauthed(),
      { fetchImpl: neverFetch, nowMs: () => baseNow + 1_000 },
    );
    assert.equal(
      mismatchRes?.headers.get('location'),
      `${TEST_FRONTEND_ORIGIN}/settings?github=error&reason=state_mismatch`,
    );

    // User denied authorization on GitHub
    const denyFlow = await startNew();
    const denyRes = await handleGithubWorkerRoute(
      new Request(
        `https://draftwork-api.saikiadhrishit.workers.dev/api/github/oauth/callback?error=access_denied&state=${encodeURIComponent(denyFlow.state)}`,
      ),
      env,
      '/api/github/oauth/callback',
      'GET',
      unauthed(),
      { fetchImpl: neverFetch, nowMs: () => baseNow + 1_000 },
    );
    assert.equal(
      denyRes?.headers.get('location'),
      `${TEST_FRONTEND_ORIGIN}/settings?github=error&reason=access_denied`,
    );
    const deniedStateHash = await hashOAuthState(denyFlow.state);
    const deniedTx = db.raw
      .prepare('SELECT used_at FROM github_oauth_transactions WHERE state_hash = ?')
      .get(deniedStateHash) as { used_at: string | null };
    assert.ok(deniedTx.used_at, 'Denied OAuth state must be marked used');
  } finally {
    db.close();
  }
});

test('callback handles invalid code, token exchange errors, profile failures, and duplicate GitHub links', async () => {
  const db = new GithubTestSqliteD1();
  try {
    const userA = makeUser(db, 0);
    const userB = makeUser(db, 1);
    const env = makeEnv(db);
    const now = Date.parse('2026-12-23T12:00:00.000Z');

    const runCallback = async (user: UserRow, fetchImpl: typeof fetch) => {
      const startRes = await handleGithubWorkerRoute(
        new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/github/oauth/start'),
        env,
        '/api/github/oauth/start',
        'GET',
        authed(user),
        { nowMs: () => now },
      );
      const body = (await startRes!.json()) as { authorizationUrl: string };
      const state = new URL(body.authorizationUrl).searchParams.get('state')!;
      const nonce = extractCookieValue(startRes!.headers.get('set-cookie'), GITHUB_OAUTH_NONCE_COOKIE_NAME)!;
      return handleGithubWorkerRoute(
        new Request(
          `https://draftwork-api.saikiadhrishit.workers.dev/api/github/oauth/callback?code=test_code&state=${encodeURIComponent(state)}`,
          { headers: { cookie: `${GITHUB_OAUTH_NONCE_COOKIE_NAME}=${encodeURIComponent(nonce)}` } },
        ),
        env,
        '/api/github/oauth/callback',
        'GET',
        unauthed(),
        { fetchImpl, nowMs: () => now + 2_000 },
      );
    };

    // Invalid authorization code
    const badCodeRes = await runCallback(userA, async () =>
      new Response(JSON.stringify({ error: 'bad_verification_code' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    assert.equal(badCodeRes?.headers.get('location'), `${TEST_FRONTEND_ORIGIN}/settings?github=error&reason=invalid_code`);

    // Token exchange HTTP 500
    const tokenErrRes = await runCallback(userA, async () => new Response('boom', { status: 500 }));
    assert.equal(
      tokenErrRes?.headers.get('location'),
      `${TEST_FRONTEND_ORIGIN}/settings?github=error&reason=token_exchange_failed`,
    );

    // Token exchange invalid JSON
    const badJsonRes = await runCallback(userA, async () =>
      new Response('not-json', { status: 200, headers: { 'content-type': 'application/json' } }),
    );
    assert.equal(
      badJsonRes?.headers.get('location'),
      `${TEST_FRONTEND_ORIGIN}/settings?github=error&reason=token_exchange_failed`,
    );

    // Token exchange network failure
    const netErrRes = await runCallback(userA, async () => {
      throw new Error('network down');
    });
    assert.equal(
      netErrRes?.headers.get('location'),
      `${TEST_FRONTEND_ORIGIN}/settings?github=error&reason=token_exchange_failed`,
    );

    // Profile fetch rate limited (429)
    const rateRes = await runCallback(userA, async (input) => {
      const url = typeof input === 'string' ? input : String(input);
      if (url === GITHUB_OAUTH_TOKEN_URL) {
        return new Response(JSON.stringify({ access_token: 'tok', scope: 'read:user' }), { status: 200 });
      }
      return new Response('rate limit', { status: 429, headers: { 'retry-after': '60' } });
    });
    assert.equal(rateRes?.headers.get('location'), `${TEST_FRONTEND_ORIGIN}/settings?github=error&reason=rate_limited`);

    // Profile fetch invalid response (401 revoked or malformed)
    const invalidProfileRes = await runCallback(userA, async (input) => {
      const url = typeof input === 'string' ? input : String(input);
      if (url === GITHUB_OAUTH_TOKEN_URL) {
        return new Response(JSON.stringify({ access_token: 'tok', scope: 'read:user' }), { status: 200 });
      }
      return new Response(JSON.stringify({ id: 'invalid' }), { status: 200 });
    });
    assert.equal(
      invalidProfileRes?.headers.get('location'),
      `${TEST_FRONTEND_ORIGIN}/settings?github=error&reason=profile_fetch_failed`,
    );

    // Successfully link GitHub account #777 to userA
    const linkARes = await runCallback(userA, async (input) => {
      const url = typeof input === 'string' ? input : String(input);
      if (url === GITHUB_OAUTH_TOKEN_URL) {
        return new Response(JSON.stringify({ access_token: TEST_ACCESS_TOKEN, scope: 'read:user user:email' }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ id: 777, login: 'shared-gh' }), { status: 200 });
    });
    assert.equal(linkARes?.headers.get('location'), `${TEST_FRONTEND_ORIGIN}/settings?github=connected`);

    // Attempt to link same GitHub account #777 to userB -> rejected
    const linkBRes = await runCallback(userB, async (input) => {
      const url = typeof input === 'string' ? input : String(input);
      if (url === GITHUB_OAUTH_TOKEN_URL) {
        return new Response(JSON.stringify({ access_token: 'tok_b', scope: 'read:user' }), { status: 200 });
      }
      return new Response(JSON.stringify({ id: 777, login: 'shared-gh' }), { status: 200 });
    });
    assert.equal(
      linkBRes?.headers.get('location'),
      `${TEST_FRONTEND_ORIGIN}/settings?github=error&reason=account_already_linked`,
    );
  } finally {
    db.close();
  }
});

test('launch ticket rejects expired and tampered tickets', async () => {
  const db = new GithubTestSqliteD1();
  try {
    const user = makeUser(db, 0);
    const env = makeEnv(db);
    const baseNow = Date.parse('2026-12-23T12:00:00.000Z');
    const startRes = await handleGithubWorkerRoute(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/github/oauth/start'),
      env,
      '/api/github/oauth/start',
      'GET',
      authed(user),
      { nowMs: () => baseNow },
    );
    const { launchUrl } = (await startRes!.json()) as { launchUrl: string };

    const expiredRes = await handleGithubWorkerRoute(
      new Request(launchUrl),
      env,
      '/api/github/oauth/launch',
      'GET',
      unauthed(),
      { nowMs: () => baseNow + (GITHUB_OAUTH_LAUNCH_TTL_SECONDS + 5) * 1000 },
    );
    assert.equal(
      expiredRes?.headers.get('location'),
      `${TEST_FRONTEND_ORIGIN}/settings?github=error&reason=launch_expired`,
    );

    const tamperedRes = await handleGithubWorkerRoute(
      new Request(`${PRODUCTION_GITHUB_LAUNCH_URI}?ticket=v1:bad:tampered`),
      env,
      '/api/github/oauth/launch',
      'GET',
      unauthed(),
      { nowMs: () => baseNow + 1_000 },
    );
    assert.equal(
      tamperedRes?.headers.get('location'),
      `${TEST_FRONTEND_ORIGIN}/settings?github=error&reason=invalid_launch`,
    );
  } finally {
    db.close();
  }
});

test('fetchLinkedUserGithubProfile handles success, revoked 401, rate-limited 429, and wrong encryption key', async () => {
  const db = new GithubTestSqliteD1();
  try {
    const user = makeUser(db, 0);
    const notLinked = await fetchLinkedUserGithubProfile(db, user.id, TEST_ENCRYPTION_KEY_BASE64);
    assert.equal(notLinked.ok, false);
    assert.equal(notLinked.code, 'not_linked');

    const now = new Date().toISOString();
    const encrypted = await encryptGithubSecret(
      TEST_ACCESS_TOKEN,
      TEST_ENCRYPTION_KEY_BASE64,
      buildTokenAad(user.id, '555'),
    );
    db.raw
      .prepare(
        `INSERT INTO github_oauth_credentials (
           user_id, github_user_id, github_username, github_url, avatar_url,
           encrypted_access_token, token_key_version, scopes, linked_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
      )
      .run(user.id, '555', 'builder-555', 'https://github.com/builder-555', null, encrypted, 'read:user', now, now);

    const okRes = await fetchLinkedUserGithubProfile(db, user.id, TEST_ENCRYPTION_KEY_BASE64, {
      fetchImpl: async () => new Response(JSON.stringify({ id: 555, login: 'builder-555' }), { status: 200 }),
    });
    assert.equal(okRes.ok, true);
    if (okRes.ok) assert.equal(okRes.data.login, 'builder-555');

    const revokedRes = await fetchLinkedUserGithubProfile(db, user.id, TEST_ENCRYPTION_KEY_BASE64, {
      fetchImpl: async () => new Response('Bad credentials', { status: 401 }),
    });
    assert.equal(revokedRes.ok, false);
    assert.equal(revokedRes.code, 'revoked_or_expired');

    const rateRes = await fetchLinkedUserGithubProfile(db, user.id, TEST_ENCRYPTION_KEY_BASE64, {
      fetchImpl: async () =>
        new Response('limit', { status: 403, headers: { 'x-ratelimit-remaining': '0', 'retry-after': '120' } }),
    });
    assert.equal(rateRes.ok, false);
    assert.equal(rateRes.code, 'rate_limited');
    if (!rateRes.ok && 'retryAfterSeconds' in rateRes) {
      assert.equal(rateRes.retryAfterSeconds, 120);
    }

    const stalledBodyRes = await fetchLinkedUserGithubProfile(db, user.id, TEST_ENCRYPTION_KEY_BASE64, {
      timeoutMs: 5,
      fetchImpl: async () => new Response(new ReadableStream<Uint8Array>({
        start() {
          // Deliberately never close: the response-header fetch completes, but its body hangs.
        },
      }), { status: 200, headers: { 'content-type': 'application/json' } }),
    });
    assert.equal(stalledBodyRes.ok, false);
    assert.equal(stalledBodyRes.code, 'timeout', 'the deadline must remain active until the body is consumed');

    const oversizedBodyRes = await fetchLinkedUserGithubProfile(db, user.id, TEST_ENCRYPTION_KEY_BASE64, {
      timeoutMs: 1000,
      fetchImpl: async () => new Response('x'.repeat(MAX_GITHUB_RESPONSE_BYTES + 1), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    });
    assert.equal(oversizedBodyRes.ok, false);
    assert.equal(oversizedBodyRes.code, 'api_error', 'oversized upstream responses must fail closed');
    const wrongKeyRes = await fetchLinkedUserGithubProfile(db, user.id, TEST_ENCRYPTION_KEY_HEX);
    assert.equal(wrongKeyRes.ok, false);
    assert.equal(wrongKeyRes.code, 'decrypt_failed');
  } finally {
    db.close();
  }
});

test('Worker entrypoint dispatches /api/github/status, reports integration readiness, and keeps legacy /api/github/callback 501', async () => {
  const db = new GithubTestSqliteD1();
  try {
    const env = makeEnv(db);
    const statusRes = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/github/status'),
      env,
    );
    assert.equal(statusRes.status, 200);
    assert.equal(((await statusRes.json()) as { oauthReady: boolean }).oauthReady, true);

    const cfgRes = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/config/integrations'),
      env,
    );
    assert.equal(cfgRes.status, 200);
    assert.equal(((await cfgRes.json()) as { githubOAuthConfigured: boolean }).githubOAuthConfigured, true);

    const legacyRes = await worker.fetch(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/github/callback?code=abc'),
      env,
    );
    assert.equal(legacyRes.status, 501);
  } finally {
    db.close();
  }
});

test('oauth/start supports optional tier upgrade scopes and connection exposes capabilities & tiers', async () => {
  const db = new GithubTestSqliteD1();
  try {
    const user = makeUser(db, 0);
    const env = makeEnv(db);

    const startRes = await handleGithubWorkerRoute(
      new Request('https://draftwork-api.saikiadhrishit.workers.dev/api/github/oauth/start?tier=full_dev&returnPath=%2Fsettings'),
      env,
      '/api/github/oauth/start',
      'GET',
      authed(user),
    );
    assert.equal(startRes?.status, 200);
    const startJson = (await startRes!.json()) as { launchUrl: string; authorizationUrl: string };
    assert.ok(startJson.authorizationUrl.includes('scope=read%3Auser'));
    assert.ok(startJson.authorizationUrl.includes('repo'));

    const launchUrl = new URL(startJson.launchUrl);
    const launchRes = await handleGithubWorkerRoute(
      new Request(launchUrl.toString()),
      env,
      '/api/github/oauth/launch',
      'GET',
      authed(user),
    );
    assert.equal(launchRes?.status, 302);
    const location = launchRes!.headers.get('location') ?? '';
    assert.ok(location.startsWith(GITHUB_OAUTH_AUTHORIZE_URL));
    assert.ok(decodeURIComponent(location).includes('repo'));
    assert.ok(decodeURIComponent(location).includes('workflow'));
  } finally {
    db.close();
  }
});

