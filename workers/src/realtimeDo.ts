/**
 * NOCTURNE Phase 4 — Cloudflare Durable Object Realtime Hub (WebSocket Hibernation API).
 *
 * Topology:
 *   Single SQLite-backed Durable Object class (`NocturneRealtimeHubDO`), addressed
 *   by `env.REALTIME_DO.idFromName('nocturne:global')`.
 *
 * Why this topology:
 *   - Supports cross-room invites, deduplicated global multi-tab presence, atomic
 *     per-user connection caps (`MAX_CONNECTIONS_PER_USER`), and instant session/
 *     membership revocation across every room using Hibernation API tags
 *     (`user:<id>`, `session:<hash>`).
 *   - Room chat history is strictly bounded to `MAX_ROOM_HISTORY` (40) messages
 *     per room and at most `MAX_TRACKED_ROOMS` (200) rooms in DO storage.
 *   - Scaling note: if concurrent sockets exceed a single DO's throughput ceiling,
 *     split room chat/events into `room:<roomScope>` DOs behind `workers/src/realtime.ts`
 *     without changing the client protocol.
 *
 * Hibernation safety:
 *   - Uses `ctx.acceptWebSocket(server, tags)` and stores per-socket state inside
 *     `ws.serializeAttachment(...)` / `ws.deserializeAttachment()` so active
 *     membership, position, visibility, and rate-limit windows survive eviction.
 *   - Uses `alarm()` to prune stale presence past `PRESENCE_TTL_MS`.
 */

import { AVATAR_COAT_PALETTE } from '../../src/lib/nocturnePersonalization.ts';
import {
  BoundedTtlCache,
  CHAT_RATE_LIMIT_MAX_PER_WINDOW,
  CHAT_RATE_LIMIT_MS,
  CHAT_RATE_WINDOW_MS,
  MAX_CONNECTIONS_PER_USER,
  MAX_RATE_LIMIT_BUCKETS,
  MAX_ROOM_HISTORY,
  MOVE_RATE_LIMIT_MS,
  PERMISSION_CACHE_MAX_ENTRIES,
  PERMISSION_CACHE_TTL_MS,
  PRESENCE_TTL_MS,
  ROOM_CHAT_MAX_PER_WINDOW,
  SESSION_RECHECK_INTERVAL_MS,
  checkSlidingWindowRateLimit,
  extractProjectSlugFromScope,
  formatCompactPositionUpdate,
  isEquivalentMovePose,
  isPresenceFresh,
  isPublicRoomScope,
  isValidRoomScope,
  isWithinSpatialInterest,
  parseAndValidateClientMessage,
  pruneRateLimitBuckets,
  sanitizeRealtimeText,
  validateMovementPlausibility,
  type MoveSampleLike,
  type RemoteParticipant,
  type RoomChatMessage,
  type ServerRealtimeMessage,
  type WorkspaceRealtimeEvent,
} from '../../src/lib/nocturneRealtime.ts';
import type {
  D1Database,
  DurableObjectStateLike,
  Env,
  HibernatableWebSocketLike,
} from './types.ts';

export const GLOBAL_REALTIME_DO_NAME = 'nocturne:global';
const MAX_TRACKED_ROOMS = 200;
const ROOM_INDEX_KEY = 'rooms:index';
const ROOM_HISTORY_PREFIX = 'history:';
const WS_OPEN_STATE = 1;
const PRESENCE_VISIBILITY_CONCURRENCY = 8;

/** Bound D1-backed authorization fan-out while avoiding serial visibility checks. */
async function forEachConcurrent<T>(
  items: readonly T[],
  callback: (item: T) => Promise<void>,
): Promise<void> {
  const workerCount = Math.min(PRESENCE_VISIBILITY_CONCURRENCY, items.length);
  if (workerCount === 0) return;

  let nextIndex = 0;
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const index = nextIndex++;
        if (index >= items.length) return;
        await callback(items[index]!);
      }
    }),
  );
}

export interface RealtimeSocketAttachment {
  userId: string;
  username: string;
  displayName: string;
  platformRole: 'user' | 'moderator' | 'admin';
  sessionTokenHash: string;
  serverId?: string | null;
  connectedAt: number;
  lastMoveMs: number;
  lastChatMs: number;
  lastSessionVerifiedMs?: number;
  chatTimestamps: number[];
  participant: RemoteParticipant;
}

interface SlotReservation {
  reservationId: string;
  userId: string;
  expiresAtMs: number;
}

export interface RealtimeDoOptions {
  createWebSocketPair?: () => { client: HibernatableWebSocketLike; server: HibernatableWebSocketLike };
  createUpgradeResponse?: (client: HibernatableWebSocketLike) => Response;
  now?: () => number;
  randomId?: () => string;
}

function defaultCreateWebSocketPair(): { client: HibernatableWebSocketLike; server: HibernatableWebSocketLike } {
  const PairCtor = (globalThis as unknown as {
    WebSocketPair?: new () => { 0: HibernatableWebSocketLike; 1: HibernatableWebSocketLike };
  }).WebSocketPair;
  if (!PairCtor) {
    throw new Error('WebSocketPair is not available in this runtime.');
  }
  const pair = new PairCtor();
  return { client: pair[0], server: pair[1] };
}

function defaultCreateUpgradeResponse(client: HibernatableWebSocketLike): Response {
  const init = { status: 101, webSocket: client } as unknown as ResponseInit;
  return new Response(null, init);
}

function isAttachment(value: unknown): value is RealtimeSocketAttachment {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.userId === 'string' &&
    typeof v.sessionTokenHash === 'string' &&
    Boolean(v.participant && typeof v.participant === 'object')
  );
}

function safeSendRaw(ws: HibernatableWebSocketLike, payload: string): boolean {
  if (typeof ws.readyState === 'number' && ws.readyState !== WS_OPEN_STATE) {
    return false;
  }
  try {
    ws.send(payload);
    return true;
  } catch {
    return false;
  }
}

function safeSend(ws: HibernatableWebSocketLike, msg: ServerRealtimeMessage): boolean {
  if (typeof ws.readyState === 'number' && ws.readyState !== WS_OPEN_STATE) {
    return false;
  }
  try {
    ws.send(JSON.stringify(msg));
    return true;
  } catch {
    return false;
  }
}

function sharedProjectPairKey(userA: string, userB: string): string {
  return userA < userB ? `${userA}\0${userB}` : `${userB}\0${userA}`;
}

function safeClose(ws: HibernatableWebSocketLike, code: number, reason: string): void {
  try {
    ws.close(code, reason.slice(0, 120));
  } catch {
    // Socket may already be closed during eviction/disconnect
  }
}

async function isSessionStillActive(
  db: D1Database,
  userId: string,
  sessionTokenHash: string,
  nowIso: string,
): Promise<{ active: boolean; platformRole?: 'user' | 'moderator' | 'admin' }> {
  const row = await db
    .prepare(
      `SELECT u.platform_role, u.deactivated_at, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.user_id = ? AND s.token_hash = ?
       LIMIT 1`,
    )
    .bind(userId, sessionTokenHash)
    .first<{
      platform_role: 'user' | 'moderator' | 'admin';
      deactivated_at: string | null;
      expires_at: string;
    }>();

  if (!row) return { active: false };
  if (row.deactivated_at) return { active: false };
  if (!row.expires_at || row.expires_at <= nowIso) return { active: false };
  return { active: true, platformRole: row.platform_role };
}

