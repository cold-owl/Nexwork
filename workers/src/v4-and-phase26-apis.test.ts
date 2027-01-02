import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import worker from './index.ts';
import { SESSION_COOKIE_NAME } from './http.ts';
import { resetRateLimiterForTests } from './rateLimit.ts';
import type { D1Database, D1PreparedStatement, D1Result, Env } from './types.ts';

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'database', 'migrations');
const ALL_MIGRATIONS = fs
  .readdirSync(MIGRATIONS_DIR)
  .filter((f) => /^\d{4}_.+\.sql$/.test(f))
  .sort();

function createFullMigratedD1(): { db: DatabaseSync; d1: D1Database } {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  for (const file of ALL_MIGRATIONS) {
    db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'));
  }

  const makeStmt = (sql: string, bound: unknown[] = []): D1PreparedStatement & { __query: string } => ({
    __query: sql,
    bind(...values: unknown[]) {
      return makeStmt(sql, values);
    },
    async all<T = unknown>() {
      return { results: db.prepare(sql).all(...(bound as never[])) as T[] };
    },
    async first<T = unknown>() {
      return (db.prepare(sql).get(...(bound as never[])) as T | undefined) ?? null;
    },
    async run() {
      const info = db.prepare(sql).run(...(bound as never[]));
      return { success: true, meta: { changes: Number(info.changes ?? 0) } };
    },
  });

  const d1: D1Database = {
    prepare(query: string) {
      return makeStmt(query);
    },
    async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      const out: D1Result<T>[] = [];
      for (const statement of statements) {
        const query = (statement as D1PreparedStatement & { __query?: string }).__query ?? '';
        if (/^\s*SELECT\b/i.test(query)) {
          const res = await statement.all<T>();
          out.push({ results: res.results, success: true, meta: { changes: 0 } });
        } else {
          const res = await statement.run();
          out.push({ results: [], success: res.success, meta: res.meta });
        }
      }
      return out;
    },
  };

  return { db, d1 };
}

function makeEnv(d1: D1Database): Env {
  return {
    DB: d1,
    APP_NAME: 'Draftwork',
    ENVIRONMENT: 'test',
    SESSION_TRANSPORT: 'dual',
    COOKIE_SAME_SITE: 'none',
    ALLOWED_ORIGINS: 'http://localhost:3000',
  };
}

async function registerUser(
  env: Env,
  username: string,
  email: string,
  displayName: string,
): Promise<{ userId: string; token: string; cookie: string }> {
  const res = await worker.fetch(
    new Request('https://api.preview.example/api/auth/register', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-requested-with': 'Draftwork',
        origin: 'http://localhost:3000',
      },
      body: JSON.stringify({
        username,
        email,
        displayName,
        password: 'StrongTestPassword!99',
      }),
    }),
    env,
  );
  assert.equal(res.status, 201, `register ${username} failed: ${await res.clone().text()}`);
  const setCookie = res.headers.get('set-cookie') ?? '';
  const match = setCookie.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
  assert.ok(match, 'expected session cookie');
  const data = (await res.json()) as { token: string; user: { id: string } };
  return { userId: data.user.id, token: data.token, cookie: `${SESSION_COOKIE_NAME}=${match[1]}` };
}

async function api(
  env: Env,
  method: string,
  pathname: string,
  opts: { cookie?: string; body?: unknown } = {},
): Promise<{ status: number; json: Record<string, any>; text: string }> {
  const headers: Record<string, string> = {
    origin: 'http://localhost:3000',
  };
  if (method !== 'GET' && method !== 'HEAD') {
    headers['x-requested-with'] = 'Draftwork';
  }
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  const res = await worker.fetch(
    new Request(`https://api.preview.example${pathname}`, {
      method,
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    }),
    env,
  );
  const text = await res.text();
  let json: Record<string, any> = {};
  try {
    json = JSON.parse(text) as Record<string, any>;
  } catch {
    json = {};
  }
  return { status: res.status, json, text };
}

test('Cloud workspaces endpoint validates auth and guardrails and honestly reports unconfigured provider', async () => {
  resetRateLimiterForTests();
  const { d1 } = createFullMigratedD1();
  const env = makeEnv(d1);
  const user = await registerUser(env, 'clouddev', 'cloud@example.com', 'Cloud Dev');

  const unauth = await api(env, 'POST', '/api/cloud/workspaces', {
    body: { projectSlug: 'demo', idleTimeoutMinutes: 30 },
  });
  assert.equal(unauth.status, 401);

  const badGuardrail = await api(env, 'POST', '/api/cloud/workspaces', {
    cookie: user.cookie,
    body: { idleAutoShutdownMinutes: 99999, hardCreditCap: 999999, unlimitedPlan: true },
  });
  assert.equal(badGuardrail.status, 400);

  const honest = await api(env, 'POST', '/api/cloud/workspaces', {
    cookie: user.cookie,
    body: { maxSessionMinutes: 120, idleAutoShutdownMinutes: 20, storageQuotaGb: 10, hardCreditCap: 200, unlimitedPlan: false },
  });
  assert.equal(honest.status, 501);
  assert.equal(honest.json.status, 'provider_unconfigured');
});

