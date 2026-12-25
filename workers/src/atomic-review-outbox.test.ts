import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import worker from './index.ts';
import { awardDp, processRewardEventById, retryRewardEvent } from './dpService.ts';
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
    private readonly failPredicate?: (query: string) => boolean,
  ) {}

  bind(...values: unknown[]): D1PreparedStatement {
    return new Statement(this.raw, this.query, values, this.failPredicate);
  }

  async all<T = unknown>(): Promise<{ results: T[] }> {
    if (this.failPredicate?.(this.query)) throw new Error('Simulated D1 read failure');
    return { results: this.raw.prepare(this.query).all(...this.params) as T[] };
  }

  async first<T = unknown>(): Promise<T | null> {
    if (this.failPredicate?.(this.query)) throw new Error('Simulated D1 read failure');
    return (this.raw.prepare(this.query).get(...this.params) ?? null) as T | null;
  }

  async run(): Promise<{ success: boolean; meta: Record<string, unknown> }> {
    if (this.failPredicate?.(this.query)) throw new Error('Simulated D1 write failure');
    const info = this.raw.prepare(this.query).run(...this.params);
    return { success: true, meta: { changes: info.changes } };
  }
}

class SqliteD1 implements D1Database {
  public readonly raw: InstanceType<typeof DatabaseSync>;
  public failPredicate?: (query: string) => boolean;

