import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { handleV7GamingWorkerRoute } from './v7Gaming.ts';
import { handleV8NysorLobbyWorkerRoute } from './v8NysorLobby.ts';
import type { D1Database, D1PreparedStatement, Env } from './types.ts';
import type { UserRow } from './mappers.ts';

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'database', 'migrations');
const ALL_MIGRATIONS = fs
  .readdirSync(MIGRATIONS_DIR)
  .filter((f) => /^\d{4}_.+\.sql$/.test(f))
  .sort();

function createSqliteD1(): { db: DatabaseSync; d1: D1Database } {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  for (const file of ALL_MIGRATIONS) {
    db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'));
  }

  const makeStmt = (sql: string, bound: unknown[] = []): D1PreparedStatement => ({
    bind(...values: unknown[]) {
      return makeStmt(sql, values);
    },
    async all<T = unknown>() {
      const stmt = db.prepare(sql);
      return { results: stmt.all(...(bound as never[])) as T[] };
    },
    async first<T = unknown>() {
      const stmt = db.prepare(sql);
      return (stmt.get(...(bound as never[])) as T | undefined) ?? null;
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

function seedUsers(db: DatabaseSync) {
  db.exec(`
    INSERT INTO users (id, username, email, password_hash, display_name, platform_role, is_demo, created_at, updated_at) VALUES
      ('u-alice', 'alice', 'alice@example.com', 'hash', 'Alice Dev', 'user', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
      ('u-bob', 'bob', 'bob@example.com', 'hash', 'Bob Builder', 'user', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
      ('u-admin', 'coldowl', 'admin@example.com', 'hash', 'Admin', 'admin', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
  `);
}

function makeUser(id: string, username: string, displayName: string, role: UserRow['platform_role']): UserRow {
  return {
    id,
    username,
    email: `${username}@example.com`,
    password_hash: 'hash',
    display_name: displayName,
    bio: '',
    location: '',
    avatar_url: null,
    github_username: null,
    github_url: null,
    gh_user_id: null,
    availability: 'open',
    platform_role: role,
    email_verified_at: null,
    skills_json: '[]',
    interests_json: '[]',
    is_demo: 0,
    deactivated_at: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
}

function makeAuth(user: UserRow | null) {
  return async () => {
    if (!user) {
      return { user: null, response: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }) };
    }
    return { user, response: null };
  };
}

function makeReq(urlPath: string, method = 'GET', body?: unknown) {
  return new Request(`https://api.example.com${urlPath}`, {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

test('Worker v8NysorLobby /me, quests, review, and rooms return full frontend-expected contracts', async () => {
  const { db, d1 } = createSqliteD1();
  seedUsers(db);
  const env = { DB: d1, ALLOWED_ORIGINS: 'http://localhost:3000' } as unknown as Env;

  const alice = makeUser('u-alice', 'alice', 'Alice Dev', 'user');
  const bob = makeUser('u-bob', 'bob', 'Bob Builder', 'user');
  const admin = makeUser('u-admin', 'coldowl', 'Admin', 'admin');

  // 1. Regression for production crash: /api/nysor/lobby/me MUST include permissions.canCreateBeginner & invariants
  const aliceMeRes = await handleV8NysorLobbyWorkerRoute(
    makeReq('/api/nysor/lobby/me'),
    env,
    '/api/nysor/lobby/me',
    'GET',
    makeAuth(alice),
    async () => alice,
  );
  assert.equal(aliceMeRes?.status, 200);
  const aliceMe = (await aliceMeRes?.json()) as {
    permissions: {
      canCreateBeginner: boolean;
      canCreateIntermediate: boolean;
      canCreateAdvanced: boolean;
      canDecompose: boolean;
      rooms: Array<{ id: string; canRead: boolean; canPost: { ok: boolean; reason?: string } }>;
    };
    invariants: { purchasableRank: boolean };
  };
  assert.equal(aliceMe.permissions.canCreateBeginner, false);
  assert.equal(aliceMe.permissions.canCreateIntermediate, false);
  assert.equal(aliceMe.permissions.canCreateAdvanced, false);
  assert.equal(aliceMe.permissions.canDecompose, false);
  assert.equal(aliceMe.permissions.rooms.find((r) => r.id === 'steward-notes')?.canRead, false);
  assert.equal(aliceMe.invariants.purchasableRank, false);

  const adminMeRes = await handleV8NysorLobbyWorkerRoute(
    makeReq('/api/nysor/lobby/me'),
    env,
    '/api/nysor/lobby/me',
    'GET',
    makeAuth(admin),
    async () => admin,
  );
  assert.equal(adminMeRes?.status, 200);
  const adminMe = (await adminMeRes?.json()) as typeof aliceMe;
  assert.equal(adminMe.permissions.canCreateBeginner, true);
  assert.equal(adminMe.permissions.canCreateIntermediate, true);
  assert.equal(adminMe.permissions.canCreateAdvanced, true);
  assert.equal(adminMe.permissions.canDecompose, true);
  assert.equal(adminMe.permissions.rooms.find((r) => r.id === 'steward-notes')?.canPost.ok, true);

  // 2. Quest creation persists newline-delimited acceptanceCriteria & returns { id, slug, status, quest }
  const createQuestRes = await handleV8NysorLobbyWorkerRoute(
    makeReq('/api/nysor/lobby/quests', 'POST', {
      title: 'Fix cycle check edge case',
      specialization: 'graphs',
      difficulty: 'beginner',
      objective: 'Verify self-loop rejection.',
      acceptanceCriteria: 'Reject self loops\nAdd unit test',
      dependencies: 'None',
      subtasks: 'Write test\nRun test suite',
    }),
    env,
    '/api/nysor/lobby/quests',
    'POST',
    makeAuth(admin),
    async () => admin,
  );
  assert.equal(createQuestRes?.status, 201);
  const createBody = (await createQuestRes?.json()) as {
    id: string;
    slug: string;
    status: string;
    quest: { slug: string; title: string; acceptanceCriteria: string[]; subtasks: string[] };
  };
  assert.equal(createBody.status, 'open');
  assert.equal(createBody.quest.slug, createBody.slug);
  assert.deepEqual(createBody.quest.acceptanceCriteria, ['Reject self loops', 'Add unit test']);
  assert.deepEqual(createBody.quest.subtasks, ['Write test', 'Run test suite']);

  // 3. Quests list returns author, claims count, and viewer metadata
  const listRes = await handleV8NysorLobbyWorkerRoute(
    makeReq('/api/nysor/lobby/quests'),
    env,
    '/api/nysor/lobby/quests',
    'GET',
    makeAuth(null),
    async () => alice,
  );
  assert.equal(listRes?.status, 200);
  const listBody = (await listRes?.json()) as {
    quests: Array<{ slug: string; createdByName: string; createdByRank: string; activeClaimsCount: number; childrenCount: number; viewerClaimed: boolean }>;
  };
  assert.equal(listBody.quests.length, 1);
  assert.equal(listBody.quests[0].createdByName, 'Admin');
  assert.equal(typeof listBody.quests[0].createdByRank, 'string');
  assert.equal(listBody.quests[0].activeClaimsCount, 0);
  assert.equal(listBody.quests[0].childrenCount, 0);
  assert.equal(listBody.quests[0].viewerClaimed, false);

  // 4. Alice submits; Bob MUST NOT see Alice's submission (privacy check); Admin sees it with viewerCanReview
  const subRes = await handleV8NysorLobbyWorkerRoute(
    makeReq(`/api/nysor/lobby/quests/${createBody.slug}/submissions`, 'POST', {
      summary: 'Added self-loop rejection check and unit tests covering DAG cases.',
      evidenceUrl: 'https://github.com/cold-owl/project-nysor/pull/77',
    }),
    env,
    `/api/nysor/lobby/quests/${createBody.slug}/submissions`,
    'POST',
    makeAuth(alice),
    async () => alice,
  );
  assert.equal(subRes?.status, 201);
  const subId = ((await subRes?.json()) as { submission: { id: string } }).submission.id;

  const detailBob = (await (
    await handleV8NysorLobbyWorkerRoute(
      makeReq(`/api/nysor/lobby/quests/${createBody.slug}`),
      env,
      `/api/nysor/lobby/quests/${createBody.slug}`,
      'GET',
      makeAuth(null),
      async () => bob,
    )
  )?.json()) as { submissions: unknown[]; viewerCanClose: boolean };
  assert.equal(detailBob.submissions.length, 0);
  assert.equal(detailBob.viewerCanClose, false);

  const detailAdmin = (await (
    await handleV8NysorLobbyWorkerRoute(
      makeReq(`/api/nysor/lobby/quests/${createBody.slug}`),
      env,
      `/api/nysor/lobby/quests/${createBody.slug}`,
      'GET',
      makeAuth(null),
      async () => admin,
    )
  )?.json()) as { submissions: Array<{ id: string; viewerCanReview: { ok: boolean; reason?: string } }>; viewerCanClose: boolean };
  assert.equal(detailAdmin.submissions.length, 1);
  assert.equal(detailAdmin.submissions[0].viewerCanReview.ok, true);
  assert.equal(detailAdmin.viewerCanClose, true);

  // 5. Review accepts reviewNote and returns both pointsAwarded and awardedPoints
  const reviewRes = await handleV8NysorLobbyWorkerRoute(
    makeReq(`/api/nysor/lobby/submissions/${subId}/review`, 'POST', {
      decision: 'accepted',
      reviewNote: 'Verified edge cases cleanly.',
    }),
    env,
    `/api/nysor/lobby/submissions/${subId}/review`,
    'POST',
    makeAuth(admin),
    async () => admin,
  );
  assert.equal(reviewRes?.status, 200);
  const reviewBody = (await reviewRes?.json()) as { status: string; pointsAwarded: number; awardedPoints: number };
  assert.equal(reviewBody.status, 'accepted');
  assert.ok(reviewBody.pointsAwarded > 0);
  assert.equal(reviewBody.pointsAwarded, reviewBody.awardedPoints);

  const storedNote = db.prepare('SELECT review_note FROM nysor_quest_submissions WHERE id = ?').get(subId) as { review_note: string };
  assert.equal(storedNote.review_note, 'Verified edge cases cleanly.');

  // 6. Rooms & replies stay scoped to their parent post, steward-notes stays 403 for regular users
  const roomsRes = await handleV8NysorLobbyWorkerRoute(
    makeReq('/api/nysor/lobby/rooms'),
    env,
    '/api/nysor/lobby/rooms',
    'GET',
    makeAuth(null),
    async () => alice,
  );
  assert.equal(roomsRes?.status, 200);
  const roomsBody = (await roomsRes?.json()) as {
    rooms: Array<{ id: string; viewerCanRead: boolean; viewerCanPost: { ok: boolean; reason?: string }; postCount: number }>;
  };
  assert.equal(roomsBody.rooms.find((r) => r.id === 'steward-notes')?.viewerCanRead, false);

  const post1Res = await handleV8NysorLobbyWorkerRoute(
    makeReq('/api/nysor/lobby/rooms/welcome-hearth/posts', 'POST', {
      title: 'Post One',
      body: 'First discussion post body for testing reply scoping.',
    }),
    env,
    '/api/nysor/lobby/rooms/welcome-hearth/posts',
    'POST',
    makeAuth(alice),
    async () => alice,
  );
  assert.equal(post1Res?.status, 201);
  const post1Id = ((await post1Res?.json()) as { id: string }).id;

  const post2Res = await handleV8NysorLobbyWorkerRoute(
    makeReq('/api/nysor/lobby/rooms/welcome-hearth/posts', 'POST', {
      title: 'Post Two',
      body: 'Second discussion post body for testing reply scoping.',
    }),
    env,
    '/api/nysor/lobby/rooms/welcome-hearth/posts',
    'POST',
    makeAuth(bob),
    async () => bob,
  );
  assert.equal(post2Res?.status, 201);
  const post2Id = ((await post2Res?.json()) as { id: string }).id;

  db.prepare(
    `INSERT INTO nysor_discussion_replies (id, post_id, author_user_id, author_rank_snapshot, body, created_at) VALUES
      ('rep-1', ?, 'u-bob', 'recruit', 'Reply on post one', '2026-11-01T00:00:00Z'),
      ('rep-2', ?, 'u-alice', 'recruit', 'Reply on post two', '2026-11-01T00:01:00Z')`,
  ).run(post1Id, post2Id);

  const roomPostsRes = await handleV8NysorLobbyWorkerRoute(
    makeReq('/api/nysor/lobby/rooms/welcome-hearth/posts'),
    env,
    '/api/nysor/lobby/rooms/welcome-hearth/posts',
    'GET',
    makeAuth(null),
    async () => alice,
  );
  assert.equal(roomPostsRes?.status, 200);
  const roomPostsBody = (await roomPostsRes?.json()) as {
    viewerCanPost: { ok: boolean; reason?: string };
    posts: Array<{ id: string; authorRankSnapshot: string; replies: Array<{ id: string; authorDisplayName: string; authorRankSnapshot: string }> }>;
  };
  assert.equal(roomPostsBody.viewerCanPost.ok, true);
  const p1 = roomPostsBody.posts.find((p) => p.id === post1Id)!;
  const p2 = roomPostsBody.posts.find((p) => p.id === post2Id)!;
  assert.equal(p1.replies.length, 1);
  assert.equal(p1.replies[0].id, 'rep-1');
  assert.equal(p1.replies[0].authorDisplayName, 'Bob Builder');
  assert.equal(typeof p1.replies[0].authorRankSnapshot, 'string');
  assert.equal(p2.replies.length, 1);
  assert.equal(p2.replies[0].id, 'rep-2');
});

test('Worker v7Gaming aligns team awards, /me teams, mission aggregates, and scoped leaderboards', async () => {
  const { db, d1 } = createSqliteD1();
  seedUsers(db);
  const env = { DB: d1, ALLOWED_ORIGINS: 'http://localhost:3000' } as unknown as Env;

  const alice = makeUser('u-alice', 'alice', 'Alice Dev', 'user');
  const bob = makeUser('u-bob', 'bob', 'Bob Builder', 'user');
  const admin = makeUser('u-admin', 'coldowl', 'Admin', 'admin');

  db.exec(`
    INSERT INTO gaming_missions (
      id, slug, title, track, difficulty, summary, description, deliverables_json,
      points_reward, season_id, is_team_mission, max_team_size, status, is_sample, created_by_user_id, created_at
    ) VALUES (
      'mis-nysor-team', 'nysor-team-spec', 'Nysor Team Spec', 'nysor', 'intermediate',
      'Team mission summary', 'Team mission description', '["Spec doc"]',
      120, 'season-2026-q4', 1, 3, 'open', 0, 'u-admin', '2026-10-01T00:00:00Z'
    );
  `);

  // Alice creates team, Bob joins, Alice submits without explicit teamId (auto-links team)
  const teamRes = await handleV7GamingWorkerRoute(
    makeReq('/api/gaming/missions/nysor-team-spec/teams', 'POST', { name: 'Graph Guild', responsibility: 'Lead' }),
    env,
    '/api/gaming/missions/nysor-team-spec/teams',
    'POST',
    makeAuth(alice),
    async () => alice,
  );
  assert.equal(teamRes?.status, 201);
  const teamId = ((await teamRes?.json()) as { team: { id: string } }).team.id;

  assert.equal(
    (
      await handleV7GamingWorkerRoute(
        makeReq(`/api/gaming/missions/nysor-team-spec/teams/${teamId}/join`, 'POST', { responsibility: 'Tests' }),
        env,
        `/api/gaming/missions/nysor-team-spec/teams/${teamId}/join`,
        'POST',
        makeAuth(bob),
        async () => bob,
      )
    )?.status,
    200,
  );

  const subRes = await handleV7GamingWorkerRoute(
    makeReq('/api/gaming/missions/nysor-team-spec/submissions', 'POST', {
      summary: 'Completed full dissolver specification and worked examples.',
      evidenceUrl: 'https://github.com/cold-owl/project-nysor/pull/15',
    }),
    env,
    '/api/gaming/missions/nysor-team-spec/submissions',
    'POST',
    makeAuth(alice),
    async () => alice,
  );
  assert.equal(subRes?.status, 201);
  const subBody = (await subRes?.json()) as { submission: { id: string; teamId: string | null } };
  assert.equal(subBody.submission.teamId, teamId);

  // Mission catalog aggregates for admin show pendingReviewCount=1
  const catalogRes = await handleV7GamingWorkerRoute(
    makeReq('/api/gaming/missions'),
    env,
    '/api/gaming/missions',
    'GET',
    makeAuth(null),
    async () => admin,
  );
  assert.equal(catalogRes?.status, 200);
  const catalogBody = (await catalogRes?.json()) as {
    missions: Array<{ slug: string; teamCount: number; submissionCount: number; pendingReviewCount: number }>;
  };
  assert.equal(catalogBody.missions[0].teamCount, 1);
  assert.equal(catalogBody.missions[0].submissionCount, 1);
  assert.equal(catalogBody.missions[0].pendingReviewCount, 1);

  // Review accepts reviewNote and awards BOTH team members (2 * 120 = 240 GP)
  const reviewRes = await handleV7GamingWorkerRoute(
    makeReq(`/api/gaming/submissions/${subBody.submission.id}/review`, 'POST', {
      decision: 'accepted',
      reviewNote: 'Strong collaboration!',
    }),
    env,
    `/api/gaming/submissions/${subBody.submission.id}/review`,
    'POST',
    makeAuth(admin),
    async () => admin,
  );
  assert.equal(reviewRes?.status, 200);
  const reviewBody = (await reviewRes?.json()) as {
    pointsAwardedTotal: number;
    pointsAwardedPerMember: number;
    awardedUserIds: string[];
    submission: { reviewNote: string };
  };
  assert.equal(reviewBody.pointsAwardedPerMember, 120);
  assert.equal(reviewBody.pointsAwardedTotal, 240);
  assert.deepEqual(new Set(reviewBody.awardedUserIds), new Set(['u-alice', 'u-bob']));
  assert.equal(reviewBody.submission.reviewNote, 'Strong collaboration!');

  // /api/gaming/me includes teams array and progression
  const meRes = await handleV7GamingWorkerRoute(
    makeReq('/api/gaming/me'),
    env,
    '/api/gaming/me',
    'GET',
    makeAuth(bob),
    async () => bob,
  );
  assert.equal(meRes?.status, 200);
  const meBody = (await meRes?.json()) as { progression: { totalPoints: number; level: number }; teams: Array<{ id: string }> };
  assert.equal(meBody.progression.totalPoints, 120);
  assert.equal(meBody.progression.level, 2);
  assert.equal(meBody.teams.length, 1);
  assert.equal(meBody.teams[0].id, teamId);

  // Scoped leaderboard filters by track ('nysor' has entries, 'engineering' is empty) and returns level fields
  const nysorLb = (await (
    await handleV7GamingWorkerRoute(
      makeReq('/api/gaming/leaderboards?scope=nysor'),
      env,
      '/api/gaming/leaderboards',
      'GET',
      makeAuth(null),
      async () => null,
    )
  )?.json()) as {
    entries: Array<{ userId: string; scopedPoints: number; totalPoints: number; level: number; levelTitle: string; isSample: boolean }>;
  };
  assert.equal(nysorLb.entries.length, 2);
  assert.equal(nysorLb.entries[0].scopedPoints, 120);
  assert.equal(nysorLb.entries[0].totalPoints, 120);
  assert.equal(nysorLb.entries[0].level, 2);
  assert.equal(nysorLb.entries[0].levelTitle, 'Explorer');
  assert.equal(nysorLb.entries[0].isSample, false);

  const engLb = (await (
    await handleV7GamingWorkerRoute(
      makeReq('/api/gaming/leaderboards?scope=engineering'),
      env,
      '/api/gaming/leaderboards',
      'GET',
      makeAuth(null),
      async () => null,
    )
  )?.json()) as { entries: unknown[] };
  assert.equal(engLb.entries.length, 0);
});
