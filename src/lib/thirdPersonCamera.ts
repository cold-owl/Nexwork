/**
 * NOCTURNE — Pure Third-Person Follow Camera Solver & Collision Avoidance.
 *
 * Zero Three.js / DOM / React imports so follow damping, shortest-arc rotation,
 * swept-volume AABB wall/ceiling/door-frame occlusion avoidance, hysteresis,
 * controlled contraction, and reduced-motion behavior are deterministically
 * testable via `node --test`.
 *
 * Safety invariants:
 * 1. Physical obstruction clearance ALWAYS takes precedence over preferred follow
 *    distance and minimum follow comfort distance.
 * 2. Both the lateral shoulder offset segment and the trailing boom segment are
 *    swept using the camera's effective volume radius (`THIRD_PERSON_CAMERA_RADIUS_M`).
 * 3. Every post-adjustment pose (vertical floor clamp, shoulder offset, damping,
 *    hysteresis) is revalidated against active solid colliders before returning.
 * 4. Tight/corner/low-ceiling spaces degrade deterministically through shoulder
 *    contraction, ceiling-aware vertical adjustment, and boom contraction down
 *    to the safest non-penetrating pose closest to the focus pivot.
 */

import type { AABBCollider, DoorState } from './nocturnePhysics';

const CAMERA_COLLIDER_GRID_CELL_M = 16;
const CAMERA_COLLIDER_MAX_GRID_CELLS = 64;

interface CameraColliderIndex {
  source: readonly AABBCollider[];
  sourceLength: number;
  grid: Map<number, AABBCollider[]>;
  global: AABBCollider[];
  hasGridColliders: boolean;
  gridMinX: number;
  gridMaxX: number;
  gridMinZ: number;
  gridMaxZ: number;
  gridMinCellX: number;
  gridMaxCellX: number;
  gridMinCellZ: number;
  gridMaxCellZ: number;
  candidates: AABBCollider[];
  candidateSet: Set<AABBCollider>;
}

const cameraColliderIndices = new WeakMap<object, CameraColliderIndex>();

const CAMERA_CELL_KEY_BIAS = 32768;
const CAMERA_CELL_KEY_STRIDE = 65536;
function cameraColliderCellKey(cellX: number, cellZ: number): number {
  return (cellX + CAMERA_CELL_KEY_BIAS) * CAMERA_CELL_KEY_STRIDE + (cellZ + CAMERA_CELL_KEY_BIAS);
}

function getCameraColliderIndex(colliders: readonly AABBCollider[]): CameraColliderIndex {
  const key = colliders as object;
  const cached = cameraColliderIndices.get(key);
  if (cached && cached.source === colliders && cached.sourceLength === colliders.length) return cached;

  const grid = new Map<number, AABBCollider[]>();
  const global: AABBCollider[] = [];
  let hasGridColliders = false;
  let gridMinX = Infinity;
  let gridMaxX = -Infinity;
  let gridMinZ = Infinity;
  let gridMaxZ = -Infinity;
  let gridMinCellX = Infinity;
  let gridMaxCellX = -Infinity;
  let gridMinCellZ = Infinity;
  let gridMaxCellZ = -Infinity;

  for (const collider of colliders) {
    const minCellX = Math.floor(collider.minX / CAMERA_COLLIDER_GRID_CELL_M);
    const maxCellX = Math.floor(collider.maxX / CAMERA_COLLIDER_GRID_CELL_M);
    const minCellZ = Math.floor(collider.minZ / CAMERA_COLLIDER_GRID_CELL_M);
    const maxCellZ = Math.floor(collider.maxZ / CAMERA_COLLIDER_GRID_CELL_M);
    const cellCount = (maxCellX - minCellX + 1) * (maxCellZ - minCellZ + 1);
    if (cellCount > CAMERA_COLLIDER_MAX_GRID_CELLS) {
      global.push(collider);
      continue;
    }
    hasGridColliders = true;
    if (collider.minX < gridMinX) gridMinX = collider.minX;
    if (collider.maxX > gridMaxX) gridMaxX = collider.maxX;
    if (collider.minZ < gridMinZ) gridMinZ = collider.minZ;
    if (collider.maxZ > gridMaxZ) gridMaxZ = collider.maxZ;
    if (minCellX < gridMinCellX) gridMinCellX = minCellX;
    if (maxCellX > gridMaxCellX) gridMaxCellX = maxCellX;
    if (minCellZ < gridMinCellZ) gridMinCellZ = minCellZ;
    if (maxCellZ > gridMaxCellZ) gridMaxCellZ = maxCellZ;
    for (let cellX = minCellX; cellX <= maxCellX; cellX++) {
      for (let cellZ = minCellZ; cellZ <= maxCellZ; cellZ++) {
        const cellKey = cameraColliderCellKey(cellX, cellZ);
        let bucket = grid.get(cellKey);
        if (!bucket) {
          bucket = [];
          grid.set(cellKey, bucket);
        }
        bucket.push(collider);
      }
    }
  }

  const next: CameraColliderIndex = {
    source: colliders,
    sourceLength: colliders.length,
    grid,
    global,
    hasGridColliders,
    gridMinX,
    gridMaxX,
    gridMinZ,
    gridMaxZ,
    gridMinCellX,
    gridMaxCellX,
    gridMinCellZ,
    gridMaxCellZ,
    candidates: [],
    candidateSet: new Set<AABBCollider>(),
  };
  cameraColliderIndices.set(key, next);
  return next;
}

