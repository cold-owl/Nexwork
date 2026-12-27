import type http from 'node:http';
import crypto from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import type { PreviewStore } from './store.ts';
import type { StoredUser } from './seedData.ts';
import type { MasterplanDistrictId } from '../src/lib/nocturneMasterplan.ts';
import {
  AVATAR_COAT_PALETTE,
  type PresenceAvailability,
  type PresenceVisibility,
} from '../src/lib/nocturnePersonalization.ts';
import {
  MAX_CHAT_MESSAGE_LEN,
  MAX_STATUS_MESSAGE_LEN,
  NOCTURNE_WS_PATH,
  clampCoord,
  extractProjectSlugFromScope,
  isPublicRoomScope,
  isValidRoomScope,
  sanitizeRealtimeText,
  type ClientRealtimeMessage,
  type RemoteParticipant,
  type RoomChatMessage,
  type ServerRealtimeMessage,
  type WorkspaceRealtimeEvent,
} from '../src/lib/nocturneRealtime.ts';

interface ConnectedClient {
  socket: WebSocket;
  user: StoredUser;
  participant: RemoteParticipant;
  lastMoveMs: number;
  lastChatMs: number;
  alive: boolean;
}

const MAX_ROOM_HISTORY = 40;
const HEARTBEAT_INTERVAL_MS = 15_000;
const MOVE_RATE_LIMIT_MS = 75; // ~13 Hz ceiling per socket
const CHAT_RATE_LIMIT_MS = 350;