test('Phase 2 & 3 project routes: task dependencies (with cycle block), watch toggle, task templates & attachments', async () => {
  resetRateLimiterForTests();
  const { db, d1 } = createFullMigratedD1();
  const env = makeEnv(d1);
  const owner = await registerUser(env, 'projowner', 'owner@example.com', 'Proj Owner');
  const member = await registerUser(env, 'projmem', 'mem@example.com', 'Proj Member');
  const now = new Date().toISOString();

  // Seed a project + 2 tasks directly in SQLite
  db.prepare(
    `INSERT INTO projects (
      id, slug, owner_id, name, short_description, full_description, category, project_type,
      maturity_level, difficulty, visibility, license, is_draft, created_at, updated_at, last_activity_at
    ) VALUES ('p-1', 'alpha-proj', ?, 'Alpha Project', 'Test project', 'Full test description', 'Software', 'existing_repo', 'active', 'beginner', 'public', 'MIT', 0, ?, ?, ?)`,
  ).run(owner.userId, now, now, now);
  db.prepare(
    `INSERT INTO project_members (id, project_id, user_id, role, membership_status, joined_at)
     VALUES ('pm-1', 'p-1', ?, 'owner', 'active', ?), ('pm-2', 'p-1', ?, 'contributor', 'active', ?)`,
  ).run(owner.userId, now, member.userId, now);
  db.prepare(
    `INSERT INTO project_tasks (id, project_id, creator_id, title, status, priority, difficulty, created_at, updated_at)
     VALUES ('t-1', 'p-1', ?, 'Task One', 'open', 'medium', 'beginner', ?, ?),
            ('t-2', 'p-1', ?, 'Task Two', 'open', 'high', 'intermediate', ?, ?)`,
  ).run(owner.userId, now, now, owner.userId, now, now);

  // Project dependency graphs are authenticated reads; an active project member can load them.
  const anonDeps = await api(env, 'GET', '/api/projects/alpha-proj/tasks/dependencies');
  assert.equal(anonDeps.status, 401);
  const memberDepsBefore = await api(env, 'GET', '/api/projects/alpha-proj/tasks/dependencies', {
    cookie: member.cookie,
  });
  assert.equal(memberDepsBefore.status, 200);
  assert.deepEqual(memberDepsBefore.json.watchedTaskIds as string[], []);

  // Create dependency t-2 depends on t-1
  const addDep = await api(env, 'POST', '/api/projects/alpha-proj/tasks/t-2/dependencies', {
    cookie: owner.cookie,
    body: { dependsOnTaskId: 't-1' },
  });
  assert.equal(addDep.status, 201);

  // Reverse edge would create cycle -> 409
  const cycleDep = await api(env, 'POST', '/api/projects/alpha-proj/tasks/t-1/dependencies', {
    cookie: owner.cookie,
    body: { dependsOnTaskId: 't-2' },
  });
  assert.equal(cycleDep.status, 409);

  // Watch toggle
  const watchOn = await api(env, 'POST', '/api/projects/alpha-proj/tasks/t-1/watch', {
    cookie: member.cookie,
  });
  assert.equal(watchOn.status, 200);
  assert.equal(watchOn.json.watching, true);

  const memberDepsAfter = await api(env, 'GET', '/api/projects/alpha-proj/tasks/dependencies', {
    cookie: member.cookie,
  });
  assert.equal(memberDepsAfter.status, 200);
  assert.ok((memberDepsAfter.json.watchedTaskIds as string[]).includes('t-1'));

  // Delete dependency
  const depId = addDep.json.dependency.id;
  const delDep = await api(env, 'DELETE', `/api/projects/alpha-proj/tasks/t-2/dependencies/${depId}`, {
    cookie: owner.cookie,
  });
  assert.equal(delDep.status, 200);

  // Task templates RBAC: contributor forbidden, owner allowed
  const listTpl = await api(env, 'GET', '/api/projects/alpha-proj/task-templates', {
    cookie: owner.cookie,
  });
  assert.equal(listTpl.status, 200);
  assert.ok(Array.isArray(listTpl.json.templates) && listTpl.json.templates.length > 0);

  const memberTpl = await api(env, 'POST', '/api/projects/alpha-proj/task-templates', {
    cookie: member.cookie,
    body: { name: 'Bug report', titleTemplate: '[Bug] ' },
  });
  assert.equal(memberTpl.status, 403);

  const ownerTpl = await api(env, 'POST', '/api/projects/alpha-proj/task-templates', {
    cookie: owner.cookie,
    body: { name: 'Bug report', category: 'bug', titlePrefix: '[Bug] ', defaultPriority: 'high' },
  });
  assert.equal(ownerTpl.status, 201);

  // Attachment metadata requires sign-in even though R2 binary storage is disabled.
  const anonAttachments = await api(env, 'GET', '/api/projects/alpha-proj/attachments');
  assert.equal(anonAttachments.status, 401);
  const att = await api(env, 'GET', '/api/projects/alpha-proj/attachments', {
    cookie: owner.cookie,
  });
  assert.equal(att.status, 200);
  assert.equal(att.json.r2Configured, false);

  // Project documents: preview contract is supported by the production Worker too.
  const createdDoc = await api(env, 'POST', '/api/projects/alpha-proj/docs', {
    cookie: owner.cookie,
    body: {
      title: 'Architecture Notes',
      section: 'Engineering',
      contentMarkdown: '# Initial design\\n\\nDocument the system boundaries.',
    },
  });
  assert.equal(createdDoc.status, 201, createdDoc.text);
  const docId = String(createdDoc.json.doc.id);
  assert.equal(createdDoc.json.doc.title, 'Architecture Notes');

  // Active project members can edit document fields without changing its stable slug.
  const originalSlug = String(createdDoc.json.doc.slug);
  const editedDoc = await api(env, 'PATCH', `/api/projects/alpha-proj/docs/${encodeURIComponent(docId)}`, {
    cookie: member.cookie,
    body: {
      title: 'Architecture and Runtime Notes',
      section: 'Design',
      contentMarkdown: '# Updated architecture\\n\\nDocument the current runtime.',
    },
  });
  assert.equal(editedDoc.status, 200, editedDoc.text);
  assert.equal(editedDoc.json.doc.title, 'Architecture and Runtime Notes');
  assert.equal(editedDoc.json.doc.section, 'Design');
  assert.equal(editedDoc.json.doc.slug, originalSlug);

  // Archiving is a PATCH operation; archived documents no longer appear in the default list.
  const archivedDoc = await api(env, 'PATCH', `/api/projects/alpha-proj/docs/${encodeURIComponent(docId)}`, {
    cookie: owner.cookie,
    body: { archived: true },
  });
  assert.equal(archivedDoc.status, 200, archivedDoc.text);
  assert.ok(archivedDoc.json.doc.archivedAt);

  const visibleDocs = await api(env, 'GET', '/api/projects/alpha-proj/docs', {
    cookie: owner.cookie,
  });
  assert.equal(visibleDocs.status, 200);
  assert.equal(visibleDocs.json.docs.some((doc: { id: string }) => doc.id === docId), false);

  // Archived documents can be restored without recreating their identity.
  const restoredDoc = await api(env, 'PATCH', `/api/projects/alpha-proj/docs/${encodeURIComponent(docId)}`, {
    cookie: member.cookie,
    body: { archived: false },
  });
  assert.equal(restoredDoc.status, 200, restoredDoc.text);
  assert.equal(restoredDoc.json.doc.archivedAt, null);

  const restoredList = await api(env, 'GET', '/api/projects/alpha-proj/docs', {
    cookie: member.cookie,
  });
  assert.equal(restoredList.json.docs.some((doc: { id: string }) => doc.id === docId), true);

  const invalidDocUpdate = await api(env, 'PATCH', `/api/projects/alpha-proj/docs/${encodeURIComponent(docId)}`, {
    cookie: member.cookie,
    body: { title: 'x' },
  });
  assert.equal(invalidDocUpdate.status, 400);

  // ADR lifecycle updates are maintainer-only and match the preview contract.
  const createdAdr = await api(env, 'POST', '/api/projects/alpha-proj/adrs', {
    cookie: owner.cookie,
    body: {
      title: 'Use D1 for project knowledge',
      context: 'The application needs durable project documentation.',
      problem: 'Process-local stores are not durable across Worker isolates.',
      decision: 'Persist project records in D1.',
    },
  });
  assert.equal(createdAdr.status, 201, createdAdr.text);
  const adrId = String(createdAdr.json.adr.id);
  const forbiddenAdrUpdate = await api(env, 'PATCH', `/api/projects/alpha-proj/adrs/${encodeURIComponent(adrId)}`, {
    cookie: member.cookie,
    body: { status: 'accepted' },
  });
  assert.equal(forbiddenAdrUpdate.status, 403);
  const acceptedAdr = await api(env, 'PATCH', `/api/projects/alpha-proj/adrs/${encodeURIComponent(adrId)}`, {
    cookie: owner.cookie,
    body: { status: 'accepted' },
  });
  assert.equal(acceptedAdr.status, 200, acceptedAdr.text);
  assert.equal(acceptedAdr.json.adr.status, 'accepted');

  // RFC creation defaults to draft in both preview and Worker; maintainers control lifecycle.
  const createdRfc = await api(env, 'POST', '/api/projects/alpha-proj/rfcs', {
    cookie: owner.cookie,
    body: {
      title: 'Adopt a versioned API contract',
      summary: 'Define stable request and response shapes.',
      bodyMarkdown: '# Proposal\\n\\nDocument API contracts before implementation.',
    },
  });
  assert.equal(createdRfc.status, 201, createdRfc.text);
  assert.equal(createdRfc.json.rfc.status, 'draft');
  const rfcId = String(createdRfc.json.rfc.id);
  const forbiddenRfcUpdate = await api(env, 'PATCH', `/api/projects/alpha-proj/rfcs/${encodeURIComponent(rfcId)}`, {
    cookie: member.cookie,
    body: { status: 'accepted' },
  });
  assert.equal(forbiddenRfcUpdate.status, 403);
  const acceptedRfc = await api(env, 'PATCH', `/api/projects/alpha-proj/rfcs/${encodeURIComponent(rfcId)}`, {
    cookie: owner.cookie,
    body: { status: 'accepted' },
  });
  assert.equal(acceptedRfc.status, 200, acceptedRfc.text);
  assert.equal(acceptedRfc.json.rfc.status, 'accepted');
});

