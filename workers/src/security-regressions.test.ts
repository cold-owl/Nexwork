import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import worker from './index.ts';
import { MAX_JSON_BODY_BYTES, SESSION_COOKIE_NAME, parseCookieToken, readJsonBody } from './http.ts';
import { resetRateLimiterForTests } from './rateLimit.ts';
import { isSafeHttpUrl } from '../../src/lib/validation.ts';
import { parseGithubRepoUrl } from '../../src/lib/phase4.ts';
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

class RegressionSqliteD1 implements D1Database {
  public readonly raw: InstanceType<typeof DatabaseSync>;

  constructor() {
    this.raw = new DatabaseSync(':memory:');
    const migrationsDir = path.resolve(process.cwd(), 'database/migrations');
    for (const file of [
      '0001_initial_schema.sql',
      '0002_schema_parity.sql',
      '0003_schema_hardening.sql',
      '0004_v1_completion.sql',
    ]) {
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
    ...overrides,
  };
}

test('malformed session cookie does not throw URIError or return 500', async () => {
  resetRateLimiterForTests();
  const req = new Request('https://draftwork-api.example.workers.dev/api/auth/me', {
    headers: { cookie: `${SESSION_COOKIE_NAME}=%E0%A4%A` },
  });
  assert.equal(parseCookieToken(req), undefined);

  const db = new RegressionSqliteD1();
  try {
    const res = await worker.fetch(req, makeEnv(db));
    assert.equal(res.status, 200);
    const json = (await res.json()) as { user: unknown };
    assert.equal(json.user, null);
  } finally {
    db.close();
  }
});

test('malformed URL encoding in route path returns 404 instead of 500', async () => {
  resetRateLimiterForTests();
  const db = new RegressionSqliteD1();
  try {
    const req = new Request('https://draftwork-api.example.workers.dev/api/projects/%E0%A4%A');
    const res = await worker.fetch(req, makeEnv(db));
    assert.equal(res.status, 404);
  } finally {
    db.close();
  }
});

test('readJsonBody enforces MAX_JSON_BODY_BYTES using UTF-8 byte length', async () => {
  // Each 'é' is 2 bytes in UTF-8, so 600,000 chars = ~1.2 MB bytes while < 1M JS chars.
  const multibyte = 'é'.repeat(Math.floor(MAX_JSON_BODY_BYTES / 2) + 50);
  const req = new Request('https://draftwork-api.example.workers.dev/api/test', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ payload: multibyte }),
  });
  const parsed = await readJsonBody(req);
  assert.equal(parsed.ok, false);
  if (!parsed.ok) {
    assert.equal(parsed.status, 413);
  }
});

test('oversized GitHub webhook payload returns 413', async () => {
  resetRateLimiterForTests();
  const db = new RegressionSqliteD1();
  try {
    const hugeBody = 'a'.repeat(MAX_JSON_BODY_BYTES + 128);
    const req = new Request('https://draftwork-api.example.workers.dev/api/webhooks/github', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256': 'sha256=deadbeef',
      },
      body: hugeBody,
    });
    const res = await worker.fetch(req, makeEnv(db, { GITHUB_WEBHOOK_SECRET: 'test-webhook-secret' }));
    assert.equal(res.status, 413);
  } finally {
    db.close();
  }
});

test('CORS preflight rejects untrusted *.run.app origins', async () => {
  resetRateLimiterForTests();
  const db = new RegressionSqliteD1();
  try {
    const req = new Request('https://draftwork-api.example.workers.dev/api/projects', {
      method: 'OPTIONS',
      headers: {
        origin: 'https://evil.a.run.app',
        'access-control-request-method': 'POST',
      },
    });
    const res = await worker.fetch(req, makeEnv(db));
    assert.equal(res.status, 403);
  } finally {
    db.close();
  }
});

test('PATCH /api/admin/reports/:id returns 404 when report does not exist', async () => {
  resetRateLimiterForTests();
  const db = new RegressionSqliteD1();
  try {
    const regReq = new Request('https://draftwork-api.example.workers.dev/api/auth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-requested-with': 'Draftwork' },
      body: JSON.stringify({
        username: 'sec-admin-check',
        displayName: 'Security Admin Check',
        email: 'sec-admin-check@example.com',
        password: 'StrongPassword123!',
      }),
    });
    const regRes = await worker.fetch(regReq, makeEnv(db));
    assert.equal(regRes.status, 201);
    const regJson = (await regRes.json()) as { token: string; user: { id: string } };
    db.raw.prepare('UPDATE users SET platform_role = ? WHERE id = ?').run('admin', regJson.user.id);

    const patchReq = new Request('https://draftwork-api.example.workers.dev/api/admin/reports/nonexistent-report-id', {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${regJson.token}`,
        'x-requested-with': 'Draftwork',
      },
      body: JSON.stringify({ status: 'resolved' }),
    });
    const patchRes = await worker.fetch(patchReq, makeEnv(db));
    assert.equal(patchRes.status, 404);
  } finally {
    db.close();
  }
});

test('Worker AI status and integrations health require explicit provider, model, and matching key', async () => {
  resetRateLimiterForTests();
  const db = new RegressionSqliteD1();
  try {
    const implicitEnv = makeEnv(db, { GEMINI_API_KEY: 'test-key-not-real' });
    const implicitRes = await worker.fetch(new Request('https://draftwork-api.example.workers.dev/api/ai/status'), implicitEnv);
    assert.equal(implicitRes.status, 200);
    const implicitJson = (await implicitRes.json()) as { configured: boolean; provider: string | null };
    assert.equal(implicitJson.configured, false);
    assert.equal(implicitJson.provider, null);

    const env = makeEnv(db, { AI_PROVIDER: 'gemini', AI_MODEL: 'gemini-explicit', GEMINI_API_KEY: 'test-key-not-real' });
    const aiRes = await worker.fetch(new Request('https://draftwork-api.example.workers.dev/api/ai/status'), env);
    assert.equal(aiRes.status, 200);
    const aiJson = (await aiRes.json()) as { configured: boolean; provider: string | null };
    assert.equal(aiJson.configured, true);
    assert.equal(aiJson.provider, 'gemini');

    const healthRes = await worker.fetch(
      new Request('https://draftwork-api.example.workers.dev/api/integrations/health'),
      env,
    );
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json()) as { aiProvider: string };
    assert.equal(healthJson.aiProvider, 'configured');
  } finally {
    db.close();
  }
});

test('URL validation rejects unsafe schemes and non-GitHub hosts', () => {
  assert.equal(isSafeHttpUrl('https://github.com/cold-owl/Nexwork'), true);
  assert.equal(isSafeHttpUrl('http://localhost:3000/test'), true);
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeHttpUrl('vbscript:msgbox(1)'), false);

  assert.deepEqual(parseGithubRepoUrl('https://github.com/cold-owl/Nexwork'), {
    owner: 'cold-owl',
    repo: 'Nexwork',
    canonicalUrl: 'https://github.com/cold-owl/Nexwork',
  });
  assert.equal(parseGithubRepoUrl('http://github.com/cold-owl/Nexwork'), null);
  assert.equal(parseGithubRepoUrl('https://evil.com/cold-owl/Nexwork'), null);
  assert.equal(parseGithubRepoUrl('javascript:alert(1)'), null);
});