/** Reuses a small candidate buffer for repeated third-person camera collision checks. */
function getCameraColliderCandidates(
  colliders: readonly AABBCollider[],
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
): readonly AABBCollider[] {
  const index = getCameraColliderIndex(colliders);
  index.candidates.length = 0;
  index.candidateSet.clear();

  if (index.hasGridColliders) {
    const minCellX = Math.max(index.gridMinCellX, Math.floor(minX / CAMERA_COLLIDER_GRID_CELL_M));
    const maxCellX = Math.min(index.gridMaxCellX, Math.floor(maxX / CAMERA_COLLIDER_GRID_CELL_M));
    const minCellZ = Math.max(index.gridMinCellZ, Math.floor(minZ / CAMERA_COLLIDER_GRID_CELL_M));
    const maxCellZ = Math.min(index.gridMaxCellZ, Math.floor(maxZ / CAMERA_COLLIDER_GRID_CELL_M));
    for (let cellX = minCellX; cellX <= maxCellX; cellX++) {
      for (let cellZ = minCellZ; cellZ <= maxCellZ; cellZ++) {
        const bucket = index.grid.get(cameraColliderCellKey(cellX, cellZ));
        if (!bucket) continue;
        for (const collider of bucket) {
          if (index.candidateSet.has(collider)) continue;
          index.candidateSet.add(collider);
          index.candidates.push(collider);
        }
      }
    }
  }

  for (const collider of index.global) {
    if (collider.maxX < minX || collider.minX > maxX || collider.maxZ < minZ || collider.minZ > maxZ) continue;
    if (index.candidateSet.has(collider)) continue;
    index.candidateSet.add(collider);
    index.candidates.push(collider);
  }
  return index.candidates;
}

export const DEFAULT_THIRD_PERSON_DISTANCE_M = 4.8;
export const MIN_THIRD_PERSON_DISTANCE_M = 2.2;
export const MAX_THIRD_PERSON_DISTANCE_M = 10.0;
export const THIRD_PERSON_DISTANCE_STEP_M = 0.2;

/** Vertical anchor above player feet (roughly upper chest / eye-neck line). */
export const THIRD_PERSON_LOOK_HEIGHT_M = 1.48;
/** Subtle over-shoulder right offset so the character doesn't occlude center crosshair. */
export const THIRD_PERSON_SHOULDER_OFFSET_M = 0.28;
/** Preferred vertical clearance above player feet to keep camera above ground/plazas. */
export const THIRD_PERSON_MIN_HEIGHT_ABOVE_GROUND_M = 0.55;
/** Hard floor clearance used when squeezed under an extremely low ceiling. */
export const THIRD_PERSON_MIN_FLOOR_CLEARANCE_M = 0.25;
/** Effective camera volume radius (encloses near-plane lens corners). */
export const THIRD_PERSON_CAMERA_RADIUS_M = 0.35;
/** Safe margin kept between camera center and any solid wall/building surface. */
export const THIRD_PERSON_CAMERA_PADDING_M = THIRD_PERSON_CAMERA_RADIUS_M;
/** Preferred comfort threshold before tight interior contraction begins (never overrides collision!). */
export const THIRD_PERSON_MIN_COLLISION_DISTANCE_M = 0.75;

/** Tiny outward epsilon to keep poses strictly outside Minkowski boundaries under float math. */
export const THIRD_PERSON_OBSTRUCTION_EPS_M = 0.002;
/** Deadband against repeated popping when moving parallel to corners/doorframes/seams. */
export const THIRD_PERSON_HYSTERESIS_M = 0.18;
/** Duration (s) of gentle slow-start recovery after an obstruction snaps the boom in. */
export const THIRD_PERSON_RECOVERY_HOLD_SEC = 0.22;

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
/** Gentle recovery rate used immediately after obstruction release to prevent boundary popping. */
export const THIRD_PERSON_HYSTERESIS_RECOVERY_LAMBDA = 0.85;
/** Lateral shoulder offset recovery rate once side clearance reopens. */
export const THIRD_PERSON_SHOULDER_RECOVERY_LAMBDA = 5.5;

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
  /** Safe distance limit computed this frame (<= configured distance, never > obstruction clearance). */
  safeDistanceM: number;
  /** True when follow, rotation, distance, shoulder offset, and recovery hold have converged. */
  settled: boolean;
  /** Active lateral shoulder offset after collision contraction & damping. */
  currentShoulderOffsetM?: number;
  /** Maximum collision-safe shoulder offset computed this frame. */
  safeShoulderOffsetM?: number;
  /** Remaining gentle-recovery hold timer (seconds) after an obstruction pull-in. */
  recoveryHoldSec?: number;
  /** Closest blocking collider ID (deterministic tie-break by ID). */
  hitColliderId?: string | null;
  /** True when the boom contracted below THIRD_PERSON_MIN_COLLISION_DISTANCE_M due to tight geometry. */
  contracted?: boolean;
  /** True when collision-aware fallback (shoulder collapse, ceiling drop, or focus retreat) ran. */
  fallbackUsed?: boolean;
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
  /** Optional override for lateral shoulder offset (defaults to THIRD_PERSON_SHOULDER_OFFSET_M). */
  shoulderOffsetM?: number;
  /** Optional override for effective camera bounding radius (defaults to THIRD_PERSON_CAMERA_RADIUS_M). */
  cameraRadiusM?: number;
  /** Optional door map to ignore open doors (mirrors `isColliderActive`). */
  doorMap?: Map<string, DoorState>;
  /** Optional custom collider filter. */
  isColliderSolid?: (c: AABBCollider) => boolean;
}

export interface ThirdPersonCollisionOptions {
  padding?: number;
  /** Alias for `padding`; specifies the camera's effective bounding radius. */
  cameraRadiusM?: number;
  /**
   * Deprecated safety-conflict parameter retained only for source compatibility.
   * Physical obstruction clearance ALWAYS overrides minimum distance.
   */
  minDistanceM?: number;
  doorMap?: Map<string, DoorState>;
  isColliderSolid?: (c: AABBCollider) => boolean;
}