async function canUserAccessRoom(
  db: D1Database,
  userId: string,
  platformRole: 'user' | 'moderator' | 'admin',
  roomScope: string,
): Promise<{ allowed: boolean; reason?: string }> {
  if (!isValidRoomScope(roomScope)) {
    return { allowed: false, reason: 'Invalid room scope.' };
  }
  if (isPublicRoomScope(roomScope)) {
    return { allowed: true };
  }
  const slug = extractProjectSlugFromScope(roomScope);
  if (!slug) return { allowed: false, reason: 'Invalid project room.' };

  const project = await db
    .prepare('SELECT id, owner_id FROM projects WHERE slug = ? LIMIT 1')
    .bind(slug)
    .first<{ id: string; owner_id: string }>();

  if (!project) return { allowed: false, reason: 'Project room not found.' };
  if (platformRole === 'admin' || project.owner_id === userId) {
    return { allowed: true };
  }

  const membership = await db
    .prepare(
      `SELECT membership_status FROM project_members
       WHERE project_id = ? AND user_id = ?
       LIMIT 1`,
    )
    .bind(project.id, userId)
    .first<{ membership_status: string }>();

  if (membership && membership.membership_status === 'active') {
    return { allowed: true };
  }
  return { allowed: false, reason: 'Active project membership is required to join this studio room.' };
}

async function doUsersShareProject(db: D1Database, userA: string, userB: string): Promise<boolean> {
  if (userA === userB) return true;
  const row = await db
    .prepare(
      `SELECT p.id
       FROM projects p
       WHERE (
         p.owner_id = ? OR EXISTS (
           SELECT 1 FROM project_members m
           WHERE m.project_id = p.id AND m.user_id = ? AND m.membership_status = 'active'
         )
       ) AND (
         p.owner_id = ? OR EXISTS (
           SELECT 1 FROM project_members m
           WHERE m.project_id = p.id AND m.user_id = ? AND m.membership_status = 'active'
         )
       )
       LIMIT 1`,
    )
    .bind(userA, userA, userB, userB)
    .first<{ id: string }>();
  return Boolean(row);
}

/**
 * Runtime-agnostic Durable Object hub class.
 * Exported as `NocturneRealtimeHubDO` for Cloudflare Workers and directly
 * instantiable in Node.js unit tests with an in-memory DurableObjectState.
 */
export class NocturneRealtimeHubDO {
  private readonly ctx: DurableObjectStateLike;
  private readonly env: Env;
  private readonly createPair: () => { client: HibernatableWebSocketLike; server: HibernatableWebSocketLike };
  private readonly createUpgradeResponse: (client: HibernatableWebSocketLike) => Response;
  private readonly now: () => number;
  private readonly makeId: () => string;
  private readonly roomChatWindows = new Map<string, number[]>();
  private readonly roomAccessCache = new BoundedTtlCache<{ allowed: boolean; reason?: string }>(
    PERMISSION_CACHE_TTL_MS,
    PERMISSION_CACHE_MAX_ENTRIES,
  );
  private readonly sharedProjectCache = new BoundedTtlCache<boolean>(
    PERMISSION_CACHE_TTL_MS,
    PERMISSION_CACHE_MAX_ENTRIES,
  );
  private readonly sessionCheckCache = new BoundedTtlCache<{
    active: boolean;
    platformRole?: 'user' | 'moderator' | 'admin';
  }>(SESSION_RECHECK_INTERVAL_MS, PERMISSION_CACHE_MAX_ENTRIES);
  /** Synchronous in-memory admission reservations for strict atomic 25-player World server capping. */
  private readonly reservations = new Map<string, SlotReservation>();
  private configuredServerId: string | null = null;
  private configuredMaxPlayers: number | null = null;

  constructor(ctx: DurableObjectStateLike, env: Env, options?: RealtimeDoOptions) {
    this.ctx = ctx;
    this.env = env;
    this.createPair = options?.createWebSocketPair ?? defaultCreateWebSocketPair;
    this.createUpgradeResponse = options?.createUpgradeResponse ?? defaultCreateUpgradeResponse;
    this.now = options?.now ?? (() => Date.now());
    this.makeId = options?.randomId ?? (() => crypto.randomUUID());
  }

  private async checkRoomAccessCached(
    userId: string,
    platformRole: 'user' | 'moderator' | 'admin',
    roomScope: string,
    nowMs: number,
    options?: { bypassCache?: boolean },
  ): Promise<{ allowed: boolean; reason?: string }> {
    if (!isValidRoomScope(roomScope)) {
      return { allowed: false, reason: 'Invalid room scope.' };
    }
    if (isPublicRoomScope(roomScope)) {
      return { allowed: true };
    }
    const cacheKey = `${userId}\0${platformRole}\0${roomScope}`;
    if (!options?.bypassCache) {
      const cached = this.roomAccessCache.get(cacheKey, nowMs);
      if (cached !== undefined) return cached;
    }
    const result = await canUserAccessRoom(this.env.DB, userId, platformRole, roomScope);
    this.roomAccessCache.set(cacheKey, result, nowMs);
    return result;
  }

  private async checkSharedProjectCached(userA: string, userB: string, nowMs: number): Promise<boolean> {
    if (userA === userB) return true;
    const cacheKey = sharedProjectPairKey(userA, userB);
    const cached = this.sharedProjectCache.get(cacheKey, nowMs);
    if (cached !== undefined) return cached;
    const shared = await doUsersShareProject(this.env.DB, userA, userB);
    this.sharedProjectCache.set(cacheKey, shared, nowMs);
    return shared;
  }

  private async checkSessionActiveCached(
    userId: string,
    sessionTokenHash: string,
    nowMs: number,
    nowIso: string,
    options?: { bypassCache?: boolean },
  ): Promise<{ active: boolean; platformRole?: 'user' | 'moderator' | 'admin' }> {
    const cacheKey = `${userId}\0${sessionTokenHash}`;
    if (!options?.bypassCache) {
      const cached = this.sessionCheckCache.get(cacheKey, nowMs);
      if (cached !== undefined) return cached;
    }
    const result = await isSessionStillActive(this.env.DB, userId, sessionTokenHash, nowIso);
    if (result.active) {
      this.sessionCheckCache.set(cacheKey, result, nowMs);
    } else {
      this.sessionCheckCache.delete(cacheKey);
      this.invalidateUserCaches(userId);
    }
    return result;
  }

  private invalidateSessionCache(sessionTokenHash: string): void {
    const suffix = `\0${sessionTokenHash}`;
    this.sessionCheckCache.deleteMatching((key) => key.endsWith(suffix));
  }

  private invalidateUserCaches(userId: string): void {
    const prefix = `${userId}\0`;
    const suffix = `\0${userId}`;
    this.roomAccessCache.deleteMatching((key) => key.startsWith(prefix));
    this.sharedProjectCache.deleteMatching((key) => key.startsWith(prefix) || key.endsWith(suffix));
    this.sessionCheckCache.deleteMatching((key) => key.startsWith(prefix));
  }

