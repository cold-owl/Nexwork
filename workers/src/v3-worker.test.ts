import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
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

class BaselineSqliteD1 implements D1Database {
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

function makeEnv(db: D1Database): Env {
  return {
    DB: db,
    APP_NAME: 'Draftwork',
    ENVIRONMENT: 'test',
    ALLOWED_ORIGINS: 'https://draftwork-ewr.pages.dev,http://localhost:3000',
    SESSION_TRANSPORT: 'bearer',
    COOKIE_SAME_SITE: 'none',
  };
}

async function call(
  env: Env,
  pathname: string,
  init: { method?: string; token?: string; body?: unknown; origin?: string; requestId?: string } = {}
) {
  const headers = new Headers();
  if (init.body !== undefined) headers.set('content-type', 'application/json');
  if (init.token) headers.set('authorization', `Bearer ${init.token}`);
  if (init.origin) headers.set('origin', init.origin);
  if (init.requestId) headers.set('x-request-id', init.requestId);
  const req = new Request(`https://draftwork-api.example.workers.dev${pathname}`, {
    method: init.method ?? 'GET',
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const res = await worker.fetch(req, env);
  const text = await res.text();
  return {
    status: res.status,
    headers: res.headers,
    json: text ? (JSON.parse(text) as Record<string, unknown>) : {},
  };
}

test('Worker v3 parity: X-Request-Id, CORS expose, 401/403 before 501, real baseline D1 counts, honest AI configuration gate', async () => {
  const db = new BaselineSqliteD1();
  const env = makeEnv(db);

  try {
    // 1. X-Request-Id generated & propagated, exposed via CORS
    const health = await call(env, '/api/health', { origin: 'https://draftwork-ewr.pages.dev' });
    assert.equal(health.status, 200);
    assert.ok(health.headers.get('x-request-id'));
    assert.match(health.headers.get('access-control-expose-headers') ?? '', /X-Request-Id/i);

    const echoed = await call(env, '/api/health', { requestId: 'req-trace-12345' });
    assert.equal(echoed.headers.get('x-request-id'), 'req-trace-12345');

    // 2. Register normal user and admin user in isolated test D1
    const regUser = await call(env, '/api/auth/register', {
      method: 'POST',
      body: {
        username: 'worker-user',
        email: 'wuser@example.com',
        password: 'StrongPassword123!',
        displayName: 'Worker User',
        skills: ['TypeScript'],
      },
    });
    assert.equal(regUser.status, 201);
    const userToken = String(regUser.json.token);

    const regAdmin = await call(env, '/api/auth/register', {
      method: 'POST',
      body: {
        username: 'worker-admin',
        email: 'wadmin@example.com',
        password: 'StrongPassword123!',
        displayName: 'Worker Admin',
        skills: ['Operations'],
      },
    });
    assert.equal(regAdmin.status, 201);
    const adminToken = String(regAdmin.json.token);
    db.raw.prepare("UPDATE users SET platform_role = 'admin' WHERE username = 'worker-admin'").run();

    // 3. Private / mutating pending routes enforce 401 before 501 migration_pending
    assert.equal((await call(env, '/api/api-keys')).status, 401);
    assert.equal((await call(env, '/api/organizations', { method: 'POST', body: { name: 'Lab' } })).status, 401);
    assert.equal((await call(env, '/api/admin/users')).status, 401);
    assert.equal((await call(env, '/api/admin/users', { token: userToken })).status, 403);

    // 4. Admin overview returns real baseline D1 maturity & verification counts (not hardcoded zeros)
    assert.equal((await call(env, '/api/admin/overview')).status, 401);
    assert.equal((await call(env, '/api/admin/overview', { token: userToken })).status, 403);
    const overview = await call(env, '/api/admin/overview', { token: adminToken });
    assert.equal(overview.status, 200);
    const mat = overview.json.maturityBreakdown as { idea: number; active: number; established: number };
    const ver = overview.json.verificationBreakdown as { selfReported: number };
    assert.equal(mat.idea + mat.active + mat.established, 6);
    assert.ok(ver.selfReported >= 4);

    // 5. Honest AI unconfigured state returns 501
    const aiExec = await call(env, '/api/ai/execute', {
      method: 'POST',
      token: userToken,
      body: { taskId: 'idea_refinement', prompt: 'Improve this project idea and identify its main risks.' },
    });
    assert.equal(aiExec.status, 503);
    assert.match(String(aiExec.json.error), /No AI provider is selected|AI provider is not configured/i);
  } finally {
    db.close();
  }
});


test('Worker account personalization is authenticated, D1-persistent, sanitized, and isolated per user', async () => {
  const db = new BaselineSqliteD1();
  const env = makeEnv(db);
  try {
    db.raw.exec(fs.readFileSync(
      path.resolve(process.cwd(), 'database/migrations/0033_user_personalization.sql'),
      'utf8',
    ));

    const register = async (username: string) => call(env, '/api/auth/register', {
      method: 'POST',
      body: {
        username,
        email: `${username}@example.test`,
        password: 'StrongPassword123!',
        displayName: username,
        skills: ['TypeScript'],
      },
    });
    const first = await register('personalize-one');
    const second = await register('personalize-two');
    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    const firstToken = String(first.json.token);
    const secondToken = String(second.json.token);

    const unauthorized = await call(env, '/api/users/me/personalization');
    assert.equal(unauthorized.status, 401);

    const patch = await call(env, '/api/users/me/personalization', {
      method: 'PATCH',
      token: firstToken,
      body: {
        favoriteRoomIds: ['cn-arrival-atrium'],
        presenceVisibility: 'invisible',
        availability: 'busy',
        statusMessage: 'Focused work',
        reducedMotionOverride: 'reduced',
        ignoredServerField: 'must-not-persist',
      },
    });
    assert.equal(patch.status, 200);
    const stored = patch.json.preferences as Record<string, unknown>;
    assert.deepEqual(stored.favoriteRoomIds, ['cn-arrival-atrium']);
    assert.equal(stored.presenceVisibility, 'invisible');
    assert.equal(stored.availability, 'busy');
    assert.equal(stored.statusMessage, 'Focused work');
    assert.equal(stored.reducedMotionOverride, 'reduced');
    assert.equal('ignoredServerField' in stored, false);

    // Partial updates merge with stored preferences; concurrent tabs must not
    // overwrite unrelated keys when their writes arrive at the same time.
    const [secondPatch, concurrentAvailability, concurrentStatus] = await Promise.all([
      call(env, '/api/users/me/personalization', {
        method: 'PATCH',
        token: firstToken,
        body: { interfaceDensity: 'compact' },
      }),
      call(env, '/api/users/me/personalization', {
        method: 'PATCH',
        token: firstToken,
        body: { preferredLayout: 'focus' },
      }),
      call(env, '/api/users/me/personalization', {
        method: 'PATCH',
        token: firstToken,
        body: { statusMessage: 'Updated from another tab' },
      }),
    ]);
    assert.equal(secondPatch.status, 200);
    assert.equal(concurrentAvailability.status, 200);
    assert.equal(concurrentStatus.status, 200);
    const firstRead = await call(env, '/api/users/me/personalization', { token: firstToken });
    assert.equal(firstRead.status, 200);
    const firstPrefs = firstRead.json.preferences as Record<string, unknown>;
    assert.deepEqual(firstPrefs.favoriteRoomIds, ['cn-arrival-atrium']);
    assert.equal(firstPrefs.interfaceDensity, 'compact');
    assert.equal(firstPrefs.preferredLayout, 'focus');
    assert.equal(firstPrefs.statusMessage, 'Updated from another tab');

    const secondRead = await call(env, '/api/users/me/personalization', { token: secondToken });
    assert.equal(secondRead.status, 200);
    const secondPrefs = secondRead.json.preferences as Record<string, unknown>;
    assert.deepEqual(secondPrefs.favoriteRoomIds, []);
    assert.equal(secondPrefs.presenceVisibility, 'everyone');

    // Persist a preference for account two; account one must not see or delete it.
    const secondUserPatch = await call(env, '/api/users/me/personalization', {
      method: 'PATCH',
      token: secondToken,
      body: { availability: 'focusing' },
    });
    assert.equal(secondUserPatch.status, 200);

    const invalid = await call(env, '/api/users/me/personalization', {
      method: 'PATCH',
      token: firstToken,
      body: ['not', 'an', 'object'],
    });
    assert.equal(invalid.status, 400);

    const reset = await call(env, '/api/users/me/personalization', {
      method: 'DELETE',
      token: firstToken,
    });
    assert.equal(reset.status, 200);
    assert.deepEqual((reset.json.preferences as Record<string, unknown>).favoriteRoomIds, []);
    const secondAfterReset = await call(env, '/api/users/me/personalization', { token: secondToken });
    assert.deepEqual((secondAfterReset.json.preferences as Record<string, unknown>).favoriteRoomIds, []);
    assert.equal(
      Number(db.raw.prepare('SELECT COUNT(*) AS count FROM user_personalization').get()?.count),
      1,
      "Only the second user's preference record should remain after resetting the first user",
    );
  } finally {
    db.close();
  }
});
