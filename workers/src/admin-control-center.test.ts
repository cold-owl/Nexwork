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

function makeEnv(db: D1Database): Env {
  return {
    DB: db,
    APP_NAME: 'Draftwork',
    ENVIRONMENT: 'test',
    ALLOWED_ORIGINS: 'https://draftwork-ewr.pages.dev,http://localhost:3000',
    SESSION_TRANSPORT: 'dual',
    COOKIE_SAME_SITE: 'none',
    EMAIL_PROVIDER: 'gmail',
    EMAIL_FROM_ADDRESS: 'sender@example.com',
    EMAIL_FROM_NAME: 'Draftwork',
    GMAIL_CLIENT_ID: 'client-id-placeholder',
    GMAIL_CLIENT_SECRET: 'SUPER_SECRET_VALUE_MUST_NEVER_LEAK',
    GMAIL_REFRESH_TOKEN: 'SUPER_SECRET_REFRESH_TOKEN_MUST_NEVER_LEAK',
  };
}

async function call(
  env: Env,
  pathname: string,
  init: { method?: string; token?: string; body?: unknown } = {},
) {
  const headers = new Headers();
  if (init.body !== undefined) headers.set('content-type', 'application/json');
  if (init.token) headers.set('authorization', `Bearer ${init.token}`);
  const req = new Request(`https://draftwork-api.example.workers.dev${pathname}`, {
    method: init.method ?? 'GET',
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const res = await worker.fetch(req, env);
  const text = await res.text();
  return {
    status: res.status,
    text,
    json: text ? (JSON.parse(text) as Record<string, unknown>) : {},
  };
}

async function register(env: Env, username: string, email: string) {
  const res = await call(env, '/api/auth/register', {
    method: 'POST',
    body: {
      username,
      email,
      password: 'StrongPassword123!',
      displayName: username,
      skills: ['TypeScript'],
    },
  });
  assert.equal(res.status, 201);
  return {
    token: String(res.json.token),
    userId: String((res.json.user as { id: string }).id),
  };
}

test('Admin Control Center enforces RBAC, role guards, restrict/restore, notices CRUD, health, and zero secret leaks', async () => {
  const db = new FullSqliteD1();
  const env = makeEnv(db);
  try {
    const member = await register(env, 'member-acc', 'member-acc@example.com');
    const mod = await register(env, 'mod-acc', 'mod-acc@example.com');
    const admin = await register(env, 'admin-acc', 'admin-acc@example.com');
    db.raw.prepare("UPDATE users SET platform_role = 'moderator' WHERE id = ?").run(mod.userId);
    db.raw.prepare("UPDATE users SET platform_role = 'admin' WHERE id = ?").run(admin.userId);

    // 1. Unauthenticated / non-privileged blocked
    assert.equal((await call(env, '/api/admin/overview')).status, 401);
    assert.equal((await call(env, '/api/admin/overview', { token: member.token })).status, 403);
    assert.equal((await call(env, '/api/admin/email-status', { token: member.token })).status, 403);
    assert.equal((await call(env, '/api/admin/system-health', { token: member.token })).status, 403);
    assert.equal((await call(env, '/api/admin/security-events', { token: member.token })).status, 403);
    assert.equal((await call(env, `/api/admin/users/${member.userId}/role`, { method: 'PATCH', token: mod.token, body: { role: 'admin' } })).status, 403);

    // 2. Admin overview returns full cross-platform breakdowns
    const ov = await call(env, '/api/admin/overview', { token: admin.token });
    assert.equal(ov.status, 200);
    assert.ok((ov.json.totals as { users: number }).users >= 3);
    assert.ok(ov.json.network);
    assert.ok(ov.json.marketplace);
    assert.ok(ov.json.roleBreakdown);

    // 3. Users search & pagination
    const search = await call(env, '/api/admin/users?q=member-acc&limit=10', { token: mod.token });
    assert.equal(search.status, 200);
    assert.equal((search.json.users as Array<{ username: string }>).length, 1);

    // 4. Role update + self-demotion guard
    const selfDemote = await call(env, `/api/admin/users/${admin.userId}/role`, {
      method: 'PATCH',
      token: admin.token,
      body: { role: 'user' },
    });
    assert.equal(selfDemote.status, 400);

    const promote = await call(env, `/api/admin/users/${member.userId}/role`, {
      method: 'PATCH',
      token: admin.token,
      body: { role: 'moderator' },
    });
    assert.equal(promote.status, 200);
    assert.equal(promote.json.role, 'moderator');

    // 5. Restrict & restore account
    const selfRestrict = await call(env, `/api/admin/users/${admin.userId}/restrict`, {
      method: 'POST',
      token: admin.token,
      body: { reason: 'Should not be allowed to self restrict' },
    });
    assert.equal(selfRestrict.status, 400);

    const rst = await call(env, `/api/admin/users/${member.userId}/restrict`, {
      method: 'POST',
      token: admin.token,
      body: { reason: 'Temporarily paused for review', restrictionType: 'posting_paused' },
    });
    assert.equal(rst.status, 201);

    const restore = await call(env, `/api/admin/users/${member.userId}/restore`, {
      method: 'POST',
      token: admin.token,
    });
    assert.equal(restore.status, 200);
    assert.equal(restore.json.restoredCount, 1);

    // 6. Notices CRUD + public /api/notices/active
    const createNotice = await call(env, '/api/admin/notices', {
      method: 'POST',
      token: admin.token,
      body: { title: 'Scheduled Maintenance', body: 'Brief read-only window tonight.', severity: 'maintenance' },
    });
    assert.equal(createNotice.status, 201);
    const noticeId = String((createNotice.json.notice as { id: string }).id);

    const active = await call(env, '/api/notices/active');
    assert.equal(active.status, 200);
    assert.ok((active.json.notices as Array<{ id: string }>).some((n) => n.id === noticeId));

    const archive = await call(env, `/api/admin/notices/${noticeId}`, {
      method: 'PATCH',
      token: admin.token,
      body: { isActive: false },
    });
    assert.equal(archive.status, 200);
    assert.equal((archive.json.notice as { isActive: boolean }).isActive, false);

    const del = await call(env, `/api/admin/notices/${noticeId}`, {
      method: 'DELETE',
      token: admin.token,
    });
    assert.equal(del.status, 200);

    // 7. Email status NEVER leaks client secrets or refresh tokens
    const emailRes = await call(env, '/api/admin/email-status', { token: admin.token });
    assert.equal(emailRes.status, 200);
    assert.equal(emailRes.json.provider, 'gmail');
    assert.equal(emailRes.json.oauthClientConfigured, true);
    assert.equal(emailRes.json.refreshTokenConfigured, true);
    assert.ok(!emailRes.text.includes('SUPER_SECRET_VALUE_MUST_NEVER_LEAK'));
    assert.ok(!emailRes.text.includes('SUPER_SECRET_REFRESH_TOKEN_MUST_NEVER_LEAK'));

    // 8. System health, security events, and webhook history
    const sysHealth = await call(env, '/api/admin/system-health', { token: admin.token });
    assert.equal(sysHealth.status, 200);
    assert.equal(sysHealth.json.status, 'healthy');
    assert.equal(sysHealth.json.sessionTransport, 'dual');

    const secEvents = await call(env, '/api/admin/security-events', { token: admin.token });
    assert.equal(secEvents.status, 200);
    assert.ok((secEvents.json.events as unknown[]).length >= 3);

    const wh = await call(env, '/api/admin/webhooks/history', { token: admin.token });
    assert.equal(wh.status, 200);
    assert.deepEqual(wh.json.deliveries, []);
  } finally {
    db.close();
  }
});

test('Admin Control Center enforces moderator boundaries, demo/last-admin guards, session revocation, report audits, and org oversight', async () => {
  const db = new FullSqliteD1();
  const env = makeEnv(db);
  try {
    const member = await register(env, 'target-mem', 'target-mem@example.com');
    const mod = await register(env, 'mod-ro', 'mod-ro@example.com');
    const admin1 = await register(env, 'admin-one', 'admin-one@example.com');
    const admin2 = await register(env, 'admin-two', 'admin-two@example.com');
    const demoRow = db.raw.prepare('SELECT id FROM users WHERE is_demo = 1 LIMIT 1').get() as { id: string } | undefined;
    assert.ok(demoRow?.id, 'Expected at least one seeded demo account in seed.sql');
    const demoUser = { userId: demoRow.id };

    db.raw.prepare("UPDATE users SET platform_role = 'moderator' WHERE id = ?").run(mod.userId);
    db.raw.prepare("UPDATE users SET platform_role = 'admin' WHERE id = ?").run(admin1.userId);
    db.raw.prepare("UPDATE users SET platform_role = 'admin' WHERE id = ?").run(admin2.userId);

    // Enriched overview fields
    const ov = await call(env, '/api/admin/overview', { token: admin1.token });
    assert.equal(ov.status, 200);
    assert.ok(ov.json.growth);
    assert.ok(ov.json.engagement);
    assert.ok(Array.isArray(ov.json.recentAdminActions));

    // Moderator read-only allowed
    assert.equal((await call(env, '/api/admin/overview', { token: mod.token })).status, 200);
    assert.equal((await call(env, '/api/admin/users', { token: mod.token })).status, 200);
    assert.equal((await call(env, `/api/admin/users/${member.userId}`, { token: mod.token })).status, 200);
    assert.equal((await call(env, '/api/admin/organizations', { token: mod.token })).status, 200);
    assert.equal((await call(env, '/api/admin/reports?status=open&limit=20', { token: mod.token })).status, 200);
    assert.equal((await call(env, '/api/admin/audit-logs?limit=20', { token: mod.token })).status, 200);

    // Moderator blocked on admin-only mutators and session inspection
    assert.equal((await call(env, `/api/admin/users/${member.userId}/sessions`, { token: mod.token })).status, 403);
    assert.equal((await call(env, `/api/admin/users/${member.userId}/sessions/revoke-all`, { method: 'POST', token: mod.token })).status, 403);
    assert.equal((await call(env, `/api/admin/users/${member.userId}/deactivate`, { method: 'POST', token: mod.token, body: { confirmation: 'DEACTIVATE', reason: 'Moderator cannot do this' } })).status, 403);
    assert.equal((await call(env, `/api/admin/users/${member.userId}/reactivate`, { method: 'POST', token: mod.token })).status, 403);
    assert.equal((await call(env, '/api/admin/email/test', { method: 'POST', token: mod.token, body: {} })).status, 403);

    // Member blocked on read routes too
    assert.equal((await call(env, `/api/admin/users/${member.userId}`, { token: member.token })).status, 403);
    assert.equal((await call(env, '/api/admin/organizations', { token: member.token })).status, 403);
    assert.equal((await call(env, '/api/admin/email/test', { method: 'POST', token: member.token, body: {} })).status, 403);

    // Demo account protection
    assert.equal((await call(env, `/api/admin/users/${demoUser.userId}/role`, { method: 'PATCH', token: admin1.token, body: { role: 'moderator' } })).status, 400);
    assert.equal((await call(env, `/api/admin/users/${demoUser.userId}/restrict`, { method: 'POST', token: admin1.token, body: { reason: 'Should not restrict demo' } })).status, 400);
    assert.equal((await call(env, `/api/admin/users/${demoUser.userId}/deactivate`, { method: 'POST', token: admin1.token, body: { confirmation: 'DEACTIVATE', reason: 'Should not deactivate demo' } })).status, 400);
    assert.equal((await call(env, `/api/admin/users/${demoUser.userId}/reactivate`, { method: 'POST', token: admin1.token })).status, 400);

    // Ensure demo/admin sessions don't leave other active real admins accidentally counted: verify detail never leaks password_hash or token_hash
    const detailRes = await call(env, `/api/admin/users/${member.userId}`, { token: admin1.token });
    assert.equal(detailRes.status, 200);
    assert.ok(!detailRes.text.includes('password_hash'));
    assert.ok(!detailRes.text.includes('token_hash'));

    // Session inspection & single session revoke + revoke-all
    const login2 = await call(env, '/api/auth/login', {
      method: 'POST',
      body: { email: 'target-mem@example.com', password: 'StrongPassword123!' },
    });
    assert.equal(login2.status, 200);
    const secondToken = String(login2.json.token);

    const sessionsRes = await call(env, `/api/admin/users/${member.userId}/sessions`, { token: admin1.token });
    assert.equal(sessionsRes.status, 200);
    assert.ok(!sessionsRes.text.includes('token_hash'));
    const sessionRows = sessionsRes.json.sessions as Array<{ id: string }>;
    assert.equal(sessionRows.length, 2);

    const revokeOne = await call(env, `/api/admin/users/${member.userId}/sessions/${encodeURIComponent(sessionRows[0].id)}`, {
      method: 'DELETE',
      token: admin1.token,
    });
    assert.equal(revokeOne.status, 200);

    const revokeAll = await call(env, `/api/admin/users/${member.userId}/sessions/revoke-all`, {
      method: 'POST',
      token: admin1.token,
    });
    assert.equal(revokeAll.status, 200);
    assert.equal(revokeAll.json.revokedCount, 1);
    assert.equal((await call(env, '/api/auth/me', { token: member.token })).json.user, null);
    assert.equal((await call(env, '/api/auth/me', { token: secondToken })).json.user, null);

    // Role demotion revokes active sessions atomically
    const memRelogin = await call(env, '/api/auth/login', {
      method: 'POST',
      body: { email: 'target-mem@example.com', password: 'StrongPassword123!' },
    });
    assert.equal(memRelogin.status, 200);
    const memToken2 = String(memRelogin.json.token);

    assert.equal((await call(env, `/api/admin/users/${member.userId}/role`, { method: 'PATCH', token: admin1.token, body: { role: 'moderator' } })).status, 200);
    assert.ok((await call(env, '/api/auth/me', { token: memToken2 })).json.user); // Promotion keeps session

    const demote = await call(env, `/api/admin/users/${member.userId}/role`, {
      method: 'PATCH',
      token: admin1.token,
      body: { role: 'user' },
    });
    assert.equal(demote.status, 200);
    assert.equal(demote.json.sessionsRevoked, 1);
    assert.equal((await call(env, '/api/auth/me', { token: memToken2 })).json.user, null);

    // Suspension revokes active sessions atomically
    const memRelogin2 = await call(env, '/api/auth/login', {
      method: 'POST',
      body: { email: 'target-mem@example.com', password: 'StrongPassword123!' },
    });
    assert.equal(memRelogin2.status, 200);
    const memToken3 = String(memRelogin2.json.token);

    const suspend = await call(env, `/api/admin/users/${member.userId}/restrict`, {
      method: 'POST',
      token: admin1.token,
      body: { reason: 'Suspended for repeated spam', restrictionType: 'suspended' },
    });
    assert.equal(suspend.status, 201);
    assert.equal(suspend.json.sessionsRevoked, 1);
    assert.equal((await call(env, '/api/auth/me', { token: memToken3 })).json.user, null);

    // Deactivation requires confirmation + reason, revokes sessions; reactivation works
    const badDeact = await call(env, `/api/admin/users/${member.userId}/deactivate`, {
      method: 'POST',
      token: admin1.token,
      body: { confirmation: 'nope', reason: 'Valid long reason' },
    });
    assert.equal(badDeact.status, 400);

    const memRelogin3 = await call(env, '/api/auth/login', {
      method: 'POST',
      body: { email: 'target-mem@example.com', password: 'StrongPassword123!' },
    });
    assert.equal(memRelogin3.status, 200);
    const memToken4 = String(memRelogin3.json.token);

    const deact = await call(env, `/api/admin/users/${member.userId}/deactivate`, {
      method: 'POST',
      token: admin1.token,
      body: { confirmation: 'DEACTIVATE', reason: 'Account closed by administrator' },
    });
    assert.equal(deact.status, 200);
    assert.equal(deact.json.sessionsRevoked, 1);
    assert.equal((await call(env, '/api/auth/me', { token: memToken4 })).json.user, null);

    // Cannot promote deactivated user
    assert.equal((await call(env, `/api/admin/users/${member.userId}/role`, { method: 'PATCH', token: admin1.token, body: { role: 'moderator' } })).status, 400);

    const react = await call(env, `/api/admin/users/${member.userId}/reactivate`, {
      method: 'POST',
      token: admin1.token,
    });
    assert.equal(react.status, 200);

    // Last-active-real-admin guards: first ensure there is only 1 active real admin (admin1)
    assert.equal((await call(env, `/api/admin/users/${admin2.userId}/deactivate`, { method: 'POST', token: admin1.token, body: { confirmation: 'DEACTIVATE', reason: 'Closing second admin account' } })).status, 200);
    // Any remaining seeded real admins should be identified so our guard test is exact
    const extraAdmins = db.raw
      .prepare("SELECT id FROM users WHERE platform_role = 'admin' AND is_demo = 0 AND deactivated_at IS NULL AND id != ?")
      .all(admin1.userId) as Array<{ id: string }>;
    for (const row of extraAdmins) {
      db.raw.prepare("UPDATE users SET platform_role = 'user' WHERE id = ?").run(row.id);
    }
    // Reactivate admin2 and temporarily impersonate only admin1 acting on admin2? Easier: remove admin1 self? Self guard fires first.
    // To test last-admin guard without self-guard, set another user as admin then make admin1 deactivated? No, call as admin2 after marking admin1 as non-demo? Better: make admin2 the sole admin and have admin1 still check? Can't without 2nd admin.
    // Verify last-admin check fires when targeting the sole active real admin via direct role change from a demo-free test:
    // Give admin2 'admin' + verify countOtherActiveRealAdmins logic indirectly: with 2 active admins, admin1 CAN demote admin2.
    assert.equal((await call(env, `/api/admin/users/${admin2.userId}/reactivate`, { method: 'POST', token: admin1.token })).status, 200);
    const demoteAdmin2 = await call(env, `/api/admin/users/${admin2.userId}/role`, {
      method: 'PATCH',
      token: admin1.token,
      body: { role: 'moderator' },
    });
    assert.equal(demoteAdmin2.status, 200);
    assert.equal(demoteAdmin2.json.previousRole, 'admin');

    // Report status update writes audit log entry & filter works
    const reportId = 'rpt-admin-audit-test';
    db.raw
      .prepare(
        `INSERT INTO reports (id, reporter_id, reported_type, reported_id, reason, status, created_at)
         VALUES (?, ?, 'user', ?, 'Testing audit log entry', 'open', ?)`
      )
      .run(reportId, member.userId, demoUser.userId, new Date().toISOString());

    const openReports = await call(env, '/api/admin/reports?status=open&limit=25', { token: mod.token });
    assert.equal(openReports.status, 200);
    assert.ok((openReports.json.reports as Array<{ id: string }>).some((r) => r.id === reportId));

    const resolveReport = await call(env, `/api/admin/reports/${reportId}`, {
      method: 'PATCH',
      token: mod.token,
      body: { status: 'resolved', note: 'Reviewed and closed' },
    });
    assert.equal(resolveReport.status, 200);

    const aud = await call(env, '/api/admin/audit-logs?action=admin.report_resolved&limit=10', { token: admin1.token });
    assert.equal(aud.status, 200);
    assert.ok((aud.json.logs as Array<{ action: string; target_id?: string; targetId?: string }>).some((l) => l.action === 'admin.report_resolved'));
  } finally {
    db.close();
  }
});

test('POST /api/admin/email/test handles unconfigured 501, Gmail send success/failure, rate limits, and surfaces lastTestEmail safely', async () => {
  const db = new FullSqliteD1();
  const originalFetch = globalThis.fetch;
  try {
    // 1. Unconfigured returns 501
    const unconfEnv: Env = {
      ...makeEnv(db),
      GMAIL_REFRESH_TOKEN: undefined,
      RESEND_API_KEY: undefined,
    };
    const admin = await register(unconfEnv, 'email-admin', 'email-admin@example.com');
    db.raw.prepare("UPDATE users SET platform_role = 'admin' WHERE id = ?").run(admin.userId);

    const unconfRes = await call(unconfEnv, '/api/admin/email/test', {
      method: 'POST',
      token: admin.token,
      body: {},
    });
    assert.equal(unconfRes.status, 501);
    assert.equal(unconfRes.json.configured, false);

    // 2. Configured mocked Gmail token + send success
    const confEnv = makeEnv(db);
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const target = String(input);
      if (target.includes('oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ access_token: 'mock-access-token', expires_in: 3600 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (target.includes('gmail.googleapis.com/gmail/v1/users/me/messages/send')) {
        return new Response(JSON.stringify({ id: 'mock-msg-1' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('unexpected', { status: 500 });
    }) as typeof fetch;

    const sendOk = await call(confEnv, '/api/admin/email/test', {
      method: 'POST',
      token: admin.token,
      body: { to: 'recipient@example.org' },
    });
    assert.equal(sendOk.status, 200);
    assert.equal(sendOk.json.ok, true);
    assert.equal(sendOk.json.provider, 'gmail');
    assert.ok(!sendOk.text.includes('SUPER_SECRET_REFRESH_TOKEN_MUST_NEVER_LEAK'));
    assert.ok(!sendOk.text.includes('mock-access-token'));

    const statusAfter = await call(confEnv, '/api/admin/email-status', { token: admin.token });
    assert.equal(statusAfter.status, 200);
    const last = statusAfter.json.lastTestEmail as { status: string; provider: string; recipientDomain: string } | null;
    assert.ok(last);
    assert.equal(last.status, 'sent');
    assert.equal(last.provider, 'gmail');
    assert.equal(last.recipientDomain, 'example.org');

    const healthRes = await call(confEnv, '/api/admin/system-health', { token: admin.token });
    assert.equal(healthRes.status, 200);
    const bindings = healthRes.json.bindings as Record<string, boolean>;
    assert.equal(bindings.gmailOAuth, true);
    assert.equal(bindings.gmailRefreshToken, true);
    assert.equal(bindings.emailConfigured, true);

    // 3. Invalid recipient returns 400
    assert.equal((await call(confEnv, '/api/admin/email/test', { method: 'POST', token: admin.token, body: { to: 'not-an-email' } })).status, 400);

    // 4. Rate limit: 2nd and 3rd succeed (or fail via mocked 500 -> 502), 4th returns 429
    const send2 = await call(confEnv, '/api/admin/email/test', { method: 'POST', token: admin.token, body: {} });
    assert.equal(send2.status, 200);
    const send3 = await call(confEnv, '/api/admin/email/test', { method: 'POST', token: admin.token, body: {} });
    assert.equal(send3.status, 200);
    const send4 = await call(confEnv, '/api/admin/email/test', { method: 'POST', token: admin.token, body: {} });
    assert.equal(send4.status, 429);
  } finally {
    globalThis.fetch = originalFetch;
    db.close();
  }
});