  constructor() {
    this.raw = new DatabaseSync(':memory:');
    this.raw.exec('PRAGMA foreign_keys = ON;');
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
    return new Statement(this.raw, query, [], (q) => Boolean(this.failPredicate?.(q)));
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

const ORIGIN = 'https://draftwork-ewr.pages.dev';

function createEnv(db: SqliteD1): Env {
  return { DB: db, ALLOWED_ORIGINS: ORIGIN, ENVIRONMENT: 'test' } as unknown as Env;
}

function insertUser(db: SqliteD1, id: string, role = 'user'): void {
  const now = '2026-12-25T00:00:00Z';
  db.raw
    .prepare(
      `INSERT INTO users (id, username, display_name, email, password_hash, bio, location, availability, platform_role, is_demo, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'hash', '', '', 'open', ?, 0, ?, ?)`,
    )
    .run(id, id, `User ${id}`, `${id}@example.com`, role, now, now);
}

async function createAuthReviewer(db: SqliteD1, env: Env, username: string, role: 'moderator' | 'admin', ip: string) {
  const email = `${username}@example.com`;
  const reg = await worker.fetch(
    new Request('https://draftwork-api.test/api/auth/register', {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
      body: JSON.stringify({ username, displayName: username, email, password: 'SafePassword!1234' }),
    }),
    env,
  );
  assert.equal(reg.status, 201);
  const login = await worker.fetch(
    new Request('https://draftwork-api.test/api/auth/login', {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
      body: JSON.stringify({ email, password: 'SafePassword!1234' }),
    }),
    env,
  );
  assert.equal(login.status, 200);
  const data = (await login.json()) as { token: string; user: { id: string } };
  db.raw.prepare('UPDATE users SET platform_role = ? WHERE id = ?').run(role, data.user.id);
  return data;
}

function reviewRequest(url: string, token: string, decision: string, ip: string, reviewNote = 'Looks solid') {
  return new Request(url, {
    method: 'POST',
    headers: {
      Origin: ORIGIN,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'CF-Connecting-IP': ip,
    },
    body: JSON.stringify({ decision, reviewNote }),
  });
}

function seedGamingMissionAndSubmission(
  db: SqliteD1,
  opts: { missionId: string; submissionId: string; userId: string; creatorId: string; teamId?: string | null; difficulty?: string },
) {
  db.raw
    .prepare(
      `INSERT INTO gaming_missions (id, slug, title, track, difficulty, summary, description, points_reward, season_id, created_by_user_id, created_at)
       VALUES (?, ?, ?, 'engineering', ?, 'Summary', 'Description', 100, '2026-s1', ?, '2026-12-25T00:00:00Z')`,
    )
    .run(opts.missionId, opts.missionId, `Mission ${opts.missionId}`, opts.difficulty ?? 'advanced', opts.creatorId);
  db.raw
    .prepare(
      `INSERT INTO gaming_submissions (id, mission_id, user_id, team_id, summary, evidence_url, status, created_at)
       VALUES (?, ?, ?, ?, 'Evidence', 'https://example.com/pr/1', 'submitted', '2026-12-25T00:00:00Z')`,
    )
    .run(opts.submissionId, opts.missionId, opts.userId, opts.teamId ?? null);
}

function seedNysorQuestAndSubmission(
  db: SqliteD1,
  opts: { questId: string; submissionId: string; userId: string; creatorId: string; difficulty?: string },
) {
  db.raw
    .prepare(
      `INSERT INTO nysor_quests (
         id, slug, title, specialization, difficulty, target_min_rank, target_max_rank,
         review_tier, objective, context, expected_outcome, verification_requirements,
         reward_points, status, created_by_user_id, created_at
       ) VALUES (?, ?, ?, 'graphs', ?, 'recruit', 'steward', 'peer_and_mod', 'Obj', 'Ctx', 'Out', 'Tests', 120, 'open', ?, '2026-12-25T00:00:00Z')`,
    )
    .run(opts.questId, opts.questId, `Quest ${opts.questId}`, opts.difficulty ?? 'intermediate', opts.creatorId);
  db.raw
    .prepare(
      `INSERT INTO nysor_quest_submissions (id, quest_id, user_id, summary, evidence_url, status, created_at)
       VALUES (?, ?, ?, 'Evidence', 'https://example.com/nysor/1', 'submitted', '2026-12-25T00:00:00Z')`,
    )
    .run(opts.submissionId, opts.questId, opts.userId);
}

test('atomic outbox: simultaneous reviewers on Gaming and Nysor produce exactly 1 acceptance, 1 outbox row, 1 audit row, and duplicate delivery returns 409', async () => {
  const db = new SqliteD1();
  const env = createEnv(db);
  try {
    const rev1 = await createAuthReviewer(db, env, 'at-rev1', 'moderator', '203.0.113.10');
    const rev2 = await createAuthReviewer(db, env, 'at-rev2', 'admin', '203.0.113.11');
    insertUser(db, 'u-at-g');
    insertUser(db, 'u-at-n');
    seedGamingMissionAndSubmission(db, { missionId: 'gm-at1', submissionId: 'gs-at1', userId: 'u-at-g', creatorId: rev1.user.id });
    seedNysorQuestAndSubmission(db, { questId: 'nq-at1', submissionId: 'ns-at1', userId: 'u-at-n', creatorId: rev1.user.id });

    // Simultaneous Gaming accept
    const [gA, gB] = await Promise.all([
      worker.fetch(reviewRequest('https://draftwork-api.test/api/gaming/submissions/gs-at1/review', rev1.token, 'accepted', '203.0.113.12'), env),
      worker.fetch(reviewRequest('https://draftwork-api.test/api/gaming/submissions/gs-at1/review', rev2.token, 'accepted', '203.0.113.13'), env),
    ]);
    assert.deepEqual([gA.status, gB.status].sort(), [200, 409]);
    const gWinner = (await (gA.status === 200 ? gA : gB).json()) as { acceptanceActionId: string; rewardEvents: Array<{ eventId: string; status: string }> };
    assert.ok(gWinner.acceptanceActionId?.startsWith('gacc-'));
    assert.equal(gWinner.rewardEvents.length, 1);
    assert.equal(gWinner.rewardEvents[0].status, 'issued');

    const gSubRow = db.raw.prepare(`SELECT status, acceptance_action_id FROM gaming_submissions WHERE id = 'gs-at1'`).get() as { status: string; acceptance_action_id: string };
    assert.equal(gSubRow.status, 'accepted');
    assert.equal(gSubRow.acceptance_action_id, gWinner.acceptanceActionId);

    const gEvtRows = db.raw.prepare(`SELECT status, acceptance_action_id FROM dp_reward_events WHERE source_event_id = 'gs-at1'`).all();
    assert.equal(gEvtRows.length, 1);
    assert.equal(gEvtRows[0].acceptance_action_id, gWinner.acceptanceActionId);
    assert.equal(gEvtRows[0].status, 'issued');

    // Duplicate delivery of same Gaming review request
    const gDup = await worker.fetch(
      reviewRequest('https://draftwork-api.test/api/gaming/submissions/gs-at1/review', rev1.token, 'accepted', '203.0.113.14'),
      env,
    );
    assert.equal(gDup.status, 409);

    // Simultaneous Nysor accept
    const [nA, nB] = await Promise.all([
      worker.fetch(reviewRequest('https://draftwork-api.test/api/nysor/lobby/submissions/ns-at1/review', rev1.token, 'accepted', '203.0.113.15'), env),
      worker.fetch(reviewRequest('https://draftwork-api.test/api/nysor/lobby/submissions/ns-at1/review', rev2.token, 'accepted', '203.0.113.16'), env),
    ]);
    assert.deepEqual([nA.status, nB.status].sort(), [200, 409]);
    const nWinner = (await (nA.status === 200 ? nA : nB).json()) as { acceptanceActionId: string };
    assert.ok(nWinner.acceptanceActionId?.startsWith('nacc-'));

    const nEvtRows = db.raw.prepare(`SELECT status, acceptance_action_id FROM dp_reward_events WHERE source_event_id = 'ns-at1'`).all();
    assert.equal(nEvtRows.length, 1);
    assert.equal(nEvtRows[0].acceptance_action_id, nWinner.acceptanceActionId);
    assert.equal(nEvtRows[0].status, 'issued');

    const nAuditRows = db.raw
      .prepare(`SELECT action FROM nysor_lobby_audit_events WHERE target_id = 'nq-at1' AND action = 'nysor.submission.accepted'`)
      .all();
    assert.equal(nAuditRows.length, 1);

    const nDpRows = db.raw.prepare(`SELECT COUNT(*) AS cnt FROM draftwork_points_ledger WHERE source_event_id = 'ns-at1'`).get() as { cnt: number };
    assert.equal(nDpRows.cnt, 1);
  } finally {
    db.close();
  }
});

test('atomic outbox: failure before/during batch commit rolls back submission, reward events, and Nysor audit row completely', async () => {
  const db = new SqliteD1();
  const env = createEnv(db);
  try {
    const rev = await createAuthReviewer(db, env, 'at-rb-mod', 'moderator', '203.0.113.20');
    insertUser(db, 'u-rb-g');
    insertUser(db, 'u-rb-n');
    seedGamingMissionAndSubmission(db, { missionId: 'gm-rb1', submissionId: 'gs-rb1', userId: 'u-rb-g', creatorId: rev.user.id });
    seedNysorQuestAndSubmission(db, { questId: 'nq-rb1', submissionId: 'ns-rb1', userId: 'u-rb-n', creatorId: rev.user.id });

    // Gaming: fail on dp_reward_events insert inside batch
    db.failPredicate = (q) => q.includes('INSERT INTO dp_reward_events');
    const gFailRes = await worker.fetch(
      reviewRequest('https://draftwork-api.test/api/gaming/submissions/gs-rb1/review', rev.token, 'accepted', '203.0.113.21'),
      env,
    );
    db.failPredicate = undefined;
    assert.equal(gFailRes.status, 500);

    const gSub = db.raw.prepare(`SELECT status, acceptance_action_id FROM gaming_submissions WHERE id = 'gs-rb1'`).get() as { status: string; acceptance_action_id: string | null };
    assert.equal(gSub.status, 'submitted');
    assert.equal(gSub.acceptance_action_id, null);
    assert.equal((db.raw.prepare(`SELECT COUNT(*) AS cnt FROM dp_reward_events WHERE source_event_id = 'gs-rb1'`).get() as { cnt: number }).cnt, 0);
    assert.equal((db.raw.prepare(`SELECT COUNT(*) AS cnt FROM draftwork_points_ledger WHERE source_event_id = 'gs-rb1'`).get() as { cnt: number }).cnt, 0);

    // Nysor: fail on audit event insert inside batch -> acceptance AND dp_reward_events MUST roll back
    db.failPredicate = (q) => q.includes('INSERT INTO nysor_lobby_audit_events');
    const nFailRes = await worker.fetch(
      reviewRequest('https://draftwork-api.test/api/nysor/lobby/submissions/ns-rb1/review', rev.token, 'accepted', '203.0.113.22'),
      env,
    );
    db.failPredicate = undefined;
    assert.equal(nFailRes.status, 500);

    const nSub = db.raw.prepare(`SELECT status, acceptance_action_id FROM nysor_quest_submissions WHERE id = 'ns-rb1'`).get() as { status: string; acceptance_action_id: string | null };
    assert.equal(nSub.status, 'submitted');
    assert.equal(nSub.acceptance_action_id, null);
    assert.equal((db.raw.prepare(`SELECT COUNT(*) AS cnt FROM dp_reward_events WHERE source_event_id = 'ns-rb1'`).get() as { cnt: number }).cnt, 0);
    assert.equal((db.raw.prepare(`SELECT COUNT(*) AS cnt FROM nysor_lobby_audit_events WHERE target_id = 'nq-rb1'`).get() as { cnt: number }).cnt, 0);
    assert.equal((db.raw.prepare(`SELECT COUNT(*) AS cnt FROM draftwork_points_ledger WHERE source_event_id = 'ns-rb1'`).get() as { cnt: number }).cnt, 0);
  } finally {
    db.close();
  }
});

test('atomic outbox: failure immediately AFTER commit leaves durable pending event; retry and duplicate processors issue DP exactly once', async () => {
  const db = new SqliteD1();
  const env = createEnv(db);
  try {
    const rev = await createAuthReviewer(db, env, 'at-post-mod', 'moderator', '203.0.113.30');
    insertUser(db, 'u-post-g');
    seedGamingMissionAndSubmission(db, { missionId: 'gm-post1', submissionId: 'gs-post1', userId: 'u-post-g', creatorId: rev.user.id });

    // Simulate worker failure during post-commit outbox processing (dp_reward_events read succeeds; ledger insert fails)
    db.failPredicate = (q) => q.includes('INSERT INTO draftwork_points_ledger');
    const res = await worker.fetch(
      reviewRequest('https://draftwork-api.test/api/gaming/submissions/gs-post1/review', rev.token, 'accepted', '203.0.113.31'),
      env,
    );
    db.failPredicate = undefined;

    assert.equal(res.status, 200);
    const body = (await res.json()) as { status: string; rewardEvents: Array<{ eventId: string; status: string }> };
    assert.equal(body.status, 'accepted');
    assert.equal(body.rewardEvents[0].status, 'pending');

    const evtRow = db.raw
      .prepare(`SELECT id, status, attempts, next_retry_at FROM dp_reward_events WHERE source_event_id = 'gs-post1'`)
      .get() as { id: string; status: string; attempts: number; next_retry_at: string | null };
    assert.equal(evtRow.status, 'pending');
    assert.equal(evtRow.attempts, 1);
    assert.ok(evtRow.next_retry_at !== null);
    assert.equal((db.raw.prepare(`SELECT COUNT(*) AS cnt FROM draftwork_points_ledger WHERE source_event_id = 'gs-post1'`).get() as { cnt: number }).cnt, 0);

    // Recover and run duplicate concurrent processors + admin retry -> issued exactly once
    const [p1, p2] = await Promise.all([
      processRewardEventById(db, evtRow.id),
      processRewardEventById(db, evtRow.id),
    ]);
    assert.equal(p1.status, 'issued');
    assert.equal(p2.status, 'issued');
    assert.equal([p1.awarded, p2.awarded].filter(Boolean).length, 1);

    const retryAgain = await retryRewardEvent(db, { eventId: evtRow.id, actorUserId: rev.user.id, actorRole: 'moderator' });
    assert.equal(retryAgain.ok, true);
    assert.equal(retryAgain.replayed, true);

    assert.equal((db.raw.prepare(`SELECT COUNT(*) AS cnt FROM draftwork_points_ledger WHERE source_event_id = 'gs-post1'`).get() as { cnt: number }).cnt, 1);
    const finalEvt = db.raw.prepare(`SELECT status FROM dp_reward_events WHERE id = ?`).get(evtRow.id) as { status: string };
    assert.equal(finalEvt.status, 'issued');
  } finally {
    db.close();
  }
});

test('atomic outbox: Gaming team rewards are atomic across all members and pre-existing conflict rolls back entire team acceptance', async () => {
  const db = new SqliteD1();
  const env = createEnv(db);
  try {
    const rev = await createAuthReviewer(db, env, 'at-team-mod', 'moderator', '203.0.113.40');
    insertUser(db, 'u-tm-1');
    insertUser(db, 'u-tm-2');
    insertUser(db, 'u-tm-3');
    db.raw
      .prepare(`INSERT INTO gaming_missions (id, slug, title, track, difficulty, summary, description, points_reward, season_id, created_by_user_id, created_at)
                VALUES ('gm-tm1', 'gm-tm1', 'Team Mission', 'team', 'intermediate', 'S', 'D', 80, '2026-s1', ?, '2026-12-25T00:00:00Z')`)
      .run(rev.user.id);
    db.raw
      .prepare(`INSERT INTO gaming_mission_teams (id, mission_id, name, created_by_user_id, created_at)
                VALUES ('team-1', 'gm-tm1', 'Squad Alpha', 'u-tm-1', '2026-12-25T00:00:00Z')`)
      .run();
    for (const uid of ['u-tm-1', 'u-tm-2', 'u-tm-3']) {
      db.raw
        .prepare(`INSERT INTO gaming_mission_team_members (team_id, user_id, responsibility, joined_at) VALUES ('team-1', ?, 'Builder', '2026-12-25T00:00:00Z')`)
        .run(uid);
    }
    db.raw
      .prepare(`INSERT INTO gaming_submissions (id, mission_id, user_id, team_id, summary, evidence_url, status, created_at)
                VALUES ('gs-tm1', 'gm-tm1', 'u-tm-1', 'team-1', 'Proof', 'https://example.com/team/1', 'submitted', '2026-12-25T00:00:00Z')`)
      .run();

    // First test rollback if one member already has a conflicting idempotency key in dp_reward_events
    db.raw
      .prepare(
        `INSERT INTO dp_reward_events (
           id, user_id, policy_key, source_system, source_event_id, requested_dp,
           idempotency_key, request_fingerprint, description, metadata_json,
           actor_user_id, actor_service, status, attempts, max_attempts, created_at, updated_at
         ) VALUES ('dpevt-conflict', 'u-tm-2', 'gaming_mission', 'gaming', 'gs-tm1', 5,
                   'dp-gaming:gs-tm1:u-tm-2', 'fp-pre', 'Pre-existing', '{}', NULL, 'test', 'pending', 0, 5, '2026-12-25T00:00:00Z', '2026-12-25T00:00:00Z')`,
      )
      .run();
    const conflictRes = await worker.fetch(
      reviewRequest('https://draftwork-api.test/api/gaming/submissions/gs-tm1/review', rev.token, 'accepted', '203.0.113.41'),
      env,
    );
    assert.equal(conflictRes.status, 409);
    const rolledBackSub = db.raw.prepare(`SELECT status, acceptance_action_id FROM gaming_submissions WHERE id = 'gs-tm1'`).get() as { status: string; acceptance_action_id: string | null };
    assert.equal(rolledBackSub.status, 'submitted');
    assert.equal(rolledBackSub.acceptance_action_id, null);
    // Only the pre-existing conflicting row exists; u-tm-1 and u-tm-3 were rolled back cleanly
    assert.equal((db.raw.prepare(`SELECT COUNT(*) AS cnt FROM dp_reward_events WHERE source_event_id = 'gs-tm1'`).get() as { cnt: number }).cnt, 1);

    // Clear conflict and verify full 3-member atomic team acceptance
    db.raw.prepare(`DELETE FROM dp_reward_events WHERE id = 'dpevt-conflict'`).run();
    const res = await worker.fetch(
      reviewRequest('https://draftwork-api.test/api/gaming/submissions/gs-tm1/review', rev.token, 'accepted', '203.0.113.42'),
      env,
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as { acceptanceActionId: string; awardedUserIds: string[]; rewardEvents: Array<{ userId: string; status: string }> };
    assert.deepEqual([...body.awardedUserIds].sort(), ['u-tm-1', 'u-tm-2', 'u-tm-3']);
    assert.equal(body.rewardEvents.length, 3);
    assert.ok(body.rewardEvents.every((e) => e.status === 'issued'));

    const evts = db.raw
      .prepare(`SELECT user_id, acceptance_action_id, status FROM dp_reward_events WHERE source_event_id = 'gs-tm1'`)
      .all() as Array<{ user_id: string; acceptance_action_id: string; status: string }>;
    assert.equal(evts.length, 3);
    assert.ok(evts.every((e) => e.acceptance_action_id === body.acceptanceActionId && e.status === 'issued'));
  } finally {
    db.close();
  }
});

test('atomic outbox: daily (150 DP) and rolling 7-day (600 DP) caps record cap_blocked while keeping accepted submission intact', async () => {
  const db = new SqliteD1();
  const env = createEnv(db);
  try {
    const rev = await createAuthReviewer(db, env, 'at-cap-mod', 'moderator', '203.0.113.50');
    insertUser(db, 'u-day-cap');
    insertUser(db, 'u-wk-cap');

    // Fill daily cap for u-day-cap (145 DP today -> 20 DP Nysor quest exceeds 150 DP)
    for (let i = 0; i < 2; i++) {
      const r = await awardDp(db, {
        userId: 'u-day-cap',
        policyKey: 'nysor_contribution',
        requestedAmount: 50,
        sourceSystem: 'nysor',
        sourceEventId: `pre-day-${i}`,
        idempotencyKey: `dp-pre-day-${i}`,
        description: 'Pre daily',
        actorService: 'test',
      });
      assert.equal(r.ok, true);
    }
    const r3 = await awardDp(db, {
      userId: 'u-day-cap',
      policyKey: 'nysor_contribution',
      requestedAmount: 45,
      sourceSystem: 'nysor',
      sourceEventId: 'pre-day-2',
      idempotencyKey: 'dp-pre-day-2',
      description: 'Pre daily 3',
      actorService: 'test',
    });
    assert.equal(r3.ok, true);

    seedNysorQuestAndSubmission(db, { questId: 'nq-dcap', submissionId: 'ns-dcap', userId: 'u-day-cap', creatorId: rev.user.id, difficulty: 'intermediate' });
    const dayRes = await worker.fetch(
      reviewRequest('https://draftwork-api.test/api/nysor/lobby/submissions/ns-dcap/review', rev.token, 'accepted', '203.0.113.51'),
      env,
    );
    assert.equal(dayRes.status, 200);
    const dayBody = (await dayRes.json()) as { status: string; rewardEvents: Array<{ status: string }> };
    assert.equal(dayBody.status, 'accepted');
    assert.equal(dayBody.rewardEvents[0].status, 'cap_blocked');
    const dayEvt = db.raw.prepare(`SELECT status, last_error_code FROM dp_reward_events WHERE source_event_id = 'ns-dcap'`).get() as { status: string; last_error_code: string };
    assert.equal(dayEvt.status, 'cap_blocked');
    assert.equal(dayEvt.last_error_code, 'daily_cap_reached');

    // Fill rolling 7-day cap for u-wk-cap across prior 5 days (590 DP -> 20 DP Nysor quest exceeds 600 DP)
    for (let d = 1; d <= 5; d++) {
      const ts = new Date(Date.now() - d * 24 * 60 * 60 * 1000).toISOString();
      db.raw
        .prepare(
          `INSERT INTO draftwork_points_ledger (
             id, user_id, amount, transaction_type, source_system, source_event_id,
             idempotency_key, request_fingerprint, description, metadata_json, reverses_entry_id,
             actor_user_id, actor_service, created_at
           ) VALUES (?, 'u-wk-cap', ?, 'earn', 'nysor', ?, ?, ?, 'Past day earn', '{}', NULL, NULL, 'test', ?)`,
        )
        .run(`dp-wk-${d}`, d === 5 ? 110 : 120, `wk-${d}`, `ik-wk-${d}`, `fp-wk-${d}`, ts);
    }

    seedNysorQuestAndSubmission(db, { questId: 'nq-wcap', submissionId: 'ns-wcap', userId: 'u-wk-cap', creatorId: rev.user.id, difficulty: 'intermediate' });
    const wkRes = await worker.fetch(
      reviewRequest('https://draftwork-api.test/api/nysor/lobby/submissions/ns-wcap/review', rev.token, 'accepted', '203.0.113.52'),
      env,
    );
    assert.equal(wkRes.status, 200);
    const wkBody = (await wkRes.json()) as { status: string; rewardEvents: Array<{ status: string }> };
    assert.equal(wkBody.status, 'accepted');
    assert.equal(wkBody.rewardEvents[0].status, 'cap_blocked');
    const wkEvt = db.raw.prepare(`SELECT status, last_error_code FROM dp_reward_events WHERE source_event_id = 'ns-wcap'`).get() as { status: string; last_error_code: string };
    assert.equal(wkEvt.status, 'cap_blocked');
    assert.equal(wkEvt.last_error_code, 'weekly_cap_reached');
  } finally {
    db.close();
  }
});

test('atomic outbox: rejection/changes_requested leave 0 reward events, cannot overwrite accepted submission, and cancelled event cannot be retried', async () => {
  const db = new SqliteD1();
  const env = createEnv(db);
  try {
    const rev = await createAuthReviewer(db, env, 'at-rej-mod', 'moderator', '203.0.113.60');
    insertUser(db, 'u-rej-g');
    insertUser(db, 'u-rej-n');
    seedGamingMissionAndSubmission(db, { missionId: 'gm-rej1', submissionId: 'gs-rej1', userId: 'u-rej-g', creatorId: rev.user.id });
    seedNysorQuestAndSubmission(db, { questId: 'nq-rej1', submissionId: 'ns-rej1', userId: 'u-rej-n', creatorId: rev.user.id });

    // Gaming changes_requested -> rejected -> accepted -> attempt reject (409)
    const gCh = await worker.fetch(
      reviewRequest('https://draftwork-api.test/api/gaming/submissions/gs-rej1/review', rev.token, 'changes_requested', '203.0.113.61', 'Need tests'),
      env,
    );
    assert.equal(gCh.status, 200);
    assert.equal((db.raw.prepare(`SELECT COUNT(*) AS cnt FROM dp_reward_events WHERE source_event_id = 'gs-rej1'`).get() as { cnt: number }).cnt, 0);

    const gRej = await worker.fetch(
      reviewRequest('https://draftwork-api.test/api/gaming/submissions/gs-rej1/review', rev.token, 'rejected', '203.0.113.62', 'Invalid proof'),
      env,
    );
    assert.equal(gRej.status, 200);
    assert.equal((db.raw.prepare(`SELECT COUNT(*) AS cnt FROM dp_reward_events WHERE source_event_id = 'gs-rej1'`).get() as { cnt: number }).cnt, 0);

    const gAcc = await worker.fetch(
      reviewRequest('https://draftwork-api.test/api/gaming/submissions/gs-rej1/review', rev.token, 'accepted', '203.0.113.63', 'Fixed and verified'),
      env,
    );
    assert.equal(gAcc.status, 200);

    // Accepted submission cannot be overwritten with rejected
    const gOverwrite = await worker.fetch(
      reviewRequest('https://draftwork-api.test/api/gaming/submissions/gs-rej1/review', rev.token, 'rejected', '203.0.113.64', 'Oops'),
      env,
    );
    assert.equal(gOverwrite.status, 409);

    // Nysor reject leaves 0 reward events
    const nRej = await worker.fetch(
      reviewRequest('https://draftwork-api.test/api/nysor/lobby/submissions/ns-rej1/review', rev.token, 'rejected', '203.0.113.65', 'Incomplete'),
      env,
    );
    assert.equal(nRej.status, 200);
    assert.equal((db.raw.prepare(`SELECT COUNT(*) AS cnt FROM dp_reward_events WHERE source_event_id = 'ns-rej1'`).get() as { cnt: number }).cnt, 0);

    // Cancelled outbox event cannot be processed or retried
    db.raw
      .prepare(
        `INSERT INTO dp_reward_events (
           id, user_id, policy_key, source_system, source_event_id, requested_dp,
           idempotency_key, request_fingerprint, description, metadata_json,
           actor_user_id, actor_service, status, attempts, max_attempts, created_at, updated_at
         ) VALUES ('dpevt-cancel', 'u-rej-n', 'nysor_contribution', 'nysor', 'ns-cancel', 20,
                   'dp-nysor:ns-cancel', 'fp-cancel', 'Cancelled', '{}', NULL, 'test', 'cancelled', 0, 5, '2026-12-25T00:00:00Z', '2026-12-25T00:00:00Z')`,
      )
      .run();
    const procCancel = await processRewardEventById(db, 'dpevt-cancel');
    assert.equal(procCancel.status, 'cancelled');
    assert.equal(procCancel.awarded, false);

    const retryCancel = await retryRewardEvent(db, { eventId: 'dpevt-cancel', actorUserId: rev.user.id, actorRole: 'moderator' });
    assert.equal(retryCancel.ok, false);
    assert.equal(retryCancel.status, 409);
    assert.equal(retryCancel.code, 'event_cancelled');
  } finally {
    db.close();
  }
});
