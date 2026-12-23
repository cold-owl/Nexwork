import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import worker from './index.ts';
import { hashPassword, needsRehash, verifyPassword } from './crypto.ts';
import { resetRateLimiterForTests } from './rateLimit.ts';
import type { D1Database, D1PreparedStatement, D1Result, Env } from './types.ts';

const require = createRequire(import.meta.url);
// Loaded via require to keep compatibility with older @types/node declarations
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

class SqliteD1Adapter implements D1Database {
  public readonly raw: InstanceType<typeof DatabaseSync>;

  constructor() {
    this.raw = new DatabaseSync(':memory:');
    const migrationsDir = path.resolve(process.cwd(), 'database/migrations');
    const migration001 = fs.readFileSync(path.join(migrationsDir, '0001_initial_schema.sql'), 'utf8');
    const migration002 = fs.readFileSync(path.join(migrationsDir, '0002_schema_parity.sql'), 'utf8');
    const migration003 = fs.readFileSync(path.join(migrationsDir, '0003_schema_hardening.sql'), 'utf8');
    const migration004 = fs.readFileSync(path.join(migrationsDir, '0004_v1_completion.sql'), 'utf8');
    this.raw.exec(migration001);
    this.raw.exec(migration002);
    this.raw.exec(migration003);
    this.raw.exec(migration004);
  }

  prepare(query: string): D1PreparedStatement {
    return new SqliteD1Statement(this.raw, query, []);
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

  loadSeedTwice(): void {
    const seedSql = fs.readFileSync(path.resolve(process.cwd(), 'database/seed.sql'), 'utf8');
    this.raw.exec(seedSql);
    this.raw.exec(seedSql);
  }

  close(): void {
    this.raw.close();
  }
}

class SqliteD1Statement implements D1PreparedStatement {
  private readonly raw: InstanceType<typeof DatabaseSync>;
  private readonly query: string;
  private readonly params: unknown[];

  constructor(raw: InstanceType<typeof DatabaseSync>, query: string, params: unknown[]) {
    this.raw = raw;
    this.query = query;
    this.params = params;
  }

  bind(...values: unknown[]): D1PreparedStatement {
    return new SqliteD1Statement(this.raw, this.query, values);
  }

  async all<T = unknown>(): Promise<{ results: T[] }> {
    const rows = this.raw.prepare(this.query).all(...this.params);
    return { results: rows as T[] };
  }

  async first<T = unknown>(): Promise<T | null> {
    const row = this.raw.prepare(this.query).get(...this.params);
    return (row ?? null) as T | null;
  }

