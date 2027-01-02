/**
 * NOCTURNE World-Only Multiplayer HTTP APIs:
 *   - GET  /api/world/servers
 *   - POST /api/world/servers
 *   - POST /api/world/servers/quick-join
 *   - POST /api/world/servers/join
 *   - POST /api/world/servers/transfer
 *   - POST /api/world/servers/transfer/confirm
 *   - POST /api/world/servers/transfer/cancel
 *   - GET  /api/world/friends
 *   - POST /api/world/friends/join
 *   - POST /api/world/invitations
 *   - POST /api/world/invitations/:id/accept
 *   - POST /api/world/invitations/:id/decline
 *
 * CRITICAL SCOPE BOUNDARY:
 *   These endpoints govern 3D NOCTURNE World server instances (25 unique players max)
 *   only. Work, Workrooms, Projects, Tasks, Discussions, Academy, and workspace realtime
 *   events remain completely separate and unaffected.
 */

import {
  DEFAULT_WORLD_SERVER_ID,
  DEFAULT_WORLD_SERVER_NAME,
  MAX_WORLD_SERVER_PLAYERS,
  WORLD_DIRECTORY_DO_NAME,
  WORLD_FRIENDS_API_BASE,
  WORLD_INVITATION_TTL_SECONDS,
  WORLD_INVITATIONS_API_BASE,
  WORLD_RESERVATION_TTL_SECONDS,
  WORLD_SERVERS_API_BASE,
  computeCapacityStatus,
  isValidWorldServerId,
  sanitizeWorldServerName,
  selectQuickJoinServer,
  worldServerDoName,
  type WorldFriendSummary,
  type WorldFriendsResponse,
  type WorldInvitationRecord,
  type WorldServerDirectoryResponse,
  type WorldServerFriendBadge,
  type WorldServerFullErrorPayload,
  type WorldServerSummary,
} from '../../src/lib/worldServerDirectory.ts';
import {
  isSafeInternalRoute,
  isValidRoomScope,
  sanitizeRealtimeText,
} from '../../src/lib/nocturneRealtime.ts';
import { jsonResponse } from './http.ts';
import { isRealtimeConfigured } from './realtime.ts';
import type { UserRow } from './mappers.ts';
import type { Env } from './types.ts';

