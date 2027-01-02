import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { handleV7GamingWorkerRoute } from './v7Gaming.ts';
import { handleV8NysorLobbyWorkerRoute } from './v8NysorLobby.ts';
import { handlePhase26WorkerRoute } from './phase26.ts';
import { handleV3WorkerRoute } from './v3.ts';
import worker from './index.ts';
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

function seedCore(db: DatabaseSync) {
  db.exec(`
    INSERT INTO users (id, username, display_name, email, password_hash, bio, location, availability, skills_json, platform_role, is_demo, created_at, updated_at) VALUES
      ('u-alice', 'alice', 'Alice', 'alice@example.com', 'h', '', '', 'open', '[]', 'user', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
      ('u-bob', 'bob', 'Bob', 'bob@example.com', 'h', '', '', 'open', '["TypeScript","SQLite"]', 'user', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
      ('u-carol', 'carol', 'Carol', 'carol@example.com', 'h', '', '', 'open', '[]', 'user', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
      ('u-mod', 'mod', 'Moderator', 'mod@example.com', 'h', '', '', 'open', '[]', 'moderator', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    INSERT INTO projects (id, owner_id, slug, name, short_description, full_description, category, project_type, maturity_level, difficulty, visibility, is_demo, last_activity_at, created_at, updated_at) VALUES
      ('p-1', 'u-alice', 'core-tool', 'Core Tool', 'Short', 'Long description', 'tools', 'existing_repo', 'active', 'intermediate', 'public', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    INSERT INTO project_discussions (id, project_id, user_id, title, content, kind, created_at, updated_at) VALUES
      ('d-1', 'p-1', 'u-alice', 'Welcome thread', 'Opening discussion.', 'discussion', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
  `);
}

test('Audit routes enforce 401/403 before 501 migration_pending on baseline-only D1 (0001–0004)', async () => {
  const { db, d1 } = createSqliteD1(ALL_MIGRATIONS.slice(0, 4));
  seedCore(db);
  const env = { DB: d1, ALLOWED_ORIGINS: 'http://localhost:3000' } as unknown as Env;
  const unauth = makeAuth(null);
  const alice = makeAuth({ id: 'u-alice', username: 'alice', display_name: 'Alice', platform_role: 'user' });
  const bob = makeAuth({ id: 'u-bob', username: 'bob', display_name: 'Bob', platform_role: 'user' });

  // Gaming
  assert.equal((await handleV7GamingWorkerRoute(jsonReq('/api/gaming/missions/x/teams', 'POST', { name: 'Alpha' }), env, '/api/gaming/missions/x/teams', 'POST', unauth))?.status, 401);
  assert.equal((await handleV7GamingWorkerRoute(jsonReq('/api/gaming/missions/x/teams/t1/join', 'POST', { responsibility: 'QA' }), env, '/api/gaming/missions/x/teams/t1/join', 'POST', unauth))?.status, 401);

  // Nysor
  assert.equal((await handleV8NysorLobbyWorkerRoute(jsonReq('/api/nysor/lobby/submissions/s1/verify-github', 'POST'), env, '/api/nysor/lobby/submissions/s1/verify-github', 'POST', unauth))?.status, 401);
  assert.equal((await handleV8NysorLobbyWorkerRoute(jsonReq('/api/nysor/lobby/roster'), env, '/api/nysor/lobby/roster', 'GET', unauth))?.status, 501);

  // Phase 2-6 / 0017 GitHub connection
  assert.equal((await handlePhase26WorkerRoute(jsonReq('/api/github/connection'), env, '/api/github/connection', 'GET', unauth))?.status, 401);
  assert.equal((await handlePhase26WorkerRoute(jsonReq('/api/github/connection', 'DELETE'), env, '/api/github/connection', 'DELETE', unauth))?.status, 401);
  const ghGet = await handlePhase26WorkerRoute(jsonReq('/api/github/connection'), env, '/api/github/connection', 'GET', alice);
  assert.equal(ghGet?.status, 200);
  assert.equal(((await ghGet?.json()) as { account: null; migrationPending: string }).migrationPending, '0017_github_account_linking.sql');
  assert.equal((await handlePhase26WorkerRoute(jsonReq('/api/github/connection', 'DELETE'), env, '/api/github/connection', 'DELETE', alice))?.status, 501);

  // Phase 2-6 authz before 501
  assert.equal((await handlePhase26WorkerRoute(jsonReq('/api/invitations/mine'), env, '/api/invitations/mine', 'GET', unauth))?.status, 401);
  assert.equal((await handlePhase26WorkerRoute(jsonReq('/api/invitations/mine'), env, '/api/invitations/mine', 'GET', alice))?.status, 501);
  assert.equal((await handlePhase26WorkerRoute(jsonReq('/api/projects/core-tool/invitations'), env, '/api/projects/core-tool/invitations', 'GET', bob))?.status, 403);
  assert.equal((await handlePhase26WorkerRoute(jsonReq('/api/projects/core-tool/docs', 'POST', { title: 'Guide' }), env, '/api/projects/core-tool/docs', 'POST', bob))?.status, 403);
  assert.equal((await handlePhase26WorkerRoute(jsonReq('/api/projects/core-tool/docs'), env, '/api/projects/core-tool/docs', 'GET', unauth))?.status, 401);
  assert.equal((await handlePhase26WorkerRoute(jsonReq('/api/projects/core-tool/docs'), env, '/api/projects/core-tool/docs', 'GET', alice))?.status, 501);
  assert.equal((await handlePhase26WorkerRoute(jsonReq('/api/projects/core-tool/updates', 'POST', { completedSummary: 'Done' }), env, '/api/projects/core-tool/updates', 'POST', bob))?.status, 403);

  // v3 auth before 501
  assert.equal((await handleV3WorkerRoute(jsonReq('/api/mentorship/plans'), env, '/api/mentorship/plans', 'GET', unauth))?.status, 401);
  assert.equal((await handleV3WorkerRoute(jsonReq('/api/mentorship/plans'), env, '/api/mentorship/plans', 'GET', alice))?.status, 501);
  assert.equal((await handleV3WorkerRoute(jsonReq('/api/opportunities/mine'), env, '/api/opportunities/mine', 'GET', unauth))?.status, 401);
  assert.equal((await handleV3WorkerRoute(jsonReq('/api/talent/preferences'), env, '/api/talent/preferences', 'GET', unauth))?.status, 401);
  assert.equal((await handleV3WorkerRoute(jsonReq('/api/talent/discover'), env, '/api/talent/discover', 'GET', unauth))?.status, 401);
  assert.equal((await handleV3WorkerRoute(jsonReq('/api/api-keys'), env, '/api/api-keys', 'GET', unauth))?.status, 401);
  assert.equal((await handleV3WorkerRoute(jsonReq('/api/api-keys'), env, '/api/api-keys', 'GET', alice))?.status, 501);

  db.close();
});

