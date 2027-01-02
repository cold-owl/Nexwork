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
import {
  sanitizeAvatarAppearance,
  sanitizeVehicleAppearance,
  type AvatarAppearance,
  type VehicleAppearance,
} from './nocturneCustomization.ts';

export type PlayerMovementForm = 'character' | 'vehicle';

/** Generous server movement envelopes accounting for dash/boost & frame jitter. */
export const MAX_SERVER_PLAYER_SPEED_MPS = 22;
export const MAX_SERVER_VEHICLE_SPEED_MPS = 52;
export const MAX_SERVER_TELEPORT_SLACK_M = 8.0;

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

/** Server-side spatial interest radius for high-frequency compact position deltas (40m buffer beyond 120m client avatar draw distance). */
export const SPATIAL_INTEREST_RADIUS_M = 160;
/** Periodic session-validity re-verification window for high-frequency presence:move sockets (keeps D1 near zero while bounding revocation window). */
export const SESSION_RECHECK_INTERVAL_MS = 15_000;
/** Short-lived server-authoritative permission cache TTL (explicitly invalidated on membership/session revocation). */
export const PERMISSION_CACHE_TTL_MS = 15_000;
export const PERMISSION_CACHE_MAX_ENTRIES = 4_096;
/** Hard cap on in-memory per-room/per-user rate-limit buckets to prevent unbounded memory growth. */
export const MAX_RATE_LIMIT_BUCKETS = 2_000;

/** Client-side movement dead-band thresholds to eliminate stationary jitter packets. */
export const MOVE_DEADBAND_M = 0.04;
export const MOVE_YAW_DEADBAND_RAD = 0.025;
/** Periodic refresh interval so active stationary avatars keep their server presence TTL warm. */
export const MAX_SILENT_MOVE_MS = 10_000;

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
  worldMultiplayer?: {
    enabled: boolean;
    maxPlayersPerServer: number;
    directoryConfigured: boolean;
  };
}

export interface RealtimeTicketResponse {
  ticket: string;
  expiresAt: string;
  wsPath: string;
  /** Absolute WS/WSS URL for split frontend/API deployments; preview may omit it. */
  wsUrl?: string;
  mode: 'durable-objects' | 'preview-memory';
  /** World server instance ID when ticket is bound to a 25-player NOCTURNE World server; null/omitted for Work/global hub. */
  serverId?: string | null;
  reservationId?: string | null;
}

export interface RemoteParticipant {
  userId: string;
  username: string;
  displayName: string;
  avatarColorHex: number;
  avatarAppearance?: AvatarAppearance;
  vehicleAppearance?: VehicleAppearance;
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
  form?: PlayerMovementForm;
  vx?: number;
  vy?: number;
  vz?: number;
  vehicleSpeedMps?: number;
  /** Optional World session flag (`false` when signed-in user exited 3D World). */
  inWorld?: boolean;
  /** Optional NOCTURNE World server instance identity (`null`/omitted on Work/global hub). */
  serverId?: string | null;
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
  form?: PlayerMovementForm;
  vx?: number;
  vy?: number;
  vz?: number;
  vehicleSpeedMps?: number;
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
  serverId?: string | null;
  serverName?: string | null;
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
      form?: PlayerMovementForm;
      vx?: number;
      vy?: number;
      vz?: number;
      vehicleSpeedMps?: number;
    }
  | {
      type: 'presence:status';
      availability: PresenceAvailability;
      visibility: PresenceVisibility;
      statusMessage: string;
      avatarColorHex: number;
      avatarAppearance?: AvatarAppearance;
      vehicleAppearance?: VehicleAppearance;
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
      serverId?: string | null;
      maxPlayers?: number | null;
      serverTime?: number;
    }
  | {
      type: 'presence:update';
      participant: RemoteParticipant;
    }
  | PresencePositionUpdate
  | {
      type: 'presence:correction';
      x: number;
      y: number;
      z: number;
      yaw: number;
      reason: string;
      serverTime: number;
    }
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
 * Prune expired entries from a rate-limit bucket map and cap its total size
 * using insertion-order eviction so attacker-supplied keys cannot leak memory.
 */
export function pruneRateLimitBuckets(
  buckets: Map<string, number[]>,
  nowMs: number,
  windowMs: number,
  maxBuckets = MAX_RATE_LIMIT_BUCKETS,
): number {
  const cutoff = nowMs - windowMs;
  let removed = 0;
  for (const [key, timestamps] of buckets) {
    let hasFresh = false;
    for (let i = timestamps.length - 1; i >= 0; i -= 1) {
      if (Number.isFinite(timestamps[i]) && timestamps[i]! > cutoff) {
        hasFresh = true;
        break;
      }
    }
    if (!hasFresh) {
      buckets.delete(key);
      removed += 1;
    }
  }
  while (buckets.size > maxBuckets) {
    const oldestKey = buckets.keys().next().value;
    if (oldestKey === undefined) break;
    buckets.delete(oldestKey);
    removed += 1;
  }
  return removed;
}

/**
 * Bounded TTL cache with LRU-style insertion refresh and prefix invalidation.
 * Used for short-lived, explicitly invalidated server authorization checks.
 */
