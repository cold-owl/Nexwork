import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import worker from './index.ts';
import { sha256Hex } from './crypto.ts';
import { NocturneRealtimeHubDO } from './realtimeDo.ts';
import { NocturneWorldDirectoryDO } from './worldDirectoryDo.ts';
import {
  EMPTY_SERVER_TTL_MS,
  MAX_WORLD_SERVER_PLAYERS,
  WORLD_FRIENDS_API_BASE,
  WORLD_INVITATIONS_API_BASE,
  WORLD_SERVERS_API_BASE,
} from '../../src/lib/worldServerDirectory.ts';
import {
  MAX_CONNECTIONS_PER_USER,
  NOCTURNE_WS_PATH,
  REALTIME_TICKET_ENDPOINT,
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

function createD1FromSqlite(db: DatabaseSync): D1Database {
  const wrap = (sql: string, bound: unknown[] = []): D1PreparedStatement => ({
    bind(...values: unknown[]) {
      return wrap(sql, values);
    },
    async all<T = unknown>() {
      return { results: db.prepare(sql).all(...(bound as never[])) as T[] };
    },
    async first<T = unknown>() {
      return (db.prepare(sql).get(...(bound as never[])) as T | undefined) ?? null;
    },
    async run() {
      const result = db.prepare(sql).run(...(bound as never[]));
      return { success: true, meta: { changes: Number(result.changes ?? 0) } };
    },
  });
  return {
    prepare: (sql) => wrap(sql),
    async batch(statements) {
      const out = [];
      for (const s of statements) {
        await s.run();
        out.push({ results: [], success: true, meta: {} });
      }
      return out;
    },
  };
}

function createTestDatabase(): { sqlite: DatabaseSync; d1: D1Database } {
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
  return { sqlite, d1: createD1FromSqlite(sqlite) };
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
  readonly sockets: Array<{ ws: FakeWebSocket; tags: string[] }> = [];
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
    getAlarm: async () => this.alarmAt,
    setAlarm: async (t: number) => {
      this.alarmAt = t;
    },
  };

  acceptWebSocket(ws: HibernatableWebSocketLike, tags: string[] = []): void {
    this.sockets.push({ ws: ws as FakeWebSocket, tags: [...tags] });
  }
  getWebSockets(tag?: string): HibernatableWebSocketLike[] {
    return this.sockets
      .filter((s) => s.ws.readyState === 1 && (!tag || s.tags.includes(tag)))
      .map((s) => s.ws);
  }
}

interface Harness {
  sqlite: DatabaseSync;
  env: Env;
  nowMs: () => number;
  advanceMs: (delta: number) => void;
  createUser: (index: number) => Promise<{ id: string; username: string; token: string }>;
  befriend: (userA: string, userB: string) => void;
  block: (blocker: string, blocked: string) => void;
  getHub: (name: string) => { hub: NocturneRealtimeHubDO; state: FakeDurableObjectState };
  getDirectory: () => NocturneWorldDirectoryDO;
  api: (pathAndQuery: string, options?: { method?: string; token?: string; body?: unknown }) => Promise<Response>;
  connectWorld: (
    user: { id: string; username: string; token: string },
    serverId: string,
    reservationId?: string | null,
  ) => Promise<{ wsRes: Response; serverWs: FakeWebSocket | null }>;
  connectGlobal: (user: { id: string; username: string; token: string }) => Promise<{ wsRes: Response; serverWs: FakeWebSocket | null }>;
  lastServerWs: () => FakeWebSocket | null;
}

const ORIGIN = 'https://draftwork.example';

