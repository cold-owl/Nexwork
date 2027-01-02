/**
 * NOCTURNE World Server Directory Durable Object.
 *
 * Lightweight coordination service for 3D NOCTURNE World instances ONLY:
 *   - Ensures the default public server (`world-01`) always exists.
 *   - Serializes auto-scaling / manual server creation to prevent unlimited empty servers.
 *   - Expires idle empty non-default servers and stale reservations/invitations.
 *   - Never handles high-frequency player movement traffic (movement goes directly to
 *     each server's `NocturneRealtimeHubDO` instance).
 */

import {
  DEFAULT_WORLD_SERVER_ID,
  DEFAULT_WORLD_SERVER_NAME,
  EMPTY_SERVER_TTL_MS,
  MAX_EMPTY_PUBLIC_SERVERS,
  MAX_TOTAL_ACTIVE_SERVERS,
  MAX_WORLD_SERVER_PLAYERS,
  nextPublicWorldServerIdentity,
  sanitizeWorldServerName,
  shouldExpireEmptyWorldServer,
  worldServerDoName,
} from '../../src/lib/worldServerDirectory.ts';
import type { DurableObjectStateLike, Env } from './types.ts';

interface ServerRow {
  server_id: string;
  name: string;
  is_private: number;
  owner_user_id: string | null;
  max_players: number;
  accepting_players: number;
  status: 'active' | 'draining' | 'expired';
  current_players: number;
  last_active_at: string;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
}

export class NocturneWorldDirectoryDO {
  private readonly ctx: DurableObjectStateLike;
  private readonly env: Env;
  private readonly now: () => number;

  constructor(ctx: DurableObjectStateLike, env: Env, options?: { now?: () => number }) {
    this.ctx = ctx;
    this.env = env;
    this.now = options?.now ?? (() => Date.now());
  }

  private async ensureDefaultServer(nowIso: string): Promise<void> {
    await this.env.DB
      .prepare(
        `INSERT OR IGNORE INTO world_servers
           (server_id, name, is_private, owner_user_id, max_players, accepting_players, status, current_players, last_active_at, expires_at, created_at, updated_at)
         VALUES (?, ?, 0, NULL, ?, 1, 'active', 0, ?, NULL, ?, ?)`,
      )
      .bind(DEFAULT_WORLD_SERVER_ID, DEFAULT_WORLD_SERVER_NAME, MAX_WORLD_SERVER_PLAYERS, nowIso, nowIso, nowIso)
      .run();
  }