  async run(): Promise<{ success: boolean; meta: Record<string, unknown> }> {
    const info = this.raw.prepare(this.query).run(...this.params);
    return { success: true, meta: { changes: info.changes } };
  }
}

function createEnv(db: D1Database, overrides: Partial<Env> = {}): Env {
  return {
    DB: db,
    APP_NAME: 'Draftwork',
    ENVIRONMENT: 'test',
    ALLOWED_ORIGINS: 'https://ais-pre.example.run.app,http://localhost:3000',
    SESSION_TRANSPORT: 'bearer',
    COOKIE_SAME_SITE: 'none',
    ...overrides,
  };
}

async function callWorker(
  env: Env,
  pathname: string,
  init: {
    method?: string;
    body?: unknown;
    token?: string;
    origin?: string;
    cookie?: string;
    csrf?: string | null;
    ip?: string;
  } = {},
) {
  const headers = new Headers();
  if (init.body !== undefined) {
    headers.set('content-type', 'application/json');
  }
  if (init.token) {
    headers.set('authorization', `Bearer ${init.token}`);
  }
  if (init.origin) {
    headers.set('origin', init.origin);
  }
  if (init.cookie) {
    headers.set('cookie', init.cookie);
  }
  if (init.csrf !== null) {
    headers.set('x-requested-with', init.csrf ?? 'Draftwork');
  }
  if (init.ip) {
    headers.set('cf-connecting-ip', init.ip);
  }

  const req = new Request(`https://draftwork-api.example.workers.dev${pathname}`, {
    method: init.method ?? 'GET',
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const res = await worker.fetch(req, env);
  const text = await res.text();
  let json: Record<string, unknown> = {};
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = { text };
    }
  }
  return { status: res.status, headers: res.headers, json };
}

test('PBKDF2-SHA256 versioned hash verifies and rejects wrong passwords', async () => {
  const hash = await hashPassword('CorrectHorseBattery99!');
  assert.match(hash, /^pbkdf2-sha256\$100000\$/);
  assert.equal(await verifyPassword('CorrectHorseBattery99!', hash), true);
  assert.equal(await verifyPassword('WrongPassword', hash), false);
  assert.equal(await verifyPassword('CorrectHorseBattery99!', null), false);
  assert.equal(needsRehash(hash), false);
  assert.equal(needsRehash('pbkdf2-sha256$50000$abc$def'), true);
});

test('D1 migrations 0001-0003 and idempotent demo seed enforce schema, FKs, uniques, and triggers', () => {
  const db = new SqliteD1Adapter();
  try {
    db.loadSeedTwice();

    // Foreign key enforcement must be active
    const fkPragma = db.raw.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number };
    assert.equal(fkPragma.foreign_keys, 1);

    // Verify all 19 tables exist
    const expectedTables = [
      'users',
      'sessions',
      'projects',
      'project_skills',
      'project_members',
      'project_tasks',
      'task_comments',
      'project_milestones',
      'project_discussions',
      'discussion_comments',
      'community_posts',
      'contributions',
      'notifications',
      'bookmarks',
      'reports',
      'project_activity',
      'community_post_reactions',
      'community_post_comments',
      'password_reset_tokens',
    ].sort();
    const actualTables = db.raw
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC")
      .all()
      .map((r) => String(r.name));
    assert.deepEqual(actualTables, expectedTables);

    // Verify 0003 indexes exist
    const indexNames = new Set(
      db.raw
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'")
        .all()
        .map((r) => String(r.name)),
    );
    for (const requiredIdx of [
      'idx_project_tasks_creator',
      'idx_project_discussions_user',
      'idx_discussion_comments_user',
      'idx_community_posts_user',
      'idx_community_posts_project',
      'idx_community_post_comments_user',
      'idx_contributions_reviewer',
      'idx_bookmarks_project',
      'idx_project_activity_actor',
      'idx_reports_reporter',
      'idx_notifications_user_read',
      'idx_projects_public_category_activity',
      'idx_contributions_project_created',
      'idx_contributions_user_created',
      'idx_project_tasks_project_updated',
      'idx_project_tasks_assignee_updated',
    ]) {
      assert.ok(indexNames.has(requiredIdx), `Missing expected index: ${requiredIdx}`);
    }

    const usersCount = db.raw.prepare('SELECT COUNT(*) AS c FROM users WHERE is_demo = 1').get() as { c: number };
    const projectsCount = db.raw.prepare('SELECT COUNT(*) AS c FROM projects WHERE is_demo = 1').get() as { c: number };
    const skillsCount = db.raw.prepare('SELECT COUNT(*) AS c FROM project_skills WHERE is_demo = 1').get() as { c: number };
    const membersCount = db.raw.prepare('SELECT COUNT(*) AS c FROM project_members WHERE is_demo = 1').get() as { c: number };
    const tasksCount = db.raw.prepare('SELECT COUNT(*) AS c FROM project_tasks WHERE is_demo = 1').get() as { c: number };
    const milestonesCount = db.raw.prepare('SELECT COUNT(*) AS c FROM project_milestones WHERE is_demo = 1').get() as { c: number };
    const discussionsCount = db.raw.prepare('SELECT COUNT(*) AS c FROM project_discussions WHERE is_demo = 1').get() as { c: number };
    const discCommentsCount = db.raw.prepare('SELECT COUNT(*) AS c FROM discussion_comments WHERE is_demo = 1').get() as { c: number };
    const contributionsCount = db.raw.prepare('SELECT COUNT(*) AS c FROM contributions WHERE is_demo = 1').get() as { c: number };
    const postsCount = db.raw.prepare('SELECT COUNT(*) AS c FROM community_posts WHERE is_demo = 1').get() as { c: number };
    const reactionsCount = db.raw.prepare('SELECT COUNT(*) AS c FROM community_post_reactions WHERE is_demo = 1').get() as { c: number };
    const postCommentsCount = db.raw.prepare('SELECT COUNT(*) AS c FROM community_post_comments WHERE is_demo = 1').get() as { c: number };
    const activityCount = db.raw.prepare('SELECT COUNT(*) AS c FROM project_activity WHERE is_demo = 1').get() as { c: number };

    assert.equal(usersCount.c, 6);
    assert.equal(projectsCount.c, 6);
    assert.equal(skillsCount.c, 40);
    assert.equal(membersCount.c, 11);
    assert.equal(tasksCount.c, 9);
    assert.equal(milestonesCount.c, 6);
    assert.equal(discussionsCount.c, 3);
    assert.equal(discCommentsCount.c, 3);
    assert.equal(contributionsCount.c, 4);
    assert.equal(postsCount.c, 3);
    assert.equal(reactionsCount.c, 6);
    assert.equal(postCommentsCount.c, 1);
    assert.equal(activityCount.c, 5);

    // Foreign key constraint rejects orphan records
    assert.throws(() => {
      db.raw
        .prepare(
          `INSERT INTO project_tasks (id, project_id, creator_id, title, created_at, updated_at)
           VALUES ('bad-task', 'nonexistent-proj', 'u-elena', 'Orphan', '2026-12-18T00:00:00Z', '2026-12-18T00:00:00Z')`,
        )
        .run();
    });

    // Unique constraints (case-insensitive email/username/slug and composite keys)
    assert.throws(() => {
      db.raw
        .prepare(
          `INSERT INTO users (id, username, email, display_name, is_demo, created_at, updated_at)
           VALUES ('u-dup-email', 'unique-user-1', 'ELENA@EXAMPLE.INVALID', 'Dup', 0, '2026-12-18T00:00:00Z', '2026-12-18T00:00:00Z')`,
        )
        .run();
    });
    assert.throws(() => {
      db.raw
        .prepare(
          `INSERT INTO users (id, username, email, display_name, is_demo, created_at, updated_at)
           VALUES ('u-dup-name', 'ELENA-VANCE', 'unique1@example.org', 'Dup', 0, '2026-12-18T00:00:00Z', '2026-12-18T00:00:00Z')`,
        )
        .run();
    });
    assert.throws(() => {
      db.raw
        .prepare(
          `INSERT INTO projects (id, slug, owner_id, name, short_description, full_description, category, project_type, difficulty, last_activity_at, created_at, updated_at)
           VALUES ('p-dup', 'KESTREL-SPATIAL-ENGINE', 'u-elena', 'Dup', 'Short', 'Full', 'Systems', 'new_idea', 'beginner', '2026-12-18T00:00:00Z', '2026-12-18T00:00:00Z', '2026-12-18T00:00:00Z')`,
        )
        .run();
    });
    assert.throws(() => {
      db.raw
        .prepare(
          `INSERT INTO project_members (id, project_id, user_id, role, membership_status, joined_at)
           VALUES ('pm-dup', 'p-kestrel', 'u-elena', 'contributor', 'active', '2026-12-18T00:00:00Z')`,
        )
        .run();
    });
    assert.throws(() => {
      db.raw
        .prepare(
          `INSERT INTO bookmarks (id, user_id, project_id, created_at)
           VALUES ('bm-1', 'u-elena', 'p-kestrel', '2026-12-18T00:00:00Z')`,
        )
        .run();
      db.raw
        .prepare(
          `INSERT INTO bookmarks (id, user_id, project_id, created_at)
           VALUES ('bm-2', 'u-elena', 'p-kestrel', '2026-12-18T00:00:00Z')`,
        )
        .run();
    });
    assert.throws(() => {
      const existingReaction = db.raw
        .prepare('SELECT post_id, user_id FROM community_post_reactions LIMIT 1')
        .get() as { post_id: string; user_id: string };
      db.raw
        .prepare(
          `INSERT INTO community_post_reactions (id, post_id, user_id, is_demo, created_at)
           VALUES ('cpr-dup', ?, ?, 1, '2026-12-18T00:00:00Z')`,
        )
        .run(existingReaction.post_id, existingReaction.user_id);
    });

    // Demo accounts cannot be verified or assigned passwords
    assert.throws(() => {
      db.raw.prepare("UPDATE users SET email_verified_at = '2026-12-18T00:00:00Z' WHERE id = 'u-elena'").run();
    });
    assert.throws(() => {
      db.raw.prepare("UPDATE users SET password_hash = 'pbkdf2-sha256$100000$a$b' WHERE id = 'u-elena'").run();
    });
    // is_demo cannot be flipped on core or dependent tables (0002 + 0003)
    for (const table of [
      'users',
      'projects',
      'contributions',
      'community_posts',
      'project_skills',
      'project_members',
      'project_tasks',
      'project_milestones',
      'project_discussions',
      'discussion_comments',
      'project_activity',
      'community_post_reactions',
      'community_post_comments',
    ]) {
      assert.throws(
        () => {
          db.raw.prepare(`UPDATE ${table} SET is_demo = 0 WHERE rowid = (SELECT rowid FROM ${table} WHERE is_demo = 1 LIMIT 1)`).run();
        },
        `Expected is_demo immutability trigger to reject UPDATE on ${table}`,
      );
    }
    // Demo contribution cannot be inserted OR updated with verified status
    assert.throws(() => {
      db.raw
        .prepare(
          `INSERT INTO contributions (id, project_id, user_id, contribution_type, description, verification_status, is_demo, created_at)
           VALUES ('con-bad-demo-ins', 'p-kestrel', 'u-elena', 'testing', 'Fake verified demo', 'maintainer_approved', 1, '2026-12-18T00:00:00Z')`,
        )
        .run();
    });
    assert.throws(() => {
      db.raw
        .prepare(
          `INSERT INTO contributions (id, project_id, user_id, contribution_type, description, verification_status, is_demo, created_at)
           VALUES ('con-bad-demo-author', 'p-kestrel', 'u-elena', 'testing', 'Demo author spoof', 'automatically_verified', 0, '2026-12-18T00:00:00Z')`,
        )
        .run();
    });
    assert.throws(() => {
      db.raw.prepare("UPDATE contributions SET verification_status = 'maintainer_approved' WHERE id = 'con-1'").run();
    });
    // Self-approval blocked at DB layer
    assert.throws(() => {
      db.raw.prepare("UPDATE contributions SET reviewed_by_user_id = user_id WHERE id = 'con-1'").run();
    });
  } finally {
    db.close();
  }
});