export interface ThirdPersonCollisionResult {
  hit: boolean;
  hitFraction: number;
  hitDistanceM: number;
  safeDistanceM: number;
  hitColliderId: string | null;
  /** True when safeDistanceM had to contract below THIRD_PERSON_MIN_COLLISION_DISTANCE_M. */
  contracted: boolean;
}

export interface CameraVolumeClearanceResult {
  clear: boolean;
  /** Signed clearance between camera center and nearest solid AABB minus required radius (< 0 = penetrating volume). */
  signedClearanceM: number;
  /** Euclidean distance from camera center to nearest solid raw AABB surface (0 = inside raw solid). */
  surfaceDistanceM: number;
  colliderId: string | null;
}

export interface ResolvedThirdPersonPose {
  camX: number;
  camY: number;
  camZ: number;
  distanceM: number;
  safeDistanceM: number;
  shoulderOffsetM: number;
  safeShoulderOffsetM: number;
  obstructed: boolean;
  hitColliderId: string | null;
  contracted: boolean;
  fallbackUsed: boolean;
  surfaceDistanceM: number;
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
 * expanded uniformly by `padding` (exact swept axis-aligned volume of half-extent
 * `padding`, conservatively enclosing a swept sphere of radius `padding`).
 * Returns earliest hit fraction `t in [0, 1]` or `null` when clear.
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

/** Exact Euclidean distance from `point` to the nearest point on/inside `box` (0 when inside). */
export function distancePointToAABB(
  point: Vec3Like,
  box: Pick<AABBCollider, 'minX' | 'maxX' | 'minY' | 'maxY' | 'minZ' | 'maxZ'>,
): number {
  const cx = Math.max(box.minX, Math.min(box.maxX, point.x));
  const cy = Math.max(box.minY, Math.min(box.maxY, point.y));
  const cz = Math.max(box.minZ, Math.min(box.maxZ, point.z));
  return Math.hypot(point.x - cx, point.y - cy, point.z - cz);
}

/** True when `point` lies strictly inside the raw (unpadded) AABB volume. */
export function isPointInsideRawAABB(
  point: Vec3Like,
  box: Pick<AABBCollider, 'minX' | 'maxX' | 'minY' | 'maxY' | 'minZ' | 'maxZ'>,
  inset = 0,
): boolean {
  return (
    point.x > box.minX + inset &&
    point.x < box.maxX - inset &&
    point.y > box.minY + inset &&
    point.y < box.maxY - inset &&
    point.z > box.minZ + inset &&
    point.z < box.maxZ - inset
  );
}

function defaultCameraBlocksCollider(c: AABBCollider, doorMap?: Map<string, DoorState>): boolean {
  // Low curbs, railings, and reflecting pool water basins should not snap the boom camera inward.
  if (c.category === 'curb' || c.category === 'railing' || c.category === 'water') return false;
  if (c.doorId && doorMap) {
    const door = doorMap.get(c.doorId);
    if (door && door.openProgress >= 0.72) return false;
  }
  return true;
}

function isColliderSolidForCamera(c: AABBCollider, options?: ThirdPersonCollisionOptions): boolean {
  return options?.isColliderSolid
    ? options.isColliderSolid(c)
    : defaultCameraBlocksCollider(c, options?.doorMap);
}

function resolveCameraRadius(options?: ThirdPersonCollisionOptions): number {
  const raw = options?.cameraRadiusM ?? options?.padding ?? THIRD_PERSON_CAMERA_RADIUS_M;
  if (!Number.isFinite(raw) || raw < 0) return THIRD_PERSON_CAMERA_RADIUS_M;
  return raw;
}

/**
 * Evaluate exact camera sphere clearance at a single candidate position against
 * all active solid colliders.
 */
export function checkCameraVolumeClearance(
  position: Vec3Like,
  colliders: readonly AABBCollider[],
  options?: ThirdPersonCollisionOptions,
): CameraVolumeClearanceResult {
  if (colliders.length === 0) {
    return {
      clear: true,
      signedClearanceM: Infinity,
      surfaceDistanceM: Infinity,
      colliderId: null,
    };
  }

  const index = getCameraColliderIndex(colliders);
  if (!index.hasGridColliders && index.global.length === 0) {
    return {
      clear: true,
      signedClearanceM: Infinity,
      surfaceDistanceM: Infinity,
      colliderId: null,
    };
  }

  const radius = resolveCameraRadius(options);
  let minSurfaceDist = Infinity;
  let closestId: string | null = null;

  // Evaluate large/global colliders once directly so far-away global volumes
  // never force grid expansion sweeps.
  for (let i = 0; i < index.global.length; i++) {
    const c = index.global[i];
    if (!isColliderSolidForCamera(c, options)) continue;
    const dist = distancePointToAABB(position, c);
    if (
      dist < minSurfaceDist - 1e-9 ||
      (Math.abs(dist - minSurfaceDist) <= 1e-9 && (closestId === null || c.id < closestId))
    ) {
      minSurfaceDist = dist;
      closestId = c.id;
    }
  }

  if (index.hasGridColliders) {
    let searchRadius = Math.max(CAMERA_COLLIDER_GRID_CELL_M, radius);
    const maxBoundDist = Math.max(
      Math.abs(position.x - index.gridMinX),
      Math.abs(position.x - index.gridMaxX),
      Math.abs(position.z - index.gridMinZ),
      Math.abs(position.z - index.gridMaxZ),
    );
    const globalBestDist = minSurfaceDist;
    const globalBestId = closestId;

    // Expand only when the nearest surface may still lie outside the current search box.
    // Once the best distance is <= searchRadius, OR the search box already covers the
    // entire occupied grid bounds, the nearest surface result is exact.
    for (let expansion = 0; expansion < 12; expansion++) {
      minSurfaceDist = globalBestDist;
      closestId = globalBestId;
      const minX = position.x - searchRadius;
      const maxX = position.x + searchRadius;
      const minZ = position.z - searchRadius;
      const maxZ = position.z + searchRadius;
      const coversAllGrid =
        minX <= index.gridMinX &&
        maxX >= index.gridMaxX &&
        minZ <= index.gridMinZ &&
        maxZ >= index.gridMaxZ;
      const candidates = getCameraColliderCandidates(colliders, minX, maxX, minZ, maxZ);

      for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i];
        if (!isColliderSolidForCamera(c, options)) continue;
        const dist = distancePointToAABB(position, c);
        if (
          dist < minSurfaceDist - 1e-9 ||
          (Math.abs(dist - minSurfaceDist) <= 1e-9 && (closestId === null || c.id < closestId))
        ) {
          minSurfaceDist = dist;
          closestId = c.id;
        }
      }

      if (coversAllGrid) break;
      if (closestId !== null && minSurfaceDist <= searchRadius) break;
      if (searchRadius >= maxBoundDist) break;
      searchRadius = Math.min(searchRadius * 2, maxBoundDist + CAMERA_COLLIDER_GRID_CELL_M);
    }
  }

  if (closestId === null) {
    return {
      clear: true,
      signedClearanceM: Infinity,
      surfaceDistanceM: Infinity,
      colliderId: null,
    };
  }

  const signed = minSurfaceDist - radius;
  return {
    clear: signed >= -THIRD_PERSON_OBSTRUCTION_EPS_M,
    signedClearanceM: signed,
    surfaceDistanceM: minSurfaceDist,
    colliderId: closestId,
  };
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
 * Cast the camera's effective swept volume from `pivot` to `idealCamera` against
 * active solid physics colliders (thin walls, corners, narrow corridors, door
 * frames, closed doors, low ceilings, overlapping colliders).
 *
 * Physical obstruction clearance ALWAYS takes precedence over preferred follow
 * distance and minimum comfort distance (`safeDistanceM <= hitDistanceM`).
 * Ties between equidistant overlapping colliders are resolved deterministically
 * by collider ID.
 */
