/**
 * NOCTURNE Phase 4 — Production Real-Time Wire Protocol, Ticket Contracts & Safety Helpers.
 *
 * Shared pure TypeScript types and validators used by:
 *   - Cloudflare Workers + Durable Objects (`workers/src/realtime.ts`, `workers/src/realtimeDo.ts`)
 *   - Express preview WebSocket hub (`server/realtimeHub.ts`)
 *   - Browser realtime client (`src/app/RealtimeContext.tsx`)
 */

import type { MasterplanDistrictId } from './nocturneMasterplan.ts';
import type { PresenceAvailability, PresenceVisibility } from './nocturnePersonalization.ts';

export const NOCTURNE_WS_PATH = '/ws/nocturne';
export const REALTIME_STATUS_ENDPOINT = '/api/realtime/status';
export const REALTIME_TICKET_ENDPOINT = '/api/realtime/ticket';

export const REALTIME_TICKET_TTL_SECONDS = 30;
export const MAX_WS_PAYLOAD_BYTES = 8_192;
export const MAX_CHAT_MESSAGE_LEN = 480;
export const MAX_STATUS_MESSAGE_LEN = 80;
export const MAX_ROOM_LABEL_LEN = 80;
export const MAX_ROUTE_LEN = 180;
export const MAX_ROOM_ID_LEN = 64;
export const MAX_ROOM_HISTORY = 40;
export const MAX_CONNECTIONS_PER_USER = 5;

export const MOVE_RATE_LIMIT_MS = 75; // ~13 Hz ceiling per socket
export const CHAT_RATE_LIMIT_MS = 350;
export const CHAT_RATE_WINDOW_MS = 10_000;
export const CHAT_RATE_LIMIT_MAX_PER_WINDOW = 10;
export const ROOM_CHAT_MAX_PER_WINDOW = 40;
export const TICKET_RATE_WINDOW_MS = 60_000;
export const TICKET_RATE_MAX_PER_WINDOW = 20;

export const PRESENCE_TTL_MS = 90_000;
export const CLIENT_HEARTBEAT_INTERVAL_MS = 30_000;

export type PhysicalLocationKind =
  | 'room'
  | 'atrium'
  | 'plaza'
  | 'transit-concourse'
  | 'transit-platform'
  | 'exterior';

export const VALID_LOCATION_KINDS: ReadonlySet<PhysicalLocationKind> = new Set<PhysicalLocationKind>([
  'room',
  'atrium',
  'plaza',
  'transit-concourse',
  'transit-platform',
  'exterior',
]);

/** Strict canonical identifier shape: lowercase ASCII, digits, hyphens, colons (max 64 chars). */
export const CANONICAL_LOCATION_ID_PATTERN = /^[a-z0-9][a-z0-9:-]{0,63}$/;

export function isValidPhysicalLocationKind(value: unknown): value is PhysicalLocationKind {
  return typeof value === 'string' && VALID_LOCATION_KINDS.has(value as PhysicalLocationKind);
}

export function isValidPhysicalLocationId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= MAX_ROOM_ID_LEN &&
    CANONICAL_LOCATION_ID_PATTERN.test(value)
  );
}

