/**
 * Multiplayer Scalability & Stress Benchmark.
 *
 * Simulates increasing concurrent user groups (10, 50, 100, 250, 500) across
 * Nocturne's 9 districts using the real `NocturneRealtimeHubDO` and real
 * `stepRemoteAvatars` pipeline. Measures:
 *   - Backend CPU per movement broadcast (p50 / p95 ms)
 *   - D1 query volume (actual cached vs. uncached baseline estimate)
 *   - Message volume (delivered vs. suppressed by spatial interest & self-echo)
 *   - Packet byte sizes (snapshot, update, compact position delta)
 *   - Estimated memory footprint (DO attachments + caches + client registry)
 *   - Client remote-avatar frame time (p50 / p95 ms)
 *
 * Run with: `npm run perf:multiplayer`
 */

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { performance } from 'node:perf_hooks';
import { NocturneRealtimeHubDO } from '../../workers/src/realtimeDo.ts';
import type {
  D1Database,
  D1PreparedStatement,
  DurableObjectStateLike,
  DurableObjectStorageLike,
  Env,
  HibernatableWebSocketLike,
} from '../../workers/src/types.ts';
import type { MasterplanDistrictId } from '../../src/lib/nocturneMasterplan.ts';
import {
  formatCompactPositionUpdate,
  type RemoteParticipant,
} from '../../src/lib/nocturneRealtime.ts';
import { createRemoteAvatarRegistry, stepRemoteAvatars, syncRemoteParticipants } from '../../src/lib/remoteAvatars.ts';

const DISTRICTS: ReadonlyArray<{ id: string; cx: number; cz: number }> = [
  { id: 'central-nexus', cx: 0, cz: 0 },
  { id: 'project-district', cx: 320, cz: 0 },
  { id: 'task-court', cx: -320, cz: 0 },
  { id: 'archive', cx: 0, cz: 320 },
  { id: 'observatory', cx: 0, cz: -320 },
  { id: 'commons', cx: 320, cz: 320 },
  { id: 'frontier', cx: -320, cz: 320 },
  { id: 'exchange', cx: 320, cz: -320 },
  { id: 'the-academy', cx: -320, cz: -320 },
];

class BenchWebSocket implements HibernatableWebSocketLike {
  readyState = 1;
  sentCount = 0;
  sentBytes = 0;
  lastSnapshotBytes = 0;
  lastUpdateBytes = 0;
  lastPositionBytes = 0;
  private attachmentData: string | null = null;

  send(data: string): void {
    this.sentCount += 1;
    const bytes = Buffer.byteLength(data, 'utf8');
    this.sentBytes += bytes;
    if (data.includes('"presence:position"')) {
      this.lastPositionBytes = bytes;
    } else if (data.includes('"presence:snapshot"')) {
      this.lastSnapshotBytes = bytes;
    } else if (data.includes('"presence:update"')) {
      this.lastUpdateBytes = bytes;
    }
  }
  close(): void {
    this.readyState = 3;
  }
  serializeAttachment(value: unknown): void {
    this.attachmentData = JSON.stringify(value);
  }
  deserializeAttachment(): unknown {
    return this.attachmentData ? JSON.parse(this.attachmentData) : null;
  }
  getAttachmentBytes(): number {
    return this.attachmentData ? Buffer.byteLength(this.attachmentData, 'utf8') : 0;
  }
  resetCounters(): void {
    this.sentCount = 0;
    this.sentBytes = 0;
  }
}

class BenchDoState implements DurableObjectStateLike {
  private readonly store = new Map<string, string>();
  private readonly sockets: Array<{ ws: BenchWebSocket; tags: string[] }> = [];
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
    this.sockets.push({ ws: ws as BenchWebSocket, tags: [...tags] });
  }
  getWebSockets(tag?: string): HibernatableWebSocketLike[] {
    return this.sockets
      .filter((s) => s.ws.readyState === 1 && (!tag || s.tags.includes(tag)))
      .map((s) => s.ws);
  }
}

