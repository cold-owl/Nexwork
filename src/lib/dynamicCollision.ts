/**
 * NOCTURNE — Dynamic Entity Collision & Physical Interaction Solver.
 *
 * Pure deterministic TypeScript module (zero React / DOM / Three.js imports)
 * handling:
 * - Player ↔ Player capsule collisions (walking, running, sliding, crowding)
 * - Vehicle ↔ Vehicle oriented-box (OBB) collisions with swept mid-step
 *   detection to prevent high-speed tunneling
 * - Vehicle ↔ Pedestrian collisions (player↔NPC, player↔remote ped,
 *   remote vehicle↔local ped, NPC↔pedestrian) with controlled, recoverable
 *   knockback and automatic vehicle braking — zero gore/injury/damage systems
 * - Spatial isolation between rooms, districts, private scopes, and vertical
 *   elevation layers (upper/lower decks, skybridges, underground)
 * - Spatial hash grid acceleration so large player & traffic populations stay
 *   cheap inside the 60 Hz fixed-step loop
 */

import {
  PLAYER_HEIGHT_M,
  PLAYER_RADIUS_M,
  VEHICLE_COLLISION_HEIGHT_M,
} from './nocturnePhysics';

/** Authoritative physical envelope for hover vehicles (never modified by cosmetics). */
// Full dynamic OBB now encloses the rendered hard body, including the
// forward splitter/lightbar and the outer stabilizer fins. Keep synchronized
// with the mesh-envelope regression in phase3VehicleSystem.test.ts.
export const HOVER_VEHICLE_HALF_WIDTH_M = 1.08;
export const HOVER_VEHICLE_HALF_LENGTH_M = 1.95;
export const HOVER_VEHICLE_HEIGHT_M = VEHICLE_COLLISION_HEIGHT_M;

/**
 * Authoritative physical envelope for existing PRT transit pods, derived directly
 * from the rendered model in `nocturneTransitBuilder.ts`:
 * - undercarriage: 1.82m W x 0.28m H x 3.55m L at y=0.34
 * - hull capsule:  1.91m W x 1.14m H x 4.29m L at y=0.72
 * - beltline trim: 1.98m W x 0.08m H x 3.05m L at y=0.76
 * - light bars:    outer Z = +/-2.14m (4.28m L)
 * - roof fin top:  y=2.07m
 */
export const PRT_POD_HALF_WIDTH_M = 0.99;
export const PRT_POD_HALF_LENGTH_M = 2.15;
export const PRT_POD_HEIGHT_M = 2.08;

export type DynamicEntityKind = 'player-ped' | 'player-vehicle' | 'prt-pod';
export type DynamicEntitySource = 'local' | 'remote' | 'prt';

export interface DynamicEntity {
  id: string;
  kind: DynamicEntityKind;
  source: DynamicEntitySource;
  /** World-space feet/base position in metres. */
  x: number;
  y: number;
  z: number;
  /** Previous substep position for swept vehicle checks (defaults to x,y,z). */
  prevX?: number;
  prevZ?: number;
  /** World-space velocity in m/s. */
  vx: number;
  vy: number;
  vz: number;
  /** Heading in radians (0 = +Z). */
  yaw: number;
  /** Radius for cylindrical/capsule pedestrians (m). */
  radiusM: number;
  /** Half width (local X) for OBB vehicles (m). */
  halfWidthM: number;
  /** Half length (local Z) for OBB vehicles (m). */
  halfLengthM: number;
  /** Entity height for vertical overlap checks (m). */
  heightM: number;
  /** Mass in arbitrary consistent kg units. */
  massKg: number;
  /** Room scope isolation key (e.g. 'exterior', 'room:central-nexus:lobby'). */
  roomScope: string;
  districtId: string;
  /** Whether the entity can be moved by this solver (remote/NPC can be read-only). */
  kinematic?: boolean;
  /** Optional marker when player is recovering from a vehicle bump. */
  stale?: boolean;
}

export interface DynamicCollisionPairEvent {
  type: 'player-player' | 'vehicle-vehicle' | 'vehicle-pedestrian';
  entityAId: string;
  entityBId: string;
  normalX: number;
  normalZ: number;
  penetrationM: number;
  relativeSpeedMps: number;
  impactImpulse: number;
  /** Optional pedestrian knockback velocity delta (clamped, recoverable). */
  knockbackVx?: number;
  knockbackVz?: number;
  /** Recommended braking factor [0..1] for vehicles hitting pedestrians or vehicles. */
  vehicleBrakeFactor?: number;
}