function createHarness(): Harness {
  const { sqlite, d1 } = createTestDatabase();
  let currentMs = Date.UTC(2027, 0, 2, 12, 0, 0);
  const hubs = new Map<string, { hub: NocturneRealtimeHubDO; state: FakeDurableObjectState }>();
  let directoryDo: NocturneWorldDirectoryDO | null = null;
  let lastCreatedServerWs: FakeWebSocket | null = null;

  const env: Env = {
    DB: d1,
    APP_NAME: 'Draftwork',
    ENVIRONMENT: 'test',
    APP_PUBLIC_URL: ORIGIN,
    ALLOWED_ORIGINS: ORIGIN,
    SESSION_TRANSPORT: 'dual',
    REALTIME_ENABLED: 'true',
  };

  const getHub = (name: string) => {
    let existing = hubs.get(name);
    if (!existing) {
      const state = new FakeDurableObjectState();
      const hub = new NocturneRealtimeHubDO(state, env, {
        now: () => currentMs,
        createWebSocketPair: () => {
          const client = new FakeWebSocket();
          const server = new FakeWebSocket();
          lastCreatedServerWs = server;
          return { client, server };
        },
        createUpgradeResponse: () => new Response(JSON.stringify({ upgraded: true }), { status: 200 }),
      });
      existing = { hub, state };
      hubs.set(name, existing);
    }
    return existing;
  };

  const getDirectory = () => {
    if (!directoryDo) {
      const state = new FakeDurableObjectState();
      directoryDo = new NocturneWorldDirectoryDO(state, env, { now: () => currentMs });
    }
    return directoryDo;
  };

  const realtimeNs: DurableObjectNamespaceLike = {
    idFromName: (name: string) => name,
    get: (id: unknown) => ({
      fetch: (input: RequestInfo | URL, init?: RequestInit) => {
        const req = input instanceof Request ? input : new Request(String(input), init);
        return getHub(String(id)).hub.fetch(req);
      },
    }),
  };

  const directoryNs: DurableObjectNamespaceLike = {
    idFromName: (name: string) => name,
    get: () => ({
      fetch: (input: RequestInfo | URL, init?: RequestInit) => {
        const req = input instanceof Request ? input : new Request(String(input), init);
        return getDirectory().fetch(req);
      },
    }),
  };

  env.REALTIME_DO = realtimeNs;
  env.WORLD_DIRECTORY_DO = directoryNs;

  const createUser = async (index: number) => {
    const id = `u-${index}`;
    const username = `player${index}`;
    const token = `tok_${index}_${crypto.randomUUID()}`;
    const tokenHash = await sha256Hex(token);
    const nowIso = new Date(currentMs).toISOString();
    sqlite
      .prepare(
        `INSERT INTO users (id, username, email, display_name, platform_role, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'user', ?, ?)`,
      )
      .run(id, username, `${username}@example.com`, `Player ${index}`, nowIso, nowIso);
    sqlite
      .prepare(
        `INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(`s-${index}`, id, tokenHash, new Date(currentMs + 86_400_000).toISOString(), nowIso);
    return { id, username, token };
  };

  const befriend = (userA: string, userB: string) => {
    const nowIso = new Date(currentMs).toISOString();
    sqlite
      .prepare(
        `INSERT INTO network_connections (id, requester_id, recipient_id, status, created_at, updated_at)
         VALUES (?, ?, ?, 'accepted', ?, ?)`,
      )
      .run(`conn_${userA}_${userB}`, userA, userB, nowIso, nowIso);
  };

  const block = (blocker: string, blocked: string) => {
    const nowIso = new Date(currentMs).toISOString();
    sqlite
      .prepare("INSERT INTO network_blocks (blocker_id, blocked_id, reason, created_at) VALUES (?, ?, '', ?)")
      .run(blocker, blocked, nowIso);
  };

  const api = async (
    pathAndQuery: string,
    options?: { method?: string; token?: string; body?: unknown; ip?: string },
  ): Promise<Response> => {
    const method = options?.method ?? 'GET';
    const headers = new Headers({
      Origin: ORIGIN,
      ...(options?.ip ? { 'CF-Connecting-IP': options.ip } : {}),
      ...(options?.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    });
    const req = new Request(`${ORIGIN}${pathAndQuery}`, {
      method,
      headers,
      ...(options?.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    });
    return worker.fetch(req, env);
  };

  const connectWorld = async (
    user: { id: string; username: string; token: string },
    serverId: string,
    reservationId?: string | null,
  ) => {
    const ticketRes = await api(REALTIME_TICKET_ENDPOINT, {
      method: 'POST',
      token: user.token,
      ip: `198.51.100.${(parseInt(user.id.replace(/\D/g, ''), 10) || 1) % 250 + 1}`,
      body: { serverId, ...(reservationId ? { reservationId } : {}) },
    });
    if (!ticketRes.ok) {
      return { wsRes: ticketRes, serverWs: null };
    }
    const { ticket } = (await ticketRes.json()) as { ticket: string };
    lastCreatedServerWs = null;
    const wsReq = new Request(`${ORIGIN}${NOCTURNE_WS_PATH}?ticket=${encodeURIComponent(ticket)}`, {
      headers: { Origin: ORIGIN, Upgrade: 'websocket' },
    });
    const wsRes = await worker.fetch(wsReq, env);
    return { wsRes, serverWs: lastCreatedServerWs };
  };

  const connectGlobal = async (user: { id: string; username: string; token: string }) => {
    const ticketRes = await api(REALTIME_TICKET_ENDPOINT, {
      method: 'POST',
      token: user.token,
      ip: `203.0.113.${(parseInt(user.id.replace(/\D/g, ''), 10) || 1) % 250 + 1}`,
    });
    if (!ticketRes.ok) {
      return { wsRes: ticketRes, serverWs: null };
    }
    const { ticket } = (await ticketRes.json()) as { ticket: string };
    lastCreatedServerWs = null;
    const wsReq = new Request(`${ORIGIN}${NOCTURNE_WS_PATH}?ticket=${encodeURIComponent(ticket)}`, {
      headers: { Origin: ORIGIN, Upgrade: 'websocket' },
    });
    const wsRes = await worker.fetch(wsReq, env);
    return { wsRes, serverWs: lastCreatedServerWs };
  };

  return {
    sqlite,
    env,
    nowMs: () => currentMs,
    advanceMs: (delta: number) => {
      currentMs += delta;
    },
    createUser,
    befriend,
    block,
    getHub,
    getDirectory,
    api,
    connectWorld,
    connectGlobal,
    lastServerWs: () => lastCreatedServerWs,
  };
}

describe('NOCTURNE World-Only Multiplayer Servers (25-player cap, friends, switching)', () => {
  it('enforces exact 25 unique player cap on world-01 (1/10/24/25 ok, 26th rejected with SERVER_FULL + alternatives)', async () => {
    const h = createHarness();
    const dirRes = await h.api(WORLD_SERVERS_API_BASE);
    assert.equal(dirRes.status, 200);
    const dir = (await dirRes.json()) as { servers: Array<{ serverId: string }> };
    assert.equal(dir.servers[0]?.serverId, 'world-01');

    // Create world-02 as an available alternative
    const u0 = await h.createUser(0);
    const createRes = await h.api(WORLD_SERVERS_API_BASE, {
      method: 'POST',
      token: u0.token,
      body: { isPrivate: false },
    });
    assert.equal(createRes.status, 201);

    const users = [u0];
    for (let i = 1; i <= 25; i += 1) {
      users.push(await h.createUser(i));
    }

    // Join 1..25 into world-01
    for (let i = 0; i < MAX_WORLD_SERVER_PLAYERS; i += 1) {
      const u = users[i]!;
      const joinRes = await h.api(`${WORLD_SERVERS_API_BASE}/join`, {
        method: 'POST',
        token: u.token,
        body: { serverId: 'world-01' },
      });
      assert.equal(joinRes.status, 200, `Expected player ${i + 1} to join`);
      const { reservationId } = (await joinRes.json()) as { reservationId: string };
      const conn = await h.connectWorld(u, 'world-01', reservationId);
      assert.equal(conn.wsRes.status, 200, `Expected player ${i + 1} WS connect`);
    }

    // 26th unique player must be rejected with 409 SERVER_FULL + alternatives
    const p26 = users[25]!;
    const fullRes = await h.api(`${WORLD_SERVERS_API_BASE}/join`, {
      method: 'POST',
      token: p26.token,
      body: { serverId: 'world-01' },
    });
    assert.equal(fullRes.status, 409);
    const fullBody = (await fullRes.json()) as {
      code: string;
      currentPlayers: number;
      maxPlayers: number;
      alternatives: Array<{ serverId: string }>;
    };
    assert.equal(fullBody.code, 'SERVER_FULL');
    assert.equal(fullBody.currentPlayers, 25);
    assert.equal(fullBody.maxPlayers, 25);
    assert.ok(fullBody.alternatives.some((a) => a.serverId === 'world-02'));
  });

  it('prevents two simultaneous requests for slot #25 from both succeeding', async () => {
    const h = createHarness();
    const users = [];
    for (let i = 0; i < 26; i += 1) {
      users.push(await h.createUser(i));
    }

    for (let i = 0; i < 24; i += 1) {
      const j = await h.api(`${WORLD_SERVERS_API_BASE}/join`, {
        method: 'POST',
        token: users[i]!.token,
        body: { serverId: 'world-01' },
      });
      assert.equal(j.status, 200);
      const { reservationId } = (await j.json()) as { reservationId: string };
      await h.connectWorld(users[i]!, 'world-01', reservationId);
    }

    // Race player 25 and player 26 for the final slot synchronously
    const [r1, r2] = await Promise.all([
      h.api(`${WORLD_SERVERS_API_BASE}/join`, {
        method: 'POST',
        token: users[24]!.token,
        body: { serverId: 'world-01' },
      }),
      h.api(`${WORLD_SERVERS_API_BASE}/join`, {
        method: 'POST',
        token: users[25]!.token,
        body: { serverId: 'world-01' },
      }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 409]);
  });

  it('counts 5 simultaneous tabs of the same user as 1 player slot and rejects the 6th tab (429)', async () => {
    const h = createHarness();
    const u0 = await h.createUser(0);
    const joinRes = await h.api(`${WORLD_SERVERS_API_BASE}/join`, {
      method: 'POST',
      token: u0.token,
      body: { serverId: 'world-01' },
    });
    assert.equal(joinRes.status, 200);
    const { reservationId } = (await joinRes.json()) as { reservationId: string };

    // Open MAX_CONNECTIONS_PER_USER (5) tabs
    for (let tab = 0; tab < MAX_CONNECTIONS_PER_USER; tab += 1) {
      const conn = await h.connectWorld(u0, 'world-01', tab === 0 ? reservationId : null);
      assert.equal(conn.wsRes.status, 200, `Expected tab ${tab + 1} to connect`);
    }

    // 6th tab must be rejected with 429
    const tab6 = await h.connectWorld(u0, 'world-01');
    assert.equal(tab6.wsRes.status, 429);

    // Must still occupy only ONE unique player slot
    const statusRes = await h.getHub('world:world-01').hub.fetch(
      new Request('https://realtime.internal/internal/status'),
    );
    const status = (await statusRes.json()) as { uniquePlayerCount: number; socketCount: number };
    assert.equal(status.uniquePlayerCount, 1);
    assert.equal(status.socketCount, 5);
  });

  it('isolates 2×25 full servers completely and keeps Work/global hub uncapped (>25 players)', async () => {
    const h = createHarness();
    const u0 = await h.createUser(0);
    const s2Res = await h.api(WORLD_SERVERS_API_BASE, {
      method: 'POST',
      token: u0.token,
      body: { isPrivate: false },
    });
    assert.equal(s2Res.status, 201);

    const socketsA: FakeWebSocket[] = [];
    const socketsB: FakeWebSocket[] = [];

    for (let i = 0; i < 25; i += 1) {
      const ua = i === 0 ? u0 : await h.createUser(i);
      const ja = await h.api(`${WORLD_SERVERS_API_BASE}/join`, { method: 'POST', token: ua.token, body: { serverId: 'world-01' } });
      assert.equal(ja.status, 200);
      const ra = (await ja.json()) as { reservationId: string };
      const ca = await h.connectWorld(ua, 'world-01', ra.reservationId);
      assert.equal(ca.wsRes.status, 200);
      socketsA.push(ca.serverWs!);

      const ub = await h.createUser(100 + i);
      const jb = await h.api(`${WORLD_SERVERS_API_BASE}/join`, { method: 'POST', token: ub.token, body: { serverId: 'world-02' } });
      assert.equal(jb.status, 200);
      const rb = (await jb.json()) as { reservationId: string };
      const cb = await h.connectWorld(ub, 'world-02', rb.reservationId);
      assert.equal(cb.wsRes.status, 200);
      socketsB.push(cb.serverWs!);
    }

    // Drain initial snapshots and verify zero cross-server leakage
    const snapA = socketsA[24]!.sent.find((m) => m.type === 'presence:snapshot');
    const snapB = socketsB[24]!.sent.find((m) => m.type === 'presence:snapshot');
    assert.ok(snapA && snapA.type === 'presence:snapshot');
    assert.ok(snapB && snapB.type === 'presence:snapshot');
    assert.equal(snapA.serverId, 'world-01');
    assert.equal(snapB.serverId, 'world-02');
    assert.equal(snapA.participants.length, 25);
    assert.equal(snapB.participants.length, 25);
    assert.equal(snapA.participants.some((p) => Number(p.userId.slice(2)) >= 100), false);
    assert.equal(snapB.participants.some((p) => Number(p.userId.slice(2)) < 100), false);

    // Work/global hub remains completely uncapped: 30 unique users connect freely
    for (let i = 0; i < 30; i += 1) {
      const ug = await h.createUser(500 + i);
      const cg = await h.connectGlobal(ug);
      assert.equal(cg.wsRes.status, 200, `Global Work hub must remain uncapped for user ${i + 1}`);
    }
  });

  it('caps empty public servers, expires idle non-default servers, and preserves default world-01', async () => {
    const h = createHarness();
    const u0 = await h.createUser(0);
    await h.api(WORLD_SERVERS_API_BASE); // ensures world-01

    // Create 2nd empty public server -> allowed
    const c2 = await h.api(WORLD_SERVERS_API_BASE, { method: 'POST', token: u0.token, body: { isPrivate: false } });
    assert.equal(c2.status, 201);
    const s2 = ((await c2.json()) as { server: { serverId: string } }).server;
    assert.equal(s2.serverId, 'world-02');

    // Attempt to create a 3rd empty public server -> reuses existing empty server (MAX_EMPTY_PUBLIC_SERVERS = 2)
    const c3 = await h.api(WORLD_SERVERS_API_BASE, { method: 'POST', token: u0.token, body: { isPrivate: false } });
    assert.equal(c3.status, 200);
    const s3 = ((await c3.json()) as { server: { serverId: string } }).server;
    assert.equal(s3.serverId, 'world-01');

    // Advance past EMPTY_SERVER_TTL_MS and run directory alarm
    h.advanceMs(EMPTY_SERVER_TTL_MS + 1000);
    await h.getDirectory().alarm();

    const rows = h.sqlite.prepare('SELECT server_id, status FROM world_servers ORDER BY server_id').all() as Array<{
      server_id: string;
      status: string;
    }>;
    assert.deepEqual(
      rows.map((r) => ({ server_id: r.server_id, status: r.status })),
      [
        { server_id: 'world-01', status: 'active' },
        { server_id: 'world-02', status: 'expired' },
      ],
    );
  });

  it('enforces friends, invisible status, private server permissions, and expiring single-use invitations', async () => {
    const h = createHarness();
    const alice = await h.createUser(1);
    const bob = await h.createUser(2);
    const stranger = await h.createUser(3);
    const blocked = await h.createUser(4);

    h.befriend(alice.id, bob.id);
    h.befriend(alice.id, blocked.id);
    h.block(alice.id, blocked.id);

    // Alice creates a private server and joins it
    const privRes = await h.api(WORLD_SERVERS_API_BASE, {
      method: 'POST',
      token: alice.token,
      body: { name: 'Alice Vault', isPrivate: true },
    });
    assert.equal(privRes.status, 201);
    const privId = ((await privRes.json()) as { server: { serverId: string } }).server.serverId;

    const ja = await h.api(`${WORLD_SERVERS_API_BASE}/join`, { method: 'POST', token: alice.token, body: { serverId: privId } });
    assert.equal(ja.status, 200);
    const ra = (await ja.json()) as { reservationId: string };
    const ca = await h.connectWorld(alice, privId, ra.reservationId);
    assert.equal(ca.wsRes.status, 200);

    // Stranger cannot join private server
    const strangerJoin = await h.api(`${WORLD_SERVERS_API_BASE}/join`, {
      method: 'POST',
      token: stranger.token,
      body: { serverId: privId },
    });
    assert.equal(strangerJoin.status, 403);

    // Blocked friend cannot be invited
    const blockedInvite = await h.api(WORLD_INVITATIONS_API_BASE, {
      method: 'POST',
      token: alice.token,
      body: { targetUserId: blocked.id, serverId: privId },
    });
    assert.equal(blockedInvite.status, 403);

    // Alice invites Bob -> Bob accepts -> gets reservation -> replay rejected (409)
    const invRes = await h.api(WORLD_INVITATIONS_API_BASE, {
      method: 'POST',
      token: alice.token,
      body: { targetUserId: bob.id, serverId: privId, roomLabel: 'Vault Plaza' },
    });
    assert.equal(invRes.status, 201);
    const invId = ((await invRes.json()) as { invitation: { id: string } }).invitation.id;

    const accept1 = await h.api(`${WORLD_INVITATIONS_API_BASE}/${invId}/accept`, { method: 'POST', token: bob.token });
    assert.equal(accept1.status, 200);

    const replay = await h.api(`${WORLD_INVITATIONS_API_BASE}/${invId}/accept`, { method: 'POST', token: bob.token });
    assert.equal(replay.status, 409);

    // Expired invitation rejected with 410
    const inv2Res = await h.api(WORLD_INVITATIONS_API_BASE, {
      method: 'POST',
      token: alice.token,
      body: { targetUserId: bob.id, serverId: privId },
    });
    assert.equal(inv2Res.status, 201);
    const inv2Id = ((await inv2Res.json()) as { invitation: { id: string } }).invitation.id;
    h.sqlite
      .prepare('UPDATE world_server_invitations SET expires_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 10_000).toISOString(), inv2Id);
    const expiredAccept = await h.api(`${WORLD_INVITATIONS_API_BASE}/${inv2Id}/accept`, { method: 'POST', token: bob.token });
    assert.equal(expiredAccept.status, 410);

    // Invisible user is hidden from friend online status & Join Friend (404), yet still counted in capacity!
    await h.getHub(`world:${privId}`).hub.webSocketMessage(
      ca.serverWs!,
      JSON.stringify({ type: 'presence:status', visibility: 'invisible' }),
    );
    const friendsRes = await h.api(WORLD_FRIENDS_API_BASE, { token: bob.token });
    const friendsBody = (await friendsRes.json()) as { friends: Array<{ userId: string; online: boolean }> };
    assert.equal(friendsBody.friends.find((f) => f.userId === alice.id)?.online, false);

    const joinInvisible = await h.api(`${WORLD_FRIENDS_API_BASE}/join`, {
      method: 'POST',
      token: bob.token,
      body: { friendUserId: alice.id },
    });
    assert.equal(joinInvisible.status, 404);

    const capStatus = await h.getHub(`world:${privId}`).hub.fetch(new Request('https://realtime.internal/internal/status'));
    const capJson = (await capStatus.json()) as { uniquePlayerCount: number };
    assert.equal(capJson.uniquePlayerCount, 1);
  });

  it('switches servers atomically via two-phase transfer, releases old slot, and preserves Work socket', async () => {
    const h = createHarness();
    const u = await h.createUser(1);
    await h.api(WORLD_SERVERS_API_BASE, { method: 'POST', token: u.token, body: { isPrivate: false } });

    // Connect global Work socket (must remain OPEN across World server switching!)
    const globalConn = await h.connectGlobal(u);
    assert.equal(globalConn.wsRes.status, 200);
    assert.equal(globalConn.serverWs!.readyState, 1);

    // Join world-01
    const j1 = await h.api(`${WORLD_SERVERS_API_BASE}/join`, { method: 'POST', token: u.token, body: { serverId: 'world-01' } });
    const r1 = (await j1.json()) as { reservationId: string };
    const c1 = await h.connectWorld(u, 'world-01', r1.reservationId);
    assert.equal(c1.wsRes.status, 200);

    // Reserve world-02, cancel -> stays cleanly on world-01
    const tCancel = await h.api(`${WORLD_SERVERS_API_BASE}/transfer`, {
      method: 'POST',
      token: u.token,
      body: { fromServerId: 'world-01', toServerId: 'world-02' },
    });
    assert.equal(tCancel.status, 200);
    const tcBody = (await tCancel.json()) as { reservationId: string };
    const cancelRes = await h.api(`${WORLD_SERVERS_API_BASE}/transfer/cancel`, {
      method: 'POST',
      token: u.token,
      body: { reservationId: tcBody.reservationId, serverId: 'world-02' },
    });
    assert.equal(cancelRes.status, 200);
    assert.equal(c1.serverWs!.readyState, 1);

    // Complete transfer to world-02
    const t2 = await h.api(`${WORLD_SERVERS_API_BASE}/transfer`, {
      method: 'POST',
      token: u.token,
      body: { fromServerId: 'world-01', toServerId: 'world-02' },
    });
    assert.equal(t2.status, 200);
    const r2 = (await t2.json()) as { reservationId: string };
    const c2 = await h.connectWorld(u, 'world-02', r2.reservationId);
    assert.equal(c2.wsRes.status, 200);

    const confirmRes = await h.api(`${WORLD_SERVERS_API_BASE}/transfer/confirm`, {
      method: 'POST',
      token: u.token,
      body: { fromServerId: 'world-01', toServerId: 'world-02', reservationId: r2.reservationId },
    });
    assert.equal(confirmRes.status, 200);

    // Old world-01 socket is evicted and releases capacity
    assert.equal(c1.serverWs!.readyState, 3);
    assert.equal(c2.serverWs!.readyState, 1);
    // Global Work socket is COMPLETELY UNTOUCHED!
    assert.equal(globalConn.serverWs!.readyState, 1);

    const s1Status = (await (
      await h.getHub('world:world-01').hub.fetch(new Request('https://realtime.internal/internal/status'))
    ).json()) as { uniquePlayerCount: number };
    const s2Status = (await (
      await h.getHub('world:world-02').hub.fetch(new Request('https://realtime.internal/internal/status'))
    ).json()) as { uniquePlayerCount: number };
    assert.equal(s1Status.uniquePlayerCount, 0);
    assert.equal(s2Status.uniquePlayerCount, 1);
  });

  it('recovers directory counts from live DOs after stale D1 counts', async () => {
    const h = createHarness();
    const u = await h.createUser(1);
    const j = await h.api(`${WORLD_SERVERS_API_BASE}/join`, { method: 'POST', token: u.token, body: { serverId: 'world-01' } });
    const r = (await j.json()) as { reservationId: string };
    await h.connectWorld(u, 'world-01', r.reservationId);

    // Corrupt D1 cached count to stale value
    h.sqlite.prepare("UPDATE world_servers SET current_players = 99 WHERE server_id = 'world-01'").run();

    // Directory cleanup reconciles from live DO state
    await h.getDirectory().fetch(new Request('https://directory.internal/internal/cleanup', { method: 'POST' }));
    const row = h.sqlite
      .prepare("SELECT current_players FROM world_servers WHERE server_id = 'world-01'")
      .get() as { current_players: number };
    assert.equal(row.current_players, 1);
  });

  it('revoking a session via /api/auth/logout-all disconnects active World server sockets too', async () => {
    const h = createHarness();
    const u = await h.createUser(1);
    const globalConn = await h.connectGlobal(u);
    const j = await h.api(`${WORLD_SERVERS_API_BASE}/join`, { method: 'POST', token: u.token, body: { serverId: 'world-01' } });
    const r = (await j.json()) as { reservationId: string };
    const worldConn = await h.connectWorld(u, 'world-01', r.reservationId);

    const logoutRes = await h.api('/api/auth/logout-all', { method: 'POST', token: u.token });
    assert.equal(logoutRes.status, 200);
    assert.equal(globalConn.serverWs!.readyState, 3);
    assert.equal(worldConn.serverWs!.readyState, 3);
  });
});
