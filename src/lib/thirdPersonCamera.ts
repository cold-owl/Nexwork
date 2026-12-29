/**
 * NOCTURNE — Pure Third-Person Follow Camera Solver & Collision Avoidance.
 *
 * Zero Three.js / DOM / React imports so follow damping, shortest-arc rotation,
 * AABB wall/building occlusion avoidance, asymmetric recovery, and reduced-motion
 * behavior are deterministically testable via `node --test`.
 */

import type { AABBCollider, DoorState } from './nocturnePhysics';

export const DEFAULT_THIRD_PERSON_DISTANCE_M = 4.8;
export const MIN_THIRD_PERSON_DISTANCE_M = 2.2;
export const MAX_THIRD_PERSON_DISTANCE_M = 10.0;
export const THIRD_PERSON_DISTANCE_STEP_M = 0.2;

/** Vertical anchor above player feet (roughly upper chest / eye-neck line). */
export const THIRD_PERSON_LOOK_HEIGHT_M = 1.48;
/** Subtle over-shoulder right offset so the character doesn't occlude center crosshair. */
export const THIRD_PERSON_SHOULDER_OFFSET_M = 0.28;
/** Minimum vertical clearance above player feet to keep camera above ground/plazas. */
export const THIRD_PERSON_MIN_HEIGHT_ABOVE_GROUND_M = 0.55;
/** Safe margin kept between camera lens and any solid wall/building surface. */
export const THIRD_PERSON_CAMERA_PADDING_M = 0.35;
/** Minimum usable boom length even inside narrow hallways. */
export const THIRD_PERSON_MIN_COLLISION_DISTANCE_M = 0.75;

/** Default elevated boom pitch (~12.6 deg) when player pitch is neutral (0). */
export const THIRD_PERSON_DEFAULT_PITCH_RAD = 0.22;
/** Camera boom pitch clamp (radians): negative tilts up at skyline; positive looks down. */
export const THIRD_PERSON_BOOM_PITCH_MIN_RAD = -0.28;
export const THIRD_PERSON_BOOM_PITCH_MAX_RAD = 0.92;

/** Damping rates (1/s) — frame-rate independent via `1 - exp(-lambda * dt)`. */
export const THIRD_PERSON_FOLLOW_LAMBDA = 11.5;
export const THIRD_PERSON_ROTATION_LAMBDA = 12.0;
export const THIRD_PERSON_OBSTRUCT_PULL_LAMBDA = 28.0;
export const THIRD_PERSON_RECOVERY_LAMBDA = 4.2;

export type NocturneCameraModeId = 'orbit' | 'first-person' | 'third-person';

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface ThirdPersonCameraState {
  yaw: number;
  boomPitch: number;
  currentDistanceM: number;
  focusX: number;
  focusY: number;
  focusZ: number;
  camX: number;
  camY: number;
  camZ: number;
  obstructed: boolean;
  /** Safe distance limit computed this frame (<= configured distance). */
  safeDistanceM: number;
  /** Distance from camera lens to focus pivot. */
  settled: boolean;
}

export interface ThirdPersonCameraInput {
  playerX: number;
  playerY: number;
  playerZ: number;
  playerYaw: number;
  /** Authoritative player look pitch (+ = looking up, - = looking down). */
  playerPitch: number;
  configuredDistanceM: number;
  reducedMotion: boolean;
  /** Optional door map to ignore open doors (mirrors `isColliderActive`). */
  doorMap?: Map<string, DoorState>;
  /** Optional custom collider filter. */
  isColliderSolid?: (c: AABBCollider) => boolean;
}

export interface ThirdPersonCollisionResult {
  hit: boolean;
  hitFraction: number;
  hitDistanceM: number;
  safeDistanceM: number;
  hitColliderId: string | null;
}

/** True for ground-level walking camera modes driven by player capsule physics. */
export function isWalkingCameraMode(mode: string): boolean {
  return mode === 'first-person' || mode === 'third-person';
}

export function clampThirdPersonDistance(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_THIRD_PERSON_DISTANCE_M;
  }
  const clamped = Math.max(MIN_THIRD_PERSON_DISTANCE_M, Math.min(MAX_THIRD_PERSON_DISTANCE_M, value));
  return Math.round(clamped * 100) / 100;
}

export function clampThirdPersonBoomPitch(boomPitch: number): number {
  if (!Number.isFinite(boomPitch)) return THIRD_PERSON_DEFAULT_PITCH_RAD;
  return Math.max(THIRD_PERSON_BOOM_PITCH_MIN_RAD, Math.min(THIRD_PERSON_BOOM_PITCH_MAX_RAD, boomPitch));
}

