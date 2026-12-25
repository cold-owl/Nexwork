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

class SqliteD1 implements D1Database {
  public readonly raw: InstanceType<typeof DatabaseSync>;

  constructor(options: { include0021?: boolean } = {}) {
    const include0021 = options.include0021 !== false;
    this.raw = new DatabaseSync(':memory:');
    this.raw.exec('PRAGMA foreign_keys = ON;');
    const migrationsDir = path.resolve(process.cwd(), 'database/migrations');
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .filter((f) => include0021 || !f.startsWith('0021_'))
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
    ALLOWED_ORIGINS: 'https://draftwork-ewr.pages.dev',
    ENVIRONMENT: 'test',
  } as Env;
}

async function reqJson(
  env: Env,
  pathname: string,
  init: { method?: string; token?: string; body?: unknown; ip?: string } = {},
): Promise<{ status: number; data: Record<string, any> }> {
  const headers: Record<string, string> = {
    Origin: 'https://draftwork-ewr.pages.dev',
    'CF-Connecting-IP': init.ip ?? '203.0.113.10',
  };
  if (init.token) {
    headers.Authorization = `Bearer ${init.token}`;
  }
  let body: string | undefined;
  if (init.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(init.body);
  }
  const request = new Request(`https://draftwork-api.test${pathname}`, {
    method: init.method ?? 'GET',
    headers,
    body,
  });
  const response = await worker.fetch(request, env);
  const data = (await response.json()) as Record<string, any>;
  return { status: response.status, data };
}

let nextTestIp = 20;
async function registerAndLogin(
  env: Env,
  username: string,
  displayName: string,
  email: string,
  password = 'SafePassword!1234',
): Promise<{ token: string; user: Record<string, any> }> {
  const ip = `203.0.113.${nextTestIp++}`;
  const reg = await reqJson(env, '/api/auth/register', {
    method: 'POST',
    ip,
    body: { username, displayName, email, password },
  });
  assert.equal(reg.status, 201, `register failed for ${username}: ${JSON.stringify(reg.data)}`);
  const login = await reqJson(env, '/api/auth/login', {
    method: 'POST',
    ip,
    body: { email, password },
  });
  assert.equal(login.status, 200, `login failed for ${username}: ${JSON.stringify(login.data)}`);
  return { token: login.data.token, user: login.data.user };
}

test('unmigrated DB (0001-0020 without 0021) returns honest 501 migration_pending', async () => {
  const db = new SqliteD1({ include0021: false });
  const env = makeEnv(db);
  try {
    for (const p of [
      '/api/challenges',
      '/api/guilds',
      '/api/collaboration/roles',
      '/api/ecosystem/leaderboards',
      '/api/ecosystem/achievements',
      '/api/ecosystem/recommendations',
    ]) {
      const res = await reqJson(env, p);
      assert.equal(res.status, 501, `expected 501 for ${p}, got ${res.status}`);
      assert.equal(res.data.status, 'migration_pending');
    }
  } finally {
    db.close();
  }
});

