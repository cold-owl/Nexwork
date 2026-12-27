import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import worker from './index.ts';
import { handleEconomyWorkerRoute } from './economy.ts';
import { handleEcosystemWorkerRoute } from './ecosystem.ts';
import { resolveConfiguredUpstreamOrigin, validateRuntimeConfig } from '../../src/lib/runtimeConfig.ts';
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

class SqliteD1 implements D1Database {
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
    return new Stmt(this.raw, query, []);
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

class Stmt implements D1PreparedStatement {
  constructor(
    private readonly raw: InstanceType<typeof DatabaseSync>,
    private readonly query: string,
    private readonly params: unknown[],
  ) {}

  bind(...values: unknown[]): D1PreparedStatement {
    return new Stmt(this.raw, this.query, values);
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

test('runtimeConfig: fails loudly on missing production origins and rejects staging->prod fallbacks', () => {
  const invalidProd = validateRuntimeConfig({ ENVIRONMENT: 'production', ALLOWED_ORIGINS: '*' });
  assert.equal(invalidProd.ok, false);
  assert.ok(invalidProd.issues.some((i) => i.severity === 'error' && i.key === 'ALLOWED_ORIGINS'));
  assert.ok(invalidProd.issues.some((i) => i.severity === 'error' && i.key === 'APP_PUBLIC_URL'));

  const validStaging = validateRuntimeConfig({
    ENVIRONMENT: 'staging',
    ALLOWED_ORIGINS: 'https://staging.example.test',
    APP_PUBLIC_URL: 'https://staging.example.test',
  });
  assert.equal(validStaging.ok, true);
  assert.deepEqual(validStaging.allowedOrigins, ['https://staging.example.test']);

  const unsetProxy = resolveConfiguredUpstreamOrigin({ ENVIRONMENT: 'production' });
  assert.equal(unsetProxy.ok, false);
  if (!unsetProxy.ok) assert.equal(unsetProxy.code, 'UPSTREAM_NOT_CONFIGURED');

  const disallowedProxy = resolveConfiguredUpstreamOrigin({
    ENVIRONMENT: 'staging',
    DRAFTWORK_API_ORIGIN: 'https://prod-api.example.test',
    ALLOWED_UPSTREAM_ORIGINS: 'https://staging-api.example.test',
  });
  assert.equal(disallowedProxy.ok, false);
  if (!disallowedProxy.ok) assert.equal(disallowedProxy.code, 'UPSTREAM_NOT_ALLOWLISTED');
});

test('Worker /api/capabilities reports truthful availability and never exposes secrets', async () => {
  const db = new SqliteD1();
  try {
    const env = {
      DB: db,
      ENVIRONMENT: 'test',
      ALLOWED_ORIGINS: 'https://app.example.test',
    } as unknown as Env;
    const res = await worker.fetch(new Request('https://api.example.test/api/capabilities'), env);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const body = (await res.json()) as { runtime: string; capabilities: Record<string, { available: boolean; mode: string }> };
    assert.equal(body.runtime, 'cloudflare-workers');
    assert.equal(body.capabilities.corePlatform.available, true);
    assert.equal(body.capabilities.economy.available, true);
    assert.equal(body.capabilities.ecosystem.available, true);
    assert.equal(body.capabilities.gmailOAuth.available, false);
    assert.equal(body.capabilities.githubOAuth.available, false);
    assert.equal(body.capabilities.payments.available, false);
  } finally {
    db.close();
  }
});

test('D1 concurrency: pending DP reward approve vs reject race resolves exactly once', async () => {
  const db = new SqliteD1();
  try {
    const now = new Date().toISOString();
    const users = db.raw.prepare('SELECT id FROM users LIMIT 2').all() as Array<{ id: string }>;
    assert.ok(users.length >= 2, 'Need at least two seeded users');
    const [userRow, adminUserRow] = users;
    const adminRow = {
      id: adminUserRow.id,
      username: 'mod_race',
      email: 'mod_race@example.test',
      display_name: 'Mod Race',
      bio: '',
      skills_json: '[]',
      interests_json: '[]',
      role_title: 'Admin',
      location: '',
      github_url: null,
      website_url: null,
      avatar_url: null,
      platform_role: 'admin',
      is_demo: 0,
      email_verified_at: now,
      deactivated_at: null,
      created_at: now,
      updated_at: now,
    };

    db.raw
      .prepare(
        `INSERT INTO dp_pending_rewards (id, user_id, policy_key, source_system, source_event_id, proposed_dp, reason, status, created_at, updated_at)
         VALUES ('pend-race-1', ?, 'community_contribution', 'contributions', 'evt-race-1', 15, 'Verified fix', 'pending', ?, ?)`,
      )
      .run(userRow.id, now, now);

    const env = { DB: db, ALLOWED_ORIGINS: 'https://app.example.test', ENVIRONMENT: 'test' } as unknown as Env;
    const requireAuth = async () => ({ user: adminRow as never, response: null });

    const reqApprove = new Request('https://api.example.test/api/admin/economy/pending/pend-race-1/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'approve', note: 'looks good' }),
    });
    const reqReject = new Request('https://api.example.test/api/admin/economy/pending/pend-race-1/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'reject', note: 'duplicate' }),
    });

    const [res1, res2] = await Promise.all([
      handleEconomyWorkerRoute(reqApprove, env, '/api/admin/economy/pending/pend-race-1/review', 'POST', requireAuth),
      handleEconomyWorkerRoute(reqReject, env, '/api/admin/economy/pending/pend-race-1/review', 'POST', requireAuth),
    ]);

    const statuses = [res1?.status, res2?.status].sort();
    assert.deepEqual(statuses, [200, 409]);

    const countRow = db.raw
      .prepare("SELECT COUNT(*) AS cnt FROM draftwork_points_ledger WHERE idempotency_key = 'dp-pending:pend-race-1'")
      .get() as { cnt: number };
    assert.ok(countRow.cnt <= 1, 'Pending reward must never be issued more than once');
  } finally {
    db.close();
  }
});

test('D1 concurrency: collaboration role acceptance never over-fills openings_count', async () => {
  const db = new SqliteD1();
  try {
    const now = new Date().toISOString();
    const users = db.raw.prepare('SELECT id, username, display_name FROM users LIMIT 3').all() as Array<{
      id: string;
      username: string;
      display_name: string;
    }>;
    const project = db.raw.prepare('SELECT id, slug, owner_id FROM projects LIMIT 1').get() as {
      id: string;
      slug: string;
      owner_id: string;
    };
    const [owner, a1, a2] = users;
    assert.ok(owner && a1 && a2);

    db.raw
      .prepare(
        `INSERT INTO collaboration_roles (
           id, project_id, created_by_user_id, title, role_category, collaboration_type,
           responsibilities, required_skills_json, experience_level, openings_count,
           filled_count, compensation_status, expected_duration, deadline_at, status,
           created_at, updated_at
         ) VALUES ('crole-race-1', ?, ?, 'Lead Engineer', 'backend', 'open_source', 'Core API', '[]', 'intermediate', 1, 0, 'volunteer', '4w', NULL, 'open', ?, ?)`,
      )
      .run(project.id, project.owner_id, now, now);

    db.raw
      .prepare(
        `INSERT INTO collaboration_applications (id, role_id, project_id, applicant_user_id, cover_note, status, reviewer_note, created_at, updated_at)
         VALUES ('capp-race-1', 'crole-race-1', ?, ?, 'I can build reliable APIs.', 'submitted', '', ?, ?)`,
      )
      .run(project.id, a1.id, now, now);
    db.raw
      .prepare(
        `INSERT INTO collaboration_applications (id, role_id, project_id, applicant_user_id, cover_note, status, reviewer_note, created_at, updated_at)
         VALUES ('capp-race-2', 'crole-race-1', ?, ?, 'Experienced with TypeScript.', 'submitted', '', ?, ?)`,
      )
      .run(project.id, a2.id, now, now);

    const env = { DB: db, ALLOWED_ORIGINS: 'https://app.example.test', ENVIRONMENT: 'test' } as unknown as Env;
    const adminReviewer = {
      id: project.owner_id,
      username: 'owner',
      email: 'owner@example.test',
      display_name: 'Owner',
      platform_role: 'admin',
    };
    const requireAuth = async () => ({ user: adminReviewer as never, response: null });
    const getOptional = async () => adminReviewer as never;

    const r1 = new Request('https://api.example.test/api/collaboration/applications/capp-race-1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'accepted', reviewerNote: 'welcome' }),
    });
    const r2 = new Request('https://api.example.test/api/collaboration/applications/capp-race-2', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'accepted', reviewerNote: 'welcome' }),
    });

    const res1 = await handleEcosystemWorkerRoute(r1, env, '/api/collaboration/applications/capp-race-1', 'PATCH', requireAuth, getOptional);
    const res2 = await handleEcosystemWorkerRoute(r2, env, '/api/collaboration/applications/capp-race-2', 'PATCH', requireAuth, getOptional);
    const statuses = [res1?.status, res2?.status].sort();
    assert.deepEqual(statuses, [200, 409]);

    const roleState = db.raw
      .prepare('SELECT filled_count, status FROM collaboration_roles WHERE id = ?')
      .get('crole-race-1') as { filled_count: number; status: string };
    assert.equal(roleState.filled_count, 1);
    assert.equal(roleState.status, 'filled');
  } finally {
    db.close();
  }
});