test('Worker API covers auth, CORS, CSRF, sessions, projects, collaboration, community, search, and protected GitHub linking routes', async () => {
  resetRateLimiterForTests();
  const db = new SqliteD1Adapter();
  db.loadSeedTwice();
  const env = createEnv(db);

  try {
    // Health & config
    const health = await callWorker(env, '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.status, 'ok');
    assert.equal(health.json.runtime, 'cloudflare-workers');
    assert.equal((health.json.bindings as Record<string, unknown>).d1, true);
    assert.equal((health.json.bindings as Record<string, unknown>).r2, false);

    const integrations = await callWorker(env, '/api/config/integrations');
    assert.equal(integrations.status, 200);
    assert.equal(integrations.json.turnstileConfigured, false);
    assert.equal(integrations.json.githubOAuthConfigured, false);
    assert.equal(integrations.json.emailDeliveryConfigured, false);
    assert.equal(integrations.json.r2Configured, false);

    // CORS preflight allow & deny
    const allowedOrigin = 'https://ais-pre.example.run.app';
    const preflightOk = await callWorker(env, '/api/projects', { method: 'OPTIONS', origin: allowedOrigin });
    assert.equal(preflightOk.status, 204);
    assert.equal(preflightOk.headers.get('access-control-allow-origin'), allowedOrigin);
    assert.notEqual(preflightOk.headers.get('access-control-allow-origin'), '*');

    const preflightBad = await callWorker(env, '/api/projects', { method: 'OPTIONS', origin: 'https://evil.example' });
    assert.equal(preflightBad.status, 403);

    // GitHub linking endpoints require a signed-in user and a valid one-time OAuth state.
    const ghStatus = await callWorker(env, '/api/github/status');
    assert.equal(ghStatus.status, 401);
    const ghCallback = await callWorker(env, '/api/github/callback?code=abc');
    assert.equal(ghCallback.status, 400);

    // Demo login must fail
    const demoLogin = await callWorker(env, '/api/auth/login', {
      method: 'POST',
      origin: allowedOrigin,
      body: { email: 'elena@example.invalid', password: 'anything-at-all' },
      ip: '10.0.0.2',
    });
    assert.equal(demoLogin.status, 401);

    // Register two real users
    const regA = await callWorker(env, '/api/auth/register', {
      method: 'POST',
      origin: allowedOrigin,
      body: {
        displayName: 'Alice Builder',
        username: 'alice-builder',
        email: 'alice@example.org',
        password: 'StrongPassword123!',
        skills: ['TypeScript', 'SQLite'],
      },
      ip: '10.0.0.3',
    });
    assert.equal(regA.status, 201);
    const tokenA = regA.json.token as string;
    const alice = regA.json.user as { id: string; isDemo: boolean; emailVerified: boolean };
    assert.equal(alice.isDemo, false);
    assert.equal(alice.emailVerified, false);

    // Ensure session token is NOT stored raw in D1
    const rawSessionRow = db.raw
      .prepare('SELECT token_hash FROM sessions LIMIT 1')
      .get() as { token_hash: string };
    assert.notEqual(rawSessionRow.token_hash, tokenA);
    assert.equal(rawSessionRow.token_hash.length, 64);

    // Duplicate email rejected
    const dupReg = await callWorker(env, '/api/auth/register', {
      method: 'POST',
      origin: allowedOrigin,
      body: {
        displayName: 'Alice Two',
        username: 'alice-two',
        email: 'alice@example.org',
        password: 'StrongPassword123!',
        skills: [],
      },
      ip: '10.0.0.4',
    });
    assert.equal(dupReg.status, 409);

    const regB = await callWorker(env, '/api/auth/register', {
      method: 'POST',
      origin: allowedOrigin,
      body: {
        displayName: 'Bob Maintainer',
        username: 'bob-maint',
        email: 'bob@example.org',
        password: 'StrongPassword456!',
        skills: ['Rust', 'WebGPU'],
      },
      ip: '10.0.0.5',
    });
    assert.equal(regB.status, 201);
    const tokenB = regB.json.token as string;
    const bob = regB.json.user as { id: string };

    // GET /api/projects returns hydrated camelCase DTOs with demo counts
    const listRes = await callWorker(env, '/api/projects', { token: tokenA });
    assert.equal(listRes.status, 200);
    const projects = listRes.json.projects as Array<{
      slug: string;
      contributorCount: number;
      openTaskCount: number;
      technologies: string[];
      isDemo: boolean;
    }>;
    assert.equal(projects.length, 6);
    const kestrel = projects.find((p) => p.slug === 'kestrel-spatial-engine')!;
    assert.equal(kestrel.contributorCount, 3);
    assert.equal(kestrel.openTaskCount, 3);
    assert.ok(kestrel.technologies.includes('Rust'));
    assert.equal(kestrel.isDemo, true);

    // Create new idea project without GitHub repo
    const createdProjRes = await callWorker(env, '/api/projects', {
      method: 'POST',
      token: tokenA,
      origin: allowedOrigin,
      body: {
        name: 'Vector Tile Bench',
        shortDescription: 'Minimal benchmark harness comparing browser vector tile decoders.',
        fullDescription: 'Testing streaming decode memory and frame stability across modest hardware without vendor lock-in.',
        category: 'Developer tools',
        projectType: 'new_idea',
        difficulty: 'intermediate',
        technologies: ['TypeScript', 'WebGL'],
        requiredRoles: ['Benchmark Engineer'],
        collaboratorsSought: 3,
        beginnersWelcome: true,
        acceptingContributors: true,
        goals: ['Compare decoder frame times'],
        initialMilestoneTitle: 'Baseline harness',
        initialTaskTitle: 'Add fixture generator',
        gettingStarted: 'Open discussions to suggest tile corpora.',
        visibility: 'public',
        license: 'MIT',
        contributionGuidelines: 'Share reproducible hardware notes.',
        codeOfConduct: 'Keep feedback constructive.',
        isDraft: false,
      },
    });
    assert.equal(createdProjRes.status, 201);
    const proj = createdProjRes.json.project as { slug: string; isDemo: boolean; tasks: Array<{ id: string }> };
    assert.equal(proj.isDemo, false);
    assert.equal(proj.tasks.length, 1);

    // Unlisted project excluded from /api/projects listing
    const unlistedRes = await callWorker(env, '/api/projects', {
      method: 'POST',
      token: tokenA,
      origin: allowedOrigin,
      body: {
        name: 'Private Lab Notes',
        shortDescription: 'Unlisted research notes for internal experiment planning.',
        fullDescription: 'Should not appear in public project discovery listings or public search.',
        category: 'Research',
        projectType: 'new_idea',
        difficulty: 'beginner',
        technologies: ['Markdown'],
        requiredRoles: [],
        collaboratorsSought: 2,
        beginnersWelcome: true,
        acceptingContributors: true,
        goals: [],
        gettingStarted: '',
        visibility: 'unlisted',
        license: 'MIT',
        contributionGuidelines: '',
        codeOfConduct: '',
        isDraft: false,
      },
    });
    assert.equal(unlistedRes.status, 201);
    const listAfter = await callWorker(env, '/api/projects');
    assert.equal(
      (listAfter.json.projects as Array<{ slug: string }>).some((p) => p.slug === 'private-lab-notes'),
      false,
    );

    // Unlisted project must NOT leak on owner's public profile roles list
    const ownerProfileBefore = await callWorker(env, '/api/users/alice-builder');
    assert.equal(ownerProfileBefore.status, 200);
    assert.equal(
      (ownerProfileBefore.json.roles as Array<{ projectSlug: string }>).some((r) => r.projectSlug === 'private-lab-notes'),
      false,
    );

    // Draft project is visible only to owner (404 to non-owners, 200 to owner)
    const draftRes = await callWorker(env, '/api/projects', {
      method: 'POST',
      token: tokenA,
      origin: allowedOrigin,
      body: {
        name: 'Draft Engine Spec',
        shortDescription: 'Unpublished draft architecture note kept private until ready.',
        fullDescription: 'Testing draft access control across Worker project detail routes.',
        category: 'Developer tools',
        projectType: 'new_idea',
        difficulty: 'beginner',
        technologies: ['TypeScript'],
        requiredRoles: [],
        collaboratorsSought: 1,
        beginnersWelcome: true,
        acceptingContributors: true,
        goals: [],
        gettingStarted: '',
        visibility: 'public',
        license: 'MIT',
        contributionGuidelines: '',
        codeOfConduct: '',
        isDraft: true,
      },
    });
    assert.equal(draftRes.status, 201);
    const draftSlug = (draftRes.json.project as { slug: string }).slug;
    assert.equal((await callWorker(env, `/api/projects/${draftSlug}`, { token: tokenB })).status, 404);
    assert.equal((await callWorker(env, `/api/projects/${draftSlug}`, { token: tokenA })).status, 200);

    // Bookmark toggle
    const bmOn = await callWorker(env, `/api/projects/${proj.slug}/bookmark`, { method: 'POST', token: tokenB });
    assert.equal(bmOn.json.bookmarked, true);

    // Non-member cannot create tasks before joining
    const forbiddenTask = await callWorker(env, `/api/projects/${proj.slug}/tasks`, {
      method: 'POST',
      token: tokenB,
      body: { title: 'Unauthorized task', description: 'Should fail.', difficulty: 'beginner', priority: 'low', labels: [] },
    });
    assert.equal(forbiddenTask.status, 403);

    // Bob requests to join (idempotent duplicate returns pending without 500) -> Alice approves Bob
    const joinRes = await callWorker(env, `/api/projects/${proj.slug}/join`, { method: 'POST', token: tokenB });
    assert.equal(joinRes.status, 201);
    assert.equal(joinRes.json.status, 'pending');
    const joinDup = await callWorker(env, `/api/projects/${proj.slug}/join`, { method: 'POST', token: tokenB });
    assert.ok(joinDup.status === 200 || joinDup.status === 201 || joinDup.status === 409);

    const approveMember = await callWorker(env, `/api/projects/${proj.slug}/contributors/${bob.id}`, {
      method: 'PATCH',
      token: tokenA,
      body: { status: 'active' },
    });
    assert.equal(approveMember.status, 200);

    // Third user join request can be declined cleanly
    const regC = await callWorker(env, '/api/auth/register', {
      method: 'POST',
      origin: allowedOrigin,
      body: {
        displayName: 'Charlie Reviewer',
        username: 'charlie-rev',
        email: 'charlie@example.org',
        password: 'StrongPassword789!',
        skills: ['QA'],
      },
      ip: '10.0.0.6',
    });
    assert.equal(regC.status, 201);
    const tokenC = regC.json.token as string;
    const charlie = regC.json.user as { id: string };
    assert.equal((await callWorker(env, `/api/projects/${proj.slug}/join`, { method: 'POST', token: tokenC })).status, 201);
    const declineMember = await callWorker(env, `/api/projects/${proj.slug}/contributors/${charlie.id}`, {
      method: 'PATCH',
      token: tokenA,
      body: { status: 'declined' },
    });
    assert.equal(declineMember.status, 200);
    assert.equal((declineMember.json.member as { membershipStatus: string }).membershipStatus, 'declined');

    // Bob creates task & Alice assigns it to Bob & Bob moves it to in_progress
    const newTask = await callWorker(env, `/api/projects/${proj.slug}/tasks`, {
      method: 'POST',
      token: tokenB,
      body: { title: 'Add CSV summary export', description: 'Export median frame times.', difficulty: 'beginner', priority: 'low', labels: ['docs'] },
    });
    assert.equal(newTask.status, 201);
    const taskId = (newTask.json.task as { id: string }).id;

    const badAssignee = await callWorker(env, `/api/projects/${proj.slug}/tasks/${taskId}`, {
      method: 'PATCH',
      token: tokenA,
      body: { status: 'open', assignedUserId: 'does-not-exist' },
    });
    assert.equal(badAssignee.status, 400);

    const assignTask = await callWorker(env, `/api/projects/${proj.slug}/tasks/${taskId}`, {
      method: 'PATCH',
      token: tokenA,
      body: { status: 'open', assignedUserId: bob.id },
    });
    assert.equal(assignTask.status, 200);

    const moveTask = await callWorker(env, `/api/projects/${proj.slug}/tasks/${taskId}`, {
      method: 'PATCH',
      token: tokenB,
      body: { status: 'in_progress' },
    });
    assert.equal(moveTask.status, 200);

    // Discussion & comment
    const disc = await callWorker(env, `/api/projects/${proj.slug}/discussions`, {
      method: 'POST',
      token: tokenA,
      body: { title: 'Benchmark tile zoom levels', content: 'Should we include zoom 10 through 14 in the default suite?', kind: 'question' },
    });
    assert.equal(disc.status, 201);
    const discId = (disc.json.discussion as { id: string }).id;

    const discComment = await callWorker(env, `/api/projects/${proj.slug}/discussions/${discId}/comments`, {
      method: 'POST',
      token: tokenB,
      body: { content: 'Zoom 12 and 14 cover the heaviest geometry cases cleanly.' },
    });
    assert.equal(discComment.status, 201);

    // Real contribution: Bob submits -> Bob cannot self-approve -> Alice approves
    const contribB = await callWorker(env, `/api/projects/${proj.slug}/contributions`, {
      method: 'POST',
      token: tokenB,
      body: { contributionType: 'testing', description: 'Ran reproducible benchmark across two integrated GPUs.' },
    });
    assert.equal(contribB.status, 201);
    const contribBId = (contribB.json.contribution as { id: string; verificationStatus: string }).id;
    assert.equal((contribB.json.contribution as { verificationStatus: string }).verificationStatus, 'self_reported');

    const selfApprove = await callWorker(env, `/api/contributions/${contribBId}/approve`, {
      method: 'POST',
      token: tokenB,
      body: { projectSlug: proj.slug },
    });
    assert.equal(selfApprove.status, 403);

    const ownerApprove = await callWorker(env, `/api/contributions/${contribBId}/approve`, {
      method: 'POST',
      token: tokenA,
      body: { projectSlug: proj.slug },
    });
    assert.equal(ownerApprove.status, 200);
    assert.equal((ownerApprove.json.contribution as { verificationStatus: string }).verificationStatus, 'maintainer_approved');

    // Demo contribution approval strictly rejected even by admin
    db.raw.prepare("UPDATE users SET platform_role = 'admin' WHERE id = ?").run(alice.id);
    const demoApprove = await callWorker(env, '/api/contributions/con-1/approve', {
      method: 'POST',
      token: tokenA,
      body: { projectSlug: 'kestrel-spatial-engine' },
    });
    assert.equal(demoApprove.status, 403);

    // Community post, reaction toggle, comment
    const postRes = await callWorker(env, '/api/community', {
      method: 'POST',
      token: tokenA,
      body: { title: 'Starting vector tile benchmark notes', content: 'Sharing our initial benchmark goals and asking for tile corpus suggestions.', category: 'ideas' },
    });
    assert.equal(postRes.status, 201);
    const postId = (postRes.json.post as { id: string }).id;
    const react1 = await callWorker(env, `/api/community/${postId}/react`, { method: 'POST', token: tokenB });
    assert.equal((react1.json.post as { reactionsCount: number; viewerReacted: boolean }).reactionsCount, 1);
    assert.equal((react1.json.post as { viewerReacted: boolean }).viewerReacted, true);
    const react2 = await callWorker(env, `/api/community/${postId}/react`, { method: 'POST', token: tokenB });
    assert.equal((react2.json.post as { reactionsCount: number }).reactionsCount, 0);
    const cpComment = await callWorker(env, `/api/community/${postId}/comments`, {
      method: 'POST',
      token: tokenB,
      body: { content: 'Happy to contribute open sample tiles.' },
    });
    assert.equal(((cpComment.json.post as { comments: unknown[] }).comments).length, 1);

    // Real user can react to and comment on a seeded demo community post (is_demo stays 0 on real rows)
    const demoPostRow = db.raw
      .prepare('SELECT id FROM community_posts WHERE is_demo = 1 LIMIT 1')
      .get() as { id: string };
    const demoReact = await callWorker(env, `/api/community/${demoPostRow.id}/react`, { method: 'POST', token: tokenB });
    assert.equal(demoReact.status, 200);
    const realReactionRow = db.raw
      .prepare('SELECT is_demo FROM community_post_reactions WHERE post_id = ? AND user_id = ?')
      .get(demoPostRow.id, bob.id) as { is_demo: number };
    assert.equal(realReactionRow.is_demo, 0);

    // PATCH /api/users/me vs GET /api/users/:username
    const patchMe = await callWorker(env, '/api/users/me', {
      method: 'PATCH',
      token: tokenA,
      body: {
        displayName: 'Alice Updated',
        bio: 'Benchmarking vector decoders.',
        location: 'Oslo',
        availability: 'open',
        skills: ['TypeScript', 'WebGL'],
        interests: ['Graphics'],
      },
    });
    assert.equal(patchMe.status, 200);
    const getProfile = await callWorker(env, '/api/users/alice-builder');
    assert.equal(getProfile.status, 200);
    assert.equal((getProfile.json.user as { displayName: string }).displayName, 'Alice Updated');

    // Dashboard & Notifications
    const dash = await callWorker(env, '/api/dashboard', { token: tokenA });
    assert.equal(dash.status, 200);
    assert.equal((dash.json.createdProjects as unknown[]).length, 3);
    const notifs = await callWorker(env, '/api/notifications', { token: tokenB });
    const firstNotifId = (notifs.json.notifications as Array<{ id: string }>)[0].id;
    assert.equal((await callWorker(env, `/api/notifications/${firstNotifId}/read`, { method: 'POST', token: tokenB })).status, 200);
    assert.equal((await callWorker(env, '/api/notifications/read-all', { method: 'POST', token: tokenB })).status, 200);

    // Search escapes LIKE wildcards safely
    const wildcardSearch = await callWorker(env, '/api/search?q=%25%25%25');
    assert.equal(wildcardSearch.status, 200);
    assert.equal((wildcardSearch.json.projects as unknown[]).length, 0);
    const realSearch = await callWorker(env, '/api/search?q=kestrel');
    assert.equal((realSearch.json.projects as unknown[]).length, 1);

    // Logout revokes session
    await callWorker(env, '/api/auth/logout', { method: 'POST', token: tokenA });
    const afterLogout = await callWorker(env, '/api/auth/me', { token: tokenA });
    assert.equal(afterLogout.json.user, null);

    // Cookie transport mode sets HttpOnly; Secure; SameSite=None; Partitioned and enforces CSRF header
    const cookieEnv = createEnv(db, { SESSION_TRANSPORT: 'cookie', COOKIE_SAME_SITE: 'none' });
    const cookieLogin = await callWorker(cookieEnv, '/api/auth/login', {
      method: 'POST',
      origin: allowedOrigin,
      body: { email: 'bob@example.org', password: 'StrongPassword456!' },
      ip: '10.0.0.9',
    });
    assert.equal(cookieLogin.status, 200);
    assert.equal(cookieLogin.json.token, undefined);
    const setCookie = cookieLogin.headers.get('set-cookie') ?? '';
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /Secure/);
    assert.match(setCookie, /SameSite=None/);
    assert.match(setCookie, /Partitioned/);
    const cookiePair = setCookie.split(';')[0];

    const missingCsrf = await callWorker(cookieEnv, '/api/community', {
      method: 'POST',
      origin: allowedOrigin,
      cookie: cookiePair,
      csrf: null,
      body: { title: 'Blocked post', content: 'Should be rejected without CSRF header.', category: 'general' },
    });
    assert.equal(missingCsrf.status, 403);

    const cookieMe = await callWorker(cookieEnv, '/api/auth/me', { cookie: cookiePair });
    assert.equal((cookieMe.json.user as { username: string }).username, 'bob-maint');

    // Rate limiter triggers 429 on repeated auth attempts from same IP
    resetRateLimiterForTests();
    let lastStatus = 0;
    for (let i = 0; i < 16; i += 1) {
      const attempt = await callWorker(env, '/api/auth/forgot-password', {
        method: 'POST',
        body: { email: 'test@example.org' },
        ip: '203.0.113.7',
      });
      lastStatus = attempt.status;
    }
    assert.equal(lastStatus, 429);
  } finally {
    db.close();
  }
});

