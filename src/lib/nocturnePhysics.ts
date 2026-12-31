/**
 * NOCTURNE — Pure Human-Scale Capsule Physics & Swept Collision Solver.
 *
 * Zero Three.js / DOM / Node imports so all 12 physical movement invariants
 * can be deterministically verified via `node --test`.
 *
 * Single Source of Truth Constants:
 * - Capsule height: 1.72 m
 * - Eye height above feet: 1.64 m
 * - Capsule radius: 0.30 m
 * - In-world paces: walk 3.0, run 5.5, sprint 8.0, burst 10.5 m/s
 * - Legacy callers retain 1.4 / 3.0 m/s when no pace is provided
 * - Gravity: 9.81 m/s²
 * - Max step height: 0.42 m
 *
 * Coordinate Conventions (Right-Handed Y-Up, shared with `characterLocomotion.ts`):
 * - World Up: +Y (gravity acts along -Y)
 * - Yaw = 0 faces +Z; +yaw rotates counter-clockwise viewed from +Y
 * - Forward = ( sin(yaw), 0,  cos(yaw) )
 * - Right   = (-cos(yaw), 0,  sin(yaw) )  [= forward × up]
 */

import {
  MAX_LOCOMOTION_SUBSTEP_DIST_M,
  MAX_LOCOMOTION_SUBSTEP_SEC,
  computeHorizontalForward,
  resolveWorldMovementVector,
  stepVelocityWithAcceleration,
  updateCharacterHeading,
  type LocomotionControlScheme,
} from './characterLocomotion';

export const PLAYER_HEIGHT_M = 1.72;
export const PLAYER_EYE_HEIGHT_M = 1.64;
export const PLAYER_RADIUS_M = 0.30;
export const WALK_SPEED_MPS = 1.4;
export const RUN_SPEED_MPS = 3.0;
/** Explicit in-world movement paces; legacy callers may omit pace. */
export type PlayerMovementPace = 'walk' | 'run' | 'sprint' | 'burst';
export const PLAYER_PACE_SPEEDS_MPS: Readonly<Record<PlayerMovementPace, number>> = {
  walk: 3.0,
  run: 5.5,
  sprint: 8.0,
  burst: 10.5,
};
export const GRAVITY_MPS2 = 9.81;
export const JUMP_IMPULSE_MPS = 5.8;
/** Short collision-aware ground-skimming dash envelope. */
export const DASH_SPEED_MPS = 14.0;
export const DASH_DURATION_SEC = 0.32;
export const DASH_COOLDOWN_SEC = 0.70;
const DASH_STEER_LAMBDA = 5.5;
/** Single authoritative character movement & dash tuning table. */
export const PLAYER_MOVEMENT_CONFIG = {
  paces: PLAYER_PACE_SPEEDS_MPS,
  dash: {
    speedMps: DASH_SPEED_MPS,
    durationSec: DASH_DURATION_SEC,
    cooldownSec: DASH_COOLDOWN_SEC,
    steerLambda: DASH_STEER_LAMBDA,
  },
  accelerationMps2: 42.0,
  decelerationMps2: 52.0,
  turnLambda: 18.0,
} as const;
/** Ground-skimming hover-vehicle envelope, in world metres and seconds. */
export const VEHICLE_MAX_SPEED_MPS = 30.0;
export const VEHICLE_BOOST_SPEED_MPS = 40.0;
export const VEHICLE_REVERSE_SPEED_MPS = 8.0;
export const VEHICLE_ACCEL_MPS2 = 30.0;
export const VEHICLE_BRAKE_MPS2 = 42.0;
export const VEHICLE_COAST_DECEL_MPS2 = 8.0;
export const VEHICLE_TURN_RATE_RAD_S = 2.55;
export const VEHICLE_COLLISION_RADIUS_M = 0.72;
export const VEHICLE_COLLISION_HEIGHT_M = 1.12;
/** Single authoritative hover-vehicle tuning table. */
export const VEHICLE_MOVEMENT_CONFIG = {
  maxSpeedMps: VEHICLE_MAX_SPEED_MPS,
  boostSpeedMps: VEHICLE_BOOST_SPEED_MPS,
  reverseSpeedMps: VEHICLE_REVERSE_SPEED_MPS,
  accelerationMps2: VEHICLE_ACCEL_MPS2,
  brakingMps2: VEHICLE_BRAKE_MPS2,
  coastDecelMps2: VEHICLE_COAST_DECEL_MPS2,
  turnRateRadS: VEHICLE_TURN_RATE_RAD_S,
  collisionRadiusM: VEHICLE_COLLISION_RADIUS_M,
  collisionHeightM: VEHICLE_COLLISION_HEIGHT_M,
} as const;
export const MAX_STEP_HEIGHT_M = 0.42;
export const MAX_SLOPE_RAD = Math.PI / 5; // 36 deg
export const ELEVATOR_SPEED_MPS = 3.2;
export const DOOR_OPEN_SPEED = 1.6; // full open/close in ~0.62 s

export type ColliderCategory =
  | 'wall'
  | 'floor'
  | 'ceiling'
  | 'pillar'
  | 'railing'
  | 'furniture'
  | 'door'
  | 'curb'
  | 'water';

export interface AABBCollider {
  id: string;
  category: ColliderCategory;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  /** Optional doorId — collider only blocks when door openProgress < 0.72 */
  doorId?: string;
}

export interface StairVolume {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  axis: 'x' | 'z';
  /** Elevation (Y) at min axis edge */
  startY: number;
  /** Elevation (Y) at max axis edge */
  endY: number;
}

export interface DoorState {
  id: string;
  centerX: number;
  centerY: number;
  centerZ: number;
  /** Axis along which the door leaf slides open */
  slideAxis: 'x' | 'z';
  widthM: number;
  heightM: number;
  /** Proximity distance (m) at which automatic doors open smoothly */
  autoOpenRadiusM: number;
  /** 0 = closed, 1 = fully open */
  openProgress: number;
  /** Manually held open or toggled via interact key */
  manualOpen: boolean;
  /** Current active collider box covering the closed doorway */
  collider: AABBCollider;
}

export interface ElevatorFloorStop {
  index: number;
  label: string;
  elevationY: number;
}

