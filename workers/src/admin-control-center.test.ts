import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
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

function makeEnv(db: D1Database): Env {
  return {
    DB: db,
    APP_NAME: 'Draftwork',
    ENVIRONMENT: 'test',
    ALLOWED_ORIGINS: 'https://draftwork-ewr.pages.dev,http://localhost:3000',
    SESSION_TRANSPORT: 'dual',
    COOKIE_SAME_SITE: 'none',
    EMAIL_PROVIDER: 'gmail',
    EMAIL_FROM_ADDRESS: 'sender@example.com',
    EMAIL_FROM_NAME: 'Draftwork',
    GMAIL_CLIENT_ID: 'client-id-placeholder',
    GMAIL_CLIENT_SECRET: 'SUPER_SECRET_VALUE_MUST_NEVER_LEAK',
    GMAIL_REFRESH_TOKEN: 'SUPER_SECRET_REFRESH_TOKEN_MUST_NEVER_LEAK',
  };
}

async function call(
  env: Env,
  pathname: string,
  init: { method?: string; token?: string; body?: unknown } = {},
) {
  const headers = new Headers();
  if (init.body !== undefined) headers.set('content-type', 'application/json');
  if (init.token) headers.set('authorization', `Bearer ${init.token}`);
  const req = new Request(`https://draftwork-api.example.workers.dev${pathname}`, {
    method: init.method ?? 'GET',
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const res = await worker.fetch(req, env);
  const text = await res.text();
  return {
    status: res.status,
    text,
    json: text ? (JSON.parse(text) as Record<string, unknown>) : {},
  };
}

async function register(env: Env, username: string, email: string) {
  const res = await call(env, '/api/auth/register', {
    method: 'POST',
    body: {
      username,
      email,
      password: 'StrongPassword123!',
      displayName: username,
      skills: ['TypeScript'],
    },
  });
  assert.equal(res.status, 201);
  return {
    token: String(res.json.token),
    userId: String((res.json.user as { id: string }).id),
  };
}

test('Admin Control Center enforces RBAC, role guards, restrict/restore, notices CRUD, health, and zero secret leaks', async () => {
  const db = new FullSqliteD1();
  const env = makeEnv(db);
  try {
    const member = await register(env, 'member-acc', 'member-acc@example.com');
    const mod = await register(env, 'mod-acc', 'mod-acc@example.com');
    const admin = await register(env, 'admin-acc', 'admin-acc@example.com');
    db.raw.prepare("UPDATE users SET platform_role = 'moderator' WHERE id = ?").run(mod.userId);
    db.raw.prepare("UPDATE users SET platform_role = 'admin' WHERE id = ?").run(admin.userId);

    // 1. Unauthenticated / non-privileged blocked
    assert.equal((await call(env, '/api/admin/overview')).status, 401);
    assert.equal((await call(env, '/api/admin/overview', { token: member.token })).status, 403);
    assert.equal((await call(env, '/api/admin/email-status', { token: member.token })).status, 403);
    assert.equal((await call(env, '/api/admin/system-health', { token: member.token })).status, 403);
    assert.equal((await call(env, '/api/admin/security-events', { token: member.token })).status, 403);
    assert.equal((await call(env, `/api/admin/users/${member.userId}/role`, { method: 'PATCH', token: mod.token, body: { role: 'admin' } })).status, 403);

    // 2. Admin overview returns full cross-platform breakdowns
    const ov = await call(env, '/api/admin/overview', { token: admin.token });
    assert.equal(ov.status, 200);
    assert.ok((ov.json.totals as { users: number }).users >= 3);
    assert.ok(ov.json.network);
    assert.ok(ov.json.marketplace);
    assert.ok(ov.json.roleBreakdown);

    // 3. Users search & pagination
    const search = await call(env, '/api/admin/users?q=member-acc&limit=10', { token: mod.token });
    assert.equal(search.status, 200);
    assert.equal((search.json.users as Array<{ username: string }>).length, 1);

    // 4. Role update + self-demotion guard
    const selfDemote = await call(env, `/api/admin/users/${admin.userId}/role`, {
      method: 'PATCH',
      token: admin.token,
      body: { role: 'user' },
    });
    assert.equal(selfDemote.status, 400);

    const promote = await call(env, `/api/admin/users/${member.userId}/role`, {
      method: 'PATCH',
      token: admin.token,
      body: { role: 'moderator' },
    });
    assert.equal(promote.status, 200);
    assert.equal(promote.json.role, 'moderator');

    // 5. Restrict & restore account
    const selfRestrict = await call(env, `/api/admin/users/${admin.userId}/restrict`, {
      method: 'POST',
      token: admin.token,
      body: { reason: 'Should not be allowed to self restrict' },
    });
    assert.equal(selfRestrict.status, 400);

    const rst = await call(env, `/api/admin/users/${member.userId}/restrict`, {
      method: 'POST',
      token: admin.token,
      body: { reason: 'Temporarily paused for review', restrictionType: 'posting_paused' },
    });
    assert.equal(rst.status, 201);

    const restore = await call(env, `/api/admin/users/${member.userId}/restore`, {
      method: 'POST',
      token: admin.token,
    });
    assert.equal(restore.status, 200);
    assert.equal(restore.json.restoredCount, 1);

    // 6. Notices CRUD + public /api/notices/active
    const createNotice = await call(env, '/api/admin/notices', {
      method: 'POST',
      token: admin.token,
      body: { title: 'Scheduled Maintenance', body: 'Brief read-only window tonight.', severity: 'maintenance' },
    });
    assert.equal(createNotice.status, 201);
    const noticeId = String((createNotice.json.notice as { id: string }).id);

    const active = await call(env, '/api/notices/active');
    assert.equal(active.status, 200);
    assert.ok((active.json.notices as Array<{ id: string }>).some((n) => n.id === noticeId));

    const archive = await call(env, `/api/admin/notices/${noticeId}`, {
      method: 'PATCH',
      token: admin.token,
      body: { isActive: false },
    });
    assert.equal(archive.status, 200);
    assert.equal((archive.json.notice as { isActive: boolean }).isActive, false);

    const del = await call(env, `/api/admin/notices/${noticeId}`, {
      method: 'DELETE',
      token: admin.token,
    });
    assert.equal(del.status, 200);

    // 7. Email status NEVER leaks client secrets or refresh tokens
    const emailRes = await call(env, '/api/admin/email-status', { token: admin.token });
    assert.equal(emailRes.status, 200);
    assert.equal(emailRes.json.provider, 'gmail');
    assert.equal(emailRes.json.oauthClientConfigured, true);
    assert.equal(emailRes.json.refreshTokenConfigured, true);
    assert.ok(!emailRes.text.includes('SUPER_SECRET_VALUE_MUST_NEVER_LEAK'));
    assert.ok(!emailRes.text.includes('SUPER_SECRET_REFRESH_TOKEN_MUST_NEVER_LEAK'));

    // 8. System health, security events, and webhook history
    const sysHealth = await call(env, '/api/admin/system-health', { token: admin.token });
    assert.equal(sysHealth.status, 200);
    assert.equal(sysHealth.json.status, 'healthy');
    assert.equal(sysHealth.json.sessionTransport, 'dual');

    const secEvents = await call(env, '/api/admin/security-events', { token: admin.token });
    assert.equal(secEvents.status, 200);
    assert.ok((secEvents.json.events as unknown[]).length >= 3);

    const wh = await call(env, '/api/admin/webhooks/history', { token: admin.token });
    assert.equal(wh.status, 200);
    assert.deepEqual(wh.json.deliveries, []);
  } finally {
    db.close();
  }
});