export function computeSafeThirdPersonDistance(
  pivot: Vec3Like,
  idealCamera: Vec3Like,
  colliders: readonly AABBCollider[],
  options?: ThirdPersonCollisionOptions,
): ThirdPersonCollisionResult {
  const fullDist = Math.hypot(idealCamera.x - pivot.x, idealCamera.y - pivot.y, idealCamera.z - pivot.z);
  if (colliders.length === 0) {
    return {
      hit: false,
      hitFraction: 1,
      hitDistanceM: fullDist,
      safeDistanceM: fullDist,
      hitColliderId: null,
      contracted: false,
    };
  }
  const radius = resolveCameraRadius(options);
  const comfortMinDist = options?.minDistanceM ?? THIRD_PERSON_MIN_COLLISION_DISTANCE_M;

  if (fullDist < 1e-6) {
    const vol = checkCameraVolumeClearance(pivot, colliders, { ...options, cameraRadiusM: radius });
    return {
      hit: !vol.clear,
      hitFraction: vol.clear ? 1 : 0,
      hitDistanceM: vol.clear ? fullDist : 0,
      safeDistanceM: vol.clear ? fullDist : 0,
      hitColliderId: vol.clear ? null : vol.colliderId,
      contracted: !vol.clear,
    };
  }

  // Segment AABB expanded by camera radius for fast broadphase rejection
  const segMinX = Math.min(pivot.x, idealCamera.x) - radius;
  const segMaxX = Math.max(pivot.x, idealCamera.x) + radius;
  const segMinY = Math.min(pivot.y, idealCamera.y) - radius;
  const segMaxY = Math.max(pivot.y, idealCamera.y) + radius;
  const segMinZ = Math.min(pivot.z, idealCamera.z) - radius;
  const segMaxZ = Math.max(pivot.z, idealCamera.z) + radius;

  let bestT = 1;
  let hitColliderId: string | null = null;
  const candidates = getCameraColliderCandidates(colliders, segMinX, segMaxX, segMinZ, segMaxZ);

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    if (c.maxX < segMinX || c.minX > segMaxX) continue;
    if (c.maxZ < segMinZ || c.minZ > segMaxZ) continue;
    if (c.maxY < segMinY || c.minY > segMaxY) continue;
    if (!isColliderSolidForCamera(c, options)) continue;

    // Exact swept volume query (camera half-extent = radius). Never skip t === 0:
    // if the camera volume already contacts a thin wall/door/slab at the pivot,
    // advancing further along the boom risks tunneling through the obstruction.
    const t = intersectSegmentAABB(pivot, idealCamera, c, radius);
    if (t === null) continue;
    if (
      t < bestT - 1e-9 ||
      (Math.abs(t - bestT) <= 1e-9 && (hitColliderId === null || c.id < hitColliderId))
    ) {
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
      contracted: false,
    };
  }

  const rawHitDistanceM = Math.max(0, Math.min(fullDist, bestT * fullDist));
  // Keep a tiny outward safety epsilon so float rounding never leaves the camera touching a solid face
  const safeDistanceM =
    bestT > 0 && bestT < 1
      ? Math.max(0, rawHitDistanceM - THIRD_PERSON_OBSTRUCTION_EPS_M)
      : rawHitDistanceM;

  return {
    hit: true,
    hitFraction: bestT,
    hitDistanceM: rawHitDistanceM,
    safeDistanceM,
    hitColliderId,
    contracted: safeDistanceM < comfortMinDist - 1e-6,
  };
}

