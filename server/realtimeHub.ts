/**
 * Express Preview Real-Time Hub — Parity Adapter for Local Development.
 *
 * Security invariants (matching Cloudflare Workers + Durable Objects):
 *   1. Session bearer tokens are NEVER accepted in WebSocket query strings.
 *   2. Clients authenticate via `POST /api/realtime/ticket` and receive a 30s,
 *      single-use, origin-bound ticket; only SHA-256 hashes are stored in memory.
 *   3. Exact `Origin` header validation is enforced on both ticket issuance and
 *      WebSocket upgrade requests (missing, `null`, malformed, or cross-origin
 *      attempts are rejected with HTTP 403).
 *   4. Per-user connection caps, payload byte limits, per-user & per-room sliding
 *      window rate limits, stale presence expiry, session revocation, and active
 *      project membership re-verification are enforced identically.
 *
 * Note: This hub is strictly for local Express preview development and does NOT
 * prove live Cloudflare Durable Object deployment.
 */

import type http from 'node:http';
import crypto from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import type { PreviewStore } from './store.ts';
import type { StoredUser } from './seedData.ts';
import { AVATAR_COAT_PALETTE } from '../src/lib/nocturnePersonalization.ts';
import {
  BoundedTtlCache,
  CHAT_RATE_LIMIT_MAX_PER_WINDOW,
  CHAT_RATE_LIMIT_MS,
  CHAT_RATE_WINDOW_MS,
  MAX_CONNECTIONS_PER_USER,
  MAX_RATE_LIMIT_BUCKETS,
  MAX_ROOM_HISTORY,
  MOVE_RATE_LIMIT_MS,
  NOCTURNE_WS_PATH,
  PERMISSION_CACHE_MAX_ENTRIES,
  PERMISSION_CACHE_TTL_MS,
  REALTIME_STATUS_ENDPOINT,
  REALTIME_TICKET_ENDPOINT,
  REALTIME_TICKET_TTL_SECONDS,
  ROOM_CHAT_MAX_PER_WINDOW,
  SESSION_RECHECK_INTERVAL_MS,
  TICKET_RATE_MAX_PER_WINDOW,
  TICKET_RATE_WINDOW_MS,
  checkSlidingWindowRateLimit,
  extractProjectSlugFromScope,
  formatCompactPositionUpdate,
  isAllowedWsOrigin,
  isEquivalentMovePose,
  isPresenceFresh,
  isPublicRoomScope,
  isValidRoomScope,
  isWithinSpatialInterest,
  normalizeExactOrigin,
  parseAndValidateClientMessage,
  pruneRateLimitBuckets,
  sanitizeRealtimeText,
  validateMovementPlausibility,
  type MoveSampleLike,
  type RealtimeStatusResponse,
  type RealtimeTicketResponse,
  type RemoteParticipant,
  type RoomChatMessage,
  type ServerRealtimeMessage,
  type WorkspaceRealtimeEvent,
} from '../src/lib/nocturneRealtime.ts';

interface StoredTicket {
  userId: string;
  sessionTokenHash: string;
  origin: string;
  expiresAtMs: number;
  createdAtMs: number;
}

interface ConnectedClient {
  socket: WebSocket;
  userId: string;
  username: string;
  displayName: string;
  sessionTokenHash: string;
  participant: RemoteParticipant;
  lastMoveMs: number;
  lastChatMs: number;
  lastSessionVerifiedMs: number;
  chatTimestamps: number[];
  alive: boolean;
}

const HEARTBEAT_INTERVAL_MS = 15_000;
const MAX_TRACKED_ROOMS = 200;

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function getAllowedPreviewOrigins(req: http.IncomingMessage): string[] {
  const allowed: string[] = [];
  const configured = process.env.ALLOWED_ORIGINS ?? '';
  for (const part of configured.split(',')) {
    const normalized = normalizeExactOrigin(part);
    if (normalized && !allowed.includes(normalized)) {
      allowed.push(normalized);
    }
  }
  const host = req.headers.host?.trim();
  if (host && /^[a-zA-Z0-9.:[\]-]+$/.test(host)) {
    const forwardedProto = req.headers['x-forwarded-proto'];
    const proto = typeof forwardedProto === 'string' && forwardedProto.split(',')[0].trim() === 'https' ? 'https' : 'http';
    const sameOrigin = normalizeExactOrigin(`${proto}://${host}`);
    if (sameOrigin && !allowed.includes(sameOrigin)) {
      allowed.push(sameOrigin);
    }
  }
  return allowed;
}

function writeHttpReject(socket: { write: (data: string) => void; destroy: () => void }, status: number, text: string): void {
  const body = JSON.stringify({ error: text });
  socket.write(
    `HTTP/1.1 ${status} ${text}\r\n` +
      `Content-Type: application/json; charset=utf-8\r\n` +
      `Content-Length: ${Buffer.byteLength(body)}\r\n` +
      `Cache-Control: no-store\r\n` +
      `Connection: close\r\n\r\n` +
      body,
  );
  socket.destroy();
}