export interface ElevatorState {
  id: string;
  label: string;
  districtId: string;
  /** Inner shaft footprint bounds */
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** Side of shaft where cab opens */
  doorSide: 'north' | 'south' | 'east' | 'west';
  floors: ElevatorFloorStop[];
  currentY: number;
  currentFloorIndex: number;
  targetFloorIndex: number;
  moving: boolean;
  /** 0 = cab doors closed, 1 = cab doors open */
  doorProgress: number;
  dwellTimerSec: number;
}

export interface PlayerPhysicsState {
  /** Feet world position */
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  grounded: boolean;
  /** Optional elevator ID when player is standing inside the moving cab */
  ridingElevatorId: string | null;
  speedMps: number;
  isRunning: boolean;
  /** Remaining active dash time; zero means no dash is active. */
  dashRemainingSec: number;
  /** Remaining time before another dash may start. */
  dashCooldownRemainingSec: number;
  /** Current horizontal dash direction, normalized when active. */
  dashDirX: number;
  dashDirZ: number;
}

/**
 * Interpolate only the presentation pose between the two most recent fixed
 * physics states. Gameplay and collision continue using the current state.
 * Large discontinuities (teleports/respawns) snap rather than sweeping across
 * the world.
 */
export function interpolatePlayerPhysicsState(
  previous: PlayerPhysicsState,
  current: PlayerPhysicsState,
  alphaRaw: number,
): PlayerPhysicsState {
  const alpha = Number.isFinite(alphaRaw) ? Math.max(0, Math.min(1, alphaRaw)) : 1;
  const dx = current.x - previous.x;
  const dy = current.y - previous.y;
  const dz = current.z - previous.z;
  const distance = Math.hypot(dx, dy, dz);
  const maxExpectedDistance = Math.max(previous.speedMps, current.speedMps, 0) * (4 / 60) + 0.25;
  const yawDelta = Math.atan2(Math.sin(current.yaw - previous.yaw), Math.cos(current.yaw - previous.yaw));
  if (distance > Math.max(0.75, maxExpectedDistance) || Math.abs(yawDelta) > 1.0) return current;

  const lerp = (from: number, to: number) => from + (to - from) * alpha;
  const vx = lerp(previous.vx, current.vx);
  const vz = lerp(previous.vz, current.vz);
  return {
    ...current,
    x: lerp(previous.x, current.x),
    y: lerp(previous.y, current.y),
    z: lerp(previous.z, current.z),
    vx,
    vy: lerp(previous.vy, current.vy),
    vz,
    yaw: previous.yaw + yawDelta * alpha,
    pitch: lerp(previous.pitch, current.pitch),
    speedMps: Math.hypot(vx, vz),
    dashRemainingSec: lerp(previous.dashRemainingSec, current.dashRemainingSec),
    dashCooldownRemainingSec: lerp(previous.dashCooldownRemainingSec, current.dashCooldownRemainingSec),
    dashDirX: lerp(previous.dashDirX, current.dashDirX),
    dashDirZ: lerp(previous.dashDirZ, current.dashDirZ),
  };
}

export interface PlayerInput {
  /** Strafe right (+1) / left (-1) */
  moveX: number;
  /** Forward (+1) / backward (-1) */
  moveZ: number;
  run: boolean;
  /** Explicit movement pace; omitted by legacy callers to preserve their existing speed contract. */
  pace?: PlayerMovementPace;
  /** Optional horizontal world boundary clamp */
  worldHalfExtentM?: number;
  /**
   * Optional independent camera azimuth (rad) used as the movement basis when
   * decoupled from character heading (`state.yaw`). Falls back to `state.yaw`.
   */
  referenceYaw?: number;
  /**
   * Optional control scheme:
   * - `'camera-relative'`: translates along `referenceYaw` and rotates `state.yaw`
   *   smoothly toward the world movement vector only while translating.
   * - `'character-relative'`: keeps `state.yaw` untouched (head-locked eye camera).
   */
  controlScheme?: LocomotionControlScheme;
  /** Enable controlled per-substep linear acceleration/deceleration. */
  useAcceleration?: boolean;
  /** Linear acceleration rate (m/s²) when `useAcceleration` is true. */
  accelerationMps2?: number;
  /** Linear deceleration rate (m/s²) when `useAcceleration` is true. */
  decelerationMps2?: number;
  /** Heading alignment damping rate (1/s) in `'camera-relative'` mode. */
  turnLambda?: number;
  /** One-shot jump request; only accepted while grounded. */
  jumpPressed?: boolean;
  /** One-shot dash request; ignored while the dash cooldown is active. */
  dashPressed?: boolean;
  /** Use the ground-skimming hover-vehicle handling envelope on the same capsule solver. */
  vehicleMode?: boolean;
  /** Held boost increases the vehicle's forward speed limit. */
  vehicleBoost?: boolean;
}

export interface MovingWalkwayVolume {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** Elevation of walkable moving belt */
  elevationY: number;
  /** Assisted travel velocity (m/s) applied to standing/walking player */
  vx: number;
  vz: number;
}

export interface UndergroundVolume {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** Walkable subterranean floor elevation (negative Y) */
  floorY: number;
  /** Overhead ceiling elevation */
  ceilingY: number;
}

export interface OrientedDeckVolume {
  id: string;
  centerX: number;
  centerZ: number;
  /** World-space rotation matching Three.js roadGroup.rotation.y = atan2(dx, dz) */
  rotY: number;
  halfWidthM: number;
  halfLengthM: number;
  /** Local Z=-halfLengthM top elevation (m) */
  startY: number;
  /** Local Z=+halfLengthM top elevation (m) */
  endY: number;
}

export interface PhysicsWorld {
  colliders: AABBCollider[];
  stairs: StairVolume[];
  doors: DoorState[];
  elevators: ElevatorState[];
  movingWalkways?: MovingWalkwayVolume[];
  undergroundZones?: UndergroundVolume[];
  orientedDecks?: OrientedDeckVolume[];
  groundY?: number;
}

interface CachedDoorStateMap {
  source: DoorState[];
  map: Map<string, DoorState>;
}

interface CachedElevatorHeightBuffer {
  source: ElevatorState[];
  values: Float64Array;
}

