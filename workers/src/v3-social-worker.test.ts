import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { handleV3SocialWorkerRoute } from './v3Social.ts';
import type { UserRow } from './mappers.ts';
import type { D1Database, D1PreparedStatement, D1Result, Env } from './types.ts';

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'database', 'migrations');
const MIGRATIONS = fs.readdirSync(MIGRATIONS_DIR).filter((file) => /^\d{4}_.+\.sql$/.test(file)).sort();

function createSqliteD1(): { db: DatabaseSync; d1: D1Database } {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  for (const file of MIGRATIONS) db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'));
  const statement = (sql: string, args: unknown[] = []): D1PreparedStatement => ({
    bind(...next: unknown[]) { return statement(sql, next); },
    async all<T = unknown>() { return { results: db.prepare(sql).all(...(args as never[])) as T[] }; },
    async first<T = unknown>() { return (db.prepare(sql).get(...(args as never[])) as T | undefined) ?? null; },
    async run() {
      const result = db.prepare(sql).run(...(args as never[]));
      return { success: true, meta: { changes: Number(result.changes ?? 0) } };
    },
  });
  const d1: D1Database = {
    prepare(sql: string) { return statement(sql); },
    async batch<T = unknown>(items: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      db.exec('BEGIN');
      try {
        const results: D1Result<T>[] = [];
        for (const item of items) {
          const result = await item.run();
          results.push({ results: [], success: result.success, meta: result.meta });
        }
        db.exec('COMMIT');
        return results;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return { db, d1 };
}

function user(id: string, username: string): UserRow {
  return {
    id, username, email: username + '@example.test', password_hash: null,
    display_name: username.charAt(0).toUpperCase() + username.slice(1),
    bio: '', location: '', avatar_url: null, github_username: null, github_url: null,
    availability: 'open', platform_role: 'user', email_verified_at: null,
    skills_json: JSON.stringify(['typescript', 'sqlite']), interests_json: '[]',
    is_demo: 0, deactivated_at: null,
    created_at: '2026-12-26T00:00:00.000Z', updated_at: '2026-12-26T00:00:00.000Z',
  };
}

function handlers(viewer: UserRow | null) {
  return {
    requireAuth: async () => viewer
      ? { user: viewer, response: null as null }
      : { user: null, response: new Response('Unauthorized', { status: 401 }) },
    resolveViewer: async () => viewer,
  };
}

function makeRequest(pathname: string, method = 'GET', data?: unknown): Request {
  return new Request('https://draftwork-api.example.test' + pathname, {
    method,
    headers: data === undefined ? {} : { 'content-type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
}

async function invoke(
  d1: D1Database,
  viewer: UserRow | null,
  pathname: string,
  method = 'GET',
  data?: unknown,
  overrides: Partial<Env> = {},
): Promise<Response> {
  const req = makeRequest(pathname, method, data);
  const auth = handlers(viewer);
  const result = await handleV3SocialWorkerRoute(
    req,
    { DB: d1, APP_NAME: 'Draftwork', ENVIRONMENT: 'test', ...overrides } as Env,
    new URL(req.url).pathname,
    method,
    auth.requireAuth,
    auth.resolveViewer,
  );
  assert.ok(result, 'Expected a V3 social route to match ' + method + ' ' + pathname);
  return result;
}

async function json<T>(response: Response): Promise<T> {
  return response.json() as Promise<T>;
}

function insertUser(db: DatabaseSync, value: UserRow): void {
  db.prepare('INSERT INTO users (id,username,email,display_name,password_hash,bio,location,availability,platform_role,is_demo,skills_json,created_at,updated_at) VALUES (?,?,?,?,NULL,?,?,?, ?,0,?,?,?)')
    .run(value.id, value.username, value.email, value.display_name, value.bio, value.location, value.availability,
      value.platform_role, value.skills_json, value.created_at, value.updated_at);
}

test('Organizations persist in D1 and enforce roles for members, teams and announcements', async () => {
  const { db, d1 } = createSqliteD1();
  try {
    const owner = user('org-owner', 'owner');
    const member = user('org-member', 'member');
    insertUser(db, owner);
    insertUser(db, member);

    const created = await invoke(d1, owner, '/api/organizations', 'POST', {
      name: 'Reliable Systems Collective',
      orgType: 'research_group',
      description: 'A group building dependable open-source systems.',
      visibility: 'public',
      onboardingGuide: 'Read the contribution guide first.',
    });
    assert.equal(created.status, 201, await created.clone().text());
    const createdBody = await json<{ organization: { id: string; slug: string; name: string; memberCount: number } }>(created);
    assert.equal(createdBody.organization.name, 'Reliable Systems Collective');
    assert.equal(createdBody.organization.memberCount, 1);

    const list = await invoke(d1, null, '/api/organizations');
    const listBody = await json<{ organizations: Array<{ id: string }> }>(list);
    assert.equal(listBody.organizations.length, 1);
    assert.equal(listBody.organizations[0].id, createdBody.organization.id);

    const forbiddenTeam = await invoke(d1, member, '/api/organizations/' + createdBody.organization.slug + '/teams', 'POST', { name: 'Runtime' });
    assert.equal(forbiddenTeam.status, 403);

    const addMember = await invoke(d1, owner, '/api/organizations/' + createdBody.organization.slug + '/members', 'POST', {
      username: member.username, role: 'member',
    });
    assert.equal(addMember.status, 201, await addMember.clone().text());

    const team = await invoke(d1, owner, '/api/organizations/' + createdBody.organization.slug + '/teams', 'POST', {
      name: 'Runtime Engineering', description: 'Core runtime work.',
    });
    assert.equal(team.status, 201);

    const announcement = await invoke(d1, owner, '/api/organizations/' + createdBody.organization.slug + '/announcements', 'POST', {
      title: 'Welcome',
      body: 'Please read the engineering handbook before your first contribution.',
      visibility: 'public',
    });
    assert.equal(announcement.status, 201);

    const detail = await invoke(d1, member, '/api/organizations/' + createdBody.organization.slug);
    assert.equal(detail.status, 200);
    const detailBody = await json<{
      viewerRole: string;
      members: Array<{ username: string }>;
      teams: Array<{ name: string }>;
      announcements: Array<{ title: string }>;
      analytics: { memberCount: number; teamCount: number };
    }>(detail);
    assert.equal(detailBody.viewerRole, 'member');
    assert.equal(detailBody.members.length, 2);
    assert.equal(detailBody.teams[0].name, 'Runtime Engineering');
    assert.equal(detailBody.announcements[0].title, 'Welcome');
    assert.equal(detailBody.analytics.memberCount, 2);
    assert.equal(detailBody.analytics.teamCount, 1);
  } finally {
    db.close();
  }
});

test('Mentorship profiles, requests, learning plans and resources persist with owner checks', async () => {
  const { db, d1 } = createSqliteD1();
  try {
    const mentor = user('mentor-one', 'mentorone');
    const learner = user('learner-one', 'learnerone');
    insertUser(db, mentor);
    insertUser(db, learner);

    const savedProfile = await invoke(d1, mentor, '/api/mentorship/profile', 'PUT', {
      roleMode: 'mentor',
      declaredExpertise: ['TypeScript', 'Distributed Systems'],
      learningGoals: 'Help engineers learn reliable architecture.',
      availabilityStatus: 'open',
      preferredCadence: 'weekly',
      maxMentees: 2,
      allowContactRequests: true,
    });
    assert.equal(savedProfile.status, 200, await savedProfile.clone().text());

    const mentorList = await invoke(d1, learner, '/api/mentorship/mentors?q=distributed');
    const mentorListBody = await json<{ mentors: Array<{ userId: string; declaredExpertise: string[] }> }>(mentorList);
    assert.equal(mentorListBody.mentors.length, 1);
    assert.equal(mentorListBody.mentors[0].userId, mentor.id);

    const sent = await invoke(d1, learner, '/api/mentorship/requests', 'POST', {
      mentorId: mentor.id,
      topic: 'Distributed systems fundamentals',
      goalsSummary: 'Build intuition for consistency and failure modes.',
    });
    assert.equal(sent.status, 201, await sent.clone().text());
    const sentBody = await json<{ request: { id: string; status: string } }>(sent);
    assert.equal(sentBody.request.status, 'pending');

    const forbidden = await invoke(d1, learner, '/api/mentorship/requests/' + sentBody.request.id + '/respond', 'POST', {
      status: 'accepted',
    });
    assert.equal(forbidden.status, 403);

    const accepted = await invoke(d1, mentor, '/api/mentorship/requests/' + sentBody.request.id + '/respond', 'POST', {
      status: 'accepted',
    });
    assert.equal(accepted.status, 200);
    const requests = await invoke(d1, learner, '/api/mentorship/requests');
    const requestBody = await json<{ requests: Array<{ status: string }> }>(requests);
    assert.equal(requestBody.requests[0].status, 'accepted');

    const plan = await invoke(d1, learner, '/api/mentorship/plans', 'POST', {
      title: 'Reliable API Foundations',
      focusArea: 'HTTP, persistence and failure handling',
      milestones: ['Review HTTP semantics', 'Build an idempotent endpoint'],
    });
    assert.equal(plan.status, 201);
    const planBody = await json<{ plan: { id: string; milestones: Array<{ id: string; completed: boolean }> } }>(plan);
    const toggle = await invoke(d1, learner, '/api/mentorship/plans/' + planBody.plan.id + '/milestones/' + planBody.plan.milestones[0].id + '/toggle', 'POST');
    assert.equal(toggle.status, 200);
    const toggleBody = await json<{ plan: { progressPercent: number } }>(toggle);
    assert.equal(toggleBody.plan.progressPercent, 50);

    const resource = await invoke(d1, learner, '/api/mentorship/resources', 'POST', {
      title: 'HTTP Semantics Guide',
      topic: 'HTTP',
      url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP',
      summary: 'A reference on HTTP requests and responses.',
    });
    assert.equal(resource.status, 201);
    const resourceList = await invoke(d1, null, '/api/mentorship/resources');
    assert.equal((await json<{ resources: unknown[] }>(resourceList)).resources.length, 1);
  } finally {
    db.close();
  }
});

test('Opportunities, applications and opt-in talent discovery persist and enforce ownership', async () => {
  const { db, d1 } = createSqliteD1();
  try {
    const employer = user('opp-employer', 'employer');
    const applicant = user('opp-applicant', 'applicant');
    insertUser(db, employer);
    insertUser(db, applicant);

    const created = await invoke(d1, employer, '/api/opportunities', 'POST', {
      title: 'Build a reliable API',
      roleTitle: 'Backend Contributor',
      compensationType: 'unpaid_open_source',
      compensationSummary: 'Open source contribution',
      description: 'Help build and test reliable API endpoints for an open-source project.',
      requiredSkills: ['typescript', 'sqlite'],
      status: 'published',
    });
    assert.equal(created.status, 201, await created.clone().text());
    const createdBody = await json<{ opportunity: { id: string; status: string } }>(created);
    assert.equal(createdBody.opportunity.status, 'published');

    const board = await invoke(d1, null, '/api/opportunities?compensation=unpaid_open_source');
    const boardBody = await json<{ opportunities: Array<{ id: string }> }>(board);
    assert.equal(boardBody.opportunities.length, 1);

    const application = await invoke(d1, applicant, '/api/opportunities/' + createdBody.opportunity.id + '/apply', 'POST', {
      coverNote: 'I have built several TypeScript services and can contribute tests.',
    });
    assert.equal(application.status, 201);
    const appBody = await json<{ application: { id: string } }>(application);
    const duplicate = await invoke(d1, applicant, '/api/opportunities/' + createdBody.opportunity.id + '/apply', 'POST', {
      coverNote: 'A second application should be rejected.',
    });
    assert.equal(duplicate.status, 409);

    const myApps = await invoke(d1, applicant, '/api/opportunities/applications/mine');
    assert.equal((await json<{ applications: unknown[] }>(myApps)).applications.length, 1);
    const managed = await invoke(d1, employer, '/api/opportunities/mine');
    const managedBody = await json<{ opportunities: Array<{ applicantCount: number; applications: Array<{ status: string }> }> }>(managed);
    assert.equal(managedBody.opportunities[0].applicantCount, 1);
    assert.equal(managedBody.opportunities[0].applications[0].status, 'submitted');

    const forbiddenReview = await invoke(d1, applicant,
      '/api/opportunities/' + createdBody.opportunity.id + '/applications/' + appBody.application.id + '/review',
      'POST', { status: 'accepted' });
    assert.equal(forbiddenReview.status, 403);

    const accepted = await invoke(d1, employer,
      '/api/opportunities/' + createdBody.opportunity.id + '/applications/' + appBody.application.id + '/review',
      'POST', { status: 'accepted', reviewerFeedback: 'Welcome aboard.' });
    assert.equal(accepted.status, 200);

    const preferences = await invoke(d1, applicant, '/api/talent/preferences', 'PUT', {
      discoverable: true, desiredRoles: ['Backend Engineer'],
    });
    assert.equal(preferences.status, 200);
    const talent = await invoke(d1, employer, '/api/talent/discover?skill=typescript');
    const talentBody = await json<{ developers: Array<{ username: string; verifiedContributions: number }> }>(talent);
    assert.equal(talentBody.developers.length, 1);
    assert.equal(talentBody.developers[0].username, applicant.username);
  } finally {
    db.close();
  }
});

test('AI assistant routes expose truthful status and require a configured provider', async () => {
  const { db, d1 } = createSqliteD1();
  try {
    const viewer = user('ai-user', 'aiuser');
    insertUser(db, viewer);

    const status = await invoke(d1, null, '/api/ai/status');
    const statusBody = await json<{ configured: boolean; capabilitiesCount: number }>(status);
    assert.equal(statusBody.configured, false);
    assert.ok(statusBody.capabilitiesCount >= 15);

    const tasks = await invoke(d1, null, '/api/ai/tasks');
    assert.ok((await json<{ capabilities: unknown[] }>(tasks)).capabilities.length >= 15);

    const unauthenticated = await invoke(d1, null, '/api/ai/execute', 'POST', {
      taskId: 'idea_refinement', prompt: 'Improve this project concept.',
    });
    assert.equal(unauthenticated.status, 401);

    const unconfigured = await invoke(d1, viewer, '/api/ai/execute', 'POST', {
      taskId: 'idea_refinement', prompt: 'Improve this project concept.',
    });
    assert.equal(unconfigured.status, 503);
  } finally {
    db.close();
  }
});
