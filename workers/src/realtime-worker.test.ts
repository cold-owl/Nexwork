import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import worker from './index.ts';
import { sha256Hex } from './crypto.ts';
import { NocturneRealtimeHubDO } from './realtimeDo.ts';
import {
  BoundedTtlCache,
  CHAT_RATE_LIMIT_MAX_PER_WINDOW,
  CHAT_RATE_LIMIT_MS,
  MAX_CONNECTIONS_PER_USER,
  MAX_ROOM_HISTORY,
  MAX_WS_PAYLOAD_BYTES,
  NOCTURNE_WS_PATH,
  PRESENCE_TTL_MS,
  REALTIME_STATUS_ENDPOINT,
  REALTIME_TICKET_ENDPOINT,
  SESSION_RECHECK_INTERVAL_MS,
  TICKET_RATE_MAX_PER_WINDOW,
  hasSignificantMoveDelta,
  pruneRateLimitBuckets,
  type ServerRealtimeMessage,
} from '../../src/lib/nocturneRealtime.ts';
import type {
  D1Database,
  D1PreparedStatement,
  DurableObjectNamespaceLike,
  DurableObjectStateLike,
  DurableObjectStorageLike,
  Env,
  HibernatableWebSocketLike,
} from './types.ts';

function createD1FromSqlite(db: DatabaseSync, onQuery?: (sql: string) => void): D1Database {
  const wrap = (sql: string, bound: unknown[] = []): D1PreparedStatement => ({
    bind(...values: unknown[]) {
      return wrap(sql, values);
    },
    async all<T = unknown>() {
      onQuery?.(sql);
      const stmt = db.prepare(sql);
      const rows = stmt.all(...(bound as never[])) as T[];
      return { results: rows };
    },
    async first<T = unknown>() {
      onQuery?.(sql);
      const stmt = db.prepare(sql);
      const row = stmt.get(...(bound as never[])) as T | undefined;
      return row ?? null;
    },
    async run() {
      onQuery?.(sql);
      const stmt = db.prepare(sql);
      const result = stmt.run(...(bound as never[]));
      return { success: true, meta: { changes: Number(result.changes ?? 0) } };
    },
  });
  return {
    prepare(sql: string) {
      return wrap(sql);
    },
    async batch(statements: D1PreparedStatement[]) {
      const out = [];
      for (const s of statements) {
        await s.run();
        out.push({ results: [], success: true, meta: {} });
      }
      return out;
    },
  };
}

function createTestDatabase(onQuery?: (sql: string) => void): { sqlite: DatabaseSync; d1: D1Database } {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  const migrationsDir = path.resolve(process.cwd(), 'database/migrations');
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => /^\d{4}_.+\.sql$/.test(f))
    .sort();
  for (const file of files) {
    sqlite.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
  }
  return { sqlite, d1: createD1FromSqlite(sqlite, onQuery) };
}

class FakeWebSocket implements HibernatableWebSocketLike {
  readyState = 1;
  sent: ServerRealtimeMessage[] = [];
  closeInfo: { code?: number; reason?: string } | null = null;
  private attachmentData: string | null = null;

  send(data: string): void {
    this.sent.push(JSON.parse(data) as ServerRealtimeMessage);
  }
  close(code?: number, reason?: string): void {
    this.readyState = 3;
    this.closeInfo = { code, reason };
  }
  serializeAttachment(value: unknown): void {
    this.attachmentData = JSON.stringify(value);
  }
  deserializeAttachment(): unknown {
    return this.attachmentData ? JSON.parse(this.attachmentData) : null;
  }
  drain(): ServerRealtimeMessage[] {
    const out = this.sent;
    this.sent = [];
    return out;
  }
}

class FakeDurableObjectState implements DurableObjectStateLike {
  private readonly store = new Map<string, string>();
  private readonly sockets: Array<{ ws: FakeWebSocket; tags: string[] }> = [];
  private alarmAt: number | null = null;

  storage: DurableObjectStorageLike = {
    get: async <T = unknown>(key: string): Promise<T | undefined> => {
      const raw = this.store.get(key);
      return raw === undefined ? undefined : (JSON.parse(raw) as T);
    },
    put: async <T = unknown>(key: string, value: T): Promise<void> => {
      this.store.set(key, JSON.stringify(value));
    },
    delete: async (key: string): Promise<boolean> => this.store.delete(key),
    getAlarm: async (): Promise<number | null> => this.alarmAt,
    setAlarm: async (scheduledTime: number): Promise<void> => {
      this.alarmAt = scheduledTime;
    },
  };

  acceptWebSocket(ws: HibernatableWebSocketLike, tags: string[] = []): void {
    this.sockets.push({ ws: ws as FakeWebSocket, tags: [...tags] });
  }

  getWebSockets(tag?: string): HibernatableWebSocketLike[] {
    return this.sockets
      .filter((entry) => entry.ws.readyState === 1 && (!tag || entry.tags.includes(tag)))
      .map((entry) => entry.ws);
  }

  getAlarmTime(): number | null {
    return this.alarmAt;
  }
}

interface TestHarness {
  sqlite: DatabaseSync;
  env: Env;
  state: FakeDurableObjectState;
  getHub: () => NocturneRealtimeHubDO;
  simulateHibernationRestart: () => void;
  getLastServerSocket: () => FakeWebSocket;
  advanceClock: (ms: number) => void;
  nowMs: () => number;
  getQueryCount: () => number;
  resetQueryCount: () => void;
  seedUserAndSession: (opts: {
    id: string;
    username: string;
    displayName?: string;
    platformRole?: 'user' | 'moderator' | 'admin';
    deactivated?: boolean;
    expiresInMs?: number;
  }) => Promise<{ token: string; tokenHash: string }>;
  seedProject: (opts: { id: string; slug: string; ownerId: string; memberIds?: string[] }) => void;
  requestTicket: (token: string | null, origin?: string) => Promise<Response>;
  upgradeWs: (query: string, origin?: string) => Promise<Response>;
}