test('Audit routes execute full D1 CRUD parity across gaming, nysor, phase26, and v3 (0001–0018)', async () => {
  const { db, d1 } = createSqliteD1(ALL_MIGRATIONS);
  seedCore(db);
  db.exec(`
    INSERT INTO gaming_missions (id, slug, title, track, difficulty, summary, description, points_reward, is_team_mission, max_team_size, season_id, created_by_user_id, created_at) VALUES
      ('gm-team', 'team-audit', 'Team Audit Mission', 'engineering', 'intermediate', 'Summary text', 'Full description text', 80, 1, 2, 'season-2026-q4', 'u-mod', '2026-01-01T00:00:00Z');
  `);
  const env = { DB: d1, ALLOWED_ORIGINS: 'http://localhost:3000' } as unknown as Env;
  const unauth = makeAuth(null);
  const alice = makeAuth({ id: 'u-alice', username: 'alice', display_name: 'Alice', platform_role: 'user' });
  const bob = makeAuth({ id: 'u-bob', username: 'bob', display_name: 'Bob', platform_role: 'user' });
  const carol = makeAuth({ id: 'u-carol', username: 'carol', display_name: 'Carol', platform_role: 'user' });
  const mod = makeAuth({ id: 'u-mod', username: 'mod', display_name: 'Moderator', platform_role: 'moderator' });

  // --- v7Gaming: teams, join, /submissions alias, detail filtering ---
  const createTeam = await handleV7GamingWorkerRoute(
    jsonReq('/api/gaming/missions/team-audit/teams', 'POST', { name: 'Alpha Squad', goalNote: 'Audit all parsers', responsibility: 'Lead' }),
    env,
    '/api/gaming/missions/team-audit/teams',
    'POST',
    alice,
  );
  assert.equal(createTeam?.status, 201);
  const teamId = ((await createTeam?.json()) as { team: { id: string } }).team.id;

  // Duplicate name / already member -> 409
  assert.equal((await handleV7GamingWorkerRoute(jsonReq('/api/gaming/missions/team-audit/teams', 'POST', { name: 'alpha squad' }), env, '/api/gaming/missions/team-audit/teams', 'POST', bob))?.status, 409);
  assert.equal((await handleV7GamingWorkerRoute(jsonReq('/api/gaming/missions/team-audit/teams', 'POST', { name: 'Beta Squad' }), env, '/api/gaming/missions/team-audit/teams', 'POST', alice))?.status, 409);

  // Bob joins, Carol hits max_team_size=2 -> 409
  assert.equal((await handleV7GamingWorkerRoute(jsonReq(`/api/gaming/missions/team-audit/teams/${teamId}/join`, 'POST', { responsibility: 'Test fixtures' }), env, `/api/gaming/missions/team-audit/teams/${teamId}/join`, 'POST', bob))?.status, 200);
  assert.equal((await handleV7GamingWorkerRoute(jsonReq(`/api/gaming/missions/team-audit/teams/${teamId}/join`, 'POST', { responsibility: 'Extra reviewer' }), env, `/api/gaming/missions/team-audit/teams/${teamId}/join`, 'POST', carol))?.status, 409);

  // Carol cannot submit on Alice/Bob's team -> 403
  assert.equal(
    (await handleV7GamingWorkerRoute(
      jsonReq('/api/gaming/missions/team-audit/submissions', 'POST', { teamId, summary: 'Unauthorized cross-team evidence attempt.', evidenceUrl: 'https://github.com/cold-owl/project-nysor/issues/1' }),
      env,
      '/api/gaming/missions/team-audit/submissions',
      'POST',
      carol,
    ))?.status,
    403,
  );

  // Alice submits via /submissions alias
  const teamSub = await handleV7GamingWorkerRoute(
    jsonReq('/api/gaming/missions/team-audit/submissions', 'POST', { teamId, summary: 'Completed parser audit with repro cases.', evidenceUrl: 'https://github.com/cold-owl/project-nysor/issues/2' }),
    env,
    '/api/gaming/missions/team-audit/submissions',
    'POST',
    alice,
  );
  assert.equal(teamSub?.status, 201);

  // Detail visibility: anon sees 0 subs, bob sees 0, alice sees 1, mod sees 1 with canReview=true
  const detailAnon = (await (await handleV7GamingWorkerRoute(jsonReq('/api/gaming/missions/team-audit'), env, '/api/gaming/missions/team-audit', 'GET', unauth))?.json()) as { teams: unknown[]; submissions: unknown[]; canReview: boolean };
  assert.equal(detailAnon.teams.length, 1);
  assert.equal(detailAnon.submissions.length, 0);
  assert.equal(detailAnon.canReview, false);

  const detailAlice = (await (await handleV7GamingWorkerRoute(jsonReq('/api/gaming/missions/team-audit'), env, '/api/gaming/missions/team-audit', 'GET', alice))?.json()) as { submissions: unknown[] };
  assert.equal(detailAlice.submissions.length, 1);

  const detailMod = (await (await handleV7GamingWorkerRoute(jsonReq('/api/gaming/missions/team-audit'), env, '/api/gaming/missions/team-audit', 'GET', mod))?.json()) as { submissions: unknown[]; canReview: boolean };
  assert.equal(detailMod.submissions.length, 1);
  assert.equal(detailMod.canReview, true);

  // --- v8NysorLobby: /submissions alias, verify-github honest 501, roster ---
  const questRes = await handleV8NysorLobbyWorkerRoute(
    jsonReq('/api/nysor/lobby/quests', 'POST', { title: 'Audit graph walker', specialization: 'graphs', difficulty: 'beginner', objective: 'Check bounds.' }),
    env,
    '/api/nysor/lobby/quests',
    'POST',
    mod,
  );
  assert.equal(questRes?.status, 201);
  const questSlug = ((await questRes?.json()) as { slug: string }).slug;

  const nysorSub = await handleV8NysorLobbyWorkerRoute(
    jsonReq(`/api/nysor/lobby/quests/${questSlug}/submissions`, 'POST', { summary: 'Verified bounds with minimal C++ test harness.', evidenceUrl: 'https://github.com/cold-owl/project-nysor/pull/10' }),
    env,
    `/api/nysor/lobby/quests/${questSlug}/submissions`,
    'POST',
    alice,
  );
  assert.equal(nysorSub?.status, 201);
  const nysorSubBody = (await nysorSub?.json()) as { submission: { id: string; githubVerification: { status: string } } };
  assert.equal(nysorSubBody.submission.githubVerification.status, 'unverified');

  // Revision targeting someone else's submission rejected
  assert.equal(
    (await handleV8NysorLobbyWorkerRoute(
      jsonReq(`/api/nysor/lobby/quests/${questSlug}/submissions`, 'POST', {
        summary: 'Attempted revision targeting another user submission.',
        evidenceUrl: 'https://github.com/cold-owl/project-nysor/pull/11',
        revisionOfSubmissionId: nysorSubBody.submission.id,
      }),
      env,
      `/api/nysor/lobby/quests/${questSlug}/submissions`,
      'POST',
      bob,
    ))?.status,
    400,
  );

  // verify-github returns 404 for unknown, honest 501 provider_unconfigured for real submission
  assert.equal((await handleV8NysorLobbyWorkerRoute(jsonReq('/api/nysor/lobby/submissions/nope/verify-github', 'POST'), env, '/api/nysor/lobby/submissions/nope/verify-github', 'POST', alice))?.status, 404);
  const verifyGh = await handleV8NysorLobbyWorkerRoute(jsonReq(`/api/nysor/lobby/submissions/${nysorSubBody.submission.id}/verify-github`, 'POST'), env, `/api/nysor/lobby/submissions/${nysorSubBody.submission.id}/verify-github`, 'POST', alice);
  assert.equal(verifyGh?.status, 501);
  assert.equal(((await verifyGh?.json()) as { status: string }).status, 'provider_unconfigured');

  const roster = await handleV8NysorLobbyWorkerRoute(jsonReq('/api/nysor/lobby/roster'), env, '/api/nysor/lobby/roster', 'GET', unauth);
  assert.equal(roster?.status, 200);

  // --- phase26: GitHub connection (0017), Invitations, Reactions, Onboarding, Docs/ADRs/RFCs/Changelog, GitHub link, Updates ---
  db.exec(`
    INSERT INTO github_identities (id, user_id, github_user_id, github_username, github_url, created_at, updated_at) VALUES
      ('ghi-1', 'u-alice', '12345', 'alice-gh', 'https://github.com/alice-gh', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
  `);
  const ghConn = await handlePhase26WorkerRoute(jsonReq('/api/github/connection'), env, '/api/github/connection', 'GET', alice);
  assert.equal(ghConn?.status, 200);
  assert.equal(((await ghConn?.json()) as { account: { login: string } }).account.login, 'alice-gh');
  assert.equal((await handlePhase26WorkerRoute(jsonReq('/api/github/connection', 'DELETE'), env, '/api/github/connection', 'DELETE', alice))?.status, 200);
  assert.equal(((await (await handlePhase26WorkerRoute(jsonReq('/api/github/connection'), env, '/api/github/connection', 'GET', alice))?.json()) as { account: null }).account, null);

  // Invitations: alice invites bob, duplicate pending -> 409, bob accepts
  const invRes = await handlePhase26WorkerRoute(jsonReq('/api/projects/core-tool/invitations', 'POST', { inviteeUserId: 'u-bob', role: 'contributor', message: 'Welcome!' }), env, '/api/projects/core-tool/invitations', 'POST', alice);
  assert.equal(invRes?.status, 201);
  const invId = ((await invRes?.json()) as { invitation: { id: string } }).invitation.id;
  assert.equal((await handlePhase26WorkerRoute(jsonReq('/api/projects/core-tool/invitations', 'POST', { inviteeUserId: 'u-bob', role: 'contributor' }), env, '/api/projects/core-tool/invitations', 'POST', alice))?.status, 409);
  assert.equal(((await (await handlePhase26WorkerRoute(jsonReq('/api/invitations/mine'), env, '/api/invitations/mine', 'GET', bob))?.json()) as { invitations: unknown[] }).invitations.length, 1);
  assert.equal((await handlePhase26WorkerRoute(jsonReq(`/api/invitations/${invId}/respond`, 'POST', { decision: 'accepted' }), env, `/api/invitations/${invId}/respond`, 'POST', bob))?.status, 200);

  // Invite carol and withdraw
  const inv2 = (await (await handlePhase26WorkerRoute(jsonReq('/api/projects/core-tool/invitations', 'POST', { inviteeUserId: 'u-carol', role: 'reviewer' }), env, '/api/projects/core-tool/invitations', 'POST', alice))?.json()) as { invitation: { id: string } };
  assert.equal((await handlePhase26WorkerRoute(jsonReq(`/api/projects/core-tool/invitations/${inv2.invitation.id}`, 'DELETE'), env, `/api/projects/core-tool/invitations/${inv2.invitation.id}`, 'DELETE', alice))?.status, 200);

  // Discussion reactions toggle
  const reactOn = (await (await handlePhase26WorkerRoute(jsonReq('/api/projects/core-tool/discussions/d-1/react', 'POST', { reaction: 'rocket' }), env, '/api/projects/core-tool/discussions/d-1/react', 'POST', bob))?.json()) as { active: boolean; count: number };
  assert.equal(reactOn.active, true);
  assert.equal(reactOn.count, 1);
  const reactGet = (await (await handlePhase26WorkerRoute(jsonReq('/api/projects/core-tool/discussions/reactions'), env, '/api/projects/core-tool/discussions/reactions', 'GET', bob))?.json()) as { reactions: Record<string, Record<string, { count: number; mine: boolean }>> };
  assert.equal(reactGet.reactions['d-1'].rocket.mine, true);

  // Onboarding create + toggle
  const onbItem = (await (await handlePhase26WorkerRoute(jsonReq('/api/projects/core-tool/onboarding', 'POST', { title: 'Run unit tests' }), env, '/api/projects/core-tool/onboarding', 'POST', alice))?.json()) as { item: { id: string } };
  assert.equal(((await (await handlePhase26WorkerRoute(jsonReq(`/api/projects/core-tool/onboarding/${onbItem.item.id}/toggle`, 'POST'), env, `/api/projects/core-tool/onboarding/${onbItem.item.id}/toggle`, 'POST', bob))?.json()) as { completed: boolean }).completed, true);

  // Knowledge: docs, ADRs, RFCs, changelog (carol non-member blocked 403)
  assert.equal((await handlePhase26WorkerRoute(jsonReq('/api/projects/core-tool/docs', 'POST', { title: 'Forbidden' }), env, '/api/projects/core-tool/docs', 'POST', carol))?.status, 403);
  assert.equal((await handlePhase26WorkerRoute(jsonReq('/api/projects/core-tool/docs', 'POST', { section: 'Setup', title: 'Local Dev', contentMarkdown: '# Setup' }), env, '/api/projects/core-tool/docs', 'POST', bob))?.status, 201);
  assert.equal((await handlePhase26WorkerRoute(jsonReq('/api/projects/core-tool/adrs', 'POST', { title: 'Use D1 SQLite', status: 'accepted' }), env, '/api/projects/core-tool/adrs', 'POST', bob))?.status, 201);
  assert.equal((await handlePhase26WorkerRoute(jsonReq('/api/projects/core-tool/rfcs', 'POST', { title: 'Add batching', status: 'open' }), env, '/api/projects/core-tool/rfcs', 'POST', bob))?.status, 201);
  assert.equal((await handlePhase26WorkerRoute(jsonReq('/api/projects/core-tool/changelog', 'POST', { versionLabel: '1.0.0', title: 'Initial release' }), env, '/api/projects/core-tool/changelog', 'POST', bob))?.status, 403);
  assert.equal((await handlePhase26WorkerRoute(jsonReq('/api/projects/core-tool/changelog', 'POST', { versionLabel: '1.0.0', title: 'Initial release' }), env, '/api/projects/core-tool/changelog', 'POST', alice))?.status, 201);

  // GitHub repo link & async team updates
  assert.equal((await handlePhase26WorkerRoute(jsonReq('/api/projects/core-tool/github/link', 'POST', { repoUrl: 'https://github.com/cold-owl/Nexwork' }), env, '/api/projects/core-tool/github/link', 'POST', alice))?.status, 201);
  assert.equal((await handlePhase26WorkerRoute(jsonReq('/api/projects/core-tool/github/link'), env, '/api/projects/core-tool/github/link', 'GET', unauth))?.status, 401);
  assert.equal(((await (await handlePhase26WorkerRoute(jsonReq('/api/projects/core-tool/github/link'), env, '/api/projects/core-tool/github/link', 'GET', alice))?.json()) as { linkedRepo: { repo: string } }).linkedRepo.repo, 'Nexwork');
  assert.equal((await handlePhase26WorkerRoute(jsonReq('/api/projects/core-tool/updates', 'POST', { completedSummary: 'Shipped route audit.' }), env, '/api/projects/core-tool/updates', 'POST', bob))?.status, 201);

  // --- v3: mentorship plans & resources, orgs, opportunities & review mapping, talent, api-keys ---
  const planRes = await handleV3WorkerRoute(jsonReq('/api/mentorship/plans', 'POST', { title: 'Learn Workers', focusArea: 'Backend', milestones: ['Read docs', 'Write tests'] }), env, '/api/mentorship/plans', 'POST', alice);
  assert.equal(planRes?.status, 201);
  const plan = ((await planRes?.json()) as { plan: { id: string; milestones: Array<{ id: string }> } }).plan;
  const toggled = (await (await handleV3WorkerRoute(jsonReq(`/api/mentorship/plans/${plan.id}/milestones/${plan.milestones[0].id}/toggle`, 'POST'), env, `/api/mentorship/plans/${plan.id}/milestones/${plan.milestones[0].id}/toggle`, 'POST', alice))?.json()) as { plan: { progressPercent: number } };
  assert.equal(toggled.plan.progressPercent, 50);

  assert.equal((await handleV3WorkerRoute(jsonReq('/api/mentorship/resources', 'POST', { title: 'D1 Guide', url: 'https://developers.cloudflare.com/d1/', topic: 'sqlite' }), env, '/api/mentorship/resources', 'POST', alice))?.status, 201);
  assert.equal(((await (await handleV3WorkerRoute(jsonReq('/api/mentorship/resources'), env, '/api/mentorship/resources', 'GET', unauth))?.json()) as { resources: unknown[] }).resources.length, 1);

  // Organization members, projects, teams (seed org owned by alice)
  db.exec(`
    INSERT INTO organizations (id, slug, name, description, created_by_user_id, created_at, updated_at) VALUES
      ('org-1', 'draft-labs', 'Draft Labs', 'Open engineering org', 'u-alice', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    INSERT INTO organization_members (id, organization_id, user_id, role, status, joined_at) VALUES
      ('om-1', 'org-1', 'u-alice', 'owner', 'active', '2026-01-01T00:00:00Z');
  `);
  assert.equal((await handleV3WorkerRoute(jsonReq('/api/organizations/draft-labs/members', 'POST', { username: 'bob', role: 'admin' }), env, '/api/organizations/draft-labs/members', 'POST', alice))?.status, 201);
  assert.equal((await handleV3WorkerRoute(jsonReq('/api/organizations/draft-labs/members', 'POST', { username: 'carol', role: 'member' }), env, '/api/organizations/draft-labs/members', 'POST', carol))?.status, 403);
  assert.equal((await handleV3WorkerRoute(jsonReq('/api/organizations/draft-labs/projects', 'POST', { projectSlug: 'core-tool' }), env, '/api/organizations/draft-labs/projects', 'POST', alice))?.status, 201);
  assert.equal((await handleV3WorkerRoute(jsonReq('/api/organizations/draft-labs/teams', 'POST', { name: 'Platform' }), env, '/api/organizations/draft-labs/teams', 'POST', alice))?.status, 201);

  // Opportunities apply, status, review (shortlisted -> reviewing/shortlisted=1), withdraw
  db.exec(`
    INSERT INTO opportunities (id, organization_id, project_id, created_by_user_id, title, role_title, compensation_type, compensation_summary, description, required_skills_json, eligibility, availability_expectation, status, created_at, updated_at) VALUES
      ('opp-1', 'org-1', 'p-1', 'u-alice', 'Build Worker Routes', 'Backend Dev', 'unpaid_open_source', 'Portfolio credit', 'Work on D1 handlers.', '["TypeScript"]', 'Open', '5h/wk', 'published', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
  `);
  const applyRes = await handleV3WorkerRoute(jsonReq('/api/opportunities/opp-1/apply', 'POST', { coverNote: 'I built similar D1 workers before.' }), env, '/api/opportunities/opp-1/apply', 'POST', bob);
  assert.equal(applyRes?.status, 201);
  const appId = ((await applyRes?.json()) as { application: { id: string } }).application.id;
  assert.equal((await handleV3WorkerRoute(jsonReq('/api/opportunities/opp-1/apply', 'POST', { coverNote: 'Duplicate attempt here.' }), env, '/api/opportunities/opp-1/apply', 'POST', bob))?.status, 409);

  // Review alias 'shortlisted' maps cleanly to D1 CHECK constraint status='reviewing', shortlisted=1
  const reviewRes = await handleV3WorkerRoute(jsonReq(`/api/opportunities/opp-1/applications/${appId}/review`, 'POST', { status: 'shortlisted', reviewerFeedback: 'Strong fit' }), env, `/api/opportunities/opp-1/applications/${appId}/review`, 'POST', alice);
  assert.equal(reviewRes?.status, 200);
  const reviewBody = (await reviewRes?.json()) as { application: { status: string; shortlisted: boolean } };
  assert.equal(reviewBody.application.status, 'reviewing');
  assert.equal(reviewBody.application.shortlisted, true);

  assert.equal(((await (await handleV3WorkerRoute(jsonReq('/api/opportunities/mine'), env, '/api/opportunities/mine', 'GET', alice))?.json()) as { opportunities: Array<{ applicationsCount: number }> }).opportunities[0].applicationsCount, 1);
  assert.equal(((await (await handleV3WorkerRoute(jsonReq('/api/opportunities/applications/mine'), env, '/api/opportunities/applications/mine', 'GET', bob))?.json()) as { applications: unknown[] }).applications.length, 1);
  assert.equal((await handleV3WorkerRoute(jsonReq(`/api/opportunities/opp-1/applications/${appId}`, 'DELETE'), env, `/api/opportunities/opp-1/applications/${appId}`, 'DELETE', bob))?.status, 200);
  assert.equal((await handleV3WorkerRoute(jsonReq('/api/opportunities/opp-1/status', 'PATCH', { status: 'paused' }), env, '/api/opportunities/opp-1/status', 'PATCH', alice))?.status, 200);

  // Talent preferences & opt-in discovery
  assert.equal((await handleV3WorkerRoute(jsonReq('/api/talent/preferences', 'PUT', { discoverable: true, desiredRoles: ['Backend Engineer'] }), env, '/api/talent/preferences', 'PUT', bob))?.status, 200);
  const disc = (await (await handleV3WorkerRoute(jsonReq('/api/talent/discover?skill=TypeScript'), env, '/api/talent/discover', 'GET', alice))?.json()) as { developers: Array<{ username: string }> };
  assert.equal(disc.developers.length, 1);
  assert.equal(disc.developers[0].username, 'bob');

  // API keys: plaintext shown once, only SHA-256 hash stored, revocable
  const keyRes = await handleV3WorkerRoute(jsonReq('/api/api-keys', 'POST', { label: 'CI runner', scopes: ['read:projects'] }), env, '/api/api-keys', 'POST', alice);
  assert.equal(keyRes?.status, 201);
  const keyBody = (await keyRes?.json()) as { key: { id: string }; plaintextKeyOnce: string };
  assert.match(keyBody.plaintextKeyOnce, /^dwk_/);
  const stored = db.prepare('SELECT key_hash FROM api_keys WHERE id = ?').get(keyBody.key.id) as { key_hash: string };
  assert.notEqual(stored.key_hash, keyBody.plaintextKeyOnce);
  assert.equal(stored.key_hash.length, 64);
  assert.equal((await handleV3WorkerRoute(jsonReq(`/api/api-keys/${keyBody.key.id}`, 'DELETE'), env, `/api/api-keys/${keyBody.key.id}`, 'DELETE', alice))?.status, 200);

  db.close();
});

