import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import worker from './index.ts';
import { resetRateLimiterForTests } from './rateLimit.ts';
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

  constructor(allMigrations: boolean) {
    this.raw = new DatabaseSync(':memory:');
    const migrationsDir = path.resolve(process.cwd(), 'database/migrations');
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    const selected = allMigrations ? files : files.filter((f) => f <= '0004_v1_completion.sql');
    for (const file of selected) {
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
  };
}

async function call(
  env: Env,
  pathname: string,
  init: { method?: string; token?: string; cookie?: string; body?: unknown; origin?: string } = {},
) {
  const headers = new Headers();
  if (init.body !== undefined) headers.set('content-type', 'application/json');
  if (init.token) headers.set('authorization', `Bearer ${init.token}`);
  if (init.cookie) headers.set('cookie', init.cookie);
  if (init.origin) headers.set('origin', init.origin);
  if (init.cookie && init.method && init.method !== 'GET') {
    headers.set('x-requested-with', 'Draftwork');
  }
  const req = new Request(`https://draftwork-api.example.workers.dev${pathname}`, {
    method: init.method ?? 'GET',
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const res = await worker.fetch(req, env);
  const text = await res.text();
  return {
    status: res.status,
    headers: res.headers,
    json: text ? (JSON.parse(text) as Record<string, unknown>) : {},
  };
}

async function registerUser(env: Env, username: string, email: string) {
  const res = await call(env, '/api/auth/register', {
    method: 'POST',
    body: {
      username,
      email,
      password: 'StrongPassword123!',
      displayName: `Display ${username}`,
      skills: ['TypeScript', 'Rust'],
    },
  });
  assert.equal(res.status, 201, `register failed for ${username}: ${JSON.stringify(res.json)}`);
  return {
    token: String(res.json.token),
    userId: String((res.json.user as { id: string }).id),
    cookie: res.headers.get('set-cookie')?.split(';')[0] ?? '',
  };
}

test('Worker /api/network/* reports 501 migration_pending on unmigrated 0001-0004 baseline after RBAC', async () => {
  const db = new SqliteD1(false);
  const env = makeEnv(db);
  try {
    const meta = await call(env, '/api/network/meta');
    assert.equal(meta.status, 200);
    assert.equal((meta.json.realtimeVoice as { status: string }).status, 'unconfigured');

    const alice = await registerUser(env, 'alice-base', 'alice-base@example.com');
    const admin = await registerUser(env, 'admin-base', 'admin-base@example.com');
    db.raw.prepare("UPDATE users SET platform_role = 'admin' WHERE username = 'admin-base'").run();

    assert.equal((await call(env, '/api/network/connections')).status, 401);
    assert.equal((await call(env, '/api/network/admin/reports', { token: alice.token })).status, 403);

    const pending = await call(env, '/api/network/admin/reports', { token: admin.token });
    assert.equal(pending.status, 501);
    assert.equal(pending.json.status, 'migration_pending');
  } finally {
    db.close();
  }
});

test('Network per-user connection quotas remain enforced across simulated Worker isolates', async () => {
  const db = new SqliteD1(true);
  const env = makeEnv(db);
  try {
    const alice = await registerUser(env, 'alice-net-limit', 'alice-net-limit@example.com');

    for (let attempt = 1; attempt <= 20; attempt += 1) {
      // A fresh isolate has no access to the previous isolate's in-memory limiter state.
      resetRateLimiterForTests();
      const response = await call(env, '/api/network/connections/request', {
        method: 'POST',
        token: alice.token,
        body: { username: 'missing-network-target' },
      });
      assert.equal(response.status, 404, `request ${attempt} should reach target lookup before the user quota is exhausted`);
    }

    resetRateLimiterForTests();
    const exceeded = await call(env, '/api/network/connections/request', {
      method: 'POST',
      token: alice.token,
      body: { username: 'missing-network-target' },
    });
    assert.equal(exceeded.status, 429);
    assert.match(String(exceeded.json.error), /Too many connection requests/i);

    const persistedBuckets = db.raw.prepare(
      'SELECT bucket_key FROM rate_limit_events',
    ).all();
    assert.ok(persistedBuckets.length >= 20, 'distributed quota events must persist in D1');
    assert.ok(
      persistedBuckets.every((row) => !String(row.bucket_key).includes(alice.userId)),
      'rate-limit storage must not expose raw user identifiers as bucket keys',
    );
  } finally {
    db.close();
    resetRateLimiterForTests();
  }
});

test('Worker /api/network/* full D1 end-to-end: dual cookies, profiles, discovery, connections, blocks, DMs, spaces, events, reports', async () => {
  const db = new SqliteD1(true);
  const env = makeEnv(db);
  try {
    const alice = await registerUser(env, 'alice-net', 'alice-net@example.com');
    const bob = await registerUser(env, 'bob-net', 'bob-net@example.com');
    const eve = await registerUser(env, 'eve-net', 'eve-net@example.com');
    const mod = await registerUser(env, 'mod-net', 'mod-net@example.com');
    db.raw.prepare("UPDATE users SET platform_role = 'moderator' WHERE username = 'mod-net'").run();

    // 1. Dual-mode HttpOnly cookie session persists on /api/auth/me without Bearer header
    assert.ok(alice.cookie.startsWith('draftwork_session='));
    const meCookie = await call(env, '/api/auth/me', { cookie: alice.cookie });
    assert.equal(meCookie.status, 200);
    assert.equal((meCookie.json.user as { username: string }).username, 'alice-net');

    // 2. Profile privacy & minor safety enforcement
    const alicePref = await call(env, '/api/network/profile/me', {
      method: 'PUT',
      token: alice.token,
      body: {
        technicalInterests: ['Rust', 'Distributed Systems'],
        personalInterests: ['Coffee'],
        networkingGoals: ['collaborate'],
        networkingModes: ['builders'],
        allowMessagesFrom: 'connections',
        discoverable: true,
        personalizationEnabled: true,
        ageTier: 'adult',
      },
    });
    assert.equal(alicePref.status, 200);

    const bobPref = await call(env, '/api/network/profile/me', {
      method: 'PUT',
      token: bob.token,
      body: {
        technicalInterests: ['Rust', 'Embedded'],
        allowMessagesFrom: 'connections',
        discoverable: true,
        ageTier: 'adult',
      },
    });
    assert.equal(bobPref.status, 200);

    // Minor account cannot opt into allowMessagesFrom: 'everyone'
    const eveMinor = await call(env, '/api/network/profile/me', {
      method: 'PUT',
      token: eve.token,
      body: { ageTier: 'minor', allowMessagesFrom: 'everyone' },
    });
    assert.equal(eveMinor.status, 200);
    assert.equal((eveMinor.json.profile as { allowMessagesFrom: string }).allowMessagesFrom, 'connections');

    // 3. Discovery returns explainable matches and respects hide
    const disc = await call(env, '/api/network/discover', { token: alice.token });
    assert.equal(disc.status, 200);
    const people = disc.json.people as Array<{ user: { username: string } }>;
    assert.ok(people.some((p) => p.user.username === 'bob-net'));

    // 4. Connection lifecycle: request -> accept
    const reqConn = await call(env, '/api/network/connections/request', {
      method: 'POST',
      token: alice.token,
      body: { username: 'bob-net', introMessage: 'Let us collaborate on Rust!' },
    });
    assert.equal(reqConn.status, 201);
    const connId = String((reqConn.json.connection as { id: string }).id);

    const bobConns = await call(env, '/api/network/connections', { token: bob.token });
    assert.equal(bobConns.status, 200);
    assert.equal((bobConns.json.incoming as unknown[]).length, 1);

    const accept = await call(env, `/api/network/connections/${connId}/respond`, {
      method: 'POST',
      token: bob.token,
      body: { action: 'accept' },
    });
    assert.equal(accept.status, 200);

    // 5. Direct messages: create, send with idempotency dedupe, edit, react, pin, mute, block unauthorized reader
    const convRes = await call(env, '/api/network/conversations', {
      method: 'POST',
      token: alice.token,
      body: { participantUsernames: ['bob-net'] },
    });
    assert.equal(convRes.status, 201);
    const convId = String((convRes.json.conversation as { id: string }).id);

    // Eve cannot read Alice+Bob conversation
    const evePeek = await call(env, `/api/network/conversations/${convId}/messages`, { token: eve.token });
    assert.equal(evePeek.status, 403);

    const send1 = await call(env, `/api/network/conversations/${convId}/messages`, {
      method: 'POST',
      token: alice.token,
      body: { body: 'Hey Bob, ready to ship?', clientMessageId: 'dedupe-key-1' },
    });
    assert.equal(send1.status, 201);
    const msgId = String((send1.json.message as { id: string }).id);

    const sendDup = await call(env, `/api/network/conversations/${convId}/messages`, {
      method: 'POST',
      token: alice.token,
      body: { body: 'Hey Bob, ready to ship?', clientMessageId: 'dedupe-key-1' },
    });
    assert.equal(sendDup.status, 200);
    assert.equal(sendDup.json.deduplicated, true);
    assert.equal((sendDup.json.message as { id: string }).id, msgId);

    const react = await call(env, `/api/network/messages/${msgId}/react`, {
      method: 'POST',
      token: bob.token,
      body: { emoji: '👍' },
    });
    assert.equal(react.status, 200);

    const pin = await call(env, `/api/network/messages/${msgId}/pin`, {
      method: 'POST',
      token: bob.token,
    });
    assert.equal(pin.status, 200);

    const prefs = await call(env, `/api/network/conversations/${convId}/preferences`, {
      method: 'PATCH',
      token: bob.token,
      body: { muted: true },
    });
    assert.equal(prefs.status, 200);

    // 6. Block enforcement prevents Eve from sending connection requests or DMs to Alice
    const blk = await call(env, '/api/network/block/eve-net', { method: 'POST', token: alice.token });
    assert.equal(blk.status, 200);
    const blockedReq = await call(env, '/api/network/connections/request', {
      method: 'POST',
      token: eve.token,
      body: { username: 'alice-net' },
    });
    assert.equal(blockedReq.status, 403);

    // Organization/project associations must be authorized by active management roles.
    const associationNow = new Date().toISOString();
    db.raw.prepare(
      `INSERT INTO organizations
        (id, slug, name, org_type, description, visibility, created_by_user_id, created_at, updated_at)
       VALUES (?, ?, ?, 'engineering_team', '', 'private', ?, ?, ?)`,
    ).run('org-owned', 'alice-org', 'Alice Organization', alice.userId, associationNow, associationNow);
    db.raw.prepare(
      `INSERT INTO organization_members (id, organization_id, user_id, role, status, joined_at)
       VALUES (?, ?, ?, 'owner', 'active', ?)`,
    ).run('org-owner-membership', 'org-owned', alice.userId, associationNow);
    db.raw.prepare(
      `INSERT INTO projects
        (id, slug, owner_id, name, short_description, full_description, category, project_type, difficulty, last_activity_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'new_idea', 'beginner', ?, ?, ?)`,
    ).run(
      'alice-owned-project',
      'alice-owned-project',
      alice.userId,
      'Alice Owned Project',
      'A test project',
      'Project used for Network ownership assertions.',
      'engineering',
      associationNow,
      associationNow,
      associationNow,
    );
    db.raw.prepare(
      `INSERT INTO project_members (id, project_id, user_id, role, membership_status, joined_at)
       VALUES (?, ?, ?, 'contributor', 'active', ?)`,
    ).run('bob-project-membership', 'alice-owned-project', bob.userId, associationNow);
    db.raw.prepare(
      `INSERT INTO organization_projects (organization_id, project_id, assigned_by_user_id, assigned_at)
       VALUES (?, ?, ?, ?)`,
    ).run('org-owned', 'alice-owned-project', alice.userId, associationNow);

    const eveOrgSpace = await call(env, '/api/network/spaces', {
      method: 'POST',
      token: eve.token,
      body: { name: 'Unauthorized Org Room', orgId: 'org-owned' },
    });
    assert.equal(eveOrgSpace.status, 403);
    const eveProjectSpace = await call(env, '/api/network/spaces', {
      method: 'POST',
      token: eve.token,
      body: { name: 'Unauthorized Project Room', projectId: 'alice-owned-project' },
    });
    assert.equal(eveProjectSpace.status, 403);

    const aliceLinkedSpace = await call(env, '/api/network/spaces', {
      method: 'POST',
      token: alice.token,
      body: {
        name: 'Authorized Project Room',
        orgId: 'org-owned',
        projectId: 'alice-owned-project',
        spaceType: 'project',
      },
    });
    assert.equal(aliceLinkedSpace.status, 201);

    const missingProjectChat = await call(env, '/api/network/conversations', {
      method: 'POST',
      token: alice.token,
      body: { kind: 'project', participantUsernames: ['bob-net'] },
    });
    assert.equal(missingProjectChat.status, 400);
    const validProjectChat = await call(env, '/api/network/conversations', {
      method: 'POST',
      token: alice.token,
      body: {
        kind: 'project',
        projectId: 'alice-owned-project',
        participantUsernames: ['bob-net'],
      },
    });
    assert.equal(validProjectChat.status, 201);
    const projectConversationId = String(
      (validProjectChat.json.conversation as { id: string }).id,
    );
    const projectConversationMessage = await call(
      env,
      `/api/network/conversations/${projectConversationId}/messages`,
      {
        method: 'POST',
        token: alice.token,
        body: { body: 'Project members only.' },
      },
    );
    assert.equal(projectConversationMessage.status, 201);
    const projectMessageId = String(
      (projectConversationMessage.json.message as { id: string }).id,
    );

    // Removing active project membership must revoke access despite the older DM participant row.
    db.raw.prepare('DELETE FROM project_members WHERE project_id = ? AND user_id = ?')
      .run('alice-owned-project', bob.userId);
    const bobConversationList = await call(env, '/api/network/conversations', { token: bob.token });
    assert.equal(
      (bobConversationList.json.conversations as Array<{ id: string }>).some((item) => item.id === projectConversationId),
      false,
    );
    const bobProjectRead = await call(
      env,
      `/api/network/conversations/${projectConversationId}/messages`,
      { token: bob.token },
    );
    assert.equal(bobProjectRead.status, 403);
    const bobProjectSend = await call(
      env,
      `/api/network/conversations/${projectConversationId}/messages`,
      { method: 'POST', token: bob.token, body: { body: 'I should no longer access this room.' } },
    );
    assert.equal(bobProjectSend.status, 403);
    const bobProjectReact = await call(
      env,
      `/api/network/messages/${projectMessageId}/react`,
      { method: 'POST', token: bob.token, body: { emoji: '👍' } },
    );
    assert.equal(bobProjectReact.status, 403);

    // 7. Spaces, invites, channels, threaded messages, pin, leave
    const spRes = await call(env, '/api/network/spaces', {
      method: 'POST',
      token: alice.token,
      body: { name: 'Systems Guild', description: 'Low-level engineering crew', spaceType: 'technology', tags: ['Rust'] },
    });
    assert.equal(spRes.status, 201);
    const slug = String((spRes.json.space as { slug: string }).slug);

    const inviteRes = await call(env, `/api/network/spaces/${slug}/invites`, {
      method: 'POST',
      token: alice.token,
      body: {},
    });
    assert.equal(inviteRes.status, 201);

    const bobJoin = await call(env, `/api/network/spaces/${slug}/join`, {
      method: 'POST',
      token: bob.token,
      body: {},
    });
    assert.equal(bobJoin.status, 201);

    const spDetail = await call(env, `/api/network/spaces/${slug}`, { token: alice.token });
    assert.equal(spDetail.status, 200);
    const firstChannelId = String((spDetail.json.channels as Array<{ id: string }>)[0].id);

    const chMsg = await call(env, `/api/network/channels/${firstChannelId}/messages`, {
      method: 'POST',
      token: alice.token,
      body: { body: 'Welcome to Systems Guild!' },
    });
    assert.equal(chMsg.status, 201);
    const chMsgId = String((chMsg.json.message as { id: string }).id);

    const chPin = await call(env, `/api/network/channel-messages/${chMsgId}/pin`, {
      method: 'POST',
      token: alice.token,
    });
    assert.equal(chPin.status, 200);

    const bobLeave = await call(env, `/api/network/spaces/${slug}/leave`, {
      method: 'POST',
      token: bob.token,
    });
    assert.equal(bobLeave.status, 200);

    // A retained privileged role must not grant Space powers after membership is banned.
    const systemsSpaceId = String((spRes.json.space as { id: string }).id);
    db.raw.prepare(
      "INSERT INTO network_space_members (space_id, user_id, role, status, joined_at) VALUES (?, ?, 'admin', 'banned', ?)",
    ).run(systemsSpaceId, bob.userId, new Date().toISOString());
    const bannedInviteAttempt = await call(env, `/api/network/spaces/${slug}/invites`, {
      method: 'POST',
      token: bob.token,
      body: {},
    });
    assert.equal(bannedInviteAttempt.status, 403);
    const bannedModerationAttempt = await call(
      env,
      `/api/network/spaces/${slug}/members/${eve.userId}`,
      {
        method: 'PATCH',
        token: bob.token,
        body: { status: 'banned' },
      },
    );
    assert.equal(bannedModerationAttempt.status, 403);

    // One-use invite codes are claimed atomically even when two people join concurrently.
    const inviteOnlySpaceRes = await call(env, '/api/network/spaces', {
      method: 'POST',
      token: alice.token,
      body: {
        name: 'One Use Invite Room',
        description: 'Race regression test.',
        visibility: 'invite_only',
        spaceType: 'technology',
      },
    });
    assert.equal(inviteOnlySpaceRes.status, 201);
    const inviteOnlySpace = inviteOnlySpaceRes.json.space as { id: string; slug: string };
    const oneUseInviteRes = await call(env, `/api/network/spaces/${inviteOnlySpace.slug}/invites`, {
      method: 'POST',
      token: alice.token,
      body: { maxUses: 1 },
    });
    assert.equal(oneUseInviteRes.status, 201);
    const oneUseInvite = oneUseInviteRes.json.invite as { id: string; code: string };
    const oneUseCode = String(oneUseInvite.code);
    const joinAttempts = await Promise.all([
      call(env, `/api/network/spaces/${inviteOnlySpace.slug}/join`, {
        method: 'POST',
        token: bob.token,
        body: { inviteCode: oneUseCode },
      }),
      call(env, `/api/network/spaces/${inviteOnlySpace.slug}/join`, {
        method: 'POST',
        token: eve.token,
        body: { inviteCode: oneUseCode },
      }),
    ]);
    assert.deepEqual(joinAttempts.map((attempt) => attempt.status).sort(), [201, 403]);
    const inviteUsage = db.raw.prepare(
      'SELECT uses_count FROM network_space_invites WHERE id = ?',
    ).get(oneUseInvite.id) as { uses_count: number };
    assert.equal(inviteUsage.uses_count, 1);
    const inviteMembers = db.raw.prepare(
      "SELECT COUNT(*) AS cnt FROM network_space_members WHERE space_id = ? AND status = 'active' AND role = 'member'",
    ).get(inviteOnlySpace.id) as { cnt: number };
    assert.equal(inviteMembers.cnt, 1);

    // 8. Events: create, register, host cancel
    const evRes = await call(env, '/api/network/events', {
      method: 'POST',
      token: alice.token,
      body: {
        title: 'Rust Async Workshop',
        description: 'Hands-on session for builders.',
        eventType: 'workshop',
        startsAt: new Date(Date.now() + 86_400_000).toISOString(),
        tags: ['Rust'],
      },
    });
    assert.equal(evRes.status, 201);
    const eventId = String((evRes.json.event as { id: string }).id);

    const rsvp = await call(env, `/api/network/events/${eventId}/register`, {
      method: 'POST',
      token: bob.token,
      body: { status: 'going' },
    });
    assert.equal(rsvp.status, 200);

    const cancelEv = await call(env, `/api/network/events/${eventId}`, {
      method: 'PATCH',
      token: alice.token,
      body: { status: 'cancelled' },
    });
    assert.equal(cancelEv.status, 200);

    // 8b. Private Space events must not leak through public feeds, RSVP, or dashboards.
    const privateSpaceRes = await call(env, '/api/network/spaces', {
      method: 'POST',
      token: alice.token,
      body: {
        name: 'Private Systems Room',
        description: 'Members-only event space.',
        visibility: 'private',
        spaceType: 'technology',
      },
    });
    assert.equal(privateSpaceRes.status, 201);
    const privateSpace = privateSpaceRes.json.space as { id: string; slug: string };
    const privateSpaceDetail = await call(env, `/api/network/spaces/${privateSpace.slug}`, {
      token: alice.token,
    });
    assert.equal(privateSpaceDetail.status, 200);
    const privateChannelId = String(
      (privateSpaceDetail.json.channels as Array<{ id: string }>)[0].id,
    );

    const privateEventRes = await call(env, '/api/network/events', {
      method: 'POST',
      token: alice.token,
      body: {
        title: 'Private Architecture Review',
        description: 'This meeting is only for members.',
        eventType: 'workshop',
        startsAt: new Date(Date.now() + 172_800_000).toISOString(),
        spaceId: privateSpace.id,
        channelId: privateChannelId,
        meetingUrl: 'https://meet.example.test/private-architecture-review',
      },
    });
    assert.equal(privateEventRes.status, 201);
    const privateEventId = String((privateEventRes.json.event as { id: string }).id);

    const evePublicEvents = await call(env, '/api/network/events', { token: eve.token });
    assert.equal(
      (evePublicEvents.json.events as Array<{ id: string }>).some((event) => event.id === privateEventId),
      false,
      'non-members must not receive private event details or meeting URLs',
    );
    const aliceMemberEvents = await call(env, '/api/network/events', { token: alice.token });
    assert.equal(
      (aliceMemberEvents.json.events as Array<{ id: string }>).some((event) => event.id === privateEventId),
      true,
      'active Space members must retain access to their private events',
    );

    const evePrivateRsvp = await call(env, `/api/network/events/${privateEventId}/register`, {
      method: 'POST',
      token: eve.token,
      body: { status: 'going' },
    });
    assert.equal(evePrivateRsvp.status, 404);

    const evePrivateEventCreate = await call(env, '/api/network/events', {
      method: 'POST',
      token: eve.token,
      body: {
        title: 'Unauthorized Private Event',
        description: 'Should not be attached to a private Space.',
        startsAt: new Date(Date.now() + 259_200_000).toISOString(),
        spaceId: privateSpace.id,
      },
    });
    assert.equal(evePrivateEventCreate.status, 403);

    const eveDashboard = await call(env, '/api/network/dashboard', { token: eve.token });
    assert.equal(eveDashboard.status, 200);
    assert.equal(
      (eveDashboard.json.upcomingEvents as Array<{ id: string }>).some((event) => event.id === privateEventId),
      false,
      'private Space events must not appear in another account dashboard',
    );
    const aliceDashboard = await call(env, '/api/network/dashboard', { token: alice.token });
    assert.equal(aliceDashboard.status, 200);
    assert.equal(
      (aliceDashboard.json.upcomingEvents as Array<{ id: string }>).some((event) => event.id === privateEventId),
      true,
      'the Space owner must see their own upcoming private events',
    );

    // Concurrent RSVPs must not overbook the final event seat.
    const capacityEventRes = await call(env, '/api/network/events', {
      method: 'POST',
      token: alice.token,
      body: {
        title: 'Limited Capacity Workshop',
        description: 'Only two going registrations are allowed, including the host.',
        eventType: 'workshop',
        startsAt: new Date(Date.now() + 345_600_000).toISOString(),
        maxAttendees: 2,
      },
    });
    assert.equal(capacityEventRes.status, 201);
    const capacityEventId = String((capacityEventRes.json.event as { id: string }).id);
    const lastSeatAttempts = await Promise.all([
      call(env, `/api/network/events/${capacityEventId}/register`, {
        method: 'POST',
        token: bob.token,
        body: { status: 'going' },
      }),
      call(env, `/api/network/events/${capacityEventId}/register`, {
        method: 'POST',
        token: eve.token,
        body: { status: 'going' },
      }),
    ]);
    assert.deepEqual(lastSeatAttempts.map((attempt) => attempt.status).sort(), [200, 409]);
    const goingCount = db.raw.prepare(
      "SELECT COUNT(*) AS cnt FROM network_event_registrations WHERE event_id = ? AND status = 'going'",
    ).get(capacityEventId) as { cnt: number };
    assert.equal(goingCount.cnt, 2, 'the host and exactly one additional attendee occupy the two seats');

    // 9. Safety report submission & moderator resolution
    const rep = await call(env, '/api/network/reports', {
      method: 'POST',
      token: bob.token,
      body: { targetType: 'space', targetId: String((spRes.json.space as { id: string }).id), reason: 'Spam test' },
    });
    assert.equal(rep.status, 201);
    const reportId = String((rep.json.report as { id: string }).id);

    const modQueue = await call(env, '/api/network/admin/reports', { token: mod.token });
    assert.equal(modQueue.status, 200);
    assert.ok((modQueue.json.reports as Array<{ id: string }>).some((r) => r.id === reportId));

    const resolveRes = await call(env, `/api/network/admin/reports/${reportId}/resolve`, {
      method: 'POST',
      token: mod.token,
      body: { status: 'resolved', note: 'Verified test report.' },
    });
    assert.equal(resolveRes.status, 200);

    // 10. Dashboard summary aggregates cleanly
    const dash = await call(env, '/api/network/dashboard', { token: alice.token });
    assert.equal(dash.status, 200);
  } finally {
    db.close();
  }
});