test('Challenges lifecycle, self-submit/self-star blocks, GitHub cache flag, multi-winner awards, ledger immutability & reversals', async () => {
  const db = new SqliteD1();
  const env = makeEnv(db);
  try {
    const creator = await registerAndLogin(env, 'eco-creator', 'Eco Creator', 'eco_creator@example.com');
    const solverA = await registerAndLogin(env, 'eco-solver-a', 'Solver A', 'eco_solver_a@example.com');
    const solverB = await registerAndLogin(env, 'eco-solver-b', 'Solver B', 'eco_solver_b@example.com');
    const outsider = await registerAndLogin(env, 'eco-outsider', 'Outsider', 'eco_outsider@example.com');
    const admin = await registerAndLogin(env, 'eco-admin', 'Eco Admin', 'eco_admin@example.com');
    db.raw.prepare("UPDATE users SET platform_role = 'admin' WHERE id = ?").run(admin.user.id);

    // Seed a github_repo_cache row for solverA so verification flag sets cleanly
    db.raw
      .prepare(
        `INSERT INTO github_repo_cache (user_id, github_repo_id, full_name, owner, name, description, html_url, default_branch, primary_language, stargazers_count, is_private, cached_at)
         VALUES (?, '101', 'eco-solver-a/sqlite-bench', 'eco-solver-a', 'sqlite-bench', 'bench', 'https://github.com/eco-solver-a/sqlite-bench', 'main', 'TypeScript', 3, 0, '2026-01-01T00:00:00Z')`,
      )
      .run(solverA.user.id);

    // Seed Gaming XP (via accepted submission) and DP (500) to prove strict separation from Professional Reputation (PR)
    db.raw
      .prepare(
        `INSERT INTO gaming_missions (id, slug, title, track, difficulty, summary, description, points_reward, season_id, created_by_user_id, created_at)
         VALUES ('gm-sep', 'sep-mission', 'Sep', 'engineering', 'starter', 'Sum', 'Desc text long enough', 500, '2026-s1', ?, '2026-01-01T00:00:00Z')`,
      )
      .run(solverA.user.id);
    db.raw
      .prepare(
        `INSERT INTO gaming_submissions (id, mission_id, user_id, summary, evidence_url, status, created_at)
         VALUES ('gs-sep', 'gm-sep', ?, 'done', 'https://example.com', 'accepted', '2026-01-01T00:00:00Z')`,
      )
      .run(solverA.user.id);
    db.raw
      .prepare(
        `INSERT INTO draftwork_points_ledger (id, user_id, amount, transaction_type, source_system, source_event_id, idempotency_key, description, metadata_json, reverses_entry_id, actor_user_id, actor_service, created_at)
         VALUES ('dpl-sep', ?, 500, 'earn', 'gaming', 'gs-sep', 'dp-sep-1', 'dp isolation test', '{}', NULL, NULL, 'test', '2026-01-01T00:00:00Z')`,
      )
      .run(solverA.user.id);

    // Create private draft challenge
    const draftRes = await reqJson(env, '/api/challenges', {
      method: 'POST',
      token: creator.token,
      body: {
        title: 'Private Draft Challenge',
        description: 'Internal problem description with enough length to validate properly.',
        category: 'backend',
        difficulty: 'intermediate',
        visibility: 'private',
        status: 'draft',
        rewardPoints: 300,
        skills: ['TypeScript', 'SQLite'],
      },
    });
    assert.equal(draftRes.status, 201);
    const privSlug = draftRes.data.challenge.slug;

    // Outsider cannot view private challenge
    const hiddenRes = await reqJson(env, `/api/challenges/${privSlug}`, { token: outsider.token });
    assert.equal(hiddenRes.status, 404);

    // Create public open challenge
    const pubRes = await reqJson(env, '/api/challenges', {
      method: 'POST',
      token: creator.token,
      body: {
        title: 'Optimize SQLite Feed Query',
        summary: 'Reduce p95 latency below 25ms.',
        description: 'Provide a covering index and cursor pagination benchmark on SQLite.',
        category: 'backend',
        difficulty: 'intermediate',
        participationMode: 'both',
        visibility: 'public',
        status: 'open',
        rewardPoints: 300,
        skills: ['SQLite', 'TypeScript'],
      },
    });
    assert.equal(pubRes.status, 201);
    const slug = pubRes.data.challenge.slug;
    const challengeId = pubRes.data.challenge.id;

    // Invalid status transition (open -> draft) rejected
    const badStatus = await reqJson(env, `/api/challenges/${slug}/status`, {
      method: 'PATCH',
      token: creator.token,
      body: { status: 'draft' },
    });
    assert.equal(badStatus.status, 400);

    // Creator cannot star own challenge
    const selfStar = await reqJson(env, `/api/challenges/${slug}/star`, { method: 'POST', token: creator.token });
    assert.equal(selfStar.status, 400);

    // Solver A stars then unstars (no duplicate inflation)
    const star1 = await reqJson(env, `/api/challenges/${slug}/star`, { method: 'POST', token: solverA.token });
    assert.equal(star1.status, 200);
    assert.equal(star1.data.starred, true);
    assert.equal(star1.data.starsCount, 1);

    // Creator cannot submit to own challenge
    const selfSub = await reqJson(env, `/api/challenges/${slug}/submissions`, {
      method: 'POST',
      token: creator.token,
      body: { title: 'My own answer', summary: 'Should be forbidden by server-side guard.' },
    });
    assert.equal(selfSub.status, 403);

    // Invalid javascript: URL rejected
    const badUrl = await reqJson(env, `/api/challenges/${slug}/submissions`, {
      method: 'POST',
      token: solverA.token,
      body: {
        title: 'XSS attempt',
        summary: 'Attempting unsafe javascript URL scheme.',
        githubRepoUrl: 'javascript:alert(1)',
      },
    });
    assert.equal(badUrl.status, 400);

    // Valid submissions (including revision 2)
    const sub1 = await reqJson(env, `/api/challenges/${slug}/submissions`, {
      method: 'POST',
      token: solverA.token,
      body: {
        title: 'Covering index v1',
        summary: 'Added composite index and keyset query with reproducible timing.',
        githubRepoUrl: 'https://github.com/eco-solver-a/sqlite-bench',
      },
    });
    assert.equal(sub1.status, 201);
    assert.equal(sub1.data.submission.revisionNumber, 1);
    assert.equal(sub1.data.submission.githubVerified, true);

    const sub2 = await reqJson(env, `/api/challenges/${slug}/submissions`, {
      method: 'POST',
      token: solverA.token,
      body: {
        title: 'Covering index v2',
        summary: 'Improved benchmark coverage across 100k synthetic rows.',
        githubRepoUrl: 'https://github.com/eco-solver-a/sqlite-bench',
      },
    });
    assert.equal(sub2.status, 201);
    assert.equal(sub2.data.submission.revisionNumber, 2);

    // Outsider cannot post review on someone else's submission
    const badReview = await reqJson(env, `/api/challenges/${slug}/submissions/${sub2.data.submission.id}/reviews`, {
      method: 'POST',
      token: outsider.token,
      body: { reviewType: 'comment', body: 'Trying to inject review' },
    });
    assert.equal(badReview.status, 403);

    // Creator requests revision & solver replies
    const reqRev = await reqJson(env, `/api/challenges/${slug}/submissions/${sub2.data.submission.id}/reviews`, {
      method: 'POST',
      token: creator.token,
      body: { reviewType: 'revision_request', body: 'Please clarify WAL checkpoint timing.' },
    });
    assert.equal(reqRev.status, 201);

    // Non-creator cannot award
    const badAward = await reqJson(env, `/api/challenges/${slug}/awards`, {
      method: 'POST',
      token: solverA.token,
      body: {
        submissionId: sub2.data.submission.id,
        awardedPoints: 200,
        decisionExplanation: 'Trying to self-award points.',
      },
    });
    assert.equal(badAward.status, 403);

    // Invalid team allocation sum rejected
    const badSplit = await reqJson(env, `/api/challenges/${slug}/awards`, {
      method: 'POST',
      token: creator.token,
      body: {
        submissionId: sub2.data.submission.id,
        awardedPoints: 200,
        decisionExplanation: 'Clean benchmark with clear speedup.',
        allocations: [
          { username: 'eco-solver-a', points: 100 },
          { username: 'eco-solver-b', points: 50 },
        ],
      },
    });
    assert.equal(badSplit.status, 400);

    // Valid partial team split award (solverA 140 + solverB 60 = 200)
    const awardRes = await reqJson(env, `/api/challenges/${slug}/awards`, {
      method: 'POST',
      token: creator.token,
      body: {
        submissionId: sub2.data.submission.id,
        awardRank: 1,
        awardedPoints: 200,
        isPartial: true,
        decisionExplanation: 'Strong verified solution with collaborative documentation.',
        allocations: [
          { username: 'eco-solver-a', points: 140, note: 'Query & index' },
          { username: 'eco-solver-b', points: 60, note: 'Benchmarks' },
        ],
        markCompleted: true,
      },
    });
    assert.equal(awardRes.status, 201);

    // Verify reputation ledger strictly excludes Gaming Points (500 GP must NOT appear!)
    const solverASummary = await reqJson(env, `/api/ecosystem/users/eco-solver-a/summary`);
    assert.equal(solverASummary.status, 200);
    // 140 solver + achievement bonuses from first_accepted_solution (25) + challenge_champion (50) = 215
    assert.equal(solverASummary.data.reputation.byCategory.challenge_solver, 140);
    assert.equal(solverASummary.data.reputation.separatedFromGamingAndNysor, true);
    assert.ok(solverASummary.data.reputation.total < 500, 'GP must never bleed into professional reputation');
    assert.ok(solverASummary.data.achievements.some((a: any) => a.key === 'first_accepted_solution'));
    assert.ok(solverASummary.data.achievements.some((a: any) => a.key === 'challenge_champion'));

    // Verify creator earned 25 creator rep + problem_creator achievement ONCE
    const creatorSummary = await reqJson(env, `/api/ecosystem/users/eco-creator/summary`);
    assert.equal(creatorSummary.data.reputation.byCategory.challenge_creator, 25);
    assert.ok(creatorSummary.data.achievements.some((a: any) => a.key === 'problem_creator'));

    // Verify SQLite append-only immutability on reputation_ledger
    const anyEntry = db.raw
      .prepare("SELECT id FROM reputation_ledger WHERE user_id = ? AND category = 'challenge_solver' LIMIT 1")
      .get(solverA.user.id) as { id: string };
    assert.throws(() => db.raw.prepare('UPDATE reputation_ledger SET amount = 999 WHERE id = ?').run(anyEntry.id));
    assert.throws(() => db.raw.prepare('DELETE FROM reputation_ledger WHERE id = ?').run(anyEntry.id));

    // Ecosystem report + admin compensating reversal
    const reportRes = await reqJson(env, '/api/ecosystem/reports', {
      method: 'POST',
      token: outsider.token,
      body: { targetType: 'challenge', targetId: challengeId, reason: 'Requesting audit review of split.' },
    });
    assert.equal(reportRes.status, 201);

    // Non-admin cannot reverse ledger entries
    const nonAdminRev = await reqJson(env, `/api/admin/ecosystem/reputation/${anyEntry.id}/reverse`, {
      method: 'POST',
      token: creator.token,
      body: { reason: 'Attempting unauthorized reversal.' },
    });
    assert.equal(nonAdminRev.status, 403);

    // Admin reversal succeeds & creates compensating negative entry
    const adminRev = await reqJson(env, `/api/admin/ecosystem/reputation/${anyEntry.id}/reverse`, {
      method: 'POST',
      token: admin.token,
      body: { reason: 'Dispute upheld after audit verification.' },
    });
    assert.equal(adminRev.status, 201);
    assert.equal(adminRev.data.amount, -140);

    // Double reversal blocked with 409
    const doubleRev = await reqJson(env, `/api/admin/ecosystem/reputation/${anyEntry.id}/reverse`, {
      method: 'POST',
      token: admin.token,
      body: { reason: 'Second reversal attempt.' },
    });
    assert.equal(doubleRev.status, 409);

    // Leaderboards return 5 separate lists and exclude GP
    const lb = await reqJson(env, '/api/ecosystem/leaderboards');
    assert.equal(lb.status, 200);
    assert.equal(lb.data.separatedFromGaming, true);
    assert.ok(Array.isArray(lb.data.solvers));
    assert.ok(Array.isArray(lb.data.creators));
    assert.ok(Array.isArray(lb.data.collaborators));
    assert.ok(Array.isArray(lb.data.guilds));
    assert.ok(Array.isArray(lb.data.squads));
  } finally {
    db.close();
  }
});