test('worker.fetch routes GET /api/users/search to phase26 instead of shadowing with GET /api/users/:username', async () => {
  const { db, d1 } = createSqliteD1(ALL_MIGRATIONS);
  const env = {
    DB: d1,
    APP_NAME: 'Draftwork',
    ENVIRONMENT: 'test',
    ALLOWED_ORIGINS: 'http://localhost:3000',
    SESSION_TRANSPORT: 'bearer',
    COOKIE_SAME_SITE: 'lax',
  } as unknown as Env;

  const reg = await worker.fetch(
    new Request('https://api.example.com/api/auth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        displayName: 'Searchable User',
        username: 'searchable-dev',
        email: 'searchable@example.com',
        password: 'StrongPassword123!',
      }),
    }),
    env,
  );
  assert.equal(reg.status, 201);
  const { token } = (await reg.json()) as { token: string };

  const unauthSearch = await worker.fetch(new Request('https://api.example.com/api/users/search?q=search'), env);
  assert.equal(unauthSearch.status, 401);

  const authSearch = await worker.fetch(
    new Request('https://api.example.com/api/users/search?q=search', {
      headers: { authorization: `Bearer ${token}` },
    }),
    env,
  );
  assert.equal(authSearch.status, 200);
  const body = (await authSearch.json()) as { users: Array<{ username: string }> };
  assert.equal(body.users.length, 1);
  assert.equal(body.users[0].username, 'searchable-dev');

  db.close();
});

