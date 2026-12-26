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
  } finally {
    db.close();
  }
});