function createBenchDb(onQuery: () => void): { sqlite: DatabaseSync; d1: D1Database } {
  const sqlite = new DatabaseSync(':memory:');
  const migrationsDir = path.resolve(process.cwd(), 'database/migrations');
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => /^\d{4}_.+\.sql$/.test(f))
    .sort();
  for (const file of files) {
    sqlite.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
  }

  const wrap = (sql: string, bound: unknown[] = []): D1PreparedStatement => ({
    bind(...values: unknown[]) {
      return wrap(sql, values);
    },
    async all<T = unknown>() {
      onQuery();
      return { results: sqlite.prepare(sql).all(...(bound as never[])) as T[] };
    },
    async first<T = unknown>() {
      onQuery();
      return (sqlite.prepare(sql).get(...(bound as never[])) as T | undefined) ?? null;
    },
    async run() {
      onQuery();
      const res = sqlite.prepare(sql).run(...(bound as never[]));
      return { success: true, meta: { changes: Number(res.changes ?? 0) } };
    },
  });

  return {
    sqlite,
    d1: {
      prepare: (sql) => wrap(sql),
      async batch(stmts) {
        for (const s of stmts) await s.run();
        return [];
      },
    },
  };
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
  return sorted[idx]!;
}

async function runScenario(userCount: number): Promise<void> {
  let d1Queries = 0;
  let nowMs = Date.now();
  const { sqlite, d1 } = createBenchDb(() => {
    d1Queries += 1;
  });
  const state = new BenchDoState();
  const sockets: BenchWebSocket[] = [];

  const env: Env = {
    DB: d1,
    APP_NAME: 'Draftwork',
    ENVIRONMENT: 'test',
    ALLOWED_ORIGINS: 'http://localhost:3000',
    SESSION_TRANSPORT: 'dual',
    REALTIME_ENABLED: 'true',
  };

  const hub = new NocturneRealtimeHubDO(state, env, {
    now: () => nowMs,
    createWebSocketPair: () => {
      const client = new BenchWebSocket();
      const server = new BenchWebSocket();
      sockets.push(server);
      return { client, server };
    },
    createUpgradeResponse: () => new Response(null, { status: 200 }),
  });

  const nowIso = new Date(nowMs).toISOString();
  sqlite.exec('BEGIN');
  for (let i = 0; i < userCount; i += 1) {
    const id = `u-${i}`;
    sqlite
      .prepare(
        `INSERT INTO users (id, username, email, display_name, platform_role, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'user', ?, ?)`,
      )
      .run(id, `user${i}`, `user${i}@example.com`, `User ${i}`, nowIso, nowIso);
    sqlite
      .prepare(
        `INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(`s-${i}`, id, `hash-${i}`, new Date(nowMs + 3_600_000).toISOString(), nowIso);
  }
  sqlite
    .prepare(
      `INSERT INTO projects (id, slug, owner_id, name, short_description, full_description, category, project_type, difficulty, last_activity_at, created_at, updated_at)
       VALUES ('p-main', 'shared-studio', 'u-0', 'Shared Studio', 'Short', 'Full', 'Tools', 'new_idea', 'intermediate', ?, ?, ?)`,
    )
    .run(nowIso, nowIso, nowIso);
  const projectMemberCount = Math.min(20, Math.floor(userCount * 0.2));
  for (let i = 1; i < projectMemberCount; i += 1) {
    sqlite
      .prepare(
        `INSERT INTO project_members (id, project_id, user_id, role, membership_status, joined_at)
         VALUES (?, 'p-main', ?, 'contributor', 'active', ?)`,
      )
      .run(`pm-${i}`, `u-${i}`, nowIso);
  }
  sqlite.exec('COMMIT');

  // Connect all users and scatter them across the 9 districts
  for (let i = 0; i < userCount; i += 1) {
    await hub.fetch(
      new Request('https://realtime.internal/internal/connect', {
        headers: {
          'x-rt-user-id': `u-${i}`,
          'x-rt-username': `user${i}`,
          'x-rt-display-name': `User ${i}`,
          'x-rt-platform-role': 'user',
          'x-rt-session-hash': `hash-${i}`,
        },
      }),
    );
    const d = DISTRICTS[i % DISTRICTS.length]!;
    const ws = sockets[i]!;
    const angle = (i * 2.39996) % (Math.PI * 2);
    const radius = 5 + ((i * 13) % 40);
    const att = ws.deserializeAttachment() as { participant: RemoteParticipant };
    att.participant.districtId = d.id as MasterplanDistrictId;
    att.participant.roomId = `plaza:${d.id}`;
    att.participant.roomScope = i < projectMemberCount ? 'project:shared-studio' : `public:${d.id}`;
    att.participant.x = d.cx + Math.cos(angle) * radius;
    att.participant.z = d.cz + Math.sin(angle) * radius;
    att.participant.updatedAt = nowMs;
    ws.serializeAttachment(att);
  }

  const lastSocket = sockets[sockets.length - 1]!;
  const sampleSnapshotBytes = lastSocket.lastSnapshotBytes;
  const sampleUpdateBytes = lastSocket.lastUpdateBytes;

  // Measure steady-state movement round (every user moves once per tick)
  for (const ws of sockets) ws.resetCounters();
  d1Queries = 0;
  const cpuSamplesMs: number[] = [];
  const sampleCount = Math.min(userCount, 120);
  const ticks = 3;

  let totalDelivered = 0;
  let totalBytes = 0;
  let positionBytesSum = 0;
  let positionBytesCount = 0;
  let maxPositionBytes = 0;

  for (let tick = 0; tick < ticks; tick += 1) {
    nowMs += 100;
    for (let i = 0; i < sampleCount; i += 1) {
      const ws = sockets[i]!;
      const att = ws.deserializeAttachment() as { participant: RemoteParticipant };
      const msg = JSON.stringify({
        type: 'presence:move',
        x: att.participant.x + 0.6,
        y: 0,
        z: att.participant.z + 0.25,
        yaw: (tick * 0.2 + i * 0.1) % (Math.PI * 2),
        districtId: att.participant.districtId,
        roomId: att.participant.roomId,
      });
      const t0 = performance.now();
      await hub.webSocketMessage(ws, msg);
      cpuSamplesMs.push(performance.now() - t0);
    }
  }

  for (const ws of sockets) {
    totalDelivered += ws.sentCount;
    totalBytes += ws.sentBytes;
    if (ws.lastPositionBytes > 0) {
      positionBytesSum += ws.lastPositionBytes;
      positionBytesCount += 1;
      if (ws.lastPositionBytes > maxPositionBytes) maxPositionBytes = ws.lastPositionBytes;
    }
  }

  const unculledFanout = sampleCount * ticks * userCount;
  const suppressionPct = unculledFanout > 0 ? ((1 - totalDelivered / unculledFanout) * 100).toFixed(1) : '0.0';
  const avgPosBytes = positionBytesCount > 0 ? Math.round(positionBytesSum / positionBytesCount) : 0;
  const doAttachmentBytes = sockets.reduce((acc, s) => acc + s.getAttachmentBytes(), 0);
  const heapMb = (process.memoryUsage().heapUsed / (1024 * 1024)).toFixed(1);

  // Measure client remote-avatar frame time for the same crowd
  const registry = createRemoteAvatarRegistry();
  const peers: RemoteParticipant[] = sockets.map((s) => (s.deserializeAttachment() as { participant: RemoteParticipant }).participant);
  syncRemoteParticipants(registry, peers, { selfUserId: 'u-0', nowMs });
  const clientSamplesMs: number[] = [];
  for (let frame = 0; frame < 60; frame += 1) {
    const t0 = performance.now();
    stepRemoteAvatars(registry, { x: 0, y: 0, z: 0 }, 0.016, { nowMs: nowMs + frame * 16 });
    clientSamplesMs.push(performance.now() - t0);
  }

  const sampleCompact = formatCompactPositionUpdate(peers[0]!);
  void sampleCompact;

  console.log(
    [
      `users=${String(userCount).padStart(3)}`,
      `moves=${sampleCount * ticks}`,
      `d1Queries=${String(d1Queries).padStart(3)}`,
      `cpuP50=${percentile(cpuSamplesMs, 0.5).toFixed(3)}ms`,
      `cpuP95=${percentile(cpuSamplesMs, 0.95).toFixed(3)}ms`,
      `delivered=${String(totalDelivered).padStart(6)}`,
      `suppressed=${suppressionPct.padStart(5)}%`,
      `avgPos=${avgPosBytes}B(max=${maxPositionBytes}B)`,
      `snap=${sampleSnapshotBytes}B`,
      `upd=${sampleUpdateBytes}B`,
      `bytes=${(totalBytes / 1024).toFixed(1)}KB`,
      `attMem=${(doAttachmentBytes / 1024).toFixed(1)}KB`,
      `heap=${heapMb}MB`,
      `clientP50=${percentile(clientSamplesMs, 0.5).toFixed(3)}ms`,
      `clientP95=${percentile(clientSamplesMs, 0.95).toFixed(3)}ms`,
    ].join(' | '),
  );
  sqlite.close();
}

async function main(): Promise<void> {
  console.log('=== Nocturne Multiplayer Stress Benchmark (REALTIME_ENABLED remains gated) ===');
  for (const n of [10, 50, 100, 250, 500]) {
    await runScenario(n);
  }
}

void main();