// The scene's collider/door/elevator registries are stable after construction.
// Reuse these per-world lookup structures across physics steps to avoid 60 Hz
// Map allocations. Weak keys allow worlds from tests/scenes to be collected.
const doorStateMaps = new WeakMap<PhysicsWorld, CachedDoorStateMap>();
const elevatorHeightBuffers = new WeakMap<PhysicsWorld, CachedElevatorHeightBuffer>();

interface PhysicsStepScratch {
  nearbySolidColliders: AABBCollider[];
  nearbySolidColliderSet: Set<AABBCollider>;
  nearbyFloors: AABBCollider[];
  nearbyFloorSet: Set<AABBCollider>;
  nearbyCeilings: AABBCollider[];
  nearbyCeilingSet: Set<AABBCollider>;
  collisionResult: CirclePushResult;
  supportSample: SupportSample;
}

const physicsStepScratch = new WeakMap<PhysicsWorld, PhysicsStepScratch>();

function getPhysicsStepScratch(world: PhysicsWorld): PhysicsStepScratch {
  let scratch = physicsStepScratch.get(world);
  if (!scratch) {
    scratch = {
      nearbySolidColliders: [],
      nearbySolidColliderSet: new Set<AABBCollider>(),
      nearbyFloors: [],
      nearbyFloorSet: new Set<AABBCollider>(),
      nearbyCeilings: [],
      nearbyCeilingSet: new Set<AABBCollider>(),
      collisionResult: { x: 0, z: 0, hit: false },
      supportSample: { supportY: 0, elevatorId: null },
    };
    physicsStepScratch.set(world, scratch);
  }
  return scratch;
}

const SOLID_COLLIDER_GRID_CELL_M = 16;
const MAX_COLLIDER_GRID_CELLS = 64;

interface CachedColliderGroups {
  source: AABBCollider[];
  sourceLength: number;
  floors: AABBCollider[];
  ceilingsAndFloors: AABBCollider[];
  solids: AABBCollider[];
  floorGrid: Map<string, AABBCollider[]>;
  globalFloors: AABBCollider[];
  ceilingGrid: Map<string, AABBCollider[]>;
  globalCeilingsAndFloors: AABBCollider[];
  solidGrid: Map<string, AABBCollider[]>;
  globalSolids: AABBCollider[];
}

const colliderGroups = new WeakMap<PhysicsWorld, CachedColliderGroups>();

function getColliderCellKey(cellX: number, cellZ: number): string {
  return `${cellX}:${cellZ}`;
}

function getColliderGroups(world: PhysicsWorld): CachedColliderGroups {
  const cached = colliderGroups.get(world);
  if (cached && cached.source === world.colliders && cached.sourceLength === world.colliders.length) {
    return cached;
  }

  const floors: AABBCollider[] = [];
  const ceilingsAndFloors: AABBCollider[] = [];
  const solids: AABBCollider[] = [];
  const floorGrid = new Map<string, AABBCollider[]>();
  const globalFloors: AABBCollider[] = [];
  const ceilingGrid = new Map<string, AABBCollider[]>();
  const globalCeilingsAndFloors: AABBCollider[] = [];
  const solidGrid = new Map<string, AABBCollider[]>();
  const globalSolids: AABBCollider[] = [];
  const addToGrid = (grid: Map<string, AABBCollider[]>, global: AABBCollider[], collider: AABBCollider) => {
    const minCellX = Math.floor(collider.minX / SOLID_COLLIDER_GRID_CELL_M);
    const maxCellX = Math.floor(collider.maxX / SOLID_COLLIDER_GRID_CELL_M);
    const minCellZ = Math.floor(collider.minZ / SOLID_COLLIDER_GRID_CELL_M);
    const maxCellZ = Math.floor(collider.maxZ / SOLID_COLLIDER_GRID_CELL_M);
    const cellCount = (maxCellX - minCellX + 1) * (maxCellZ - minCellZ + 1);
    if (cellCount > MAX_COLLIDER_GRID_CELLS) {
      global.push(collider);
      return;
    }
    for (let cellX = minCellX; cellX <= maxCellX; cellX++) {
      for (let cellZ = minCellZ; cellZ <= maxCellZ; cellZ++) {
        const key = getColliderCellKey(cellX, cellZ);
        let bucket = grid.get(key);
        if (!bucket) {
          bucket = [];
          grid.set(key, bucket);
        }
        bucket.push(collider);
      }
    }
  };

  for (const collider of world.colliders) {
    if (collider.category === 'floor') {
      floors.push(collider);
      ceilingsAndFloors.push(collider);
      addToGrid(floorGrid, globalFloors, collider);
      addToGrid(ceilingGrid, globalCeilingsAndFloors, collider);
      continue;
    }
    if (collider.category === 'ceiling') {
      ceilingsAndFloors.push(collider);
      addToGrid(ceilingGrid, globalCeilingsAndFloors, collider);
      continue;
    }

    solids.push(collider);
    // Large architectural bounds are cheaper to check from a short global list
    // than to duplicate into dozens or hundreds of spatial buckets.
    addToGrid(solidGrid, globalSolids, collider);
  }

  const groups = {
    source: world.colliders,
    sourceLength: world.colliders.length,
    floors,
    ceilingsAndFloors,
    solids,
    floorGrid,
    globalFloors,
    ceilingGrid,
    globalCeilingsAndFloors,
    solidGrid,
    globalSolids,
  };
  colliderGroups.set(world, groups);
  return groups;
}

function queryColliderGrid(
  grid: Map<string, AABBCollider[]>,
  global: AABBCollider[],
  x: number,
  z: number,
  radius: number,
  candidates: AABBCollider[],
  candidateSet: Set<AABBCollider>,
): readonly AABBCollider[] {
  candidates.length = 0;
  candidateSet.clear();
  const minCellX = Math.floor((x - radius) / SOLID_COLLIDER_GRID_CELL_M);
  const maxCellX = Math.floor((x + radius) / SOLID_COLLIDER_GRID_CELL_M);
  const minCellZ = Math.floor((z - radius) / SOLID_COLLIDER_GRID_CELL_M);
  const maxCellZ = Math.floor((z + radius) / SOLID_COLLIDER_GRID_CELL_M);
  for (let cellX = minCellX; cellX <= maxCellX; cellX++) {
    for (let cellZ = minCellZ; cellZ <= maxCellZ; cellZ++) {
      const bucket = grid.get(getColliderCellKey(cellX, cellZ));
      if (!bucket) continue;
      for (const collider of bucket) {
        if (candidateSet.has(collider)) continue;
        candidateSet.add(collider);
        candidates.push(collider);
      }
    }
  }
  for (const collider of global) {
    if (
      collider.maxX < x - radius || collider.minX > x + radius ||
      collider.maxZ < z - radius || collider.minZ > z + radius
    ) continue;
    if (candidateSet.has(collider)) continue;
    candidateSet.add(collider);
    candidates.push(collider);
  }
  return candidates;
}