function pickBestFallbackPose(
  focus: Vec3Like,
  playerY: number,
  yaw: number,
  boomPitch: number,
  colliders: readonly AABBCollider[],
  options: ThirdPersonCollisionOptions,
  radius: number,
): { pos: Vec3Like; distanceM: number; shoulderOffsetM: number; surfaceDistanceM: number; colliderId: string | null } {
  const floorMinY = playerY + THIRD_PERSON_MIN_FLOOR_CLEARANCE_M;
  const sinY = Math.sin(yaw);
  const cosY = Math.cos(yaw);
  const rightX = -cosY;
  const rightZ = sinY;
  const backX = -sinY * Math.cos(boomPitch);
  const backZ = -cosY * Math.cos(boomPitch);
  const backLen = Math.hypot(backX, backZ) || 1;
  const bx = backX / backLen;
  const bz = backZ / backLen;

  // Deterministic ring of collision-aware fallback candidates near the pivot:
  // 1) pivot itself, 2) lowered under very low ceilings, 3) slight side shifts, 4) short rear pullbacks.
  const candidates: Array<{ pos: Vec3Like; distanceM: number; shoulderOffsetM: number }> = [
    { pos: { x: focus.x, y: focus.y, z: focus.z }, distanceM: 0, shoulderOffsetM: 0 },
  ];

  const dropSteps = [0.2, 0.4, 0.65, 0.9, 1.15];
  for (let i = 0; i < dropSteps.length; i++) {
    const y = Math.max(floorMinY, focus.y - dropSteps[i]);
    if (y < focus.y - 1e-3) {
      candidates.push({ pos: { x: focus.x, y, z: focus.z }, distanceM: 0, shoulderOffsetM: 0 });
    }
  }

  const probeRadii = [0.22, 0.45];
  for (let ri = 0; ri < probeRadii.length; ri++) {
    const d = probeRadii[ri];
    candidates.push(
      { pos: { x: focus.x - rightX * d, y: focus.y, z: focus.z - rightZ * d }, distanceM: 0, shoulderOffsetM: -d },
      { pos: { x: focus.x + rightX * d, y: focus.y, z: focus.z + rightZ * d }, distanceM: 0, shoulderOffsetM: d },
      { pos: { x: focus.x + bx * d, y: focus.y, z: focus.z + bz * d }, distanceM: d, shoulderOffsetM: 0 },
      { pos: { x: focus.x - bx * d, y: focus.y, z: focus.z - bz * d }, distanceM: 0, shoulderOffsetM: 0 },
    );
  }

  const focusClearance = checkCameraVolumeClearance(focus, colliders, { ...options, cameraRadiusM: radius });
  let best = {
    pos: { x: focus.x, y: focus.y, z: focus.z },
    distanceM: 0,
    shoulderOffsetM: 0,
    surfaceDistanceM: focusClearance.surfaceDistanceM,
    colliderId: focusClearance.colliderId,
  };

  for (let i = 1; i < candidates.length; i++) {
    const cand = candidates[i];
    // Reject any candidate that jumps across a solid wall between focus and cand
    const link = computeSafeThirdPersonDistance(focus, cand.pos, colliders, { ...options, cameraRadiusM: 0.01 });
    if (link.hit && link.hitFraction < 0.99) continue;
    const clear = checkCameraVolumeClearance(cand.pos, colliders, { ...options, cameraRadiusM: radius });
    // Prefer any strictly greater surface clearance (capped at full radius so nearer pivot wins once fully clear!)
    const score = Math.min(clear.surfaceDistanceM, radius);
    const bestScore = Math.min(best.surfaceDistanceM, radius);
    if (score > bestScore + 1e-4) {
      best = {
        pos: cand.pos,
        distanceM: cand.distanceM,
        shoulderOffsetM: cand.shoulderOffsetM,
        surfaceDistanceM: clear.surfaceDistanceM,
        colliderId: clear.colliderId,
      };
    }
  }

  return best;
}

/**
 * Authoritative multi-stage third-person camera pose resolver:
 *   1. Swept-volume shoulder offset check (`focus -> shoulderAnchor`).
 *   2. Swept-volume boom check (`shoulderAnchor -> idealCam`).
 *   3. Vertical floor clamp with ceiling/lintel re-sweep and diagonal LOS check.
 *   4. Final effective-volume penetration audit with controlled contraction & fallback.
 */