export function playerPitchToBoomPitch(playerPitch: number): number {
  const safePitch = Number.isFinite(playerPitch) ? playerPitch : 0;
  return clampThirdPersonBoomPitch(THIRD_PERSON_DEFAULT_PITCH_RAD - safePitch);
}

/** Wrap angle into (-PI, PI] for shortest-arc damping. */
export function normalizeAngleRad(angle: number): number {
  if (!Number.isFinite(angle)) return 0;
  let a = angle % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  if (a <= -Math.PI) a += Math.PI * 2;
  return a;
}

export function shortestAngleDeltaRad(current: number, target: number): number {
  return normalizeAngleRad(target - current);
}

export function dampScalar(current: number, target: number, lambda: number, dtSec: number): number {
  if (dtSec <= 0) return current;
  const k = 1 - Math.exp(-lambda * dtSec);
  return current + (target - current) * k;
}

export function dampAngleRad(current: number, target: number, lambda: number, dtSec: number): number {
  if (dtSec <= 0) return current;
  const delta = shortestAngleDeltaRad(current, target);
  const k = 1 - Math.exp(-lambda * dtSec);
  return current + delta * k;
}

/**
 * Exact slab intersection between segment [origin -> target] and an AABB
 * expanded uniformly by `padding`. Returns earliest hit fraction `t in [0, 1]`
 * or `null` when clear.
 */
