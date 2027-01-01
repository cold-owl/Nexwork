/**
 * Pure TypeScript controller for remote player avatars in Draftwork World.
 *
 * Zero Three.js / DOM / React imports so spawning, self-exclusion, location &
 * visibility filtering, interpolation, stale pruning, LOD budgets, and cleanup
 * are deterministically unit-testable via `node --test`.
 */

import {
  createInitialCharacterAnimState,
  resolveAvatarCoatColor,
  stepCharacterAnimation,
  type CharacterAnimState,
  type CharacterPose,
} from './localPlayerCharacter.ts';
import type { MasterplanDistrictId } from './nocturneMasterplan.ts';
import type { PresenceAvailability, PresenceVisibility } from './nocturnePersonalization.ts';
import type { PlayerMovementForm, PresencePositionUpdate, RemoteParticipant } from './nocturneRealtime.ts';
import {
  sanitizeAvatarAppearance,
  sanitizeVehicleAppearance,
  type AvatarAppearance,
  type VehicleAppearance,
} from './nocturneCustomization.ts';
import {
  PRESENCE_TTL_MS,
  VALID_DISTRICTS,
  isValidPhysicalLocationId,
} from './nocturneRealtime.ts';
import { dampAngleRad, dampScalar, shortestAngleDeltaRad } from './thirdPersonCamera.ts';

export const REMOTE_AVATAR_STALE_TTL_MS = PRESENCE_TTL_MS;
export const REMOTE_AVATAR_MAX_VISIBLE = 24;
export const REMOTE_AVATAR_MAX_FULL_DETAIL = 12;
export const REMOTE_AVATAR_SIMPLIFIED_DISTANCE_M = 28;
export const REMOTE_AVATAR_LOD_HYSTERESIS_M = 3.5;
export const REMOTE_AVATAR_MAX_DISTANCE_M = 120;
export const REMOTE_AVATAR_TELEPORT_SNAP_M = 12;
export const REMOTE_AVATAR_POSITION_LAMBDA = 9.5;
export const REMOTE_AVATAR_YAW_LAMBDA = 11.0;
export const REMOTE_AVATAR_IDLE_TIMEOUT_MS = 650;
export const REMOTE_AVATAR_MAX_DERIVED_SPEED_MPS = 8.0;
/** Bounded dead-reckoning extrapolation horizon between compact position packets (~2 ticks at 13 Hz). */
export const REMOTE_AVATAR_MAX_EXTRAPOLATION_SEC = 0.16;
/** Stop extrapolating and converge cleanly to the last authoritative pose after updates pause. */
export const REMOTE_AVATAR_EXTRAPOLATION_HOLD_MS = 220;
/** Hard cap on predicted offset (m) so lag spikes never overshoot avatars through walls. */
export const REMOTE_AVATAR_MAX_PREDICTION_OFFSET_M = 1.0;
export const REMOTE_AVATAR_WORLD_HALF_EXTENT_M = 3_200;
export const REMOTE_AVATAR_MIN_Y_M = -40;
export const REMOTE_AVATAR_MAX_Y_M = 400;
/** Throttle idle breathing animation redraws to ~8 Hz so stationary peers don't burn 60 FPS. */
export const REMOTE_AVATAR_IDLE_RENDER_INTERVAL_MS = 125;

export type RemoteAvatarLod = 'full' | 'simplified' | 'culled';