function getDoorStateMap(world: PhysicsWorld): Map<string, DoorState> {
  const cached = doorStateMaps.get(world);
  if (cached && cached.source === world.doors) {
    // Door objects normally stay stable and only their openProgress changes.
    // Refresh changed references in place so the cache also tolerates a replaced
    // door with the same ID without allocating a new Map on the hot path.
    for (const door of world.doors) {
      if (cached.map.get(door.id) !== door) cached.map.set(door.id, door);
    }
    if (cached.map.size === world.doors.length) return cached.map;
  }
  const map = new Map<string, DoorState>();
  for (const door of world.doors) map.set(door.id, door);
  doorStateMaps.set(world, { source: world.doors, map });
  return map;
}

function captureElevatorHeights(world: PhysicsWorld): Float64Array {
  let cached = elevatorHeightBuffers.get(world);
  if (!cached || cached.source !== world.elevators || cached.values.length !== world.elevators.length) {
    cached = {
      source: world.elevators,
      values: new Float64Array(world.elevators.length),
    };
    elevatorHeightBuffers.set(world, cached);
  }
  for (let i = 0; i < world.elevators.length; i++) {
    cached.values[i] = world.elevators[i].currentY;
  }
  return cached.values;
}

export function createInitialPlayerState(x: number, y: number, z: number, yaw = 0): PlayerPhysicsState {
  const safeX = Number.isFinite(x) ? x : 0;
  const safeY = Number.isFinite(y) ? y : 0;
  const safeZ = Number.isFinite(z) ? z : -64;
  const safeYaw = Number.isFinite(yaw) ? yaw : 0;
  return {
    x: safeX,
    y: safeY,
    z: safeZ,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: safeYaw,
    pitch: -0.02,
    grounded: true,
    ridingElevatorId: null,
    speedMps: 0,
    isRunning: false,
    dashRemainingSec: 0,
    dashCooldownRemainingSec: 0,
    dashDirX: 0,
    dashDirZ: 0,
  };
}

/** Determine whether a collider is physically solid given current door states */
export function isColliderActive(c: AABBCollider, doorMap: Map<string, DoorState>): boolean {
  if (!c.doorId) return true;
  const d = doorMap.get(c.doorId);
  if (!d) return true;
  return d.openProgress < 0.72;
}

interface CirclePushResult {
  x: number;
  z: number;
  hit: boolean;
}

/** Check horizontal overlap between circle (x,z,r) and AABB XZ footprint. */
function pushCircleOutOfAABBXZ(
  x: number,
  z: number,
  r: number,
  b: AABBCollider,
  out: CirclePushResult,
): CirclePushResult {
  const closestX = Math.max(b.minX, Math.min(x, b.maxX));
  const closestZ = Math.max(b.minZ, Math.min(z, b.maxZ));
  const dx = x - closestX;
  const dz = z - closestZ;
  const distSq = dx * dx + dz * dz;

  if (distSq >= r * r) {
    out.x = x;
    out.z = z;
    out.hit = false;
    return out;
  }

  // Circle center is outside the box.
  if (distSq > 1e-8) {
    const dist = Math.sqrt(distSq);
    const overlap = r - dist;
    out.x = x + (dx / dist) * overlap;
    out.z = z + (dz / dist) * overlap;
    out.hit = true;
    return out;
  }

  // Circle center is inside the box: eject along shallowest axis.
  const penLeft = x - b.minX;
  const penRight = b.maxX - x;
  const penFront = z - b.minZ;
  const penBack = b.maxZ - z;
  const minPen = Math.min(penLeft, penRight, penFront, penBack);

  out.x = minPen === penLeft ? b.minX - r : minPen === penRight ? b.maxX + r : x;
  out.z = minPen === penFront ? b.minZ - r : minPen === penBack ? b.maxZ + r : z;
  out.hit = true;
  return out;
}

/** Advance all automatic/manual doors based on player proximity */
export function stepDoors(doors: DoorState[], playerX: number, playerY: number, playerZ: number, dt: number): void {
  for (const d of doors) {
    const distXZ = Math.hypot(playerX - d.centerX, playerZ - d.centerZ);
    const dy = Math.abs(playerY - d.centerY);
    const shouldOpen = d.manualOpen || (distXZ <= d.autoOpenRadiusM && dy < 3.5);
    const target = shouldOpen ? 1 : 0;
    const step = DOOR_OPEN_SPEED * dt;
    if (d.openProgress < target) {
      d.openProgress = Math.min(target, d.openProgress + step);
    } else if (d.openProgress > target) {
      d.openProgress = Math.max(target, d.openProgress - step);
    }
  }
}

/** Request an elevator to move to a floor index */
export function callElevatorToFloor(elevator: ElevatorState, floorIndex: number): boolean {
  if (floorIndex < 0 || floorIndex >= elevator.floors.length) return false;
  elevator.targetFloorIndex = floorIndex;
  if (Math.abs(elevator.currentY - elevator.floors[floorIndex].elevationY) > 0.04) {
    elevator.moving = true;
    elevator.dwellTimerSec = 0;
  } else {
    elevator.moving = false;
    elevator.currentFloorIndex = floorIndex;
  }
  return true;
}