export function intersectSegmentAABB(
  origin: Vec3Like,
  target: Vec3Like,
  box: Pick<AABBCollider, 'minX' | 'maxX' | 'minY' | 'maxY' | 'minZ' | 'maxZ'>,
  padding = 0,
): number | null {
  const minX = box.minX - padding;
  const maxX = box.maxX + padding;
  const minY = box.minY - padding;
  const maxY = box.maxY + padding;
  const minZ = box.minZ - padding;
  const maxZ = box.maxZ + padding;

  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const dz = target.z - origin.z;

  let tMin = 0;
  let tMax = 1;

  // X slab
  if (Math.abs(dx) < 1e-8) {
    if (origin.x < minX || origin.x > maxX) return null;
  } else {
    const inv = 1 / dx;
    let t1 = (minX - origin.x) * inv;
    let t2 = (maxX - origin.x) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  // Y slab
  if (Math.abs(dy) < 1e-8) {
    if (origin.y < minY || origin.y > maxY) return null;
  } else {
    const inv = 1 / dy;
    let t1 = (minY - origin.y) * inv;
    let t2 = (maxY - origin.y) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  // Z slab
  if (Math.abs(dz) < 1e-8) {
    if (origin.z < minZ || origin.z > maxZ) return null;
  } else {
    const inv = 1 / dz;
    let t1 = (minZ - origin.z) * inv;
    let t2 = (maxZ - origin.z) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  return tMin >= 0 && tMin <= 1 ? tMin : null;
}

function defaultCameraBlocksCollider(c: AABBCollider, doorMap?: Map<string, DoorState>): boolean {
  // Low curbs/trim should not snap the boom camera inward while walking on sidewalks.
  if (c.category === 'curb' || c.category === 'railing') return false;
  if (c.doorId && doorMap) {
    const door = doorMap.get(c.doorId);
    if (door && door.openProgress >= 0.72) return false;
  }
  return true;
}

/**
 * Compute camera position along the boom vector behind the focus pivot.
 * Matches `nocturnePhysics.ts`: yaw = 0 faces +Z, right is (-cos(yaw), 0, +sin(yaw)).
 */
export function computeIdealBoomPosition(
  focus: Vec3Like,
  yaw: number,
  boomPitch: number,
  distanceM: number,
  shoulderOffsetM = THIRD_PERSON_SHOULDER_OFFSET_M,
): Vec3Like {
  const sinY = Math.sin(yaw);
  const cosY = Math.cos(yaw);
  const cosP = Math.cos(boomPitch);
  const sinP = Math.sin(boomPitch);

  const rightX = -cosY;
  const rightZ = sinY;

  const backX = -sinY * cosP;
  const backY = sinP;
  const backZ = -cosY * cosP;

  return {
    x: focus.x + rightX * shoulderOffsetM + backX * distanceM,
    y: focus.y + backY * distanceM,
    z: focus.z + rightZ * shoulderOffsetM + backZ * distanceM,
  };
}

/**
 * Cast the boom segment from `pivot` to `idealCamera` against active solid
 * physics colliders (walls, buildings, pillars, ceilings, closed doors).
 */
export function computeSafeThirdPersonDistance(
  pivot: Vec3Like,
  idealCamera: Vec3Like,
  colliders: readonly AABBCollider[],
  options?: {
    padding?: number;
    minDistanceM?: number;
    doorMap?: Map<string, DoorState>;
    isColliderSolid?: (c: AABBCollider) => boolean;
  },
): ThirdPersonCollisionResult {
  const fullDist = Math.hypot(idealCamera.x - pivot.x, idealCamera.y - pivot.y, idealCamera.z - pivot.z);
  const padding = options?.padding ?? THIRD_PERSON_CAMERA_PADDING_M;
  const minDist = options?.minDistanceM ?? THIRD_PERSON_MIN_COLLISION_DISTANCE_M;

  if (fullDist < 1e-4) {
    return {
      hit: false,
      hitFraction: 1,
      hitDistanceM: fullDist,
      safeDistanceM: fullDist,
      hitColliderId: null,
    };
  }

  // Quick segment bounding box for fast rejection across hundreds of city colliders
  const segMinX = Math.min(pivot.x, idealCamera.x) - padding;
  const segMaxX = Math.max(pivot.x, idealCamera.x) + padding;
  const segMinY = Math.min(pivot.y, idealCamera.y) - padding;
  const segMaxY = Math.max(pivot.y, idealCamera.y) + padding;
  const segMinZ = Math.min(pivot.z, idealCamera.z) - padding;
  const segMaxZ = Math.max(pivot.z, idealCamera.z) + padding;

  let bestT = 1;
  let hitColliderId: string | null = null;

  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (c.maxX < segMinX || c.minX > segMaxX) continue;
    if (c.maxZ < segMinZ || c.minZ > segMaxZ) continue;
    if (c.maxY < segMinY || c.minY > segMaxY) continue;
    const solid = options?.isColliderSolid
      ? options.isColliderSolid(c)
      : defaultCameraBlocksCollider(c, options?.doorMap);
    if (!solid) continue;

    // Ignore colliders that already strictly enclose the focus pivot (e.g., player standing right inside a huge atrium room volume)
    // Wait: room walls are thin slabs, never enclosing the center; floor/ceiling slabs are thin too.
    // Still skip if t === 0 and pivot is strictly inside the box so camera never locks to 0.
    const t = intersectSegmentAABB(pivot, idealCamera, c, padding);
    if (t !== null && t < bestT) {
      if (
        t === 0 &&
        pivot.x >= c.minX && pivot.x <= c.maxX &&
        pivot.y >= c.minY && pivot.y <= c.maxY &&
        pivot.z >= c.minZ && pivot.z <= c.maxZ
      ) {
        continue;
      }
      bestT = t;
      hitColliderId = c.id;
    }
  }

  if (hitColliderId === null) {
    return {
      hit: false,
      hitFraction: 1,
      hitDistanceM: fullDist,
      safeDistanceM: fullDist,
      hitColliderId: null,
    };
  }

  const hitDistanceM = bestT * fullDist;
  const safeDistanceM = Math.max(minDist, Math.min(fullDist, hitDistanceM));
  return {
    hit: true,
    hitFraction: bestT,
    hitDistanceM,
    safeDistanceM,
    hitColliderId,
  };
}

export function createInitialThirdPersonCameraState(
  player: { x: number; y: number; z: number; yaw: number; pitch: number },
  configuredDistanceM = DEFAULT_THIRD_PERSON_DISTANCE_M,
  colliders: readonly AABBCollider[] = [],
  options?: { doorMap?: Map<string, DoorState>; isColliderSolid?: (c: AABBCollider) => boolean },
): ThirdPersonCameraState {
  const targetDist = clampThirdPersonDistance(configuredDistanceM);
  const boomPitch = playerPitchToBoomPitch(player.pitch);
  const focus: Vec3Like = {
    x: player.x,
    y: player.y + THIRD_PERSON_LOOK_HEIGHT_M,
    z: player.z,
  };
  const idealCam = computeIdealBoomPosition(focus, player.yaw, boomPitch, targetDist);
  const col = computeSafeThirdPersonDistance(focus, idealCam, colliders, options);
  const settledDist = col.hit ? col.safeDistanceM : targetDist;
  const cam = computeIdealBoomPosition(focus, player.yaw, boomPitch, settledDist);
  const minY = player.y + THIRD_PERSON_MIN_HEIGHT_ABOVE_GROUND_M;
  const camY = Math.max(minY, cam.y);

  return {
    yaw: player.yaw,
    boomPitch,
    currentDistanceM: settledDist,
    focusX: focus.x,
    focusY: focus.y,
    focusZ: focus.z,
    camX: cam.x,
    camY,
    camZ: cam.z,
    obstructed: col.hit,
    safeDistanceM: col.safeDistanceM,
    settled: true,
  };
}

/**
 * Advance the third-person follow camera by `dtRaw` seconds.
 *
 * - Smooth follow & shortest-arc yaw/pitch rotation.
 * - Collision avoidance against active solid AABBs with padding.
 * - Asymmetric recovery: pulls in immediately when obstructed to prevent clipping,
 *   then eases back outward smoothly once unobstructed.
 * - Reduced motion: snaps follow, rotation, and distance instantly while still
 *   enforcing wall collision avoidance.
 */
export function stepThirdPersonCamera(
  prev: ThirdPersonCameraState,
  input: ThirdPersonCameraInput,
  colliders: readonly AABBCollider[],
  dtRaw: number,
): ThirdPersonCameraState {
  const dt = Math.max(0, Math.min(0.1, dtRaw));
  const configuredDist = clampThirdPersonDistance(input.configuredDistanceM);
  const targetFocus: Vec3Like = {
    x: input.playerX,
    y: input.playerY + THIRD_PERSON_LOOK_HEIGHT_M,
    z: input.playerZ,
  };
  const targetBoomPitch = playerPitchToBoomPitch(input.playerPitch);

  const followX = input.reducedMotion
    ? targetFocus.x
    : dampScalar(prev.focusX, targetFocus.x, THIRD_PERSON_FOLLOW_LAMBDA, dt);
  const followY = input.reducedMotion
    ? targetFocus.y
    : dampScalar(prev.focusY, targetFocus.y, THIRD_PERSON_FOLLOW_LAMBDA, dt);
  const followZ = input.reducedMotion
    ? targetFocus.z
    : dampScalar(prev.focusZ, targetFocus.z, THIRD_PERSON_FOLLOW_LAMBDA, dt);

  const yaw = input.reducedMotion
    ? input.playerYaw
    : dampAngleRad(prev.yaw, input.playerYaw, THIRD_PERSON_ROTATION_LAMBDA, dt);
  const boomPitch = input.reducedMotion
    ? targetBoomPitch
    : clampThirdPersonBoomPitch(dampScalar(prev.boomPitch, targetBoomPitch, THIRD_PERSON_ROTATION_LAMBDA, dt));

  const focus: Vec3Like = { x: followX, y: followY, z: followZ };

  // Cast at the FULL configured distance so we know whether the path back out is clear
  const fullIdealCam = computeIdealBoomPosition(focus, yaw, boomPitch, configuredDist);
  const col = computeSafeThirdPersonDistance(focus, fullIdealCam, colliders, {
    doorMap: input.doorMap,
    isColliderSolid: input.isColliderSolid,
  });

  const targetDist = col.hit ? col.safeDistanceM : configuredDist;
  let currentDistanceM: number;
  if (input.reducedMotion) {
    currentDistanceM = targetDist;
  } else if (targetDist < prev.currentDistanceM) {
    // Immediate safety clamp on solid obstruction so camera never clips inside a wall,
    // with fast pull-in even for slight dips.
    currentDistanceM = col.hit
      ? targetDist
      : dampScalar(prev.currentDistanceM, targetDist, THIRD_PERSON_OBSTRUCT_PULL_LAMBDA, dt);
  } else {
    // Gradual, comfortable recovery once obstruction clears (or user zooms out).
    currentDistanceM = dampScalar(prev.currentDistanceM, targetDist, THIRD_PERSON_RECOVERY_LAMBDA, dt);
  }

  // Clamp strictly within safe boom limits
  if (col.hit && currentDistanceM > col.safeDistanceM) {
    currentDistanceM = col.safeDistanceM;
  }

  const finalCam = computeIdealBoomPosition(focus, yaw, boomPitch, currentDistanceM);
  const minY = input.playerY + THIRD_PERSON_MIN_HEIGHT_ABOVE_GROUND_M;
  const camY = Math.max(minY, finalCam.y);

  const focusErr = Math.hypot(targetFocus.x - followX, targetFocus.y - followY, targetFocus.z - followZ);
  const angleErr =
    Math.abs(shortestAngleDeltaRad(yaw, input.playerYaw)) + Math.abs(targetBoomPitch - boomPitch);
  const distErr = Math.abs(targetDist - currentDistanceM);
  const settled = focusErr < 0.01 && angleErr < 0.002 && distErr < 0.015;

  return {
    yaw,
    boomPitch,
    currentDistanceM,
    focusX: followX,
    focusY: followY,
    focusZ: followZ,
    camX: finalCam.x,
    camY,
    camZ: finalCam.z,
    obstructed: col.hit,
    safeDistanceM: col.safeDistanceM,
    settled,
  };
}