  private invalidateMembershipCaches(userId: string, roomScope: string): void {
    const scopeSuffix = `\0${roomScope}`;
    const userPrefix = `${userId}\0`;
    const userSuffix = `\0${userId}`;
    this.roomAccessCache.deleteMatching((key) => key.startsWith(userPrefix) || key.endsWith(scopeSuffix));
    this.sharedProjectCache.deleteMatching((key) => key.startsWith(userPrefix) || key.endsWith(userSuffix));
  }

  private hasNewerInvisibleSocket(userId: string, nowMs: number, referenceUpdatedAt: number): boolean {
    for (const ws of this.ctx.getWebSockets(`user:${userId}`)) {
      const att = this.readAttachment(ws);
      if (!att || !isPresenceFresh(att.participant.updatedAt, nowMs)) continue;
      if (att.participant.visibility === 'invisible' && att.participant.updatedAt > referenceUpdatedAt) {
        return true;
      }
    }
    return false;
  }

  private readAttachment(ws: HibernatableWebSocketLike): RealtimeSocketAttachment | null {
    try {
      const raw = ws.deserializeAttachment();
      return isAttachment(raw) ? raw : null;
    } catch {
      return null;
    }
  }

  private writeAttachment(ws: HibernatableWebSocketLike, att: RealtimeSocketAttachment): void {
    ws.serializeAttachment(att);
  }

  private async ensureAlarm(): Promise<void> {
    const existing = await this.ctx.storage.getAlarm();
    const target = this.now() + PRESENCE_TTL_MS;
    if (existing === null || existing > target) {
      await this.ctx.storage.setAlarm(target);
    }
  }

  private async loadRoomHistory(roomScope: string): Promise<RoomChatMessage[]> {
    const list = await this.ctx.storage.get<RoomChatMessage[]>(`${ROOM_HISTORY_PREFIX}${roomScope}`);
    return Array.isArray(list) ? list.slice(-MAX_ROOM_HISTORY) : [];
  }

  private async appendRoomHistory(roomScope: string, message: RoomChatMessage): Promise<void> {
    const current = await this.loadRoomHistory(roomScope);
    const next = [...current, message].slice(-MAX_ROOM_HISTORY);
    await this.ctx.storage.put(`${ROOM_HISTORY_PREFIX}${roomScope}`, next);

    const index = (await this.ctx.storage.get<string[]>(ROOM_INDEX_KEY)) ?? [];
    const deduped = index.filter((item) => item !== roomScope);
    deduped.push(roomScope);
    while (deduped.length > MAX_TRACKED_ROOMS) {
      const evicted = deduped.shift();
      if (evicted) {
        await this.ctx.storage.delete(`${ROOM_HISTORY_PREFIX}${evicted}`);
      }
    }
    await this.ctx.storage.put(ROOM_INDEX_KEY, deduped);
  }

  private async canViewerSeeParticipant(
    viewer: RealtimeSocketAttachment,
    target: RemoteParticipant,
    nowMs: number,
  ): Promise<boolean> {
    if (!isPresenceFresh(target.updatedAt, nowMs)) return false;
    if (viewer.userId === target.userId) return true;
    if (target.visibility === 'invisible') return false;
    if (target.visibility === 'team') {
      const shared = await this.checkSharedProjectCached(viewer.userId, target.userId, nowMs);
      if (!shared) return false;
    }
    if (target.inWorld === false && isPublicRoomScope(target.roomScope)) return false;
    if (!isPublicRoomScope(target.roomScope)) {
      const access = await this.checkRoomAccessCached(viewer.userId, viewer.platformRole, target.roomScope, nowMs);
      if (!access.allowed) return false;
    }
    return true;
  }

  private async buildSnapshotFor(viewer: RealtimeSocketAttachment, nowMs: number): Promise<RemoteParticipant[]> {
    // Resolve the newest fresh attachment first. Filtering for visibility only
    // afterwards prevents an older visible socket from surviving a newer
    // invisible/private snapshot for the same user.
    const latestByUserId = new Map<string, RemoteParticipant>();
    for (const ws of this.ctx.getWebSockets()) {
      const att = this.readAttachment(ws);
      if (!att || !isPresenceFresh(att.participant.updatedAt, nowMs)) continue;
      const existing = latestByUserId.get(att.userId);
      if (existing && existing.updatedAt >= att.participant.updatedAt) continue;
      latestByUserId.set(att.userId, att.participant);
    }

    const candidates = Array.from(latestByUserId.values());
    const visibleUserIds = new Set<string>();
    await forEachConcurrent(candidates, async (participant) => {
      if (await this.canViewerSeeParticipant(viewer, participant, nowMs)) {
        visibleUserIds.add(participant.userId);
      }
    });

    return candidates.filter((participant) => visibleUserIds.has(participant.userId));
  }

  private collectPresenceViewerGroups(): Array<{
    viewer: RealtimeSocketAttachment;
    sockets: HibernatableWebSocketLike[];
  }> {
    const groups = new Map<string, {
      viewer: RealtimeSocketAttachment;
      sockets: HibernatableWebSocketLike[];
    }>();

    for (const socket of this.ctx.getWebSockets()) {
      const viewer = this.readAttachment(socket);
      if (!viewer) continue;
      const key = `${viewer.userId}:${viewer.platformRole}`;
      const existing = groups.get(key);
      if (existing) {
        existing.sockets.push(socket);
      } else {
        groups.set(key, { viewer, sockets: [socket] });
      }
    }

    return Array.from(groups.values());
  }

  private async broadcastPresenceUpdate(sender: RealtimeSocketAttachment, nowMs: number): Promise<void> {
    const updatePayload = JSON.stringify({
      type: 'presence:update',
      participant: sender.participant,
    } satisfies ServerRealtimeMessage);
    const leavePayload = JSON.stringify({
      type: 'presence:leave',
      userId: sender.userId,
    } satisfies ServerRealtimeMessage);

    const viewers = this.collectPresenceViewerGroups();
    await forEachConcurrent(viewers, async ({ viewer, sockets }) => {
      // A user is represented by one shared participant across all of their
      // tabs. Never echo that participant's own full update back to its owner.
      if (viewer.userId === sender.userId) return;
      const canSee = await this.canViewerSeeParticipant(viewer, sender.participant, nowMs);
      if (canSee) {
        for (const socket of sockets) {
          safeSendRaw(socket, updatePayload);
        }
      } else {
        for (const socket of sockets) {
          safeSendRaw(socket, leavePayload);
        }
      }
    });
  }

  /**
   * Position-only path keeps high-frequency movement packets free of profile metadata,
   * suppresses self-echo and invisible users, applies spatial interest filtering, and
   * serializes the compact JSON payload exactly once per broadcast.
   */
  private async broadcastPresencePosition(sender: RealtimeSocketAttachment, nowMs: number): Promise<void> {
    const participant = sender.participant;
    if (participant.visibility === 'invisible') return;
    if (this.hasNewerInvisibleSocket(sender.userId, nowMs, participant.updatedAt)) return;

    const payload = JSON.stringify(formatCompactPositionUpdate(participant));
    const viewers = this.collectPresenceViewerGroups();
    await forEachConcurrent(viewers, async ({ viewer, sockets }) => {
      // Never echo a user's own movement delta back to their own tabs.
      if (viewer.userId === sender.userId) return;
      // Spatial interest short-circuit runs before auth lookup to avoid wasted work.
      if (!isWithinSpatialInterest(viewer.participant, participant)) return;
      // Authorization remains strictly server-authoritative for every candidate viewer.
      if (!(await this.canViewerSeeParticipant(viewer, participant, nowMs))) return;
      for (const socket of sockets) {
        safeSendRaw(socket, payload);
      }
    });
  }

