import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { GAMING_SEPARATION_INVARIANTS } from '../../src/lib/ecoGaming.ts';
import { handleV7GamingWorkerRoute } from './v7Gaming.ts';
import type { D1Database, D1PreparedStatement, D1Result, Env } from './types.ts';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as {
  DatabaseSync: new (filename: string) => {
    exec(sql: string): void;
    prepare(sql: string): {
      all(...params: unknown[]): Array<Record<string, unknown>>;
      get(...params: unknown[]): Record<string, unknown> | undefined;
      run(...params: unknown[]): { changes: number };
    };
    close(): void;
  };
};

function createLeaderboardD1(): { db: InstanceType<typeof DatabaseSync>; d1: D1Database } {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT NOT NULL, display_name TEXT NOT NULL);
    CREATE TABLE gaming_missions (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, track TEXT NOT NULL,
      season_id TEXT NOT NULL, points_reward INTEGER NOT NULL
    );
    CREATE TABLE gaming_mission_teams (id TEXT PRIMARY KEY);
    CREATE TABLE gaming_mission_team_members (
      team_id TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY (team_id, user_id)
    );
    CREATE TABLE gaming_submissions (
      id TEXT PRIMARY KEY, mission_id TEXT NOT NULL, user_id TEXT NOT NULL,
      team_id TEXT, status TEXT NOT NULL
    );
  `);

  const makeStatement = (sql: string, params: unknown[] = []) => ({
    bind(...values: unknown[]) {
      return makeStatement(sql, values);
    },
    async all<T = unknown>() {
      return { results: db.prepare(sql).all(...params) as T[], success: true, meta: { changes: 0 } };
    },
    async first<T = unknown>() {
      return (db.prepare(sql).get(...params) as T | undefined) ?? null;
    },
    async run<T = unknown>() {
      const result = db.prepare(sql).run(...params);
      return { results: [], success: true, meta: { changes: Number(result.changes) } } as D1Result<T>;
    },
  });

  return {
    db,
    d1: {
      prepare(query: string) {
        return makeStatement(query) as unknown as D1PreparedStatement;
      },
      async batch<T = unknown>(statements: D1PreparedStatement[]) {
        const results: D1Result<T>[] = [];
        db.exec('BEGIN');
        try {
          for (const statement of statements) {
            results.push(await statement.run() as D1Result<T>);
          }
          db.exec('COMMIT');
          return results;
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      },
    } as D1Database,
  };
}

const dummyEnv = { ALLOWED_ORIGINS: 'http://localhost:3000' } as unknown as Env;

test('Worker v7 Gaming parity serves metadata and enforces 401/403 before 501 migration_pending', async () => {
  const req = (path: string, method = 'GET') => new Request(`https://api.example.com${path}`, { method });
  const unauth = async () => ({
    user: null,
    response: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }),
  });
  const regularUser = async () => ({
    user: { id: 'u1', platform_role: 'user' } as never,
    response: null,
  });
  const moderatorUser = async () => ({
    user: { id: 'm1', platform_role: 'moderator' } as never,
    response: null,
  });

  // Public pure contract metadata succeeds without DB
  const meta = await handleV7GamingWorkerRoute(req('/api/gaming/meta'), dummyEnv, '/api/gaming/meta', 'GET', unauth);
  assert.equal(meta?.status, 200);

  // Unauthenticated callers get 401 (never 501 leak)
  assert.equal((await handleV7GamingWorkerRoute(req('/api/gaming/me'), dummyEnv, '/api/gaming/me', 'GET', unauth))?.status, 401);
  assert.equal(
    (await handleV7GamingWorkerRoute(req('/api/gaming/missions/x/submissions', 'POST'), dummyEnv, '/api/gaming/missions/x/submissions', 'POST', unauth))?.status,
    401,
  );
  assert.equal(
    (await handleV7GamingWorkerRoute(req('/api/gaming/submissions/s1/review', 'POST'), dummyEnv, '/api/gaming/submissions/s1/review', 'POST', unauth))?.status,
    401,
  );

  // Regular user gets 403 on moderator review endpoint
  assert.equal(
    (await handleV7GamingWorkerRoute(req('/api/gaming/submissions/s1/review', 'POST'), dummyEnv, '/api/gaming/submissions/s1/review', 'POST', regularUser))?.status,
    403,
  );

  // Authorized calls return honest 501 migration_pending until 0014 is applied
  const modReview = await handleV7GamingWorkerRoute(
    req('/api/gaming/submissions/s1/review', 'POST'),
    dummyEnv,
    '/api/gaming/submissions/s1/review',
    'POST',
    moderatorUser,
  );
  assert.equal(modReview?.status, 501);
  const body = (await modReview?.json()) as { status: string; requiredMigration: string };
  assert.equal(body.status, 'migration_pending');
  assert.equal(body.requiredMigration, '0014_v7_draftwork_gaming.sql');

  const missions501 = await handleV7GamingWorkerRoute(req('/api/gaming/missions'), dummyEnv, '/api/gaming/missions', 'GET', unauth);
  assert.equal(missions501?.status, 501);
});