export const VALID_DISTRICTS: ReadonlySet<MasterplanDistrictId> = new Set<MasterplanDistrictId>([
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

export const VALID_AVAILABILITIES: ReadonlySet<PresenceAvailability> = new Set<PresenceAvailability>([
  'available',
  'busy',
  'focusing',
  'away',
]);

export const VALID_VISIBILITIES: ReadonlySet<PresenceVisibility> = new Set<PresenceVisibility>([
  'everyone',
  'team',
  'invisible',
]);

export type RealtimeTransportMode = 'durable-objects' | 'preview-memory' | 'unconfigured';

export interface RealtimeStatusResponse {
  available: boolean;
  mode: RealtimeTransportMode;
  transport: 'cloudflare-durable-objects' | 'express-ws-preview' | 'none';
  wsPath: string;
  ticketEndpoint: string;
  reason?: string;
}

export interface RealtimeTicketResponse {
  ticket: string;
  expiresAt: string;
  wsPath: string;
  mode: 'durable-objects' | 'preview-memory';
}

export interface RemoteParticipant {
  userId: string;
  username: string;
  displayName: string;
  avatarColorHex: number;
  availability: PresenceAvailability;
  visibility: PresenceVisibility;
  statusMessage: string;
  districtId: MasterplanDistrictId;
  roomId: string;
  locationKind?: PhysicalLocationKind;
  buildingId?: string;
  stationId?: string;
  roomScope: string; // e.g. "public:central-nexus" or "project:kestrel-spatial-engine"
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Optional World session flag (`false` when signed-in user exited 3D World). */
  inWorld?: boolean;
  updatedAt: number;
}

/**
 * Compact high-frequency update for an existing participant. Stable profile,
 * privacy, and room metadata stays in the initial snapshot / presence:update.
 * Nullable location metadata explicitly clears fields after leaving a building
 * or transit platform.
 */
export interface PresencePositionUpdate {
  type: 'presence:position';
  userId: string;
  districtId: MasterplanDistrictId;
  roomId: string;
  locationKind: PhysicalLocationKind | null;
  buildingId: string | null;
  stationId: string | null;
  x: number;
  y: number;
  z: number;
  yaw: number;
  updatedAt: number;
}

export interface RoomChatMessage {
  id: string;
  roomScope: string;
  userId: string;
  username: string;
  displayName: string;
  text: string;
  createdAt: string;
}

export interface WorkspaceRealtimeEvent {
  projectSlug: string;
  kind: 'task_created' | 'task_updated' | 'task_comment' | 'milestone_updated' | 'discussion_created' | 'discussion_comment';
  summary: string;
  actorName: string;
  at: string;
}

export interface RoomInviteEvent {
  id: string;
  fromUserId: string;
  fromDisplayName: string;
  roomScope: string;
  roomLabel: string;
  route: string;
  at: string;
}

export type ClientRealtimeMessage =
  | {
      type: 'room:join';
      roomScope: string;
      districtId: MasterplanDistrictId;
      roomId: string;
      locationKind?: PhysicalLocationKind;
      buildingId?: string;
      stationId?: string;
    }
  | {
      type: 'presence:move';
      x: number;
      y: number;
      z: number;
      yaw: number;
      districtId: MasterplanDistrictId;
      roomId: string;
      locationKind?: PhysicalLocationKind;
      buildingId?: string;
      stationId?: string;
    }
  | {
      type: 'presence:status';
      availability: PresenceAvailability;
      visibility: PresenceVisibility;
      statusMessage: string;
      avatarColorHex: number;
    }
  | {
      type: 'presence:heartbeat';
    }
  | {
      type: 'room:chat';
      roomScope: string;
      text: string;
    }
  | {
      type: 'room:invite';
      targetUserId: string;
      roomScope: string;
      roomLabel: string;
      route: string;
    }
  | {
      type: 'world:leave';
    };

export type ServerRealtimeMessage =
  | {
      type: 'presence:snapshot';
      selfUserId: string;
      participants: RemoteParticipant[];
    }
  | {
      type: 'presence:update';
      participant: RemoteParticipant;
    }
  | PresencePositionUpdate
  | {
      type: 'presence:leave';
      userId: string;
    }
  | {
      type: 'presence:pong';
      serverTime: number;
    }
  | {
      type: 'room:history';
      roomScope: string;
      messages: RoomChatMessage[];
    }
  | {
      type: 'room:chat';
      message: RoomChatMessage;
    }
  | {
      type: 'room:error';
      roomScope: string;
      message: string;
    }
  | {
      type: 'room:invite';
      invite: RoomInviteEvent;
    }
  | {
      type: 'workspace:event';
      event: WorkspaceRealtimeEvent;
    }
  | {
      type: 'connection:revoked';
      reason: string;
    };

const utf8Encoder = new TextEncoder();

export function sanitizeRealtimeText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, maxLen);
}

export function normalizeDistrictId(val: unknown): MasterplanDistrictId {
  return typeof val === 'string' && VALID_DISTRICTS.has(val as MasterplanDistrictId)
    ? (val as MasterplanDistrictId)
    : 'central-nexus';
}

export function isValidRoomScope(scope: unknown): scope is string {
  if (typeof scope !== 'string') return false;
  return /^(public|project):[a-z0-9][a-z0-9._-]{0,95}$/i.test(scope);
}