  private async syncLiveCounts(nowIso: string, nowMs: number): Promise<{ synced: number; expired: number }> {
    const activeRows = await this.env.DB
      .prepare("SELECT * FROM world_servers WHERE status = 'active' ORDER BY created_at ASC")
      .all<ServerRow>();

    let synced = 0;
    let expired = 0;

    for (const row of activeRows.results) {
      let liveCount = Number(row.current_players ?? 0);
      if (this.env.REALTIME_DO) {
        try {
          const stub = this.env.REALTIME_DO.get(this.env.REALTIME_DO.idFromName(worldServerDoName(row.server_id)));
          const res = await stub.fetch('https://realtime.internal/internal/status', { method: 'GET' });
          if (res.ok) {
            const data = (await res.json()) as { uniquePlayerCount?: number; onlineCount?: number };
            const measured = typeof data.uniquePlayerCount === 'number' ? data.uniquePlayerCount : data.onlineCount;
            if (typeof measured === 'number' && Number.isFinite(measured) && measured >= 0) {
              liveCount = Math.floor(measured);
            }
          }
        } catch {
          // Keep last known count on transient DO lookup failure
        }
      }

      const lastActiveAt = liveCount > 0 ? nowIso : row.last_active_at;
      const lastActiveMs = Date.parse(lastActiveAt) || nowMs;
      const shouldExpire = shouldExpireEmptyWorldServer(
        {
          serverId: row.server_id,
          currentPlayers: liveCount,
          lastActiveAtMs: lastActiveMs,
          status: row.status,
        },
        nowMs,
        EMPTY_SERVER_TTL_MS,
      );

      if (shouldExpire) {
        await this.env.DB
          .prepare(
            "UPDATE world_servers SET status = 'expired', accepting_players = 0, current_players = 0, expires_at = ?, updated_at = ? WHERE server_id = ?",
          )
          .bind(nowIso, nowIso, row.server_id)
          .run();
        expired += 1;
      } else {
        await this.env.DB
          .prepare(
            'UPDATE world_servers SET current_players = ?, last_active_at = ?, updated_at = ? WHERE server_id = ?',
          )
          .bind(liveCount, lastActiveAt, nowIso, row.server_id)
          .run();
        synced += 1;
      }
    }

    // Expire stale reservations and invitations
    await this.env.DB
      .prepare(
        "UPDATE world_server_reservations SET status = 'expired', updated_at = ? WHERE status = 'reserved' AND expires_at <= ?",
      )
      .bind(nowIso, nowIso)
      .run()
      .catch(() => {});

    await this.env.DB
      .prepare(
        "UPDATE world_server_invitations SET status = 'expired' WHERE status = 'pending' AND expires_at <= ?",
      )
      .bind(nowIso)
      .run()
      .catch(() => {});

    return { synced, expired };
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname;
    const method = request.method.toUpperCase();
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();

    if (pathname === '/internal/bootstrap' && method === 'POST') {
      await this.ensureDefaultServer(nowIso);
      const summary = await this.syncLiveCounts(nowIso, nowMs);
      return new Response(JSON.stringify({ ok: true, ...summary }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    if (pathname === '/internal/create' && method === 'POST') {
      const body = (await request.json().catch(() => null)) as {
        name?: string;
        isPrivate?: boolean;
        ownerUserId?: string | null;
        autoScale?: boolean;
      } | null;

      await this.ensureDefaultServer(nowIso);
      await this.syncLiveCounts(nowIso, nowMs);

      const activeRows = await this.env.DB
        .prepare("SELECT * FROM world_servers WHERE status = 'active' ORDER BY created_at ASC")
        .all<ServerRow>();

      if (activeRows.results.length >= MAX_TOTAL_ACTIVE_SERVERS) {
        return new Response(
          JSON.stringify({ error: 'World server directory capacity reached.', code: 'SERVER_LIMIT_REACHED' }),
          { status: 429, headers: { 'content-type': 'application/json' } },
        );
      }

      const isPrivate = Boolean(body?.isPrivate);
      const autoScale = Boolean(body?.autoScale);

      if (!isPrivate && !autoScale) {
        const emptyPublic = activeRows.results.filter(
          (r) => !r.is_private && Number(r.current_players) === 0,
        );
        if (emptyPublic.length >= MAX_EMPTY_PUBLIC_SERVERS) {
          // Return an existing empty public server instead of creating unlimited empty servers
          const reuse = emptyPublic[0]!;
          return new Response(
            JSON.stringify({
              ok: true,
              reused: true,
              server: {
                serverId: reuse.server_id,
                name: reuse.name,
                isPrivate: false,
                ownerUserId: reuse.owner_user_id,
                maxPlayers: reuse.max_players,
                currentPlayers: Number(reuse.current_players),
                acceptingPlayers: Boolean(reuse.accepting_players),
                status: reuse.status,
                lastActiveAt: reuse.last_active_at,
                createdAt: reuse.created_at,
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
      }

      const existingIds = new Set(activeRows.results.map((r) => r.server_id));
      // Also inspect expired rows so we never collide on PRIMARY KEY
      const allIdRows = await this.env.DB
        .prepare('SELECT server_id FROM world_servers')
        .all<{ server_id: string }>();
      for (const r of allIdRows.results) existingIds.add(r.server_id);

      const generated = isPrivate
        ? {
            serverId: `priv-${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
            name: sanitizeWorldServerName(body?.name, 'Private Nocturne'),
          }
        : nextPublicWorldServerIdentity(existingIds);

      const finalName = isPrivate
        ? generated.name
        : sanitizeWorldServerName(body?.name, generated.name);

      await this.env.DB
        .prepare(
          `INSERT INTO world_servers
             (server_id, name, is_private, owner_user_id, max_players, accepting_players, status, current_players, last_active_at, expires_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 1, 'active', 0, ?, NULL, ?, ?)`,
        )
        .bind(
          generated.serverId,
          finalName,
          isPrivate ? 1 : 0,
          isPrivate ? (body?.ownerUserId ?? null) : null,
          MAX_WORLD_SERVER_PLAYERS,
          nowIso,
          nowIso,
          nowIso,
        )
        .run();

      // Schedule periodic idle cleanup alarm
      const existingAlarm = await this.ctx.storage.getAlarm();
      if (existingAlarm === null) {
        await this.ctx.storage.setAlarm(nowMs + EMPTY_SERVER_TTL_MS);
      }

      return new Response(
        JSON.stringify({
          ok: true,
          reused: false,
          server: {
            serverId: generated.serverId,
            name: finalName,
            isPrivate,
            ownerUserId: isPrivate ? (body?.ownerUserId ?? null) : null,
            maxPlayers: MAX_WORLD_SERVER_PLAYERS,
            currentPlayers: 0,
            acceptingPlayers: true,
            status: 'active',
            lastActiveAt: nowIso,
            createdAt: nowIso,
          },
        }),
        { status: 201, headers: { 'content-type': 'application/json' } },
      );
    }

    if (pathname === '/internal/cleanup' && method === 'POST') {
      await this.ensureDefaultServer(nowIso);
      const summary = await this.syncLiveCounts(nowIso, nowMs);
      return new Response(JSON.stringify({ ok: true, ...summary }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ error: 'Not found.' }), { status: 404 });
  }

  async alarm(): Promise<void> {
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    await this.ensureDefaultServer(nowIso);
    await this.syncLiveCounts(nowIso, nowMs);

    const extra = await this.env.DB
      .prepare("SELECT COUNT(*) AS cnt FROM world_servers WHERE status = 'active' AND server_id <> ?")
      .bind(DEFAULT_WORLD_SERVER_ID)
      .first<{ cnt: number }>();

    if (Number(extra?.cnt ?? 0) > 0) {
      await this.ctx.storage.setAlarm(nowMs + EMPTY_SERVER_TTL_MS);
    }
  }
}