function createHarness(opts?: { realtimeEnabled?: boolean; allowedOrigins?: string }): TestHarness {
  let queryCount = 0;
  const { sqlite, d1 } = createTestDatabase(() => {
    queryCount += 1;
  });
  let currentNow = Date.now();
  const state = new FakeDurableObjectState();
  const createdServerSockets: FakeWebSocket[] = [];
  let idCounter = 0;

  const makeOptions = () => ({
    now: () => currentNow,
    randomId: () => `msg-${++idCounter}`,
    createWebSocketPair: () => {
      const client = new FakeWebSocket();
      const server = new FakeWebSocket();
      createdServerSockets.push(server);
      return { client, server };
    },
    createUpgradeResponse: (client: HibernatableWebSocketLike) => {
      // Node's Response forbids status 101; represent successful DO upgrade cleanly with status 200 + header marker.
      const res = new Response(JSON.stringify({ upgraded: true, hasClient: Boolean(client) }), {
        status: 200,
        headers: { 'x-test-upgraded': '101' },
      });
      return res;
    },
  });

  const env: Env = {
    DB: d1,
    APP_NAME: 'Draftwork',
    ENVIRONMENT: 'production',
    ALLOWED_ORIGINS: opts?.allowedOrigins ?? 'https://app.draftwork.example',
    SESSION_TRANSPORT: 'dual',
    REALTIME_ENABLED: opts?.realtimeEnabled === false ? 'false' : 'true',
  };

  let hub = new NocturneRealtimeHubDO(state, env, makeOptions());
  const namespace: DurableObjectNamespaceLike = {
    idFromName: (name) => ({ toString: () => name }),
    get: () => ({ fetch: (input, init) => hub.fetch(new Request(input, init)) }),
  };
  env.REALTIME_DO = opts?.realtimeEnabled === false ? undefined : namespace;

  return {
    sqlite,
    env,
    state,
    getHub: () => hub,
    simulateHibernationRestart: () => {
      hub = new NocturneRealtimeHubDO(state, env, makeOptions());
    },
    getLastServerSocket: () => {
      const last = createdServerSockets.at(-1);
      assert.ok(last, 'Expected a server socket to have been created');
      return last;
    },
    advanceClock: (ms) => {
      currentNow += ms;
    },
    nowMs: () => currentNow,
    getQueryCount: () => queryCount,
    resetQueryCount: () => {
      queryCount = 0;
    },
    async seedUserAndSession({ id, username, displayName, platformRole = 'user', deactivated = false, expiresInMs = 3_600_000 }) {
      const nowIso = new Date(currentNow).toISOString();
      sqlite
        .prepare(
          `INSERT INTO users (id, username, email, display_name, platform_role, deactivated_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, username, `${username}@example.com`, displayName ?? username, platformRole, deactivated ? nowIso : null, nowIso, nowIso);
      const token = `session-token-${id}-${crypto.randomUUID()}`;
      const tokenHash = await sha256Hex(token);
      sqlite
        .prepare(
          `INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(`sess-${id}-${crypto.randomUUID()}`, id, tokenHash, new Date(currentNow + expiresInMs).toISOString(), nowIso);
      return { token, tokenHash };
    },
    seedProject({ id, slug, ownerId, memberIds = [] }) {
      const nowIso = new Date(currentNow).toISOString();
      sqlite
        .prepare(
          `INSERT INTO projects (id, slug, owner_id, name, short_description, full_description, category, project_type, difficulty, last_activity_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'Short desc', 'Full desc', 'Developer Tools', 'new_idea', 'intermediate', ?, ?, ?)`,
        )
        .run(id, slug, ownerId, slug, nowIso, nowIso, nowIso);
      for (const mId of memberIds) {
        sqlite
          .prepare(
            `INSERT INTO project_members (id, project_id, user_id, role, membership_status, joined_at)
             VALUES (?, ?, ?, 'contributor', 'active', ?)`,
          )
          .run(`pm-${id}-${mId}`, id, mId, nowIso);
      }
    },
    requestTicket(token, origin = 'https://app.draftwork.example') {
      const headers = new Headers({ 'x-requested-with': 'Draftwork' });
      if (origin) headers.set('origin', origin);
      if (token) headers.set('authorization', `Bearer ${token}`);
      return worker.fetch(
        new Request(`https://api.draftwork.example${REALTIME_TICKET_ENDPOINT}`, { method: 'POST', headers }),
        env,
      );
    },
    upgradeWs(query, origin = 'https://app.draftwork.example') {
      const headers = new Headers({ upgrade: 'websocket', connection: 'Upgrade' });
      if (origin) headers.set('origin', origin);
      return worker.fetch(
        new Request(`https://api.draftwork.example${NOCTURNE_WS_PATH}${query}`, { method: 'GET', headers }),
        env,
      );
    },
  };
}

describe('Cloudflare Worker + Durable Object Realtime Hub (Phase 4)', () => {
  it('honestly reports unconfigured when REALTIME_DO is unbound and returns 503 for ticket/WS', async () => {
    const h = createHarness({ realtimeEnabled: false });
    const alice = await h.seedUserAndSession({ id: 'u1', username: 'alice' });

    const statusRes = await worker.fetch(
      new Request(`https://api.draftwork.example${REALTIME_STATUS_ENDPOINT}`),
      h.env,
    );
    assert.equal(statusRes.status, 200);
    const statusBody = (await statusRes.json()) as { available: boolean; mode: string; transport: string };
    assert.equal(statusBody.available, false);
    assert.equal(statusBody.mode, 'unconfigured');
    assert.equal(statusBody.transport, 'none');

    const summaryRes = await worker.fetch(
      new Request('https://api.draftwork.example/api/presence/summary'),
      h.env,
    );
    assert.equal(summaryRes.status, 200);
    assert.deepEqual(await summaryRes.json(), {
      onlineCount: 0,
      available: false,
      reason: 'Cloudflare Durable Object realtime binding is not enabled in this deployment.',
    });

    const capRes = await worker.fetch(
      new Request('https://api.draftwork.example/api/capabilities'),
      h.env,
    );
    const capBody = (await capRes.json()) as { capabilities: { realtime: { available: boolean; mode: string } } };
    assert.equal(capBody.capabilities.realtime.available, false);
    assert.equal(capBody.capabilities.realtime.mode, 'unconfigured');

    const healthRes = await worker.fetch(
      new Request('https://api.draftwork.example/api/health'),
      h.env,
    );
    const healthBody = (await healthRes.json()) as {
      bindings: { durableObjects: boolean };
      integrations: { realtimeDurableObjects: string };
    };
    assert.equal(healthBody.bindings.durableObjects, false);
    assert.equal(healthBody.integrations.realtimeDurableObjects, 'unconfigured');

    const ticketRes = await h.requestTicket(alice.token);
    assert.equal(ticketRes.status, 503);

    const wsRes = await h.upgradeWs('?ticket=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    assert.equal(wsRes.status, 503);
  });

  it('requires auth, enforces exact Origin, hashes tickets, forbids ?token=, and rejects replay/expiry', async () => {
    const h = createHarness();
    const alice = await h.seedUserAndSession({ id: 'u1', username: 'alice', displayName: 'Alice' });

    // Unauthenticated ticket request -> 401
    assert.equal((await h.requestTicket(null)).status, 401);

    // Cross-origin / null / missing Origin -> 403
    assert.equal((await h.requestTicket(alice.token, 'https://evil.example')).status, 403);
    assert.equal((await h.requestTicket(alice.token, 'null')).status, 403);
    assert.equal((await h.requestTicket(alice.token, '')).status, 403);

    // Valid ticket issuance stores only SHA-256 hash in D1 (never plaintext ticket)
    const ticketRes = await h.requestTicket(alice.token);
    assert.equal(ticketRes.status, 201);
    const { ticket, wsPath, wsUrl } = (await ticketRes.json()) as { ticket: string; wsPath: string; wsUrl: string };
    assert.equal(wsPath, NOCTURNE_WS_PATH);
    assert.equal(wsUrl, `wss://api.draftwork.example${NOCTURNE_WS_PATH}`);
    const stored = h.sqlite.prepare('SELECT ticket_hash, origin, consumed_at FROM realtime_ws_tickets').all() as Array<{
      ticket_hash: string;
      origin: string;
      consumed_at: string | null;
    }>;
    assert.equal(stored.length, 1);
    assert.notEqual(stored[0].ticket_hash, ticket);
    assert.equal(stored[0].ticket_hash, await sha256Hex(ticket));
    assert.equal(stored[0].origin, 'https://app.draftwork.example');
    assert.equal(stored[0].consumed_at, null);

    // Raw session bearer token in query string is strictly forbidden -> 401
    assert.equal((await h.upgradeWs(`?token=${encodeURIComponent(alice.token)}`)).status, 401);

    // Cross-origin / missing / null Origin WS upgrade -> 403
    assert.equal((await h.upgradeWs(`?ticket=${encodeURIComponent(ticket)}`, 'https://evil.example')).status, 403);
    assert.equal((await h.upgradeWs(`?ticket=${encodeURIComponent(ticket)}`, 'null')).status, 403);
    assert.equal((await h.upgradeWs(`?ticket=${encodeURIComponent(ticket)}`, '')).status, 403);

    // Valid single-use upgrade succeeds
    const okRes = await h.upgradeWs(`?ticket=${encodeURIComponent(ticket)}`);
    assert.equal(okRes.headers.get('x-test-upgraded'), '101');

    // Replayed ticket is rejected -> 401
    assert.equal((await h.upgradeWs(`?ticket=${encodeURIComponent(ticket)}`)).status, 401);

    // Expired ticket is rejected -> 401
    const expTicketRes = await h.requestTicket(alice.token);
    const { ticket: expTicket } = (await expTicketRes.json()) as { ticket: string };
    h.sqlite
      .prepare('UPDATE realtime_ws_tickets SET expires_at = ? WHERE ticket_hash = ?')
      .run(new Date(h.nowMs() - 1000).toISOString(), await sha256Hex(expTicket));
    assert.equal((await h.upgradeWs(`?ticket=${encodeURIComponent(expTicket)}`)).status, 401);
  });

  it('atomically rate-limits concurrent realtime ticket issuance per user across Worker isolates', async () => {
    const h = createHarness();
    const alice = await h.seedUserAndSession({ id: 'u-rate-limit', username: 'rate-limit-alice' });
    const attempts = await Promise.all(
      Array.from({ length: TICKET_RATE_MAX_PER_WINDOW + 5 }, () => h.requestTicket(alice.token)),
    );
    const issued = attempts.filter((response) => response.status === 201);
    const limited = attempts.filter((response) => response.status === 429);
    assert.equal(issued.length, TICKET_RATE_MAX_PER_WINDOW);
    assert.equal(limited.length, 5);
    assert.equal(limited[0].headers.get('retry-after'), '60');

    const ticketRows = h.sqlite.prepare('SELECT COUNT(*) AS count FROM realtime_ws_tickets').get() as { count: number };
    assert.equal(Number(ticketRows.count), TICKET_RATE_MAX_PER_WINDOW);

    const subject = await sha256Hex('draftwork-realtime-ticket:u-rate-limit');
    const expectedBucket = (await sha256Hex(`realtime-ticket:${subject}`)).slice(0, 32);
    const eventRows = h.sqlite
      .prepare('SELECT bucket_key FROM rate_limit_events WHERE bucket_key = ?')
      .all(expectedBucket) as Array<{ bucket_key: string }>;
    assert.equal(eventRows.length, TICKET_RATE_MAX_PER_WINDOW);
    assert.ok(eventRows.every((row) => !row.bucket_key.includes('u-rate-limit')));

    const bob = await h.seedUserAndSession({ id: 'u-rate-limit-bob', username: 'rate-limit-bob' });
    assert.equal((await h.requestTicket(bob.token)).status, 201, 'another user has an independent quota');
  });
  it('deduplicates multi-tab presence, enforces MAX_CONNECTIONS_PER_USER, and survives hibernation restart', async () => {
    const h = createHarness();
    const alice = await h.seedUserAndSession({ id: 'u1', username: 'alice', displayName: 'Alice' });
    const sockets: FakeWebSocket[] = [];

    for (let i = 0; i < MAX_CONNECTIONS_PER_USER; i += 1) {
      const t = (await (await h.requestTicket(alice.token)).json()) as { ticket: string };
      const res = await h.upgradeWs(`?ticket=${encodeURIComponent(t.ticket)}`);
      assert.equal(res.headers.get('x-test-upgraded'), '101');
      sockets.push(h.getLastServerSocket());
    }

    // 6th simultaneous connection is capped with 429
    const extraTicket = (await (await h.requestTicket(alice.token)).json()) as { ticket: string };
    assert.equal((await h.upgradeWs(`?ticket=${encodeURIComponent(extraTicket.ticket)}`)).status, 429);

    // Simulate Durable Object hibernation eviction + restart
    h.simulateHibernationRestart();

    const statusRes = await h.getHub().fetch(new Request('https://realtime.internal/internal/status'));
    const statusJson = (await statusRes.json()) as { onlineCount: number; socketCount: number };
    assert.equal(statusJson.onlineCount, 1); // deduplicated across 5 tabs
    assert.equal(statusJson.socketCount, MAX_CONNECTIONS_PER_USER);

    const publicSummary = await worker.fetch(
      new Request('https://api.draftwork.example/api/presence/summary'),
      h.env,
    );
    assert.equal(publicSummary.status, 200);
    assert.deepEqual(await publicSummary.json(), { onlineCount: 1, available: true });

    // Heartbeat on surviving socket after hibernation still works
    sockets[0].drain();
    await h.getHub().webSocketMessage(sockets[0], JSON.stringify({ type: 'presence:heartbeat' }));
    assert.ok(sockets[0].sent.some((m) => m.type === 'presence:pong'));
  });

  it('enforces private room auth, membership revocation eviction, and session revocation', async () => {
    const h = createHarness();
    const owner = await h.seedUserAndSession({ id: 'owner', username: 'owner', displayName: 'Owner' });
    const member = await h.seedUserAndSession({ id: 'member', username: 'member', displayName: 'Member' });
    const outsider = await h.seedUserAndSession({ id: 'outsider', username: 'outsider', displayName: 'Outsider' });

    h.seedProject({ id: 'proj-1', slug: 'secret-lab', ownerId: 'owner', memberIds: ['member'] });

    const connectUser = async (token: string) => {
      const { ticket } = (await (await h.requestTicket(token)).json()) as { ticket: string };
      assert.equal((await h.upgradeWs(`?ticket=${encodeURIComponent(ticket)}`)).headers.get('x-test-upgraded'), '101');
      return h.getLastServerSocket();
    };

    const ownerWs = await connectUser(owner.token);
    const memberWs = await connectUser(member.token);
    const outsiderWs = await connectUser(outsider.token);
    ownerWs.drain();
    memberWs.drain();
    outsiderWs.drain();

    // Outsider cannot join or chat in private project room
    await h.getHub().webSocketMessage(
      outsiderWs,
      JSON.stringify({ type: 'room:join', roomScope: 'project:secret-lab', districtId: 'project-district', roomId: 'r1' }),
    );
    assert.ok(outsiderWs.drain().some((m) => m.type === 'room:error'));

    // Member joins and chats successfully
    await h.getHub().webSocketMessage(
      ownerWs,
      JSON.stringify({ type: 'room:join', roomScope: 'project:secret-lab', districtId: 'project-district', roomId: 'r1' }),
    );
    await h.getHub().webSocketMessage(
      memberWs,
      JSON.stringify({ type: 'room:join', roomScope: 'project:secret-lab', districtId: 'project-district', roomId: 'r1' }),
    );
    ownerWs.drain();
    memberWs.drain();

    await h.getHub().webSocketMessage(
      memberWs,
      JSON.stringify({ type: 'room:chat', roomScope: 'project:secret-lab', text: 'Private milestone update' }),
    );
    assert.ok(ownerWs.drain().some((m) => m.type === 'room:chat'));
    assert.equal(outsiderWs.drain().some((m) => m.type === 'room:chat'), false);

    // Project event only reaches authorized members
    await h.getHub().fetch(
      new Request('https://realtime.internal/internal/project-event', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          projectSlug: 'secret-lab',
          kind: 'task_created',
          summary: 'Added task',
          actorName: 'Owner',
          at: new Date(h.nowMs()).toISOString(),
        }),
      }),
    );
    assert.ok(memberWs.drain().some((m) => m.type === 'workspace:event'));
    assert.equal(outsiderWs.drain().some((m) => m.type === 'workspace:event'), false);

    // Removing member evicts them from project room and blocks further chat
    h.sqlite.prepare('DELETE FROM project_members WHERE project_id = ? AND user_id = ?').run('proj-1', 'member');
    await h.getHub().fetch(
      new Request('https://realtime.internal/internal/membership-changed', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ projectSlug: 'secret-lab', userId: 'member' }),
      }),
    );
    assert.ok(memberWs.drain().some((m) => m.type === 'room:error'));

    h.advanceClock(CHAT_RATE_LIMIT_MS + 10);
    await h.getHub().webSocketMessage(
      memberWs,
      JSON.stringify({ type: 'room:chat', roomScope: 'project:secret-lab', text: 'Should be blocked' }),
    );
    assert.ok(memberWs.drain().some((m) => m.type === 'room:error'));

    // Session revocation closes open socket immediately and blocks messages
    h.sqlite.prepare('DELETE FROM sessions WHERE token_hash = ?').run(owner.tokenHash);
    await h.getHub().fetch(
      new Request('https://realtime.internal/internal/revoke-session', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionTokenHash: owner.tokenHash }),
      }),
    );
    assert.equal(ownerWs.closeInfo?.code, 4001);
    assert.ok(ownerWs.drain().some((m) => m.type === 'connection:revoked'));
  });

  it('bounds room history to MAX_ROOM_HISTORY, enforces rate limits & payload limits, and expires stale presence via alarm()', async () => {
    const h = createHarness();
    const alice = await h.seedUserAndSession({ id: 'u1', username: 'alice' });
    const { ticket } = (await (await h.requestTicket(alice.token)).json()) as { ticket: string };
    await h.upgradeWs(`?ticket=${encodeURIComponent(ticket)}`);
    const ws = h.getLastServerSocket();
    ws.drain();

    // Oversized payload is rejected cleanly
    await h.getHub().webSocketMessage(
      ws,
      JSON.stringify({ type: 'room:chat', roomScope: 'public:central-nexus', text: 'x'.repeat(MAX_WS_PAYLOAD_BYTES) }),
    );
    assert.ok(ws.drain().some((m) => m.type === 'room:error'));

    // Per-user sliding window chat rate limit kicks in
    let rateLimited = false;
    for (let i = 0; i < CHAT_RATE_LIMIT_MAX_PER_WINDOW + 2; i += 1) {
      h.advanceClock(CHAT_RATE_LIMIT_MS + 10);
      await h.getHub().webSocketMessage(
        ws,
        JSON.stringify({ type: 'room:chat', roomScope: 'public:central-nexus', text: `msg ${i}` }),
      );
      if (ws.drain().some((m) => m.type === 'room:error' && m.message.includes('rate limit'))) {
        rateLimited = true;
      }
    }
    assert.equal(rateLimited, true);

    // Fill room history beyond MAX_ROOM_HISTORY and verify bounded persistence
    for (let i = 0; i < MAX_ROOM_HISTORY + 12; i += 1) {
      h.advanceClock(1_500);
      await h.getHub().webSocketMessage(
        ws,
        JSON.stringify({ type: 'room:chat', roomScope: 'public:central-nexus', text: `hist ${i}` }),
      );
    }
    const storedHistory = (await h.state.storage.get<unknown[]>('history:public:central-nexus')) ?? [];
    assert.equal(storedHistory.length, MAX_ROOM_HISTORY);

    // Stale presence expiry closes socket during alarm()
    h.advanceClock(PRESENCE_TTL_MS + 1_000);
    await h.getHub().alarm();
    assert.equal(ws.readyState, 3);

    const statusRes = await h.getHub().fetch(new Request('https://realtime.internal/internal/status'));
    const statusJson = (await statusRes.json()) as { onlineCount: number; socketCount: number };
    assert.equal(statusJson.onlineCount, 0);
    assert.equal(statusJson.socketCount, 0);
  });

  it('switches social room membership cleanly on moves, preserves project scope, and cleans up on world:leave', async () => {
    const h = createHarness();
    const alice = await h.seedUserAndSession({ id: 'alice', username: 'alice', displayName: 'Alice' });
    const bob = await h.seedUserAndSession({ id: 'bob', username: 'bob', displayName: 'Bob' });
    const carol = await h.seedUserAndSession({ id: 'carol', username: 'carol', displayName: 'Carol' });

    h.seedProject({ id: 'proj-collab', slug: 'collab-room', ownerId: 'alice', memberIds: ['bob'] });

    const connectUser = async (token: string) => {
      const { ticket } = (await (await h.requestTicket(token)).json()) as { ticket: string };
      assert.equal((await h.upgradeWs(`?ticket=${encodeURIComponent(ticket)}`)).headers.get('x-test-upgraded'), '101');
      return h.getLastServerSocket();
    };

    const aliceWs = await connectUser(alice.token);
    const bobWs = await connectUser(bob.token);
    const carolWs = await connectUser(carol.token);
    aliceWs.drain();
    bobWs.drain();
    carolWs.drain();

    // Alice and Bob join the same Commons social location channel
    await h.getHub().webSocketMessage(
      aliceWs,
      JSON.stringify({ type: 'room:join', roomScope: 'public:commons', districtId: 'commons', roomId: 'plaza:commons', locationKind: 'plaza' }),
    );
    await h.getHub().webSocketMessage(
      bobWs,
      JSON.stringify({ type: 'room:join', roomScope: 'public:commons', districtId: 'commons', roomId: 'commons:r:atrium', locationKind: 'atrium', buildingId: 'bldg-commons' }),
    );
    aliceWs.drain();
    bobWs.drain();
    carolWs.drain();

    await h.getHub().webSocketMessage(
      aliceWs,
      JSON.stringify({ type: 'room:chat', roomScope: 'public:commons', text: 'Meet in Commons' }),
    );
    assert.ok(bobWs.drain().some((m) => m.type === 'room:chat' && m.message.roomScope === 'public:commons'));
    assert.equal(carolWs.drain().some((m) => m.type === 'room:chat'), false);

    // Bob moves to Archive — leaves Commons with no stale room membership
    await h.getHub().webSocketMessage(
      bobWs,
      JSON.stringify({ type: 'room:join', roomScope: 'public:archive', districtId: 'archive', roomId: 'archive:r:atrium', locationKind: 'atrium', buildingId: 'bldg-archive' }),
    );
    bobWs.drain();
    h.advanceClock(CHAT_RATE_LIMIT_MS + 10);
    await h.getHub().webSocketMessage(
      aliceWs,
      JSON.stringify({ type: 'room:chat', roomScope: 'public:commons', text: 'Still in Commons' }),
    );
    assert.equal(bobWs.drain().some((m) => m.type === 'room:chat'), false);

    // Alice enters project:collab-room and moves in World — project membership stays intact
    await h.getHub().webSocketMessage(
      aliceWs,
      JSON.stringify({ type: 'room:join', roomScope: 'project:collab-room', districtId: 'archive', roomId: 'plaza:archive', locationKind: 'plaza' }),
    );
    await h.getHub().webSocketMessage(
      bobWs,
      JSON.stringify({ type: 'room:join', roomScope: 'project:collab-room', districtId: 'project-district', roomId: 'plaza:project-district', locationKind: 'plaza' }),
    );
    // Clear the one-time visibility transition emitted when Alice entered the project.
    carolWs.drain();
    h.advanceClock(100);
    await h.getHub().webSocketMessage(
      aliceWs,
      JSON.stringify({ type: 'presence:move', x: 120, y: 0, z: -40, yaw: 1.1, districtId: 'observatory', roomId: 'plaza:observatory', locationKind: 'plaza' }),
    );
    aliceWs.drain();
    const bobMovementMessages = bobWs.drain();
    const carolMovementMessages = carolWs.drain();
    assert.ok(
      bobMovementMessages.some(
        (message) =>
          message.type === 'presence:position' &&
          message.userId === 'alice' &&
          message.x === 120 &&
          message.z === -40 &&
          message.districtId === 'observatory',
      ),
      'movement should be delivered as a compact position-only delta to authorized project peers',
    );
    assert.equal(
      carolMovementMessages.some((message) => message.type === 'presence:position' && message.userId === 'alice'),
      false,
      'unauthorized peers must not receive project-scoped position deltas',
    );
    assert.equal(
      carolMovementMessages.some((message) => message.type === 'presence:leave' && message.userId === 'alice'),
      false,
      'position broadcasts must not repeatedly resend a leave already emitted on the scope change',
    );

    h.advanceClock(CHAT_RATE_LIMIT_MS + 10);
    await h.getHub().webSocketMessage(
      aliceWs,
      JSON.stringify({ type: 'room:chat', roomScope: 'project:collab-room', text: 'Moved but still on project' }),
    );
    assert.ok(bobWs.drain().some((m) => m.type === 'room:chat' && m.message.roomScope === 'project:collab-room'));
    assert.equal(carolWs.drain().some((m) => m.type === 'room:chat'), false);

    // Leaving World while in a project keeps project chat alive with inWorld=false
    await h.getHub().webSocketMessage(aliceWs, JSON.stringify({ type: 'world:leave' }));
    const bobAfterProjectLeave = bobWs.drain();
    assert.ok(
      bobAfterProjectLeave.some(
        (m) => m.type === 'presence:update' && m.participant.userId === 'alice' && m.participant.inWorld === false && m.participant.buildingId === undefined,
      ),
    );
    assert.equal(aliceWs.readyState, 1);

    // Returning to a public location and leaving World sends presence:leave to peers
    await h.getHub().webSocketMessage(
      aliceWs,
      JSON.stringify({ type: 'room:join', roomScope: 'public:commons', districtId: 'commons', roomId: 'plaza:commons', locationKind: 'plaza' }),
    );
    h.advanceClock(100);
    await h.getHub().webSocketMessage(
      aliceWs,
      JSON.stringify({ type: 'presence:move', x: 5, y: 0, z: 10, yaw: 0, districtId: 'commons', roomId: 'plaza:commons', locationKind: 'plaza' }),
    );
    const carolAfterReentry = carolWs.drain();
    assert.ok(
      carolAfterReentry.some(
        (m) => m.type === 'presence:update' && m.participant.userId === 'alice' && m.participant.inWorld === true,
      ),
      'the first movement after world:leave must restore the full avatar snapshot',
    );
    await h.getHub().webSocketMessage(aliceWs, JSON.stringify({ type: 'world:leave' }));
    assert.ok(carolWs.drain().some((m) => m.type === 'presence:leave' && m.userId === 'alice'));
  });

  it('enforces spatial interest, self-echo elimination, private delta isolation, multi-tab invisible override, duplicate suppression, periodic session check, and cached D1 auth', async () => {
    const h = createHarness();
    const alice = await h.seedUserAndSession({ id: 'alice', username: 'alice', displayName: 'Alice' });
    const nearPeer = await h.seedUserAndSession({ id: 'near', username: 'near', displayName: 'Near' });
    const farPeer = await h.seedUserAndSession({ id: 'far', username: 'far', displayName: 'Far' });
    const teammate = await h.seedUserAndSession({ id: 'team', username: 'team', displayName: 'Team' });
    const outsider = await h.seedUserAndSession({ id: 'outsider', username: 'outsider', displayName: 'Outsider' });

    h.seedProject({ id: 'proj-sec', slug: 'vault-room', ownerId: 'alice', memberIds: ['team'] });

    const connectUser = async (token: string) => {
      const { ticket } = (await (await h.requestTicket(token)).json()) as { ticket: string };
      assert.equal((await h.upgradeWs(`?ticket=${encodeURIComponent(ticket)}`)).headers.get('x-test-upgraded'), '101');
      return h.getLastServerSocket();
    };

    const aliceTab1 = await connectUser(alice.token);
    const aliceTab2 = await connectUser(alice.token);
    const nearWs = await connectUser(nearPeer.token);
    const farWs = await connectUser(farPeer.token);
    const teamWs = await connectUser(teammate.token);
    const outsiderWs = await connectUser(outsider.token);

    // Place farPeer in another district > 160m away
    h.advanceClock(100);
    await h.getHub().webSocketMessage(
      farWs,
      JSON.stringify({ type: 'presence:move', x: 800, y: 0, z: -800, yaw: 0, districtId: 'frontier', roomId: 'plaza:frontier', locationKind: 'plaza' }),
    );
    // Place outsider literally 1m away from Alice's upcoming private location
    await h.getHub().webSocketMessage(
      outsiderWs,
      JSON.stringify({ type: 'presence:move', x: 201, y: 0, z: 200, yaw: 0, districtId: 'commons', roomId: 'plaza:commons', locationKind: 'plaza' }),
    );
    // Place nearPeer near origin
    await h.getHub().webSocketMessage(
      nearWs,
      JSON.stringify({ type: 'presence:move', x: 10, y: 0, z: 36, yaw: 0, districtId: 'central-nexus', roomId: 'cn-arrival-atrium', locationKind: 'atrium' }),
    );
    [aliceTab1, aliceTab2, nearWs, farWs, teamWs, outsiderWs].forEach((ws) => ws.drain());

    // 1. Self-echo elimination + spatial interest + duplicate suppression in public area
    // Alice's first pose is 12m from the seeded spawn; allow a plausible movement interval
    // so this assertion tests echo suppression rather than server speed validation.
    h.advanceClock(1500);
    const movePayload = JSON.stringify({
      type: 'presence:move',
      x: 12.3456,
      y: 0,
      z: 38.7654,
      yaw: 1.23456,
      districtId: 'central-nexus',
      roomId: 'cn-arrival-atrium',
      locationKind: 'atrium',
    });
    await h.getHub().webSocketMessage(aliceTab1, movePayload);
    const aliceSenderMessages = aliceTab1.drain();
    assert.equal(
      aliceSenderMessages.length,
      0,
      `sender must not receive own movement echo: ${JSON.stringify(aliceSenderMessages)}`,
    );
    assert.equal(aliceTab2.drain().length, 0, 'sender secondary tab must not receive movement echo');
    const nearMsgs = nearWs.drain();
    const posMsg = nearMsgs.find((m) => m.type === 'presence:position' && m.userId === 'alice');
    assert.ok(posMsg && posMsg.type === 'presence:position');
    assert.equal(posMsg.x, 12.35, 'coordinates rounded to 2 decimals for compact wire size');
    assert.equal(posMsg.yaw, 1.235, 'yaw rounded to 3 decimals for compact wire size');
    assert.equal(farWs.drain().some((m) => m.type === 'presence:position'), false, 'distant peer > 160m must not receive high-frequency delta');

    // Duplicate identical move is suppressed server-side
    h.advanceClock(100);
    await h.getHub().webSocketMessage(aliceTab1, movePayload);
    assert.equal(nearWs.drain().length, 0, 'identical redundant move must not rebroadcast');

    // 2. Private project room delta NEVER leaks to an unauthorized outsider even 1m away,
    // and permission checks are cached across repeated moves (far fewer D1 queries).
    await h.getHub().webSocketMessage(
      aliceTab1,
      JSON.stringify({ type: 'room:join', roomScope: 'project:vault-room', districtId: 'project-district', roomId: 'vault-r1' }),
    );
    await h.getHub().webSocketMessage(
      teamWs,
      JSON.stringify({ type: 'room:join', roomScope: 'project:vault-room', districtId: 'project-district', roomId: 'vault-r1' }),
    );
    // Move teammate far away in XZ, but same named project roomId -> must stay synced!
    // This is test-world setup teleportation, so exceed the server's 3.5s resync window.
    h.advanceClock(4000);
    await h.getHub().webSocketMessage(
      teamWs,
      JSON.stringify({ type: 'presence:move', x: 600, y: 0, z: 600, yaw: 0, districtId: 'project-district', roomId: 'vault-r1' }),
    );
    [aliceTab1, teamWs, outsiderWs].forEach((ws) => ws.drain());

    // First move populates permission cache; subsequent 5 moves hit cache (0 D1 queries!)
    // Alice's private-room setup position is a deliberate long-distance resync.
    h.advanceClock(4000);
    await h.getHub().webSocketMessage(
      aliceTab1,
      JSON.stringify({ type: 'presence:move', x: 200, y: 0, z: 200, yaw: 0.2, districtId: 'project-district', roomId: 'vault-r1' }),
    );
    assert.ok(teamWs.drain().some((m) => m.type === 'presence:position' && m.userId === 'alice'));
    assert.equal(
      outsiderWs.drain().some((m) => m.type === 'presence:position' && m.userId === 'alice'),
      false,
      'outsider standing 1m away must never receive private project delta',
    );

    h.resetQueryCount();
    for (let i = 1; i <= 5; i += 1) {
      h.advanceClock(100);
      await h.getHub().webSocketMessage(
        aliceTab1,
        JSON.stringify({ type: 'presence:move', x: 200 + i, y: 0, z: 200, yaw: 0.2, districtId: 'project-district', roomId: 'vault-r1' }),
      );
    }
    assert.equal(h.getQueryCount(), 0, 'cached room access prevents O(N^2) D1 queries during movement');
    teamWs.drain();
    outsiderWs.drain();

    // Membership revocation immediately invalidates cache & blocks further deltas
    h.sqlite.prepare('DELETE FROM project_members WHERE project_id = ? AND user_id = ?').run('proj-sec', 'team');
    await h.getHub().fetch(
      new Request('https://realtime.internal/internal/membership-changed', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ projectSlug: 'vault-room', userId: 'team' }),
      }),
    );
    teamWs.drain();
    h.advanceClock(100);
    await h.getHub().webSocketMessage(
      aliceTab1,
      JSON.stringify({ type: 'presence:move', x: 210, y: 0, z: 200, yaw: 0.5, districtId: 'project-district', roomId: 'vault-r1' }),
    );
    assert.equal(
      teamWs.drain().some((m) => m.type === 'presence:position' && m.userId === 'alice'),
      false,
      'revoked member must stop receiving private project deltas immediately after invalidation',
    );

    // 3. Multi-tab invisible override suppresses older visible tab's compact deltas
    await h.getHub().webSocketMessage(
      aliceTab1,
      JSON.stringify({ type: 'room:join', roomScope: 'public:central-nexus', districtId: 'central-nexus', roomId: 'cn-arrival-atrium' }),
    );
    h.advanceClock(50);
    await h.getHub().webSocketMessage(
      aliceTab2,
      JSON.stringify({ type: 'presence:status', availability: 'busy', visibility: 'invisible', statusMessage: '', avatarColorHex: -1 }),
    );
    nearWs.drain();
    h.advanceClock(100);
    // aliceTab1 gets moved with an older updatedAt conceptually or while tab2 is invisible with newer updatedAt
    const tab1Att = aliceTab1.deserializeAttachment() as { participant: { updatedAt: number; visibility: string } };
    const tab2Att = aliceTab2.deserializeAttachment() as { participant: { updatedAt: number; visibility: string } };
    tab1Att.participant.updatedAt = h.nowMs();
    tab2Att.participant.updatedAt = h.nowMs() + 50;
    aliceTab1.serializeAttachment(tab1Att);
    aliceTab2.serializeAttachment(tab2Att);
    assert.equal(tab2Att.participant.visibility, 'invisible');
    await h.getHub().webSocketMessage(
      aliceTab2,
      JSON.stringify({ type: 'presence:move', x: 15, y: 0, z: 36, yaw: 0.4, districtId: 'central-nexus', roomId: 'cn-arrival-atrium' }),
    );
    assert.equal(nearWs.drain().some((m) => m.type === 'presence:position' && m.userId === 'alice'), false);

    // 4. Periodic session validity check on presence:move revokes silently-expired sessions
    h.sqlite.prepare('DELETE FROM sessions WHERE token_hash = ?').run(nearPeer.tokenHash);
    h.advanceClock(SESSION_RECHECK_INTERVAL_MS + 100);
    await h.getHub().webSocketMessage(
      nearWs,
      JSON.stringify({ type: 'presence:move', x: 25, y: 0, z: 36, yaw: 0.1, districtId: 'central-nexus', roomId: 'cn-arrival-atrium' }),
    );
    assert.equal(nearWs.closeInfo?.code, 4001, 'revoked session must be terminated during periodic move check');
    assert.ok(nearWs.drain().some((m) => m.type === 'connection:revoked'));
  });

  it('bounds TTL caches, prunes rate-limit buckets, and dead-bands stationary client moves', () => {
    const cache = new BoundedTtlCache<string>(1_000, 2);
    cache.set('a', '1', 0);
    cache.set('b', '2', 0);
    assert.equal(cache.get('a', 100), '1'); // refresh 'a'
    cache.set('c', '3', 200); // evicts 'b'
    assert.equal(cache.get('b', 200), undefined);
    assert.equal(cache.get('a', 200), '1');
    assert.equal(cache.get('c', 1_300), undefined); // expired

    const buckets = new Map<string, number[]>();
    buckets.set('stale', [10]);
    for (let i = 0; i < 5; i += 1) buckets.set(`k${i}`, [9_500 + i]);
    pruneRateLimitBuckets(buckets, 10_000, 1_000, 3);
    assert.equal(buckets.has('stale'), false);
    assert.equal(buckets.size, 3);

    const prev = { x: 0, y: 0, z: 0, yaw: 0, districtId: 'central-nexus' as const, roomId: 'cn-arrival-atrium', sentAtMs: 1_000 };
    assert.equal(hasSignificantMoveDelta(prev, { ...prev, x: 0.01 }, 1_200), false);
    assert.equal(hasSignificantMoveDelta(prev, { ...prev, x: 0.1 }, 1_200), true);
    assert.equal(hasSignificantMoveDelta(prev, { ...prev, roomId: 'plaza:commons' }, 1_200), true);
    assert.equal(hasSignificantMoveDelta(prev, { ...prev }, 11_500), true);
  });
});