export function isPublicRoomScope(scope: string): boolean {
  return scope.startsWith('public:');
}

export function extractProjectSlugFromScope(scope: string): string | null {
  if (!scope.startsWith('project:')) return null;
  const slug = scope.slice('project:'.length).trim();
  return slug || null;
}

export function isSafeInternalRoute(route: unknown): string {
  if (typeof route !== 'string') return '/';
  const trimmed = route.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) {
    return '/';
  }
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return '/';
  return trimmed.slice(0, MAX_ROUTE_LEN);
}

export function clampCoord(val: unknown, maxAbs = 3200): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return 0;
  return Math.max(-maxAbs, Math.min(maxAbs, Number(val.toFixed(3))));
}

export function interpolateAngle(current: number, target: number, factor: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * Math.max(0, Math.min(1, factor));
}

export function isPresenceFresh(updatedAtMs: number, nowMs: number, ttlMs = PRESENCE_TTL_MS): boolean {
  if (!Number.isFinite(updatedAtMs) || updatedAtMs <= 0) return false;
  return nowMs - updatedAtMs <= ttlMs;
}

/**
 * Pure sliding-window rate limiter.
 * Returns `{ allowed, nextTimestamps }` without retaining unbounded history.
 */
export function checkSlidingWindowRateLimit(
  timestamps: readonly number[],
  nowMs: number,
  windowMs: number,
  maxCount: number,
): { allowed: boolean; nextTimestamps: number[] } {
  const cutoff = nowMs - windowMs;
  const pruned = timestamps.filter((t) => Number.isFinite(t) && t > cutoff);
  if (pruned.length >= maxCount) {
    return { allowed: false, nextTimestamps: pruned.slice(-maxCount) };
  }
  pruned.push(nowMs);
  return { allowed: true, nextTimestamps: pruned.slice(-maxCount) };
}

/**
 * Exact Origin validation for WebSocket handshakes and ticket requests.
 * Never accepts `null`, wildcard `*`, malformed URLs, or missing Origin.
 */
export function normalizeExactOrigin(rawOrigin: string | null | undefined): string | null {
  if (!rawOrigin || typeof rawOrigin !== 'string') return null;
  const trimmed = rawOrigin.trim();
  if (!trimmed || trimmed === 'null' || trimmed === '*') return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.origin !== trimmed) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function isAllowedWsOrigin(
  rawOrigin: string | null | undefined,
  allowedOrigins: readonly string[],
): string | null {
  const origin = normalizeExactOrigin(rawOrigin);
  if (!origin) return null;
  for (const candidate of allowedOrigins) {
    const normalizedCandidate = normalizeExactOrigin(candidate);
    if (normalizedCandidate && normalizedCandidate === origin) {
      return origin;
    }
  }
  return null;
}

export type ParseClientMessageResult =
  | { ok: true; message: ClientRealtimeMessage }
  | { ok: false; error: string };