export interface DynamicCollisionResult {
  /** Adjusted local entity position & velocity (when present in input). */
  localDeltaX: number;
  localDeltaZ: number;
  localVx: number;
  localVz: number;
  /** Total collision impulses / braking recommended for local entity. */
  pedestrianKnockbackVx: number;
  pedestrianKnockbackVz: number;
  vehicleBrakingFactor: number;
  vehicleImpactSpeedMps: number;
  events: DynamicCollisionPairEvent[];
  pairsTested: number;
  gridCellsUsed: number;
}

export interface DynamicCollisionStats {
  totalSteps: number;
  totalCollisions: number;
  playerPlayerCount: number;
  vehicleVehicleCount: number;
  vehiclePedestrianCount: number;
  prtPodCollisionCount: number;
  lastPairsTested: number;
  lastActiveDynamicColliders: number;
  lastGridCellsVisited: number;
  lastContactEvents: number;
}

export function createDynamicCollisionStats(): DynamicCollisionStats {
  return {
    totalSteps: 0,
    totalCollisions: 0,
    playerPlayerCount: 0,
    vehicleVehicleCount: 0,
    vehiclePedestrianCount: 0,
    prtPodCollisionCount: 0,
    lastPairsTested: 0,
    lastActiveDynamicColliders: 0,
    lastGridCellsVisited: 0,
    lastContactEvents: 0,
  };
}

/** Per-world reusable scratch storage eliminating per-step Map/Set/array allocations. */
export interface DynamicCollisionScratch {
  ordered: DynamicEntity[];
  grid: Map<number, number[]>;
  touchedKeys: number[];
  seenPairs: Set<number>;
  recordedEvents: Set<number>;
  events: DynamicCollisionPairEvent[];
}

export function createDynamicCollisionScratch(): DynamicCollisionScratch {
  return {
    ordered: [],
    grid: new Map<number, number[]>(),
    touchedKeys: [],
    seenPairs: new Set<number>(),
    recordedEvents: new Set<number>(),
    events: [],
  };
}

/** Mass constants tuned for calm, physically grounded Nocturne interactions. */
export const PEDESTRIAN_MASS_KG = 78;
export const PLAYER_VEHICLE_MASS_KG = 1350;
export const PRT_POD_MASS_KG = 1150;

/** Safe upper limits so collisions never explode, launch, or trap players. */
export const MAX_DYNAMIC_PUSH_PER_STEP_M = 0.85;
export const MAX_PEDESTRIAN_KNOCKBACK_MPS = 6.2;
export const MAX_VEHICLE_IMPULSE_DV_MPS = 14.0;
export const VEHICLE_PEDESTRIAN_BRAKE_MIN = 0.42;

const GRID_CELL_SIZE_M = 16;
const GRID_CELL_KEY_BIAS = 32768;
const GRID_CELL_KEY_STRIDE = 65536;
const PAIR_KEY_STRIDE = 65536;

function packDynCellKey(cx: number, cz: number): number {
  return (cx + GRID_CELL_KEY_BIAS) * GRID_CELL_KEY_STRIDE + (cz + GRID_CELL_KEY_BIAS);
}

export function createPlayerPedEntity(params: {
  id: string;
  source: 'local' | 'remote';
  x: number;
  y: number;
  z: number;
  prevX?: number;
  prevZ?: number;
  vx?: number;
  vy?: number;
  vz?: number;
  yaw: number;
  roomScope: string;
  districtId: string;
  kinematic?: boolean;
}): DynamicEntity {
  return {
    id: params.id,
    kind: 'player-ped',
    source: params.source,
    x: params.x,
    y: params.y,
    z: params.z,
    prevX: params.prevX ?? params.x,
    prevZ: params.prevZ ?? params.z,
    vx: params.vx ?? 0,
    vy: params.vy ?? 0,
    vz: params.vz ?? 0,
    yaw: params.yaw,
    radiusM: PLAYER_RADIUS_M,
    halfWidthM: PLAYER_RADIUS_M,
    halfLengthM: PLAYER_RADIUS_M,
    heightM: PLAYER_HEIGHT_M,
    massKg: PEDESTRIAN_MASS_KG,
    roomScope: params.roomScope,
    districtId: params.districtId,
    kinematic: params.kinematic ?? params.source === 'remote',
  };
}

export function createPlayerVehicleEntity(params: {
  id: string;
  source: 'local' | 'remote';
  x: number;
  y: number;
  z: number;
  prevX?: number;
  prevZ?: number;
  vx?: number;
  vy?: number;
  vz?: number;
  yaw: number;
  roomScope: string;
  districtId: string;
  kinematic?: boolean;
}): DynamicEntity {
  return {
    id: params.id,
    kind: 'player-vehicle',
    source: params.source,
    x: params.x,
    y: params.y,
    z: params.z,
    prevX: params.prevX ?? params.x,
    prevZ: params.prevZ ?? params.z,
    vx: params.vx ?? 0,
    vy: params.vy ?? 0,
    vz: params.vz ?? 0,
    yaw: params.yaw,
    radiusM: Math.hypot(HOVER_VEHICLE_HALF_WIDTH_M, HOVER_VEHICLE_HALF_LENGTH_M),
    halfWidthM: HOVER_VEHICLE_HALF_WIDTH_M,
    halfLengthM: HOVER_VEHICLE_HALF_LENGTH_M,
    heightM: HOVER_VEHICLE_HEIGHT_M,
    massKg: PLAYER_VEHICLE_MASS_KG,
    roomScope: params.roomScope,
    districtId: params.districtId,
    kinematic: params.kinematic ?? params.source === 'remote',
  };
}