test('v4 Marketplace: eligibility, service publish, order lifecycle RBAC, review triggers, reputation & disputes', async () => {
  resetRateLimiterForTests();
  const { db, d1 } = createFullMigratedD1();
  const env = makeEnv(d1);
  const seller = await registerUser(env, 'sellerdev', 'seller@example.com', 'Seller Dev');
  const buyer = await registerUser(env, 'buyerdev', 'buyer@example.com', 'Buyer Dev');
  const outsider = await registerUser(env, 'outsider', 'outsider@example.com', 'Outsider');
  const admin = await registerUser(env, 'modadmin', 'admin@example.com', 'Mod Admin');
  db.prepare(`UPDATE users SET platform_role = 'admin' WHERE id = ?`).run(admin.userId);

  // Declare eligibility for seller & buyer
  const sellerElig = await api(env, 'PUT', '/api/eligibility/me', {
    cookie: seller.cookie,
    body: { isAdult18Plus: true, jurisdictionCountry: 'US', acceptedMarketplaceTerms: true },
  });
  assert.equal(sellerElig.status, 200);

  const buyerElig = await api(env, 'PUT', '/api/eligibility/me', {
    cookie: buyer.cookie,
    body: { isAdult18Plus: true, jurisdictionCountry: 'US', acceptedMarketplaceTerms: true },
  });
  assert.equal(buyerElig.status, 200);

  // Seller updates profile & publishes service
  const prof = await api(env, 'PUT', '/api/freelance/seller-profile', {
    cookie: seller.cookie,
    body: { headline: 'Backend & Worker API specialist', specializations: ['TypeScript', 'D1'] },
  });
  assert.equal(prof.status, 200);

  const createSvc = await api(env, 'POST', '/api/freelance/services', {
    cookie: seller.cookie,
    body: {
      title: 'Cloudflare Worker API Audit',
      category: 'backend_apis',
      description: 'Comprehensive audit of your Worker endpoints, D1 queries, and RBAC rules.',
      startingPriceCents: 15000,
      deliveryDays: 5,
      technologies: ['TypeScript', 'Cloudflare D1'],
    },
  });
  assert.equal(createSvc.status, 201, createSvc.text);
  const slug = createSvc.json.service.slug;

  // Browse, view, and save
  const browse = await api(env, 'GET', '/api/freelance/services?category=backend_apis');
  assert.equal(browse.status, 200);
  assert.equal(browse.json.services.length, 1);

  const saveToggle = await api(env, 'POST', `/api/freelance/services/${slug}/save`, {
    cookie: buyer.cookie,
  });
  assert.equal(saveToggle.status, 200);
  assert.equal(saveToggle.json.saved, true);

  // Self-order blocked
  const selfOrder = await api(env, 'POST', '/api/freelance/orders', {
    cookie: seller.cookie,
    body: { serviceSlug: slug, packageTier: 'basic' },
  });
  assert.equal(selfOrder.status, 400);

  // Buyer orders service
  const orderRes = await api(env, 'POST', '/api/freelance/orders', {
    cookie: buyer.cookie,
    body: { serviceSlug: slug, packageTier: 'basic', buyerRequirements: 'Review auth endpoints' },
  });
  assert.equal(orderRes.status, 201, orderRes.text);
  const orderId = orderRes.json.order.id;

  // Payment summary outsider blocked
  const outsiderPay = await api(env, 'GET', `/api/payments/orders/${orderId}/summary`, {
    cookie: outsider.cookie,
  });
  assert.equal(outsiderPay.status, 403);
  const buyerPay = await api(env, 'GET', `/api/payments/orders/${orderId}/summary`, {
    cookie: buyer.cookie,
  });
  assert.equal(buyerPay.status, 200);

  // Order messages
  const msg = await api(env, 'POST', `/api/freelance/orders/${orderId}/messages`, {
    cookie: buyer.cookie,
    body: { body: 'Sharing repo details shortly.' },
  });
  assert.equal(msg.status, 201);

  // Review before completion blocked
  const earlyRev = await api(env, 'POST', `/api/freelance/orders/${orderId}/review`, {
    cookie: buyer.cookie,
    body: { rating: 5, comment: 'Too early!' },
  });
  assert.equal(earlyRev.status, 409);

  // Valid lifecycle: confirmed -> in_progress -> delivered (seller) -> completed (buyer)
  assert.equal(
    (await api(env, 'POST', `/api/freelance/orders/${orderId}/transition`, { cookie: seller.cookie, body: { status: 'confirmed' } })).status,
    200,
  );
  assert.equal(
    (await api(env, 'POST', `/api/freelance/orders/${orderId}/transition`, { cookie: seller.cookie, body: { status: 'in_progress' } })).status,
    200,
  );
  // Buyer cannot mark delivered
  assert.equal(
    (await api(env, 'POST', `/api/freelance/orders/${orderId}/transition`, { cookie: buyer.cookie, body: { status: 'delivered', deliveryNote: 'Fake' } })).status,
    403,
  );
  // Seller delivers with safe evidence URL
  const badUrlDeliv = await api(env, 'POST', `/api/freelance/orders/${orderId}/transition`, {
    cookie: seller.cookie,
    body: { status: 'delivered', deliveryNote: 'Bad link', deliveryEvidenceUrl: 'javascript:alert(1)' },
  });
  assert.equal(badUrlDeliv.status, 400);
  const goodDeliv = await api(env, 'POST', `/api/freelance/orders/${orderId}/transition`, {
    cookie: seller.cookie,
    body: { status: 'delivered', deliveryNote: 'Audit report attached.', deliveryEvidenceUrl: 'https://example.com/audit' },
  });
  assert.equal(goodDeliv.status, 200);
  // Buyer completes
  const complete = await api(env, 'POST', `/api/freelance/orders/${orderId}/transition`, {
    cookie: buyer.cookie,
    body: { status: 'completed' },
  });
  assert.equal(complete.status, 200);

  // Verified review + duplicate review blocked
  const rev = await api(env, 'POST', `/api/freelance/orders/${orderId}/review`, {
    cookie: buyer.cookie,
    body: { rating: 5, comment: 'Thorough and actionable security audit!' },
  });
  assert.equal(rev.status, 201);
  const dupRev = await api(env, 'POST', `/api/freelance/orders/${orderId}/review`, {
    cookie: buyer.cookie,
    body: { rating: 5, comment: 'Duplicate review attempt' },
  });
  assert.equal(dupRev.status, 409);

  // Seller & buyer dashboards + reputation
  const sellerDash = await api(env, 'GET', '/api/freelance/dashboard/seller', { cookie: seller.cookie });
  assert.equal(sellerDash.status, 200);
  assert.equal(sellerDash.json.stats.completed, 1);

  const buyerDash = await api(env, 'GET', '/api/freelance/dashboard/buyer', { cookie: buyer.cookie });
  assert.equal(buyerDash.status, 200);
  assert.equal(buyerDash.json.savedServices.length, 1);

  const rep = await api(env, 'GET', '/api/reputation/sellerdev');
  assert.equal(rep.status, 200);
  assert.ok(Array.isArray(rep.json.reputation?.categories));

  // Disputes + admin resolution RBAC
  const disp = await api(env, 'POST', '/api/disputes', {
    cookie: buyer.cookie,
    body: { orderId, targetType: 'order', reason: 'Clarification needed on invoice breakdown.' },
  });
  assert.equal(disp.status, 201);
  const disputeId = disp.json.dispute.id;
  assert.equal((await api(env, 'GET', '/api/admin/disputes', { cookie: outsider.cookie })).status, 403);
  assert.equal(
    (await api(env, 'POST', `/api/admin/disputes/${disputeId}/resolve`, {
      cookie: admin.cookie,
      body: { status: 'resolved', resolutionNote: 'Invoice clarified.' },
    })).status,
    200,
  );

  // Attribution dispute
  const attr = await api(env, 'POST', '/api/attribution-disputes', {
    cookie: buyer.cookie,
    body: { subjectType: 'contribution', subjectId: 'c-123', explanation: 'Co-authored the migration script.' },
  });
  assert.equal(attr.status, 201);
  assert.equal((await api(env, 'GET', '/api/admin/attribution-disputes', { cookie: admin.cookie })).status, 200);
});