export function parseAndValidateClientMessage(raw: string | ArrayBuffer | Uint8Array): ParseClientMessageResult {
  let text: string;
  let byteLength: number;

  if (typeof raw === 'string') {
    byteLength = utf8Encoder.encode(raw).byteLength;
    text = raw;
  } else if (raw instanceof ArrayBuffer) {
    byteLength = raw.byteLength;
    if (byteLength > MAX_WS_PAYLOAD_BYTES) {
      return { ok: false, error: 'Payload exceeds maximum allowed size.' };
    }
    text = new TextDecoder().decode(raw);
  } else if (ArrayBuffer.isView(raw)) {
    byteLength = raw.byteLength;
    if (byteLength > MAX_WS_PAYLOAD_BYTES) {
      return { ok: false, error: 'Payload exceeds maximum allowed size.' };
    }
    text = new TextDecoder().decode(raw);
  } else {
    return { ok: false, error: 'Unsupported frame format.' };
  }

  if (byteLength > MAX_WS_PAYLOAD_BYTES) {
    return { ok: false, error: 'Payload exceeds maximum allowed size.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: 'Invalid JSON payload.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Message must be a JSON object.' };
  }

  const record = parsed as Record<string, unknown>;
  const type = record.type;

  if (type === 'presence:heartbeat') {
    return { ok: true, message: { type: 'presence:heartbeat' } };
  }

  if (type === 'world:leave') {
    return { ok: true, message: { type: 'world:leave' } };
  }

  if (type === 'room:join') {
    if (!isValidRoomScope(record.roomScope)) {
      return { ok: false, error: 'Invalid room scope.' };
    }
    const locationKind = isValidPhysicalLocationKind(record.locationKind)
      ? record.locationKind
      : undefined;
    const buildingId = isValidPhysicalLocationId(record.buildingId)
      ? record.buildingId
      : undefined;
    const stationId = isValidPhysicalLocationId(record.stationId)
      ? record.stationId
      : undefined;
    return {
      ok: true,
      message: {
        type: 'room:join',
        roomScope: record.roomScope,
        districtId: normalizeDistrictId(record.districtId),
        roomId: isValidPhysicalLocationId(record.roomId) ? record.roomId : 'cn-arrival-atrium',
        ...(locationKind ? { locationKind } : {}),
        ...(buildingId ? { buildingId } : {}),
        ...(stationId ? { stationId } : {}),
      },
    };
  }

  if (type === 'presence:move') {
    const locationKind = isValidPhysicalLocationKind(record.locationKind)
      ? record.locationKind
      : undefined;
    const buildingId = isValidPhysicalLocationId(record.buildingId)
      ? record.buildingId
      : undefined;
    const stationId = isValidPhysicalLocationId(record.stationId)
      ? record.stationId
      : undefined;
    return {
      ok: true,
      message: {
        type: 'presence:move',
        x: clampCoord(record.x),
        y: clampCoord(record.y, 180),
        z: clampCoord(record.z),
        yaw: clampCoord(record.yaw, Math.PI * 8),
        districtId: normalizeDistrictId(record.districtId),
        roomId: isValidPhysicalLocationId(record.roomId) ? record.roomId : '',
        ...(locationKind ? { locationKind } : {}),
        ...(buildingId ? { buildingId } : {}),
        ...(stationId ? { stationId } : {}),
      },
    };
  }

  if (type === 'presence:status') {
    const availability = VALID_AVAILABILITIES.has(record.availability as PresenceAvailability)
      ? (record.availability as PresenceAvailability)
      : 'available';
    const visibility = VALID_VISIBILITIES.has(record.visibility as PresenceVisibility)
      ? (record.visibility as PresenceVisibility)
      : 'everyone';
    const avatarColorHex =
      typeof record.avatarColorHex === 'number' && Number.isInteger(record.avatarColorHex)
        ? record.avatarColorHex
        : -1;
    return {
      ok: true,
      message: {
        type: 'presence:status',
        availability,
        visibility,
        statusMessage: sanitizeRealtimeText(record.statusMessage, MAX_STATUS_MESSAGE_LEN),
        avatarColorHex,
      },
    };
  }

  if (type === 'room:chat') {
    if (!isValidRoomScope(record.roomScope)) {
      return { ok: false, error: 'Invalid room scope.' };
    }
    const cleanText = sanitizeRealtimeText(record.text, MAX_CHAT_MESSAGE_LEN);
    if (!cleanText) {
      return { ok: false, error: 'Chat message cannot be empty.' };
    }
    return {
      ok: true,
      message: {
        type: 'room:chat',
        roomScope: record.roomScope,
        text: cleanText,
      },
    };
  }

  if (type === 'room:invite') {
    if (!isValidRoomScope(record.roomScope)) {
      return { ok: false, error: 'Invalid room scope.' };
    }
    if (typeof record.targetUserId !== 'string' || !record.targetUserId.trim() || record.targetUserId.length > 128) {
      return { ok: false, error: 'Invalid invite target.' };
    }
    return {
      ok: true,
      message: {
        type: 'room:invite',
        targetUserId: record.targetUserId.trim(),
        roomScope: record.roomScope,
        roomLabel: sanitizeRealtimeText(record.roomLabel, MAX_ROOM_LABEL_LEN) || 'Shared room',
        route: isSafeInternalRoute(record.route),
      },
    };
  }

  return { ok: false, error: 'Unsupported realtime message type.' };
}