export function createPrtPodEntity(params: {
  id: string;
  x: number;
  y: number;
  z: number;
  prevX?: number;
  prevZ?: number;
  vx?: number;
  vy?: number;
  vz?: number;
  yaw: number;
  roomScope?: string;
  districtId?: string;
  kinematic?: boolean;
}): DynamicEntity {
  return {
    id: params.id,
    kind: 'prt-pod',
    source: 'prt',
    x: params.x,
    y: params.y,
    z: params.z,
    prevX: params.prevX ?? params.x,
    prevZ: params.prevZ ?? params.z,
    vx: params.vx ?? 0,
    vy: params.vy ?? 0,
    vz: params.vz ?? 0,
    yaw: params.yaw,
    radiusM: Math.hypot(PRT_POD_HALF_WIDTH_M, PRT_POD_HALF_LENGTH_M),
    halfWidthM: PRT_POD_HALF_WIDTH_M,
    halfLengthM: PRT_POD_HALF_LENGTH_M,
    heightM: PRT_POD_HEIGHT_M,
    massKg: PRT_POD_MASS_KG,
    roomScope: params.roomScope ?? 'exterior',
    districtId: params.districtId ?? 'central-nexus',
    kinematic: params.kinematic ?? false,
  };
}

function isVehicleKind(kind: DynamicEntityKind): boolean {
  return kind === 'player-vehicle' || kind === 'prt-pod';
}

/**
 * Determine whether two dynamic entities occupy the same physical realm.
 * Players inside different rooms/interiors or separated vertically (e.g.
 * elevated skybridge vs street level) must never collide.
 */
export function canEntitiesPhysicallyInteract(a: DynamicEntity, b: DynamicEntity): boolean {
  if (a.id === b.id || a.stale || b.stale) return false;
  // Separate rooms never collide; exterior entities can interact across district borders.
  const scopeA = a.roomScope || 'exterior';
  const scopeB = b.roomScope || 'exterior';
  if (scopeA !== scopeB) return false;

  // Vertical overlap test with small epsilon tolerance for floating hover offset.
  const aMinY = a.y;
  const aMaxY = a.y + a.heightM;
  const bMinY = b.y;
  const bMaxY = b.y + b.heightM;
  if (aMaxY <= bMinY + 0.08 || bMaxY <= aMinY + 0.08) return false;
  return true;
}

interface ContactManifold {
  /** Unit normal pointing from A toward B. */
  nx: number;
  nz: number;
  penetrationM: number;
}

function deterministicFallbackNormal(aId: string, bId: string): { nx: number; nz: number } {
  // Stable non-zero normal when two entities share exact coordinates.
  let hash = 0;
  const key = aId < bId ? `${aId}:${bId}` : `${bId}:${aId}`;
  for (let i = 0; i < key.length; i++) {
    hash = (Math.imul(hash, 31) + key.charCodeAt(i)) | 0;
  }
  const angle = ((hash & 0xffff) / 0xffff) * Math.PI * 2;
  const sign = aId < bId ? 1 : -1;
  return { nx: Math.cos(angle) * sign, nz: Math.sin(angle) * sign };
}

function testCircleCircle(
  ax: number,
  az: number,
  ar: number,
  bx: number,
  bz: number,
  br: number,
  aId: string,
  bId: string,
): ContactManifold | null {
  const dx = bx - ax;
  const dz = bz - az;
  const minDist = ar + br;
  const distSq = dx * dx + dz * dz;
  if (distSq >= minDist * minDist) return null;
  if (distSq < 1e-8) {
    const fallback = deterministicFallbackNormal(aId, bId);
    return { nx: fallback.nx, nz: fallback.nz, penetrationM: minDist };
  }
  const dist = Math.sqrt(distSq);
  return { nx: dx / dist, nz: dz / dist, penetrationM: minDist - dist };
}