export interface RemoteAvatarRuntimeState {
  userId: string;
  username: string;
  displayName: string;
  coatColorHex: number;
  avatarAppearance: AvatarAppearance;
  vehicleAppearance: VehicleAppearance;
  form: PlayerMovementForm;
  vehicleSpeedMps: number;
  availability: PresenceAvailability;
  visibility: PresenceVisibility;
  districtId: MasterplanDistrictId;
  roomId: string;
  roomScope: string;
  /** Interpolated world position currently rendered. */
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Authoritative target pose received from realtime updates. */
  targetX: number;
  targetY: number;
  targetZ: number;
  targetYaw: number;
  /** Clamped velocity (m/s) derived from consecutive authoritative updates for dead-reckoning. */
  velX: number;
  velY: number;
  velZ: number;
  /** Derived movement speed (m/s) for procedural idle/walk/run animation. */
  derivedSpeedMps: number;
  isMoving: boolean;
  /** Local wall-clock timestamp (ms) when we last received a network update. */
  lastReceivedAtMs: number;
  /** Server-reported updatedAt timestamp (ms) for the latest authoritative pose. */
  sourceUpdatedAtMs: number;
  /** Last full participant snapshot accepted for identity/privacy metadata. */
  metadataUpdatedAtMs: number;
  /** Distance from the viewer camera (m) computed on the last step. */
  distanceToViewerM: number;
  lod: RemoteAvatarLod;
  anim: CharacterAnimState;
  lastPose: CharacterPose | null;
}

export interface RemoteAvatarBudgetConfig {
  maxVisible?: number;
  maxFullDetail?: number;
  simplifiedDistanceM?: number;
  maxDistanceM?: number;
  staleTtlMs?: number;
}

export interface RemoteAvatarRegistry {
  entries: Map<string, RemoteAvatarRuntimeState>;
  lastIdleRenderAtMs?: number;
}

// Reuse the per-registry working set across animation frames. A WeakMap keeps
// this implementation detail out of the public registry shape and releases the
// scratch buffer automatically when a world session is disposed.
const remoteAvatarStepScratch = new WeakMap<RemoteAvatarRegistry, RemoteAvatarRuntimeState[]>();

export interface RemoteAvatarSyncResult {
  spawned: string[];
  updated: string[];
  removed: string[];
  ignored: number;
}

export interface RemoteAvatarStepResult {
  removedStale: string[];
  totalCount: number;
  visibleCount: number;
  fullDetailCount: number;
  simplifiedCount: number;
  culledCount: number;
  needsRender: boolean;
}

export function createRemoteAvatarRegistry(): RemoteAvatarRegistry {
  return {
    entries: new Map<string, RemoteAvatarRuntimeState>(),
  };
}

export function clearRemoteAvatarRegistry(registry: RemoteAvatarRegistry): string[] {
  const removed = Array.from(registry.entries.keys());
  registry.entries.clear();
  return removed;
}

/**
 * Validate whether a RemoteParticipant should be rendered as a remote 3D avatar.
 * Defense-in-depth against self-rendering, invisible users, stale packets,
 * invalid districts/roomIds, and malformed or out-of-bounds coordinates.
 */
export function isRenderableRemoteParticipant(
  participant: unknown,
  selfUserId: string | null | undefined,
  nowMs: number,
  options?: { staleTtlMs?: number },
): participant is RemoteParticipant {
  if (!participant || typeof participant !== 'object') return false;
  const p = participant as Partial<RemoteParticipant>;

  if (typeof p.userId !== 'string' || p.userId.trim().length === 0) return false;
  if (selfUserId && p.userId === selfUserId) return false;

  // Never render invisible participants or users who left the 3D World session
  if (p.visibility === 'invisible') return false;
  if (p.inWorld === false) return false;
  if (p.visibility !== 'everyone' && p.visibility !== 'team') return false;

  // Require valid canonical world location
  if (!p.districtId || !VALID_DISTRICTS.has(p.districtId)) return false;
  if (!isValidPhysicalLocationId(p.roomId)) return false;

  // Require finite in-bounds coordinates & yaw
  if (
    typeof p.x !== 'number' || !Number.isFinite(p.x) ||
    typeof p.y !== 'number' || !Number.isFinite(p.y) ||
    typeof p.z !== 'number' || !Number.isFinite(p.z) ||
    typeof p.yaw !== 'number' || !Number.isFinite(p.yaw)
  ) {
    return false;
  }

  if (
    Math.abs(p.x) > REMOTE_AVATAR_WORLD_HALF_EXTENT_M ||
    Math.abs(p.z) > REMOTE_AVATAR_WORLD_HALF_EXTENT_M ||
    p.y < REMOTE_AVATAR_MIN_Y_M ||
    p.y > REMOTE_AVATAR_MAX_Y_M
  ) {
    return false;
  }

  // Reject stale packets based on source updatedAt timestamp
  const staleTtlMs = options?.staleTtlMs ?? REMOTE_AVATAR_STALE_TTL_MS;
  if (typeof p.updatedAt !== 'number' || !Number.isFinite(p.updatedAt)) return false;
  if (nowMs - p.updatedAt > staleTtlMs) return false;

  return true;
}