  private hasOtherFreshSocket(userId: string, excluding: HibernatableWebSocketLike, nowMs: number): boolean {
    for (const ws of this.ctx.getWebSockets(`user:${userId}`)) {
      if (ws === excluding) continue;
      const att = this.readAttachment(ws);
      if (att && isPresenceFresh(att.participant.updatedAt, nowMs)) {
        return true;
      }
    }
    return false;
  }

  private broadcastLeaveIfLast(userId: string, excluding: HibernatableWebSocketLike, nowMs: number): void {
    if (this.hasOtherFreshSocket(userId, excluding, nowMs)) return;
    const leavePayload = JSON.stringify({ type: 'presence:leave', userId } satisfies ServerRealtimeMessage);
    for (const peerWs of this.ctx.getWebSockets()) {
      if (peerWs === excluding) continue;
      safeSendRaw(peerWs, leavePayload);
    }
  }

  private revokeSocket(ws: HibernatableWebSocketLike, userId: string, reason: string, nowMs: number): void {
    safeSend(ws, { type: 'connection:revoked', reason });
    safeClose(ws, 4001, reason);
    this.broadcastLeaveIfLast(userId, ws, nowMs);
  }

  private pruneExpiredReservations(nowMs: number): void {
    for (const [reservationId, entry] of this.reservations) {
      if (entry.expiresAtMs <= nowMs) {
        this.reservations.delete(reservationId);
      }
    }
  }