test('Worker API v1.0 covers lifecycle, privacy, collaboration, reports, and account management', async () => {
  resetRateLimiterForTests();
  const db = new SqliteD1Adapter();
  db.loadSeedTwice();
  const env = createEnv(db);
  const origin = 'https://ais-pre.example.run.app';

  try {
    const regOwner = await callWorker(env, '/api/auth/register', {
      method: 'POST',
      origin,
      ip: '10.1.0.1',
      body: {
        displayName: 'Owner One',
        username: 'owner-one',
        email: 'owner1@example.org',
        password: 'InitialPassword1!',
        skills: ['TypeScript'],
      },
    });
    assert.equal(regOwner.status, 201);
    const ownerToken1 = regOwner.json.token as string;
    const ownerId = (regOwner.json.user as { id: string }).id;

    // Create second session for owner
    const loginOwner2 = await callWorker(env, '/api/auth/login', {
      method: 'POST',
      origin,
      ip: '10.1.0.2',
      body: { email: 'owner1@example.org', password: 'InitialPassword1!' },
    });
    assert.equal(loginOwner2.status, 200);
    const ownerToken2 = loginOwner2.json.token as string;

    // Change password revokes other sessions while keeping current
    const badPw = await callWorker(env, '/api/auth/change-password', {
      method: 'POST',
      token: ownerToken1,
      ip: '10.1.0.3',
      body: { currentPassword: 'WrongPassword1!', newPassword: 'NewPassword22!' },
    });
    assert.equal(badPw.status, 401);

    const changePw = await callWorker(env, '/api/auth/change-password', {
      method: 'POST',
      token: ownerToken1,
      ip: '10.1.0.3',
      body: { currentPassword: 'InitialPassword1!', newPassword: 'NewPassword22!' },
    });
    assert.equal(changePw.status, 200);
    assert.equal((await callWorker(env, '/api/auth/me', { token: ownerToken2 })).json.user, null);
    assert.equal(((await callWorker(env, '/api/auth/me', { token: ownerToken1 })).json.user as { id: string }).id, ownerId);

    // Register collaborator + third user
    const regCollab = await callWorker(env, '/api/auth/register', {
      method: 'POST',
      origin,
      ip: '10.1.0.4',
      body: {
        displayName: 'Collab Two',
        username: 'collab-two',
        email: 'collab2@example.org',
        password: 'CollabPassword2!',
        skills: ['Docs'],
      },
    });
    const collabToken = regCollab.json.token as string;
    const collabId = (regCollab.json.user as { id: string }).id;

    const regGuest = await callWorker(env, '/api/auth/register', {
      method: 'POST',
      origin,
      ip: '10.1.0.5',
      body: {
        displayName: 'Guest Three',
        username: 'guest-three',
        email: 'guest3@example.org',
        password: 'GuestPassword3!',
        skills: ['Testing'],
      },
    });
    const guestToken = regGuest.json.token as string;
    const guestId = (regGuest.json.user as { id: string }).id;

    // Create project & edit it
    const createRes = await callWorker(env, '/api/projects', {
      method: 'POST',
      token: ownerToken1,
      body: {
        name: 'Mesh Protocol Notes',
        shortDescription: 'Open specification notes for local-first mesh sync.',
        fullDescription: 'Exploring deterministic CRDT conflict resolution without central coordination.',
        category: 'Developer tools',
        projectType: 'new_idea',
        difficulty: 'intermediate',
        technologies: ['Rust'],
        requiredRoles: ['Reviewer'],
        collaboratorsSought: 3,
        beginnersWelcome: true,
        acceptingContributors: true,
        goals: ['Draft initial spec'],
        gettingStarted: 'Read the open questions.',
        visibility: 'public',
        license: 'MIT',
        contributionGuidelines: '',
        codeOfConduct: '',
        isDraft: false,
      },
    });
    assert.equal(createRes.status, 201);
    const slug = (createRes.json.project as { slug: string }).slug;
    const projId = (createRes.json.project as { id: string }).id;

    const editProj = await callWorker(env, `/api/projects/${slug}`, {
      method: 'PATCH',
      token: ownerToken1,
      body: { repositoryUrl: 'https://github.com/example/mesh-notes', license: 'Apache-2.0' },
    });
    assert.equal(editProj.status, 200);
    assert.equal((editProj.json.project as { repositoryUrl: string }).repositoryUrl, 'https://github.com/example/mesh-notes');

    // Join request with note + withdraw
    const joinNote = await callWorker(env, `/api/projects/${slug}/join`, {
      method: 'POST',
      token: guestToken,
      body: { message: 'Interested in fuzzing the merge algorithm.', skills: 'Rust, fuzzing' },
    });
    assert.equal(joinNote.status, 201);
    const withdraw = await callWorker(env, `/api/projects/${slug}/join`, {
      method: 'DELETE',
      token: guestToken,
    });
    assert.equal(withdraw.status, 200);

    // Collab joins with note, owner approves & promotes to maintainer
    await callWorker(env, `/api/projects/${slug}/join`, {
      method: 'POST',
      token: collabToken,
      body: { message: 'Happy to help write spec examples.', skills: 'Technical writing' },
    });
    await callWorker(env, `/api/projects/${slug}/contributors/${collabId}`, {
      method: 'PATCH',
      token: ownerToken1,
      body: { status: 'active', role: 'maintainer' },
    });

    // Guest re-requests -> maintainer sees it in dashboard pendingRequests
    await callWorker(env, `/api/projects/${slug}/join`, {
      method: 'POST',
      token: guestToken,
      body: { message: 'Back to help review!', skills: 'QA' },
    });
    const collabDash = await callWorker(env, '/api/dashboard', { token: collabToken });
    assert.equal(collabDash.status, 200);
    assert.equal((collabDash.json.pendingRequests as Array<{ userId: string }>).some((r) => r.userId === guestId), true);

    // Milestone CRUD + task linked to milestone + task comment + task delete
    const msCreate = await callWorker(env, `/api/projects/${slug}/milestones`, {
      method: 'POST',
      token: ownerToken1,
      body: { title: 'Spec v0.1', description: 'Initial draft ready for review.', dueDate: '2027-02-01' },
    });
    assert.equal(msCreate.status, 201);
    const msId = (msCreate.json.milestone as { id: string }).id;
    const msPatch = await callWorker(env, `/api/projects/${slug}/milestones/${msId}`, {
      method: 'PATCH',
      token: collabToken,
      body: { status: 'in_progress' },
    });
    assert.equal(msPatch.status, 200);

    const taskCreate = await callWorker(env, `/api/projects/${slug}/tasks`, {
      method: 'POST',
      token: ownerToken1,
      body: { title: 'Write wire format doc', description: 'Document framing.', difficulty: 'beginner', priority: 'high', milestoneId: msId, labels: [] },
    });
    assert.equal(taskCreate.status, 201);
    const taskId = (taskCreate.json.task as { id: string }).id;

    const taskComment = await callWorker(env, `/api/projects/${slug}/tasks/${taskId}/comments`, {
      method: 'POST',
      token: collabToken,
      body: { content: 'Starting with section 2 packet framing.' },
    });
    assert.equal(taskComment.status, 201);

    const taskEdit = await callWorker(env, `/api/projects/${slug}/tasks/${taskId}`, {
      method: 'PATCH',
      token: ownerToken1,
      body: { title: 'Write wire format v1 doc', status: 'completed' },
    });
    assert.equal(taskEdit.status, 200);

    const projAfterTask = await callWorker(env, `/api/projects/${slug}`, { token: ownerToken1 });
    const foundTask = (projAfterTask.json.project as { tasks: Array<{ id: string; title: string; milestoneId: string; comments: unknown[] }> }).tasks.find((t) => t.id === taskId)!;
    assert.equal(foundTask.title, 'Write wire format v1 doc');
    assert.equal(foundTask.milestoneId, msId);
    assert.equal(foundTask.comments.length, 1);

    assert.equal((await callWorker(env, `/api/projects/${slug}/tasks/${taskId}`, { method: 'DELETE', token: ownerToken1 })).status, 200);
    assert.equal((await callWorker(env, `/api/projects/${slug}/milestones/${msId}`, { method: 'DELETE', token: ownerToken1 })).status, 200);

    // Discussion edit/delete & comment delete
    const discCreate = await callWorker(env, `/api/projects/${slug}/discussions`, {
      method: 'POST',
      token: collabToken,
      body: { title: 'State vector size', content: 'How should we compress sparse actor maps?', kind: 'question' },
    });
    const discId = (discCreate.json.discussion as { id: string }).id;
    assert.equal((await callWorker(env, `/api/projects/${slug}/discussions/${discId}`, { method: 'PATCH', token: collabToken, body: { title: 'Compact state vectors' } })).status, 200);
    const discReply = await callWorker(env, `/api/projects/${slug}/discussions/${discId}/comments`, {
      method: 'POST',
      token: ownerToken1,
      body: { content: 'Run-length encoding works well.' },
    });
    const replyId = (discReply.json.comment as { id: string }).id;
    assert.equal((await callWorker(env, `/api/projects/${slug}/discussions/${discId}/comments/${replyId}`, { method: 'DELETE', token: ownerToken1 })).status, 200);
    assert.equal((await callWorker(env, `/api/projects/${slug}/discussions/${discId}`, { method: 'DELETE', token: collabToken })).status, 200);

    // Contribution reject with note
    const contribRes = await callWorker(env, `/api/projects/${slug}/contributions`, {
      method: 'POST',
      token: collabToken,
      body: { contributionType: 'documentation', description: 'Drafted glossary terms.' },
    });
    const contribId = (contribRes.json.contribution as { id: string }).id;
    const rejectRes = await callWorker(env, `/api/contributions/${contribId}/review`, {
      method: 'POST',
      token: ownerToken1,
      body: { projectSlug: slug, decision: 'rejected', reviewNote: 'Needs citations for CRDT terms.' },
    });
    assert.equal(rejectRes.status, 200);
    assert.equal((rejectRes.json.contribution as { reviewStatus: string; reviewNote: string }).reviewStatus, 'rejected');

    // Community post linked to project -> edit -> report duplicate check -> archive privacy check
    const postRes = await callWorker(env, '/api/community', {
      method: 'POST',
      token: ownerToken1,
      body: { title: 'Mesh protocol notes live', content: 'Looking for early peer reviewers on framing.', category: 'show_and_tell', projectId: projId },
    });
    assert.equal(postRes.status, 201);
    const postId = (postRes.json.post as { id: string }).id;
    assert.equal((await callWorker(env, `/api/community/${postId}`, { method: 'PATCH', token: ownerToken1, body: { title: 'Mesh protocol v0.1 live' } })).status, 200);

    const searchCommunity = await callWorker(env, '/api/search?q=Mesh%20protocol');
    assert.equal((searchCommunity.json.communityPosts as unknown[]).length, 1);

    const rep1 = await callWorker(env, '/api/reports', {
      method: 'POST',
      token: guestToken,
      body: { targetType: 'post', targetId: postId, reason: 'Checking duplicate moderation report handling.' },
    });
    assert.equal(rep1.status, 201);
    const rep2 = await callWorker(env, '/api/reports', {
      method: 'POST',
      token: guestToken,
      body: { targetType: 'post', targetId: postId, reason: 'Checking duplicate moderation report handling.' },
    });
    assert.equal(rep2.status, 409);

    // Owner cannot be removed
    const remOwner = await callWorker(env, `/api/projects/${slug}/contributors/${ownerId}`, {
      method: 'DELETE',
      token: collabToken,
    });
    assert.equal(remOwner.status, 403);

    // Archive hides project from non-owners, search, public profile contributions, and community post link
    assert.equal((await callWorker(env, `/api/projects/${slug}/archive`, { method: 'POST', token: ownerToken1, body: { archived: true } })).status, 200);
    assert.equal((await callWorker(env, `/api/projects/${slug}`, { token: guestToken })).status, 404);
    assert.equal((await callWorker(env, `/api/projects/${slug}`, { token: ownerToken1 })).status, 200);
    const collabProfile = await callWorker(env, '/api/users/collab-two');
    assert.equal((collabProfile.json.contributions as Array<{ projectSlug: string }>).some((c) => c.projectSlug === slug), false);
    const commList = await callWorker(env, '/api/community');
    const linkedPost = (commList.json.posts as Array<{ id: string; projectSlug: string | null }>).find((p) => p.id === postId)!;
    assert.equal(linkedPost.projectSlug, null);

    // Delete community post
    assert.equal((await callWorker(env, `/api/community/${postId}`, { method: 'DELETE', token: ownerToken1 })).status, 200);

    // Remove collaborator cleanly
    assert.equal((await callWorker(env, `/api/projects/${slug}/contributors/${collabId}`, { method: 'DELETE', token: ownerToken1 })).status, 200);

    // Logout all revokes remaining sessions
    assert.equal((await callWorker(env, '/api/auth/logout-all', { method: 'POST', token: collabToken })).status, 200);
    assert.equal((await callWorker(env, '/api/auth/me', { token: collabToken })).json.user, null);

    // Deactivate account blocks login, session, and public profile
    const deactBad = await callWorker(env, '/api/auth/deactivate', {
      method: 'POST',
      token: guestToken,
      ip: '10.1.0.9',
      body: { password: 'WrongPassword!', confirmation: 'DEACTIVATE' },
    });
    assert.equal(deactBad.status, 401);
    const deactOk = await callWorker(env, '/api/auth/deactivate', {
      method: 'POST',
      token: guestToken,
      ip: '10.1.0.9',
      body: { password: 'GuestPassword3!', confirmation: 'DEACTIVATE' },
    });
    assert.equal(deactOk.status, 200);
    assert.equal((await callWorker(env, '/api/auth/me', { token: guestToken })).json.user, null);
    assert.equal((await callWorker(env, '/api/users/guest-three')).status, 404);
    assert.equal(
      (
        await callWorker(env, '/api/auth/login', {
          method: 'POST',
          origin,
          ip: '10.1.0.10',
          body: { email: 'guest3@example.org', password: 'GuestPassword3!' },
        })
      ).status,
      401,
    );
  } finally {
    db.close();
  }
});