export class BoundedTtlCache<V> {
  private readonly store = new Map<string, { value: V; expiresAtMs: number }>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;

  constructor(ttlMs = PERMISSION_CACHE_TTL_MS, maxEntries = PERMISSION_CACHE_MAX_ENTRIES) {
    this.ttlMs = Math.max(0, ttlMs);
    this.maxEntries = Math.max(1, Math.floor(maxEntries));
  }

  get(key: string, nowMs: number): V | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (nowMs >= entry.expiresAtMs) {
      this.store.delete(key);
      return undefined;
    }
    // Refresh recency for LRU eviction
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, value: V, nowMs: number): void {
    if (this.ttlMs <= 0) return;
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) this.store.delete(oldestKey);
    }
    this.store.set(key, { value, expiresAtMs: nowMs + this.ttlMs });
  }

  delete(key: string): boolean {
    return this.store.delete(key);
  }

  deleteMatching(predicate: (key: string) => boolean): number {
    let removed = 0;
    for (const key of Array.from(this.store.keys())) {
      if (predicate(key)) {
        this.store.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  pruneExpired(nowMs: number): number {
    let removed = 0;
    for (const [key, entry] of this.store) {
      if (nowMs >= entry.expiresAtMs) {
        this.store.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  clear(): void {
    this.store.clear();
  }

  get size(): number {
    return this.store.size;
  }
}

/**
 * Spatial interest test for high-frequency compact `presence:position` deltas.
 * Always pair with server-authoritative authorization (`canViewerSeeParticipant`):
 * proximity NEVER grants access to private project rooms or invisible users.
 */
export function isWithinSpatialInterest(
  viewer: Pick<RemoteParticipant, 'x' | 'z' | 'roomScope' | 'roomId'>,
  sender: Pick<RemoteParticipant, 'x' | 'z' | 'roomScope' | 'roomId'>,
  radiusM = SPATIAL_INTEREST_RADIUS_M,
): boolean {
  // Always keep authorized peers inside the same named private project room synced.
  if (
    !isPublicRoomScope(sender.roomScope) &&
    viewer.roomScope === sender.roomScope &&
    sender.roomId !== '' &&
    viewer.roomId === sender.roomId
  ) {
    return true;
  }
  const dx = viewer.x - sender.x;
  const dz = viewer.z - sender.z;
  return dx * dx + dz * dz <= radiusM * radiusM;
}

function roundTo(val: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(val * factor) / factor;
}

/**
 * Format a compact position-only update with reduced floating-point precision
 * (1 cm positional accuracy, ~0.06 deg yaw accuracy) to minimize JSON payload bytes.
 */
export function formatCompactPositionUpdate(participant: RemoteParticipant): PresencePositionUpdate {
  return {
    type: 'presence:position',
    userId: participant.userId,
    districtId: participant.districtId,
    roomId: participant.roomId,
    locationKind: participant.locationKind ?? null,
    buildingId: participant.buildingId ?? null,
    stationId: participant.stationId ?? null,
    x: roundTo(participant.x, 2),
    y: roundTo(participant.y, 2),
    z: roundTo(participant.z, 2),
    yaw: roundTo(participant.yaw, 3),
    ...(participant.form ? { form: participant.form } : {}),
    ...(typeof participant.vx === 'number' && Number.isFinite(participant.vx) ? { vx: roundTo(participant.vx, 2) } : {}),
    ...(typeof participant.vy === 'number' && Number.isFinite(participant.vy) ? { vy: roundTo(participant.vy, 2) } : {}),
    ...(typeof participant.vz === 'number' && Number.isFinite(participant.vz) ? { vz: roundTo(participant.vz, 2) } : {}),
    ...(typeof participant.vehicleSpeedMps === 'number' && Number.isFinite(participant.vehicleSpeedMps)
      ? { vehicleSpeedMps: roundTo(participant.vehicleSpeedMps, 2) }
      : {}),
    updatedAt: participant.updatedAt,
  };
}

export interface MoveSampleLike {
  x: number;
  y: number;
  z: number;
  yaw: number;
  districtId: MasterplanDistrictId;
  roomId: string;
  locationKind?: PhysicalLocationKind;
  buildingId?: string;
  stationId?: string;
  form?: PlayerMovementForm;
  vx?: number;
  vy?: number;
  vz?: number;
  vehicleSpeedMps?: number;
}

/**
 * Validate whether a reported player move is physically plausible relative to
 * the previous authoritative state. Allows discrete room/district/station
 * transitions (teleports, portals, transit arrival) and long idle gaps.
 */
export function validateMovementPlausibility(
  prev: {
    x: number;
    y: number;
    z: number;
    districtId: MasterplanDistrictId;
    roomId: string;
    form?: PlayerMovementForm;
    updatedAt: number;
  },
  next: {
    x: number;
    y: number;
    z: number;
    districtId: MasterplanDistrictId;
    roomId: string;
    form?: PlayerMovementForm;
  },
  nowMs: number,
): { allowed: boolean; speedMps: number; reason?: string } {
  const dtSec = (nowMs - prev.updatedAt) / 1000;
  // Allow discrete location transitions (portals, room travel, transit arrival) or stale resync.
  if (
    prev.districtId !== next.districtId ||
    prev.roomId !== next.roomId ||
    !Number.isFinite(dtSec) ||
    dtSec <= 0 ||
    dtSec > 3.5
  ) {
    return { allowed: true, speedMps: 0 };
  }
  const distXZ = Math.hypot(next.x - prev.x, next.z - prev.z);
  const distY = Math.abs(next.y - prev.y);
  const isVehicle = prev.form === 'vehicle' || next.form === 'vehicle';
  const maxSpeed = isVehicle ? MAX_SERVER_VEHICLE_SPEED_MPS : MAX_SERVER_PLAYER_SPEED_MPS;
  const allowedDist = maxSpeed * Math.max(0.05, dtSec) + MAX_SERVER_TELEPORT_SLACK_M;
  const speedMps = distXZ / Math.max(0.05, dtSec);
  if (distXZ > allowedDist) {
    return {
      allowed: false,
      speedMps,
      reason: `Exceeded max ${isVehicle ? 'vehicle' : 'player'} speed (${speedMps.toFixed(1)} m/s)`,
    };
  }
  if (distY > 24 + dtSec * 30) {
    return {
      allowed: false,
      speedMps,
      reason: `Vertical jump too large (${distY.toFixed(1)} m)`,
    };
  }
  return { allowed: true, speedMps };
}

/**
 * Returns true if two poses have the same discrete location and virtually
 * identical position/orientation (used for client dead-band and server dedupe).
 */
export function isEquivalentMovePose(
  prev: MoveSampleLike,
  next: MoveSampleLike,
  posEpsilonM = MOVE_DEADBAND_M,
  yawEpsilonRad = MOVE_YAW_DEADBAND_RAD,
): boolean {
  if (
    prev.districtId !== next.districtId ||
    prev.roomId !== next.roomId ||
    (prev.locationKind ?? undefined) !== (next.locationKind ?? undefined) ||
    (prev.buildingId ?? undefined) !== (next.buildingId ?? undefined) ||
    (prev.stationId ?? undefined) !== (next.stationId ?? undefined) ||
    (prev.form ?? 'character') !== (next.form ?? 'character')
  ) {
    return false;
  }
  const dx = next.x - prev.x;
  const dy = next.y - prev.y;
  const dz = next.z - prev.z;
  if (dx * dx + dy * dy + dz * dz > posEpsilonM * posEpsilonM) return false;
  let yawDiff = next.yaw - prev.yaw;
  while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
  while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
  return Math.abs(yawDiff) <= yawEpsilonRad;
}

/**
 * Client dead-band filter: suppresses redundant stationary jitter frames while
 * immediately sending discrete location changes and periodic keep-alive moves.
 */
export function hasSignificantMoveDelta(
  prev: (MoveSampleLike & { sentAtMs: number }) | null,
  next: MoveSampleLike,
  nowMs: number,
): boolean {
  if (!prev) return true;
  if (nowMs - prev.sentAtMs >= MAX_SILENT_MOVE_MS) return true;
  return !isEquivalentMovePose(prev, next, MOVE_DEADBAND_M, MOVE_YAW_DEADBAND_RAD);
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
    const form: PlayerMovementForm | undefined =
      record.form === 'vehicle' || record.form === 'character' ? record.form : undefined;
    const vx = typeof record.vx === 'number' && Number.isFinite(record.vx) ? clampCoord(record.vx, 80) : undefined;
    const vy = typeof record.vy === 'number' && Number.isFinite(record.vy) ? clampCoord(record.vy, 60) : undefined;
    const vz = typeof record.vz === 'number' && Number.isFinite(record.vz) ? clampCoord(record.vz, 80) : undefined;
    const vehicleSpeedMps =
      typeof record.vehicleSpeedMps === 'number' && Number.isFinite(record.vehicleSpeedMps)
        ? clampCoord(record.vehicleSpeedMps, 80)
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
        ...(form ? { form } : {}),
        ...(vx !== undefined ? { vx } : {}),
        ...(vy !== undefined ? { vy } : {}),
        ...(vz !== undefined ? { vz } : {}),
        ...(vehicleSpeedMps !== undefined ? { vehicleSpeedMps } : {}),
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
    const avatarAppearance =
      record.avatarAppearance && typeof record.avatarAppearance === 'object'
        ? sanitizeAvatarAppearance(record.avatarAppearance, avatarColorHex >= 0 ? avatarColorHex : undefined)
        : undefined;
    const vehicleAppearance =
      record.vehicleAppearance && typeof record.vehicleAppearance === 'object'
        ? sanitizeVehicleAppearance(record.vehicleAppearance)
        : undefined;
    return {
      ok: true,
      message: {
        type: 'presence:status',
        availability,
        visibility,
        statusMessage: sanitizeRealtimeText(record.statusMessage, MAX_STATUS_MESSAGE_LEN),
        avatarColorHex,
        ...(avatarAppearance ? { avatarAppearance } : {}),
        ...(vehicleAppearance ? { vehicleAppearance } : {}),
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