/** Advance all elevators physically (close doors → travel → arrive → open doors) */
export function stepElevators(elevators: ElevatorState[], dt: number): void {
  for (const el of elevators) {
    const targetStop = el.floors[el.targetFloorIndex] ?? el.floors[0];
    const targetY = targetStop.elevationY;
    const dy = targetY - el.currentY;

    if (Math.abs(dy) > 0.015) {
      // Wait for cab doors to close before moving
      if (el.doorProgress > 0.02) {
        el.doorProgress = Math.max(0, el.doorProgress - DOOR_OPEN_SPEED * dt);
        el.moving = true;
        continue;
      }
      el.doorProgress = 0;
      el.moving = true;
      const moveStep = ELEVATOR_SPEED_MPS * dt;
      if (Math.abs(dy) <= moveStep) {
        el.currentY = targetY;
        el.moving = false;
        el.currentFloorIndex = el.targetFloorIndex;
        el.dwellTimerSec = 4.0;
      } else {
        el.currentY += Math.sign(dy) * moveStep;
        // Update nearest current floor index for display telemetry
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let i = 0; i < el.floors.length; i++) {
          const dd = Math.abs(el.floors[i].elevationY - el.currentY);
          if (dd < bestDist) {
            bestDist = dd;
            bestIdx = i;
          }
        }
        el.currentFloorIndex = bestIdx;
      }
    } else {
      el.currentY = targetY;
      el.moving = false;
      el.currentFloorIndex = el.targetFloorIndex;
      // Open doors smoothly at arrival floor
      if (el.doorProgress < 1) {
        el.doorProgress = Math.min(1, el.doorProgress + DOOR_OPEN_SPEED * dt);
      }
      if (el.dwellTimerSec > 0) {
        el.dwellTimerSec = Math.max(0, el.dwellTimerSec - dt);
      }
    }
  }
}

/** Sample highest walkable floor/stair/elevator elevation beneath (x, z) reachable from currentY */
interface SupportSample {
  supportY: number;
  elevatorId: string | null;
}

function sampleSupportY(
  x: number,
  currentY: number,
  z: number,
  world: PhysicsWorld,
  baseGroundY: number,
  footprintRadiusM = PLAYER_RADIUS_M,
  out?: SupportSample,
): SupportSample {
  let supportY = baseGroundY;
  // Underground portals/tunnels lower the effective floor datum beneath street level
  if (world.undergroundZones) {
    for (const uz of world.undergroundZones) {
      if (x >= uz.minX && x <= uz.maxX && z >= uz.minZ && z <= uz.maxZ) {
        if (currentY < uz.ceilingY - 0.5) {
          supportY = uz.floorY;
          break;
        }
      }
    }
  }
  let elevatorId: string | null = null;
  const maxReachY = currentY + MAX_STEP_HEIGHT_M;

  // Query only floor buckets overlapping the player's support footprint.
  const cache = getColliderGroups(world);
  const scratch = getPhysicsStepScratch(world);
  const floorPad = footprintRadiusM * 0.5;
  const floorCandidates = queryColliderGrid(
    cache.floorGrid,
    cache.globalFloors,
    x,
    z,
    floorPad,
    scratch.nearbyFloors,
    scratch.nearbyFloorSet,
  );
  for (const c of floorCandidates) {
    if (
      x + floorPad < c.minX ||
      x - floorPad > c.maxX ||
      z + floorPad < c.minZ ||
      z - floorPad > c.maxZ
    ) {
      continue;
    }
    if (c.maxY <= maxReachY && c.maxY > supportY) {
      supportY = c.maxY;
    }
  }

  // Check oriented elevated bridge decks and sloped approach ramps
  if (world.orientedDecks) {
    for (const d of world.orientedDecks) {
      const dx = x - d.centerX;
      const dz = z - d.centerZ;
      const cosR = Math.cos(d.rotY);
      const sinR = Math.sin(d.rotY);
      // Transform world offset into roadGroup local XZ space (inverse of Y rotation)
      const localX = dx * cosR - dz * sinR;
      const localZ = dx * sinR + dz * cosR;
      if (
        Math.abs(localX) > d.halfWidthM + 0.1 ||
        Math.abs(localZ) > d.halfLengthM + 0.15
      ) {
        continue;
      }
      const tRaw = (localZ + d.halfLengthM) / Math.max(0.001, d.halfLengthM * 2);
      const t = Math.max(0, Math.min(1, tRaw));
      const deckY = d.startY + (d.endY - d.startY) * t;
      if (deckY <= maxReachY && deckY > supportY) {
        supportY = deckY;
      }
    }
  }

  // Check stair ramp volumes (smooth continuous vertical interpolation)
  for (const s of world.stairs) {
    if (x < s.minX - 0.1 || x > s.maxX + 0.1 || z < s.minZ - 0.1 || z > s.maxZ + 0.1) continue;
    const tRaw =
      s.axis === 'x'
        ? (x - s.minX) / Math.max(0.001, s.maxX - s.minX)
        : (z - s.minZ) / Math.max(0.001, s.maxZ - s.minZ);
    const t = Math.max(0, Math.min(1, tRaw));
    const stairY = s.startY + (s.endY - s.startY) * t;
    if (stairY <= maxReachY + 0.18 && stairY >= currentY - 1.2 && stairY >= supportY - 0.05) {
      supportY = Math.max(supportY, stairY);
    }
  }

  // Check elevator cab floors
  for (const el of world.elevators) {
    if (x >= el.minX && x <= el.maxX && z >= el.minZ && z <= el.maxZ) {
      if (Math.abs(el.currentY - currentY) <= 0.75 || el.currentY <= maxReachY) {
        if (el.currentY >= supportY - 0.1) {
          supportY = el.currentY;
          elevatorId = el.id;
        }
      }
    }
  }

  const result = out ?? { supportY: baseGroundY, elevatorId: null };
  result.supportY = supportY;
  result.elevatorId = elevatorId;
  return result;
}

/** Check minimum ceiling Y directly overhead inside player's footprint */
function sampleCeilingY(
  x: number,
  currentY: number,
  z: number,
  world: PhysicsWorld,
  footprintRadiusM = PLAYER_RADIUS_M,
): number {
  let ceilingY = Infinity;
  const cache = getColliderGroups(world);
  const scratch = getPhysicsStepScratch(world);
  const ceilingPad = footprintRadiusM * 0.65;
  const ceilingCandidates = queryColliderGrid(
    cache.ceilingGrid,
    cache.globalCeilingsAndFloors,
    x,
    z,
    ceilingPad,
    scratch.nearbyCeilings,
    scratch.nearbyCeilingSet,
  );
  for (const c of ceilingCandidates) {
    if (
      x + ceilingPad < c.minX ||
      x - ceilingPad > c.maxX ||
      z + ceilingPad < c.minZ ||
      z - ceilingPad > c.maxZ
    ) {
      continue;
    }
    // Ignore slabs below the player's waist
    if (c.minY > currentY + 0.6 && c.minY < ceilingY) {
      ceilingY = c.minY;
    }
  }
  return ceilingY;
}