/** Circle (pedestrian) vs oriented rectangle (vehicle) in XZ. */
function testObbCircle(
  vx: number,
  vz: number,
  vYaw: number,
  halfW: number,
  halfL: number,
  px: number,
  pz: number,
  pr: number,
  vId: string,
  pId: string,
): ContactManifold | null {
  const cosY = Math.cos(vYaw);
  const sinY = Math.sin(vYaw);
  // Local vehicle basis: +Z is forward (sinY, cosY), +X is right (cosY, -sinY).
  const dx = px - vx;
  const dz = pz - vz;
  const localX = dx * cosY - dz * sinY;
  const localZ = dx * sinY + dz * cosY;

  const clampedX = Math.max(-halfW, Math.min(halfW, localX));
  const clampedZ = Math.max(-halfL, Math.min(halfL, localZ));
  const diffX = localX - clampedX;
  const diffZ = localZ - clampedZ;
  const distSq = diffX * diffX + diffZ * diffZ;

  if (distSq >= pr * pr) return null;

  let localNx = 0;
  let localNz = 0;
  let penetrationM = 0;

  if (distSq > 1e-8) {
    const dist = Math.sqrt(distSq);
    localNx = diffX / dist;
    localNz = diffZ / dist;
    penetrationM = pr - dist;
  } else {
    // Pedestrian center is strictly inside the vehicle footprint — eject along nearest face.
    const penX = halfW - Math.abs(localX);
    const penZ = halfL - Math.abs(localZ);
    if (penX < penZ) {
      localNx = localX >= 0 ? 1 : -1;
      localNz = 0;
      penetrationM = penX + pr;
    } else if (Math.abs(localZ) > 1e-5) {
      localNx = 0;
      localNz = localZ >= 0 ? 1 : -1;
      penetrationM = penZ + pr;
    } else {
      const fb = deterministicFallbackNormal(vId, pId);
      return { nx: fb.nx, nz: fb.nz, penetrationM: Math.min(halfW, halfL) + pr };
    }
  }

  // Transform local normal back to world space.
  const nx = localNx * cosY + localNz * sinY;
  const nz = -localNx * sinY + localNz * cosY;
  return { nx, nz, penetrationM };
}

/** 2D SAT oriented-box vs oriented-box test in XZ. Normal points A → B. */
function testObbObb(
  a: { x: number; z: number; yaw: number; halfWidthM: number; halfLengthM: number; id: string },
  b: { x: number; z: number; yaw: number; halfWidthM: number; halfLengthM: number; id: string },
): ContactManifold | null {
  const cosA = Math.cos(a.yaw);
  const sinA = Math.sin(a.yaw);
  const cosB = Math.cos(b.yaw);
  const sinB = Math.sin(b.yaw);

  // Right (+X) and forward (+Z) unit axes for each OBB.
  const axX = cosA, axZ = -sinA;
  const azX = sinA, azZ = cosA;
  const bxX = cosB, bxZ = -sinB;
  const bzX = sinB, bzZ = cosB;

  const tX = b.x - a.x;
  const tZ = b.z - a.z;

  const axes = [
    { x: axX, z: axZ },
    { x: azX, z: azZ },
    { x: bxX, z: bxZ },
    { x: bzX, z: bzZ },
  ];

  let minOverlap = Infinity;
  let bestNx = 0;
  let bestNz = 0;

  for (const axis of axes) {
    const rA =
      a.halfWidthM * Math.abs(axis.x * axX + axis.z * axZ) +
      a.halfLengthM * Math.abs(axis.x * azX + axis.z * azZ);
    const rB =
      b.halfWidthM * Math.abs(axis.x * bxX + axis.z * bxZ) +
      b.halfLengthM * Math.abs(axis.x * bzX + axis.z * bzZ);
    const dist = Math.abs(tX * axis.x + tZ * axis.z);
    const overlap = rA + rB - dist;
    if (overlap <= 0) return null;
    if (overlap < minOverlap) {
      minOverlap = overlap;
      const sign = tX * axis.x + tZ * axis.z >= 0 ? 1 : -1;
      bestNx = axis.x * sign;
      bestNz = axis.z * sign;
    }
  }

  if (minOverlap === Infinity) return null;
  if (Math.abs(bestNx) + Math.abs(bestNz) < 1e-6) {
    const fb = deterministicFallbackNormal(a.id, b.id);
    bestNx = fb.nx;
    bestNz = fb.nz;
  }
  return { nx: bestNx, nz: bestNz, penetrationM: minOverlap };
}

/**
 * Swept sub-sampling between prev and current positions so boosted vehicles
 * traveling 40 m/s never tunnel through narrow pedestrians or other cars.
 */