export function resolveThirdPersonCameraPose(
  focus: Vec3Like,
  yaw: number,
  boomPitch: number,
  desiredDistanceM: number,
  desiredShoulderOffsetM: number,
  playerY: number,
  colliders: readonly AABBCollider[],
  options?: ThirdPersonCollisionOptions,
): ResolvedThirdPersonPose {
  const radius = resolveCameraRadius(options);
  const colOpts: ThirdPersonCollisionOptions = { ...options, cameraRadiusM: radius };
  const clampedDist = Math.max(0, desiredDistanceM);
  const sinY = Math.sin(yaw);
  const cosY = Math.cos(yaw);
  const cosP = Math.cos(boomPitch);
  const sinP = Math.sin(boomPitch);
  const rightX = -cosY;
  const rightZ = sinY;
  const backX = -sinY * cosP;
  const backY = sinP;
  const backZ = -cosY * cosP;

  let obstructed = false;
  let hitColliderId: string | null = null;
  let fallbackUsed = false;

  const evaluateBranch = (targetShoulder: number, targetDist: number) => {
    let branchObstructed = false;
    let branchHitId: string | null = null;
    let branchFallback = false;

    // Stage 1: Shoulder offset swept-volume test
    let safeShoulder = targetShoulder;
    if (Math.abs(targetShoulder) > 1e-4) {
      const idealShoulder: Vec3Like = {
        x: focus.x + rightX * targetShoulder,
        y: focus.y,
        z: focus.z + rightZ * targetShoulder,
      };
      const shCol = computeSafeThirdPersonDistance(focus, idealShoulder, colliders, colOpts);
      if (shCol.hit) {
        branchObstructed = true;
        branchHitId = shCol.hitColliderId;
        safeShoulder = Math.sign(targetShoulder) * shCol.safeDistanceM;
      }
    }

    const shoulderAnchor: Vec3Like = {
      x: focus.x + rightX * safeShoulder,
      y: focus.y,
      z: focus.z + rightZ * safeShoulder,
    };

    // Stage 2: Boom swept-volume test from safe shoulder anchor
    let safeDist = targetDist;
    const idealCam: Vec3Like = {
      x: shoulderAnchor.x + backX * targetDist,
      y: shoulderAnchor.y + backY * targetDist,
      z: shoulderAnchor.z + backZ * targetDist,
    };
    const boomCol = computeSafeThirdPersonDistance(shoulderAnchor, idealCam, colliders, colOpts);
    if (boomCol.hit) {
      branchObstructed = true;
      if (branchHitId === null || boomCol.hitFraction <= 0.999) {
        branchHitId = boomCol.hitColliderId;
      }
      safeDist = boomCol.safeDistanceM;
    }

    let cam: Vec3Like = {
      x: shoulderAnchor.x + backX * safeDist,
      y: shoulderAnchor.y + backY * safeDist,
      z: shoulderAnchor.z + backZ * safeDist,
    };

    // Stage 3: Vertical floor clamp + ceiling/overhang revalidation
    const minY = playerY + THIRD_PERSON_MIN_HEIGHT_ABOVE_GROUND_M;
    if (cam.y < minY) {
      const liftTarget: Vec3Like = { x: cam.x, y: minY, z: cam.z };
      const liftCol = computeSafeThirdPersonDistance(cam, liftTarget, colliders, colOpts);
      if (liftCol.hit) {
        branchObstructed = true;
        branchHitId = liftCol.hitColliderId;
        branchFallback = true;
        cam = {
          x: cam.x,
          y: cam.y + (minY - cam.y) * Math.max(0, liftCol.hitFraction - THIRD_PERSON_OBSTRUCTION_EPS_M),
          z: cam.z,
        };
      } else {
        cam = liftTarget;
      }

      // Revalidate diagonal LOS from shoulderAnchor to vertically-clamped camera
      const recheck = computeSafeThirdPersonDistance(shoulderAnchor, cam, colliders, colOpts);
      if (recheck.hit) {
        branchObstructed = true;
        branchHitId = recheck.hitColliderId;
        branchFallback = true;
        const segLen = Math.hypot(
          cam.x - shoulderAnchor.x,
          cam.y - shoulderAnchor.y,
          cam.z - shoulderAnchor.z,
        );
        const frac = segLen > 1e-6 ? Math.max(0, Math.min(1, recheck.safeDistanceM / segLen)) : 0;
        cam = {
          x: shoulderAnchor.x + (cam.x - shoulderAnchor.x) * frac,
          y: shoulderAnchor.y + (cam.y - shoulderAnchor.y) * frac,
          z: shoulderAnchor.z + (cam.z - shoulderAnchor.z) * frac,
        };
        safeDist = Math.min(safeDist, segLen * frac);
      }
    }

    // Check full diagonal from focus -> final cam so corners/door frames can never bisect the camera
    const focusRecheck = computeSafeThirdPersonDistance(focus, cam, colliders, colOpts);
    if (focusRecheck.hit) {
      branchObstructed = true;
      branchHitId = focusRecheck.hitColliderId;
      branchFallback = true;
      const distFromFocus = Math.hypot(cam.x - focus.x, cam.y - focus.y, cam.z - focus.z);
      const frac = distFromFocus > 1e-6 ? Math.max(0, Math.min(1, focusRecheck.safeDistanceM / distFromFocus)) : 0;
      cam = {
        x: focus.x + (cam.x - focus.x) * frac,
        y: focus.y + (cam.y - focus.y) * frac,
        z: focus.z + (cam.z - focus.z) * frac,
      };
      safeDist = Math.hypot(cam.x - focus.x, cam.y - focus.y, cam.z - focus.z);
      safeShoulder *= frac;
    }

    const volCheck = checkCameraVolumeClearance(cam, colliders, colOpts);
    return {
      cam,
      safeDist,
      safeShoulder,
      obstructed: branchObstructed || !volCheck.clear,
      hitColliderId: volCheck.clear ? branchHitId : volCheck.colliderId,
      fallbackUsed: branchFallback,
      volCheck,
    };
  };

  let result = evaluateBranch(desiredShoulderOffsetM, clampedDist);
  obstructed = result.obstructed;
  hitColliderId = result.hitColliderId;
  fallbackUsed = result.fallbackUsed;

  // Stage 4A: If shoulder offset caused a tight collision or collapsed clearance, retry centered (shoulder = 0)
  if (
    Math.abs(desiredShoulderOffsetM) > 1e-4 &&
    (!result.volCheck.clear || result.safeDist < THIRD_PERSON_MIN_COLLISION_DISTANCE_M)
  ) {
    const centered = evaluateBranch(0, clampedDist);
    const centeredBetter =
      (centered.volCheck.clear && !result.volCheck.clear) ||
      (centered.volCheck.clear && centered.safeDist > result.safeDist + 0.15) ||
      (!result.volCheck.clear && centered.volCheck.surfaceDistanceM > result.volCheck.surfaceDistanceM + 0.02);
    if (centeredBetter) {
      result = centered;
      obstructed = true;
      hitColliderId = centered.hitColliderId ?? hitColliderId;
      fallbackUsed = true;
    }
  }

  // Stage 4B: If final volume still overlaps a solid collider (e.g. extremely low ceiling,
  // narrow doorway seam, or overlapping wall corners), run deterministic collision-aware fallback.
  if (!result.volCheck.clear) {
    const fb = pickBestFallbackPose(focus, playerY, yaw, boomPitch, colliders, colOpts, radius);
    const fbSurface = fb.surfaceDistanceM;
    if (fbSurface > result.volCheck.surfaceDistanceM + 1e-4 || result.volCheck.surfaceDistanceM <= 0) {
      result = {
        cam: fb.pos,
        safeDist: fb.distanceM,
        safeShoulder: fb.shoulderOffsetM,
        obstructed: true,
        hitColliderId: fb.colliderId ?? hitColliderId,
        fallbackUsed: true,
        volCheck: {
          clear: fbSurface >= radius - THIRD_PERSON_OBSTRUCTION_EPS_M,
          signedClearanceM: fbSurface - radius,
          surfaceDistanceM: fbSurface,
          colliderId: fb.colliderId,
        },
      };
    }
    obstructed = true;
    fallbackUsed = true;
  }

  const finalDistanceM = Math.max(0, Math.min(clampedDist, result.safeDist));
  const contracted = obstructed && finalDistanceM < THIRD_PERSON_MIN_COLLISION_DISTANCE_M - 1e-6;

  return {
    camX: result.cam.x,
    camY: result.cam.y,
    camZ: result.cam.z,
    distanceM: finalDistanceM,
    safeDistanceM: finalDistanceM,
    shoulderOffsetM: result.safeShoulder,
    safeShoulderOffsetM: result.safeShoulder,
    obstructed,
    hitColliderId,
    contracted,
    fallbackUsed,
    surfaceDistanceM: result.volCheck.surfaceDistanceM,
  };
}