test('GET/PATCH /api/users/me/coordination enforces auth, honest 501 without 0007, validation, and strict user isolation with 0007', async () => {
  // Baseline-only D1 (0001–0004): must never fabricate 200 defaults
  const base = createSqliteD1(ALL_MIGRATIONS.slice(0, 4));
  seedCore(base.db);
  const baseEnv = { DB: base.d1, ALLOWED_ORIGINS: 'http://localhost:3000' } as unknown as Env;
  const unauth = makeAuth(null);
  const alice = makeAuth({ id: 'u-alice', username: 'alice', display_name: 'Alice', platform_role: 'user' });
  const bob = makeAuth({ id: 'u-bob', username: 'bob', display_name: 'Bob', platform_role: 'user' });

  assert.equal((await handlePhase26WorkerRoute(jsonReq('/api/users/me/coordination'), baseEnv, '/api/users/me/coordination', 'GET', unauth))?.status, 401);
  assert.equal((await handlePhase26WorkerRoute(jsonReq('/api/users/me/coordination', 'PATCH', { timezone: 'UTC' }), baseEnv, '/api/users/me/coordination', 'PATCH', unauth))?.status, 401);
  const baseGet = await handlePhase26WorkerRoute(jsonReq('/api/users/me/coordination'), baseEnv, '/api/users/me/coordination', 'GET', alice);
  assert.equal(baseGet?.status, 501);
  const baseBody = (await baseGet?.json()) as { status: string; error: string };
  assert.equal(baseBody.status, 'migration_pending');
  assert.match(baseBody.error, /0007_phase4_5_6_platform\.sql/);
  assert.equal((await handlePhase26WorkerRoute(jsonReq('/api/users/me/coordination', 'PATCH', { timezone: 'UTC' }), baseEnv, '/api/users/me/coordination', 'PATCH', alice))?.status, 501);
  base.db.close();

  // Migrated D1 (0001–0018, includes 0007)
  const full = createSqliteD1(ALL_MIGRATIONS);
  seedCore(full.db);
  const env = { DB: full.d1, ALLOWED_ORIGINS: 'http://localhost:3000' } as unknown as Env;

  const initGet = await handlePhase26WorkerRoute(jsonReq('/api/users/me/coordination'), env, '/api/users/me/coordination', 'GET', alice);
  assert.equal(initGet?.status, 200);
  const initBody = (await initGet?.json()) as { preferences: { timezone: string; updatedAt: string | null } };
  assert.equal(initBody.preferences.timezone, 'UTC');
  assert.equal(initBody.preferences.updatedAt, null);

  // Validation failures -> 400
  assert.equal((await handlePhase26WorkerRoute(jsonReq('/api/users/me/coordination', 'PATCH', { profileVisibility: 'friends' }), env, '/api/users/me/coordination', 'PATCH', alice))?.status, 400);
  assert.equal((await handlePhase26WorkerRoute(jsonReq('/api/users/me/coordination', 'PATCH', { openToMentorship: 'yes' }), env, '/api/users/me/coordination', 'PATCH', alice))?.status, 400);
  assert.equal((await handlePhase26WorkerRoute(jsonReq('/api/users/me/coordination', 'PATCH', { timezone: '' }), env, '/api/users/me/coordination', 'PATCH', alice))?.status, 400);
  assert.equal((await handlePhase26WorkerRoute(jsonReq('/api/users/me/coordination', 'PATCH', { preferredHours: 'x'.repeat(81) }), env, '/api/users/me/coordination', 'PATCH', alice))?.status, 400);

  // Valid PATCH persists for Alice only
  const patchRes = await handlePhase26WorkerRoute(
    jsonReq('/api/users/me/coordination', 'PATCH', {
      timezone: 'America/New_York',
      preferredHours: '09:00-13:00',
      remoteCollaboration: true,
      openToMentorship: true,
      profileVisibility: 'members_only',
      showContributionBreakdown: false,
      showContactLinks: true,
    }),
    env,
    '/api/users/me/coordination',
    'PATCH',
    alice,
  );
  assert.equal(patchRes?.status, 200);
  const saved = (await patchRes?.json()) as { preferences: { timezone: string; profileVisibility: string; openToMentorship: boolean; showContributionBreakdown: boolean; updatedAt: string } };
  assert.equal(saved.preferences.timezone, 'America/New_York');
  assert.equal(saved.preferences.profileVisibility, 'members_only');
  assert.equal(saved.preferences.openToMentorship, true);
  assert.equal(saved.preferences.showContributionBreakdown, false);
  assert.ok(saved.preferences.updatedAt);

  // Partial PATCH preserves previously saved fields
  const partialRes = await handlePhase26WorkerRoute(
    jsonReq('/api/users/me/coordination', 'PATCH', { preferredHours: '10:00-14:00' }),
    env,
    '/api/users/me/coordination',
    'PATCH',
    alice,
  );
  assert.equal(partialRes?.status, 200);
  const partialBody = (await partialRes?.json()) as { preferences: { timezone: string; preferredHours: string; profileVisibility: string } };
  assert.equal(partialBody.preferences.timezone, 'America/New_York');
  assert.equal(partialBody.preferences.preferredHours, '10:00-14:00');
  assert.equal(partialBody.preferences.profileVisibility, 'members_only');

  // Bob's preferences remain isolated
  const bobGet = (await (await handlePhase26WorkerRoute(jsonReq('/api/users/me/coordination'), env, '/api/users/me/coordination', 'GET', bob))?.json()) as { preferences: { timezone: string; profileVisibility: string; updatedAt: string | null } };
  assert.equal(bobGet.preferences.timezone, 'UTC');
  assert.equal(bobGet.preferences.profileVisibility, 'public');
  assert.equal(bobGet.preferences.updatedAt, null);

  full.db.close();
});