function detectContactSwept(a: DynamicEntity, b: DynamicEntity): ContactManifold | null {
  const aVeh = isVehicleKind(a.kind);
  const bVeh = isVehicleKind(b.kind);

  const aMove = Math.hypot(a.x - (a.prevX ?? a.x), a.z - (a.prevZ ?? a.z));
  const bMove = Math.hypot(b.x - (b.prevX ?? b.x), b.z - (b.prevZ ?? b.z));
  const maxMove = Math.max(aMove, bMove);
  // Broad phase conservative bound.
  const broadDist = a.radiusM + b.radiusM + maxMove + 0.25;
  const cx = b.x - a.x;
  const cz = b.z - a.z;
  if (cx * cx + cz * cz > broadDist * broadDist) {
    const pCx = (b.prevX ?? b.x) - (a.prevX ?? a.x);
    const pCz = (b.prevZ ?? b.z) - (a.prevZ ?? a.z);
    if (pCx * pCx + pCz * pCz > broadDist * broadDist) return null;
  }

  const samples = maxMove > 0.45 ? Math.min(5, Math.ceil(maxMove / 0.45)) : 1;
  const apx = a.prevX ?? a.x;
  const apz = a.prevZ ?? a.z;
  const bpx = b.prevX ?? b.x;
  const bpz = b.prevZ ?? b.z;

  for (let s = 1; s <= samples; s++) {
    const t = samples === 1 ? 1 : s / samples;
    const ax = apx + (a.x - apx) * t;
    const az = apz + (a.z - apz) * t;
    const bx = bpx + (b.x - bpx) * t;
    const bz = bpz + (b.z - bpz) * t;

    let hit: ContactManifold | null = null;
    if (!aVeh && !bVeh) {
      hit = testCircleCircle(ax, az, a.radiusM, bx, bz, b.radiusM, a.id, b.id);
    } else if (aVeh && bVeh) {
      hit = testObbObb(
        { x: ax, z: az, yaw: a.yaw, halfWidthM: a.halfWidthM, halfLengthM: a.halfLengthM, id: a.id },
        { x: bx, z: bz, yaw: b.yaw, halfWidthM: b.halfWidthM, halfLengthM: b.halfLengthM, id: b.id },
      );
    } else if (aVeh && !bVeh) {
      hit = testObbCircle(ax, az, a.yaw, a.halfWidthM, a.halfLengthM, bx, bz, b.radiusM, a.id, b.id);
    } else {
      const rev = testObbCircle(bx, bz, b.yaw, b.halfWidthM, b.halfLengthM, ax, az, a.radiusM, b.id, a.id);
      if (rev) {
        hit = { nx: -rev.nx, nz: -rev.nz, penetrationM: rev.penetrationM };
      }
    }
    if (hit) {
      // Scale penetration slightly down if found mid-sweep so position snap stays smooth.
      return s === samples ? hit : { ...hit, penetrationM: Math.max(hit.penetrationM, 0.08) };
    }
  }
  return null;
}

function entityBoundingRadius(e: DynamicEntity): number {
  return isVehicleKind(e.kind) ? Math.hypot(e.halfWidthM, e.halfLengthM) : e.radiusM;
}

function clampVecLength(x: number, z: number, maxLen: number): { x: number; z: number } {
  const len = Math.hypot(x, z);
  if (len <= maxLen || len < 1e-8) return { x, z };
  const s = maxLen / len;
  return { x: x * s, z: z * s };
}

/**
 * Resolve all dynamic collisions involving `localId` (or between any non-kinematic
 * entities in `entities` during multi-entity simulation tests).
 *
 * Uses a spatial hash grid for O(N) average complexity and deterministic ID
 * ordering so tie-breaks never oscillate across frames or clients.
 */