export function createInitialThirdPersonCameraState(
  player: { x: number; y: number; z: number; yaw: number; pitch: number },
  configuredDistanceM = DEFAULT_THIRD_PERSON_DISTANCE_M,
  colliders: readonly AABBCollider[] = [],
  options?: ThirdPersonCollisionOptions,
): ThirdPersonCameraState {
  const targetDist = clampThirdPersonDistance(configuredDistanceM);
  const boomPitch = playerPitchToBoomPitch(player.pitch);
  const focus: Vec3Like = {
    x: player.x,
    y: player.y + THIRD_PERSON_LOOK_HEIGHT_M,
    z: player.z,
  };
  const resolved = resolveThirdPersonCameraPose(
    focus,
    player.yaw,
    boomPitch,
    targetDist,
    THIRD_PERSON_SHOULDER_OFFSET_M,
    player.y,
    colliders,
    options,
  );

  return {
    yaw: player.yaw,
    boomPitch,
    currentDistanceM: resolved.distanceM,
    focusX: focus.x,
    focusY: focus.y,
    focusZ: focus.z,
    camX: resolved.camX,
    camY: resolved.camY,
    camZ: resolved.camZ,
    obstructed: resolved.obstructed,
    safeDistanceM: resolved.safeDistanceM,
    settled: true,
    currentShoulderOffsetM: resolved.shoulderOffsetM,
    safeShoulderOffsetM: resolved.safeShoulderOffsetM,
    recoveryHoldSec: 0,
    hitColliderId: resolved.hitColliderId,
    contracted: resolved.contracted,
    fallbackUsed: resolved.fallbackUsed,
  };
}

/**
 * Advance the third-person follow camera by `dtRaw` seconds.
 *
 * - Smooth follow & shortest-arc yaw/pitch rotation.
 * - Multi-stage swept-volume collision avoidance (shoulder + boom + vertical clamp + final audit).
 * - Minimum distance NEVER overrides physical obstruction clearance.
 * - Asymmetric recovery with hysteresis deadband & gentle slow-start hold eliminates
 *   boundary popping around thin walls, corners, door frames, and seams.
 * - Reduced motion snaps follow, rotation, distance, and shoulder offset immediately
 *   while strictly preserving collision safety.
 */