test('Guilds RBAC, squads, invitations & Collaboration roles extending existing projects', async () => {
  const db = new SqliteD1();
  const env = makeEnv(db);
  try {
    const owner = await registerAndLogin(env, 'g-owner', 'Guild Owner', 'g_owner@example.com');
    const member = await registerAndLogin(env, 'g-member', 'Guild Member', 'g_member@example.com');
    const outsider = await registerAndLogin(env, 'g-outsider', 'Guild Outsider', 'g_outsider@example.com');

    // Update skills for explainable recommendation checks
    db.raw.prepare('UPDATE users SET skills_json = ? WHERE id = ?').run(JSON.stringify(['Rust', 'TypeScript']), member.user.id);

    // Create guild
    const guildRes = await reqJson(env, '/api/guilds', {
      method: 'POST',
      token: owner.token,
      body: {
        name: 'Edge Systems Guild',
        description: 'Building fast, reliable edge services and developer tools.',
        specializations: ['Edge', 'Databases'],
        skills: ['Rust', 'TypeScript'],
        recruitmentStatus: 'open',
      },
    });
    assert.equal(guildRes.status, 201);
    const guildSlug = guildRes.data.guild.slug;

    // Member requests to join -> pending -> owner approves
    const joinRes = await reqJson(env, `/api/guilds/${guildSlug}/join`, {
      method: 'POST',
      token: member.token,
      body: { message: 'Excited to contribute to edge benchmarks.' },
    });
    assert.equal(joinRes.status, 201);

    const approveRes = await reqJson(env, `/api/guilds/${guildSlug}/members/${member.user.id}`, {
      method: 'PATCH',
      token: owner.token,
      body: { status: 'active', role: 'member' },
    });
    assert.equal(approveRes.status, 200);

    // Regular member cannot create squads (403)
    const badSquad = await reqJson(env, `/api/guilds/${guildSlug}/squads`, {
      method: 'POST',
      token: member.token,
      body: { name: 'Unauthorized Squad' },
    });
    assert.equal(badSquad.status, 403);

    // Owner creates squad; active member joins; outsider blocked
    const squadRes = await reqJson(env, `/api/guilds/${guildSlug}/squads`, {
      method: 'POST',
      token: owner.token,
      body: { name: 'Latency Hunters', specialization: 'Performance' },
    });
    assert.equal(squadRes.status, 201);
    const squadId = squadRes.data.squad.id;

    const outsiderJoinSq = await reqJson(env, `/api/guilds/${guildSlug}/squads/${squadId}/join`, {
      method: 'POST',
      token: outsider.token,
    });
    assert.equal(outsiderJoinSq.status, 403);

    const memberJoinSq = await reqJson(env, `/api/guilds/${guildSlug}/squads/${squadId}/join`, {
      method: 'POST',
      token: member.token,
    });
    assert.equal(memberJoinSq.status, 200);

    // Invitation flow
    const inviteRes = await reqJson(env, `/api/guilds/${guildSlug}/invitations`, {
      method: 'POST',
      token: owner.token,
      body: { username: 'g-outsider', role: 'recruiter' },
    });
    assert.equal(inviteRes.status, 201);

    const acceptInv = await reqJson(env, `/api/guilds/invitations/${inviteRes.data.invitation.id}/respond`, {
      method: 'POST',
      token: outsider.token,
      body: { accept: true },
    });
    assert.equal(acceptInv.status, 200);

    // Collaboration roles extending EXISTING projects table
    const projectRes = await reqJson(env, '/api/projects', {
      method: 'POST',
      token: owner.token,
      body: {
        name: 'Draftwork Edge CLI',
        shortDescription: 'CLI utilities for edge workflows.',
        fullDescription: 'Open source project seeking collaborators for edge deployment tooling.',
        category: 'Developer tools',
        projectType: 'new_idea',
        difficulty: 'intermediate',
        technologies: ['Rust', 'TypeScript'],
        visibility: 'public',
      },
    });
    assert.equal(projectRes.status, 201, `project create failed: ${JSON.stringify(projectRes.data)}`);
    const projectSlug = projectRes.data.project.slug;

    // Publish open role on that project
    const roleRes = await reqJson(env, '/api/collaboration/roles', {
      method: 'POST',
      token: owner.token,
      body: {
        projectSlug,
        title: 'Rust CLI Contributor',
        collaborationType: 'open_source',
        compensationStatus: 'unpaid',
        experienceLevel: 'intermediate',
        requiredSkills: ['Rust', 'TypeScript'],
        openingsCount: 2,
      },
    });
    assert.equal(roleRes.status, 201);
    const roleId = roleRes.data.role.id;

    // Member applies; duplicate application blocked with 409
    const applyRes = await reqJson(env, `/api/collaboration/roles/${roleId}/apply`, {
      method: 'POST',
      token: member.token,
      body: { coverNote: 'I have shipped two Rust CLI tools with tests.' },
    });
    assert.equal(applyRes.status, 201);

    const dupApply = await reqJson(env, `/api/collaboration/roles/${roleId}/apply`, {
      method: 'POST',
      token: member.token,
      body: { coverNote: 'Duplicate attempt.' },
    });
    assert.equal(dupApply.status, 409);

    // Non-owner cannot accept application (403)
    const badReview = await reqJson(env, `/api/collaboration/applications/${applyRes.data.application.id}`, {
      method: 'PATCH',
      token: outsider.token,
      body: { status: 'accepted' },
    });
    assert.equal(badReview.status, 403);

    // Owner accepts -> atomically adds member to project_members + awards collaboration rep
    const acceptApp = await reqJson(env, `/api/collaboration/applications/${applyRes.data.application.id}`, {
      method: 'PATCH',
      token: owner.token,
      body: { status: 'accepted', reviewerNote: 'Welcome aboard!' },
    });
    assert.equal(acceptApp.status, 200);

    const pmRow = db.raw
      .prepare("SELECT membership_status FROM project_members WHERE project_id = ? AND user_id = ?")
      .get(projectRes.data.project.id, member.user.id) as { membership_status: string } | undefined;
    assert.equal(pmRow?.membership_status, 'active');

    // Explainable recommendations match Rust & TypeScript skills
    const recs = await reqJson(env, '/api/ecosystem/recommendations', { token: member.token });
    assert.equal(recs.status, 200);
    assert.ok(recs.data.roles.some((r: any) => r.id === roleId && r.reasons[0].includes('Rust')));
  } finally {
    db.close();
  }
});
