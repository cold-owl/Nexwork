import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { handleV6WorkerRoute } from './v6.ts';
import { handleV7GamingWorkerRoute } from './v7Gaming.ts';
import { handleV8NysorLobbyWorkerRoute } from './v8NysorLobby.ts';
import type { D1Database, D1PreparedStatement, Env } from './types.ts';
import type { UserRow } from './mappers.ts';

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'database', 'migrations');
const ALL_MIGRATIONS = fs
  .readdirSync(MIGRATIONS_DIR)
  .filter((f) => /^\d{4}_.+\.sql$/.test(f))
  .sort();

function createSqliteD1(migrations: string[]): { db: DatabaseSync; d1: D1Database } {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  for (const file of migrations) {
    db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'));
  }

  const makeStmt = (sql: string, bound: unknown[] = []): D1PreparedStatement => ({
    bind(...values: unknown[]) {
      return makeStmt(sql, values);
    },
    async all<T = unknown>() {
      const stmt = db.prepare(sql);
      const rows = stmt.all(...(bound as never[])) as T[];
      return { results: rows };
    },
    async first<T = unknown>() {
      const stmt = db.prepare(sql);
      const row = stmt.get(...(bound as never[])) as T | undefined;
      return row ?? null;
    },
    async run() {
      const stmt = db.prepare(sql);
      const info = stmt.run(...(bound as never[]));
      return { success: true, meta: { changes: Number(info.changes ?? 0) } };
    },
  });

  const d1: D1Database = {
    prepare(query: string) {
      return makeStmt(query);
    },
    async batch(statements: D1PreparedStatement[]) {
      const out = [];
      for (const s of statements) {
        const res = await s.run();
        out.push({ results: [], success: res.success, meta: res.meta });
      }
      return out;
    },
  };

  return { db, d1 };
}

function makeAuth(user: Partial<UserRow> | null) {
  return async () => {
    if (!user) {
      return { user: null, response: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }) };
    }
    return {
      user: {
        id: user.id ?? 'u1',
        username: user.username ?? 'user1',
        display_name: user.display_name ?? 'User One',
        platform_role: user.platform_role ?? 'user',
      } as UserRow,
      response: null,
    };
  };
}