test('Gaming leaderboard aggregates accepted solo and team XP in D1 and returns only scoped top entries', async () => {
  const { db, d1 } = createLeaderboardD1();
  try {
    const currentSeason = GAMING_SEPARATION_INVARIANTS.currentSeasonId;
    db.prepare('INSERT INTO users (id, username, display_name) VALUES (?, ?, ?)').run('u1', 'solo-user', 'Solo User');
    db.prepare('INSERT INTO users (id, username, display_name) VALUES (?, ?, ?)').run('u2', 'team-one', 'Team One');
    db.prepare('INSERT INTO users (id, username, display_name) VALUES (?, ?, ?)').run('u3', 'team-two', 'Team Two');

    const insertMission = db.prepare(
      'INSERT INTO gaming_missions (id, title, track, season_id, points_reward) VALUES (?, ?, ?, ?, ?)',
    );
    insertMission.run('m-eng-current', 'Engineering Current', 'engineering', currentSeason, 100);
    insertMission.run('m-eng-old', 'Engineering Previous', 'engineering', 'season-before-current', 200);
    insertMission.run('m-nysor-current', 'Nysor Current', 'nysor', currentSeason, 30);

    db.prepare('INSERT INTO gaming_mission_teams (id) VALUES (?)').run('team-a');
    db.prepare('INSERT INTO gaming_mission_team_members (team_id, user_id) VALUES (?, ?)').run('team-a', 'u2');
    db.prepare('INSERT INTO gaming_mission_team_members (team_id, user_id) VALUES (?, ?)').run('team-a', 'u3');

    const insertSubmission = db.prepare(
      'INSERT INTO gaming_submissions (id, mission_id, user_id, team_id, status) VALUES (?, ?, ?, ?, ?)',
    );
    insertSubmission.run('s-solo', 'm-eng-current', 'u1', null, 'accepted');
    insertSubmission.run('s-team', 'm-eng-current', 'u1', 'team-a', 'accepted');
    insertSubmission.run('s-old', 'm-eng-old', 'u2', null, 'accepted');
    insertSubmission.run('s-nysor', 'm-nysor-current', 'u1', null, 'accepted');
    insertSubmission.run('s-rejected', 'm-eng-current', 'u1', null, 'rejected');

    const request = (scope: string, track = '') =>
      new Request(
        `https://api.example.com/api/gaming/leaderboards?scope=${encodeURIComponent(scope)}&track=${encodeURIComponent(track)}`,
      );
    const unauth = async () => ({
      user: null,
      response: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }),
    });
    const env = { DB: d1 } as unknown as Env;

    const seasonResponse = await handleV7GamingWorkerRoute(
      request('season'), env, '/api/gaming/leaderboards', 'GET', unauth,
    );
    assert.equal(seasonResponse?.status, 200);
    const seasonBody = await seasonResponse!.json() as {
      entries: Array<{
        userId: string;
        scopedPoints: number;
        totalPoints: number;
        completedMissions: number;
      }>;
    };
    assert.deepEqual(
      seasonBody.entries.map((entry) => [entry.userId, entry.scopedPoints, entry.totalPoints, entry.completedMissions]),
      [
        ['u1', 130, 130, 2],
        ['u2', 100, 300, 2],
        ['u3', 100, 100, 1],
      ],
    );

    const trackResponse = await handleV7GamingWorkerRoute(
      request('track', 'nysor'), env, '/api/gaming/leaderboards', 'GET', unauth,
    );
    assert.equal(trackResponse?.status, 200);
    const trackBody = await trackResponse!.json() as {
      entries: Array<{ userId: string; scopedPoints: number; totalPoints: number }>;
    };
    assert.deepEqual(trackBody.entries.map((entry) => [entry.userId, entry.scopedPoints, entry.totalPoints]), [
      ['u1', 30, 130],
    ]);

    const overallResponse = await handleV7GamingWorkerRoute(
      request('overall'), env, '/api/gaming/leaderboards', 'GET', unauth,
    );
    assert.equal(overallResponse?.status, 200);
    const overallBody = await overallResponse!.json() as {
      entries: Array<{ userId: string; scopedPoints: number; totalPoints: number }>;
    };
    assert.deepEqual(overallBody.entries.map((entry) => [entry.userId, entry.scopedPoints, entry.totalPoints]), [
      ['u2', 300, 300],
      ['u1', 130, 130],
      ['u3', 100, 100],
    ]);
  } finally {
    db.close();
  }
});