  private collectFreshSlotState(nowMs: number): {
    uniqueUserIds: Set<string>;
    visibleUserIds: Set<string>;
    freshSockets: number;
    reservedOtherUserIds: Set<string>;
  } {
    this.pruneExpiredReservations(nowMs);
    const uniqueUserIds = new Set<string>();
    const visibleUserIds = new Set<string>();
    let freshSockets = 0;
    for (const ws of this.ctx.getWebSockets()) {
      const att = this.readAttachment(ws);
      if (!att || !isPresenceFresh(att.participant.updatedAt, nowMs)) continue;
      freshSockets += 1;
      uniqueUserIds.add(att.userId);
      if (att.participant.visibility !== 'invisible') {
        visibleUserIds.add(att.userId);
      }
    }
    const reservedOtherUserIds = new Set<string>();
    for (const entry of this.reservations.values()) {
      if (!uniqueUserIds.has(entry.userId)) {
        reservedOtherUserIds.add(entry.userId);
      }
    }
    return { uniqueUserIds, visibleUserIds, freshSockets, reservedOtherUserIds };
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname;
    const method = request.method.toUpperCase();

    if (pathname === '/internal/status' && method === 'GET') {
      const nowMs = this.now();
      const { uniqueUserIds, visibleUserIds, freshSockets, reservedOtherUserIds } =
        this.collectFreshSlotState(nowMs);
      const includeParticipants = url.searchParams.get('includeParticipants') === '1';
      let participants: Array<{
        userId: string;
        username: string;
        displayName: string;
        districtId: string;
        roomId: string;
        roomScope: string;
        visibility: string;
        inWorld: boolean;
      }> | undefined;

      if (includeParticipants) {
        const latestByUser = new Map<string, RealtimeSocketAttachment>();
        for (const ws of this.ctx.getWebSockets()) {
          const att = this.readAttachment(ws);
          if (!att || !isPresenceFresh(att.participant.updatedAt, nowMs)) continue;
          const prev = latestByUser.get(att.userId);
          if (!prev || att.participant.updatedAt >= prev.participant.updatedAt) {
            latestByUser.set(att.userId, att);
          }
        }
        participants = [];
        for (const att of latestByUser.values()) {
          if (att.participant.visibility === 'invisible') continue;
          participants.push({
            userId: att.userId,
            username: att.username,
            displayName: att.displayName,
            districtId: att.participant.districtId,
            roomId: att.participant.roomId,
            roomScope: att.participant.roomScope,
            visibility: att.participant.visibility,
            inWorld: att.participant.inWorld !== false,
          });
        }
      }

      return new Response(
        JSON.stringify({
          ok: true,
          serverId: this.configuredServerId,
          onlineCount: visibleUserIds.size,
          uniquePlayerCount: uniqueUserIds.size,
          reservedCount: reservedOtherUserIds.size,
          occupiedSlots: uniqueUserIds.size + reservedOtherUserIds.size,
          maxPlayers: this.configuredMaxPlayers,
          socketCount: freshSockets,
          ...(participants ? { participants } : {}),
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    if (pathname === '/internal/reserve' && method === 'POST') {
      const body = (await request.json().catch(() => null)) as {
        userId?: string;
        reservationId?: string;
        ttlMs?: number;
        maxPlayers?: number;
        serverId?: string;
      } | null;
      const userId = body?.userId?.trim();
      const reservationId = body?.reservationId?.trim();
      const maxPlayers =
        typeof body?.maxPlayers === 'number' && Number.isInteger(body.maxPlayers) && body.maxPlayers >= 1
          ? Math.min(25, body.maxPlayers)
          : 25;
      const ttlMs =
        typeof body?.ttlMs === 'number' && Number.isFinite(body.ttlMs)
          ? Math.max(5_000, Math.min(120_000, Math.round(body.ttlMs)))
          : 45_000;
      if (!userId || !reservationId) {
        return new Response(JSON.stringify({ error: 'Missing userId or reservationId.' }), {
          status: 400,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (body?.serverId?.trim()) {
        this.configuredServerId = body.serverId.trim();
      }
      this.configuredMaxPlayers = maxPlayers;

      // CRITICAL: synchronous check-and-reserve with zero awaits to prevent race conditions on slot #25.
      const nowMs = this.now();
      const { uniqueUserIds, reservedOtherUserIds } = this.collectFreshSlotState(nowMs);
      const alreadyAdmitted = uniqueUserIds.has(userId) || reservedOtherUserIds.has(userId);
      const occupiedSlots = uniqueUserIds.size + reservedOtherUserIds.size;

      if (!alreadyAdmitted && occupiedSlots >= maxPlayers) {
        return new Response(
          JSON.stringify({
            ok: false,
            code: 'SERVER_FULL',
            error: `This World server is full (${uniqueUserIds.size}/${maxPlayers} players).`,
            serverId: this.configuredServerId,
            currentPlayers: uniqueUserIds.size,
            occupiedSlots,
            maxPlayers,
          }),
          { status: 409, headers: { 'content-type': 'application/json' } },
        );
      }

      this.reservations.set(reservationId, {
        reservationId,
        userId,
        expiresAtMs: nowMs + ttlMs,
      });

      const nextOccupied = alreadyAdmitted ? occupiedSlots : occupiedSlots + 1;
      return new Response(
        JSON.stringify({
          ok: true,
          reservationId,
          serverId: this.configuredServerId,
          currentPlayers: uniqueUserIds.size,
          occupiedSlots: nextOccupied,
          maxPlayers,
          expiresAtMs: nowMs + ttlMs,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    if (pathname === '/internal/release' && method === 'POST') {
      const body = (await request.json().catch(() => null)) as {
        reservationId?: string;
        userId?: string;
      } | null;
      const reservationId = body?.reservationId?.trim();
      let released = 0;
      if (reservationId && this.reservations.delete(reservationId)) {
        released += 1;
      }
      const userId = body?.userId?.trim();
      if (userId) {
        for (const [id, entry] of this.reservations) {
          if (entry.userId === userId) {
            this.reservations.delete(id);
            released += 1;
          }
        }
      }
      return new Response(JSON.stringify({ ok: true, released }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    if (pathname === '/internal/evict-user' && method === 'POST') {
      const body = (await request.json().catch(() => null)) as { userId?: string; reason?: string } | null;
      const userId = body?.userId?.trim();
      if (!userId) {
        return new Response(JSON.stringify({ error: 'Missing userId.' }), { status: 400 });
      }
      const reason = body?.reason?.trim() || 'Transferred to another World server.';
      const nowMs = this.now();
      for (const [id, entry] of this.reservations) {
        if (entry.userId === userId) this.reservations.delete(id);
      }
      let closed = 0;
      for (const ws of this.ctx.getWebSockets(`user:${userId}`)) {
        safeSend(ws, { type: 'connection:revoked', reason });
        safeClose(ws, 4002, reason);
        this.broadcastLeaveIfLast(userId, ws, nowMs);
        closed += 1;
      }
      return new Response(JSON.stringify({ ok: true, closed }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    if (pathname === '/internal/connect' && method === 'GET') {
      const userId = request.headers.get('x-rt-user-id')?.trim();
      const username = sanitizeRealtimeText(request.headers.get('x-rt-username') ?? '', 64);
      const displayName = sanitizeRealtimeText(request.headers.get('x-rt-display-name') ?? '', 80) || username;
      const roleHeader = request.headers.get('x-rt-platform-role');
      const platformRole: 'user' | 'moderator' | 'admin' =
        roleHeader === 'admin' || roleHeader === 'moderator' ? roleHeader : 'user';
      const sessionTokenHash = request.headers.get('x-rt-session-hash')?.trim();
      const serverIdHeader = request.headers.get('x-rt-server-id')?.trim() || null;
      const reservationIdHeader = request.headers.get('x-rt-reservation-id')?.trim() || null;
      const maxPlayersHeader = request.headers.get('x-rt-max-players');
      const parsedMaxPlayers = maxPlayersHeader ? Number(maxPlayersHeader) : null;
      const maxPlayers =
        parsedMaxPlayers !== null && Number.isInteger(parsedMaxPlayers) && parsedMaxPlayers >= 1
          ? Math.min(25, parsedMaxPlayers)
          : null;

      if (!userId || !username || !sessionTokenHash) {
        return new Response(JSON.stringify({ error: 'Missing verified realtime identity headers.' }), {
          status: 400,
          headers: { 'content-type': 'application/json' },
        });
      }

      if (serverIdHeader) {
        this.configuredServerId = serverIdHeader;
      }
      if (maxPlayers !== null) {
        this.configuredMaxPlayers = maxPlayers;
      }

      const nowMs = this.now();
      this.pruneExpiredReservations(nowMs);

      // Count only fresh active sockets; evict stale sockets belonging to this user first
      let activeForUser = 0;
      for (const existingWs of this.ctx.getWebSockets(`user:${userId}`)) {
        const existingAtt = this.readAttachment(existingWs);
        if (!existingAtt || !isPresenceFresh(existingAtt.participant.updatedAt, nowMs)) {
          safeClose(existingWs, 1000, 'Presence expired');
          continue;
        }
        activeForUser += 1;
      }

      if (activeForUser >= MAX_CONNECTIONS_PER_USER) {
        return new Response(
          JSON.stringify({
            error: `Too many active realtime connections (max ${MAX_CONNECTIONS_PER_USER} per user).`,
            code: 'MAX_CONNECTIONS_PER_USER',
          }),
          { status: 429, headers: { 'content-type': 'application/json' } },
        );
      }

      // Enforce strict unique-player cap for World server instances (synchronous, zero awaits).
      const effectiveMaxPlayers = serverIdHeader ? (maxPlayers ?? 25) : null;
      if (effectiveMaxPlayers !== null) {
        const { uniqueUserIds, reservedOtherUserIds } = this.collectFreshSlotState(nowMs);
        const hasValidReservation = Boolean(
          reservationIdHeader &&
            this.reservations.get(reservationIdHeader)?.userId === userId,
        );
        const alreadyHasSlot = uniqueUserIds.has(userId) || hasValidReservation || reservedOtherUserIds.has(userId);
        const occupiedSlots = uniqueUserIds.size + reservedOtherUserIds.size;

        if (!alreadyHasSlot && occupiedSlots >= effectiveMaxPlayers) {
          return new Response(
            JSON.stringify({
              error: `This World server is full (${uniqueUserIds.size}/${effectiveMaxPlayers} players).`,
              code: 'SERVER_FULL',
              serverId: serverIdHeader,
              currentPlayers: uniqueUserIds.size,
              occupiedSlots,
              maxPlayers: effectiveMaxPlayers,
            }),
            { status: 409, headers: { 'content-type': 'application/json' } },
          );
        }

        if (reservationIdHeader && this.reservations.get(reservationIdHeader)?.userId === userId) {
          this.reservations.delete(reservationIdHeader);
        }
      }

      const { client, server } = this.createPair();
      const initialParticipant: RemoteParticipant = {
        userId,
        username,
        displayName,
        avatarColorHex: AVATAR_COAT_PALETTE[2]!,
        availability: 'available',
        visibility: 'everyone',
        statusMessage: '',
        districtId: 'central-nexus',
        roomId: 'cn-arrival-atrium',
        roomScope: 'public:central-nexus',
        x: 0,
        y: 0,
        z: 36,
        yaw: 0,
        ...(serverIdHeader ? { serverId: serverIdHeader } : {}),
        updatedAt: nowMs,
      };
      const attachment: RealtimeSocketAttachment = {
        userId,
        username,
        displayName,
        platformRole,
        sessionTokenHash,
        ...(serverIdHeader ? { serverId: serverIdHeader } : {}),
        connectedAt: nowMs,
        lastMoveMs: 0,
        lastChatMs: 0,
        lastSessionVerifiedMs: nowMs,
        chatTimestamps: [],
        participant: initialParticipant,
      };

      const tags = [`user:${userId}`, `session:${sessionTokenHash}`];
      if (serverIdHeader) tags.push(`server:${serverIdHeader}`);
      this.ctx.acceptWebSocket(server, tags);
      this.writeAttachment(server, attachment);
      await this.ensureAlarm();

      const snapshot = await this.buildSnapshotFor(attachment, nowMs);
      safeSend(server, {
        type: 'presence:snapshot',
        selfUserId: userId,
        participants: snapshot,
        ...(serverIdHeader ? { serverId: serverIdHeader, maxPlayers: effectiveMaxPlayers } : {}),
        serverTime: nowMs,
      });
      safeSend(server, {
        type: 'room:history',
        roomScope: initialParticipant.roomScope,
        messages: await this.loadRoomHistory(initialParticipant.roomScope),
      });
      await this.broadcastPresenceUpdate(attachment, nowMs);

      return this.createUpgradeResponse(client);
    }

    if (pathname === '/internal/project-event' && method === 'POST') {
      const body = (await request.json().catch(() => null)) as WorkspaceRealtimeEvent | null;
      if (!body || !body.projectSlug || !body.kind) {
        return new Response(JSON.stringify({ error: 'Invalid project event.' }), { status: 400 });
      }
      const targetScope = `project:${body.projectSlug}`;
      const evt: WorkspaceRealtimeEvent = {
        projectSlug: body.projectSlug,
        kind: body.kind,
        summary: sanitizeRealtimeText(body.summary, 160),
        actorName: sanitizeRealtimeText(body.actorName, 64),
        at: typeof body.at === 'string' ? body.at : new Date(this.now()).toISOString(),
      };
      const nowMs = this.now();
      const nowIso = new Date(nowMs).toISOString();
      const payload = JSON.stringify({ type: 'workspace:event', event: evt } satisfies ServerRealtimeMessage);
      const viewers = this.collectPresenceViewerGroups();
      let delivered = 0;
      const verifiedSessions = new Map<string, { active: boolean; platformRole?: 'user' | 'moderator' | 'admin' }>();

      await forEachConcurrent(viewers, async ({ viewer, sockets }) => {
        const activeSockets: Array<{ ws: HibernatableWebSocketLike; role: 'user' | 'moderator' | 'admin' }> = [];
        for (const ws of sockets) {
          const att = this.readAttachment(ws);
          if (!att) continue;
          let sessionCheck = verifiedSessions.get(att.sessionTokenHash);
          if (!sessionCheck) {
            sessionCheck = await this.checkSessionActiveCached(
              att.userId,
              att.sessionTokenHash,
              nowMs,
              nowIso,
              { bypassCache: true },
            );
            verifiedSessions.set(att.sessionTokenHash, sessionCheck);
          }
          if (!sessionCheck.active) {
            this.revokeSocket(ws, att.userId, 'Session expired or revoked.', nowMs);
            continue;
          }
          activeSockets.push({ ws, role: sessionCheck.platformRole ?? att.platformRole });
        }
        if (activeSockets.length === 0) return;
        const access = await this.checkRoomAccessCached(
          viewer.userId,
          activeSockets[0]!.role,
          targetScope,
          nowMs,
        );
        if (!access.allowed) return;
        for (const { ws } of activeSockets) {
          if (safeSendRaw(ws, payload)) {
            delivered += 1;
          }
        }
      });
      return new Response(JSON.stringify({ ok: true, delivered }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    if (pathname === '/internal/revoke-session' && method === 'POST') {
      const body = (await request.json().catch(() => null)) as { sessionTokenHash?: string } | null;
      const hash = body?.sessionTokenHash?.trim();
      if (!hash) {
        return new Response(JSON.stringify({ error: 'Missing sessionTokenHash.' }), { status: 400 });
      }
      const nowMs = this.now();
      this.invalidateSessionCache(hash);
      let closed = 0;
      for (const ws of this.ctx.getWebSockets(`session:${hash}`)) {
        const att = this.readAttachment(ws);
        if (att) {
          this.invalidateUserCaches(att.userId);
          this.revokeSocket(ws, att.userId, 'Session signed out or revoked.', nowMs);
        } else {
          safeClose(ws, 4001, 'Session revoked.');
        }
        closed += 1;
      }
      return new Response(JSON.stringify({ ok: true, closed }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    if (pathname === '/internal/revoke-user' && method === 'POST') {
      const body = (await request.json().catch(() => null)) as { userId?: string; keepSessionHash?: string } | null;
      const userId = body?.userId?.trim();
      if (!userId) {
        return new Response(JSON.stringify({ error: 'Missing userId.' }), { status: 400 });
      }
      const keep = body?.keepSessionHash?.trim();
      const nowMs = this.now();
      this.invalidateUserCaches(userId);
      let closed = 0;
      for (const ws of this.ctx.getWebSockets(`user:${userId}`)) {
        const att = this.readAttachment(ws);
        if (keep && att?.sessionTokenHash === keep) continue;
        this.revokeSocket(ws, userId, 'All sessions revoked.', nowMs);
        closed += 1;
      }
      return new Response(JSON.stringify({ ok: true, closed }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    if (pathname === '/internal/membership-changed' && method === 'POST') {
      const body = (await request.json().catch(() => null)) as { projectSlug?: string; userId?: string } | null;
      const projectSlug = body?.projectSlug?.trim();
      const userId = body?.userId?.trim();
      if (!projectSlug || !userId) {
        return new Response(JSON.stringify({ error: 'Missing projectSlug or userId.' }), { status: 400 });
      }
      const targetScope = `project:${projectSlug}`;
      const nowMs = this.now();
      this.invalidateMembershipCaches(userId, targetScope);
      let evicted = 0;
      for (const ws of this.ctx.getWebSockets(`user:${userId}`)) {
        const att = this.readAttachment(ws);
        if (!att) continue;
        if (att.participant.roomScope !== targetScope) continue;
        const access = await this.checkRoomAccessCached(
          att.userId,
          att.platformRole,
          targetScope,
          nowMs,
          { bypassCache: true },
        );
        if (!access.allowed) {
          att.participant.roomScope = 'public:central-nexus';
          att.participant.districtId = 'central-nexus';
          att.participant.roomId = 'cn-arrival-atrium';
          att.participant.updatedAt = nowMs;
          this.writeAttachment(ws, att);
          safeSend(ws, {
            type: 'room:error',
            roomScope: targetScope,
            message: 'Your access to this project room was removed.',
          });
          safeSend(ws, {
            type: 'room:history',
            roomScope: 'public:central-nexus',
            messages: await this.loadRoomHistory('public:central-nexus'),
          });
          await this.broadcastPresenceUpdate(att, nowMs);
          evicted += 1;
        }
      }
      return new Response(JSON.stringify({ ok: true, evicted }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ error: 'Not found.' }), { status: 404 });
  }

  async webSocketMessage(ws: HibernatableWebSocketLike, message: string | ArrayBuffer): Promise<void> {
    const att = this.readAttachment(ws);
    if (!att) {
      safeClose(ws, 1008, 'Missing session state');
      return;
    }

    const parsed = parseAndValidateClientMessage(message);
    if (!parsed.ok) {
      safeSend(ws, {
        type: 'room:error',
        roomScope: att.participant.roomScope,
        message: parsed.error,
      });
      return;
    }

    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    const msg = parsed.message;

    // Fast path for high-frequency movement frames (capped at ~13 Hz, periodic session check, duplicate suppression)
    if (msg.type === 'presence:move') {
      if (nowMs - att.lastMoveMs < MOVE_RATE_LIMIT_MS) return;

      const lastVerified = att.lastSessionVerifiedMs ?? att.connectedAt;
      if (nowMs - lastVerified >= SESSION_RECHECK_INTERVAL_MS) {
        const check = await this.checkSessionActiveCached(
          att.userId,
          att.sessionTokenHash,
          nowMs,
          nowIso,
          { bypassCache: true },
        );
        if (!check.active) {
          this.revokeSocket(ws, att.userId, 'Session expired or revoked.', nowMs);
          return;
        }
        if (check.platformRole && check.platformRole !== att.platformRole) {
          att.platformRole = check.platformRole;
          this.invalidateUserCaches(att.userId);
        }
        att.lastSessionVerifiedMs = nowMs;
      }

      const prevPose: MoveSampleLike = {
        x: att.participant.x,
        y: att.participant.y,
        z: att.participant.z,
        yaw: att.participant.yaw,
        districtId: att.participant.districtId,
        roomId: att.participant.roomId,
        locationKind: att.participant.locationKind,
        buildingId: att.participant.buildingId,
        stationId: att.participant.stationId,
        form: att.participant.form,
      };
      const wasInWorld = att.participant.inWorld !== false;

      // Server-side movement plausibility validation: reject sustained impossible speeds.
      if (wasInWorld && att.participant.roomId) {
        const check = validateMovementPlausibility(
          {
            x: att.participant.x,
            y: att.participant.y,
            z: att.participant.z,
            districtId: att.participant.districtId,
            roomId: att.participant.roomId,
            form: att.participant.form,
            updatedAt: att.participant.updatedAt,
          },
          {
            x: msg.x,
            y: msg.y,
            z: msg.z,
            districtId: msg.districtId,
            roomId: msg.roomId || att.participant.roomId,
            form: msg.form,
          },
          nowMs,
        );
        if (!check.allowed) {
          att.lastMoveMs = nowMs;
          this.writeAttachment(ws, att);
          safeSend(ws, {
            type: 'presence:correction',
            x: att.participant.x,
            y: att.participant.y,
            z: att.participant.z,
            yaw: att.participant.yaw,
            reason: check.reason ?? 'Movement rejected by server.',
            serverTime: nowMs,
          });
          return;
        }
      }

      att.lastMoveMs = nowMs;
      att.participant.x = msg.x;
      att.participant.y = msg.y;
      att.participant.z = msg.z;
      att.participant.yaw = msg.yaw;
      att.participant.districtId = msg.districtId;
      if (msg.form) {
        att.participant.form = msg.form;
      }
      if (msg.vx !== undefined) att.participant.vx = msg.vx;
      if (msg.vy !== undefined) att.participant.vy = msg.vy;
      if (msg.vz !== undefined) att.participant.vz = msg.vz;
      if (msg.vehicleSpeedMps !== undefined) att.participant.vehicleSpeedMps = msg.vehicleSpeedMps;
      if (msg.roomId) {
        att.participant.roomId = msg.roomId;
      }
      if (msg.locationKind) {
        att.participant.locationKind = msg.locationKind;
        if (msg.buildingId) {
          att.participant.buildingId = msg.buildingId;
        } else {
          delete att.participant.buildingId;
        }
        if (msg.stationId) {
          att.participant.stationId = msg.stationId;
        } else {
          delete att.participant.stationId;
        }
      } else {
        if (msg.buildingId) att.participant.buildingId = msg.buildingId;
        if (msg.stationId) att.participant.stationId = msg.stationId;
      }
      att.participant.inWorld = true;
      att.participant.updatedAt = nowMs;
      this.writeAttachment(ws, att);

      const nextPose: MoveSampleLike = {
        x: att.participant.x,
        y: att.participant.y,
        z: att.participant.z,
        yaw: att.participant.yaw,
        districtId: att.participant.districtId,
        roomId: att.participant.roomId,
        locationKind: att.participant.locationKind,
        buildingId: att.participant.buildingId,
        stationId: att.participant.stationId,
        form: att.participant.form,
      };

      // Suppress identical redundant movement frames (TTL already refreshed above).
      if (wasInWorld && isEquivalentMovePose(prevPose, nextPose, 0.001, 0.0005)) {
        return;
      }

      // Re-entry must re-establish full avatar identity after world:leave.
      if (wasInWorld) await this.broadcastPresencePosition(att, nowMs);
      else await this.broadcastPresenceUpdate(att, nowMs);
      return;
    }

    // Re-verify active session & non-deactivated account on all control/content messages
    const sessionCheck = await this.checkSessionActiveCached(
      att.userId,
      att.sessionTokenHash,
      nowMs,
      nowIso,
      { bypassCache: true },
    );
    if (!sessionCheck.active) {
      this.revokeSocket(ws, att.userId, 'Session expired or revoked.', nowMs);
      return;
    }
    att.lastSessionVerifiedMs = nowMs;
    if (sessionCheck.platformRole && sessionCheck.platformRole !== att.platformRole) {
      att.platformRole = sessionCheck.platformRole;
      this.invalidateUserCaches(att.userId);
    }

    if (msg.type === 'presence:heartbeat') {
      att.participant.updatedAt = nowMs;
      this.writeAttachment(ws, att);
      await this.ensureAlarm();
      safeSend(ws, { type: 'presence:pong', serverTime: nowMs });
      return;
    }

    if (msg.type === 'world:leave') {
      att.participant.inWorld = false;
      att.participant.roomId = '';
      delete att.participant.locationKind;
      delete att.participant.buildingId;
      delete att.participant.stationId;
      att.participant.updatedAt = nowMs;
      this.writeAttachment(ws, att);
      await this.broadcastPresenceUpdate(att, nowMs);
      return;
    }

    if (msg.type === 'room:join') {
      const access = await this.checkRoomAccessCached(att.userId, att.platformRole, msg.roomScope, nowMs);
      if (!access.allowed) {
        safeSend(ws, {
          type: 'room:error',
          roomScope: msg.roomScope,
          message: access.reason ?? 'Access denied for this room.',
        });
        return;
      }
      att.participant.roomScope = msg.roomScope;
      att.participant.districtId = msg.districtId;
      att.participant.roomId = msg.roomId;
      if (msg.locationKind) {
        att.participant.locationKind = msg.locationKind;
        if (msg.buildingId) {
          att.participant.buildingId = msg.buildingId;
        } else {
          delete att.participant.buildingId;
        }
        if (msg.stationId) {
          att.participant.stationId = msg.stationId;
        } else {
          delete att.participant.stationId;
        }
      } else {
        delete att.participant.locationKind;
        if (msg.buildingId) {
          att.participant.buildingId = msg.buildingId;
        } else {
          delete att.participant.buildingId;
        }
        if (msg.stationId) {
          att.participant.stationId = msg.stationId;
        } else {
          delete att.participant.stationId;
        }
      }
      att.participant.updatedAt = nowMs;
      this.writeAttachment(ws, att);
      safeSend(ws, {
        type: 'room:history',
        roomScope: msg.roomScope,
        messages: await this.loadRoomHistory(msg.roomScope),
      });
      await this.broadcastPresenceUpdate(att, nowMs);
      return;
    }

    if (msg.type === 'presence:status') {
      att.participant.availability = msg.availability;
      att.participant.visibility = msg.visibility;
      if (msg.avatarAppearance) {
        att.participant.avatarAppearance = msg.avatarAppearance;
        if (AVATAR_COAT_PALETTE.includes(msg.avatarAppearance.coatColorHex)) {
          att.participant.avatarColorHex = msg.avatarAppearance.coatColorHex;
        }
      } else if (AVATAR_COAT_PALETTE.includes(msg.avatarColorHex)) {
        att.participant.avatarColorHex = msg.avatarColorHex;
      }
      if (msg.vehicleAppearance) {
        att.participant.vehicleAppearance = msg.vehicleAppearance;
      }
      att.participant.statusMessage = msg.statusMessage;
      att.participant.updatedAt = nowMs;
      this.writeAttachment(ws, att);
      await this.broadcastPresenceUpdate(att, nowMs);
      return;
    }

    if (msg.type === 'room:chat') {
      if (nowMs - att.lastChatMs < CHAT_RATE_LIMIT_MS) {
        safeSend(ws, {
          type: 'room:error',
          roomScope: msg.roomScope,
          message: 'Slow down before sending another message.',
        });
        return;
      }
      const userRate = checkSlidingWindowRateLimit(
        att.chatTimestamps,
        nowMs,
        CHAT_RATE_WINDOW_MS,
        CHAT_RATE_LIMIT_MAX_PER_WINDOW,
      );
      att.chatTimestamps = userRate.nextTimestamps;
      if (!userRate.allowed) {
        this.writeAttachment(ws, att);
        safeSend(ws, {
          type: 'room:error',
          roomScope: msg.roomScope,
          message: 'Chat rate limit reached. Please wait a few seconds.',
        });
        return;
      }

      const roomWindow = checkSlidingWindowRateLimit(
        this.roomChatWindows.get(msg.roomScope) ?? [],
        nowMs,
        CHAT_RATE_WINDOW_MS,
        ROOM_CHAT_MAX_PER_WINDOW,
      );
      this.roomChatWindows.set(msg.roomScope, roomWindow.nextTimestamps);
      if (this.roomChatWindows.size > MAX_RATE_LIMIT_BUCKETS) {
        pruneRateLimitBuckets(this.roomChatWindows, nowMs, CHAT_RATE_WINDOW_MS, MAX_RATE_LIMIT_BUCKETS);
      }
      if (!roomWindow.allowed) {
        this.writeAttachment(ws, att);
        safeSend(ws, {
          type: 'room:error',
          roomScope: msg.roomScope,
          message: 'Room chat is temporarily busy. Please try again shortly.',
        });
        return;
      }

      const access = await this.checkRoomAccessCached(att.userId, att.platformRole, msg.roomScope, nowMs);
      if (!access.allowed) {
        this.writeAttachment(ws, att);
        safeSend(ws, {
          type: 'room:error',
          roomScope: msg.roomScope,
          message: access.reason ?? 'You cannot post in this room.',
        });
        return;
      }

      att.lastChatMs = nowMs;
      att.participant.updatedAt = nowMs;
      this.writeAttachment(ws, att);

      const chatMsg: RoomChatMessage = {
        id: this.makeId(),
        roomScope: msg.roomScope,
        userId: att.userId,
        username: att.username,
        displayName: att.displayName,
        text: msg.text,
        createdAt: nowIso,
      };
      await this.appendRoomHistory(msg.roomScope, chatMsg);

      const chatPayload = JSON.stringify({ type: 'room:chat', message: chatMsg } satisfies ServerRealtimeMessage);
      const roomViewers = new Map<string, { viewer: RealtimeSocketAttachment; sockets: HibernatableWebSocketLike[] }>();
      for (const peerWs of this.ctx.getWebSockets()) {
        const peer = this.readAttachment(peerWs);
        if (!peer || peer.participant.roomScope !== msg.roomScope) continue;
        const key = `${peer.userId}:${peer.platformRole}`;
        const existing = roomViewers.get(key);
        if (existing) existing.sockets.push(peerWs);
        else roomViewers.set(key, { viewer: peer, sockets: [peerWs] });
      }
      await forEachConcurrent(Array.from(roomViewers.values()), async ({ viewer, sockets }) => {
        const peerAccess = await this.checkRoomAccessCached(
          viewer.userId,
          viewer.platformRole,
          msg.roomScope,
          nowMs,
        );
        if (!peerAccess.allowed) return;
        for (const peerWs of sockets) {
          safeSendRaw(peerWs, chatPayload);
        }
      });
      return;
    }

    if (msg.type === 'room:invite') {
      const access = await this.checkRoomAccessCached(att.userId, att.platformRole, msg.roomScope, nowMs);
      if (!access.allowed) {
        safeSend(ws, {
          type: 'room:error',
          roomScope: msg.roomScope,
          message: access.reason ?? 'Cannot invite to a room you do not have access to.',
        });
        return;
      }
      const invite = {
        id: this.makeId(),
        fromUserId: att.userId,
        fromDisplayName: att.displayName,
        roomScope: msg.roomScope,
        roomLabel: msg.roomLabel,
        route: msg.route,
        ...(att.serverId ? { serverId: att.serverId } : {}),
        at: nowIso,
      };
      const invitePayload = JSON.stringify({ type: 'room:invite', invite } satisfies ServerRealtimeMessage);
      for (const targetWs of this.ctx.getWebSockets(`user:${msg.targetUserId}`)) {
        const targetAtt = this.readAttachment(targetWs);
        if (!targetAtt) continue;
        const targetAccess = await this.checkRoomAccessCached(
          targetAtt.userId,
          targetAtt.platformRole,
          msg.roomScope,
          nowMs,
        );
        if (targetAccess.allowed) {
          safeSendRaw(targetWs, invitePayload);
        }
      }
    }
  }

  async webSocketClose(ws: HibernatableWebSocketLike, _code: number, _reason: string, _wasClean: boolean): Promise<void> {
    const att = this.readAttachment(ws);
    if (!att) return;
    this.broadcastLeaveIfLast(att.userId, ws, this.now());
  }

  async webSocketError(ws: HibernatableWebSocketLike, _error: unknown): Promise<void> {
    const att = this.readAttachment(ws);
    safeClose(ws, 1011, 'WebSocket error');
    if (att) {
      this.broadcastLeaveIfLast(att.userId, ws, this.now());
    }
  }

  async alarm(): Promise<void> {
    const nowMs = this.now();
    pruneRateLimitBuckets(this.roomChatWindows, nowMs, CHAT_RATE_WINDOW_MS, MAX_RATE_LIMIT_BUCKETS);
    this.roomAccessCache.pruneExpired(nowMs);
    this.sharedProjectCache.pruneExpired(nowMs);
    this.sessionCheckCache.pruneExpired(nowMs);
    let remaining = 0;
    for (const ws of this.ctx.getWebSockets()) {
      const att = this.readAttachment(ws);
      if (!att) {
        safeClose(ws, 1000, 'Invalid state');
        continue;
      }
      if (!isPresenceFresh(att.participant.updatedAt, nowMs)) {
        safeClose(ws, 1000, 'Presence expired');
        this.broadcastLeaveIfLast(att.userId, ws, nowMs);
        continue;
      }
      remaining += 1;
    }
    if (remaining > 0) {
      await this.ctx.storage.setAlarm(nowMs + PRESENCE_TTL_MS);
    }
  }
}