/**
 * Reconcile the registry against an incoming list of RemoteParticipant payloads
 * (typically emitted by `nocturne:remote-participants`).
 */
export function syncRemoteParticipants(
  registry: RemoteAvatarRegistry,
  incoming: unknown,
  options: {
    selfUserId: string | null | undefined;
    nowMs: number;
    staleTtlMs?: number;
  },
): RemoteAvatarSyncResult {
  const list = Array.isArray(incoming) ? incoming : [];
  const activeIds = new Set<string>();
  const spawned: string[] = [];
  const updated: string[] = [];
  const removed: string[] = [];
  let ignored = 0;

  for (const item of list) {
    if (!isRenderableRemoteParticipant(item, options.selfUserId, options.nowMs, options)) {
      ignored += 1;
      continue;
    }

    // Deduplicate if the incoming list repeats the same userId
    if (activeIds.has(item.userId)) {
      ignored += 1;
      continue;
    }
    activeIds.add(item.userId);

    const coatColorHex = resolveAvatarCoatColor(item.avatarColorHex);
    const existing = registry.entries.get(item.userId);
    if (!existing) {
      const entry: RemoteAvatarRuntimeState = {
        userId: item.userId,
        username: typeof item.username === 'string' && item.username ? item.username : item.userId,
        displayName:
          typeof item.displayName === 'string' && item.displayName
            ? item.displayName
            : typeof item.username === 'string' && item.username
              ? item.username
              : item.userId,
        coatColorHex,
        avatarAppearance: sanitizeAvatarAppearance(item.avatarAppearance, coatColorHex),
        vehicleAppearance: sanitizeVehicleAppearance(item.vehicleAppearance),
        form: item.form === 'vehicle' ? 'vehicle' : 'character',
        vehicleSpeedMps: typeof item.vehicleSpeedMps === 'number' && Number.isFinite(item.vehicleSpeedMps) ? item.vehicleSpeedMps : 0,
        availability: item.availability,
        visibility: item.visibility,
        districtId: item.districtId,
        roomId: item.roomId,
        roomScope: typeof item.roomScope === 'string' ? item.roomScope : `public:${item.districtId}`,
        x: item.x,
        y: item.y,
        z: item.z,
        yaw: item.yaw,
        targetX: item.x,
        targetY: item.y,
        targetZ: item.z,
        targetYaw: item.yaw,
        velX: 0,
        velY: 0,
        velZ: 0,
        derivedSpeedMps: 0,
        isMoving: false,
        lastReceivedAtMs: options.nowMs,
        sourceUpdatedAtMs: item.updatedAt,
        metadataUpdatedAtMs: item.updatedAt,
        distanceToViewerM: Infinity,
        lod: 'culled',
        anim: createInitialCharacterAnimState(),
        lastPose: null,
      };
      registry.entries.set(item.userId, entry);
      spawned.push(item.userId);
    } else {
      // Older full snapshots can still carry newer-arriving profile/privacy
      // metadata, but their position must not rewind a newer compact delta.
      const positionIsStale = item.updatedAt < existing.sourceUpdatedAtMs;
      const metadataIsStale = item.updatedAt < existing.metadataUpdatedAtMs;
      if (!metadataIsStale) {
        existing.username = typeof item.username === 'string' && item.username ? item.username : existing.username;
        existing.displayName =
          typeof item.displayName === 'string' && item.displayName ? item.displayName : existing.displayName;
        existing.coatColorHex = coatColorHex;
        existing.avatarAppearance = sanitizeAvatarAppearance(item.avatarAppearance ?? existing.avatarAppearance, coatColorHex);
        if (item.vehicleAppearance) {
          existing.vehicleAppearance = sanitizeVehicleAppearance(item.vehicleAppearance);
        }
        existing.availability = item.availability;
        existing.visibility = item.visibility;
        existing.metadataUpdatedAtMs = item.updatedAt;
      }

      if (!positionIsStale) {
        const dx = item.x - existing.targetX;
        const dy = item.y - existing.targetY;
        const dz = item.z - existing.targetZ;
        const deltaDist = Math.hypot(dx, dy, dz);
        const dtMs = Math.max(16, options.nowMs - existing.lastReceivedAtMs);

        existing.districtId = item.districtId;
        existing.roomId = item.roomId;
        existing.roomScope = typeof item.roomScope === 'string' ? item.roomScope : existing.roomScope;
        if (item.form === 'vehicle' || item.form === 'character') {
          existing.form = item.form;
        }
        if (typeof item.vehicleSpeedMps === 'number' && Number.isFinite(item.vehicleSpeedMps)) {
          existing.vehicleSpeedMps = item.vehicleSpeedMps;
        }

        const maxSpeed = existing.form === 'vehicle' ? 44.0 : REMOTE_AVATAR_MAX_DERIVED_SPEED_MPS;
        const teleported = deltaDist > (existing.form === 'vehicle' ? 28 : REMOTE_AVATAR_TELEPORT_SNAP_M);
        if (teleported) {
          existing.x = item.x;
          existing.y = item.y;
          existing.z = item.z;
          existing.yaw = item.yaw;
          existing.velX = 0;
          existing.velY = 0;
          existing.velZ = 0;
          existing.derivedSpeedMps = 0;
          existing.isMoving = false;
        } else if (deltaDist > 0.015) {
          if (typeof item.vx === 'number' && typeof item.vz === 'number' && Number.isFinite(item.vx) && Number.isFinite(item.vz)) {
            existing.velX = item.vx;
            existing.velY = typeof item.vy === 'number' && Number.isFinite(item.vy) ? item.vy : 0;
            existing.velZ = item.vz;
            existing.derivedSpeedMps = Math.min(maxSpeed, Math.hypot(item.vx, item.vz));
          } else {
            const dtSec = dtMs / 1000;
            const instantSpeed = deltaDist / dtSec;
            const clampedSpeed = Math.min(maxSpeed, instantSpeed);
            const scale = instantSpeed > 0 ? clampedSpeed / instantSpeed : 0;
            existing.velX = (dx / dtSec) * scale;
            existing.velY = (dy / dtSec) * scale;
            existing.velZ = (dz / dtSec) * scale;
            existing.derivedSpeedMps = clampedSpeed;
          }
          existing.isMoving = true;
        } else if (options.nowMs - existing.lastReceivedAtMs > REMOTE_AVATAR_IDLE_TIMEOUT_MS) {
          existing.velX = 0;
          existing.velY = 0;
          existing.velZ = 0;
          existing.derivedSpeedMps = 0;
          existing.isMoving = false;
        } else {
          existing.velX = 0;
          existing.velY = 0;
          existing.velZ = 0;
        }

        existing.targetX = item.x;
        existing.targetY = item.y;
        existing.targetZ = item.z;
        existing.targetYaw = item.yaw;
        existing.lastReceivedAtMs = options.nowMs;
        existing.sourceUpdatedAtMs = item.updatedAt;
      }
      updated.push(item.userId);
    }
  }

  for (const id of Array.from(registry.entries.keys())) {
    if (!activeIds.has(id)) {
      registry.entries.delete(id);
      removed.push(id);
    }
  }

  return { spawned, updated, removed, ignored };
}