export type TicketIssueResult =
  | { ok: true; payload: RealtimeTicketResponse }
  | { ok: false; status: number; error: string };

export interface NocturneRealtimeHub {
  getStatus: () => RealtimeStatusResponse;
  issueTicket: (user: StoredUser, sessionToken: string | undefined, originHeader: string | undefined, hostHeader: string | undefined, forwardedProto?: string) => TicketIssueResult;
  broadcastProjectUpdate: (
    projectSlug: string,
    kind: WorkspaceRealtimeEvent['kind'],
    summary: string,
    actorName: string,
  ) => void;
  revokeSession: (sessionToken: string | undefined) => void;
  revokeUser: (userId: string, keepSessionToken?: string) => void;
  notifyMembershipChanged: (projectSlug: string, userId: string) => void;
  getOnlineCount: () => number;
  close: () => void;
}

export function attachNocturneRealtimeHub(
  server: http.Server,
  store: PreviewStore,
  _sessionCookieName = 'draftwork_session',
  options?: { now?: () => number },
): NocturneRealtimeHub {
  const now = options?.now ?? (() => Date.now());
  const wss = new WebSocketServer({ noServer: true });
  const clients = new Set<ConnectedClient>();
  const tickets = new Map<string, StoredTicket>();
  const ticketRateByUser = new Map<string, number[]>();
  const roomHistory = new Map<string, RoomChatMessage[]>();
  const roomChatWindows = new Map<string, number[]>();
  const roomAccessCache = new BoundedTtlCache<{ allowed: boolean; reason?: string }>(
    PERMISSION_CACHE_TTL_MS,
    PERMISSION_CACHE_MAX_ENTRIES,
  );
  const sharedProjectCache = new BoundedTtlCache<boolean>(
    PERMISSION_CACHE_TTL_MS,
    PERMISSION_CACHE_MAX_ENTRIES,
  );

  function sharedProjectPairKey(userA: string, userB: string): string {
    return userA < userB ? `${userA}\0${userB}` : `${userB}\0${userA}`;
  }

  function invalidateUserCaches(userId: string): void {
    const prefix = `${userId}\0`;
    const suffix = `\0${userId}`;
    roomAccessCache.deleteMatching((key) => key.startsWith(prefix));
    sharedProjectCache.deleteMatching((key) => key.startsWith(prefix) || key.endsWith(suffix));
  }

  function invalidateMembershipCaches(userId: string, roomScope: string): void {
    const scopeSuffix = `\0${roomScope}`;
    const userPrefix = `${userId}\0`;
    const userSuffix = `\0${userId}`;
    roomAccessCache.deleteMatching((key) => key.startsWith(userPrefix) || key.endsWith(scopeSuffix));
    sharedProjectCache.deleteMatching((key) => key.startsWith(userPrefix) || key.endsWith(userSuffix));
  }

  function pruneExpiredTickets(nowMs: number): void {
    for (const [hash, record] of tickets) {
      if (record.expiresAtMs <= nowMs) {
        tickets.delete(hash);
      }
    }
  }

  function sendRaw(socket: WebSocket, payload: string): void {
    if (socket.readyState !== WebSocket.OPEN) return;
    try {
      socket.send(payload);
    } catch {
      // Ignore broken pipe; heartbeat cleans up closed sockets
    }
  }

  function sendJson(socket: WebSocket, msg: ServerRealtimeMessage): void {
    if (socket.readyState !== WebSocket.OPEN) return;
    try {
      socket.send(JSON.stringify(msg));
    } catch {
      // Ignore broken pipe; heartbeat cleans up closed sockets
    }
  }

  function sharesProjectMembership(userA: string, userB: string, nowMs: number): boolean {
    if (userA === userB) return true;
    const key = sharedProjectPairKey(userA, userB);
    const cached = sharedProjectCache.get(key, nowMs);
    if (cached !== undefined) return cached;
    const projects = store.listProjects(userA, false);
    let shared = false;
    for (const p of projects) {
      const detail = store.getProjectDetail(p.slug, userA);
      if (!detail) continue;
      const aMember = detail.ownerId === userA || detail.members.some((m) => m.userId === userA && m.membershipStatus === 'active');
      const bMember = detail.ownerId === userB || detail.members.some((m) => m.userId === userB && m.membershipStatus === 'active');
      if (aMember && bMember) {
        shared = true;
        break;
      }
    }
    sharedProjectCache.set(key, shared, nowMs);
    return shared;
  }

  function canAccessRoom(
    user: StoredUser,
    roomScope: string,
    nowMs: number,
    options?: { bypassCache?: boolean },
  ): { allowed: boolean; reason?: string } {
    if (!isValidRoomScope(roomScope)) {
      return { allowed: false, reason: 'Invalid room scope.' };
    }
    if (isPublicRoomScope(roomScope)) {
      return { allowed: true };
    }
    const cacheKey = `${user.id}\0${user.platformRole}\0${roomScope}`;
    if (!options?.bypassCache) {
      const cached = roomAccessCache.get(cacheKey, nowMs);
      if (cached !== undefined) return cached;
    }
    const slug = extractProjectSlugFromScope(roomScope);
    if (!slug) return { allowed: false, reason: 'Invalid project room.' };
    const project = store.findProjectBySlug(slug);
    if (!project) {
      const denied = { allowed: false, reason: 'Project room not found.' };
      roomAccessCache.set(cacheKey, denied, nowMs);
      return denied;
    }
    const membership = store.getMembership(project.id, user.id);
    const isAdmin = user.platformRole === 'admin';
    const isOwner = project.ownerId === user.id;
    const isActiveMember = Boolean(membership && membership.membershipStatus === 'active');
    const result =
      isAdmin || isOwner || isActiveMember
        ? { allowed: true }
        : { allowed: false, reason: 'Active project membership is required to join this studio room.' };
    roomAccessCache.set(cacheKey, result, nowMs);
    return result;
  }

  function resolveActiveClientUser(client: ConnectedClient): StoredUser | null {
    return store.resolveSessionByHash(client.sessionTokenHash);
  }

  function canViewerSeeParticipant(viewer: StoredUser, target: RemoteParticipant, nowMs: number): boolean {
    if (!isPresenceFresh(target.updatedAt, nowMs)) return false;
    if (viewer.id === target.userId) return true;
    if (target.visibility === 'invisible') return false;
    if (target.visibility === 'team' && !sharesProjectMembership(viewer.id, target.userId, nowMs)) {
      return false;
    }
    if (target.inWorld === false && isPublicRoomScope(target.roomScope)) return false;
    if (!isPublicRoomScope(target.roomScope)) {
      const check = canAccessRoom(viewer, target.roomScope, nowMs);
      if (!check.allowed) return false;
    }
    return true;
  }

  function hasNewerInvisibleSocket(userId: string, nowMs: number, referenceUpdatedAt: number): boolean {
    for (const c of clients) {
      if (c.userId !== userId || !isPresenceFresh(c.participant.updatedAt, nowMs)) continue;
      if (c.participant.visibility === 'invisible' && c.participant.updatedAt > referenceUpdatedAt) {
        return true;
      }
    }
    return false;
  }

  function buildSnapshotFor(viewer: StoredUser, nowMs: number): RemoteParticipant[] {
    const latestByUserId = new Map<string, RemoteParticipant>();
    for (const c of clients) {
      if (!isPresenceFresh(c.participant.updatedAt, nowMs)) continue;
      const existing = latestByUserId.get(c.participant.userId);
      if (existing && existing.updatedAt >= c.participant.updatedAt) continue;
      latestByUserId.set(c.participant.userId, c.participant);
    }
    const visible: RemoteParticipant[] = [];
    for (const participant of latestByUserId.values()) {
      if (canViewerSeeParticipant(viewer, participant, nowMs)) {
        visible.push(participant);
      }
    }
    return visible;
  }

  function broadcastPresenceUpdate(sender: ConnectedClient, nowMs: number): void {
    const updatePayload = JSON.stringify({
      type: 'presence:update',
      participant: sender.participant,
    } satisfies ServerRealtimeMessage);
    const leavePayload = JSON.stringify({
      type: 'presence:leave',
      userId: sender.userId,
    } satisfies ServerRealtimeMessage);

    for (const peer of Array.from(clients)) {
      const peerUser = resolveActiveClientUser(peer);
      if (!peerUser) {
        revokeClient(peer, 'Session expired or revoked.');
        continue;
      }
      if (canViewerSeeParticipant(peerUser, sender.participant, nowMs)) {
        sendRaw(peer.socket, updatePayload);
      } else if (peer.userId !== sender.userId) {
        sendRaw(peer.socket, leavePayload);
      }
    }
  }

  /**
   * Position-only path keeps high-frequency movement packets free of profile metadata,
   * skips self-echo and invisible users, applies spatial interest filtering, and
   * serializes the compact JSON payload exactly once per broadcast.
   */
  function broadcastPresencePosition(sender: ConnectedClient, nowMs: number): void {
    const participant = sender.participant;
    if (participant.visibility === 'invisible') return;
    if (hasNewerInvisibleSocket(sender.userId, nowMs, participant.updatedAt)) return;

    const payload = JSON.stringify(formatCompactPositionUpdate(participant));
    for (const peer of Array.from(clients)) {
      if (peer.userId === sender.userId) continue;
      if (!isWithinSpatialInterest(peer.participant, participant)) continue;
      const peerUser = resolveActiveClientUser(peer);
      if (!peerUser) {
        revokeClient(peer, 'Session expired or revoked.');
        continue;
      }
      if (canViewerSeeParticipant(peerUser, participant, nowMs)) {
        sendRaw(peer.socket, payload);
      }
    }
  }

  function hasOtherFreshSocket(userId: string, excluding: ConnectedClient, nowMs: number): boolean {
    for (const c of clients) {
      if (c !== excluding && c.userId === userId && isPresenceFresh(c.participant.updatedAt, nowMs)) {
        return true;
      }
    }
    return false;
  }

  function revokeClient(client: ConnectedClient, reason: string): void {
    if (!clients.has(client)) return;
    clients.delete(client);
    sendJson(client.socket, { type: 'connection:revoked', reason });
    try {
      client.socket.close(4001, reason.slice(0, 120));
    } catch {
      // Ignore already-closed socket
    }
    const nowMs = now();
    if (!hasOtherFreshSocket(client.userId, client, nowMs)) {
      for (const peer of clients) {
        sendJson(peer.socket, { type: 'presence:leave', userId: client.userId });
      }
    }
  }

  function appendHistory(roomScope: string, chatMsg: RoomChatMessage): void {
    const existing = roomHistory.get(roomScope) ?? [];
    roomHistory.delete(roomScope);
    roomHistory.set(roomScope, [...existing, chatMsg].slice(-MAX_ROOM_HISTORY));
    while (roomHistory.size > MAX_TRACKED_ROOMS) {
      const oldestKey = roomHistory.keys().next().value;
      if (oldestKey !== undefined) {
        roomHistory.delete(oldestKey);
      } else {
        break;
      }
    }
  }

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== NOCTURNE_WS_PATH) return;

    // Strictly forbid raw session bearer tokens in WebSocket query strings
    if (url.searchParams.has('token')) {
      writeHttpReject(socket, 401, 'Session bearer tokens are forbidden in WebSocket query strings');
      return;
    }

    const allowedOrigins = getAllowedPreviewOrigins(req);
    const matchedOrigin = isAllowedWsOrigin(req.headers.origin, allowedOrigins);
    if (!matchedOrigin) {
      writeHttpReject(socket, 403, 'Cross-origin or missing Origin WebSocket connection rejected');
      return;
    }

    const rawTicket = url.searchParams.get('ticket')?.trim();
    if (!rawTicket || rawTicket.length < 24 || rawTicket.length > 128) {
      writeHttpReject(socket, 401, 'Missing or invalid WebSocket ticket');
      return;
    }

    const nowMs = now();
    pruneExpiredTickets(nowMs);
    const ticketHash = sha256Hex(rawTicket);
    const ticketRecord = tickets.get(ticketHash);
    if (!ticketRecord || ticketRecord.expiresAtMs <= nowMs || ticketRecord.origin !== matchedOrigin) {
      tickets.delete(ticketHash);
      writeHttpReject(socket, 401, 'Invalid, expired, origin-mismatched, or already used ticket');
      return;
    }
    // Single-use atomic consume (synchronous delete in JS event loop)
    tickets.delete(ticketHash);

    const user = store.resolveSessionByHash(ticketRecord.sessionTokenHash);
    if (!user || user.id !== ticketRecord.userId) {
      writeHttpReject(socket, 401, 'Associated session is no longer active');
      return;
    }

    // Enforce per-user connection cap after dropping stale sockets
    let activeForUser = 0;
    for (const existing of Array.from(clients)) {
      if (existing.userId !== user.id) continue;
      if (!isPresenceFresh(existing.participant.updatedAt, nowMs)) {
        revokeClient(existing, 'Presence expired.');
        continue;
      }
      activeForUser += 1;
    }
    if (activeForUser >= MAX_CONNECTIONS_PER_USER) {
      writeHttpReject(socket, 429, `Too many active realtime connections (max ${MAX_CONNECTIONS_PER_USER})`);
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, user, ticketRecord.sessionTokenHash);
    });
  });

  wss.on('connection', (socket: WebSocket, user: StoredUser, sessionTokenHash: string) => {
    const nowMs = now();
    const initialParticipant: RemoteParticipant = {
      userId: user.id,
      username: user.username,
      displayName: user.displayName,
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
      updatedAt: nowMs,
    };

    const client: ConnectedClient = {
      socket,
      userId: user.id,
      username: user.username,
      displayName: user.displayName,
      sessionTokenHash,
      participant: initialParticipant,
      lastMoveMs: 0,
      lastChatMs: 0,
      lastSessionVerifiedMs: nowMs,
      chatTimestamps: [],
      alive: true,
    };
    clients.add(client);

    sendJson(socket, {
      type: 'presence:snapshot',
      selfUserId: user.id,
      participants: buildSnapshotFor(user, nowMs),
      serverTime: nowMs,
    });
    sendJson(socket, {
      type: 'room:history',
      roomScope: initialParticipant.roomScope,
      messages: roomHistory.get(initialParticipant.roomScope) ?? [],
    });
    broadcastPresenceUpdate(client, nowMs);

    socket.on('pong', () => {
      client.alive = true;
    });

    socket.on('message', (rawBuf) => {
      const payloadInput = Buffer.isBuffer(rawBuf)
        ? new Uint8Array(rawBuf.buffer, rawBuf.byteOffset, rawBuf.byteLength)
        : Array.isArray(rawBuf)
          ? Buffer.concat(rawBuf)
          : (rawBuf as ArrayBuffer);

      const parsed = parseAndValidateClientMessage(payloadInput);
      if (!parsed.ok) {
        sendJson(socket, {
          type: 'room:error',
          roomScope: client.participant.roomScope,
          message: parsed.error,
        });
        return;
      }

      const currentMs = now();
      const msg = parsed.message;

      if (msg.type === 'presence:move') {
        if (currentMs - client.lastMoveMs < MOVE_RATE_LIMIT_MS) return;

        if (currentMs - client.lastSessionVerifiedMs >= SESSION_RECHECK_INTERVAL_MS) {
          const verifiedUser = resolveActiveClientUser(client);
          if (!verifiedUser) {
            revokeClient(client, 'Session expired or revoked.');
            return;
          }
          client.lastSessionVerifiedMs = currentMs;
        }

        const prevPose: MoveSampleLike = {
          x: client.participant.x,
          y: client.participant.y,
          z: client.participant.z,
          yaw: client.participant.yaw,
          districtId: client.participant.districtId,
          roomId: client.participant.roomId,
          locationKind: client.participant.locationKind,
          buildingId: client.participant.buildingId,
          stationId: client.participant.stationId,
          form: client.participant.form,
        };
        const wasInWorld = client.participant.inWorld !== false;

        // Server-side movement plausibility validation: reject sustained impossible speeds.
        if (wasInWorld && client.participant.roomId) {
          const check = validateMovementPlausibility(
            {
              x: client.participant.x,
              y: client.participant.y,
              z: client.participant.z,
              districtId: client.participant.districtId,
              roomId: client.participant.roomId,
              form: client.participant.form,
              updatedAt: client.participant.updatedAt,
            },
            {
              x: msg.x,
              y: msg.y,
              z: msg.z,
              districtId: msg.districtId,
              roomId: msg.roomId || client.participant.roomId,
              form: msg.form,
            },
            currentMs,
          );
          if (!check.allowed) {
            client.lastMoveMs = currentMs;
            sendJson(socket, {
              type: 'presence:correction',
              x: client.participant.x,
              y: client.participant.y,
              z: client.participant.z,
              yaw: client.participant.yaw,
              reason: check.reason ?? 'Movement rejected by server.',
              serverTime: currentMs,
            });
            return;
          }
        }

        client.lastMoveMs = currentMs;
        client.participant.x = msg.x;
        client.participant.y = msg.y;
        client.participant.z = msg.z;
        client.participant.yaw = msg.yaw;
        client.participant.districtId = msg.districtId;
        if (msg.form) {
          client.participant.form = msg.form;
        }
        if (msg.vx !== undefined) client.participant.vx = msg.vx;
        if (msg.vy !== undefined) client.participant.vy = msg.vy;
        if (msg.vz !== undefined) client.participant.vz = msg.vz;
        if (msg.vehicleSpeedMps !== undefined) client.participant.vehicleSpeedMps = msg.vehicleSpeedMps;
        if (msg.roomId) {
          client.participant.roomId = msg.roomId;
        }
        if (msg.locationKind) {
          client.participant.locationKind = msg.locationKind;
          if (msg.buildingId) {
            client.participant.buildingId = msg.buildingId;
          } else {
            delete client.participant.buildingId;
          }
          if (msg.stationId) {
            client.participant.stationId = msg.stationId;
          } else {
            delete client.participant.stationId;
          }
        } else {
          if (msg.buildingId) client.participant.buildingId = msg.buildingId;
          if (msg.stationId) client.participant.stationId = msg.stationId;
        }
        client.participant.inWorld = true;
        client.participant.updatedAt = currentMs;

        const nextPose: MoveSampleLike = {
          x: client.participant.x,
          y: client.participant.y,
          z: client.participant.z,
          yaw: client.participant.yaw,
          districtId: client.participant.districtId,
          roomId: client.participant.roomId,
          locationKind: client.participant.locationKind,
          buildingId: client.participant.buildingId,
          stationId: client.participant.stationId,
          form: client.participant.form,
        };
        if (wasInWorld && isEquivalentMovePose(prevPose, nextPose, 0.001, 0.0005)) {
          return;
        }

        // Re-entry must re-establish full avatar identity after world:leave.
        if (wasInWorld) broadcastPresencePosition(client, currentMs);
        else broadcastPresenceUpdate(client, currentMs);
        return;
      }

      const activeUser = resolveActiveClientUser(client);
      if (!activeUser) {
        revokeClient(client, 'Session expired or revoked.');
        return;
      }
      client.lastSessionVerifiedMs = currentMs;

      if (msg.type === 'presence:heartbeat') {
        client.participant.updatedAt = currentMs;
        sendJson(socket, { type: 'presence:pong', serverTime: currentMs });
        return;
      }

      if (msg.type === 'world:leave') {
        client.participant.inWorld = false;
        client.participant.roomId = '';
        delete client.participant.locationKind;
        delete client.participant.buildingId;
        delete client.participant.stationId;
        client.participant.updatedAt = currentMs;
        broadcastPresenceUpdate(client, currentMs);
        return;
      }

      if (msg.type === 'room:join') {
        const access = canAccessRoom(activeUser, msg.roomScope, currentMs);
        if (!access.allowed) {
          sendJson(socket, {
            type: 'room:error',
            roomScope: msg.roomScope,
            message: access.reason ?? 'Access denied for this room.',
          });
          return;
        }
        client.participant.roomScope = msg.roomScope;
        client.participant.districtId = msg.districtId;
        client.participant.roomId = msg.roomId;
        if (msg.locationKind) {
          client.participant.locationKind = msg.locationKind;
          if (msg.buildingId) {
            client.participant.buildingId = msg.buildingId;
          } else {
            delete client.participant.buildingId;
          }
          if (msg.stationId) {
            client.participant.stationId = msg.stationId;
          } else {
            delete client.participant.stationId;
          }
        } else {
          delete client.participant.locationKind;
          if (msg.buildingId) {
            client.participant.buildingId = msg.buildingId;
          } else {
            delete client.participant.buildingId;
          }
          if (msg.stationId) {
            client.participant.stationId = msg.stationId;
          } else {
            delete client.participant.stationId;
          }
        }
        client.participant.updatedAt = currentMs;
        sendJson(socket, {
          type: 'room:history',
          roomScope: msg.roomScope,
          messages: roomHistory.get(msg.roomScope) ?? [],
        });
        broadcastPresenceUpdate(client, currentMs);
        return;
      }

      if (msg.type === 'presence:status') {
        client.participant.availability = msg.availability;
        client.participant.visibility = msg.visibility;
        if (msg.avatarAppearance) {
          client.participant.avatarAppearance = msg.avatarAppearance;
          if (AVATAR_COAT_PALETTE.includes(msg.avatarAppearance.coatColorHex)) {
            client.participant.avatarColorHex = msg.avatarAppearance.coatColorHex;
          }
        } else if (AVATAR_COAT_PALETTE.includes(msg.avatarColorHex)) {
          client.participant.avatarColorHex = msg.avatarColorHex;
        }
        if (msg.vehicleAppearance) {
          client.participant.vehicleAppearance = msg.vehicleAppearance;
        }
        client.participant.statusMessage = msg.statusMessage;
        client.participant.updatedAt = currentMs;
        broadcastPresenceUpdate(client, currentMs);
        return;
      }

      if (msg.type === 'room:chat') {
        if (currentMs - client.lastChatMs < CHAT_RATE_LIMIT_MS) {
          sendJson(socket, {
            type: 'room:error',
            roomScope: msg.roomScope,
            message: 'Slow down before sending another message.',
          });
          return;
        }
        const userRate = checkSlidingWindowRateLimit(
          client.chatTimestamps,
          currentMs,
          CHAT_RATE_WINDOW_MS,
          CHAT_RATE_LIMIT_MAX_PER_WINDOW,
        );
        client.chatTimestamps = userRate.nextTimestamps;
        if (!userRate.allowed) {
          sendJson(socket, {
            type: 'room:error',
            roomScope: msg.roomScope,
            message: 'Chat rate limit reached. Please wait a few seconds.',
          });
          return;
        }
        const roomWindow = checkSlidingWindowRateLimit(
          roomChatWindows.get(msg.roomScope) ?? [],
          currentMs,
          CHAT_RATE_WINDOW_MS,
          ROOM_CHAT_MAX_PER_WINDOW,
        );
        roomChatWindows.set(msg.roomScope, roomWindow.nextTimestamps);
        if (roomChatWindows.size > MAX_RATE_LIMIT_BUCKETS) {
          pruneRateLimitBuckets(roomChatWindows, currentMs, CHAT_RATE_WINDOW_MS, MAX_RATE_LIMIT_BUCKETS);
        }
        if (!roomWindow.allowed) {
          sendJson(socket, {
            type: 'room:error',
            roomScope: msg.roomScope,
            message: 'Room chat is temporarily busy. Please try again shortly.',
          });
          return;
        }
        const access = canAccessRoom(activeUser, msg.roomScope, currentMs);
        if (!access.allowed) {
          sendJson(socket, {
            type: 'room:error',
            roomScope: msg.roomScope,
            message: access.reason ?? 'You cannot post in this room.',
          });
          return;
        }
        client.lastChatMs = currentMs;
        client.participant.updatedAt = currentMs;

        const chatMsg: RoomChatMessage = {
          id: crypto.randomUUID(),
          roomScope: msg.roomScope,
          userId: activeUser.id,
          username: activeUser.username,
          displayName: activeUser.displayName,
          text: msg.text,
          createdAt: new Date(currentMs).toISOString(),
        };
        appendHistory(msg.roomScope, chatMsg);

        const chatPayload = JSON.stringify({ type: 'room:chat', message: chatMsg } satisfies ServerRealtimeMessage);
        for (const peer of Array.from(clients)) {
          if (peer.participant.roomScope !== msg.roomScope) continue;
          const peerUser = resolveActiveClientUser(peer);
          if (!peerUser) {
            revokeClient(peer, 'Session expired or revoked.');
            continue;
          }
          if (canAccessRoom(peerUser, msg.roomScope, currentMs).allowed) {
            sendRaw(peer.socket, chatPayload);
          }
        }
        return;
      }

      if (msg.type === 'room:invite') {
        const access = canAccessRoom(activeUser, msg.roomScope, currentMs);
        if (!access.allowed) {
          sendJson(socket, {
            type: 'room:error',
            roomScope: msg.roomScope,
            message: access.reason ?? 'Cannot invite to a room you do not have access to.',
          });
          return;
        }
        const invite = {
          id: crypto.randomUUID(),
          fromUserId: activeUser.id,
          fromDisplayName: activeUser.displayName,
          roomScope: msg.roomScope,
          roomLabel: msg.roomLabel,
          route: msg.route,
          at: new Date(currentMs).toISOString(),
        };
        const invitePayload = JSON.stringify({ type: 'room:invite', invite } satisfies ServerRealtimeMessage);
        for (const peer of Array.from(clients)) {
          if (peer.userId !== msg.targetUserId) continue;
          const peerUser = resolveActiveClientUser(peer);
          if (!peerUser) {
            revokeClient(peer, 'Session expired or revoked.');
            continue;
          }
          if (canAccessRoom(peerUser, msg.roomScope, currentMs).allowed) {
            sendRaw(peer.socket, invitePayload);
          }
        }
      }
    });

    socket.on('close', () => {
      if (!clients.has(client)) return;
      clients.delete(client);
      const closeMs = now();
      if (!hasOtherFreshSocket(client.userId, client, closeMs)) {
        for (const peer of clients) {
          sendJson(peer.socket, { type: 'presence:leave', userId: client.userId });
        }
      }
    });
  });

  const heartbeat = setInterval(() => {
    const nowMs = now();
    pruneExpiredTickets(nowMs);
    pruneRateLimitBuckets(roomChatWindows, nowMs, CHAT_RATE_WINDOW_MS, MAX_RATE_LIMIT_BUCKETS);
    pruneRateLimitBuckets(ticketRateByUser, nowMs, TICKET_RATE_WINDOW_MS, MAX_RATE_LIMIT_BUCKETS);
    roomAccessCache.pruneExpired(nowMs);
    sharedProjectCache.pruneExpired(nowMs);
    for (const c of Array.from(clients)) {
      if (!c.alive || !isPresenceFresh(c.participant.updatedAt, nowMs)) {
        c.socket.terminate();
        clients.delete(c);
        if (!hasOtherFreshSocket(c.userId, c, nowMs)) {
          for (const peer of clients) {
            sendJson(peer.socket, { type: 'presence:leave', userId: c.userId });
          }
        }
        continue;
      }
      if (!resolveActiveClientUser(c)) {
        revokeClient(c, 'Session expired or revoked.');
        continue;
      }
      c.alive = false;
      try {
        c.socket.ping();
      } catch {
        c.socket.terminate();
        clients.delete(c);
      }
    }
  }, HEARTBEAT_INTERVAL_MS);
  heartbeat.unref?.();

  return {
    getStatus(): RealtimeStatusResponse {
      return {
        available: true,
        mode: 'preview-memory',
        transport: 'express-ws-preview',
        wsPath: NOCTURNE_WS_PATH,
        ticketEndpoint: REALTIME_TICKET_ENDPOINT,
      };
    },
    issueTicket(user, sessionToken, originHeader, hostHeader, forwardedProto) {
      if (!sessionToken) {
        return { ok: false, status: 401, error: 'Sign in required for this action.' };
      }
      const fakeReq = {
        headers: {
          host: hostHeader,
          'x-forwarded-proto': forwardedProto,
        },
      } as unknown as http.IncomingMessage;
      const allowedOrigins = getAllowedPreviewOrigins(fakeReq);
      const matchedOrigin = isAllowedWsOrigin(originHeader, allowedOrigins);
      if (!matchedOrigin) {
        return {
          ok: false,
          status: 403,
          error: 'Valid allowlisted Origin header is required to issue a realtime ticket.',
        };
      }

      const nowMs = now();
      pruneExpiredTickets(nowMs);
      const rate = checkSlidingWindowRateLimit(
        ticketRateByUser.get(user.id) ?? [],
        nowMs,
        TICKET_RATE_WINDOW_MS,
        TICKET_RATE_MAX_PER_WINDOW,
      );
      ticketRateByUser.set(user.id, rate.nextTimestamps);
      if (ticketRateByUser.size > MAX_RATE_LIMIT_BUCKETS) {
        pruneRateLimitBuckets(ticketRateByUser, nowMs, TICKET_RATE_WINDOW_MS, MAX_RATE_LIMIT_BUCKETS);
      }
      if (!rate.allowed) {
        return { ok: false, status: 429, error: 'Too many realtime ticket requests. Please wait a moment.' };
      }

      const ticket = crypto.randomBytes(32).toString('base64url');
      const ticketHash = sha256Hex(ticket);
      const sessionTokenHash = sha256Hex(sessionToken);
      const expiresAtMs = nowMs + REALTIME_TICKET_TTL_SECONDS * 1000;
      tickets.set(ticketHash, {
        userId: user.id,
        sessionTokenHash,
        origin: matchedOrigin,
        expiresAtMs,
        createdAtMs: nowMs,
      });

      return {
        ok: true,
        payload: {
          ticket,
          expiresAt: new Date(expiresAtMs).toISOString(),
          wsPath: NOCTURNE_WS_PATH,
          mode: 'preview-memory',
        },
      };
    },
    broadcastProjectUpdate(projectSlug, kind, summary, actorName) {
      const targetScope = `project:${projectSlug}`;
      const nowMs = now();
      const evt: WorkspaceRealtimeEvent = {
        projectSlug,
        kind,
        summary: sanitizeRealtimeText(summary, 160),
        actorName: sanitizeRealtimeText(actorName, 64),
        at: new Date(nowMs).toISOString(),
      };
      const payload = JSON.stringify({ type: 'workspace:event', event: evt } satisfies ServerRealtimeMessage);
      for (const peer of Array.from(clients)) {
        const peerUser = resolveActiveClientUser(peer);
        if (!peerUser) {
          revokeClient(peer, 'Session expired or revoked.');
          continue;
        }
        if (canAccessRoom(peerUser, targetScope, nowMs).allowed) {
          sendRaw(peer.socket, payload);
        }
      }
    },
    revokeSession(sessionToken) {
      if (!sessionToken) return;
      const hash = sha256Hex(sessionToken);
      for (const c of Array.from(clients)) {
        if (c.sessionTokenHash === hash) {
          invalidateUserCaches(c.userId);
          revokeClient(c, 'Session signed out or revoked.');
        }
      }
    },
    revokeUser(userId, keepSessionToken) {
      const keepHash = keepSessionToken ? sha256Hex(keepSessionToken) : null;
      invalidateUserCaches(userId);
      for (const c of Array.from(clients)) {
        if (c.userId === userId && (!keepHash || c.sessionTokenHash !== keepHash)) {
          revokeClient(c, 'All sessions revoked.');
        }
      }
    },
    notifyMembershipChanged(projectSlug, userId) {
      const targetScope = `project:${projectSlug}`;
      const nowMs = now();
      invalidateMembershipCaches(userId, targetScope);
      for (const c of Array.from(clients)) {
        if (c.userId !== userId || c.participant.roomScope !== targetScope) continue;
        const activeUser = resolveActiveClientUser(c);
        if (!activeUser) {
          revokeClient(c, 'Session expired or revoked.');
          continue;
        }
        if (!canAccessRoom(activeUser, targetScope, nowMs, { bypassCache: true }).allowed) {
          c.participant.roomScope = 'public:central-nexus';
          c.participant.districtId = 'central-nexus';
          c.participant.roomId = 'cn-arrival-atrium';
          c.participant.updatedAt = nowMs;
          sendJson(c.socket, {
            type: 'room:error',
            roomScope: targetScope,
            message: 'Your access to this project room was removed.',
          });
          sendJson(c.socket, {
            type: 'room:history',
            roomScope: 'public:central-nexus',
            messages: roomHistory.get('public:central-nexus') ?? [],
          });
          broadcastPresenceUpdate(c, nowMs);
        }
      }
    },
    getOnlineCount() {
      const nowMs = now();
      const uniqueVisible = new Set<string>();
      for (const c of clients) {
        if (isPresenceFresh(c.participant.updatedAt, nowMs) && c.participant.visibility !== 'invisible') {
          uniqueVisible.add(c.userId);
        }
      }
      return uniqueVisible.size;
    },
    close() {
      clearInterval(heartbeat);
      tickets.clear();
      for (const c of clients) {
        c.socket.close();
      }
      clients.clear();
      wss.close();
    },
  };
}

export { REALTIME_STATUS_ENDPOINT, REALTIME_TICKET_ENDPOINT };
