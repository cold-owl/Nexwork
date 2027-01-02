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
    SESSION_TRANSPORT: 'dual',
    COOKIE_SAME_SITE: 'none',
  };
}

async function call(
  env: Env,
  pathname: string,
  init: { method?: string; token?: string; body?: unknown } = {}
) {
  const headers = new Headers();
  if (init.body !== undefined) headers.set('content-type', 'application/json');
  if (init.token) headers.set('authorization', `Bearer ${init.token}`);
  const req = new Request(`https://draftwork-api.saikiadhrishit.workers.dev${pathname}`, {
    method: init.method ?? 'GET',
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const res = await worker.fetch(req, env);
  const text = await res.text();
  return {
    status: res.status,
    json: text ? (JSON.parse(text) as Record<string, unknown>) : {},
  };
}

test('D1 v3 routes: community subscriptions, bookmarks, mentorship, organizations, opportunities', async () => {
  const db = new FullSqliteD1();
  const env = makeEnv(db);

  try {
    // Register two users
    const aliceReg = await call(env, '/api/auth/register', {
      method: 'POST',
      body: {
        username: 'alice-mentor',
        email: 'alice-m@example.com',
        password: 'StrongPassword123!',
        displayName: 'Alice Mentor',
        skills: ['TypeScript'],
      },
    });
    assert.equal(aliceReg.status, 201);
    const aliceToken = String(aliceReg.json.token);
    const aliceId = String((aliceReg.json.user as Record<string, unknown>).id);

    const bobReg = await call(env, '/api/auth/register', {
      method: 'POST',
      body: {
        username: 'bob-learner',
        email: 'bob-l@example.com',
        password: 'StrongPassword123!',
        displayName: 'Bob Learner',
        skills: ['React'],
      },
    });
    assert.equal(bobReg.status, 201);
    const bobToken = String(bobReg.json.token);

    const charlieReg = await call(env, '/api/auth/register', {
      method: 'POST',
      body: {
        username: 'charlie-learner',
        email: 'charlie-l@example.com',
        password: 'StrongPassword123!',
        displayName: 'Charlie Learner',
        skills: ['SQL'],
      },
    });
    assert.equal(charlieReg.status, 201);
    const charlieToken = String(charlieReg.json.token);
    const charlieId = String((charlieReg.json.user as Record<string, unknown>).id);

    // 1. Community topic subscriptions (previously 501 in production)
    assert.equal((await call(env, '/api/community/topics/subscriptions')).status, 401);
    const emptySubs = await call(env, '/api/community/topics/subscriptions', { token: bobToken });
    assert.equal(emptySubs.status, 200);
    assert.deepEqual(emptySubs.json.topics, []);

    const badSub = await call(env, '/api/community/topics/subscriptions', {
      method: 'POST',
      token: bobToken,
      body: { topicSlug: 'nonexistent-topic' },
    });
    assert.equal(badSub.status, 400);

    const addSub = await call(env, '/api/community/topics/subscriptions', {
      method: 'POST',
      token: bobToken,
      body: { topicSlug: 'web-platform' },
    });
    assert.equal(addSub.status, 200);
    assert.equal(addSub.json.subscribed, true);
    assert.deepEqual(addSub.json.topics, ['web-platform']);

    const removeSub = await call(env, '/api/community/topics/subscriptions', {
      method: 'POST',
      token: bobToken,
      body: { topicSlug: 'web-platform' },
    });
    assert.equal(removeSub.status, 200);
    assert.equal(removeSub.json.subscribed, false);
    assert.deepEqual(removeSub.json.topics, []);

    // 2. Community bookmarks
    const postsRes = await call(env, '/api/community');
    const firstPostId = String(((postsRes.json.posts as Array<Record<string, unknown>>)[0])?.id ?? '');
    assert.ok(firstPostId);
    const bmkOn = await call(env, `/api/community/${firstPostId}/bookmark`, { method: 'POST', token: bobToken });
    assert.equal(bmkOn.status, 200);
    assert.equal(bmkOn.json.bookmarked, true);
    const bmkList = await call(env, '/api/community/bookmarks', { token: bobToken });
    assert.equal(bmkList.status, 200);
    assert.deepEqual(bmkList.json.postIds, [firstPostId]);

    // 3. Mentorship profile, directory, requests & respond (previously 501 in production)
    assert.equal((await call(env, '/api/mentorship/requests')).status, 401);
    const saveProfile = await call(env, '/api/mentorship/profile', {
      method: 'PUT',
      token: aliceToken,
      body: {
        roleMode: 'mentor',
        declaredExpertise: ['Cloudflare Workers', 'TypeScript'],
        availabilityStatus: 'open',
        maxMentees: 1,
        allowContactRequests: true,
      },
    });
    assert.equal(saveProfile.status, 200);

    const dir = await call(env, '/api/mentorship/mentors?q=cloudflare');
    assert.equal(dir.status, 200);
    assert.equal((dir.json.mentors as Array<unknown>).length, 1);

    const selfReq = await call(env, '/api/mentorship/requests', {
      method: 'POST',
      token: aliceToken,
      body: { mentorId: aliceId, topic: 'Self coaching' },
    });
    assert.equal(selfReq.status, 400);

    const noMentorProfile = await call(env, '/api/mentorship/requests', {
      method: 'POST',
      token: bobToken,
      body: { mentorId: charlieId, topic: 'Request without a mentor profile' },
    });
    assert.equal(noMentorProfile.status, 409);

    const mReq = await call(env, '/api/mentorship/requests', {
      method: 'POST',
      token: bobToken,
      body: { mentorId: aliceId, topic: 'D1 query optimization', goalsSummary: 'Learn indexing' },
    });
    assert.equal(mReq.status, 201);
    const reqId = String((mReq.json.request as Record<string, unknown>).id);

    const duplicatePending = await call(env, '/api/mentorship/requests', {
      method: 'POST',
      token: bobToken,
      body: { mentorId: aliceId, topic: 'Duplicate pending request' },
    });
    assert.equal(duplicatePending.status, 409);

    const bobReqs = await call(env, '/api/mentorship/requests', { token: bobToken });
    assert.equal(bobReqs.status, 200);
    assert.equal((bobReqs.json.requests as Array<unknown>).length, 1);

    const respond = await call(env, `/api/mentorship/requests/${reqId}/respond`, {
      method: 'POST',
      token: aliceToken,
      body: { status: 'accepted' },
    });
    assert.equal(respond.status, 200);
    assert.equal((respond.json.request as Record<string, unknown>).status, 'accepted');

    const replayRespond = await call(env, `/api/mentorship/requests/${reqId}/respond`, {
      method: 'POST',
      token: aliceToken,
      body: { status: 'declined' },
    });
    assert.equal(replayRespond.status, 409);

    const capacityReq = await call(env, '/api/mentorship/requests', {
      method: 'POST',
      token: charlieToken,
      body: { mentorId: aliceId, topic: 'Request after mentor capacity was reached' },
    });
    assert.equal(capacityReq.status, 409);

    // Mentor who pauses requests blocks incoming requests
    await call(env, '/api/mentorship/profile', {
      method: 'PUT',
      token: aliceToken,
      body: {
        roleMode: 'mentor',
        declaredExpertise: ['TypeScript'],
        availabilityStatus: 'paused',
        allowContactRequests: false,
      },
    });
    const blockedReq = await call(env, '/api/mentorship/requests', {
      method: 'POST',
      token: bobToken,
      body: { mentorId: aliceId, topic: 'Another request' },
    });
    assert.equal(blockedReq.status, 403);

    // 4. Organizations (previously 501 in production) + private visibility isolation
    const pubOrg = await call(env, '/api/organizations', {
      method: 'POST',
      token: aliceToken,
      body: { name: 'Draftwork Open Lab', orgType: 'open_source', visibility: 'public' },
    });
    assert.equal(pubOrg.status, 201);
    const pubSlug = String((pubOrg.json.organization as Record<string, unknown>).slug);
    const pubOrgId = String((pubOrg.json.organization as Record<string, unknown>).id);

    const privOrg = await call(env, '/api/organizations', {
      method: 'POST',
      token: aliceToken,
      body: { name: 'Stealth Guild', orgType: 'startup', visibility: 'private' },
    });
    assert.equal(privOrg.status, 201);
    const privSlug = String((privOrg.json.organization as Record<string, unknown>).slug);

    const anonOrgs = await call(env, '/api/organizations');
    assert.equal(anonOrgs.status, 200);
    assert.equal((anonOrgs.json.organizations as Array<{ slug: string }>).some((o) => o.slug === pubSlug), true);
    assert.equal((anonOrgs.json.organizations as Array<{ slug: string }>).some((o) => o.slug === privSlug), false);

    assert.equal((await call(env, `/api/organizations/${privSlug}`, { token: bobToken })).status, 403);
    assert.equal((await call(env, `/api/organizations/${privSlug}`, { token: aliceToken })).status, 200);

    // Org announcement RBAC
    assert.equal(
      (
        await call(env, `/api/organizations/${pubSlug}/announcements`, {
          method: 'POST',
          token: bobToken,
          body: { title: 'Unauthorized', body: 'Should be rejected' },
        })
      ).status,
      403
    );
    const ann = await call(env, `/api/organizations/${pubSlug}/announcements`, {
      method: 'POST',
      token: aliceToken,
      body: { title: 'Welcome', body: 'Kickoff call is Friday.', visibility: 'public' },
    });
    assert.equal(ann.status, 201);

    // 5. Opportunities list & create
    const opp = await call(env, '/api/opportunities', {
      method: 'POST',
      token: aliceToken,
      body: {
        organizationId: pubOrgId,
        title: 'Founding Edge Engineer',
        roleTitle: 'Systems Developer',
        compensationType: 'paid',
        compensationSummary: '$90k-$120k',
        description: 'Build reliable Cloudflare Workers APIs and D1 migrations.',
        requiredSkills: ['TypeScript', 'SQL'],
      },
    });
    assert.equal(opp.status, 201);

    const oppList = await call(env, '/api/opportunities?compensation=paid');
    assert.equal(oppList.status, 200);
    assert.equal((oppList.json.opportunities as Array<unknown>).length, 1);

    // Project owners remain authorized even without a separate project_members row.
    const opportunityNow = new Date().toISOString();
    db.raw.prepare(
      `INSERT INTO projects
        (id, slug, owner_id, name, short_description, full_description, category,
         project_type, difficulty, visibility, is_draft, last_activity_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'new_idea', 'beginner', 'unlisted', 1, ?, ?, ?)`,
    ).run(
      'draft-opportunity-project',
      'draft-opportunity-project',
      aliceId,
      'Draft Opportunity Project',
      'Draft project',
      'This project must not be exposed through the public opportunity feed.',
      'engineering',
      opportunityNow,
      opportunityNow,
      opportunityNow,
    );

    const draftProjectOpportunity = await call(env, '/api/opportunities', {
      method: 'POST',
      token: aliceToken,
      body: {
        projectSlug: 'draft-opportunity-project',
        title: 'Draft Project Role',
        roleTitle: 'Private Contributor',
        compensationType: 'unpaid_open_source',
        description: 'A published opportunity attached to a draft project must remain private.',
      },
    });
    assert.equal(draftProjectOpportunity.status, 201);
    const draftProjectOpportunityId = String(
      (draftProjectOpportunity.json.opportunity as Record<string, unknown>).id,
    );

    const privateOrgRow = db.raw.prepare(
      'SELECT id FROM organizations WHERE slug = ?',
    ).get(privSlug) as { id: string };
    const privateOrgOpportunity = await call(env, '/api/opportunities', {
      method: 'POST',
      token: aliceToken,
      body: {
        organizationId: privateOrgRow.id,
        title: 'Private Organization Role',
        roleTitle: 'Private Engineer',
        compensationType: 'paid',
        description: 'A published opportunity attached to a private organization must remain private.',
      },
    });
    assert.equal(privateOrgOpportunity.status, 201);

    const publicOpportunityFeed = await call(env, '/api/opportunities');
    assert.equal(publicOpportunityFeed.status, 200);
    const visibleOpportunityIds = (publicOpportunityFeed.json.opportunities as Array<{ id: string }>).map((item) => item.id);
    assert.equal(visibleOpportunityIds.includes(String((opp.json.opportunity as Record<string, unknown>).id)), true);
    assert.equal(visibleOpportunityIds.includes(draftProjectOpportunityId), false);
    assert.equal(
      visibleOpportunityIds.includes(String((privateOrgOpportunity.json.opportunity as Record<string, unknown>).id)),
      false,
    );

    const hiddenOpportunityApplication = await call(
      env,
      `/api/opportunities/${draftProjectOpportunityId}/apply`,
      {
        method: 'POST',
        token: bobToken,
        body: { message: 'I would like to apply.' },
      },
    );
    assert.equal(hiddenOpportunityApplication.status, 404);
  } finally {
    db.close();
  }
});



test('Worker completes community accepted answers, revisions, related posts, reputation, and project automations', async () => {
  const db = new FullSqliteD1();
  const env = makeEnv(db);
  try {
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
    const ownerReg = await register('route-owner');
    const responderReg = await register('route-responder');
    const outsiderReg = await register('route-outsider');
    assert.equal(ownerReg.status, 201);
    assert.equal(responderReg.status, 201);
    assert.equal(outsiderReg.status, 201);
    const ownerToken = String(ownerReg.json.token);
    const responderToken = String(responderReg.json.token);
    const outsiderToken = String(outsiderReg.json.token);
    const owner = ownerReg.json.user as Record<string, unknown>;
    const responder = responderReg.json.user as Record<string, unknown>;
    const ownerId = String(owner.id);
    const responderId = String(responder.id);

    const now = new Date().toISOString();
    const postId = 'post-community-route-check';
    const relatedPostId = 'post-community-route-related';
    db.raw.prepare(
      'INSERT INTO community_posts (id, user_id, project_id, category, title, content, reactions_count, is_demo, created_at, updated_at) VALUES (?, ?, NULL, ?, ?, ?, 0, 0, ?, ?)',
    ).run(postId, ownerId, 'technical', 'Cloudflare Worker D1 index strategy', 'How should indexes improve query performance in a Cloudflare Worker backed by D1?', now, now);
    db.raw.prepare(
      'INSERT INTO community_posts (id, user_id, project_id, category, title, content, reactions_count, is_demo, created_at, updated_at) VALUES (?, ?, NULL, ?, ?, ?, 0, 0, ?, ?)',
    ).run(relatedPostId, responderId, 'technical', 'D1 index and query performance', 'I am comparing indexes to improve query performance in a D1 database.', now, now);
    const replyId = 'comment-community-route-reply';
    db.raw.prepare(
      'INSERT INTO community_post_comments (id, post_id, user_id, content, is_demo, created_at) VALUES (?, ?, ?, ?, 0, ?)',
    ).run(replyId, postId, responderId, 'Create indexes for frequently filtered columns and validate query plans.', now);

    assert.equal((await call(env, '/api/community/accepted-answers')).status, 200);
    const unauthorizedAccept = await call(env, `/api/community/${postId}/accept-answer`, {
      method: 'POST',
      body: { commentId: replyId },
    });
    assert.equal(unauthorizedAccept.status, 401);

    const forbiddenAccept = await call(env, `/api/community/${postId}/accept-answer`, {
      method: 'POST',
      token: outsiderToken,
      body: { commentId: replyId },
    });
    assert.equal(forbiddenAccept.status, 403);

    const invalidAccept = await call(env, `/api/community/${postId}/accept-answer`, {
      method: 'POST',
      token: ownerToken,
      body: { commentId: 'comment-from-another-post' },
    });
    assert.equal(invalidAccept.status, 400);

    const accepted = await call(env, `/api/community/${postId}/accept-answer`, {
      method: 'POST',
      token: ownerToken,
      body: { commentId: replyId },
    });
    assert.equal(accepted.status, 200);
    assert.equal((accepted.json.accepted as Record<string, unknown>).commentId, replyId);

    const acceptedList = await call(env, '/api/community/accepted-answers');
    const acceptedMap = acceptedList.json.acceptedAnswers as Record<string, Record<string, unknown>>;
    assert.equal(acceptedMap[postId].commentId, replyId);
    assert.equal(acceptedMap[postId].acceptedBy, 'route-owner');

    const update = await call(env, `/api/community/${postId}`, {
      method: 'PATCH',
      token: ownerToken,
      body: {
        title: 'Updated D1 index strategy',
        content: 'Updated notes about indexes and query performance in D1.',
        category: 'technical',
      },
    });
    assert.equal(update.status, 200);
    const revisions = await call(env, `/api/community/${postId}/revisions`);
    assert.equal(revisions.status, 200);
    const revisionItems = revisions.json.revisions as Array<Record<string, unknown>>;
    assert.equal(revisionItems.length, 1);
    assert.equal(revisionItems[0].title, 'Cloudflare Worker D1 index strategy');
    assert.equal(revisionItems[0].editor, 'route-owner');

    const related = await call(env, `/api/community/${postId}/related`);
    assert.equal(related.status, 200);
    assert.equal(
      (related.json.related as Array<Record<string, unknown>>).some((item) => item.id === relatedPostId),
      true,
    );

    const reputation = await call(env, '/api/community/reputation/route-responder');
    assert.equal(reputation.status, 200);
    const breakdown = reputation.json.reputation as Record<string, unknown>;
    assert.equal(breakdown.acceptedAnswers, 1);
    assert.equal(breakdown.publishedPosts, 1);

    // Project fixture for the persisted automation lifecycle.
    const projectId = 'project-automation-route-check';
    db.raw.prepare(
      'INSERT INTO projects (id, slug, owner_id, name, short_description, full_description, category, project_type, maturity_level, difficulty, visibility, license, accepting_contributors, beginners_welcome, collaborators_sought, getting_started, goals_json, contribution_guidelines, code_of_conduct, is_draft, is_demo, last_activity_at, created_at, updated_at) ' +
      "VALUES (?, ?, ?, ?, ?, ?, ?, 'new_idea', 'idea', 'intermediate', 'public', 'MIT', 1, 1, 3, '', '[]', '', '', 0, 0, ?, ?, ?)",
    ).run(projectId, 'automation-route-check', ownerId, 'Automation Route Check', 'Testing project automations', 'Project description', 'tools', now, now, now);
    db.raw.prepare(
      "INSERT INTO project_members (id, project_id, user_id, role, membership_status, is_demo, joined_at) VALUES (?, ?, ?, 'owner', 'active', 0, ?)",
    ).run('membership-automation-owner', projectId, ownerId, now);
    db.raw.prepare(
      "INSERT INTO project_members (id, project_id, user_id, role, membership_status, is_demo, joined_at) VALUES (?, ?, ?, 'maintainer', 'active', 0, ?)",
    ).run('membership-automation-maintainer', projectId, responderId, now);

    const base = '/api/projects/automation-route-check/automations';
    assert.equal((await call(env, base)).status, 401);
    assert.equal((await call(env, base, { token: outsiderToken })).status, 403);
    const memberList = await call(env, base, { token: responderToken });
    assert.equal(memberList.status, 200);
    assert.deepEqual(memberList.json.automations, []);

    const invalidAutomation = await call(env, base, {
      method: 'POST',
      token: ownerToken,
      body: { name: 'Bad rule', triggerEvent: 'made_up', actionType: 'notify_maintainers' },
    });
    assert.equal(invalidAutomation.status, 400);

    const create = await call(env, base, {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'Notify project maintainers',
        triggerEvent: 'task_created',
        actionType: 'notify_maintainers',
        config: { channel: 'project' },
        isEnabled: true,
        requireConfirmation: true,
      },
    });
    assert.equal(create.status, 201);
    const rule = create.json.automation as Record<string, unknown>;
    assert.equal(rule.isEnabled, true);
    const ruleId = String(rule.id);

    const dryRun = await call(env, `${base}/${encodeURIComponent(ruleId)}/dry-run`, {
      method: 'POST',
      token: responderToken,
    });
    assert.equal(dryRun.status, 200);
    const dryRunResult = dryRun.json.result as Record<string, unknown>;
    assert.equal(dryRunResult.status, 'simulated');
    assert.equal(dryRunResult.mode, 'dry_run');
    assert.match(String(dryRunResult.summary), /Dry run/);

    const listAfterDryRun = await call(env, base, { token: responderToken });
    assert.equal((listAfterDryRun.json.automations as Array<unknown>).length, 1);
    assert.equal((listAfterDryRun.json.executions as Array<unknown>).length, 1);

    const forbiddenDelete = await call(env, `${base}/${encodeURIComponent(ruleId)}`, {
      method: 'DELETE',
      token: outsiderToken,
    });
    assert.equal(forbiddenDelete.status, 403);

    const deleted = await call(env, `${base}/${encodeURIComponent(ruleId)}`, {
      method: 'DELETE',
      token: ownerToken,
    });
    assert.equal(deleted.status, 200);
    const afterDelete = await call(env, base, { token: ownerToken });
    assert.deepEqual(afterDelete.json.automations, []);
    assert.deepEqual(afterDelete.json.executions, []);
  } finally {
    db.close();
  }
});