/**
 * Apply a compact movement delta without requiring React roster state to change.
 * Returns false when the participant has not been established by a full snapshot.
 */
export function applyRemoteAvatarPosition(
  registry: RemoteAvatarRegistry,
  update: PresencePositionUpdate,
  options: { nowMs: number; staleTtlMs?: number },
): boolean {
  const existing = registry.entries.get(update.userId);
  if (!existing) return false;

  const staleTtlMs = options.staleTtlMs ?? REMOTE_AVATAR_STALE_TTL_MS;
  if (
    !VALID_DISTRICTS.has(update.districtId) ||
    !isValidPhysicalLocationId(update.roomId) ||
    !Number.isFinite(update.updatedAt) ||
    options.nowMs - update.updatedAt > staleTtlMs ||
    update.updatedAt <= existing.sourceUpdatedAtMs ||
    !Number.isFinite(update.x) ||
    !Number.isFinite(update.y) ||
    !Number.isFinite(update.z) ||
    !Number.isFinite(update.yaw) ||
    Math.abs(update.x) > REMOTE_AVATAR_WORLD_HALF_EXTENT_M ||
    Math.abs(update.z) > REMOTE_AVATAR_WORLD_HALF_EXTENT_M ||
    update.y < REMOTE_AVATAR_MIN_Y_M ||
    update.y > REMOTE_AVATAR_MAX_Y_M
  ) {
    return false;
  }

  const dx = update.x - existing.targetX;
  const dy = update.y - existing.targetY;
  const dz = update.z - existing.targetZ;
  const deltaDist = Math.hypot(dx, dy, dz);
  const dtMs = Math.max(16, update.updatedAt - existing.sourceUpdatedAtMs);

  existing.districtId = update.districtId;
  existing.roomId = update.roomId;
  if (update.form === 'vehicle' || update.form === 'character') {
    existing.form = update.form;
  }
  if (typeof update.vehicleSpeedMps === 'number' && Number.isFinite(update.vehicleSpeedMps)) {
    existing.vehicleSpeedMps = update.vehicleSpeedMps;
  }

  const maxSpeed = existing.form === 'vehicle' ? 44.0 : REMOTE_AVATAR_MAX_DERIVED_SPEED_MPS;
  if (deltaDist > (existing.form === 'vehicle' ? 28 : REMOTE_AVATAR_TELEPORT_SNAP_M)) {
    existing.x = update.x;
    existing.y = update.y;
    existing.z = update.z;
    existing.yaw = update.yaw;
    existing.velX = 0;
    existing.velY = 0;
    existing.velZ = 0;
    existing.derivedSpeedMps = 0;
    existing.isMoving = false;
  } else if (deltaDist > 0.015) {
    if (typeof update.vx === 'number' && typeof update.vz === 'number' && Number.isFinite(update.vx) && Number.isFinite(update.vz)) {
      existing.velX = update.vx;
      existing.velY = typeof update.vy === 'number' && Number.isFinite(update.vy) ? update.vy : 0;
      existing.velZ = update.vz;
      existing.derivedSpeedMps = Math.min(maxSpeed, Math.hypot(update.vx, update.vz));
    } else {
      const dtSec = dtMs / 1000;
      const instantSpeed = deltaDist / dtSec;
      const clampedSpeed = Math.min(maxSpeed, instantSpeed);
      const scale = instantSpeed > 0 ? clampedSpeed / instantSpeed : 0;
      existing.velX = (dx / dtSec) * scale;
      existing.velY = (dy / dtSec) * scale;
      existing.velZ = (dz / dtSec) * scale;
      existing.derivedSpeedMps = clampedSpeed;
    }
    existing.isMoving = true;
  } else if (options.nowMs - existing.lastReceivedAtMs > REMOTE_AVATAR_IDLE_TIMEOUT_MS) {
    existing.velX = 0;
    existing.velY = 0;
    existing.velZ = 0;
    existing.derivedSpeedMps = 0;
    existing.isMoving = false;
  } else {
    existing.velX = 0;
    existing.velY = 0;
    existing.velZ = 0;
  }

  existing.targetX = update.x;
  existing.targetY = update.y;
  existing.targetZ = update.z;
  existing.targetYaw = update.yaw;
  existing.lastReceivedAtMs = options.nowMs;
  existing.sourceUpdatedAtMs = update.updatedAt;
  return true;
}