export function solveDynamicCollisions(
  entities: DynamicEntity[],
  localId?: string,
  stats?: DynamicCollisionStats,
  iterations = 2,
  scratch?: DynamicCollisionScratch,
): DynamicCollisionResult {
  const events: DynamicCollisionPairEvent[] = scratch ? scratch.events : [];
  events.length = 0;
  let localEntity: DynamicEntity | undefined;
  if (localId) {
    for (let i = 0; i < entities.length; i++) {
      if (entities[i].id === localId) {
        localEntity = entities[i];
        break;
      }
    }
  }
  const origLocalX = localEntity?.x ?? 0;
  const origLocalZ = localEntity?.z ?? 0;
  let pedKnockX = 0;
  let pedKnockZ = 0;
  let vehBrakeFactor = 1;
  let vehImpactSpeed = 0;

  if (entities.length < 2) {
    if (stats) {
      stats.totalSteps += 1;
      stats.lastPairsTested = 0;
      stats.lastActiveDynamicColliders = entities.length;
      stats.lastGridCellsVisited = 0;
      stats.lastContactEvents = 0;
    }
    return {
      localDeltaX: 0,
      localDeltaZ: 0,
      localVx: localEntity?.vx ?? 0,
      localVz: localEntity?.vz ?? 0,
      pedestrianKnockbackVx: 0,
      pedestrianKnockbackVz: 0,
      vehicleBrakingFactor: 1,
      vehicleImpactSpeedMps: 0,
      events,
      pairsTested: 0,
      gridCellsUsed: 0,
    };
  }

  // Deterministic entity order prevents jitter in crowded groups.
  const ordered = scratch ? scratch.ordered : [];
  ordered.length = 0;
  let isAlreadySorted = true;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (i > 0 && ordered[i - 1].id > e.id) isAlreadySorted = false;
    ordered.push(e);
  }
  if (!isAlreadySorted) {
    ordered.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  // Reuse numeric-keyed spatial hash grid covering each entity's swept footprint.
  const grid = scratch ? scratch.grid : new Map<number, number[]>();
  const touchedKeys = scratch ? scratch.touchedKeys : [];
  for (let t = 0; t < touchedKeys.length; t++) {
    const b = grid.get(touchedKeys[t]);
    if (b) b.length = 0;
  }
  touchedKeys.length = 0;

  for (let i = 0; i < ordered.length; i++) {
    const e = ordered[i];
    if (e.stale) continue;
    const r = entityBoundingRadius(e) + Math.max(Math.abs(e.x - (e.prevX ?? e.x)), Math.abs(e.z - (e.prevZ ?? e.z)));
    const minCx = Math.floor((e.x - r) / GRID_CELL_SIZE_M);
    const maxCx = Math.floor((e.x + r) / GRID_CELL_SIZE_M);
    const minCz = Math.floor((e.z - r) / GRID_CELL_SIZE_M);
    const maxCz = Math.floor((e.z + r) / GRID_CELL_SIZE_M);
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const key = packDynCellKey(cx, cz);
        let bucket = grid.get(key);
        if (!bucket) {
          bucket = [];
          grid.set(key, bucket);
        }
        if (bucket.length === 0) touchedKeys.push(key);
        bucket.push(i);
      }
    }
  }

  const seenPairs = scratch ? scratch.seenPairs : new Set<number>();
  const recordedEvents = scratch ? scratch.recordedEvents : new Set<number>();
  recordedEvents.clear();
  let pairsTested = 0;
  const gridCellsVisited = touchedKeys.length;

  for (let iter = 0; iter < Math.max(1, iterations); iter++) {
    seenPairs.clear();
    for (let ti = 0; ti < touchedKeys.length; ti++) {
      const bucket = grid.get(touchedKeys[ti]);
      if (!bucket || bucket.length < 2) continue;
      for (let bi = 0; bi < bucket.length; bi++) {
        for (let bj = bi + 1; bj < bucket.length; bj++) {
          const i = bucket[bi] < bucket[bj] ? bucket[bi] : bucket[bj];
          const j = bucket[bi] < bucket[bj] ? bucket[bj] : bucket[bi];
          const pairKey = i * PAIR_KEY_STRIDE + j;
          if (seenPairs.has(pairKey)) continue;
          seenPairs.add(pairKey);

          const a = ordered[i];
          const b = ordered[j];
          // When solving on a client with a localId, only resolve pairs where at least one entity is mutable.
          if (a.kinematic && b.kinematic) continue;
          // Early room-scope and vertical separation rejection before any sweep/OBB math.
          if (!canEntitiesPhysicallyInteract(a, b)) continue;

          pairsTested += 1;
          const contact = detectContactSwept(a, b);
          if (!contact) continue;

          const aVeh = isVehicleKind(a.kind);
          const bVeh = isVehicleKind(b.kind);
          const relVx = b.vx - a.vx;
          const relVz = b.vz - a.vz;
          const closingSpeed = -(relVx * contact.nx + relVz * contact.nz); // >0 when approaching

          // Inverse mass weights (kinematic entities act as infinite mass in this client view,
          // while still applying realistic sliding & bounce to the mutable entity).
          const invMassA = a.kinematic ? 0 : 1 / Math.max(1, a.massKg);
          const invMassB = b.kinematic ? 0 : 1 / Math.max(1, b.massKg);
          const invSum = invMassA + invMassB;
          if (invSum <= 0) continue;

          const sepA = (invMassA / invSum) * contact.penetrationM;
          const sepB = (invMassB / invSum) * contact.penetrationM;

          // Position separation clamped per step to prevent sudden teleport snaps.
          const clampedSepA = Math.min(MAX_DYNAMIC_PUSH_PER_STEP_M, sepA);
          const clampedSepB = Math.min(MAX_DYNAMIC_PUSH_PER_STEP_M, sepB);
          a.x -= contact.nx * clampedSepA;
          a.z -= contact.nz * clampedSepA;
          b.x += contact.nx * clampedSepB;
          b.z += contact.nz * clampedSepB;

          const eventType: DynamicCollisionPairEvent['type'] =
            aVeh && bVeh
              ? 'vehicle-vehicle'
              : !aVeh && !bVeh
                ? 'player-player'
                : 'vehicle-pedestrian';

          let impactImpulse = 0;
          let knockbackVx: number | undefined;
          let knockbackVz: number | undefined;
          let pairBrakeFactor: number | undefined;

          if (eventType === 'player-player') {
            // Soft, jitter-free shoulder slide with minimal bounce.
            const restitution = 0.08;
            if (closingSpeed > 0) {
              const jMag = ((1 + restitution) * closingSpeed) / invSum;
              impactImpulse = jMag;
              if (!a.kinematic) {
                a.vx -= contact.nx * jMag * invMassA;
                a.vz -= contact.nz * jMag * invMassA;
              }
              if (!b.kinematic) {
                b.vx += contact.nx * jMag * invMassB;
                b.vz += contact.nz * jMag * invMassB;
              }
            }
          } else if (eventType === 'vehicle-vehicle') {
            // Elastic-damped bumper deflection with friction along tangent.
            const aStaticPrt = a.kind === 'prt-pod' && Math.hypot(a.vx, a.vz) < 0.2;
            const bStaticPrt = b.kind === 'prt-pod' && Math.hypot(b.vx, b.vz) < 0.2;
            const restitution = closingSpeed > 18 ? 0.34 : (aStaticPrt || bStaticPrt ? 0.12 : 0.24);
            const approach = Math.max(0, closingSpeed);
            if (approach > 0) {
              const effInvA = aStaticPrt ? 0 : invMassA;
              const effInvB = bStaticPrt ? 0 : invMassB;
              const effInvSum = effInvA + effInvB;
              if (effInvSum > 0) {
                const jMag = ((1 + restitution) * approach) / effInvSum;
                impactImpulse = jMag;
                const dvA = Math.min(MAX_VEHICLE_IMPULSE_DV_MPS, jMag * effInvA);
                const dvB = Math.min(MAX_VEHICLE_IMPULSE_DV_MPS, jMag * effInvB);
                // Tangent friction transfers realistic lateral scraping feel.
                const tx = -contact.nz;
                const tz = contact.nx;
                const relVt = relVx * tx + relVz * tz;
                const friction = 0.22;
                const jt = Math.max(-jMag * friction, Math.min(jMag * friction, -relVt / effInvSum));

                if (!a.kinematic && !aStaticPrt) {
                  a.vx -= contact.nx * dvA;
                  a.vz -= contact.nz * dvA;
                  a.vx -= tx * jt * effInvA * 0.5;
                  a.vz -= tz * jt * effInvA * 0.5;
                }
                if (!b.kinematic && !bStaticPrt) {
                  b.vx += contact.nx * dvB;
                  b.vz += contact.nz * dvB;
                  b.vx += tx * jt * effInvB * 0.5;
                  b.vz += tz * jt * effInvB * 0.5;
                }
              }
            }
            pairBrakeFactor = approach > 12 ? 0.72 : approach > 5 ? 0.85 : 0.94;
            if (a.id === localId || b.id === localId) {
              vehBrakeFactor = Math.min(vehBrakeFactor, pairBrakeFactor);
              vehImpactSpeed = Math.max(vehImpactSpeed, approach);
            }
          } else {
            // Vehicle ↔ Pedestrian: recoverable knockback for moving vehicles;
            // calm solid stop/slide when walking into a stationary vehicle/pod.
            const veh = aVeh ? a : b;
            const ped = aVeh ? b : a;
            // Normal pointing from vehicle toward pedestrian.
            const vToP_nx = aVeh ? contact.nx : -contact.nx;
            const vToP_nz = aVeh ? contact.nz : -contact.nz;

            const vehSpeed = Math.hypot(veh.vx, veh.vz);
            const relImpact = Math.max(0, -(
              (ped.vx - veh.vx) * vToP_nx +
              (ped.vz - veh.vz) * vToP_nz
            ));
            if (vehSpeed < 0.2) {
              // Solid stationary hull: cancel inward velocity so player slides smoothly without launching.
              if (!ped.kinematic) {
                const inward = ped.vx * vToP_nx + ped.vz * vToP_nz;
                if (inward < 0) {
                  ped.vx -= vToP_nx * inward;
                  ped.vz -= vToP_nz * inward;
                }
              }
              knockbackVx = 0;
              knockbackVz = 0;
              pairBrakeFactor = 0;
              impactImpulse = relImpact * ped.massKg;
            } else {
              // Scale gentle nudge up smoothly with vehicle speed, strictly capped.
              const pushSpeed = Math.min(
                MAX_PEDESTRIAN_KNOCKBACK_MPS,
                Math.max(1.2, relImpact * 0.58 + vehSpeed * 0.14),
              );
              impactImpulse = pushSpeed * ped.massKg;

              // Slight lateral deflection so pedestrian slides off the bumper instead of riding forward forever.
              const sideSign = ((veh.x - ped.x) * -vToP_nz + (veh.z - ped.z) * vToP_nx) >= 0 ? 1 : -1;
              const kbX = vToP_nx * pushSpeed * 0.82 + (-vToP_nz * sideSign) * pushSpeed * 0.42;
              const kbZ = vToP_nz * pushSpeed * 0.82 + (vToP_nx * sideSign) * pushSpeed * 0.42;
              const clampedKb = clampVecLength(kbX, kbZ, MAX_PEDESTRIAN_KNOCKBACK_MPS);
              knockbackVx = clampedKb.x;
              knockbackVz = clampedKb.z;

              if (!ped.kinematic) {
                ped.vx = ped.vx * 0.25 + clampedKb.x;
                ped.vz = ped.vz * 0.25 + clampedKb.z;
                const pedSpeed = Math.hypot(ped.vx, ped.vz);
                if (pedSpeed > MAX_PEDESTRIAN_KNOCKBACK_MPS) {
                  const s = MAX_PEDESTRIAN_KNOCKBACK_MPS / pedSpeed;
                  ped.vx *= s;
                  ped.vz *= s;
                }
                if (ped.id === localId) {
                  pedKnockX += clampedKb.x;
                  pedKnockZ += clampedKb.z;
                }
              }

              pairBrakeFactor = Math.max(
                VEHICLE_PEDESTRIAN_BRAKE_MIN,
                1 - Math.min(0.55, relImpact * 0.032),
              );
              if (!veh.kinematic) {
                veh.vx *= pairBrakeFactor;
                veh.vz *= pairBrakeFactor;
                if (veh.id === localId) {
                  vehBrakeFactor = Math.min(vehBrakeFactor, pairBrakeFactor);
                  vehImpactSpeed = Math.max(vehImpactSpeed, relImpact);
                }
              }
            }
          }

          if (!recordedEvents.has(pairKey)) {
            recordedEvents.add(pairKey);
            events.push({
              type: eventType,
              entityAId: a.id,
              entityBId: b.id,
              normalX: contact.nx,
              normalZ: contact.nz,
              penetrationM: contact.penetrationM,
              relativeSpeedMps: Math.max(0, closingSpeed),
              impactImpulse,
              knockbackVx,
              knockbackVz,
              vehicleBrakeFactor: pairBrakeFactor,
            });
          }
        }
      }
    }
  }

  // Clamp total net displacement for local entity so it never teleports away from walls.
  let localDeltaX = 0;
  let localDeltaZ = 0;
  if (localEntity) {
    const rawDx = localEntity.x - origLocalX;
    const rawDz = localEntity.z - origLocalZ;
    const clamped = clampVecLength(rawDx, rawDz, MAX_DYNAMIC_PUSH_PER_STEP_M);
    localDeltaX = clamped.x;
    localDeltaZ = clamped.z;
    localEntity.x = origLocalX + localDeltaX;
    localEntity.z = origLocalZ + localDeltaZ;
  }

  // Multiple relaxation passes and simultaneous vehicle contacts can add
  // several individually capped impulses. The returned local knockback is a
  // single movement vector, so cap the aggregate as well.
  const finalPedestrianKnockback = clampVecLength(
    pedKnockX,
    pedKnockZ,
    MAX_PEDESTRIAN_KNOCKBACK_MPS,
  );

  if (stats) {
    stats.totalSteps += 1;
    stats.totalCollisions += events.length;
    stats.lastPairsTested = pairsTested;
    stats.lastActiveDynamicColliders = entities.length;
    stats.lastGridCellsVisited = gridCellsVisited;
    stats.lastContactEvents = events.length;
    for (const ev of events) {
      if (ev.type === 'player-player') stats.playerPlayerCount += 1;
      else if (ev.type === 'vehicle-vehicle') stats.vehicleVehicleCount += 1;
      else stats.vehiclePedestrianCount += 1;
      if (ev.entityAId.startsWith('pod-veh-') || ev.entityBId.startsWith('pod-veh-')) {
        stats.prtPodCollisionCount += 1;
      }
    }
  }

  return {
    localDeltaX,
    localDeltaZ,
    localVx: localEntity?.vx ?? 0,
    localVz: localEntity?.vz ?? 0,
    pedestrianKnockbackVx: finalPedestrianKnockback.x,
    pedestrianKnockbackVz: finalPedestrianKnockback.z,
    vehicleBrakingFactor: vehBrakeFactor,
    vehicleImpactSpeedMps: vehImpactSpeed,
    events,
    pairsTested,
    gridCellsUsed: gridCellsVisited,
  };
}