test('v4 Achievements, Case Studies, Hiring Pipeline/Privacy/Blocks & Project Contracts', async () => {
  resetRateLimiterForTests();
  const { db, d1 } = createFullMigratedD1();
  const env = makeEnv(d1);
  const dev = await registerUser(env, 'talentdev', 'talent@example.com', 'Talent Dev');
  const recruiter = await registerUser(env, 'recruiter1', 'rec@example.com', 'Recruiter One');
  const blockedRec = await registerUser(env, 'blockedrec', 'blocked@example.com', 'Blocked Rec');
  const admin = await registerUser(env, 'v4admin', 'v4admin@example.com', 'V4 Admin');
  db.prepare(`UPDATE users SET platform_role = 'admin' WHERE id = ?`).run(admin.userId);

  // Public case study lookup
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO portfolio_case_studies (
      id, user_id, slug, title, is_public, created_at, updated_at
    ) VALUES ('cs-1', ?, 'edge-cache', 'Edge Cache Study', 1, ?, ?)`,
  ).run(dev.userId, now, now);
  const cs = await api(env, 'GET', '/api/case-studies/talentdev/edge-cache');
  assert.equal(cs.status, 200);
  assert.equal(cs.json.caseStudy.slug, 'edge-cache');

  // External achievement connect (honest publicly_linked) + block self-verification
  const conn = await api(env, 'POST', '/api/achievements/connect', {
    cookie: dev.cookie,
    body: { providerId: 'leetcode', externalHandle: 'talent_dev' },
  });
  assert.equal(conn.status, 201);
  const connId = conn.json.connection.id;
  // LeetCode sync honestly returns 501 sync_unavailable
  const syncRes = await api(env, 'POST', `/api/achievements/connections/${connId}/sync`, {
    cookie: dev.cookie,
  });
  assert.equal(syncRes.status, 501);

  const selfVerify = await api(env, 'POST', '/api/achievements', {
    cookie: dev.cookie,
    body: {
      providerId: 'devpost',
      title: 'Hackathon Winner',
      externalHandle: 'talentdev',
      evidenceUrl: 'https://devpost.com/software/example',
      verificationStatus: 'provider_verified',
    },
  });
  assert.equal(selfVerify.status, 403);

  const manualAch = await api(env, 'POST', '/api/achievements', {
    cookie: dev.cookie,
    body: {
      providerId: 'devpost',
      title: 'Hackathon Winner',
      externalHandle: 'talentdev',
      evidenceUrl: 'https://devpost.com/software/example',
    },
  });
  assert.equal(manualAch.status, 201);
  const achId = manualAch.json.achievement.id;

  // Reject javascript: evidenceUrl
  const badAch = await api(env, 'POST', '/api/achievements', {
    cookie: dev.cookie,
    body: {
      providerId: 'devpost',
      title: 'XSS Attempt',
      externalHandle: 'talentdev',
      evidenceUrl: 'javascript:alert(1)',
    },
  });
  assert.equal(badAch.status, 400);

  const credentialedEvidenceUrl = await api(env, 'POST', '/api/achievements', {
    cookie: dev.cookie,
    body: {
      providerId: 'devpost',
      title: 'Credentialed Evidence URL',
      externalHandle: 'talentdev',
      evidenceUrl: 'https://user:password@example.com/evidence',
    },
  });
  assert.equal(credentialedEvidenceUrl.status, 400);

  // Admin verifies achievement; non-admin gets 403
  assert.equal((await api(env, 'POST', `/api/admin/achievements/${achId}/verify`, { cookie: dev.cookie })).status, 403);
  const verified = await api(env, 'POST', `/api/admin/achievements/${achId}/verify`, { cookie: admin.cookie });
  assert.equal(verified.status, 200);
  assert.equal(verified.json.achievement.verificationStatus, 'evidence_verified');

  // Disconnect cascades cleanly
  const delConn = await api(env, 'DELETE', `/api/achievements/connections/${connId}`, { cookie: dev.cookie });
  assert.equal(delConn.status, 200);

  // Hiring privacy + recruiter block
  const priv = await api(env, 'PUT', '/api/hiring/privacy', {
    cookie: dev.cookie,
    body: { discoverableToRecruiters: true },
  });
  assert.equal(priv.status, 200);

  const blk = await api(env, 'POST', '/api/hiring/blocked-recruiters', {
    cookie: dev.cookie,
    body: { username: 'blockedrec', reason: 'Spam messages' },
  });
  assert.equal(blk.status, 201);

  // Normal recruiter sees talentdev; blocked recruiter does NOT
  const seenByOk = await api(env, 'GET', '/api/hiring/talent', { cookie: recruiter.cookie });
  assert.equal(seenByOk.status, 200);
  assert.ok(seenByOk.json.candidates.some((c: { username: string }) => c.username === 'talentdev'));

  const seenByBlocked = await api(env, 'GET', '/api/hiring/talent', { cookie: blockedRec.cookie });
  assert.equal(seenByBlocked.status, 200);
  assert.ok(!seenByBlocked.json.candidates.some((c: { username: string }) => c.username === 'talentdev'));

  // Hiring shortlist
  const sl = await api(env, 'POST', '/api/hiring/shortlists', {
    cookie: recruiter.cookie,
    body: { candidateUsername: 'talentdev', listName: 'Backend Q1' },
  });
  assert.equal(sl.status, 201);

  // Post job, apply, advance stage, and verify candidate CANNOT read private recruiter notes
  const job = await api(env, 'POST', '/api/hiring/jobs', {
    cookie: recruiter.cookie,
    body: {
      organizationName: 'Acme Labs',
      title: 'Senior Systems Engineer',
      opportunityType: 'full_time',
      description: 'Build distributed edge services and collaborate with platform engineers.',
      requiredSkills: ['TypeScript', 'Rust'],
    },
  });
  assert.equal(job.status, 201);
  const jobId = job.json.job.id;

  const apply = await api(env, 'POST', `/api/hiring/jobs/${jobId}/apply`, {
    cookie: dev.cookie,
    body: { coverNote: 'I have shipped production Cloudflare Workers systems.' },
  });
  assert.equal(apply.status, 201);
  const appId = apply.json.application.id;

  const stage = await api(env, 'POST', `/api/hiring/pipeline/${appId}/stage`, {
    cookie: recruiter.cookie,
    body: { stage: 'shortlisted' },
  });
  assert.equal(stage.status, 200);
  assert.equal(stage.json.application.stage, 'shortlisted');

  const addNote = await api(env, 'POST', `/api/hiring/pipeline/${appId}/notes`, {
    cookie: recruiter.cookie,
    body: { noteBody: 'Strong portfolio evidence, schedule technical screen.' },
  });
  assert.equal(addNote.status, 201);

  const candReadNotes = await api(env, 'GET', `/api/hiring/pipeline/${appId}/notes`, { cookie: dev.cookie });
  assert.equal(candReadNotes.status, 403);
  const recReadNotes = await api(env, 'GET', `/api/hiring/pipeline/${appId}/notes`, { cookie: recruiter.cookie });
  assert.equal(recReadNotes.status, 200);
  assert.equal(recReadNotes.json.notes.length, 1);

  // Project contracts (requires eligibility)
  await api(env, 'PUT', '/api/eligibility/me', {
    cookie: recruiter.cookie,
    body: { isAdult18Plus: true, jurisdictionCountry: 'US', acceptedMarketplaceTerms: true },
  });
  await api(env, 'PUT', '/api/eligibility/me', {
    cookie: dev.cookie,
    body: { isAdult18Plus: true, jurisdictionCountry: 'US', acceptedMarketplaceTerms: true },
  });

  const ctr = await api(env, 'POST', '/api/contracts', {
    cookie: recruiter.cookie,
    body: {
      title: 'Telemetry Dashboard Build',
      scopeSummary: 'Deliver a clean analytics dashboard backed by parameterized D1 queries.',
      budgetCents: 250000,
      milestones: [{ title: 'Schema & API', amountCents: 100000 }],
    },
  });
  assert.equal(ctr.status, 201);
  const ctrId = ctr.json.contract.id;

  const ctrApp = await api(env, 'POST', `/api/contracts/${ctrId}/apply`, {
    cookie: dev.cookie,
    body: { proposal: 'I can deliver this dashboard in 3 weeks with full tests.' },
  });
  assert.equal(ctrApp.status, 201);

  // Duplicate contract application -> 409
  const ctrDup = await api(env, 'POST', `/api/contracts/${ctrId}/apply`, {
    cookie: dev.cookie,
    body: { proposal: 'Sending a second proposal for the same contract.' },
  });
  assert.equal(ctrDup.status, 409);

  // Persist check: verify rows directly in SQLite
  assert.equal((db.prepare('SELECT COUNT(*) AS cnt FROM contract_applications').get() as { cnt: number }).cnt, 1);
  assert.equal((db.prepare('SELECT COUNT(*) AS cnt FROM hiring_pipeline_notes').get() as { cnt: number }).cnt, 1);
});


test('personal data export includes the owner’s Academy and AI usage records without leaking another user’s data', async () => {
  const { db, d1 } = createFullMigratedD1();
  const env = makeEnv(d1);
  const owner = await registerUser(env, 'exportowner', 'export-owner@example.com', 'Export Owner');
  const other = await registerUser(env, 'exportother', 'export-other@example.com', 'Other User');
  const now = new Date().toISOString();

  db.prepare(
    "INSERT INTO academy_learner_profiles (user_id, experience_level, known_languages_json, target_languages_json, goal_id, custom_goal, pace, daily_minutes, explanation_style, weak_areas_json, strengths_json, updated_at) VALUES (?, 'beginner', '[]', '[\"python\"]', 'python-zero', 'Build a CLI', 'steady', 30, 'step_by_step', '[]', '[]', ?)",
  ).run(owner.userId, now);
  db.prepare(
    "INSERT INTO academy_learner_profiles (user_id, experience_level, known_languages_json, target_languages_json, goal_id, custom_goal, pace, daily_minutes, explanation_style, weak_areas_json, strengths_json, updated_at) VALUES (?, 'advanced', '[\"rust\"]', '[\"go\"]', 'custom', 'Other user data', 'intensive', 60, 'code_first', '[]', '[]', ?)",
  ).run(other.userId, now);
  db.prepare(
    "INSERT INTO community_posts (id, user_id, project_id, category, title, content, created_at, updated_at) VALUES ('community-export', ?, NULL, 'show_and_tell', 'My community post', 'Post content', ?, ?)",
  ).run(owner.userId, now, now);
  db.prepare(
    "INSERT INTO community_post_revisions (id, post_id, editor_id, version_number, title, content, category, edit_summary, created_at) VALUES ('community-revision-export', 'community-export', ?, 1, 'My earlier title', 'Earlier content', 'show_and_tell', 'Initial post', ?)",
  ).run(owner.userId, now);
  db.prepare(
    "INSERT INTO community_bookmarks (id, user_id, post_id, created_at) VALUES ('community-bookmark-export', ?, 'community-export', ?)",
  ).run(owner.userId, now);
  db.prepare(
    "INSERT INTO community_topic_subscriptions (id, user_id, topic_slug, created_at) VALUES ('community-topic-export', ?, 'engineering', ?)",
  ).run(owner.userId, now);
  db.prepare(
    "INSERT INTO community_accepted_answers (post_id, comment_id, accepted_by_user_id, accepted_at) VALUES ('community-export', 'answer-1', ?, ?)",
  ).run(owner.userId, now);
  db.prepare(
    "INSERT INTO community_post_tags (id, post_id, tag) VALUES ('community-tag-export', 'community-export', 'backend')",
  ).run();
  db.prepare(
    "INSERT INTO notifications (id, user_id, type, content, link_path, read_at, created_at) VALUES ('notification-export', ?, 'system', 'Your profile was updated', '/profile', NULL, ?)",
  ).run(owner.userId, now);
  db.prepare(
    'INSERT INTO notification_preferences (user_id, updated_at) VALUES (?, ?)',
  ).run(owner.userId, now);
  db.prepare(
    'INSERT INTO user_coordination_preferences (user_id, timezone, preferred_hours, updated_at) VALUES (?, ?, ?, ?)',
  ).run(owner.userId, 'Asia/Kolkata', 'Evenings', now);
  db.prepare(
    'INSERT INTO projects (id, slug, owner_id, name, short_description, full_description, category, project_type, difficulty, last_activity_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run('project-export', 'export-project', owner.userId, 'My Export Project', 'Short summary', 'Full project description', 'developer-tools', 'new_idea', 'beginner', now, now, now);
  db.prepare(
    'INSERT INTO async_team_updates (id, project_id, user_id, completed_summary, working_on_summary, blocked_summary, needs_help, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)',
  ).run('async-export', 'project-export', owner.userId, 'Finished export tests', 'Reviewing docs', '', now);
  db.prepare(
    "INSERT INTO audit_logs (id, actor_user_id, action, target_type, target_id, metadata_json, created_at) VALUES ('audit-export', ?, 'updated_profile', 'user', ?, '{}', ?)",
  ).run(owner.userId, owner.userId, now);
  db.prepare(
    "INSERT INTO api_keys (id, user_id, label, key_prefix, key_hash, scopes_json, last_used_at, expires_at, revoked_at, created_at) VALUES ('api-key-export', ?, 'CI integration', 'dw_live_abc', 'never-export-this-api-key-hash', '[\"read:projects\"]', ?, ?, NULL, ?)",
  ).run(owner.userId, now, new Date(Date.now() + 86_400_000).toISOString(), now);
  db.prepare(
    "INSERT INTO academy_lesson_progress (user_id, lesson_id, status, time_spent_seconds, video_completed, attempts, updated_at) VALUES (?, 'lesson-1', 'completed', 240, 1, 1, ?)",
  ).run(owner.userId, now);
  db.prepare(
    "INSERT INTO academy_concept_mastery (user_id, concept, attempts, passes, mastery_score, last_practiced_at, needs_revision) VALUES (?, 'variables', 1, 1, 100, ?, 0)",
  ).run(owner.userId, now);
  db.prepare(
    "INSERT INTO academy_submissions (id, user_id, lesson_id, exercise_id, code_or_answer, passed, score, hints_used, feedback, evaluated_by, created_at) VALUES ('sub-export', ?, 'lesson-1', 'exercise-1', 'my answer', 1, 100, 0, 'Correct', 'local_rubric', ?)",
  ).run(owner.userId, now);
  db.prepare(
    "INSERT INTO academy_mentor_messages (id, user_id, role, content, lesson_id, provider, is_live_ai, tokens_estimated, created_at) VALUES ('mentor-export', ?, 'assistant', 'Your explanation', 'lesson-1', 'gemini', 1, 50, ?)",
  ).run(owner.userId, now);
  db.prepare(
    "INSERT INTO academy_forum_posts (id, author_user_id, author_name, author_username, title, body, tags_json, reports_count, created_at) VALUES ('post-export', ?, 'Export Owner', 'exportowner', 'My question', 'My forum content', '[]', 0, ?)",
  ).run(owner.userId, now);
  db.prepare(
    "INSERT INTO academy_forum_posts (id, author_user_id, author_name, author_username, title, body, tags_json, reports_count, created_at) VALUES ('post-other', ?, 'Other User', 'exportother', 'Other question', 'Private other record', '[]', 0, ?)",
  ).run(other.userId, now);
  db.prepare(
    "INSERT INTO academy_forum_replies (id, post_id, author_user_id, author_name, body, created_at) VALUES ('reply-export', 'post-export', ?, 'Export Owner', 'My reply', ?)",
  ).run(owner.userId, now);
  db.prepare(
    "INSERT INTO academy_forum_reports (id, post_id, reporter_user_id, reason, created_at) VALUES ('report-export', 'post-export', ?, 'My report', ?)",
  ).run(owner.userId, now);
  db.prepare(
    "INSERT INTO academy_generated_plans (id, user_id, version, status, title, summary, target_outcome, estimated_weeks, plan_json, provider, model, created_at, updated_at) VALUES ('plan-export', ?, 1, 'active', 'My plan', 'A personalized plan for learning.', 'Build a tested CLI application.', 4, '{\"privateAnswerKey\":2}', 'gemini', 'gemini-test', ?, ?)",
  ).run(owner.userId, now, now);
  db.prepare(
    "INSERT INTO ai_usage_logs (id, user_id, project_id, task_id, provider_name, authorized_private_context, status, created_at) VALUES ('ai-usage-export', ?, NULL, 'idea_refinement', 'gemini', 0, 'succeeded', ?)",
  ).run(owner.userId, now);

  db.prepare(
    "INSERT INTO project_tasks (id, project_id, creator_id, assigned_user_id, title, description, difficulty, status, priority, labels_json, created_at, updated_at) VALUES ('task-export', 'project-export', ?, ?, 'My export task', 'A task owned by me', 'beginner', 'open', 'medium', '[]', ?, ?)",
  ).run(owner.userId, other.userId, now, now);
  db.prepare(
    "INSERT INTO project_discussions (id, project_id, user_id, title, content, kind, created_at, updated_at) VALUES ('discussion-export', 'project-export', ?, 'My project question', 'Project discussion content', 'question', ?, ?)",
  ).run(owner.userId, now, now);
  db.prepare(
    "INSERT INTO discussion_comments (id, discussion_id, user_id, content, created_at) VALUES ('discussion-comment-export', 'discussion-export', ?, 'A reply in my discussion', ?)",
  ).run(other.userId, now);
  db.prepare(
    "INSERT INTO project_documents (id, project_id, section, title, slug, content_markdown, sort_order, author_id, updated_by_user_id, created_at, updated_at) VALUES ('document-export', 'project-export', 'Architecture', 'My design notes', 'my-design-notes', 'Private project notes owned by this account', 0, ?, ?, ?, ?)",
  ).run(owner.userId, owner.userId, now, now);
  db.prepare(
    "INSERT INTO project_invitations (id, project_id, inviter_id, invitee_user_id, role, message, token_hash, status, expires_at, created_at) VALUES ('invitation-export', 'project-export', ?, ?, 'contributor', 'Join my project', 'private-invitation-token-hash', 'pending', ?, ?)",
  ).run(owner.userId, other.userId, new Date(Date.now() + 86_400_000).toISOString(), now);

  db.prepare(
    'INSERT INTO portfolio_profiles (user_id, headline, introduction, updated_at) VALUES (?, ?, ?, ?)',
  ).run(owner.userId, 'Backend Engineer', 'I build resilient services.', now);
  db.prepare(
    'INSERT INTO portfolio_profiles (user_id, headline, introduction, updated_at) VALUES (?, ?, ?, ?)',
  ).run(other.userId, 'Private Other Profile', 'Do not export this profile.', now);
  db.prepare(
    "INSERT INTO portfolio_case_studies (id, user_id, slug, title, created_at, updated_at) VALUES ('case-export', ?, 'case-export', 'My case study', ?, ?)",
  ).run(owner.userId, now, now);
  db.prepare(
    "INSERT INTO external_provider_connections (id, user_id, provider_id, external_handle, profile_url, integration_mode, connection_status, granted_scopes_json, token_ref, created_at, updated_at) VALUES ('provider-export', ?, 'github', 'exportowner', 'https://github.com/exportowner', 'profile_link_only', 'connected', '[]', 'very-secret-token-reference', ?, ?)",
  ).run(owner.userId, now, now);
  db.prepare(
    "INSERT INTO oauth_identities (id, user_id, provider, provider_user_id, provider_username, avatar_url, linked_at, updated_at) VALUES ('oauth-identity-export', ?, 'github', 'github-id-1', 'exportowner', NULL, ?, ?)",
  ).run(owner.userId, now, now);
  db.prepare(
    "INSERT INTO github_identities (id, user_id, github_user_id, github_username, github_url, created_at, updated_at) VALUES ('github-identity-export', ?, 'github-id-1', 'exportowner', 'https://github.com/exportowner', ?, ?)",
  ).run(owner.userId, now, now);
  db.prepare(
    "INSERT INTO cloud_workspace_records (id, user_id, provider_id, state, max_session_minutes, idle_shutdown_minutes, storage_quota_gb, hard_credit_cap, unlimited_plan, created_at, updated_at, external_workspace_id) VALUES ('workspace-export', ?, 'coder_linux', 'stopped', 120, 15, 5, 100, 0, ?, ?, 'external-workspace-secret')",
  ).run(owner.userId, now, now);
  db.prepare(
    "INSERT INTO service_orders (id, service_id, package_tier, buyer_user_id, seller_user_id, title, scope_summary, price_cents, currency, delivery_days, created_at, updated_at) VALUES ('order-export', NULL, NULL, ?, ?, 'My service order', 'Scoped service work', 5000, 'USD', 5, ?, ?)",
  ).run(owner.userId, other.userId, now, now);
  db.prepare(
    "INSERT INTO service_order_messages (id, order_id, sender_user_id, body, created_at) VALUES ('order-message-export', 'order-export', ?, 'A message in my service order', ?)",
  ).run(other.userId, now);
  db.prepare(
    "INSERT INTO network_profiles (user_id, natural_language_intro, updated_at) VALUES (?, 'My network introduction', ?)",
  ).run(owner.userId, now);
  db.prepare(
    "INSERT INTO network_connections (id, requester_id, recipient_id, status, intro_message, created_at, updated_at) VALUES ('connection-export', ?, ?, 'accepted', 'Let us collaborate', ?, ?)",
  ).run(owner.userId, other.userId, now, now);
  db.prepare(
    "INSERT INTO mentorship_profiles (user_id, role_mode, declared_expertise_json, learning_goals, availability_status, preferred_cadence, max_mentees, allow_contact_requests, updated_at) VALUES (?, 'both', '[\"typescript\"]', 'Improve distributed systems skills', 'open', 'weekly', 3, 1, ?)",
  ).run(owner.userId, now);
  db.prepare(
    "INSERT INTO mentorship_requests (id, mentor_id, learner_id, topic, goals_summary, status, created_at) VALUES ('mentorship-export', ?, ?, 'Distributed systems', 'Build stronger fundamentals', 'accepted', ?)",
  ).run(owner.userId, other.userId, now);
  db.prepare(
    "INSERT INTO mentorship_goals (id, mentorship_id, title, status, created_at) VALUES ('mentorship-goal-export', 'mentorship-export', 'Study consensus protocols', 'in_progress', ?)",
  ).run(now);
  db.prepare(
    "INSERT INTO mentorship_sessions (id, mentorship_id, scheduled_at, summary, feedback, recorded_by_user_id, created_at) VALUES ('mentorship-session-export', 'mentorship-export', ?, 'Discussed replication', 'Good progress', ?, ?)",
  ).run(now, owner.userId, now);
  db.prepare(
    "INSERT INTO learning_plans (id, user_id, title, focus_area, project_id, milestones_json, progress_percent, created_at, updated_at) VALUES ('learning-plan-export', ?, 'My plan', 'Distributed systems', NULL, '[]', 20, ?, ?)",
  ).run(owner.userId, now, now);
  db.prepare(
    "INSERT INTO learning_resources (id, title, topic, resource_type, url, difficulty, summary, submitted_by_user_id, created_at) VALUES ('learning-resource-export', 'Consensus notes', 'distributed systems', 'article', 'https://example.com/consensus', 'intermediate', 'My resource', ?, ?)",
  ).run(owner.userId, now);
  db.prepare(
    "INSERT INTO talent_discovery_opt_in (user_id, discoverable, desired_roles_json, compensation_preferences_json, show_verified_only, updated_at) VALUES (?, 1, '[\"mentor\"]', '[]', 1, ?)",
  ).run(owner.userId, now);
  db.prepare(
    "INSERT INTO nysor_contributor_ranks (user_id, appointed_rank, appointment_note, updated_at) VALUES (?, 'principal', 'My appointed rank', ?)",
  ).run(owner.userId, now);
  db.prepare(
    "INSERT INTO guilds (id, slug, name, owner_user_id, created_at, updated_at) VALUES ('guild-export', 'export-guild', 'My guild', ?, ?, ?)",
  ).run(owner.userId, now, now);
  db.prepare(
    "INSERT INTO reputation_ledger (id, user_id, entry_type, category, source_type, source_id, amount, reason, idempotency_key, created_at) VALUES ('reputation-export', ?, 'award', 'guild_contribution', 'test', 'test-source', 10, 'My contribution', 'export-reputation-key', ?)",
  ).run(owner.userId, now);

  const response = await api(env, 'GET', '/api/users/me/export', { cookie: owner.cookie });
  assert.equal(response.status, 200, response.text);
  assert.equal(response.json.account.id, owner.userId);
  assert.equal(response.json.accountActivity.communityPosts.length, 1);
  assert.equal(response.json.accountActivity.communityPosts[0].id, 'community-export');
  assert.ok(response.json.accountActivity.notifications.some((item: { id: string }) => item.id === 'notification-export'));
  assert.equal(response.json.accountActivity.apiKeys.length, 1);
  assert.equal(response.json.accountActivity.apiKeys[0].key_prefix, 'dw_live_abc');
  assert.equal(Object.hasOwn(response.json.accountActivity.apiKeys[0], 'key_hash'), false);
  assert.equal(response.json.accountActivity.notificationPreferences.user_id, owner.userId);
  assert.equal(response.json.accountActivity.coordinationPreferences.timezone, 'Asia/Kolkata');
  assert.equal(response.json.accountActivity.asyncTeamUpdates[0].id, 'async-export');
  assert.equal(response.json.accountActivity.githubOAuthIdentity[0].id, 'oauth-identity-export');
  assert.equal(response.json.accountActivity.githubAccount.id, 'github-identity-export');
  assert.equal(response.json.mentorship.profile.user_id, owner.userId);
  assert.equal(response.json.mentorship.requests[0].id, 'mentorship-export');
  assert.equal(response.json.mentorship.goals[0].id, 'mentorship-goal-export');
  assert.equal(response.json.mentorship.sessions[0].id, 'mentorship-session-export');
  assert.equal(response.json.mentorship.learningPlans[0].id, 'learning-plan-export');
  assert.equal(response.json.mentorship.submittedResources[0].id, 'learning-resource-export');
  assert.equal(response.json.community.postRevisions[0].id, 'community-revision-export');
  assert.equal(response.json.community.bookmarks[0].id, 'community-bookmark-export');
  assert.equal(response.json.community.topicSubscriptions[0].id, 'community-topic-export');
  assert.equal(response.json.community.acceptedAnswers[0].post_id, 'community-export');
  assert.equal(response.json.community.postTags[0].id, 'community-tag-export');
  assert.equal(response.json.organizationsAndOpportunities.talentDiscoveryPreferences.user_id, owner.userId);
  assert.equal(response.json.academy.profile.user_id, owner.userId);
  assert.equal(response.json.academy.lessonProgress.length, 1);
  assert.equal(response.json.academy.conceptMastery.length, 1);
  assert.equal(response.json.academy.submissions.length, 1);
  assert.equal(response.json.academy.mentorMessages.length, 1);
  assert.equal(response.json.academy.forumPosts.length, 1);
  assert.equal(response.json.academy.forumPosts[0].id, 'post-export');
  assert.equal(response.json.academy.forumReplies.length, 1);
  assert.equal(response.json.academy.forumReports.length, 1);
  assert.equal(response.json.academy.generatedPlans.length, 1);
  assert.equal(Object.hasOwn(response.json.academy.generatedPlans[0], 'plan_json'), false);
  assert.doesNotMatch(JSON.stringify(response.json.academy.generatedPlans), /privateAnswerKey|mcqAnswerIndex|answerExplanation/);
  assert.equal(response.json.aiUsageLogs.length, 1);
  assert.equal(response.json.aiUsageLogs[0].id, 'ai-usage-export');
  assert.equal(response.json.projectActivity.projects[0].id, 'project-export');
  assert.equal(response.json.projectActivity.tasks[0].id, 'task-export');
  assert.equal(response.json.projectActivity.discussions[0].id, 'discussion-export');
  assert.equal(response.json.projectActivity.discussionComments[0].id, 'discussion-comment-export');
  assert.equal(response.json.projectActivity.documents[0].id, 'document-export');
  assert.equal(response.json.projectActivity.invitations[0].id, 'invitation-export');
  assert.equal(response.json.professional.portfolioProfile.headline, 'Backend Engineer');
  assert.equal(response.json.professional.caseStudies[0].id, 'case-export');
  assert.equal(response.json.professional.externalProviderConnections[0].id, 'provider-export');
  assert.equal(response.json.professional.serviceOrders[0].id, 'order-export');
  assert.equal(response.json.professional.serviceOrderMessages[0].id, 'order-message-export');
  assert.equal(response.json.network.profile.user_id, owner.userId);
  assert.equal(response.json.network.connections[0].id, 'connection-export');
  assert.equal(response.json.ecosystem.nysorRank.appointed_rank, 'principal');
  assert.equal(response.json.ecosystem.ownedGuilds[0].id, 'guild-export');
  assert.equal(response.json.ecosystem.reputationLedger[0].id, 'reputation-export');
  assert.doesNotMatch(response.text, /post-other|Other question|Private other record|Private Other Profile/);
  assert.doesNotMatch(response.text, /password_hash|token_hash|test-secret|very-secret-token-reference|external-workspace-secret|private-invitation-token-hash|never-export-this-api-key-hash/);
  db.close();
});