function parseCookieToken(cookieHeader: string | undefined, cookieName: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === cookieName) {
      const value = part.slice(idx + 1).trim();
      if (!value) return undefined;
      try {
        return decodeURIComponent(value);
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

function normalizeDistrict(val: unknown): MasterplanDistrictId {
  const valid = new Set<MasterplanDistrictId>([
    'central-nexus',
    'project-district',
    'task-court',
    'archive',
    'observatory',
    'commons',
    'frontier',
    'exchange',
    'the-academy',
  ]);
  return typeof val === 'string' && valid.has(val as MasterplanDistrictId)
    ? (val as MasterplanDistrictId)
    : 'central-nexus';
}

export interface NocturneRealtimeHub {
  broadcastProjectUpdate: (
    projectSlug: string,
    kind: WorkspaceRealtimeEvent['kind'],
    summary: string,
    actorName: string,
  ) => void;
  getOnlineCount: () => number;
  close: () => void;
}

export function attachNocturneRealtimeHub(
  server: http.Server,
  store: PreviewStore,
  sessionCookieName = 'draftwork_session',
): NocturneRealtimeHub {
  const wss = new WebSocketServer({ noServer: true });
  const clients = new Set<ConnectedClient>();
  const roomHistory = new Map<string, RoomChatMessage[]>();

  function sendJson(socket: WebSocket, msg: ServerRealtimeMessage): void {
    if (socket.readyState !== WebSocket.OPEN) return;
    try {
      socket.send(JSON.stringify(msg));
    } catch {
      // Ignore broken pipe; heartbeat cleans up closed sockets
    }
  }

  function sharesProjectMembership(userA: string, userB: string): boolean {
    if (userA === userB) return true;
    const projects = store.listProjects(userA, false);
    for (const p of projects) {
      const detail = store.getProjectDetail(p.slug, userA);
      if (!detail) continue;
      const aMember = detail.ownerId === userA || detail.members.some((m) => m.userId === userA && m.membershipStatus === 'active');
      const bMember = detail.ownerId === userB || detail.members.some((m) => m.userId === userB && m.membershipStatus === 'active');
      if (aMember && bMember) return true;
    }
    return false;
  }

  function canAccessRoom(user: StoredUser, roomScope: string): { allowed: boolean; reason?: string } {
    if (!isValidRoomScope(roomScope)) {
      return { allowed: false, reason: 'Invalid room scope.' };
    }
    if (isPublicRoomScope(roomScope)) {
      return { allowed: true };
    }
    const slug = extractProjectSlugFromScope(roomScope);
    if (!slug) return { allowed: false, reason: 'Invalid project room.' };
    const project = store.findProjectBySlug(slug);
    if (!project) return { allowed: false, reason: 'Project room not found.' };
    const membership = store.getMembership(project.id, user.id);
    const isAdmin = user.platformRole === 'admin';
    const isOwner = project.ownerId === user.id;
    const isActiveMember = Boolean(membership && membership.membershipStatus === 'active');
    if (isAdmin || isOwner || isActiveMember) {
      return { allowed: true };
    }
    return { allowed: false, reason: 'Active project membership is required to join this studio room.' };
  }

  function canViewerSeeParticipant(viewer: StoredUser, target: RemoteParticipant): boolean {
    if (viewer.id === target.userId) return true;
    if (target.visibility === 'invisible') return false;
    if (target.visibility === 'team' && !sharesProjectMembership(viewer.id, target.userId)) {
      return false;
    }
    if (!isPublicRoomScope(target.roomScope)) {
      const check = canAccessRoom(viewer, target.roomScope);
      if (!check.allowed) return false;
    }
    return true;
  }

  /** Deduplicated participant list per userId so multi-tab sessions never spawn duplicate avatars */
  function buildSnapshotFor(viewer: StoredUser): RemoteParticipant[] {
    const byUserId = new Map<string, RemoteParticipant>();
    for (const c of clients) {
      if (!canViewerSeeParticipant(viewer, c.participant)) continue;
      const existing = byUserId.get(c.participant.userId);
      if (!existing || c.participant.updatedAt > existing.updatedAt) {
        byUserId.set(c.participant.userId, c.participant);
      }
    }
    return Array.from(byUserId.values());
  }

  function broadcastPresenceUpdate(sender: ConnectedClient): void {
    for (const peer of clients) {
      if (canViewerSeeParticipant(peer.user, sender.participant)) {
        sendJson(peer.socket, { type: 'presence:update', participant: sender.participant });
      } else if (peer.user.id !== sender.user.id) {
        sendJson(peer.socket, { type: 'presence:leave', userId: sender.user.id });
      }
    }
  }

  function hasOtherVisibleSocket(userId: string, excluding: ConnectedClient): boolean {
    for (const c of clients) {
      if (c !== excluding && c.user.id === userId) return true;
    }
    return false;
  }

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== NOCTURNE_WS_PATH) return;

    const cookieToken = parseCookieToken(req.headers.cookie, sessionCookieName);
    const queryToken = url.searchParams.get('token') ?? undefined;
    const authHeader = req.headers.authorization;
    const bearerToken = authHeader?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
    const user = store.resolveSession(bearerToken ?? cookieToken ?? queryToken);

    if (!user) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, user);
    });
  });

  wss.on('connection', (socket: WebSocket, user: StoredUser) => {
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
      updatedAt: Date.now(),
    };

    const client: ConnectedClient = {
      socket,
      user,
      participant: initialParticipant,
      lastMoveMs: 0,
      lastChatMs: 0,
      alive: true,
    };
    clients.add(client);

    // Send initial authorized presence snapshot & current room chat history
    sendJson(socket, {
      type: 'presence:snapshot',
      selfUserId: user.id,
      participants: buildSnapshotFor(user),
    });
    sendJson(socket, {
      type: 'room:history',
      roomScope: initialParticipant.roomScope,
      messages: roomHistory.get(initialParticipant.roomScope) ?? [],
    });
    broadcastPresenceUpdate(client);

    socket.on('pong', () => {
      client.alive = true;
    });

    socket.on('message', (rawBuf) => {
      if (rawBuf instanceof Buffer && rawBuf.length > 8192) return;
      let msg: ClientRealtimeMessage;
      try {
        msg = JSON.parse(String(rawBuf)) as ClientRealtimeMessage;
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;
      const now = Date.now();

      if (msg.type === 'room:join') {
        const access = canAccessRoom(user, msg.roomScope);
        if (!access.allowed) {
          sendJson(socket, {
            type: 'room:error',
            roomScope: String(msg.roomScope ?? ''),
            message: access.reason ?? 'Access denied for this room.',
          });
          return;
        }
        client.participant.roomScope = msg.roomScope;
        client.participant.districtId = normalizeDistrict(msg.districtId);
        client.participant.roomId = sanitizeRealtimeText(msg.roomId, 64) || 'cn-arrival-atrium';
        client.participant.updatedAt = now;
        sendJson(socket, {
          type: 'room:history',
          roomScope: msg.roomScope,
          messages: roomHistory.get(msg.roomScope) ?? [],
        });
        broadcastPresenceUpdate(client);
        return;
      }

      if (msg.type === 'presence:move') {
        if (now - client.lastMoveMs < MOVE_RATE_LIMIT_MS) return;
        client.lastMoveMs = now;
        client.participant.x = clampCoord(msg.x);
        client.participant.y = clampCoord(msg.y, 180);
        client.participant.z = clampCoord(msg.z);
        client.participant.yaw = clampCoord(msg.yaw, Math.PI * 8);
        client.participant.districtId = normalizeDistrict(msg.districtId);
        client.participant.roomId = sanitizeRealtimeText(msg.roomId, 64) || client.participant.roomId;
        client.participant.updatedAt = now;
        broadcastPresenceUpdate(client);
        return;
      }

      if (msg.type === 'presence:status') {
        const validAvail: readonly PresenceAvailability[] = ['available', 'busy', 'focusing', 'away'];
        const validVis: readonly PresenceVisibility[] = ['everyone', 'team', 'invisible'];
        if (validAvail.includes(msg.availability)) {
          client.participant.availability = msg.availability;
        }
        if (validVis.includes(msg.visibility)) {
          client.participant.visibility = msg.visibility;
        }
        if (typeof msg.avatarColorHex === 'number' && AVATAR_COAT_PALETTE.includes(msg.avatarColorHex)) {
          client.participant.avatarColorHex = msg.avatarColorHex;
        }
        client.participant.statusMessage = sanitizeRealtimeText(msg.statusMessage, MAX_STATUS_MESSAGE_LEN);
        client.participant.updatedAt = now;
        broadcastPresenceUpdate(client);
        return;
      }

      if (msg.type === 'room:chat') {
        if (now - client.lastChatMs < CHAT_RATE_LIMIT_MS) return;
        client.lastChatMs = now;
        const access = canAccessRoom(user, msg.roomScope);
        if (!access.allowed) {
          sendJson(socket, {
            type: 'room:error',
            roomScope: String(msg.roomScope ?? ''),
            message: access.reason ?? 'You cannot post in this room.',
          });
          return;
        }
        const text = sanitizeRealtimeText(msg.text, MAX_CHAT_MESSAGE_LEN);
        if (!text) return;
        const chatMsg: RoomChatMessage = {
          id: crypto.randomUUID(),
          roomScope: msg.roomScope,
          userId: user.id,
          username: user.username,
          displayName: user.displayName,
          text,
          createdAt: new Date(now).toISOString(),
        };
        const existingHist = roomHistory.get(msg.roomScope) ?? [];
        const nextHist = [...existingHist, chatMsg].slice(-MAX_ROOM_HISTORY);
        roomHistory.set(msg.roomScope, nextHist);

        for (const peer of clients) {
          if (peer.participant.roomScope === msg.roomScope && canAccessRoom(peer.user, msg.roomScope).allowed) {
            sendJson(peer.socket, { type: 'room:chat', message: chatMsg });
          }
        }
        return;
      }

      if (msg.type === 'room:invite') {
        const access = canAccessRoom(user, msg.roomScope);
        if (!access.allowed) {
          sendJson(socket, {
            type: 'room:error',
            roomScope: String(msg.roomScope ?? ''),
            message: access.reason ?? 'Cannot invite to a room you do not have access to.',
          });
          return;
        }
        const safeRoute = typeof msg.route === 'string' && msg.route.startsWith('/') && !msg.route.startsWith('//')
          ? msg.route.slice(0, 180)
          : '/';
        const invite = {
          id: crypto.randomUUID(),
          fromUserId: user.id,
          fromDisplayName: user.displayName,
          roomScope: msg.roomScope,
          roomLabel: sanitizeRealtimeText(msg.roomLabel, 80) || 'Shared room',
          route: safeRoute,
          at: new Date(now).toISOString(),
        };
        for (const peer of clients) {
          if (peer.user.id === msg.targetUserId && canAccessRoom(peer.user, msg.roomScope).allowed) {
            sendJson(peer.socket, { type: 'room:invite', invite });
          }
        }
      }
    });

    socket.on('close', () => {
      clients.delete(client);
      if (!hasOtherVisibleSocket(user.id, client)) {
        for (const peer of clients) {
          sendJson(peer.socket, { type: 'presence:leave', userId: user.id });
        }
      }
    });
  });

  const heartbeat = setInterval(() => {
    for (const c of clients) {
      if (!c.alive) {
        c.socket.terminate();
        clients.delete(c);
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

  return {
    broadcastProjectUpdate(projectSlug, kind, summary, actorName) {
      const targetScope = `project:${projectSlug}`;
      const evt: WorkspaceRealtimeEvent = {
        projectSlug,
        kind,
        summary: sanitizeRealtimeText(summary, 160),
        actorName: sanitizeRealtimeText(actorName, 64),
        at: new Date().toISOString(),
      };
      for (const peer of clients) {
        const check = canAccessRoom(peer.user, targetScope);
        if (check.allowed) {
          sendJson(peer.socket, { type: 'workspace:event', event: evt });
        }
      }
    },
    getOnlineCount() {
      const uniqueVisible = new Set<string>();
      for (const c of clients) {
        if (c.participant.visibility !== 'invisible') {
          uniqueVisible.add(c.user.id);
        }
      }
      return uniqueVisible.size;
    },
    close() {
      clearInterval(heartbeat);
      for (const c of clients) {
        c.socket.close();
      }
      clients.clear();
      wss.close();
    },
  };
}