/** Remove avatars that have not refreshed within `staleTtlMs`. */
export function pruneStaleRemoteAvatars(
  registry: RemoteAvatarRegistry,
  nowMs: number,
  staleTtlMs = REMOTE_AVATAR_STALE_TTL_MS,
): string[] {
  const removed: string[] = [];
  for (const [id, entry] of registry.entries) {
    if (nowMs - entry.lastReceivedAtMs > staleTtlMs || nowMs - entry.sourceUpdatedAtMs > staleTtlMs) {
      registry.entries.delete(id);
      removed.push(id);
    }
  }
  return removed;
}

function compareRemoteAvatarDistance(
  a: RemoteAvatarRuntimeState,
  b: RemoteAvatarRuntimeState,
): number {
  const distanceDelta = a.distanceToViewerM - b.distanceToViewerM;
  if (distanceDelta !== 0) return distanceDelta;
  return a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0;
}

/**
 * Partition by distance and sort only the visible prefix. The common case keeps
 * at most 24 avatars, so this avoids sorting every tracked peer on every frame.
 * Median-of-three pivoting avoids the pathological behavior of sorted inputs.
 */
function selectNearestRemoteAvatarPrefix(
  entries: RemoteAvatarRuntimeState[],
  count: number,
): void {
  if (count <= 0 || count >= entries.length) return;

  const target = count - 1;
  let left = 0;
  let right = entries.length - 1;

  while (left < right) {
    const middle = left + Math.floor((right - left) / 2);
    const leftEntry = entries[left]!;
    const middleEntry = entries[middle]!;
    const rightEntry = entries[right]!;
    let pivotIndex: number;

    if (compareRemoteAvatarDistance(leftEntry, middleEntry) <= 0) {
      if (compareRemoteAvatarDistance(middleEntry, rightEntry) <= 0) {
        pivotIndex = middle;
      } else if (compareRemoteAvatarDistance(leftEntry, rightEntry) <= 0) {
        pivotIndex = right;
      } else {
        pivotIndex = left;
      }
    } else if (compareRemoteAvatarDistance(leftEntry, rightEntry) <= 0) {
      pivotIndex = left;
    } else if (compareRemoteAvatarDistance(middleEntry, rightEntry) <= 0) {
      pivotIndex = right;
    } else {
      pivotIndex = middle;
    }

    const pivot = entries[pivotIndex]!;
    entries[pivotIndex] = entries[right]!;
    entries[right] = pivot;

    let storeIndex = left;
    for (let i = left; i < right; i++) {
      if (compareRemoteAvatarDistance(entries[i]!, pivot) < 0) {
        const current = entries[storeIndex]!;
        entries[storeIndex] = entries[i]!;
        entries[i] = current;
        storeIndex += 1;
      }
    }

    entries[right] = entries[storeIndex]!;
    entries[storeIndex] = pivot;

    if (storeIndex === target) break;
    if (storeIndex < target) left = storeIndex + 1;
    else right = storeIndex - 1;
  }

  // The selected set is small; insertion sort keeps the hot path allocation-free.
  for (let i = 1; i < count; i++) {
    const current = entries[i]!;
    let j = i - 1;
    while (j >= 0 && compareRemoteAvatarDistance(current, entries[j]!) < 0) {
      entries[j + 1] = entries[j]!;
      j -= 1;
    }
    entries[j + 1] = current;
  }
}