/**
 * Step human-scale capsule physics with sub-stepped swept collision resolution.
 * Guarantees:
 * - Swept capsule collision and wall sliding for the on-foot player
 * - Collision-aware ground-skimming vehicle movement through the same world solver
 * - Legacy pace-free inputs retain walk 1.4 / run 3.0 m/s; explicit paces are 3.0 / 5.5 / 8.0 / 10.5 m/s
 * - Grounded-only jump impulse, gravity, ceiling clamping, and clean landing
 * - Short directional dash using the same substepped collision path
 * - Smooth stairs & elevator rides
 * - Door blocking when closed & clean passage when open
 * - Railing & furniture collision
 */
export function stepPlayerPhysics(
  state: PlayerPhysicsState,
  input: PlayerInput,
  world: PhysicsWorld,
  dtRaw: number,
): PlayerPhysicsState {
  const dt = Math.max(0, Math.min(0.1, dtRaw));
  if (dt <= 0) return state;

  const baseGroundY = world.groundY ?? 0;

  // Reuse per-world caches; only the numeric elevator snapshot is refreshed.
  const previousElevatorHeights = captureElevatorHeights(world);
  const doorMap = getDoorStateMap(world);

  stepDoors(world.doors, state.x, state.y, state.z, dt);
  stepElevators(world.elevators, dt);

  // If riding an elevator cab, carry feet vertically with the cab floor
  let x = state.x;
  let y = state.y;
  let z = state.z;
  let vy = state.vy;
  let ridingElevatorId = state.ridingElevatorId;
  let dashRemainingSec = Math.max(0, state.dashRemainingSec ?? 0);
  let dashCooldownRemainingSec = Math.max(0, (state.dashCooldownRemainingSec ?? 0) - dt);
  let dashDirX = Number.isFinite(state.dashDirX) ? state.dashDirX : 0;
  let dashDirZ = Number.isFinite(state.dashDirZ) ? state.dashDirZ : 0;
  const vehicleMode = Boolean(input.vehicleMode);
  let usedDash = dashRemainingSec > 0;
  let dashStartedThisStep = false;

  // Jump is edge-triggered by the input layer and only starts from a grounded state.
  if (!vehicleMode && input.jumpPressed && state.grounded) {
    vy = JUMP_IMPULSE_MPS;
    ridingElevatorId = null;
  }

  if (ridingElevatorId) {
    const elevatorIndex = world.elevators.findIndex((e) => e.id === ridingElevatorId);
    const el = elevatorIndex >= 0 ? world.elevators[elevatorIndex] : undefined;
    if (el && x >= el.minX - 0.1 && x <= el.maxX + 0.1 && z >= el.minZ - 0.1 && z <= el.maxZ + 0.1) {
      const elDelta = el.currentY - previousElevatorHeights[elevatorIndex];
      y += elDelta;
      vy = 0;
    } else {
      ridingElevatorId = null;
    }
  }

  // Explicit decoupled movement basis (camera azimuth or character heading).
  // Diagonal inputs are normalized so they never exceed the configured speed cap.
  const maxSpeed = vehicleMode
    ? (input.vehicleBoost ? VEHICLE_BOOST_SPEED_MPS : VEHICLE_MAX_SPEED_MPS)
    : input.pace
      ? PLAYER_PACE_SPEEDS_MPS[input.pace]
      : input.run
        ? RUN_SPEED_MPS
        : WALK_SPEED_MPS;
  const basisYaw =
    !vehicleMode && input.referenceYaw !== undefined && Number.isFinite(input.referenceYaw)
      ? input.referenceYaw
      : state.yaw;
  const worldMove = resolveWorldMovementVector(
    { moveX: vehicleMode ? 0 : input.moveX, moveZ: vehicleMode ? 0 : input.moveZ },
    basisYaw,
    maxSpeed,
  );
  const isRunning = !vehicleMode && (input.pace ? input.pace !== 'walk' : input.run) && worldMove.speedMps > 0.05;

  // Vehicle steering turns the same player body. Momentum follows behind the
  // changing heading, integrated per substep below for 30-165 Hz determinism.
  let vehicleYaw = state.yaw;
  const vehicleSteering = vehicleMode && Number.isFinite(input.moveX)
    ? Math.max(-1, Math.min(1, input.moveX))
    : 0;
  const vehicleThrottle = vehicleMode && Number.isFinite(input.moveZ)
    ? Math.max(-1, Math.min(1, input.moveZ))
    : 0;

  if (!vehicleMode && input.dashPressed && dashCooldownRemainingSec <= 0) {
    const fallbackForward = computeHorizontalForward(state.yaw);
    const dashLength = worldMove.speedMps > 0.05 ? Math.hypot(worldMove.dirX, worldMove.dirZ) : 0;
    dashDirX = dashLength > 1e-6 ? worldMove.dirX / dashLength : fallbackForward.x;
    dashDirZ = dashLength > 1e-6 ? worldMove.dirZ / dashLength : fallbackForward.z;
    dashRemainingSec = DASH_DURATION_SEC;
    dashCooldownRemainingSec = DASH_COOLDOWN_SEC;
    usedDash = true;
    dashStartedThisStep = true;
  }

  if (!vehicleMode && dashRemainingSec > 0 && worldMove.speedMps > 0.05) {
    const steer = 1 - Math.exp(-DASH_STEER_LAMBDA * dt);
    const steeredX = dashDirX + (worldMove.dirX - dashDirX) * steer;
    const steeredZ = dashDirZ + (worldMove.dirZ - dashDirZ) * steer;
    const steeredLength = Math.hypot(steeredX, steeredZ);
    if (steeredLength > 1e-6) {
      dashDirX = steeredX / steeredLength;
      dashDirZ = steeredZ / steeredLength;
    }
  }

  // Assisted propulsion from physical moving walkways / travelators
  let walkwayVx = 0;
  let walkwayVz = 0;
  if (world.movingWalkways) {
    for (const mw of world.movingWalkways) {
      if (
        state.x >= mw.minX &&
        state.x <= mw.maxX &&
        state.z >= mw.minZ &&
        state.z <= mw.maxZ &&
        Math.abs(state.y - mw.elevationY) <= 0.65
      ) {
        walkwayVx = mw.vx;
        walkwayVz = mw.vz;
        break;
      }
    }
  }
  const desiredVx = vehicleMode ? 0 : worldMove.x + walkwayVx;
  const desiredVz = vehicleMode ? 0 : worldMove.z + walkwayVz;

  const useAccel = Boolean(input.useAcceleration);
  const needsSubsteppedIntegration = useAccel || vehicleMode;
  let simVx = needsSubsteppedIntegration ? state.vx : desiredVx;
  let simVz = needsSubsteppedIntegration ? state.vz : desiredVz;
  // A dash is a real velocity impulse, then remains inside the same collision solver.
  if (dashStartedThisStep) {
    simVx = dashDirX * DASH_SPEED_MPS;
    simVz = dashDirZ * DASH_SPEED_MPS;
  }

  // Fixed-maximum substep duration ensures deterministic acceleration/deceleration
  // and vehicle steering under variable frame rates while preventing tunneling.
  const peakSpeed = Math.max(
    vehicleMode ? maxSpeed : Math.hypot(desiredVx, desiredVz),
    Math.hypot(simVx, simVz),
    dashRemainingSec > 0 ? DASH_SPEED_MPS : 0,
  );
  const moveDist = peakSpeed * dt;
  const distSubSteps = Math.ceil(moveDist / MAX_LOCOMOTION_SUBSTEP_DIST_M);
  const timeSubSteps = needsSubsteppedIntegration ? Math.ceil(dt / MAX_LOCOMOTION_SUBSTEP_SEC) : 1;
  const subSteps = Math.max(1, distSubSteps, timeSubSteps);
  const subDt = dt / subSteps;

  const startX = x;
  const startZ = z;
  const halfExtent = input.worldHalfExtentM ?? 2900;

  const colliderCache = getColliderGroups(world);
  const stepScratch = getPhysicsStepScratch(world);
  const collisionResultScratch = stepScratch.collisionResult;
  const supportSampleScratch = stepScratch.supportSample;
  const nearbySolidColliders = stepScratch.nearbySolidColliders;
  const nearbySolidColliderSet = stepScratch.nearbySolidColliderSet;

  for (let s = 0; s < subSteps; s++) {
    const dashActive = dashRemainingSec > 0;
    let targetVx = dashActive ? dashDirX * DASH_SPEED_MPS : desiredVx;
    let targetVz = dashActive ? dashDirZ * DASH_SPEED_MPS : desiredVz;
    if (vehicleMode) {
      const currentForward = computeHorizontalForward(vehicleYaw);
      const signedSpeed = simVx * currentForward.x + simVz * currentForward.z;
      const speedRatio = Math.min(1, Math.abs(signedSpeed) / Math.max(1, VEHICLE_MAX_SPEED_MPS * 0.7));
      // Agile turn authority at low speed (0.42 base), slightly stabilized near 40 m/s boost.
      const highSpeedStability = Math.abs(signedSpeed) > VEHICLE_MAX_SPEED_MPS ? 0.86 : 1.0;
      // Arcade steering is direction-invariant: A always steers left and D always steers right,
      // even while reversing. Do not silently invert steering when signedSpeed becomes negative.
      // From a +Z-facing camera, screen-right is world -X. Positive yaw points
      // toward +X (screen-left), so invert steering for intuitive rendered controls.
      const yawDelta =
        -vehicleSteering *
        VEHICLE_TURN_RATE_RAD_S *
        (0.42 + speedRatio * 0.58) *
        highSpeedStability *
        subDt;
      const rawYaw = vehicleYaw + yawDelta;
      vehicleYaw = ((rawYaw + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;

      const forward = computeHorizontalForward(vehicleYaw);
      const currentSpeedAlongHeading = simVx * forward.x + simVz * forward.z;
      let targetSignedSpeed = currentSpeedAlongHeading;
      if (vehicleThrottle > 0.01) {
        targetSignedSpeed = Math.min(maxSpeed, vehicleThrottle * maxSpeed);
      } else if (vehicleThrottle < -0.01) {
        targetSignedSpeed = Math.max(-VEHICLE_REVERSE_SPEED_MPS, vehicleThrottle * VEHICLE_REVERSE_SPEED_MPS);
      } else {
        const coastStep = VEHICLE_COAST_DECEL_MPS2 * subDt;
        targetSignedSpeed =
          Math.abs(currentSpeedAlongHeading) <= coastStep
            ? 0
            : currentSpeedAlongHeading - Math.sign(currentSpeedAlongHeading) * coastStep;
      }
      targetVx = forward.x * targetSignedSpeed;
      targetVz = forward.z * targetSignedSpeed;
    }
    if (needsSubsteppedIntegration) {
      const nextVel = stepVelocityWithAcceleration(simVx, simVz, targetVx, targetVz, subDt, {
        accelerationMps2: vehicleMode ? VEHICLE_ACCEL_MPS2 : input.accelerationMps2,
        decelerationMps2: vehicleMode
          ? (Math.abs(vehicleThrottle) > 0.05 ? VEHICLE_BRAKE_MPS2 : VEHICLE_COAST_DECEL_MPS2)
          : input.decelerationMps2,
      });
      simVx = nextVel.vx;
      simVz = nextVel.vz;
    } else {
      simVx = targetVx;
      simVz = targetVz;
    }
    if (dashActive) usedDash = true;

    const stepStartX = x;
    const stepStartZ = z;
    x += simVx * subDt;
    z += simVz * subDt;

    // Keep inside world perimeter
    x = Math.max(-halfExtent, Math.min(halfExtent, x));
    z = Math.max(-halfExtent, Math.min(halfExtent, z));
    const movementRadius = vehicleMode ? VEHICLE_COLLISION_RADIUS_M : PLAYER_RADIUS_M;

    // Query only static obstacle cells intersecting the swept player footprint.
    // Scratch arrays/sets are reused for every substep, avoiding per-frame allocation.
    nearbySolidColliders.length = 0;
    nearbySolidColliderSet.clear();
    const queryMinX = Math.floor((Math.min(stepStartX, x) - movementRadius * 2 - 0.25) / SOLID_COLLIDER_GRID_CELL_M);
    const queryMaxX = Math.floor((Math.max(stepStartX, x) + movementRadius * 2 + 0.25) / SOLID_COLLIDER_GRID_CELL_M);
    const queryMinZ = Math.floor((Math.min(stepStartZ, z) - movementRadius * 2 - 0.25) / SOLID_COLLIDER_GRID_CELL_M);
    const queryMaxZ = Math.floor((Math.max(stepStartZ, z) + movementRadius * 2 + 0.25) / SOLID_COLLIDER_GRID_CELL_M);
    for (let cellX = queryMinX; cellX <= queryMaxX; cellX++) {
      for (let cellZ = queryMinZ; cellZ <= queryMaxZ; cellZ++) {
        const bucket = colliderCache.solidGrid.get(getColliderCellKey(cellX, cellZ));
        if (!bucket) continue;
        for (const collider of bucket) {
          if (nearbySolidColliderSet.has(collider)) continue;
          nearbySolidColliderSet.add(collider);
          nearbySolidColliders.push(collider);
        }
      }
    }
    for (const collider of colliderCache.globalSolids) {
      if (nearbySolidColliderSet.has(collider)) continue;
      nearbySolidColliderSet.add(collider);
      nearbySolidColliders.push(collider);
    }

    // Resolve elevator door closure (keep player inside moving cab or outside closed shaft)
    for (const el of world.elevators) {
      if (el.doorProgress < 0.72) {
        const insideX = state.x >= el.minX && state.x <= el.maxX;
        const insideZ = state.z >= el.minZ && state.z <= el.maxZ;
        if (insideX && insideZ && Math.abs(el.currentY - y) < 1.2) {
          // Keep player safely inside moving elevator cab
          x = Math.max(el.minX + movementRadius, Math.min(el.maxX - movementRadius, x));
          z = Math.max(el.minZ + movementRadius, Math.min(el.maxZ - movementRadius, z));
        }
      }
    }

    // 3 relaxation iterations resolve corner contacts cleanly without jitter/tunneling
    const feetCheckY = y + MAX_STEP_HEIGHT_M * 0.55;
    const movementHeight = vehicleMode ? VEHICLE_COLLISION_HEIGHT_M : PLAYER_HEIGHT_M;
    const headCheckY = y + movementHeight - 0.08;

    for (let iter = 0; iter < 3; iter++) {
      let anyHit = false;
      for (const c of nearbySolidColliders) {
        if (!isColliderActive(c, doorMap)) continue;
        // Skip colliders completely above player head or below step threshold
        if (c.maxY <= feetCheckY || c.minY >= headCheckY) continue;
        const res = pushCircleOutOfAABBXZ(x, z, movementRadius, c, collisionResultScratch);
        if (res.hit) {
          x = res.x;
          z = res.z;
          anyHit = true;
        }
      }
      if (!anyHit) break;
    }

    // Re-sync velocity when a solid obstruction clipped horizontal displacement
    // so momentum never accumulates invisibly into walls or closed doors.
    if (needsSubsteppedIntegration && subDt > 1e-6) {
      const displacedX = x - stepStartX;
      const displacedZ = z - stepStartZ;
      const expectedStepDist = Math.hypot(simVx * subDt, simVz * subDt);
      const actualStepDist = Math.hypot(displacedX, displacedZ);
      if (expectedStepDist > 1e-5 && actualStepDist < expectedStepDist - 1e-4) {
        simVx = displacedX / subDt;
        simVz = displacedZ / subDt;
      }
    }

    // Ground & stair/elevator vertical support snapping + gravity
    const support = sampleSupportY(x, y, z, world, baseGroundY, movementRadius, supportSampleScratch);
    if (y <= support.supportY + 0.08 && vy <= 0) {
      y = support.supportY;
      vy = 0;
      ridingElevatorId = support.elevatorId;
    } else if (support.elevatorId && ridingElevatorId === support.elevatorId) {
      y = support.supportY;
      vy = 0;
    } else {
      vy -= GRAVITY_MPS2 * subDt;
      y += vy * subDt;
      if (y <= support.supportY) {
        y = support.supportY;
        vy = 0;
        ridingElevatorId = support.elevatorId;
      } else {
        ridingElevatorId = null;
      }
    }

    // Overhead ceiling clamping (player head never clips through slabs/ceilings)
    const ceilingY = sampleCeilingY(x, y, z, world, movementRadius);
    const maxFeetY = ceilingY - movementHeight;
    if (Number.isFinite(maxFeetY) && y > maxFeetY) {
      const floorClamp = support.supportY;
      y = Math.max(floorClamp, maxFeetY);
      if (vy > 0) vy = 0;
    }

    dashRemainingSec = Math.max(0, dashRemainingSec - subDt);
  }

  // Final grounding evaluation
  const finalSupport = sampleSupportY(
    x,
    y,
    z,
    world,
    baseGroundY,
    vehicleMode ? VEHICLE_COLLISION_RADIUS_M : PLAYER_RADIUS_M,
    supportSampleScratch,
  );
  // Only snap to ground when stationary/descending; upward jump impulse (vy > 0)
  // must stay airborne even on 120-240 Hz frames where frame-1 rise is < 0.05 m.
  const grounded = vy <= 0 && Math.abs(y - finalSupport.supportY) < 0.05;
  if (grounded) {
    y = finalSupport.supportY;
    vy = 0;
    ridingElevatorId = finalSupport.elevatorId;
  }

  const actualVx = (x - startX) / dt;
  const actualVz = (z - startZ) / dt;
  const nextYaw = vehicleMode
    ? vehicleYaw
    : input.controlScheme === 'camera-relative'
      ? updateCharacterHeading(state.yaw, worldMove, 'camera-relative', basisYaw, dt, input.turnLambda)
      : state.yaw;

  return {
    x,
    y,
    z,
    vx: needsSubsteppedIntegration ? simVx : actualVx,
    vy,
    vz: needsSubsteppedIntegration ? simVz : actualVz,
    yaw: nextYaw,
    pitch: state.pitch,
    grounded,
    ridingElevatorId,
    speedMps: Math.hypot(actualVx, actualVz),
    isRunning: isRunning || usedDash,
    dashRemainingSec,
    dashCooldownRemainingSec,
    dashDirX: dashRemainingSec > 0 ? dashDirX : 0,
    dashDirZ: dashRemainingSec > 0 ? dashDirZ : 0,
  };
}