test('Session mutators (logout, logout-all, deactivate) invalidate sessions, clear cookies, and isolate other users', async () => {
  const { db, d1 } = createSqliteD1(ALL_MIGRATIONS);
  const env = {
    DB: d1,
    APP_NAME: 'Draftwork',
    ENVIRONMENT: 'test',
    ALLOWED_ORIGINS: 'https://draftwork-ewr.pages.dev',
    SESSION_TRANSPORT: 'dual',
    COOKIE_SAME_SITE: 'lax',
  } as unknown as Env;

  const call = (p: string, method = 'GET', opts: { token?: string; cookie?: string; body?: unknown } = {}) => {
    const headers = new Headers({ origin: 'https://draftwork-ewr.pages.dev' });
    if (method !== 'GET') headers.set('x-requested-with', 'Draftwork');
    if (opts.body !== undefined) headers.set('content-type', 'application/json');
    if (opts.token) headers.set('authorization', `Bearer ${opts.token}`);
    if (opts.cookie) headers.set('cookie', opts.cookie);
    return worker.fetch(
      new Request(`https://draftwork-ewr.pages.dev${p}`, {
        method,
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      }),
      env,
    );
  };

  // Unauthenticated guards
  assert.equal((await call('/api/auth/logout-all', 'POST')).status, 401);
  assert.equal((await call('/api/auth/deactivate', 'POST', { body: { password: 'x', confirmation: 'DEACTIVATE' } })).status, 401);

  // Register Alice (2 sessions) and Bob (1 session)
  const regA = (await (await call('/api/auth/register', 'POST', { body: { displayName: 'Alice S', username: 'alice-s', email: 'alice-s@example.com', password: 'StrongPassword123!' } })).json()) as { token: string };
  const loginA2 = (await (await call('/api/auth/login', 'POST', { body: { email: 'alice-s@example.com', password: 'StrongPassword123!' } })).json()) as { token: string };
  const regB = (await (await call('/api/auth/register', 'POST', { body: { displayName: 'Bob S', username: 'bob-s', email: 'bob-s@example.com', password: 'StrongPassword123!' } })).json()) as { token: string };

  // 1. logout revokes ONLY session A1 and clears cookie
  const logoutRes = await call('/api/auth/logout', 'POST', { cookie: `draftwork_session=${regA.token}` });
  assert.equal(logoutRes.status, 200);
  assert.match(logoutRes.headers.get('set-cookie') ?? '', /draftwork_session=.*Max-Age=0/i);
  assert.equal(((await (await call('/api/auth/me', 'GET', { token: regA.token })).json()) as { user: unknown }).user, null);
  // Session A2 and Bob's session remain active
  assert.ok(((await (await call('/api/auth/me', 'GET', { token: loginA2.token })).json()) as { user: unknown }).user);
  assert.ok(((await (await call('/api/auth/me', 'GET', { token: regB.token })).json()) as { user: unknown }).user);

  // 2. logout-all revokes ALL sessions for Alice (including A3) and clears cookie; Bob unaffected
  const loginA3 = (await (await call('/api/auth/login', 'POST', { body: { email: 'alice-s@example.com', password: 'StrongPassword123!' } })).json()) as { token: string };
  const logoutAllRes = await call('/api/auth/logout-all', 'POST', { cookie: `draftwork_session=${loginA2.token}` });
  assert.equal(logoutAllRes.status, 200);
  assert.match(logoutAllRes.headers.get('set-cookie') ?? '', /draftwork_session=.*Max-Age=0/i);
  assert.equal(((await (await call('/api/auth/me', 'GET', { token: loginA2.token })).json()) as { user: unknown }).user, null);
  assert.equal(((await (await call('/api/auth/me', 'GET', { token: loginA3.token })).json()) as { user: unknown }).user, null);
  assert.ok(((await (await call('/api/auth/me', 'GET', { token: regB.token })).json()) as { user: unknown }).user);

  // 3. deactivate enforces confirmation + password, clears cookie, revokes all sessions, blocks re-login, leaves Bob active
  const loginA4 = (await (await call('/api/auth/login', 'POST', { body: { email: 'alice-s@example.com', password: 'StrongPassword123!' } })).json()) as { token: string };
  assert.equal((await call('/api/auth/deactivate', 'POST', { token: loginA4.token, body: { password: 'StrongPassword123!', confirmation: 'WRONG' } })).status, 400);
  assert.equal((await call('/api/auth/deactivate', 'POST', { token: loginA4.token, body: { password: 'WrongPassword!', confirmation: 'DEACTIVATE' } })).status, 401);

  const deactRes = await call('/api/auth/deactivate', 'POST', {
    cookie: `draftwork_session=${loginA4.token}`,
    body: { password: 'StrongPassword123!', confirmation: 'DEACTIVATE' },
  });
  assert.equal(deactRes.status, 200);
  assert.match(deactRes.headers.get('set-cookie') ?? '', /draftwork_session=.*Max-Age=0/i);
  assert.equal(((await (await call('/api/auth/me', 'GET', { token: loginA4.token })).json()) as { user: unknown }).user, null);
  const relogin = await call('/api/auth/login', 'POST', { body: { email: 'alice-s@example.com', password: 'StrongPassword123!' } });
  assert.ok(relogin.status === 401 || relogin.status === 403);
  assert.ok(((await (await call('/api/auth/me', 'GET', { token: regB.token })).json()) as { user: unknown }).user);

  db.close();
});