function jsonReq(urlPath: string, method = 'GET', body?: unknown): Request {
  return new Request(`https://api.example.com${urlPath}`, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

test('Workers gracefully return 401/403 then 501 migration_pending on baseline-only D1 (0001–0004)', async () => {
  const { db, d1 } = createSqliteD1(ALL_MIGRATIONS.slice(0, 4));
  const env = { DB: d1, ALLOWED_ORIGINS: 'http://localhost:3000' } as unknown as Env;
  const alice = makeAuth({ id: 'u-alice', username: 'alice', display_name: 'Alice', platform_role: 'user' });
  const unauth = makeAuth(null);

  assert.equal((await handleV6WorkerRoute(jsonReq('/api/credits/ledger'), env, '/api/credits/ledger', 'GET', unauth))?.status, 401);
  assert.equal((await handleV6WorkerRoute(jsonReq('/api/credits/ledger'), env, '/api/credits/ledger', 'GET', alice))?.status, 501);
  assert.equal((await handleV7GamingWorkerRoute(jsonReq('/api/gaming/missions'), env, '/api/gaming/missions', 'GET', unauth))?.status, 501);
  assert.equal((await handleV8NysorLobbyWorkerRoute(jsonReq('/api/nysor/lobby/quests'), env, '/api/nysor/lobby/quests', 'GET', unauth))?.status, 501);
  assert.equal((await handleV8NysorLobbyWorkerRoute(jsonReq('/api/nysor/lobby/rooms/steward-notes/posts'), env, '/api/nysor/lobby/rooms/steward-notes/posts', 'GET', alice))?.status, 403);
  db.close();
});

test('Workers execute full real D1 SQL parity across 0001–0016 with strict separation of DWC, GP, and NP', async () => {
  const { db, d1 } = createSqliteD1(ALL_MIGRATIONS);
  const env = { DB: d1, ALLOWED_ORIGINS: 'http://localhost:3000' } as unknown as Env;

  db.exec(`
    INSERT INTO users (id, username, display_name, email, password_hash, bio, location, availability, platform_role, is_demo, created_at, updated_at) VALUES
      ('u-alice', 'alice', 'Alice', 'alice@example.com', 'h', '', '', 'open', 'user', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
      ('u-bob', 'bob', 'Bob', 'bob@example.com', 'h', '', '', 'open', 'user', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
      ('u-mod', 'mod', 'Moderator', 'mod@example.com', 'h', '', '', 'open', 'moderator', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
      ('u-admin', 'admin', 'Admin', 'admin@example.com', 'h', '', '', 'open', 'admin', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    INSERT INTO projects (id, owner_id, slug, name, short_description, full_description, category, project_type, maturity_level, difficulty, visibility, is_demo, last_activity_at, created_at, updated_at) VALUES
      ('p-1', 'u-alice', 'core-tool', 'Core Tool', 'Short', 'Long description', 'tools', 'existing_repo', 'active', 'intermediate', 'public', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    INSERT INTO contributions (id, project_id, user_id, contribution_type, description, verification_status, created_at) VALUES
      ('c-1', 'p-1', 'u-alice', 'pull_request', 'Fixed dependency validation edge case', 'maintainer_approved', '2026-01-01T00:00:00Z');
    INSERT INTO gaming_missions (id, slug, title, track, difficulty, summary, description, points_reward, season_id, created_by_user_id, created_at) VALUES
      ('gm-1', 'repro-bug', 'Reproduce Bug', 'engineering', 'starter', 'Summary text', 'Full description text', 50, 'season-2026-q4', 'u-mod', '2026-01-01T00:00:00Z');
  `);

  const alice = makeAuth({ id: 'u-alice', username: 'alice', display_name: 'Alice', platform_role: 'user' });
  const bob = makeAuth({ id: 'u-bob', username: 'bob', display_name: 'Bob', platform_role: 'user' });
  const mod = makeAuth({ id: 'u-mod', username: 'mod', display_name: 'Moderator', platform_role: 'moderator' });
  const admin = makeAuth({ id: 'u-admin', username: 'admin', display_name: 'Admin', platform_role: 'admin' });
  const unauth = makeAuth(null);

  // --- V6 Extensions ---
  const createExt = await handleV6WorkerRoute(
    jsonReq('/api/extensions', 'POST', {
      slug: 'sprint-checklist',
      name: 'Sprint Checklist',
      kind: 'workflow_template',
      version: '1.0.0',
      summary: 'A clean declarative sprint planning checklist template.',
      description: 'Provides repeatable sprint review and release checklist markdown.',
      license: 'MIT',
      permissions: ['read:public_projects'],
      dependencies: [],
    }),
    env,
    '/api/extensions',
    'POST',
    alice,
  );
  assert.equal(createExt?.status, 201);

  const listExt = await handleV6WorkerRoute(
    jsonReq('/api/extensions/sprint-checklist/qualify', 'POST', { status: 'listed', note: 'Ready for public preview' }),
    env,
    '/api/extensions/sprint-checklist/qualify',
    'POST',
    alice,
  );
  assert.equal(listExt?.status, 200);

  // Bob installs and rates; creator self-rating blocked
  assert.equal((await handleV6WorkerRoute(jsonReq('/api/extensions/sprint-checklist/install', 'POST'), env, '/api/extensions/sprint-checklist/install', 'POST', bob))?.status, 200);
  assert.equal((await handleV6WorkerRoute(jsonReq('/api/extensions/sprint-checklist/rate', 'POST', { quality: 5, maintenance: 5, compatibility: 5, security: 5 }), env, '/api/extensions/sprint-checklist/rate', 'POST', alice))?.status, 403);
  assert.equal((await handleV6WorkerRoute(jsonReq('/api/extensions/sprint-checklist/rate', 'POST', { quality: 5, maintenance: 4, compatibility: 5, security: 5, comment: 'Clear docs' }), env, '/api/extensions/sprint-checklist/rate', 'POST', bob))?.status, 200);
  assert.equal((await handleV6WorkerRoute(jsonReq('/api/extensions/sprint-checklist/qualify', 'POST', { status: 'verified', note: 'Reviewed permissions' }), env, '/api/extensions/sprint-checklist/qualify', 'POST', mod))?.status, 200);

  // --- V6 Credits ---
  const claim = await handleV6WorkerRoute(jsonReq('/api/credits/claim-contribution', 'POST', { contributionId: 'c-1' }), env, '/api/credits/claim-contribution', 'POST', alice);
  assert.equal(claim?.status, 201);
  assert.equal(((await claim?.json()) as { balance: { available: number } }).balance.available, 40);
  // Duplicate claim blocked
  assert.equal((await handleV6WorkerRoute(jsonReq('/api/credits/claim-contribution', 'POST', { contributionId: 'c-1' }), env, '/api/credits/claim-contribution', 'POST', alice))?.status, 409);
  // Spend 30 leaves 10; spending another 30 fails with 409
  assert.equal((await handleV6WorkerRoute(jsonReq('/api/credits/spend', 'POST', { itemId: 'tool_access_monthly' }), env, '/api/credits/spend', 'POST', alice))?.status, 201);
  assert.equal((await handleV6WorkerRoute(jsonReq('/api/credits/spend', 'POST', { itemId: 'tool_access_monthly' }), env, '/api/credits/spend', 'POST', alice))?.status, 409);
  // Cloud spend blocked with 501
  assert.equal((await handleV6WorkerRoute(jsonReq('/api/credits/spend', 'POST', { itemId: 'cloud_dev_credit_pack' }), env, '/api/credits/spend', 'POST', alice))?.status, 501);
  // Admin grant + exact reversal + verify
  const grant = await handleV6WorkerRoute(jsonReq('/api/credits/admin/grant', 'POST', { username: 'alice', delta: 25, note: 'Test grant' }), env, '/api/credits/admin/grant', 'POST', admin);
  assert.equal(grant?.status, 201);
  const grantBody = (await grant?.json()) as { entryId: string; balance: { available: number } };
  assert.equal(grantBody.balance.available, 35);
  assert.equal((await handleV6WorkerRoute(jsonReq('/api/credits/admin/reverse', 'POST', { reversesEntryId: grantBody.entryId }), env, '/api/credits/admin/reverse', 'POST', admin))?.status, 201);
  const verify = await handleV6WorkerRoute(jsonReq('/api/credits/verify'), env, '/api/credits/verify', 'GET', alice);
  assert.equal(((await verify?.json()) as { invariantOk: boolean; available: number }).available, 10);

  // --- V7 Gaming ---
  const gSub = await handleV7GamingWorkerRoute(
    jsonReq('/api/gaming/missions/repro-bug/submit', 'POST', { summary: 'Reproduced minimal crash with headless CMake build.', evidenceUrl: 'https://github.com/cold-owl/project-nysor/issues/24' }),
    env,
    '/api/gaming/missions/repro-bug/submit',
    'POST',
    alice,
  );
  assert.equal(gSub?.status, 201);
  const gSubId = ((await gSub?.json()) as { submission: { id: string } }).submission.id;
  assert.equal((await handleV7GamingWorkerRoute(jsonReq(`/api/gaming/submissions/${gSubId}/review`, 'POST', { decision: 'accepted' }), env, `/api/gaming/submissions/${gSubId}/review`, 'POST', bob))?.status, 403);
  assert.equal((await handleV7GamingWorkerRoute(jsonReq(`/api/gaming/submissions/${gSubId}/review`, 'POST', { decision: 'accepted', note: 'Verified repro' }), env, `/api/gaming/submissions/${gSubId}/review`, 'POST', mod))?.status, 200);
  assert.equal((await handleV7GamingWorkerRoute(jsonReq(`/api/gaming/submissions/${gSubId}/review`, 'POST', { decision: 'accepted' }), env, `/api/gaming/submissions/${gSubId}/review`, 'POST', mod))?.status, 409);
  const lb = await handleV7GamingWorkerRoute(jsonReq('/api/gaming/leaderboards?scope=season'), env, '/api/gaming/leaderboards', 'GET', unauth);
  assert.equal(((await lb?.json()) as { entries: Array<{ points: number }> }).entries[0].points, 50);

  // --- V8/V9 Nysor Lobby ---
  const snap = await handleV8NysorLobbyWorkerRoute(jsonReq('/api/nysor/lobby/repo-snapshot'), env, '/api/nysor/lobby/repo-snapshot', 'GET', unauth);
  const snapBody = (await snap?.json()) as { inspectedCommitSha: string; isLiveSync: boolean };
  assert.match(snapBody.inspectedCommitSha, /^cf4309cb/);
  assert.equal(snapBody.isLiveSync, false);

  const parentRes = await handleV8NysorLobbyWorkerRoute(
    jsonReq('/api/nysor/lobby/quests', 'POST', {
      title: 'Harden cycle detection diagnostics',
      specialization: 'graphs',
      difficulty: 'intermediate',
      objective: 'Improve cycle error reporting in runtime.hpp.',
      githubIssueNumber: 24,
      repoPaths: ['include/nysor/runtime.hpp'],
      cmakeTestTarget: 'nysor_core_test',
      rewardPoints: 100,
    }),
    env,
    '/api/nysor/lobby/quests',
    'POST',
    mod,
  );
  assert.equal(parentRes?.status, 201);
  const parent = (await parentRes?.json()) as { id: string; slug: string };

  const childRes = await handleV8NysorLobbyWorkerRoute(
    jsonReq('/api/nysor/lobby/quests', 'POST', {
      title: 'Add cycle fixture test',
      parentQuestId: parent.id,
      specialization: 'graphs',
      difficulty: 'beginner',
      objective: 'Document failing cycle output.',
      rewardPoints: 40,
    }),
    env,
    '/api/nysor/lobby/quests',
    'POST',
    mod,
  );
  assert.equal(childRes?.status, 201);
  const child = (await childRes?.json()) as { id: string; slug: string };

  // Claim child + duplicate claim blocked
  assert.equal((await handleV8NysorLobbyWorkerRoute(jsonReq(`/api/nysor/lobby/quests/${child.slug}/claim`, 'POST', { note: 'Taking fixture run' }), env, `/api/nysor/lobby/quests/${child.slug}/claim`, 'POST', alice))?.status, 201);
  assert.equal((await handleV8NysorLobbyWorkerRoute(jsonReq(`/api/nysor/lobby/quests/${child.slug}/claim`, 'POST'), env, `/api/nysor/lobby/quests/${child.slug}/claim`, 'POST', alice))?.status, 409);

  // Parent objective cannot close while child quest lacks accepted submission
  assert.equal((await handleV8NysorLobbyWorkerRoute(jsonReq(`/api/nysor/lobby/quests/${parent.slug}/close`, 'POST'), env, `/api/nysor/lobby/quests/${parent.slug}/close`, 'POST', mod))?.status, 409);

  // Alice submits child; self-review blocked; mod accepts -> parent now closes
  const nSub = await handleV8NysorLobbyWorkerRoute(
    jsonReq(`/api/nysor/lobby/quests/${child.slug}/submit`, 'POST', { summary: 'Captured exact cycle error output from nysor_core_test.', evidenceUrl: 'https://github.com/cold-owl/project-nysor/issues/24' }),
    env,
    `/api/nysor/lobby/quests/${child.slug}/submit`,
    'POST',
    alice,
  );
  assert.equal(nSub?.status, 201);
  const nSubId = ((await nSub?.json()) as { submission: { id: string } }).submission.id;
  assert.equal((await handleV8NysorLobbyWorkerRoute(jsonReq(`/api/nysor/lobby/submissions/${nSubId}/review`, 'POST', { decision: 'accepted' }), env, `/api/nysor/lobby/submissions/${nSubId}/review`, 'POST', alice))?.status, 403);
  assert.equal((await handleV8NysorLobbyWorkerRoute(jsonReq(`/api/nysor/lobby/submissions/${nSubId}/review`, 'POST', { decision: 'accepted', note: 'Clear fixture' }), env, `/api/nysor/lobby/submissions/${nSubId}/review`, 'POST', mod))?.status, 200);
  assert.equal((await handleV8NysorLobbyWorkerRoute(jsonReq(`/api/nysor/lobby/quests/${parent.slug}/close`, 'POST'), env, `/api/nysor/lobby/quests/${parent.slug}/close`, 'POST', mod))?.status, 200);

  // Room access + reply + audit log
  assert.equal((await handleV8NysorLobbyWorkerRoute(jsonReq('/api/nysor/lobby/rooms/steward-notes/posts'), env, '/api/nysor/lobby/rooms/steward-notes/posts', 'GET', alice))?.status, 403);
  const postRes = await handleV8NysorLobbyWorkerRoute(
    jsonReq('/api/nysor/lobby/rooms/welcome-hearth/posts', 'POST', { title: 'Headless build tip', body: 'Use -DNYSOR_BUILD_EDITOR=OFF when running tests.', postKind: 'discussion', linkedQuestId: child.id }),
    env,
    '/api/nysor/lobby/rooms/welcome-hearth/posts',
    'POST',
    alice,
  );
  assert.equal(postRes?.status, 201);
  const postId = ((await postRes?.json()) as { id: string }).id;
  assert.equal((await handleV8NysorLobbyWorkerRoute(jsonReq(`/api/nysor/lobby/posts/${postId}/replies`, 'POST', { body: 'Confirmed working on Linux!' }), env, `/api/nysor/lobby/posts/${postId}/replies`, 'POST', bob))?.status, 201);

  const audit = await handleV8NysorLobbyWorkerRoute(jsonReq('/api/nysor/lobby/audit'), env, '/api/nysor/lobby/audit', 'GET', unauth);
  assert.ok(((await audit?.json()) as { events: unknown[] }).events.length >= 5);

  // Strict independence check: Alice's three ledgers remain completely distinct!
  const aliceDwc = ((await (await handleV6WorkerRoute(jsonReq('/api/credits/verify'), env, '/api/credits/verify', 'GET', alice))?.json()) as { available: number }).available;
  const aliceGp = ((await (await handleV7GamingWorkerRoute(jsonReq('/api/gaming/me'), env, '/api/gaming/me', 'GET', alice))?.json()) as { progression: { totalPoints: number } }).progression.totalPoints;
  const aliceNp = ((await (await handleV8NysorLobbyWorkerRoute(jsonReq('/api/nysor/lobby/me'), env, '/api/nysor/lobby/me', 'GET', alice))?.json()) as { rank: { totalPoints: number } }).rank.totalPoints;
  assert.equal(aliceDwc, 10);
  assert.equal(aliceGp, 50);
  assert.equal(aliceNp, 40);

  db.close();
});