/**
 * Step interpolation, LOD assignment, and procedural animation for all remote avatars.
 * Zero allocations for poses outside `'full'` LOD.
 */
export function stepRemoteAvatars(
  registry: RemoteAvatarRegistry,
  viewerPos: { x: number; y: number; z: number },
  dtRawSec: number,
  options: {
    nowMs: number;
    reducedMotion?: boolean;
    budget?: RemoteAvatarBudgetConfig;
  },
): RemoteAvatarStepResult {
  const dt = Number.isFinite(dtRawSec) ? Math.max(0, Math.min(0.1, dtRawSec)) : 0;
  const budget = options.budget ?? {};
  const maxVisible = Math.max(0, Math.floor(budget.maxVisible ?? REMOTE_AVATAR_MAX_VISIBLE));
  const maxFullDetail = Math.max(0, Math.floor(budget.maxFullDetail ?? REMOTE_AVATAR_MAX_FULL_DETAIL));
  const simplifiedDistM = Math.max(4, budget.simplifiedDistanceM ?? REMOTE_AVATAR_SIMPLIFIED_DISTANCE_M);
  const maxDistM = Math.max(simplifiedDistM, budget.maxDistanceM ?? REMOTE_AVATAR_MAX_DISTANCE_M);
  const staleTtlMs = budget.staleTtlMs ?? REMOTE_AVATAR_STALE_TTL_MS;
  const reduced = Boolean(options.reducedMotion);

  const removedStale = pruneStaleRemoteAvatars(registry, options.nowMs, staleTtlMs);
  let entries = remoteAvatarStepScratch.get(registry);
  if (!entries) {
    entries = [];
    remoteAvatarStepScratch.set(registry, entries);
  }
  entries.length = 0;
  for (const entry of registry.entries.values()) entries.push(entry);

  let needsRender = removedStale.length > 0;

  // 1. Interpolate position & rotation and compute viewer distance
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const prevX = e.x;
    const prevY = e.y;
    const prevZ = e.z;
    const prevYaw = e.yaw;

    const elapsedSinceRecvMs = Math.max(0, options.nowMs - e.lastReceivedAtMs);
    if (reduced) {
      e.x = e.targetX;
      e.y = e.targetY;
      e.z = e.targetZ;
      e.yaw = e.targetYaw;
      e.velX = 0;
      e.velY = 0;
      e.velZ = 0;
    } else {
      let goalX = e.targetX;
      let goalY = e.targetY;
      let goalZ = e.targetZ;

      if (e.isMoving && elapsedSinceRecvMs <= REMOTE_AVATAR_EXTRAPOLATION_HOLD_MS) {
        const extrapSec = Math.min(REMOTE_AVATAR_MAX_EXTRAPOLATION_SEC, elapsedSinceRecvMs / 1000);
        let ox = e.velX * extrapSec;
        let oy = e.velY * extrapSec;
        let oz = e.velZ * extrapSec;
        const offsetLen = Math.hypot(ox, oy, oz);
        if (offsetLen > REMOTE_AVATAR_MAX_PREDICTION_OFFSET_M) {
          const clampScale = REMOTE_AVATAR_MAX_PREDICTION_OFFSET_M / offsetLen;
          ox *= clampScale;
          oy *= clampScale;
          oz *= clampScale;
        }
        goalX += ox;
        goalY += oy;
        goalZ += oz;
      }

      e.x = dampScalar(e.x, goalX, REMOTE_AVATAR_POSITION_LAMBDA, dt);
      e.y = dampScalar(e.y, goalY, REMOTE_AVATAR_POSITION_LAMBDA, dt);
      e.z = dampScalar(e.z, goalZ, REMOTE_AVATAR_POSITION_LAMBDA, dt);
      e.yaw = dampAngleRad(e.yaw, e.targetYaw, REMOTE_AVATAR_YAW_LAMBDA, dt);
    }

    const posRem = Math.hypot(e.targetX - e.x, e.targetY - e.y, e.targetZ - e.z);
    const yawRem = Math.abs(shortestAngleDeltaRad(e.yaw, e.targetYaw));
    if (posRem < 0.005 && (!e.isMoving || elapsedSinceRecvMs > REMOTE_AVATAR_EXTRAPOLATION_HOLD_MS)) {
      e.x = e.targetX;
      e.y = e.targetY;
      e.z = e.targetZ;
    }
    if (yawRem < 0.002) {
      e.yaw = e.targetYaw;
    }

    if (
      Math.abs(e.x - prevX) > 0.002 ||
      Math.abs(e.y - prevY) > 0.002 ||
      Math.abs(e.z - prevZ) > 0.002 ||
      Math.abs(shortestAngleDeltaRad(prevYaw, e.yaw)) > 0.002
    ) {
      needsRender = true;
    }

    // Decay derived speed & prediction velocity back to idle when updates pause or target reached
    const staleMotion = elapsedSinceRecvMs > REMOTE_AVATAR_IDLE_TIMEOUT_MS;
    if (posRem < 0.03 && staleMotion) {
      e.velX = 0;
      e.velY = 0;
      e.velZ = 0;
      e.derivedSpeedMps = 0;
      e.isMoving = false;
    } else if (posRem < 0.03 && elapsedSinceRecvMs > REMOTE_AVATAR_EXTRAPOLATION_HOLD_MS) {
      e.velX = 0;
      e.velY = 0;
      e.velZ = 0;
      e.derivedSpeedMps = dampScalar(e.derivedSpeedMps, 0, 8, dt);
      if (e.derivedSpeedMps < 0.12) {
        e.derivedSpeedMps = 0;
        e.isMoving = false;
      }
    }

    e.distanceToViewerM = Math.hypot(e.x - viewerPos.x, e.y - viewerPos.y, e.z - viewerPos.z);
  }

  // 2. Rank only the visible budget when tracking a large crowd. For small
  // rooms, native sort is faster; for large rooms, quickselect + prefix sort
  // avoids paying O(n log n) to order avatars that will be culled anyway.
  const visibleLimit = Math.min(entries.length, maxVisible);
  if (entries.length > 64 && visibleLimit > 0 && visibleLimit < entries.length) {
    selectNearestRemoteAvatarPrefix(entries, visibleLimit);
  } else if (visibleLimit > 0) {
    entries.sort(compareRemoteAvatarDistance);
  }

  let visibleCount = 0;
  let fullDetailCount = 0;
  let simplifiedCount = 0;
  let culledCount = 0;

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e.distanceToViewerM > maxDistM || visibleCount >= maxVisible) {
      e.lod = 'culled';
      e.lastPose = null;
      culledCount += 1;
      continue;
    }

    // Hysteresis prevents rapid LOD flicker near the boundary distance
    const downgradeThreshold =
      e.lod === 'full' ? simplifiedDistM + REMOTE_AVATAR_LOD_HYSTERESIS_M : simplifiedDistM;
    if (e.distanceToViewerM <= downgradeThreshold && fullDetailCount < maxFullDetail) {
      e.lod = 'full';
      fullDetailCount += 1;
      visibleCount += 1;

      const animSpeed = e.isMoving ? Math.max(e.derivedSpeedMps, 1.0) : 0;
      const stepped = stepCharacterAnimation(
        e.anim,
        {
          speedMps: animSpeed,
          isRunning: animSpeed >= 2.6,
          grounded: true,
          reducedMotion: reduced,
        },
        dt,
      );
      e.anim = stepped.state;
      e.lastPose = stepped.pose;
      const distToTarget = Math.hypot(e.targetX - e.x, e.targetY - e.y, e.targetZ - e.z);
      const yawToTarget = Math.abs(shortestAngleDeltaRad(e.yaw, e.targetYaw));
      if (e.isMoving || distToTarget >= 0.005 || yawToTarget >= 0.002) {
        needsRender = true;
      } else if (!reduced) {
        const lastIdle = registry.lastIdleRenderAtMs ?? -Infinity;
        if (options.nowMs - lastIdle >= REMOTE_AVATAR_IDLE_RENDER_INTERVAL_MS) {
          needsRender = true;
          registry.lastIdleRenderAtMs = options.nowMs;
        }
      }
    } else {
      e.lod = 'simplified';
      e.lastPose = null;
      simplifiedCount += 1;
      visibleCount += 1;
    }
  }

  return {
    removedStale,
    totalCount: entries.length,
    visibleCount,
    fullDetailCount,
    simplifiedCount,
    culledCount,
    needsRender,
  };
}