test('Nysor room posts handle plain and query-filtered GET, POST, unknown room 404, and restricted steward-notes', async () => {
  const { db, d1 } = createSqliteD1(ALL_MIGRATIONS);
  seedCore(db);
  const env = { DB: d1, ALLOWED_ORIGINS: 'http://localhost:3000' } as unknown as Env;
  const unauth = makeAuth(null);
  const alice = makeAuth({ id: 'u-alice', username: 'alice', display_name: 'Alice', platform_role: 'user' });
  const mod = makeAuth({ id: 'u-mod', username: 'mod', display_name: 'Moderator', platform_role: 'moderator' });

  // Discover real room id from /api/nysor/lobby/rooms
  const roomsBody = (await (await handleV8NysorLobbyWorkerRoute(jsonReq('/api/nysor/lobby/rooms'), env, '/api/nysor/lobby/rooms', 'GET', unauth))?.json()) as { rooms: Array<{ id: string }> };
  assert.ok(roomsBody.rooms.length > 0);
  const publicRoomId = roomsBody.rooms.find((r) => r.id !== 'steward-notes')?.id ?? 'general';

  // Unknown room -> 404
  assert.equal((await handleV8NysorLobbyWorkerRoute(jsonReq('/api/nysor/lobby/rooms/does-not-exist/posts'), env, '/api/nysor/lobby/rooms/does-not-exist/posts', 'GET', unauth))?.status, 404);

  // Public room GET works plain and with ?kind=...&q=...
  const plain = await handleV8NysorLobbyWorkerRoute(jsonReq(`/api/nysor/lobby/rooms/${publicRoomId}/posts`), env, `/api/nysor/lobby/rooms/${publicRoomId}/posts`, 'GET', unauth);
  assert.equal(plain?.status, 200);
  const filtered = await handleV8NysorLobbyWorkerRoute(jsonReq(`/api/nysor/lobby/rooms/${publicRoomId}/posts?kind=discussion&q=cycle`), env, `/api/nysor/lobby/rooms/${publicRoomId}/posts`, 'GET', unauth);
  assert.equal(filtered?.status, 200);

  // Restricted room steward-notes enforces 401 -> 403 -> 200
  assert.equal((await handleV8NysorLobbyWorkerRoute(jsonReq('/api/nysor/lobby/rooms/steward-notes/posts'), env, '/api/nysor/lobby/rooms/steward-notes/posts', 'GET', unauth))?.status, 401);
  assert.equal((await handleV8NysorLobbyWorkerRoute(jsonReq('/api/nysor/lobby/rooms/steward-notes/posts'), env, '/api/nysor/lobby/rooms/steward-notes/posts', 'GET', alice))?.status, 403);
  assert.equal((await handleV8NysorLobbyWorkerRoute(jsonReq('/api/nysor/lobby/rooms/steward-notes/posts'), env, '/api/nysor/lobby/rooms/steward-notes/posts', 'GET', mod))?.status, 200);

  db.close();
});