interface WorldServerRow {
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

interface LiveParticipantEntry {
  userId: string;
  username: string;
  displayName: string;
  districtId: string;
  roomId: string;
  roomScope: string;
  visibility: string;
  inWorld: boolean;
}

interface LiveServerStatus {
  serverId: string;
  uniquePlayerCount: number;
  occupiedSlots: number;
  onlineCount: number;
  maxPlayers: number;
  participants: LiveParticipantEntry[];
}

interface WorldInvitationRow {
  id: string;
  from_user_id: string;
  to_user_id: string;
  server_id: string;
  room_scope: string;
  room_label: string;
  route: string;
  status: 'pending' | 'accepted' | 'declined' | 'expired' | 'cancelled';
  expires_at: string;
  responded_at: string | null;
  created_at: string;
  from_username?: string;
  from_display_name?: string;
  to_username?: string;
  to_display_name?: string;
  server_name?: string;
}

function getWorldServerStub(env: Env, serverId: string) {
  if (!env.REALTIME_DO) return null;
  return env.REALTIME_DO.get(env.REALTIME_DO.idFromName(worldServerDoName(serverId)));
}

function getDirectoryStub(env: Env) {
  if (!env.WORLD_DIRECTORY_DO) return null;
  return env.WORLD_DIRECTORY_DO.get(env.WORLD_DIRECTORY_DO.idFromName(WORLD_DIRECTORY_DO_NAME));
}

async function ensureDirectoryBootstrapped(env: Env, nowIso: string): Promise<void> {
  const dir = getDirectoryStub(env);
  if (dir) {
    await dir.fetch('https://directory.internal/internal/bootstrap', { method: 'POST' }).catch(() => {});
    return;
  }
  await env.DB
    .prepare(
      `INSERT OR IGNORE INTO world_servers
         (server_id, name, is_private, owner_user_id, max_players, accepting_players, status, current_players, last_active_at, expires_at, created_at, updated_at)
       VALUES (?, ?, 0, NULL, ?, 1, 'active', 0, ?, NULL, ?, ?)`,
    )
    .bind(DEFAULT_WORLD_SERVER_ID, DEFAULT_WORLD_SERVER_NAME, MAX_WORLD_SERVER_PLAYERS, nowIso, nowIso, nowIso)
    .run();
}

async function fetchLiveServerStatus(env: Env, row: WorldServerRow): Promise<LiveServerStatus> {
  const fallback: LiveServerStatus = {
    serverId: row.server_id,
    uniquePlayerCount: Number(row.current_players ?? 0),
    occupiedSlots: Number(row.current_players ?? 0),
    onlineCount: Number(row.current_players ?? 0),
    maxPlayers: Math.min(MAX_WORLD_SERVER_PLAYERS, Number(row.max_players ?? MAX_WORLD_SERVER_PLAYERS)),
    participants: [],
  };
  const stub = getWorldServerStub(env, row.server_id);
  if (!stub) return fallback;
  try {
    const res = await stub.fetch('https://realtime.internal/internal/status?includeParticipants=1', {
      method: 'GET',
    });
    if (!res.ok) return fallback;
    const data = (await res.json()) as {
      uniquePlayerCount?: number;
      occupiedSlots?: number;
      onlineCount?: number;
      maxPlayers?: number;
      participants?: LiveParticipantEntry[];
    };
    return {
      serverId: row.server_id,
      uniquePlayerCount:
        typeof data.uniquePlayerCount === 'number' && Number.isFinite(data.uniquePlayerCount)
          ? Math.max(0, Math.floor(data.uniquePlayerCount))
          : fallback.uniquePlayerCount,
      occupiedSlots:
        typeof data.occupiedSlots === 'number' && Number.isFinite(data.occupiedSlots)
          ? Math.max(0, Math.floor(data.occupiedSlots))
          : fallback.occupiedSlots,
      onlineCount:
        typeof data.onlineCount === 'number' && Number.isFinite(data.onlineCount)
          ? Math.max(0, Math.floor(data.onlineCount))
          : fallback.onlineCount,
      maxPlayers:
        typeof data.maxPlayers === 'number' && data.maxPlayers >= 1
          ? Math.min(MAX_WORLD_SERVER_PLAYERS, Math.floor(data.maxPlayers))
          : fallback.maxPlayers,
      participants: Array.isArray(data.participants) ? data.participants : [],
    };
  } catch {
    return fallback;
  }
}

async function getAcceptedFriendIds(env: Env, userId: string): Promise<Set<string>> {
  const [connRows, blockRows] = await Promise.all([
    env.DB
      .prepare(
        `SELECT requester_id, recipient_id FROM network_connections
         WHERE status = 'accepted' AND (requester_id = ? OR recipient_id = ?)`,
      )
      .bind(userId, userId)
      .all<{ requester_id: string; recipient_id: string }>(),
    env.DB
      .prepare(
        'SELECT blocker_id, blocked_id FROM network_blocks WHERE blocker_id = ? OR blocked_id = ?',
      )
      .bind(userId, userId)
      .all<{ blocker_id: string; blocked_id: string }>(),
  ]);

  const blocked = new Set<string>();
  for (const b of blockRows.results) {
    if (b.blocker_id === userId) blocked.add(b.blocked_id);
    if (b.blocked_id === userId) blocked.add(b.blocker_id);
  }

  const friends = new Set<string>();
  for (const c of connRows.results) {
    const other = c.requester_id === userId ? c.recipient_id : c.requester_id;
    if (other !== userId && !blocked.has(other)) {
      friends.add(other);
    }
  }
  return friends;
}

async function areUsersBlocked(env: Env, userA: string, userB: string): Promise<boolean> {
  const row = await env.DB
    .prepare(
      `SELECT 1 AS blocked FROM network_blocks
       WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)
       LIMIT 1`,
    )
    .bind(userA, userB, userB, userA)
    .first<{ blocked: number }>();
  return Boolean(row);
}

export async function canUserAccessWorldServer(
  env: Env,
  userId: string,
  row: WorldServerRow,
  nowIso: string,
): Promise<boolean> {
  if (!row.is_private) return true;
  if (row.owner_user_id === userId) return true;

  // Allow users with an active assignment or accepted/pending unexpired invitation
  const invite = await env.DB
    .prepare(
      `SELECT 1 AS ok FROM world_server_invitations
       WHERE server_id = ? AND to_user_id = ?
         AND (
           status = 'accepted'
           OR (status = 'pending' AND expires_at > ?)
         )
       LIMIT 1`,
    )
    .bind(row.server_id, userId, nowIso)
    .first<{ ok: number }>();
  if (invite) return true;

  // Allow currently assigned users (e.g., reconnect inside private server they joined via invite)
  const assignment = await env.DB
    .prepare('SELECT 1 AS ok FROM world_server_assignments WHERE user_id = ? AND server_id = ? LIMIT 1')
    .bind(userId, row.server_id)
    .first<{ ok: number }>();
  return Boolean(assignment);
}

function toSummary(
  row: WorldServerRow,
  live: LiveServerStatus,
  friendIds: Set<string>,
  assignedServerId: string | null,
): WorldServerSummary {
  const friendsPlaying: WorldServerFriendBadge[] = [];
  for (const p of live.participants) {
    if (friendIds.has(p.userId) && p.visibility !== 'invisible') {
      friendsPlaying.push({
        userId: p.userId,
        username: p.username,
        displayName: p.displayName,
        districtId: p.districtId,
        roomId: p.roomId,
      });
    }
  }
  const accepting = Boolean(row.accepting_players);
  return {
    serverId: row.server_id,
    name: row.name,
    isPrivate: Boolean(row.is_private),
    ownerUserId: row.owner_user_id,
    currentPlayers: live.uniquePlayerCount,
    maxPlayers: live.maxPlayers,
    capacityStatus: computeCapacityStatus(live.uniquePlayerCount, live.maxPlayers, accepting, row.status),
    acceptingPlayers: accepting,
    status: row.status,
    friendCount: friendsPlaying.length,
    friendsPlaying,
    isCurrentServer: assignedServerId === row.server_id,
    lastActiveAt: row.last_active_at,
    createdAt: row.created_at,
  };
}

async function listAuthorizedServers(
  env: Env,
  userId: string | null,
  nowIso: string,
): Promise<{
  assignedServerId: string | null;
  summaries: WorldServerSummary[];
  liveByServerId: Map<string, LiveServerStatus>;
  rowByServerId: Map<string, WorldServerRow>;
}> {
  await ensureDirectoryBootstrapped(env, nowIso);
  const rowsResult = await env.DB
    .prepare("SELECT * FROM world_servers WHERE status = 'active' ORDER BY is_private ASC, created_at ASC")
    .all<WorldServerRow>();

  const friendIds = userId ? await getAcceptedFriendIds(env, userId) : new Set<string>();
  const assignmentRow = userId
    ? await env.DB
        .prepare('SELECT server_id FROM world_server_assignments WHERE user_id = ? LIMIT 1')
        .bind(userId)
        .first<{ server_id: string }>()
    : null;
  const assignedServerId = assignmentRow?.server_id ?? null;

  const liveByServerId = new Map<string, LiveServerStatus>();
  const rowByServerId = new Map<string, WorldServerRow>();
  const summaries: WorldServerSummary[] = [];

  for (const row of rowsResult.results) {
    rowByServerId.set(row.server_id, row);
    if (row.is_private && (!userId || !(await canUserAccessWorldServer(env, userId, row, nowIso)))) {
      continue;
    }
    const live = await fetchLiveServerStatus(env, row);
    liveByServerId.set(row.server_id, live);
    summaries.push(toSummary(row, live, friendIds, assignedServerId));
  }

  return { assignedServerId, summaries, liveByServerId, rowByServerId };
}

async function buildAlternatives(
  env: Env,
  userId: string,
  excludeServerId: string,
  nowIso: string,
): Promise<WorldServerSummary[]> {
  const { summaries } = await listAuthorizedServers(env, userId, nowIso);
  return summaries.filter(
    (s) =>
      s.serverId !== excludeServerId &&
      s.status === 'active' &&
      s.acceptingPlayers &&
      s.currentPlayers < s.maxPlayers,
  );
}

async function createServerViaDirectory(
  env: Env,
  options: { name?: string; isPrivate?: boolean; ownerUserId?: string | null; autoScale?: boolean },
  nowIso: string,
): Promise<{ ok: true; status: number; server: WorldServerRow } | { ok: false; status: number; error: string; code: string }> {
  const dir = getDirectoryStub(env);
  if (dir) {
    const res = await dir.fetch('https://directory.internal/internal/create', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(options),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
      code?: string;
      server?: { serverId: string };
    } | null;
    if (!res.ok || !data?.server?.serverId) {
      return {
        ok: false,
        status: res.status || 503,
        error: data?.error ?? 'Could not create World server.',
        code: data?.code ?? 'SERVER_CREATE_FAILED',
      };
    }
    const row = await env.DB
      .prepare('SELECT * FROM world_servers WHERE server_id = ? LIMIT 1')
      .bind(data.server.serverId)
      .first<WorldServerRow>();
    if (!row) {
      return { ok: false, status: 500, error: 'Created World server record was not found.', code: 'SERVER_CREATE_FAILED' };
    }
    return { ok: true, status: res.status, server: row };
  }

  // Fallback without WORLD_DIRECTORY_DO binding: create directly in D1
  await ensureDirectoryBootstrapped(env, nowIso);
  const id = options.isPrivate
    ? `priv-${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`
    : `world-${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`;
  const name = sanitizeWorldServerName(
    options.name,
    options.isPrivate ? 'Private Nocturne' : `Nocturne ${id.slice(-4).toUpperCase()}`,
  );
  await env.DB
    .prepare(
      `INSERT INTO world_servers
         (server_id, name, is_private, owner_user_id, max_players, accepting_players, status, current_players, last_active_at, expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, 'active', 0, ?, NULL, ?, ?)`,
    )
    .bind(id, name, options.isPrivate ? 1 : 0, options.isPrivate ? (options.ownerUserId ?? null) : null, MAX_WORLD_SERVER_PLAYERS, nowIso, nowIso, nowIso)
    .run();
  const row = await env.DB
    .prepare('SELECT * FROM world_servers WHERE server_id = ? LIMIT 1')
    .bind(id)
    .first<WorldServerRow>();
  if (!row) {
    return { ok: false, status: 500, error: 'Could not create World server.', code: 'SERVER_CREATE_FAILED' };
  }
  return { ok: true, status: 201, server: row };
}

async function reserveSlotOnServer(
  env: Env,
  userId: string,
  row: WorldServerRow,
  purpose: 'join' | 'transfer',
  fromServerId: string | null,
  nowMs: number,
): Promise<
  | { ok: true; reservationId: string; expiresAt: string; currentPlayers: number; maxPlayers: number }
  | { ok: false; status: number; payload: WorldServerFullErrorPayload | { error: string; code: string } }
> {
  const nowIso = new Date(nowMs).toISOString();
  if (row.status !== 'active' || !row.accepting_players) {
    return {
      ok: false,
      status: 409,
      payload: { error: 'This World server is not currently accepting new players.', code: 'SERVER_CLOSED' },
    };
  }

  const stub = getWorldServerStub(env, row.server_id);
  if (!stub) {
    return {
      ok: false,
      status: 503,
      payload: { error: 'World server realtime infrastructure is unavailable.', code: 'REALTIME_UNCONFIGURED' },
    };
  }

  const reservationId = `wres_${crypto.randomUUID().replace(/-/g, '')}`;
  const ttlMs = WORLD_RESERVATION_TTL_SECONDS * 1000;
  const maxPlayers = Math.min(MAX_WORLD_SERVER_PLAYERS, Number(row.max_players ?? MAX_WORLD_SERVER_PLAYERS));

  const res = await stub.fetch('https://realtime.internal/internal/reserve', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      userId,
      reservationId,
      serverId: row.server_id,
      maxPlayers,
      ttlMs,
    }),
  });

  if (res.status === 409) {
    const body = (await res.json().catch(() => ({}))) as { currentPlayers?: number; maxPlayers?: number };
    const alternatives = await buildAlternatives(env, userId, row.server_id, nowIso);
    return {
      ok: false,
      status: 409,
      payload: {
        error: `${row.name} is full (${body.currentPlayers ?? maxPlayers}/${body.maxPlayers ?? maxPlayers} players).`,
        code: 'SERVER_FULL',
        serverId: row.server_id,
        currentPlayers: body.currentPlayers ?? maxPlayers,
        maxPlayers: body.maxPlayers ?? maxPlayers,
        alternatives,
      },
    };
  }

  if (!res.ok) {
    return {
      ok: false,
      status: 503,
      payload: { error: 'Failed to reserve a slot on this World server.', code: 'RESERVATION_FAILED' },
    };
  }

  const data = (await res.json()) as { currentPlayers?: number; maxPlayers?: number };
  const expiresAt = new Date(nowMs + ttlMs).toISOString();

  await env.DB
    .prepare(
      `INSERT INTO world_server_reservations
         (reservation_id, user_id, server_id, purpose, from_server_id, status, expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'reserved', ?, ?, ?)`,
    )
    .bind(reservationId, userId, row.server_id, purpose, fromServerId, expiresAt, nowIso, nowIso)
    .run();

  return {
    ok: true,
    reservationId,
    expiresAt,
    currentPlayers: Number(data.currentPlayers ?? row.current_players ?? 0),
    maxPlayers: Number(data.maxPlayers ?? maxPlayers),
  };
}