export function stepThirdPersonCamera(
  prev: ThirdPersonCameraState,
  input: ThirdPersonCameraInput,
  colliders: readonly AABBCollider[],
  dtRaw: number,
): ThirdPersonCameraState {
  const dt = Math.max(0, Math.min(0.1, dtRaw));
  const configuredDist = clampThirdPersonDistance(input.configuredDistanceM);
  const desiredShoulder = input.shoulderOffsetM ?? THIRD_PERSON_SHOULDER_OFFSET_M;
  const radius = input.cameraRadiusM ?? THIRD_PERSON_CAMERA_RADIUS_M;
  const colOpts: ThirdPersonCollisionOptions = {
    cameraRadiusM: radius,
    doorMap: input.doorMap,
    isColliderSolid: input.isColliderSolid,
  };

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

  // Evaluate FULL desired envelope to detect obstructions and safe recovery ceiling
  const fullPose = resolveThirdPersonCameraPose(
    focus,
    yaw,
    boomPitch,
    configuredDist,
    desiredShoulder,
    input.playerY,
    colliders,
    colOpts,
  );

  const prevDist = prev.currentDistanceM;
  const prevShoulder = prev.currentShoulderOffsetM ?? desiredShoulder;
  const prevHold = Math.max(0, prev.recoveryHoldSec ?? 0);
  const targetDist = fullPose.obstructed ? fullPose.safeDistanceM : configuredDist;
  const targetShoulder = fullPose.obstructed ? fullPose.safeShoulderOffsetM : desiredShoulder;

  let currentDistanceM: number;
  let recoveryHoldSec = prevHold;

  if (input.reducedMotion) {
    currentDistanceM = targetDist;
    recoveryHoldSec = 0;
  } else if (targetDist < prevDist - 1e-4) {
    // Immediate safety contraction on obstruction — clearance always wins over comfort distance
    currentDistanceM = fullPose.obstructed
      ? targetDist
      : dampScalar(prevDist, targetDist, THIRD_PERSON_OBSTRUCT_PULL_LAMBDA, dt);
    if (fullPose.obstructed) {
      recoveryHoldSec = THIRD_PERSON_RECOVERY_HOLD_SEC;
    }
  } else if (fullPose.obstructed && targetDist - prevDist < THIRD_PERSON_HYSTERESIS_M) {
    // Hysteresis deadband: hold steady while grazing corners/doorframes/overlapping seams
    currentDistanceM = prevDist;
    recoveryHoldSec = Math.max(prevHold, THIRD_PERSON_RECOVERY_HOLD_SEC * 0.5);
  } else {
    // Asymmetric gentle recovery: slow-start during hold window prevents popping on boundary chatter,
    // while immediately beginning smooth progress once the path clears.
    const lambda =
      prevHold > 0 ? THIRD_PERSON_HYSTERESIS_RECOVERY_LAMBDA : THIRD_PERSON_RECOVERY_LAMBDA;
    currentDistanceM = dampScalar(prevDist, targetDist, lambda, dt);
    recoveryHoldSec = Math.max(0, prevHold - dt);
  }

  // Clamp strictly within safe boom limit even after damping
  if (currentDistanceM > fullPose.safeDistanceM) {
    currentDistanceM = fullPose.safeDistanceM;
  }

  // Same asymmetric contraction / damped recovery for lateral shoulder offset
  let currentShoulderOffsetM: number;
  if (input.reducedMotion) {
    currentShoulderOffsetM = targetShoulder;
  } else if (Math.abs(targetShoulder) < Math.abs(prevShoulder) - 1e-4) {
    currentShoulderOffsetM = fullPose.obstructed
      ? targetShoulder
      : dampScalar(prevShoulder, targetShoulder, THIRD_PERSON_OBSTRUCT_PULL_LAMBDA, dt);
  } else if (
    fullPose.obstructed &&
    Math.abs(targetShoulder - prevShoulder) < THIRD_PERSON_HYSTERESIS_M * 0.5
  ) {
    currentShoulderOffsetM = prevShoulder;
  } else {
    const shLambda =
      prevHold > 0 ? THIRD_PERSON_HYSTERESIS_RECOVERY_LAMBDA : THIRD_PERSON_SHOULDER_RECOVERY_LAMBDA;
    currentShoulderOffsetM = dampScalar(prevShoulder, targetShoulder, shLambda, dt);
  }

  // Preserve desired sign when both are non-zero; never exceed safe shoulder clearance
  if (Math.abs(currentShoulderOffsetM) > Math.abs(fullPose.safeShoulderOffsetM) + 1e-6) {
    currentShoulderOffsetM = fullPose.safeShoulderOffsetM;
  }

  // FINAL AUTHORITATIVE REVALIDATION:
  // Re-run full swept-volume + floor/ceiling + volume-clearance validation on the damped pose
  // so no intermediate damping, shoulder shift, or vertical clamp can ever penetrate a solid!
  // Short-circuit when the damped distance & shoulder already match the evaluated fullPose.
  const reuseFullPose =
    Math.abs(currentDistanceM - configuredDist) < 1e-6 &&
    Math.abs(currentShoulderOffsetM - desiredShoulder) < 1e-6;
  const finalPose = reuseFullPose
    ? fullPose
    : resolveThirdPersonCameraPose(
        focus,
        yaw,
        boomPitch,
        currentDistanceM,
        currentShoulderOffsetM,
        input.playerY,
        colliders,
        colOpts,
      );

  const focusErr = Math.hypot(targetFocus.x - followX, targetFocus.y - followY, targetFocus.z - followZ);
  const angleErr =
    Math.abs(shortestAngleDeltaRad(yaw, input.playerYaw)) + Math.abs(targetBoomPitch - boomPitch);
  const distErr = Math.abs(targetDist - finalPose.distanceM);
  const shoulderErr = Math.abs(targetShoulder - finalPose.shoulderOffsetM);
  const settled =
    focusErr < 0.01 &&
    angleErr < 0.002 &&
    distErr < 0.015 &&
    shoulderErr < 0.01 &&
    recoveryHoldSec <= 1e-4;

  return {
    yaw,
    boomPitch,
    currentDistanceM: finalPose.distanceM,
    focusX: followX,
    focusY: followY,
    focusZ: followZ,
    camX: finalPose.camX,
    camY: finalPose.camY,
    camZ: finalPose.camZ,
    obstructed: fullPose.obstructed || finalPose.obstructed,
    safeDistanceM: fullPose.safeDistanceM,
    settled,
    currentShoulderOffsetM: finalPose.shoulderOffsetM,
    safeShoulderOffsetM: fullPose.safeShoulderOffsetM,
    recoveryHoldSec,
    hitColliderId: finalPose.hitColliderId ?? fullPose.hitColliderId,
    contracted: finalPose.contracted || fullPose.contracted,
    fallbackUsed: finalPose.fallbackUsed || fullPose.fallbackUsed,
  };
}
