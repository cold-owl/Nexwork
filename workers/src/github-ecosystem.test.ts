import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { handleGithubEcosystemRoute, processGithubWebhookEvent } from './githubEcosystem.ts';
import { evaluateGithubCapabilities, parseGrantedScopes, resolveRequestedTier } from './githubCapabilities.ts';
import { buildTokenAad, encryptGithubSecret } from './githubClient.ts';
import { getUserProfileData, resolveSessionUser } from './repository.ts';
import { toPublicUser, type UserRow } from './mappers.ts';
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

class EcoStmt implements D1PreparedStatement {
  constructor(
    private readonly raw: InstanceType<typeof DatabaseSync>,
    private readonly sql: string,
    private readonly params: unknown[],
  ) {}
  bind(...values: unknown[]): D1PreparedStatement {
    return new EcoStmt(this.raw, this.sql, values);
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

class EcoSqliteD1 implements D1Database {
  public readonly raw: InstanceType<typeof DatabaseSync>;
  constructor() {
    this.raw = new DatabaseSync(':memory:');
    const migrationsDir = path.resolve(process.cwd(), 'database/migrations');
    for (const file of [
      '0001_initial_schema.sql',
      '0002_schema_parity.sql',
      '0003_schema_hardening.sql',
      '0004_v1_completion.sql',
      '0007_phase4_5_6_platform.sql',
      '0019_github_oauth_connections.sql',
      '0020_github_ecosystem_integration.sql',
    ]) {
      this.raw.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
    }
    this.raw.exec(fs.readFileSync(path.resolve(process.cwd(), 'database/seed.sql'), 'utf8'));
  }
  prepare(query: string): D1PreparedStatement {
    return new EcoStmt(this.raw, query, []);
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

const TEST_KEY = Buffer.alloc(32, 0x55).toString('base64');
const TEST_TOKEN = 'gho_ecosystem_test_token_123';

function getUser(db: EcoSqliteD1, idx = 0): UserRow {
  const rows = db.raw
    .prepare('SELECT * FROM users WHERE deactivated_at IS NULL LIMIT 2')
    .all();
  return rows[idx] as unknown as UserRow;
}

async function seedGithubConnection(
  db: EcoSqliteD1,
  userId: string,
  scopes: string,
  githubUserId = '268102097',
  login = 'cold-owl',
) {
  const enc = await encryptGithubSecret(TEST_TOKEN, TEST_KEY, buildTokenAad(userId, githubUserId));
  const now = new Date().toISOString();
  db.raw
    .prepare(
      `INSERT OR REPLACE INTO github_oauth_credentials
        (user_id, github_user_id, github_username, github_url, avatar_url, encrypted_access_token, token_key_version, scopes, linked_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    )
    .run(
      userId,
      githubUserId,
      login,
      `https://github.com/${login}`,
      `https://avatars.githubusercontent.com/u/${githubUserId}?v=4`,
      enc,
      scopes,
      now,
      now,
    );
  db.raw
    .prepare(
      `INSERT OR REPLACE INTO github_identities
        (id, user_id, github_user_id, github_username, github_url, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(`ghi-${userId}`, userId, githubUserId, login, `https://github.com/${login}`, now, now);
}

function makeEnv(db: EcoSqliteD1): Env {
  return {
    DB: db,
    APP_NAME: 'Draftwork',
    ENVIRONMENT: 'test',
    APP_PUBLIC_URL: 'https://draftwork-ewr.pages.dev',
    ALLOWED_ORIGINS: 'https://draftwork-ewr.pages.dev',
    GITHUB_CLIENT_ID: 'gh_id',
    GITHUB_CLIENT_SECRET: 'gh_secret',
    GITHUB_TOKEN_ENCRYPTION_KEY: TEST_KEY,
  };
}

function authed(user: UserRow) {
  return async () => ({ user, response: null as null });
}

function unauthed() {
  return async () => ({
    user: null as null,
    response: new Response(JSON.stringify({ error: 'Sign in required' }), { status: 401 }),
  });
}

function jsonReq(urlPath: string, method = 'GET', body?: unknown): Request {
  return new Request(`https://draftwork-api.example.workers.dev${urlPath}`, {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

test('githubCapabilities audits identity vs full_dev vs org_security scopes accurately', () => {
  assert.equal(resolveRequestedTier('unknown').id, 'identity');
  assert.equal(resolveRequestedTier('full_dev').id, 'full_dev');
  assert.deepEqual(Array.from(parseGrantedScopes('read:user, user:email')), ['read:user', 'user:email']);

  const identityCaps = evaluateGithubCapabilities('read:user user:email', true);
  assert.equal(identityCaps.find((c) => c.id === 'account_profile')?.available, true);
  assert.equal(identityCaps.find((c) => c.id === 'private_repos')?.available, false);
  assert.equal(identityCaps.find((c) => c.id === 'github_projects')?.available, false);

  const fullCaps = evaluateGithubCapabilities('read:user user:email repo workflow notifications read:org read:project security_events read:packages', true);
  assert.equal(fullCaps.filter((c) => c.id !== 'copilot_tooling').every((c) => c.available), true);
  assert.equal(fullCaps.find((c) => c.id === 'copilot_tooling')?.available, false);
});

test('repository.ts hydrates non-secret linked GitHub avatar/login on profile & session without exposing tokens', async () => {
  const db = new EcoSqliteD1();
  try {
    const now = new Date().toISOString();
    const realUserId = 'u-real-gh-hydrate';
    db.raw
      .prepare(
        `INSERT INTO users (id, email, username, display_name, password_hash, bio, location, skills_json, interests_json, is_demo, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, '', '', '[]', '[]', 0, ?, ?)`,
      )
      .run(realUserId, 'coldowl@example.com', 'coldowl_real', 'Cold Owl', 'v1$dummy', now, now);
    await seedGithubConnection(db, realUserId, 'read:user user:email', '268102097', 'cold-owl');

    const profile = await getUserProfileData(db, 'coldowl_real');
    assert.ok(profile);
    assert.equal(profile.user.githubUsername, 'cold-owl');
    assert.equal(profile.user.githubUrl, 'https://github.com/cold-owl');
    assert.equal(profile.user.githubUserId, '268102097');
    assert.equal(profile.user.githubAvatarUrl, 'https://avatars.githubusercontent.com/u/268102097?v=4');
    assert.equal(profile.user.githubConnected, true);
    assert.equal('encrypted_access_token' in (profile.user as unknown as Record<string, unknown>), false);

    // Insert valid session for real non-demo user and verify resolveSessionUser hydrates it
    const rawToken = 'sess_tok_hydrate_1';
    const hashBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rawToken));
    const tokenHash = Array.from(new Uint8Array(hashBuf)).map((b) => b.toString(16).padStart(2, '0')).join('');
    db.raw
      .prepare('INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run('s-gh-1', realUserId, tokenHash, '2099-01-01T00:00:00.000Z', now, now);
    const resolved = await resolveSessionUser(db, rawToken);
    assert.ok(resolved);
    const pub = toPublicUser(resolved);
    assert.equal(pub.githubUsername, 'cold-owl');
    assert.equal(pub.githubConnected, true);
    assert.equal(pub.displayName, 'Cold Owl'); // Nexwork identity stays distinct
  } finally {
    db.close();
  }
});

test('ecosystems routes enforce auth, capabilities, copilot honesty, and confirmation guards', async () => {
  const db = new EcoSqliteD1();
  try {
    const alice = getUser(db, 0);
    await seedGithubConnection(db, alice.id, 'read:user user:email');
    const env = makeEnv(db);

    // Unauthenticated rejected
    const unauthRes = await handleGithubEcosystemRoute(jsonReq('/api/github/capabilities'), env, '/api/github/capabilities', 'GET', unauthed());
    assert.equal(unauthRes?.status, 401);

    // Capabilities & Copilot honesty
    const capRes = await handleGithubEcosystemRoute(jsonReq('/api/github/capabilities'), env, '/api/github/capabilities', 'GET', authed(alice));
    assert.equal(capRes?.status, 200);
    const capJson = (await capRes!.json()) as { connected: boolean; copilot: { apiSupported: boolean } };
    assert.equal(capJson.connected, true);
    assert.equal(capJson.copilot.apiSupported, false);

    const copilotRes = await handleGithubEcosystemRoute(jsonReq('/api/github/copilot'), env, '/api/github/copilot', 'GET', authed(alice));
    assert.equal(copilotRes?.status, 200);
    assert.equal(((await copilotRes!.json()) as { supported: boolean }).supported, false);

    // Repo creation requires explicit confirmed: true
    const noConfirmRes = await handleGithubEcosystemRoute(
      jsonReq('/api/github/repositories', 'POST', { name: 'new-repo', confirmed: false }),
      env,
      '/api/github/repositories',
      'POST',
      authed(alice),
    );
    assert.equal(noConfirmRes?.status, 400);

    // Repo creation requires public_repo or repo scope
    const missingScopeRes = await handleGithubEcosystemRoute(
      jsonReq('/api/github/repositories', 'POST', { name: 'new-repo', confirmed: true }),
      env,
      '/api/github/repositories',
      'POST',
      authed(alice),
    );
    assert.equal(missingScopeRes?.status, 403);
  } finally {
    db.close();
  }
});

test('import-project, duplicate prevention, task links, and webhook event processing work end-to-end', async () => {
  const db = new EcoSqliteD1();
  try {
    const alice = getUser(db, 0);
    const bob = getUser(db, 1);
    await seedGithubConnection(db, alice.id, 'read:user user:email repo workflow notifications read:org read:project');
    const env = makeEnv(db);

    const fakeFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/repos/cold-owl/Nexwork')) {
        return new Response(
          JSON.stringify({
            id: 99001,
            name: 'Nexwork',
            full_name: 'cold-owl/Nexwork',
            owner: { login: 'cold-owl' },
            description: 'Collaborative engineering platform',
            html_url: 'https://github.com/cold-owl/Nexwork',
            default_branch: 'main',
            language: 'TypeScript',
            topics: ['react', 'cloudflare'],
            license: { spdx_id: 'MIT' },
            private: false,
            visibility: 'public',
            archived: false,
            stargazers_count: 12,
            forks_count: 3,
            open_issues_count: 2,
          }),
          { status: 200, headers: { 'content-type': 'application/json', 'x-ratelimit-remaining': '4990' } },
        );
      }
      if (url.endsWith('/languages')) {
        return new Response(JSON.stringify({ TypeScript: 9000, CSS: 1000 }), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    };

    // Import repo as project
    const importRes = await handleGithubEcosystemRoute(
      jsonReq('/api/github/import-project', 'POST', { owner: 'cold-owl', repo: 'Nexwork' }),
      env,
      '/api/github/import-project',
      'POST',
      authed(alice),
      { fetchImpl: fakeFetch },
    );
    assert.equal(importRes?.status, 201);
    const imported = (await importRes!.json()) as { project: { id: string; slug: string; name: string } };
    assert.equal(imported.project.name, 'Nexwork');

    // Duplicate import blocked by stable github_repo_id
    const dupRes = await handleGithubEcosystemRoute(
      jsonReq('/api/github/import-project', 'POST', { owner: 'cold-owl', repo: 'Nexwork' }),
      env,
      '/api/github/import-project',
      'POST',
      authed(alice),
      { fetchImpl: fakeFetch },
    );
    assert.equal(dupRes?.status, 409);

    // Non-maintainer cannot unlink
    const bobUnlink = await handleGithubEcosystemRoute(
      jsonReq(`/api/projects/${imported.project.slug}/github/link`, 'DELETE'),
      env,
      `/api/projects/${imported.project.slug}/github/link`,
      'DELETE',
      authed(bob),
    );
    assert.equal(bobUnlink?.status, 403);

    // Create task from GitHub issue
    const createTaskRes = await handleGithubEcosystemRoute(
      jsonReq(`/api/projects/${imported.project.slug}/github/issues/create-task`, 'POST', {
        number: 42,
        title: 'Add webhook retry indicator',
        body: 'Surface webhook delivery status',
        url: 'https://github.com/cold-owl/Nexwork/issues/42',
        authorUsername: 'cold-owl',
      }),
      env,
      `/api/projects/${imported.project.slug}/github/issues/create-task`,
      'POST',
      authed(alice),
    );
    assert.equal(createTaskRes?.status, 201);

    // Process merged PR webhook event & verify maintainer notification created
    const whRes = await processGithubWebhookEvent(db, 'pull_request', {
      action: 'closed',
      repository: { id: 99001 },
      pull_request: {
        number: 77,
        title: 'Complete GitHub Ecosystem',
        html_url: 'https://github.com/cold-owl/Nexwork/pull/77',
        merged: true,
        state: 'closed',
        user: { login: 'cold-owl' },
      },
    });
    assert.equal(whRes.handled, true);
    assert.equal(whRes.linkedProjectId, imported.project.id);
    const notif = db.raw
      .prepare('SELECT content FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(alice.id) as { content: string } | undefined;
    assert.ok(notif?.content.includes('PR #77 merged'));

    // Hub summary reflects linked repo, synced items, and linked task
    const hubRes = await handleGithubEcosystemRoute(
      jsonReq(`/api/projects/${imported.project.slug}/github`),
      env,
      `/api/projects/${imported.project.slug}/github`,
      'GET',
      authed(alice),
    );
    assert.equal(hubRes?.status, 200);
    const hubJson = (await hubRes!.json()) as {
      linkedRepo: { fullName: string } | null;
      recentItems: unknown[];
      taskLinks: unknown[];
    };
    assert.equal(hubJson.linkedRepo?.fullName, 'cold-owl/Nexwork');
    assert.ok(hubJson.recentItems.length >= 1);
    assert.ok(hubJson.taskLinks.length >= 1);

    // Rate limit (429) surfaces cleanly from GitHub API
    const rateLimitFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ message: 'API rate limit exceeded' }), {
        status: 429,
        headers: { 'x-ratelimit-remaining': '0' },
      });
    const rlRes = await handleGithubEcosystemRoute(
      jsonReq('/api/github/repositories?refresh=1'),
      env,
      '/api/github/repositories',
      'GET',
      authed(alice),
      { fetchImpl: rateLimitFetch },
    );
    assert.equal(rlRes?.status, 429);
  } finally {
    db.close();
  }
});

test('GitHub Projects v2 GraphQL is honestly gated without read:project scope and works when granted', async () => {
  const db = new EcoSqliteD1();
  try {
    const alice = getUser(db, 0);
    await seedGithubConnection(db, alice.id, 'read:user user:email');
    const env = makeEnv(db);

    const gatedRes = await handleGithubEcosystemRoute(
      jsonReq('/api/github/github-projects'),
      env,
      '/api/github/github-projects',
      'GET',
      authed(alice),
    );
    assert.equal(gatedRes?.status, 403);
    const gatedJson = (await gatedRes!.json()) as { available: boolean; projects: unknown[]; code?: string };
    assert.equal(gatedJson.available, false);
    assert.equal(gatedJson.code, 'scope_missing');
    assert.deepEqual(gatedJson.projects, []);

    await seedGithubConnection(db, alice.id, 'read:user user:email read:project');
    const graphqlFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          data: {
            viewer: {
              projectsV2: {
                nodes: [
                  {
                    id: 'PVT_1',
                    number: 1,
                    title: 'Nexwork Roadmap',
                    url: 'https://github.com/users/cold-owl/projects/1',
                    closed: false,
                    shortDescription: 'Public roadmap',
                    items: { totalCount: 8 },
                  },
                ],
              },
            },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );

    const okRes = await handleGithubEcosystemRoute(
      jsonReq('/api/github/github-projects'),
      env,
      '/api/github/github-projects',
      'GET',
      authed(alice),
      { fetchImpl: graphqlFetch },
    );
    assert.equal(okRes?.status, 200);
    const okJson = (await okRes!.json()) as { available: boolean; projects: Array<{ title: string; itemCount: number }> };
    assert.equal(okJson.available, true);
    assert.equal(okJson.projects[0]?.title, 'Nexwork Roadmap');
    assert.equal(okJson.projects[0]?.itemCount, 8);
  } finally {
    db.close();
  }
});