async function releaseReservation(env: Env, reservationId: string, serverId: string, userId: string, nowIso: string): Promise<void> {
  const stub = getWorldServerStub(env, serverId);
  if (stub) {
    await stub
      .fetch('https://realtime.internal/internal/release', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reservationId, userId }),
      })
      .catch(() => {});
  }
  await env.DB
    .prepare(
      "UPDATE world_server_reservations SET status = 'released', updated_at = ? WHERE reservation_id = ? AND user_id = ? AND status = 'reserved'",
    )
    .bind(nowIso, reservationId, userId)
    .run()
    .catch(() => {});
}

async function upsertUserServerAssignment(env: Env, userId: string, serverId: string, nowIso: string): Promise<void> {
  await env.DB
    .prepare(
      `INSERT INTO world_server_assignments (user_id, server_id, assigned_at, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET server_id = excluded.server_id, updated_at = excluded.updated_at`,
    )
    .bind(userId, serverId, nowIso, nowIso)
    .run();
}

export async function handleWorldServersRoute(
  request: Request,
  env: Env,
  pathname: string,
  method: string,
  requireAuth: () => Promise<{ user: UserRow | null; response: Response | null }>,
  getOptionalUser: () => Promise<UserRow | null>,
): Promise<Response | null> {
  const isWorldRoute =
    pathname === WORLD_SERVERS_API_BASE ||
    pathname.startsWith(`${WORLD_SERVERS_API_BASE}/`) ||
    pathname === WORLD_FRIENDS_API_BASE ||
    pathname.startsWith(`${WORLD_FRIENDS_API_BASE}/`) ||
    pathname === WORLD_INVITATIONS_API_BASE ||
    pathname.startsWith(`${WORLD_INVITATIONS_API_BASE}/`);

  if (!isWorldRoute) return null;

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  // 1. GET /api/world/servers — directory listing
  if (pathname === WORLD_SERVERS_API_BASE && method === 'GET') {
    if (!isRealtimeConfigured(env)) {
      const payload: WorldServerDirectoryResponse = {
        available: false,
        maxPlayersPerServer: MAX_WORLD_SERVER_PLAYERS,
        assignedServerId: null,
        servers: [],
        reason: 'Cloudflare Durable Object realtime binding is not enabled in this deployment.',
      };
      return jsonResponse(payload, 200, request, env, { noStore: true });
    }
    const viewer = await getOptionalUser();
    const { assignedServerId, summaries } = await listAuthorizedServers(env, viewer?.id ?? null, nowIso);
    const payload: WorldServerDirectoryResponse = {
      available: true,
      maxPlayersPerServer: MAX_WORLD_SERVER_PLAYERS,
      assignedServerId,
      servers: summaries,
    };
    return jsonResponse(payload, 200, request, env, { noStore: true });
  }

  // 2. POST /api/world/servers — create server instance (public or private)
  if (pathname === WORLD_SERVERS_API_BASE && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (!isRealtimeConfigured(env)) {
      return jsonResponse({ error: 'World multiplayer is not configured.', code: 'REALTIME_UNCONFIGURED' }, 503, request, env, { noStore: true });
    }
    const body = (await request.json().catch(() => ({}))) as { name?: string; isPrivate?: boolean };
    const created = await createServerViaDirectory(
      env,
      {
        name: body?.name,
        isPrivate: Boolean(body?.isPrivate),
        ownerUserId: auth.user.id,
        autoScale: false,
      },
      nowIso,
    );
    if (!created.ok) {
      return jsonResponse({ error: created.error, code: created.code }, created.status, request, env, { noStore: true });
    }
    const live = await fetchLiveServerStatus(env, created.server);
    const friendIds = await getAcceptedFriendIds(env, auth.user.id);
    return jsonResponse(
      { ok: true, server: toSummary(created.server, live, friendIds, null) },
      created.status,
      request,
      env,
      { noStore: true },
    );
  }

  // 3. POST /api/world/servers/quick-join — pick best available server or auto-create one
  if (pathname === `${WORLD_SERVERS_API_BASE}/quick-join` && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (!isRealtimeConfigured(env)) {
      return jsonResponse({ error: 'World multiplayer is not configured.', code: 'REALTIME_UNCONFIGURED' }, 503, request, env, { noStore: true });
    }
    const body = (await request.json().catch(() => ({}))) as { excludeServerId?: string };
    const excludeServerId = isValidWorldServerId(body?.excludeServerId) ? body.excludeServerId.trim() : null;

    const { summaries, rowByServerId } = await listAuthorizedServers(env, auth.user.id, nowIso);
    let candidate = selectQuickJoinServer(summaries, excludeServerId);
    let targetRow = candidate ? rowByServerId.get(candidate.serverId) : undefined;

    if (!targetRow) {
      const created = await createServerViaDirectory(env, { autoScale: true, isPrivate: false }, nowIso);
      if (!created.ok) {
        return jsonResponse({ error: created.error, code: created.code }, created.status, request, env, { noStore: true });
      }
      targetRow = created.server;
    }

    let reservation = await reserveSlotOnServer(env, auth.user.id, targetRow, 'join', null, nowMs);
    // If the picked server filled up concurrently, auto-scale one new server and retry once
    if (!reservation.ok && reservation.status === 409) {
      const created = await createServerViaDirectory(env, { autoScale: true, isPrivate: false }, nowIso);
      if (!created.ok) {
        return jsonResponse(reservation.payload, 409, request, env, { noStore: true });
      }
      targetRow = created.server;
      reservation = await reserveSlotOnServer(env, auth.user.id, targetRow, 'join', null, nowMs);
    }

    if (!reservation.ok) {
      return jsonResponse(reservation.payload, reservation.status, request, env, { noStore: true });
    }

    await upsertUserServerAssignment(env, auth.user.id, targetRow.server_id, nowIso);
    return jsonResponse(
      {
        ok: true,
        serverId: targetRow.server_id,
        serverName: targetRow.name,
        reservationId: reservation.reservationId,
        expiresAt: reservation.expiresAt,
        currentPlayers: reservation.currentPlayers,
        maxPlayers: reservation.maxPlayers,
      },
      200,
      request,
      env,
      { noStore: true },
    );
  }

  // 4. POST /api/world/servers/join — reserve admission on a specific server
  if (pathname === `${WORLD_SERVERS_API_BASE}/join` && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (!isRealtimeConfigured(env)) {
      return jsonResponse({ error: 'World multiplayer is not configured.', code: 'REALTIME_UNCONFIGURED' }, 503, request, env, { noStore: true });
    }
    const body = (await request.json().catch(() => ({}))) as { serverId?: string };
    const serverId = typeof body?.serverId === 'string' ? body.serverId.trim() : '';
    if (!isValidWorldServerId(serverId)) {
      return jsonResponse({ error: 'Invalid World server identifier.', code: 'INVALID_SERVER_ID' }, 400, request, env, { noStore: true });
    }
    await ensureDirectoryBootstrapped(env, nowIso);
    const row = await env.DB
      .prepare('SELECT * FROM world_servers WHERE server_id = ? LIMIT 1')
      .bind(serverId)
      .first<WorldServerRow>();
    if (!row || row.status !== 'active') {
      return jsonResponse({ error: 'World server not found.', code: 'SERVER_NOT_FOUND' }, 404, request, env, { noStore: true });
    }
    if (!(await canUserAccessWorldServer(env, auth.user.id, row, nowIso))) {
      return jsonResponse({ error: 'You do not have permission to join this private World server.', code: 'SERVER_FORBIDDEN' }, 403, request, env, { noStore: true });
    }

    const reservation = await reserveSlotOnServer(env, auth.user.id, row, 'join', null, nowMs);
    if (!reservation.ok) {
      return jsonResponse(reservation.payload, reservation.status, request, env, { noStore: true });
    }
    await upsertUserServerAssignment(env, auth.user.id, row.server_id, nowIso);
    return jsonResponse(
      {
        ok: true,
        serverId: row.server_id,
        serverName: row.name,
        reservationId: reservation.reservationId,
        expiresAt: reservation.expiresAt,
        currentPlayers: reservation.currentPlayers,
        maxPlayers: reservation.maxPlayers,
      },
      200,
      request,
      env,
      { noStore: true },
    );
  }

  // 5. POST /api/world/servers/transfer — two-phase safe server switch (reserve destination first)
  if (pathname === `${WORLD_SERVERS_API_BASE}/transfer` && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (!isRealtimeConfigured(env)) {
      return jsonResponse({ error: 'World multiplayer is not configured.', code: 'REALTIME_UNCONFIGURED' }, 503, request, env, { noStore: true });
    }
    const body = (await request.json().catch(() => ({}))) as { toServerId?: string; fromServerId?: string };
    const toServerId = typeof body?.toServerId === 'string' ? body.toServerId.trim() : '';
    const fromServerId = isValidWorldServerId(body?.fromServerId) ? body.fromServerId.trim() : null;
    if (!isValidWorldServerId(toServerId)) {
      return jsonResponse({ error: 'Invalid destination World server ID.', code: 'INVALID_SERVER_ID' }, 400, request, env, { noStore: true });
    }
    await ensureDirectoryBootstrapped(env, nowIso);
    const dest = await env.DB
      .prepare('SELECT * FROM world_servers WHERE server_id = ? LIMIT 1')
      .bind(toServerId)
      .first<WorldServerRow>();
    if (!dest || dest.status !== 'active') {
      return jsonResponse({ error: 'Destination World server not found.', code: 'SERVER_NOT_FOUND' }, 404, request, env, { noStore: true });
    }
    if (!(await canUserAccessWorldServer(env, auth.user.id, dest, nowIso))) {
      return jsonResponse({ error: 'You do not have permission to join this private World server.', code: 'SERVER_FORBIDDEN' }, 403, request, env, { noStore: true });
    }

    const reservation = await reserveSlotOnServer(env, auth.user.id, dest, 'transfer', fromServerId, nowMs);
    if (!reservation.ok) {
      return jsonResponse(reservation.payload, reservation.status, request, env, { noStore: true });
    }
    return jsonResponse(
      {
        ok: true,
        serverId: dest.server_id,
        serverName: dest.name,
        reservationId: reservation.reservationId,
        expiresAt: reservation.expiresAt,
        currentPlayers: reservation.currentPlayers,
        maxPlayers: reservation.maxPlayers,
      },
      200,
      request,
      env,
      { noStore: true },
    );
  }

  // 6. POST /api/world/servers/transfer/confirm — finalize switch & release previous server slot
  if (pathname === `${WORLD_SERVERS_API_BASE}/transfer/confirm` && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = (await request.json().catch(() => ({}))) as {
      toServerId?: string;
      fromServerId?: string | null;
      reservationId?: string | null;
    };
    const toServerId = typeof body?.toServerId === 'string' ? body.toServerId.trim() : '';
    if (!isValidWorldServerId(toServerId)) {
      return jsonResponse({ error: 'Invalid destination World server ID.', code: 'INVALID_SERVER_ID' }, 400, request, env, { noStore: true });
    }

    const prevAssignment = await env.DB
      .prepare('SELECT server_id FROM world_server_assignments WHERE user_id = ? LIMIT 1')
      .bind(auth.user.id)
      .first<{ server_id: string }>();

    const fromServerId =
      isValidWorldServerId(body?.fromServerId) ? body.fromServerId.trim() : prevAssignment?.server_id ?? null;

    if (body?.reservationId) {
      await env.DB
        .prepare(
          "UPDATE world_server_reservations SET status = 'consumed', updated_at = ? WHERE reservation_id = ? AND user_id = ? AND server_id = ?",
        )
        .bind(nowIso, body.reservationId, auth.user.id, toServerId)
        .run();
    }

    await upsertUserServerAssignment(env, auth.user.id, toServerId, nowIso);

    // Release previous World server slot cleanly (never affects Work/global hub!)
    if (fromServerId && fromServerId !== toServerId) {
      const oldStub = getWorldServerStub(env, fromServerId);
      if (oldStub) {
        await oldStub
          .fetch('https://realtime.internal/internal/evict-user', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ userId: auth.user.id, reason: 'Switched to another World server.' }),
          })
          .catch(() => {});
      }
    }

    return jsonResponse({ ok: true, assignedServerId: toServerId, releasedServerId: fromServerId && fromServerId !== toServerId ? fromServerId : null }, 200, request, env, { noStore: true });
  }

  // 7. POST /api/world/servers/transfer/cancel — release unused destination reservation
  if (pathname === `${WORLD_SERVERS_API_BASE}/transfer/cancel` && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = (await request.json().catch(() => ({}))) as { reservationId?: string; serverId?: string };
    const reservationId = typeof body?.reservationId === 'string' ? body.reservationId.trim() : '';
    const serverId = typeof body?.serverId === 'string' ? body.serverId.trim() : '';
    if (!reservationId || !isValidWorldServerId(serverId)) {
      return jsonResponse({ error: 'Missing reservationId or serverId.' }, 400, request, env, { noStore: true });
    }
    await releaseReservation(env, reservationId, serverId, auth.user.id, nowIso);
    return jsonResponse({ ok: true }, 200, request, env, { noStore: true });
  }

  // 8. GET /api/world/friends — accepted friends online status, current World server & pending invitations
  if (pathname === WORLD_FRIENDS_API_BASE && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (!isRealtimeConfigured(env)) {
      const empty: WorldFriendsResponse = {
        available: false,
        friends: [],
        incomingInvitations: [],
        outgoingInvitations: [],
        reason: 'World multiplayer is not configured in this deployment.',
      };
      return jsonResponse(empty, 200, request, env, { noStore: true });
    }

    // Expire stale pending invitations first
    await env.DB
      .prepare("UPDATE world_server_invitations SET status = 'expired' WHERE status = 'pending' AND expires_at <= ?")
      .bind(nowIso)
      .run()
      .catch(() => {});

    const friendIds = await getAcceptedFriendIds(env, auth.user.id);
    const { liveByServerId, rowByServerId } = await listAuthorizedServers(env, auth.user.id, nowIso);

    // Map visible friend presence across active World servers
    const liveFriendMap = new Map<string, { server: WorldServerRow; live: LiveServerStatus; entry: LiveParticipantEntry }>();
    for (const [serverId, live] of liveByServerId) {
      const row = rowByServerId.get(serverId);
      if (!row) continue;
      for (const p of live.participants) {
        if (friendIds.has(p.userId) && p.visibility !== 'invisible') {
          liveFriendMap.set(p.userId, { server: row, live, entry: p });
        }
      }
    }

    const friends: WorldFriendSummary[] = [];
    if (friendIds.size > 0) {
      const placeholders = Array.from(friendIds).map(() => '?').join(',');
      const userRows = await env.DB
        .prepare(`SELECT id, username, display_name, deactivated_at FROM users WHERE id IN (${placeholders})`)
        .bind(...Array.from(friendIds))
        .all<{ id: string; username: string; display_name: string; deactivated_at: string | null }>();

      for (const u of userRows.results) {
        if (u.deactivated_at) continue;
        const found = liveFriendMap.get(u.id);
        if (!found) {
          friends.push({
            userId: u.id,
            username: u.username,
            displayName: u.display_name || u.username,
            online: false,
            inWorld: false,
            serverId: null,
            serverName: null,
            districtId: null,
            roomId: null,
            joinable: false,
            unavailableReason: 'Offline or invisible',
          });
          continue;
        }
        const isFull = found.live.uniquePlayerCount >= found.live.maxPlayers;
        const accepting = Boolean(found.server.accepting_players) && found.server.status === 'active';
        friends.push({
          userId: u.id,
          username: u.username,
          displayName: u.display_name || u.username,
          online: true,
          inWorld: found.entry.inWorld !== false,
          serverId: found.server.server_id,
          serverName: found.server.name,
          districtId: found.entry.districtId,
          roomId: found.entry.roomId,
          joinable: accepting && !isFull,
          unavailableReason: !accepting ? 'Server not accepting new players' : isFull ? 'Server is full (25/25)' : null,
        });
      }
    }

    const incomingRows = await env.DB
      .prepare(
        `SELECT i.*, uf.username AS from_username, uf.display_name AS from_display_name, s.name AS server_name
         FROM world_server_invitations i
         JOIN users uf ON uf.id = i.from_user_id
         JOIN world_servers s ON s.server_id = i.server_id
         WHERE i.to_user_id = ? AND i.status = 'pending' AND i.expires_at > ?
         ORDER BY i.created_at DESC
         LIMIT 25`,
      )
      .bind(auth.user.id, nowIso)
      .all<WorldInvitationRow>();

    const outgoingRows = await env.DB
      .prepare(
        `SELECT i.*, ut.username AS to_username, ut.display_name AS to_display_name, s.name AS server_name
         FROM world_server_invitations i
         JOIN users ut ON ut.id = i.to_user_id
         JOIN world_servers s ON s.server_id = i.server_id
         WHERE i.from_user_id = ? AND i.status = 'pending' AND i.expires_at > ?
         ORDER BY i.created_at DESC
         LIMIT 25`,
      )
      .bind(auth.user.id, nowIso)
      .all<WorldInvitationRow>();

    const toInvite = (r: WorldInvitationRow): WorldInvitationRecord => ({
      id: r.id,
      fromUserId: r.from_user_id,
      fromUsername: r.from_username ?? '',
      fromDisplayName: r.from_display_name ?? auth.user!.display_name,
      toUserId: r.to_user_id,
      ...(r.to_username ? { toUsername: r.to_username } : {}),
      ...(r.to_display_name ? { toDisplayName: r.to_display_name } : {}),
      serverId: r.server_id,
      serverName: r.server_name ?? r.server_id,
      roomScope: r.room_scope,
      roomLabel: r.room_label,
      route: r.route,
      status: r.status,
      expiresAt: r.expires_at,
      respondedAt: r.responded_at,
      createdAt: r.created_at,
    });

    friends.sort((a, b) => Number(b.online) - Number(a.online) || a.displayName.localeCompare(b.displayName));

    return jsonResponse(
      {
        available: true,
        friends,
        incomingInvitations: incomingRows.results.map(toInvite),
        outgoingInvitations: outgoingRows.results.map(toInvite),
      } satisfies WorldFriendsResponse,
      200,
      request,
      env,
      { noStore: true },
    );
  }

  // 9. POST /api/world/friends/join — authorize & reserve slot in friend's current World server
  if (pathname === `${WORLD_FRIENDS_API_BASE}/join` && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (!isRealtimeConfigured(env)) {
      return jsonResponse({ error: 'World multiplayer is not configured.', code: 'REALTIME_UNCONFIGURED' }, 503, request, env, { noStore: true });
    }
    const body = (await request.json().catch(() => ({}))) as { friendUserId?: string; fromServerId?: string };
    const friendUserId = typeof body?.friendUserId === 'string' ? body.friendUserId.trim() : '';
    if (!friendUserId || friendUserId === auth.user.id) {
      return jsonResponse({ error: 'Invalid friend user ID.', code: 'INVALID_FRIEND' }, 400, request, env, { noStore: true });
    }

    const friendIds = await getAcceptedFriendIds(env, auth.user.id);
    if (!friendIds.has(friendUserId)) {
      return jsonResponse({ error: 'You can only join accepted friends.', code: 'NOT_FRIENDS' }, 403, request, env, { noStore: true });
    }

    const { liveByServerId, rowByServerId } = await listAuthorizedServers(env, auth.user.id, nowIso);
    let match: { server: WorldServerRow; entry: LiveParticipantEntry } | null = null;
    for (const [serverId, live] of liveByServerId) {
      const row = rowByServerId.get(serverId);
      if (!row) continue;
      const entry = live.participants.find((p) => p.userId === friendUserId && p.visibility !== 'invisible');
      if (entry) {
        match = { server: row, entry };
        break;
      }
    }

    if (!match) {
      return jsonResponse(
        { error: 'Your friend is offline, invisible, or in a private server you cannot access.', code: 'FRIEND_UNREACHABLE' },
        404,
        request,
        env,
        { noStore: true },
      );
    }

    const fromServerId = isValidWorldServerId(body?.fromServerId) ? body.fromServerId.trim() : null;
    const reservation = await reserveSlotOnServer(
      env,
      auth.user.id,
      match.server,
      fromServerId ? 'transfer' : 'join',
      fromServerId,
      nowMs,
    );
    if (!reservation.ok) {
      return jsonResponse(reservation.payload, reservation.status, request, env, { noStore: true });
    }

    return jsonResponse(
      {
        ok: true,
        serverId: match.server.server_id,
        serverName: match.server.name,
        reservationId: reservation.reservationId,
        expiresAt: reservation.expiresAt,
        currentPlayers: reservation.currentPlayers,
        maxPlayers: reservation.maxPlayers,
        targetDistrictId: match.entry.districtId,
        targetRoomId: match.entry.roomId,
      },
      200,
      request,
      env,
      { noStore: true },
    );
  }

  // 10. POST /api/world/invitations — invite an accepted friend to a World server
  if (pathname === WORLD_INVITATIONS_API_BASE && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = (await request.json().catch(() => ({}))) as {
      targetUserId?: string;
      serverId?: string;
      roomScope?: string;
      roomLabel?: string;
      route?: string;
    };
    const targetUserId = typeof body?.targetUserId === 'string' ? body.targetUserId.trim() : '';
    const serverId = typeof body?.serverId === 'string' ? body.serverId.trim() : '';
    if (!targetUserId || targetUserId === auth.user.id) {
      return jsonResponse({ error: 'Invalid invitation recipient.', code: 'INVALID_TARGET' }, 400, request, env, { noStore: true });
    }
    if (!isValidWorldServerId(serverId)) {
      return jsonResponse({ error: 'Invalid World server ID.', code: 'INVALID_SERVER_ID' }, 400, request, env, { noStore: true });
    }
    if (await areUsersBlocked(env, auth.user.id, targetUserId)) {
      return jsonResponse({ error: 'Cannot invite this user.', code: 'INVITE_BLOCKED' }, 403, request, env, { noStore: true });
    }

    const friendIds = await getAcceptedFriendIds(env, auth.user.id);
    if (!friendIds.has(targetUserId)) {
      return jsonResponse({ error: 'You can only invite accepted friends to your World server.', code: 'NOT_FRIENDS' }, 403, request, env, { noStore: true });
    }

    await ensureDirectoryBootstrapped(env, nowIso);
    const serverRow = await env.DB
      .prepare('SELECT * FROM world_servers WHERE server_id = ? LIMIT 1')
      .bind(serverId)
      .first<WorldServerRow>();
    if (!serverRow || serverRow.status !== 'active') {
      return jsonResponse({ error: 'World server not found.', code: 'SERVER_NOT_FOUND' }, 404, request, env, { noStore: true });
    }
    if (!(await canUserAccessWorldServer(env, auth.user.id, serverRow, nowIso))) {
      return jsonResponse({ error: 'You do not have permission to invite players to this server.', code: 'SERVER_FORBIDDEN' }, 403, request, env, { noStore: true });
    }

    const live = await fetchLiveServerStatus(env, serverRow);
    if (live.uniquePlayerCount >= live.maxPlayers) {
      const alternatives = await buildAlternatives(env, auth.user.id, serverId, nowIso);
      return jsonResponse(
        {
          error: `${serverRow.name} is full (${live.uniquePlayerCount}/${live.maxPlayers} players).`,
          code: 'SERVER_FULL',
          serverId,
          currentPlayers: live.uniquePlayerCount,
          maxPlayers: live.maxPlayers,
          alternatives,
        } satisfies WorldServerFullErrorPayload,
        409,
        request,
        env,
        { noStore: true },
      );
    }

    const inviteId = `winv_${crypto.randomUUID().replace(/-/g, '')}`;
    const roomScope = isValidRoomScope(body?.roomScope) ? body.roomScope : 'public:central-nexus';
    const roomLabel = sanitizeRealtimeText(body?.roomLabel, 80) || 'NOCTURNE World';
    const route = isSafeInternalRoute(body?.route);
    const expiresAt = new Date(nowMs + WORLD_INVITATION_TTL_SECONDS * 1000).toISOString();

    await env.DB
      .prepare(
        `INSERT INTO world_server_invitations
           (id, from_user_id, to_user_id, server_id, room_scope, room_label, route, status, expires_at, responded_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, NULL, ?)`,
      )
      .bind(inviteId, auth.user.id, targetUserId, serverId, roomScope, roomLabel, route, expiresAt, nowIso)
      .run();

    const record: WorldInvitationRecord = {
      id: inviteId,
      fromUserId: auth.user.id,
      fromUsername: auth.user.username,
      fromDisplayName: auth.user.display_name || auth.user.username,
      toUserId: targetUserId,
      serverId,
      serverName: serverRow.name,
      roomScope,
      roomLabel,
      route,
      status: 'pending',
      expiresAt,
      respondedAt: null,
      createdAt: nowIso,
    };

    return jsonResponse({ ok: true, invitation: record }, 201, request, env, { noStore: true });
  }

  // 11. POST /api/world/invitations/:id/accept
  const acceptMatch = pathname.match(/^\/api\/world\/invitations\/([^/]+)\/accept$/);
  if (acceptMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const inviteId = decodeURIComponent(acceptMatch[1]!);

    const inv = await env.DB
      .prepare('SELECT * FROM world_server_invitations WHERE id = ? LIMIT 1')
      .bind(inviteId)
      .first<WorldInvitationRow>();
    if (!inv || inv.to_user_id !== auth.user.id) {
      return jsonResponse({ error: 'Invitation not found.', code: 'INVITE_NOT_FOUND' }, 404, request, env, { noStore: true });
    }
    if (inv.status !== 'pending') {
      return jsonResponse({ error: 'This invitation has already been used or closed.', code: 'INVITE_ALREADY_USED' }, 409, request, env, { noStore: true });
    }
    if (inv.expires_at <= nowIso) {
      await env.DB
        .prepare("UPDATE world_server_invitations SET status = 'expired' WHERE id = ? AND status = 'pending'")
        .bind(inviteId)
        .run();
      return jsonResponse({ error: 'This invitation has expired.', code: 'INVITE_EXPIRED' }, 410, request, env, { noStore: true });
    }
    if (await areUsersBlocked(env, auth.user.id, inv.from_user_id)) {
      return jsonResponse({ error: 'This invitation is no longer valid.', code: 'INVITE_BLOCKED' }, 403, request, env, { noStore: true });
    }

    const serverRow = await env.DB
      .prepare('SELECT * FROM world_servers WHERE server_id = ? LIMIT 1')
      .bind(inv.server_id)
      .first<WorldServerRow>();
    if (!serverRow || serverRow.status !== 'active') {
      return jsonResponse({ error: 'Target World server is no longer available.', code: 'SERVER_NOT_FOUND' }, 404, request, env, { noStore: true });
    }

    // Reserve slot BEFORE consuming invitation so if target is full, player stays safe and gets alternatives
    const body = (await request.json().catch(() => ({}))) as { fromServerId?: string };
    const fromServerId = isValidWorldServerId(body?.fromServerId) ? body.fromServerId.trim() : null;
    const reservation = await reserveSlotOnServer(
      env,
      auth.user.id,
      serverRow,
      fromServerId ? 'transfer' : 'join',
      fromServerId,
      nowMs,
    );
    if (!reservation.ok) {
      return jsonResponse(reservation.payload, reservation.status, request, env, { noStore: true });
    }

    // Atomically mark invitation accepted (blocks replay attacks)
    const acceptUpdate = await env.DB
      .prepare(
        "UPDATE world_server_invitations SET status = 'accepted', responded_at = ? WHERE id = ? AND to_user_id = ? AND status = 'pending' AND expires_at > ?",
      )
      .bind(nowIso, inviteId, auth.user.id, nowIso)
      .run();
    const changes = Number((acceptUpdate.meta as { changes?: number } | undefined)?.changes ?? 0);
    if (changes !== 1) {
      await releaseReservation(env, reservation.reservationId, serverRow.server_id, auth.user.id, nowIso);
      return jsonResponse({ error: 'This invitation was already accepted or expired.', code: 'INVITE_ALREADY_USED' }, 409, request, env, { noStore: true });
    }

    return jsonResponse(
      {
        ok: true,
        serverId: serverRow.server_id,
        serverName: serverRow.name,
        reservationId: reservation.reservationId,
        expiresAt: reservation.expiresAt,
        currentPlayers: reservation.currentPlayers,
        maxPlayers: reservation.maxPlayers,
        roomScope: inv.room_scope,
        route: inv.route,
      },
      200,
      request,
      env,
      { noStore: true },
    );
  }

  // 12. POST /api/world/invitations/:id/decline
  const declineMatch = pathname.match(/^\/api\/world\/invitations\/([^/]+)\/decline$/);
  if (declineMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const inviteId = decodeURIComponent(declineMatch[1]!);

    const update = await env.DB
      .prepare(
        "UPDATE world_server_invitations SET status = 'declined', responded_at = ? WHERE id = ? AND to_user_id = ? AND status = 'pending'",
      )
      .bind(nowIso, inviteId, auth.user.id)
      .run();
    const changes = Number((update.meta as { changes?: number } | undefined)?.changes ?? 0);
    if (changes !== 1) {
      return jsonResponse({ error: 'Invitation not found or already closed.', code: 'INVITE_NOT_FOUND' }, 404, request, env, { noStore: true });
    }
    return jsonResponse({ ok: true, status: 'declined' }, 200, request, env, { noStore: true });
  }

  return jsonResponse({ error: 'World server endpoint not found.' }, 404, request, env, { noStore: true });
}
