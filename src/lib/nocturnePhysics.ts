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
// Rounded three-point footprint aligned to the rendered chassis (+Z nose).
// The centre and fore/aft samples cover the 0.93m side pods and 1.93m nose
// without using one oversized bounding circle for the whole vehicle.
export const VEHICLE_COLLISION_RADIUS_M = 1.05;
export const VEHICLE_COLLISION_REAR_OFFSET_M = -0.8;
export const VEHICLE_COLLISION_FRONT_OFFSET_M = 1.2;
export const VEHICLE_COLLISION_SAMPLE_OFFSETS_M = [
  VEHICLE_COLLISION_REAR_OFFSET_M,
  0,
  VEHICLE_COLLISION_FRONT_OFFSET_M,
] as const;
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
  collisionSampleOffsetsM: VEHICLE_COLLISION_SAMPLE_OFFSETS_M,
  collisionHeightM: VEHICLE_COLLISION_HEIGHT_M,
} as const;
export const MAX_STEP_HEIGHT_M = 0.42;
export const MAX_SLOPE_RAD = Math.PI / 5; // 36 deg
const COS_MAX_SLOPE_RAD = Math.cos(MAX_SLOPE_RAD);
export const TERMINAL_VELOCITY_MPS = -55.0;
export const AIR_ACCEL_SCALE = 0.35;
export const AIR_DECEL_MPS2 = 2.0;
export const MAX_PHYSICS_SUBSTEPS = 64;
export const COLLISION_RELAXATION_PASSES = 4;
export const ELEVATOR_SPEED_MPS = 3.2;
export const DOOR_OPEN_SPEED = 1.6; // full open/close in ~0.62 s

export type PhysicsSurfaceType =
  | 'futuristic-floor'
  | 'concrete'
  | 'metal-walkway'
  | 'glass'
  | 'wet'
  | 'grass'
  | 'stair'
  | 'ramp'
  | 'asphalt';

export type FootstepSurfaceClass =
  | 'hard'
  | 'metal'
  | 'glass'
  | 'wet'
  | 'soft'
  | 'stair'
  | 'asphalt';

export interface SurfacePhysicsProps {
  readonly surface: PhysicsSurfaceType;
  /** Relative traction/grip multiplier (1.0 = nominal dry floor/concrete). */
  readonly friction: number;
  /** Scales on-foot linear acceleration. */
  readonly accelScale: number;
  /** Scales on-foot linear deceleration / braking. */
  readonly decelScale: number;
  /** Gentle steady-state resistance ratio (0..0.3) applied on soft terrain such as grass. */
  readonly resistance: number;
  /** Scales hover-vehicle acceleration/braking authority. */
  readonly vehicleTraction: number;
  /** Audio/visual footstep classification. */
  readonly footstepClass: FootstepSurfaceClass;
}

export const SURFACE_PHYSICS_TABLE: Readonly<Record<PhysicsSurfaceType, SurfacePhysicsProps>> = {
  'futuristic-floor': {
    surface: 'futuristic-floor',
    friction: 1.0,
    accelScale: 1.0,
    decelScale: 1.0,
    resistance: 0,
    vehicleTraction: 1.0,
    footstepClass: 'hard',
  },
  concrete: {
    surface: 'concrete',
    friction: 1.0,
    accelScale: 1.0,
    decelScale: 1.0,
    resistance: 0,
    vehicleTraction: 1.0,
    footstepClass: 'hard',
  },
  asphalt: {
    surface: 'asphalt',
    friction: 1.05,
    accelScale: 1.02,
    decelScale: 1.05,
    resistance: 0,
    vehicleTraction: 1.08,
    footstepClass: 'asphalt',
  },
  'metal-walkway': {
    surface: 'metal-walkway',
    friction: 0.92,
    accelScale: 0.96,
    decelScale: 0.90,
    resistance: 0,
    vehicleTraction: 0.88,
    footstepClass: 'metal',
  },
  glass: {
    surface: 'glass',
    friction: 0.58,
    accelScale: 0.72,
    decelScale: 0.50,
    resistance: 0,
    vehicleTraction: 0.62,
    footstepClass: 'glass',
  },
  wet: {
    surface: 'wet',
    friction: 0.45,
    accelScale: 0.66,
    decelScale: 0.38,
    resistance: 0,
    vehicleTraction: 0.52,
    footstepClass: 'wet',
  },
  grass: {
    surface: 'grass',
    friction: 0.90,
    accelScale: 0.86,
    decelScale: 1.15,
    resistance: 0.12,
    vehicleTraction: 0.78,
    footstepClass: 'soft',
  },
  stair: {
    surface: 'stair',
    friction: 1.02,
    accelScale: 0.94,
    decelScale: 1.08,
    resistance: 0,
    vehicleTraction: 0.82,
    footstepClass: 'stair',
  },
  ramp: {
    surface: 'ramp',
    friction: 1.0,
    accelScale: 0.96,
    decelScale: 1.04,
    resistance: 0,
    vehicleTraction: 0.94,
    footstepClass: 'hard',
  },
};

export function getSurfacePhysics(surface?: PhysicsSurfaceType): SurfacePhysicsProps {
  return SURFACE_PHYSICS_TABLE[surface ?? 'futuristic-floor'] ?? SURFACE_PHYSICS_TABLE['futuristic-floor'];
}

/** Infer physical surface type from collider ID/category when not explicitly annotated. */
export function inferSurfaceType(id: string, category?: ColliderCategory): PhysicsSurfaceType {
  const lower = id.toLowerCase();
  if (lower.includes('pool') || lower.includes('water') || lower.includes('wet') || lower.includes('fountain')) {
    return 'wet';
  }
  if (lower.includes('glass') || lower.includes('skylight') || lower.includes('window')) {
    return 'glass';
  }
  if (lower.includes('grass') || lower.includes('lawn') || lower.includes('park') || lower.includes('turf') || lower.includes('garden')) {
    return 'grass';
  }
  if (lower.includes('stair') || lower.includes('step')) {
    return 'stair';
  }
  if (lower.includes('ramp') || lower.includes('slope')) {
    return 'ramp';
  }
  if (lower.includes('bridge') || lower.includes('catwalk') || lower.includes('grate') || lower.includes('walkway') || lower.includes('steel') || lower.includes('metal') || lower.includes('platform')) {
    return 'metal-walkway';
  }
  if (lower.includes('road') || lower.includes('street') || lower.includes('avenue') || lower.includes('asphalt') || lower.includes('drive')) {
    return 'asphalt';
  }
  if (lower.includes('plaza') || lower.includes('slab') || lower.includes('curb') || lower.includes('sidewalk') || lower.includes('concrete') || lower.includes('terrace')) {
    return 'concrete';
  }
  if (category === 'water') return 'wet';
  if (category === 'curb') return 'concrete';
  return 'futuristic-floor';
}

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

export type CollisionSemanticClass =
  | 'solid'
  | 'walkable-support'
  | 'non-walkable-volume'
  | 'trigger'
  | 'decorative';

export interface AABBCollider {
  id: string;
  category: ColliderCategory;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  /** Optional physical surface override for friction/resistance/footsteps. */
  surface?: PhysicsSurfaceType;
  /** Optional semantic collision class used by validation and reporting. */
  role?: CollisionSemanticClass;
  /** Optional doorId — collider only blocks when door openProgress < 0.72 */
  doorId?: string;
  /** Optional active toggle (false disables collision without rebuilding arrays). */
  active?: boolean;
}

export interface CylinderCollider {
  id: string;
  category: ColliderCategory;
  x: number;
  z: number;
  radius: number;
  minY: number;
  maxY: number;
  surface?: PhysicsSurfaceType;
  role?: CollisionSemanticClass;
  doorId?: string;
  active?: boolean;
}

export interface OrientedBoxCollider {
  id: string;
  category: ColliderCategory;
  centerX: number;
  centerZ: number;
  /** World rotation about +Y (radians, matching Three.js rotation.y). */
  rotY: number;
  halfWidthM: number;
  halfDepthM: number;
  minY: number;
  maxY: number;
  surface?: PhysicsSurfaceType;
  role?: CollisionSemanticClass;
  doorId?: string;
  active?: boolean;
}

export interface CapsuleCollider {
  id: string;
  category: ColliderCategory;
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  radius: number;
  surface?: PhysicsSurfaceType;
  role?: CollisionSemanticClass;
  doorId?: string;
  active?: boolean;
}

export interface ConvexPolygonCollider2D {
  id: string;
  category: ColliderCategory;
  /** Ordered polygon vertices (CW or CCW) in world XZ plane; must have >= 3 vertices. */
  vertices: ReadonlyArray<{ x: number; z: number }>;
  minY: number;
  maxY: number;
  surface?: PhysicsSurfaceType;
  role?: CollisionSemanticClass;
  doorId?: string;
  active?: boolean;
}

export interface SimplifiedTriangleCollider {
  id: string;
  a: { x: number; y: number; z: number };
  b: { x: number; y: number; z: number };
  c: { x: number; y: number; z: number };
  surface?: PhysicsSurfaceType;
}

export interface TriggerVolume {
  id: string;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  kind?: 'portal' | 'zone' | 'interact' | 'hazard';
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
  surface?: PhysicsSurfaceType;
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
  /** Present only for a shaft landing gate controlled by an elevator. */
  elevatorId?: string;
  elevatorFloorIndex?: number;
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
  /** Surface type directly beneath the player (optional for backwards compatibility). */
  groundSurface?: PhysicsSurfaceType;
  /** Cos(slope) of the supporting ground normal (1.0 = flat). */
  groundNormalY?: number;
  /** Last horizontal collision contact unit normal (0,0 when no contact). */
  lastContactNormalX?: number;
  lastContactNormalZ?: number;
  /** IDs of non-solid TriggerVolumes overlapping the player this step. */
  activeTriggerIds?: string[];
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
  surface?: PhysicsSurfaceType;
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
  surface?: PhysicsSurfaceType;
}

export interface PhysicsWorld {
  colliders: AABBCollider[];
  stairs: StairVolume[];
  doors: DoorState[];
  elevators: ElevatorState[];
  movingWalkways?: MovingWalkwayVolume[];
  undergroundZones?: UndergroundVolume[];
  orientedDecks?: OrientedDeckVolume[];
  /** Optional extended static collider shapes (zero overhead when omitted/empty). */
  cylinders?: CylinderCollider[];
  orientedBoxes?: OrientedBoxCollider[];
  capsules?: CapsuleCollider[];
  convexVolumes?: ConvexPolygonCollider2D[];
  triangles?: SimplifiedTriangleCollider[];
  /** Optional non-solid trigger volumes evaluated each step. */
  triggers?: TriggerVolume[];
  groundY?: number;
  defaultGroundSurface?: PhysicsSurfaceType;
  /** Monotonic revision counter bumped whenever colliders are mutated in place. */
  revision?: number;
}

/** Bump revision and drop cached spatial grids so in-place collider edits take effect immediately. */
export function invalidatePhysicsWorldCache(world: PhysicsWorld): void {
  world.revision = (world.revision ?? 0) + 1;
  colliderGroups.delete(world);
}

export type DynamicColliderEntry =
  | { id: string; kind: 'aabb'; collider: AABBCollider }
  | { id: string; kind: 'cylinder'; collider: CylinderCollider }
  | { id: string; kind: 'orientedBox'; collider: OrientedBoxCollider }
  | { id: string; kind: 'capsule'; collider: CapsuleCollider }
  | { id: string; kind: 'convex'; collider: ConvexPolygonCollider2D };

const dynamicColliderRegistries = new WeakMap<PhysicsWorld, Map<string, DynamicColliderEntry>>();

function removeColliderFromArrayById<T extends { id: string }>(arr: T[] | undefined, id: string): boolean {
  if (!arr) return false;
  let removed = false;
  for (let i = arr.length - 1; i >= 0; i--) {
    if (arr[i].id === id) {
      arr.splice(i, 1);
      removed = true;
    }
  }
  return removed;
}

/**
 * Register a dynamic or streamed-asset collider on a PhysicsWorld by unique ID.
 * If the same ID is already registered, it is cleanly replaced without creating
 * duplicates or stale entries.
 */
export function registerDynamicCollider(world: PhysicsWorld, entry: DynamicColliderEntry): void {
  let registry = dynamicColliderRegistries.get(world);
  if (!registry) {
    registry = new Map<string, DynamicColliderEntry>();
    dynamicColliderRegistries.set(world, registry);
  }
  // Remove any prior registration with the same ID across all shape arrays
  if (registry.has(entry.id)) {
    unregisterDynamicCollider(world, entry.id);
  }
  // Stamp matching ID on the underlying shape so removal/auditing stay authoritative
  entry.collider.id = entry.id;
  switch (entry.kind) {
    case 'aabb':
      removeColliderFromArrayById(world.colliders, entry.id);
      world.colliders.push(entry.collider);
      break;
    case 'cylinder':
      if (!world.cylinders) world.cylinders = [];
      removeColliderFromArrayById(world.cylinders, entry.id);
      world.cylinders.push(entry.collider);
      break;
    case 'orientedBox':
      if (!world.orientedBoxes) world.orientedBoxes = [];
      removeColliderFromArrayById(world.orientedBoxes, entry.id);
      world.orientedBoxes.push(entry.collider);
      break;
    case 'capsule':
      if (!world.capsules) world.capsules = [];
      removeColliderFromArrayById(world.capsules, entry.id);
      world.capsules.push(entry.collider);
      break;
    case 'convex':
      if (!world.convexVolumes) world.convexVolumes = [];
      removeColliderFromArrayById(world.convexVolumes, entry.id);
      world.convexVolumes.push(entry.collider);
      break;
  }
  registry.set(entry.id, entry);
  invalidatePhysicsWorldCache(world);
}

/** Unregister a dynamic collider by ID when its asset unloads, swaps, or is disposed. */
export function unregisterDynamicCollider(world: PhysicsWorld, id: string): boolean {
  const registry = dynamicColliderRegistries.get(world);
  const existing = registry?.get(id);
  let removed = false;
  if (existing) {
    switch (existing.kind) {
      case 'aabb':
        removed = removeColliderFromArrayById(world.colliders, id);
        break;
      case 'cylinder':
        removed = removeColliderFromArrayById(world.cylinders, id);
        break;
      case 'orientedBox':
        removed = removeColliderFromArrayById(world.orientedBoxes, id);
        break;
      case 'capsule':
        removed = removeColliderFromArrayById(world.capsules, id);
        break;
      case 'convex':
        removed = removeColliderFromArrayById(world.convexVolumes, id);
        break;
    }
    registry!.delete(id);
  } else {
    removed =
      removeColliderFromArrayById(world.colliders, id) ||
      removeColliderFromArrayById(world.cylinders, id) ||
      removeColliderFromArrayById(world.orientedBoxes, id) ||
      removeColliderFromArrayById(world.capsules, id) ||
      removeColliderFromArrayById(world.convexVolumes, id);
  }
  if (removed) invalidatePhysicsWorldCache(world);
  return removed;
}

/** Update an existing dynamic collider (registers if not yet present). */
export function updateDynamicCollider(world: PhysicsWorld, entry: DynamicColliderEntry): void {
  registerDynamicCollider(world, entry);
}

export function getDynamicColliderCount(world: PhysicsWorld): number {
  return dynamicColliderRegistries.get(world)?.size ?? 0;
}

export function hasDynamicCollider(world: PhysicsWorld, id: string): boolean {
  return dynamicColliderRegistries.get(world)?.has(id) ?? false;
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
  nearbyCylinders: CylinderCollider[];
  nearbyCylinderSet: Set<CylinderCollider>;
  nearbyOBBs: OrientedBoxCollider[];
  nearbyOBBSet: Set<OrientedBoxCollider>;
  nearbyCapsules: CapsuleCollider[];
  nearbyCapsuleSet: Set<CapsuleCollider>;
  nearbyConvex: ConvexPolygonCollider2D[];
  nearbyConvexSet: Set<ConvexPolygonCollider2D>;
  nearbyFloors: AABBCollider[];
  nearbyFloorSet: Set<AABBCollider>;
  nearbyCeilings: AABBCollider[];
  nearbyCeilingSet: Set<AABBCollider>;
  collisionResult: CirclePushResult;
  footprintSampleResult: CirclePushResult;
  supportSample: SupportSample;
  activeTriggerIds: string[];
}

const physicsStepScratch = new WeakMap<PhysicsWorld, PhysicsStepScratch>();

function getPhysicsStepScratch(world: PhysicsWorld): PhysicsStepScratch {
  let scratch = physicsStepScratch.get(world);
  if (!scratch) {
    scratch = {
      nearbySolidColliders: [],
      nearbySolidColliderSet: new Set<AABBCollider>(),
      nearbyCylinders: [],
      nearbyCylinderSet: new Set<CylinderCollider>(),
      nearbyOBBs: [],
      nearbyOBBSet: new Set<OrientedBoxCollider>(),
      nearbyCapsules: [],
      nearbyCapsuleSet: new Set<CapsuleCollider>(),
      nearbyConvex: [],
      nearbyConvexSet: new Set<ConvexPolygonCollider2D>(),
      nearbyFloors: [],
      nearbyFloorSet: new Set<AABBCollider>(),
      nearbyCeilings: [],
      nearbyCeilingSet: new Set<AABBCollider>(),
      collisionResult: { x: 0, z: 0, nx: 0, nz: 0, pen: 0, hit: false },
      footprintSampleResult: { x: 0, z: 0, nx: 0, nz: 0, pen: 0, hit: false },
      supportSample: { supportY: 0, elevatorId: null, surface: 'futuristic-floor', normalY: 1 },
      activeTriggerIds: [],
    };
    physicsStepScratch.set(world, scratch);
  }
  return scratch;
}

const SOLID_COLLIDER_GRID_CELL_M = 16;
const MAX_COLLIDER_GRID_CELLS = 64;

interface SpatialShapeGrid<T> {
  grid: Map<number, T[]>;
  global: T[];
  globalBounds: Array<{ item: T; minX: number; maxX: number; minZ: number; maxZ: number }>;
}

interface CachedColliderGroups {
  revision: number;
  source: AABBCollider[];
  sourceLength: number;
  cylSource: CylinderCollider[] | undefined;
  cylLength: number;
  obbSource: OrientedBoxCollider[] | undefined;
  obbLength: number;
  capSource: CapsuleCollider[] | undefined;
  capLength: number;
  convexSource: ConvexPolygonCollider2D[] | undefined;
  convexLength: number;
  floors: AABBCollider[];
  ceilingsAndFloors: AABBCollider[];
  solids: AABBCollider[];
  floorGrid: Map<number, AABBCollider[]>;
  globalFloors: AABBCollider[];
  ceilingGrid: Map<number, AABBCollider[]>;
  globalCeilingsAndFloors: AABBCollider[];
  solidGrid: Map<number, AABBCollider[]>;
  globalSolids: AABBCollider[];
  cylinderGrid: SpatialShapeGrid<CylinderCollider>;
  obbGrid: SpatialShapeGrid<OrientedBoxCollider>;
  capsuleGrid: SpatialShapeGrid<CapsuleCollider>;
  convexGrid: SpatialShapeGrid<ConvexPolygonCollider2D>;
}

const colliderGroups = new WeakMap<PhysicsWorld, CachedColliderGroups>();

// Exact safe-integer 2D cell packing (supports cell coordinates in [-32768, 32767], i.e. ±524 km at 16m cells)
const CELL_KEY_BIAS = 32768;
const CELL_KEY_STRIDE = 65536;
function getColliderCellKey(cellX: number, cellZ: number): number {
  return (cellX + CELL_KEY_BIAS) * CELL_KEY_STRIDE + (cellZ + CELL_KEY_BIAS);
}

function createEmptyShapeGrid<T>(): SpatialShapeGrid<T> {
  return {
    grid: new Map<number, T[]>(),
    global: [],
    globalBounds: [],
  };
}

function addBoundsToShapeGrid<T>(
  sg: SpatialShapeGrid<T>,
  item: T,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
): void {
  const minCellX = Math.floor(minX / SOLID_COLLIDER_GRID_CELL_M);
  const maxCellX = Math.floor(maxX / SOLID_COLLIDER_GRID_CELL_M);
  const minCellZ = Math.floor(minZ / SOLID_COLLIDER_GRID_CELL_M);
  const maxCellZ = Math.floor(maxZ / SOLID_COLLIDER_GRID_CELL_M);
  const cellCount = (maxCellX - minCellX + 1) * (maxCellZ - minCellZ + 1);
  if (!Number.isFinite(cellCount) || cellCount > MAX_COLLIDER_GRID_CELLS) {
    sg.global.push(item);
    sg.globalBounds.push({ item, minX, maxX, minZ, maxZ });
    return;
  }
  for (let cellX = minCellX; cellX <= maxCellX; cellX++) {
    for (let cellZ = minCellZ; cellZ <= maxCellZ; cellZ++) {
      const key = getColliderCellKey(cellX, cellZ);
      let bucket = sg.grid.get(key);
      if (!bucket) {
        bucket = [];
        sg.grid.set(key, bucket);
      }
      bucket.push(item);
    }
  }
}

function queryShapeGridRect<T>(
  sg: SpatialShapeGrid<T>,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
  candidates: T[],
  candidateSet: Set<T>,
): readonly T[] {
  candidates.length = 0;
  candidateSet.clear();
  const minCellX = Math.floor(minX / SOLID_COLLIDER_GRID_CELL_M);
  const maxCellX = Math.floor(maxX / SOLID_COLLIDER_GRID_CELL_M);
  const minCellZ = Math.floor(minZ / SOLID_COLLIDER_GRID_CELL_M);
  const maxCellZ = Math.floor(maxZ / SOLID_COLLIDER_GRID_CELL_M);
  for (let cellX = minCellX; cellX <= maxCellX; cellX++) {
    for (let cellZ = minCellZ; cellZ <= maxCellZ; cellZ++) {
      const bucket = sg.grid.get(getColliderCellKey(cellX, cellZ));
      if (!bucket) continue;
      for (let i = 0; i < bucket.length; i++) {
        const item = bucket[i];
        if (candidateSet.has(item)) continue;
        candidateSet.add(item);
        candidates.push(item);
      }
    }
  }
  for (let i = 0; i < sg.globalBounds.length; i++) {
    const entry = sg.globalBounds[i];
    if (entry.maxX < minX || entry.minX > maxX || entry.maxZ < minZ || entry.minZ > maxZ) continue;
    if (candidateSet.has(entry.item)) continue;
    candidateSet.add(entry.item);
    candidates.push(entry.item);
  }
  return candidates;
}

function getColliderGroups(world: PhysicsWorld): CachedColliderGroups {
  const rev = world.revision ?? 0;
  const cyls = world.cylinders;
  const obbs = world.orientedBoxes;
  const caps = world.capsules;
  const convex = world.convexVolumes;
  const cached = colliderGroups.get(world);
  if (
    cached &&
    cached.revision === rev &&
    cached.source === world.colliders &&
    cached.sourceLength === world.colliders.length &&
    cached.cylSource === cyls &&
    cached.cylLength === (cyls?.length ?? 0) &&
    cached.obbSource === obbs &&
    cached.obbLength === (obbs?.length ?? 0) &&
    cached.capSource === caps &&
    cached.capLength === (caps?.length ?? 0) &&
    cached.convexSource === convex &&
    cached.convexLength === (convex?.length ?? 0)
  ) {
    return cached;
  }

  const floors: AABBCollider[] = [];
  const ceilingsAndFloors: AABBCollider[] = [];
  const solids: AABBCollider[] = [];
  const floorGrid = new Map<number, AABBCollider[]>();
  const globalFloors: AABBCollider[] = [];
  const ceilingGrid = new Map<number, AABBCollider[]>();
  const globalCeilingsAndFloors: AABBCollider[] = [];
  const solidGrid = new Map<number, AABBCollider[]>();
  const globalSolids: AABBCollider[] = [];
  const addToGrid = (grid: Map<number, AABBCollider[]>, global: AABBCollider[], collider: AABBCollider) => {
    const minCellX = Math.floor(collider.minX / SOLID_COLLIDER_GRID_CELL_M);
    const maxCellX = Math.floor(collider.maxX / SOLID_COLLIDER_GRID_CELL_M);
    const minCellZ = Math.floor(collider.minZ / SOLID_COLLIDER_GRID_CELL_M);
    const maxCellZ = Math.floor(collider.maxZ / SOLID_COLLIDER_GRID_CELL_M);
    const cellCount = (maxCellX - minCellX + 1) * (maxCellZ - minCellZ + 1);
    if (!Number.isFinite(cellCount) || cellCount > MAX_COLLIDER_GRID_CELLS) {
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

  const cylinderGrid = createEmptyShapeGrid<CylinderCollider>();
  if (cyls) {
    for (let i = 0; i < cyls.length; i++) {
      const c = cyls[i];
      addBoundsToShapeGrid(cylinderGrid, c, c.x - c.radius, c.x + c.radius, c.z - c.radius, c.z + c.radius);
    }
  }

  const obbGrid = createEmptyShapeGrid<OrientedBoxCollider>();
  if (obbs) {
    for (let i = 0; i < obbs.length; i++) {
      const b = obbs[i];
      const absCos = Math.abs(Math.cos(b.rotY));
      const absSin = Math.abs(Math.sin(b.rotY));
      const ex = b.halfWidthM * absCos + b.halfDepthM * absSin;
      const ez = b.halfWidthM * absSin + b.halfDepthM * absCos;
      addBoundsToShapeGrid(obbGrid, b, b.centerX - ex, b.centerX + ex, b.centerZ - ez, b.centerZ + ez);
    }
  }

  const capsuleGrid = createEmptyShapeGrid<CapsuleCollider>();
  if (caps) {
    for (let i = 0; i < caps.length; i++) {
      const cap = caps[i];
      const minX = Math.min(cap.ax, cap.bx) - cap.radius;
      const maxX = Math.max(cap.ax, cap.bx) + cap.radius;
      const minZ = Math.min(cap.az, cap.bz) - cap.radius;
      const maxZ = Math.max(cap.az, cap.bz) + cap.radius;
      addBoundsToShapeGrid(capsuleGrid, cap, minX, maxX, minZ, maxZ);
    }
  }

  const convexGrid = createEmptyShapeGrid<ConvexPolygonCollider2D>();
  if (convex) {
    for (let i = 0; i < convex.length; i++) {
      const poly = convex[i];
      if (poly.vertices.length < 3) continue;
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (let v = 0; v < poly.vertices.length; v++) {
        const pt = poly.vertices[v];
        if (pt.x < minX) minX = pt.x;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.z < minZ) minZ = pt.z;
        if (pt.z > maxZ) maxZ = pt.z;
      }
      addBoundsToShapeGrid(convexGrid, poly, minX, maxX, minZ, maxZ);
    }
  }

  const groups: CachedColliderGroups = {
    revision: rev,
    source: world.colliders,
    sourceLength: world.colliders.length,
    cylSource: cyls,
    cylLength: cyls?.length ?? 0,
    obbSource: obbs,
    obbLength: obbs?.length ?? 0,
    capSource: caps,
    capLength: caps?.length ?? 0,
    convexSource: convex,
    convexLength: convex?.length ?? 0,
    floors,
    ceilingsAndFloors,
    solids,
    floorGrid,
    globalFloors,
    ceilingGrid,
    globalCeilingsAndFloors,
    solidGrid,
    globalSolids,
    cylinderGrid,
    obbGrid,
    capsuleGrid,
    convexGrid,
  };
  colliderGroups.set(world, groups);
  return groups;
}

interface SolidQueryScratch {
  candidates: AABBCollider[];
  candidateSet: Set<AABBCollider>;
}

const solidQueryScratchMap = new WeakMap<PhysicsWorld, SolidQueryScratch>();

function getSolidQueryScratch(world: PhysicsWorld): SolidQueryScratch {
  let scratch = solidQueryScratchMap.get(world);
  if (!scratch) {
    scratch = {
      candidates: [],
      candidateSet: new Set<AABBCollider>(),
    };
    solidQueryScratchMap.set(world, scratch);
  }
  return scratch;
}

/**
 * Allocation-conscious static solid AABB query reusing the per-world cached
 * spatial grid and per-world scratch buffers (never shared across worlds).
 * Preserves collider revision invalidation for streamed colliders.
 *
 * When `out` is omitted, returns the world's reused scratch array — consume
 * results immediately before calling this function again on the same world.
 */
export function queryPhysicsWorldSolids(
  world: PhysicsWorld,
  x: number,
  z: number,
  radius: number,
  out?: AABBCollider[],
): readonly AABBCollider[] {
  const groups = getColliderGroups(world);
  const scratch = getSolidQueryScratch(world);
  const target = out ?? scratch.candidates;
  return queryColliderGrid(
    groups.solidGrid,
    groups.globalSolids,
    x,
    z,
    radius,
    target,
    scratch.candidateSet,
  );
}

/** Diagnostic / test helper: query spatial-grid candidates overlapping a circular XZ area. */
export function queryPhysicsWorldNearby(
  world: PhysicsWorld,
  x: number,
  z: number,
  radius: number,
): {
  solids: AABBCollider[];
  cylinders: CylinderCollider[];
  orientedBoxes: OrientedBoxCollider[];
  capsules: CapsuleCollider[];
  convexVolumes: ConvexPolygonCollider2D[];
} {
  const groups = getColliderGroups(world);
  const solids: AABBCollider[] = [];
  const cylinders: CylinderCollider[] = [];
  const orientedBoxes: OrientedBoxCollider[] = [];
  const capsules: CapsuleCollider[] = [];
  const convexVolumes: ConvexPolygonCollider2D[] = [];
  queryColliderGrid(groups.solidGrid, groups.globalSolids, x, z, radius, solids, new Set<AABBCollider>());
  queryShapeGridRect(groups.cylinderGrid, x - radius, x + radius, z - radius, z + radius, cylinders, new Set());
  queryShapeGridRect(groups.obbGrid, x - radius, x + radius, z - radius, z + radius, orientedBoxes, new Set());
  queryShapeGridRect(groups.capsuleGrid, x - radius, x + radius, z - radius, z + radius, capsules, new Set());
  queryShapeGridRect(groups.convexGrid, x - radius, x + radius, z - radius, z + radius, convexVolumes, new Set());
  return { solids, cylinders, orientedBoxes, capsules, convexVolumes };
}

function queryColliderGrid(
  grid: Map<number, AABBCollider[]>,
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

/** Determine whether a collider (or optional shape with doorId / active flag) is physically solid. */
export function isColliderActive(
  c: { doorId?: string; active?: boolean },
  doorMap: Map<string, DoorState>,
): boolean {
  if (c.active === false) return false;
  if (!c.doorId) return true;
  const d = doorMap.get(c.doorId);
  if (!d) return true;
  return d.openProgress < 0.72;
}

export interface CirclePushResult {
  x: number;
  z: number;
  /** Outward unit contact normal X (0 when no hit). */
  nx: number;
  /** Outward unit contact normal Z (0 when no hit). */
  nz: number;
  /** Penetration depth resolved (m). */
  pen: number;
  hit: boolean;
}

function clearPushResult(x: number, z: number, out?: CirclePushResult): CirclePushResult {
  const res = out ?? { x: 0, z: 0, nx: 0, nz: 0, pen: 0, hit: false };
  res.x = x;
  res.z = z;
  res.nx = 0;
  res.nz = 0;
  res.pen = 0;
  res.hit = false;
  return res;
}

/** Check horizontal overlap between circle (x,z,r) and AABB XZ footprint. */
export function pushCircleOutOfAABBXZ(
  x: number,
  z: number,
  r: number,
  b: Pick<AABBCollider, 'minX' | 'maxX' | 'minZ' | 'maxZ'>,
  out?: CirclePushResult,
): CirclePushResult {
  const res = out ?? { x: 0, z: 0, nx: 0, nz: 0, pen: 0, hit: false };
  const closestX = Math.max(b.minX, Math.min(x, b.maxX));
  const closestZ = Math.max(b.minZ, Math.min(z, b.maxZ));
  const dx = x - closestX;
  const dz = z - closestZ;
  const distSq = dx * dx + dz * dz;

  if (distSq >= r * r) {
    return clearPushResult(x, z, res);
  }

  // Circle center is outside the box.
  if (distSq > 1e-8) {
    const dist = Math.sqrt(distSq);
    const nx = dx / dist;
    const nz = dz / dist;
    const overlap = r - dist;
    res.x = x + nx * overlap;
    res.z = z + nz * overlap;
    res.nx = nx;
    res.nz = nz;
    res.pen = overlap;
    res.hit = true;
    return res;
  }

  // Circle center is inside the box: eject along shallowest axis.
  const penLeft = x - b.minX;
  const penRight = b.maxX - x;
  const penFront = z - b.minZ;
  const penBack = b.maxZ - z;
  const minPen = Math.min(penLeft, penRight, penFront, penBack);

  if (minPen === penLeft) {
    res.x = b.minX - r;
    res.z = z;
    res.nx = -1;
    res.nz = 0;
  } else if (minPen === penRight) {
    res.x = b.maxX + r;
    res.z = z;
    res.nx = 1;
    res.nz = 0;
  } else if (minPen === penFront) {
    res.x = x;
    res.z = b.minZ - r;
    res.nx = 0;
    res.nz = -1;
  } else {
    res.x = x;
    res.z = b.maxZ + r;
    res.nx = 0;
    res.nz = 1;
  }
  res.pen = minPen + r;
  res.hit = true;
  return res;
}

/** Check horizontal overlap between circle (x,z,r) and upright cylinder collider. */
export function pushCircleOutOfCylinderXZ(
  x: number,
  z: number,
  r: number,
  cyl: Pick<CylinderCollider, 'x' | 'z' | 'radius'>,
  out?: CirclePushResult,
): CirclePushResult {
  const res = out ?? { x: 0, z: 0, nx: 0, nz: 0, pen: 0, hit: false };
  const combinedR = r + Math.max(0, cyl.radius);
  const dx = x - cyl.x;
  const dz = z - cyl.z;
  const distSq = dx * dx + dz * dz;
  if (distSq >= combinedR * combinedR) {
    return clearPushResult(x, z, res);
  }
  if (distSq > 1e-8) {
    const dist = Math.sqrt(distSq);
    const nx = dx / dist;
    const nz = dz / dist;
    const pen = combinedR - dist;
    res.x = x + nx * pen;
    res.z = z + nz * pen;
    res.nx = nx;
    res.nz = nz;
    res.pen = pen;
    res.hit = true;
    return res;
  }
  // Exact center overlap: eject deterministically along +Z.
  res.x = x;
  res.z = cyl.z + combinedR;
  res.nx = 0;
  res.nz = 1;
  res.pen = combinedR;
  res.hit = true;
  return res;
}

/** Check horizontal overlap between circle (x,z,r) and Y-rotated oriented box (OBB). */
export function pushCircleOutOfOBBXZ(
  x: number,
  z: number,
  r: number,
  box: Pick<OrientedBoxCollider, 'centerX' | 'centerZ' | 'rotY' | 'halfWidthM' | 'halfDepthM'>,
  out?: CirclePushResult,
): CirclePushResult {
  const res = out ?? { x: 0, z: 0, nx: 0, nz: 0, pen: 0, hit: false };
  const dx = x - box.centerX;
  const dz = z - box.centerZ;
  const cosR = Math.cos(box.rotY);
  const sinR = Math.sin(box.rotY);
  // Inverse Y-rotation into box local XZ frame (matches Three.js rotation.y convention).
  const localX = dx * cosR - dz * sinR;
  const localZ = dx * sinR + dz * cosR;
  const clampedX = Math.max(-box.halfWidthM, Math.min(localX, box.halfWidthM));
  const clampedZ = Math.max(-box.halfDepthM, Math.min(localZ, box.halfDepthM));
  const diffX = localX - clampedX;
  const diffZ = localZ - clampedZ;
  const distSq = diffX * diffX + diffZ * diffZ;

  if (distSq >= r * r) {
    return clearPushResult(x, z, res);
  }

  let localNx: number;
  let localNz: number;
  let pen: number;
  if (distSq > 1e-8) {
    const dist = Math.sqrt(distSq);
    localNx = diffX / dist;
    localNz = diffZ / dist;
    pen = r - dist;
  } else {
    const penLeft = localX + box.halfWidthM;
    const penRight = box.halfWidthM - localX;
    const penFront = localZ + box.halfDepthM;
    const penBack = box.halfDepthM - localZ;
    const minPen = Math.min(penLeft, penRight, penFront, penBack);
    if (minPen === penLeft) {
      localNx = -1;
      localNz = 0;
    } else if (minPen === penRight) {
      localNx = 1;
      localNz = 0;
    } else if (minPen === penFront) {
      localNx = 0;
      localNz = -1;
    } else {
      localNx = 0;
      localNz = 1;
    }
    pen = minPen + r;
  }

  // Rotate unit normal back to world XZ frame.
  const worldNx = localNx * cosR + localNz * sinR;
  const worldNz = -localNx * sinR + localNz * cosR;
  res.x = x + worldNx * pen;
  res.z = z + worldNz * pen;
  res.nx = worldNx;
  res.nz = worldNz;
  res.pen = pen;
  res.hit = true;
  return res;
}

/**
 * Closest horizontal push-out between an upright player capsule
 * `(x, y + r .. y + h - r, z)` and an arbitrary 3D capsule barrier `A..B`.
 */
export function pushCapsuleOutOfCapsule3D(
  x: number,
  y: number,
  z: number,
  playerRadius: number,
  playerHeight: number,
  cap: Pick<CapsuleCollider, 'ax' | 'ay' | 'az' | 'bx' | 'by' | 'bz' | 'radius'>,
  out?: CirclePushResult,
): CirclePushResult {
  const res = out ?? { x: 0, z: 0, nx: 0, nz: 0, pen: 0, hit: false };
  const pMinY = y + Math.min(playerRadius, playerHeight * 0.45);
  const pMaxY = Math.max(pMinY, y + playerHeight - playerRadius);

  // Closest points between vertical segment P=(x, py, z) and arbitrary 3D segment Q=A + s*(B-A)
  const ux = cap.bx - cap.ax;
  const uy = cap.by - cap.ay;
  const uz = cap.bz - cap.az;
  const segLenSq = ux * ux + uy * uy + uz * uz;

  let bestS = 0;
  let bestDistSq = Infinity;
  // Evaluate unconstrained optimum in XZ plane for vertical segment interior,
  // plus both vertical cap endpoints (pMinY, pMaxY) and segment endpoints (s=0, s=1).
  const checkS = (sRaw: number) => {
    const s = Math.max(0, Math.min(1, sRaw));
    const qx = cap.ax + ux * s;
    const qy = cap.ay + uy * s;
    const qz = cap.az + uz * s;
    const py = Math.max(pMinY, Math.min(qy, pMaxY));
    const dx = x - qx;
    const dy = py - qy;
    const dz = z - qz;
    const dSq = dx * dx + dy * dy + dz * dz;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestS = s;
    }
  };

  checkS(0);
  checkS(1);
  const xzLenSq = ux * ux + uz * uz;
  if (xzLenSq > 1e-8) {
    checkS(((x - cap.ax) * ux + (z - cap.az) * uz) / xzLenSq);
  }
  if (segLenSq > 1e-8) {
    checkS(((x - cap.ax) * ux + (pMinY - cap.ay) * uy + (z - cap.az) * uz) / segLenSq);
    checkS(((x - cap.ax) * ux + (pMaxY - cap.ay) * uy + (z - cap.az) * uz) / segLenSq);
  }

  const combinedR = playerRadius + Math.max(0, cap.radius);
  if (bestDistSq >= combinedR * combinedR) {
    return clearPushResult(x, z, res);
  }

  const qx = cap.ax + ux * bestS;
  const qy = cap.ay + uy * bestS;
  const qz = cap.az + uz * bestS;
  const py = Math.max(pMinY, Math.min(qy, pMaxY));
  const dy = py - qy;
  const vertSq = dy * dy;
  if (vertSq >= combinedR * combinedR) {
    return clearPushResult(x, z, res);
  }
  const reqHorizR = Math.sqrt(combinedR * combinedR - vertSq);
  const dx = x - qx;
  const dz = z - qz;
  const hDistSq = dx * dx + dz * dz;
  if (hDistSq >= reqHorizR * reqHorizR) {
    return clearPushResult(x, z, res);
  }

  if (hDistSq > 1e-8) {
    const hDist = Math.sqrt(hDistSq);
    const nx = dx / hDist;
    const nz = dz / hDist;
    const pen = reqHorizR - hDist;
    res.x = x + nx * pen;
    res.z = z + nz * pen;
    res.nx = nx;
    res.nz = nz;
    res.pen = pen;
    res.hit = true;
    return res;
  }

  // Exact vertical alignment: eject along perpendicular horizontal direction.
  let nx = 0;
  let nz = 1;
  if (xzLenSq > 1e-8) {
    const hLen = Math.sqrt(xzLenSq);
    nx = -uz / hLen;
    nz = ux / hLen;
  }
  res.x = x + nx * reqHorizR;
  res.z = z + nz * reqHorizR;
  res.nx = nx;
  res.nz = nz;
  res.pen = reqHorizR;
  res.hit = true;
  return res;
}

/**
 * Resolve circle (x,z,r) against a 2D convex polygon in the XZ plane (CW or CCW).
 */
export function pushCircleOutOfConvexPolygonXZ(
  x: number,
  z: number,
  r: number,
  poly: Pick<ConvexPolygonCollider2D, 'vertices'>,
  out?: CirclePushResult,
): CirclePushResult {
  const res = out ?? { x: 0, z: 0, nx: 0, nz: 0, pen: 0, hit: false };
  const verts = poly.vertices;
  const n = verts.length;
  if (n < 3) return clearPushResult(x, z, res);

  // Determine signed area so outward edge normals work for both CW and CCW winding.
  let signedArea2 = 0;
  for (let i = 0; i < n; i++) {
    const a = verts[i];
    const b = verts[(i + 1) % n];
    signedArea2 += a.x * b.z - b.x * a.z;
  }
  if (Math.abs(signedArea2) < 1e-8) return clearPushResult(x, z, res);
  const ccw = signedArea2 > 0;

  let inside = true;
  let minEdgeDist = Infinity;
  let insideNx = 0;
  let insideNz = 1;

  let closestDistSq = Infinity;
  let closestX = x;
  let closestZ = z;

  for (let i = 0; i < n; i++) {
    const a = verts[i];
    const b = verts[(i + 1) % n];
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const edgeLen = Math.hypot(ex, ez);
    if (edgeLen < 1e-8) continue;

    // Outward unit normal in XZ plane
    const enx = ccw ? ez / edgeLen : -ez / edgeLen;
    const enz = ccw ? -ex / edgeLen : ex / edgeLen;
    const signedDist = (x - a.x) * enx + (z - a.z) * enz;
    if (signedDist > 0) {
      inside = false;
    } else if (-signedDist < minEdgeDist) {
      minEdgeDist = -signedDist;
      insideNx = enx;
      insideNz = enz;
    }

    const t = Math.max(0, Math.min(1, ((x - a.x) * ex + (z - a.z) * ez) / (edgeLen * edgeLen)));
    const cx = a.x + ex * t;
    const cz = a.z + ez * t;
    const dx = x - cx;
    const dz = z - cz;
    const dSq = dx * dx + dz * dz;
    if (dSq < closestDistSq) {
      closestDistSq = dSq;
      closestX = cx;
      closestZ = cz;
    }
  }

  if (inside) {
    const pen = minEdgeDist + r;
    res.x = x + insideNx * pen;
    res.z = z + insideNz * pen;
    res.nx = insideNx;
    res.nz = insideNz;
    res.pen = pen;
    res.hit = true;
    return res;
  }

  if (closestDistSq >= r * r) {
    return clearPushResult(x, z, res);
  }
  if (closestDistSq > 1e-8) {
    const dist = Math.sqrt(closestDistSq);
    const nx = (x - closestX) / dist;
    const nz = (z - closestZ) / dist;
    const pen = r - dist;
    res.x = x + nx * pen;
    res.z = z + nz * pen;
    res.nx = nx;
    res.nz = nz;
    res.pen = pen;
    res.hit = true;
    return res;
  }
  const pen = r;
  res.x = x + insideNx * pen;
  res.z = z + insideNz * pen;
  res.nx = insideNx;
  res.nz = insideNz;
  res.pen = pen;
  res.hit = true;
  return res;
}

/** Advance all automatic/manual doors based on player proximity */
export function stepDoors(doors: DoorState[], playerX: number, playerY: number, playerZ: number, dtRaw: number): void {
  const dt = Number.isFinite(dtRaw) && dtRaw > 0 ? dtRaw : 0;
  if (dt <= 0) return;
  const px = Number.isFinite(playerX) ? playerX : 0;
  const py = Number.isFinite(playerY) ? playerY : 0;
  const pz = Number.isFinite(playerZ) ? playerZ : 0;
  for (const d of doors) {
    // Lift landing gates are synchronized to their cabin, never proximity.
    if (d.elevatorId) continue;
    const distXZ = Math.hypot(px - d.centerX, pz - d.centerZ);
    const dy = Math.abs(py - d.centerY);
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
export function stepElevators(elevators: ElevatorState[], dtRaw: number, doors: DoorState[] = []): void {
  const dt = Number.isFinite(dtRaw) && dtRaw > 0 ? dtRaw : 0;
  if (dt <= 0) return;
  for (const el of elevators) {
    const syncLandingDoors = () => {
      for (const door of doors) {
        if (door.elevatorId !== el.id) continue;
        const stop = el.floors.find((floor) => floor.index === door.elevatorFloorIndex);
        const docked = Boolean(
          stop &&
          el.currentFloorIndex === stop.index &&
          Math.abs(el.currentY - stop.elevationY) <= 0.04
        );
        door.openProgress = docked ? Math.max(0, Math.min(1, el.doorProgress)) : 0;
      }
    };
    const targetStop = el.floors[el.targetFloorIndex] ?? el.floors[0];
    const targetY = targetStop.elevationY;
    const dy = targetY - el.currentY;

    if (Math.abs(dy) > 0.015) {
      // Wait for cab doors to close before moving
      if (el.doorProgress > 0.02) {
        el.doorProgress = Math.max(0, el.doorProgress - DOOR_OPEN_SPEED * dt);
        el.moving = true;
        syncLandingDoors();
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
    syncLandingDoors();
  }
}

/** Sample highest walkable floor/stair/deck/triangle/elevator elevation beneath (x, z) */
interface SupportSample {
  supportY: number;
  elevatorId: string | null;
  surface: PhysicsSurfaceType;
  normalY: number;
}

/**
 * Sample static simplified triangle surface Y at (x, z) via barycentric coords.
 * Rejects faces steeper than MAX_SLOPE_RAD (|normal.y| < cos(MAX_SLOPE_RAD)).
 */
function sampleSimplifiedTriangleY(
  x: number,
  z: number,
  tri: SimplifiedTriangleCollider,
): { y: number; normalY: number } | null {
  const { a, b, c } = tri;
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abz = b.z - a.z;
  const acx = c.x - a.x;
  const acy = c.y - a.y;
  const acz = c.z - a.z;

  // Reject near-vertical / steep impassable faces via face normal Y
  const nx = aby * acz - abz * acy;
  const ny = abz * acx - abx * acz;
  const nz = abx * acy - aby * acx;
  const nLen = Math.hypot(nx, ny, nz);
  if (nLen < 1e-8) return null;
  const absNy = Math.abs(ny) / nLen;
  if (absNy < COS_MAX_SLOPE_RAD) return null;

  // Barycentric coordinates in XZ plane
  const denom = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z);
  if (Math.abs(denom) < 1e-8) return null;
  const w1 = ((b.z - c.z) * (x - c.x) + (c.x - b.x) * (z - c.z)) / denom;
  const w2 = ((c.z - a.z) * (x - c.x) + (a.x - c.x) * (z - c.z)) / denom;
  const w3 = 1 - w1 - w2;
  if (w1 < -1e-5 || w2 < -1e-5 || w3 < -1e-5) return null;

  return {
    y: w1 * a.y + w2 * b.y + w3 * c.y,
    normalY: absNy,
  };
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
  let surface: PhysicsSurfaceType = world.defaultGroundSurface ?? 'futuristic-floor';
  let normalY = 1;
  // Underground portals/tunnels lower the effective floor datum beneath street level
  if (world.undergroundZones) {
    for (const uz of world.undergroundZones) {
      if (x >= uz.minX && x <= uz.maxX && z >= uz.minZ && z <= uz.maxZ) {
        if (currentY < uz.ceilingY - 0.5) {
          supportY = uz.floorY;
          surface = 'concrete';
          normalY = 1;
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
      surface = c.surface ?? inferSurfaceType(c.id, c.category);
      normalY = 1;
    }
  }

  // Check oriented elevated bridge decks and sloped approach ramps (enforcing MAX_SLOPE_RAD)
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
      const deckRun = Math.max(0.001, d.halfLengthM * 2);
      const deckRise = Math.abs(d.endY - d.startY);
      const slopeRad = Math.atan2(deckRise, deckRun);
      // Enforce MAX_SLOPE_RAD: impassable steep ramps cannot act as climbable support.
      if (slopeRad > MAX_SLOPE_RAD) continue;
      const tRaw = (localZ + d.halfLengthM) / deckRun;
      const t = Math.max(0, Math.min(1, tRaw));
      const deckY = d.startY + (d.endY - d.startY) * t;
      if (deckY <= maxReachY && deckY > supportY) {
        supportY = deckY;
        surface = d.surface ?? inferSurfaceType(d.id);
        normalY = Math.cos(slopeRad);
      }
    }
  }

  // Check optional static simplified triangle support surfaces (enforcing MAX_SLOPE_RAD)
  if (world.triangles && world.triangles.length > 0) {
    for (const tri of world.triangles) {
      const hit = sampleSimplifiedTriangleY(x, z, tri);
      if (!hit) continue;
      if (hit.y <= maxReachY && hit.y > supportY) {
        supportY = hit.y;
        surface = tri.surface ?? inferSurfaceType(tri.id);
        normalY = hit.normalY;
      }
    }
  }

  // Check stair ramp volumes (smooth continuous vertical interpolation)
  for (const s of world.stairs) {
    if (x < s.minX - 0.1 || x > s.maxX + 0.1 || z < s.minZ - 0.1 || z > s.maxZ + 0.1) continue;
    const span = s.axis === 'x'
      ? Math.max(0.001, s.maxX - s.minX)
      : Math.max(0.001, s.maxZ - s.minZ);
    const tRaw =
      s.axis === 'x'
        ? (x - s.minX) / span
        : (z - s.minZ) / span;
    const t = Math.max(0, Math.min(1, tRaw));
    const stairY = s.startY + (s.endY - s.startY) * t;
    if (stairY <= maxReachY + 0.18 && stairY >= currentY - 1.2 && stairY >= supportY - 0.05) {
      if (stairY >= supportY) {
        supportY = stairY;
        surface = s.surface ?? 'stair';
        normalY = Math.cos(Math.atan2(Math.abs(s.endY - s.startY), span));
      }
    }
  }

  // Check moving walkways surface labeling
  if (world.movingWalkways) {
    for (const mw of world.movingWalkways) {
      if (
        x >= mw.minX &&
        x <= mw.maxX &&
        z >= mw.minZ &&
        z <= mw.maxZ &&
        Math.abs(mw.elevationY - supportY) <= 0.2
      ) {
        surface = mw.surface ?? 'metal-walkway';
        break;
      }
    }
  }

  // Check elevator cab floors
  for (const el of world.elevators) {
    if (x >= el.minX && x <= el.maxX && z >= el.minZ && z <= el.maxZ) {
      if (Math.abs(el.currentY - currentY) <= 0.75 || el.currentY <= maxReachY) {
        if (el.currentY >= supportY - 0.1) {
          supportY = el.currentY;
          elevatorId = el.id;
          surface = 'metal-walkway';
          normalY = 1;
        }
      }
    }
  }

  const result = out ?? { supportY: baseGroundY, elevatorId: null, surface, normalY };
  result.supportY = supportY;
  result.elevatorId = elevatorId;
  result.surface = surface;
  result.normalY = normalY;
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
type MovementFootprintCollisionKind = 'aabb' | 'cylinder' | 'orientedBox' | 'capsule' | 'convex';
type MovementFootprintCollider =
  | AABBCollider
  | CylinderCollider
  | OrientedBoxCollider
  | CapsuleCollider
  | ConvexPolygonCollider2D;

/**
 * Resolve a character circle or yaw-aligned rounded vehicle hull against one
 * static collider. Three reusable circle samples track the visible hovercraft
 * nose, centre and rear; each correction is applied to the body origin.
 */
function pushMovementFootprintOut(
  kind: MovementFootprintCollisionKind,
  collider: MovementFootprintCollider,
  x: number,
  y: number,
  z: number,
  radius: number,
  height: number,
  yaw: number,
  vehicleMode: boolean,
  out: CirclePushResult,
  sampleOut: CirclePushResult,
): CirclePushResult {
  const forwardX = Math.sin(yaw);
  const forwardZ = Math.cos(yaw);
  const sampleCount = vehicleMode ? VEHICLE_COLLISION_SAMPLE_OFFSETS_M.length : 1;
  let resolvedX = x;
  let resolvedZ = z;
  let normalX = 0;
  let normalZ = 0;
  let lastNormalX = 0;
  let lastNormalZ = 0;
  let maxPenetration = 0;
  let hit = false;

  for (let i = 0; i < sampleCount; i++) {
    const offset = vehicleMode ? VEHICLE_COLLISION_SAMPLE_OFFSETS_M[i] : 0;
    const sampleX = resolvedX + forwardX * offset;
    const sampleZ = resolvedZ + forwardZ * offset;
    let sample: CirclePushResult;
    switch (kind) {
      case 'aabb':
        sample = pushCircleOutOfAABBXZ(sampleX, sampleZ, radius, collider as AABBCollider, sampleOut);
        break;
      case 'cylinder':
        sample = pushCircleOutOfCylinderXZ(sampleX, sampleZ, radius, collider as CylinderCollider, sampleOut);
        break;
      case 'orientedBox':
        sample = pushCircleOutOfOBBXZ(sampleX, sampleZ, radius, collider as OrientedBoxCollider, sampleOut);
        break;
      case 'capsule':
        sample = pushCapsuleOutOfCapsule3D(
          sampleX,
          y,
          sampleZ,
          radius,
          height,
          collider as CapsuleCollider,
          sampleOut,
        );
        break;
      case 'convex':
        sample = pushCircleOutOfConvexPolygonXZ(
          sampleX,
          sampleZ,
          radius,
          collider as ConvexPolygonCollider2D,
          sampleOut,
        );
        break;
    }
    if (!sample.hit) continue;
    resolvedX += sample.x - sampleX;
    resolvedZ += sample.z - sampleZ;
    normalX += sample.nx;
    normalZ += sample.nz;
    lastNormalX = sample.nx;
    lastNormalZ = sample.nz;
    maxPenetration = Math.max(maxPenetration, sample.pen);
    hit = true;
  }

  if (!hit) return clearPushResult(x, z, out);
  const normalLength = Math.hypot(normalX, normalZ);
  out.x = resolvedX;
  out.z = resolvedZ;
  out.nx = normalLength > 1e-6 ? normalX / normalLength : lastNormalX;
  out.nz = normalLength > 1e-6 ? normalZ / normalLength : lastNormalZ;
  out.pen = maxPenetration;
  out.hit = true;
  return out;
}

export function stepPlayerPhysics(
  state: PlayerPhysicsState,
  input: PlayerInput,
  world: PhysicsWorld,
  dtRaw: number,
): PlayerPhysicsState {
  const dt = Number.isFinite(dtRaw) ? Math.max(0, Math.min(0.1, dtRaw)) : 0;
  if (dt <= 0) return state;

  const baseGroundY = Number.isFinite(world.groundY) ? (world.groundY as number) : 0;

  // Reuse per-world caches; only the numeric elevator snapshot is refreshed.
  const previousElevatorHeights = captureElevatorHeights(world);
  const doorMap = getDoorStateMap(world);

  // Sanitize state against NaN/Infinity propagation
  let x = Number.isFinite(state.x) ? state.x : 0;
  let y = Number.isFinite(state.y) ? state.y : baseGroundY;
  let z = Number.isFinite(state.z) ? state.z : 0;
  const safeVx = Number.isFinite(state.vx) ? state.vx : 0;
  const safeVz = Number.isFinite(state.vz) ? state.vz : 0;
  let vy = Number.isFinite(state.vy) ? Math.max(TERMINAL_VELOCITY_MPS, state.vy) : 0;
  const safeYaw = Number.isFinite(state.yaw) ? state.yaw : 0;
  const safePitch = Number.isFinite(state.pitch) ? state.pitch : 0;

  stepDoors(world.doors, state.x, state.y, state.z, dt);
  stepElevators(world.elevators, dt, world.doors);

  let ridingElevatorId = state.ridingElevatorId;
  let dashRemainingSec = Number.isFinite(state.dashRemainingSec) ? Math.max(0, state.dashRemainingSec) : 0;
  let dashCooldownRemainingSec = Number.isFinite(state.dashCooldownRemainingSec)
    ? Math.max(0, state.dashCooldownRemainingSec - dt)
    : 0;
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
      : safeYaw;
  const worldMove = resolveWorldMovementVector(
    { moveX: vehicleMode ? 0 : input.moveX, moveZ: vehicleMode ? 0 : input.moveZ },
    basisYaw,
    maxSpeed,
  );
  const isRunning = !vehicleMode && (input.pace ? input.pace !== 'walk' : input.run) && worldMove.speedMps > 0.05;

  // Vehicle steering turns the same player body. Momentum follows behind the
  // changing heading, integrated per substep below for 30-165 Hz determinism.
  let vehicleYaw = safeYaw;
  const vehicleSteering = vehicleMode && Number.isFinite(input.moveX)
    ? Math.max(-1, Math.min(1, input.moveX))
    : 0;
  const vehicleThrottle = vehicleMode && Number.isFinite(input.moveZ)
    ? Math.max(-1, Math.min(1, input.moveZ))
    : 0;

  if (!vehicleMode && input.dashPressed && dashCooldownRemainingSec <= 0) {
    const fallbackForward = computeHorizontalForward(safeYaw);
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
        x >= mw.minX &&
        x <= mw.maxX &&
        z >= mw.minZ &&
        z <= mw.maxZ &&
        Math.abs(y - mw.elevationY) <= 0.65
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
  let simVx = needsSubsteppedIntegration ? safeVx : desiredVx;
  let simVz = needsSubsteppedIntegration ? safeVz : desiredVz;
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
  const subSteps = Math.min(MAX_PHYSICS_SUBSTEPS, Math.max(1, distSubSteps, timeSubSteps));
  const subDt = dt / subSteps;

  const startX = x;
  const startZ = z;
  const halfExtent = input.worldHalfExtentM ?? 2900;

  const colliderCache = getColliderGroups(world);
  const stepScratch = getPhysicsStepScratch(world);
  const collisionResultScratch = stepScratch.collisionResult;
  const footprintSampleResultScratch = stepScratch.footprintSampleResult;
  const supportSampleScratch = stepScratch.supportSample;
  const nearbySolidColliders = stepScratch.nearbySolidColliders;
  const nearbySolidColliderSet = stepScratch.nearbySolidColliderSet;
  const nearbyCylinders = stepScratch.nearbyCylinders;
  const nearbyCylinderSet = stepScratch.nearbyCylinderSet;
  const nearbyOBBs = stepScratch.nearbyOBBs;
  const nearbyOBBSet = stepScratch.nearbyOBBSet;
  const nearbyCapsules = stepScratch.nearbyCapsules;
  const nearbyCapsuleSet = stepScratch.nearbyCapsuleSet;
  const nearbyConvex = stepScratch.nearbyConvex;
  const nearbyConvexSet = stepScratch.nearbyConvexSet;
  const hasCylinders = Boolean(world.cylinders && world.cylinders.length > 0);
  const hasOBBs = Boolean(world.orientedBoxes && world.orientedBoxes.length > 0);
  const hasCapsules = Boolean(world.capsules && world.capsules.length > 0);
  const hasConvex = Boolean(world.convexVolumes && world.convexVolumes.length > 0);

  // Sample starting ground surface so acceleration/deceleration/traction react to surface immediately.
  const initialSurface = getSurfacePhysics(state.groundSurface ?? world.defaultGroundSurface);
  let activeSurfaceProps = initialSurface;
  let lastContactNx = 0;
  let lastContactNz = 0;
  let subGrounded = state.grounded || ridingElevatorId !== null;
  const accelConfigScratch = { accelerationMps2: 0, decelerationMps2: 0 };

  for (let s = 0; s < subSteps; s++) {
    const dashActive = dashRemainingSec > 0;
    const resistanceScale = !dashActive && subGrounded ? 1 - activeSurfaceProps.resistance : 1;
    let targetVx = dashActive ? dashDirX * DASH_SPEED_MPS : desiredVx * resistanceScale;
    let targetVz = dashActive ? dashDirZ * DASH_SPEED_MPS : desiredVz * resistanceScale;
    if (vehicleMode) {
      const currentForward = computeHorizontalForward(vehicleYaw);
      const signedSpeed = simVx * currentForward.x + simVz * currentForward.z;
      const speedRatio = Math.min(1, Math.abs(signedSpeed) / Math.max(1, VEHICLE_MAX_SPEED_MPS * 0.7));
      // Agile turn authority at low speed (0.42 base), slightly stabilized near 40 m/s boost.
      const highSpeedStability = Math.abs(signedSpeed) > VEHICLE_MAX_SPEED_MPS ? 0.86 : 1.0;
      const gripTurnScale = 0.72 + Math.min(1, activeSurfaceProps.friction) * 0.28;
      // Arcade steering is direction-invariant: A always steers left and D always steers right,
      // even while reversing. Do not silently invert steering when signedSpeed becomes negative.
      // From a +Z-facing camera, screen-right is world -X. Positive yaw points
      // toward +X (screen-left), so invert steering for intuitive rendered controls.
      const yawDelta =
        -vehicleSteering *
        VEHICLE_TURN_RATE_RAD_S *
        (0.42 + speedRatio * 0.58) *
        highSpeedStability *
        gripTurnScale *
        subDt;
      const rawYaw = vehicleYaw + yawDelta;
      vehicleYaw = ((rawYaw + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;

      const forward = computeHorizontalForward(vehicleYaw);
      const currentSpeedAlongHeading = simVx * forward.x + simVz * forward.z;
      const vehicleMaxOnSurface = maxSpeed * (1 - activeSurfaceProps.resistance * 0.5);
      let targetSignedSpeed = currentSpeedAlongHeading;
      if (vehicleThrottle > 0.01) {
        targetSignedSpeed = Math.min(vehicleMaxOnSurface, vehicleThrottle * vehicleMaxOnSurface);
      } else if (vehicleThrottle < -0.01) {
        targetSignedSpeed = Math.max(-VEHICLE_REVERSE_SPEED_MPS, vehicleThrottle * VEHICLE_REVERSE_SPEED_MPS);
      } else {
        const coastDecel = VEHICLE_COAST_DECEL_MPS2 * Math.max(0.45, Math.min(1.0, activeSurfaceProps.friction));
        const coastStep = coastDecel * subDt;
        targetSignedSpeed =
          Math.abs(currentSpeedAlongHeading) <= coastStep
            ? 0
            : currentSpeedAlongHeading - Math.sign(currentSpeedAlongHeading) * coastStep;
      }
      targetVx = forward.x * targetSignedSpeed;
      targetVz = forward.z * targetSignedSpeed;
    }
    if (needsSubsteppedIntegration) {
      let accelRate: number;
      let decelRate: number;
      if (vehicleMode) {
        const traction = activeSurfaceProps.vehicleTraction;
        accelRate = VEHICLE_ACCEL_MPS2 * traction;
        decelRate =
          Math.abs(vehicleThrottle) > 0.05
            ? VEHICLE_BRAKE_MPS2 * traction
            : VEHICLE_COAST_DECEL_MPS2 * Math.max(0.45, Math.min(1.0, activeSurfaceProps.friction));
      } else if (!subGrounded && !dashActive) {
        // Controlled airborne steering preserves jump horizontal momentum.
        const baseAccel = input.accelerationMps2 ?? PLAYER_MOVEMENT_CONFIG.accelerationMps2;
        accelRate = baseAccel * AIR_ACCEL_SCALE;
        decelRate = AIR_DECEL_MPS2;
      } else {
        const baseAccel = input.accelerationMps2 ?? PLAYER_MOVEMENT_CONFIG.accelerationMps2;
        const baseDecel = input.decelerationMps2 ?? PLAYER_MOVEMENT_CONFIG.decelerationMps2;
        accelRate = baseAccel * activeSurfaceProps.accelScale;
        decelRate = baseDecel * activeSurfaceProps.decelScale;
      }
      accelConfigScratch.accelerationMps2 = accelRate;
      accelConfigScratch.decelerationMps2 = decelRate;
      const nextVel = stepVelocityWithAcceleration(simVx, simVz, targetVx, targetVz, subDt, accelConfigScratch);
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

    // Query the full fore/aft vehicle sweep, not only the body-origin circle.
    // The square pad is conservative across changing steering yaw.
    const queryPad = vehicleMode
      ? VEHICLE_COLLISION_FRONT_OFFSET_M + movementRadius + 0.25
      : movementRadius * 2 + 0.25;
    const sweepMinX = Math.min(stepStartX, x) - queryPad;
    const sweepMaxX = Math.max(stepStartX, x) + queryPad;
    const sweepMinZ = Math.min(stepStartZ, z) - queryPad;
    const sweepMaxZ = Math.max(stepStartZ, z) + queryPad;
    nearbySolidColliders.length = 0;
    nearbySolidColliderSet.clear();
    const queryMinX = Math.floor(sweepMinX / SOLID_COLLIDER_GRID_CELL_M);
    const queryMaxX = Math.floor(sweepMaxX / SOLID_COLLIDER_GRID_CELL_M);
    const queryMinZ = Math.floor(sweepMinZ / SOLID_COLLIDER_GRID_CELL_M);
    const queryMaxZ = Math.floor(sweepMaxZ / SOLID_COLLIDER_GRID_CELL_M);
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
    if (hasCylinders) {
      queryShapeGridRect(
        colliderCache.cylinderGrid,
        sweepMinX,
        sweepMaxX,
        sweepMinZ,
        sweepMaxZ,
        nearbyCylinders,
        nearbyCylinderSet,
      );
    }
    if (hasOBBs) {
      queryShapeGridRect(
        colliderCache.obbGrid,
        sweepMinX,
        sweepMaxX,
        sweepMinZ,
        sweepMaxZ,
        nearbyOBBs,
        nearbyOBBSet,
      );
    }
    if (hasCapsules) {
      queryShapeGridRect(
        colliderCache.capsuleGrid,
        sweepMinX,
        sweepMaxX,
        sweepMinZ,
        sweepMaxZ,
        nearbyCapsules,
        nearbyCapsuleSet,
      );
    }
    if (hasConvex) {
      queryShapeGridRect(
        colliderCache.convexGrid,
        sweepMinX,
        sweepMaxX,
        sweepMinZ,
        sweepMaxZ,
        nearbyConvex,
        nearbyConvexSet,
      );
    }

    // Resolve elevator door closure (keep player inside moving cab or outside closed shaft)
    for (const el of world.elevators) {
      if (el.doorProgress < 0.72) {
        const insideX = x >= el.minX && x <= el.maxX;
        const insideZ = z >= el.minZ && z <= el.maxZ;
        if (insideX && insideZ && Math.abs(el.currentY - y) < 1.2) {
          // Keep player safely inside moving elevator cab
          x = Math.max(el.minX + movementRadius, Math.min(el.maxX - movementRadius, x));
          z = Math.max(el.minZ + movementRadius, Math.min(el.maxZ - movementRadius, z));
        }
      }
    }

    // 4 relaxation iterations resolve multi-surface & corner contacts cleanly without jitter/tunneling.
    const feetCheckY = y + MAX_STEP_HEIGHT_M * 0.55;
    const movementHeight = vehicleMode ? VEHICLE_COLLISION_HEIGHT_M : PLAYER_HEIGHT_M;
    const headCheckY = y + movementHeight - 0.08;
    let projectedContact = false;

    for (let iter = 0; iter < COLLISION_RELAXATION_PASSES; iter++) {
      let anyHit = false;
      for (const c of nearbySolidColliders) {
        if (!isColliderActive(c, doorMap)) continue;
        // Skip colliders completely above player head or below step threshold
        if (c.maxY <= feetCheckY || c.minY >= headCheckY) continue;
        const res = pushMovementFootprintOut('aabb', c, x, y, z, movementRadius, movementHeight, vehicleYaw, vehicleMode, collisionResultScratch, footprintSampleResultScratch);
        if (res.hit) {
          x = res.x;
          z = res.z;
          lastContactNx = res.nx;
          lastContactNz = res.nz;
          if (needsSubsteppedIntegration && (res.nx !== 0 || res.nz !== 0)) {
            const vn = simVx * res.nx + simVz * res.nz;
            if (vn < 0) {
              simVx -= vn * res.nx;
              simVz -= vn * res.nz;
              projectedContact = true;
            }
          }
          anyHit = true;
        }
      }
      if (hasCylinders) {
        for (const cyl of nearbyCylinders) {
          if (!isColliderActive(cyl, doorMap)) continue;
          if (cyl.maxY <= feetCheckY || cyl.minY >= headCheckY) continue;
          const res = pushMovementFootprintOut('cylinder', cyl, x, y, z, movementRadius, movementHeight, vehicleYaw, vehicleMode, collisionResultScratch, footprintSampleResultScratch);
          if (res.hit) {
            x = res.x;
            z = res.z;
            lastContactNx = res.nx;
            lastContactNz = res.nz;
            if (needsSubsteppedIntegration && (res.nx !== 0 || res.nz !== 0)) {
              const vn = simVx * res.nx + simVz * res.nz;
              if (vn < 0) {
                simVx -= vn * res.nx;
                simVz -= vn * res.nz;
                projectedContact = true;
              }
            }
            anyHit = true;
          }
        }
      }
      if (hasOBBs) {
        for (const box of nearbyOBBs) {
          if (!isColliderActive(box, doorMap)) continue;
          if (box.maxY <= feetCheckY || box.minY >= headCheckY) continue;
          const res = pushMovementFootprintOut('orientedBox', box, x, y, z, movementRadius, movementHeight, vehicleYaw, vehicleMode, collisionResultScratch, footprintSampleResultScratch);
          if (res.hit) {
            x = res.x;
            z = res.z;
            lastContactNx = res.nx;
            lastContactNz = res.nz;
            if (needsSubsteppedIntegration && (res.nx !== 0 || res.nz !== 0)) {
              const vn = simVx * res.nx + simVz * res.nz;
              if (vn < 0) {
                simVx -= vn * res.nx;
                simVz -= vn * res.nz;
                projectedContact = true;
              }
            }
            anyHit = true;
          }
        }
      }
      if (hasCapsules) {
        for (const cap of nearbyCapsules) {
          if (!isColliderActive(cap, doorMap)) continue;
          const res = pushMovementFootprintOut('capsule', cap, x, y, z, movementRadius, movementHeight, vehicleYaw, vehicleMode, collisionResultScratch, footprintSampleResultScratch);
          if (res.hit) {
            x = res.x;
            z = res.z;
            lastContactNx = res.nx;
            lastContactNz = res.nz;
            if (needsSubsteppedIntegration && (res.nx !== 0 || res.nz !== 0)) {
              const vn = simVx * res.nx + simVz * res.nz;
              if (vn < 0) {
                simVx -= vn * res.nx;
                simVz -= vn * res.nz;
                projectedContact = true;
              }
            }
            anyHit = true;
          }
        }
      }
      if (hasConvex) {
        for (const poly of nearbyConvex) {
          if (!isColliderActive(poly, doorMap)) continue;
          if (poly.maxY <= feetCheckY || poly.minY >= headCheckY) continue;
          const res = pushMovementFootprintOut('convex', poly, x, y, z, movementRadius, movementHeight, vehicleYaw, vehicleMode, collisionResultScratch, footprintSampleResultScratch);
          if (res.hit) {
            x = res.x;
            z = res.z;
            lastContactNx = res.nx;
            lastContactNz = res.nz;
            if (needsSubsteppedIntegration && (res.nx !== 0 || res.nz !== 0)) {
              const vn = simVx * res.nx + simVz * res.nz;
              if (vn < 0) {
                simVx -= vn * res.nx;
                simVz -= vn * res.nz;
                projectedContact = true;
              }
            }
            anyHit = true;
          }
        }
      }
      if (!anyHit) break;
    }

    // Re-sync velocity if a tight wedge blocked displacement without a clean sliding normal.
    if (needsSubsteppedIntegration && subDt > 1e-6 && !projectedContact) {
      const displacedX = x - stepStartX;
      const displacedZ = z - stepStartZ;
      const expectedStepDist = Math.hypot(simVx * subDt, simVz * subDt);
      const actualStepDist = Math.hypot(displacedX, displacedZ);
      if (expectedStepDist > 1e-5 && actualStepDist < expectedStepDist - 1e-4) {
        simVx = displacedX / subDt;
        simVz = displacedZ / subDt;
      }
    }

    // Ground & stair/elevator vertical support snapping + gravity.
    // Slightly widen downward snap tolerance when descending at dash/vehicle speeds
    // while already grounded so steep ramps/stairs never trigger micro-bounce chatter.
    const support = sampleSupportY(x, y, z, world, baseGroundY, movementRadius, supportSampleScratch);
    const snapTolerance =
      (ridingElevatorId !== null || subGrounded || vy === 0) &&
      (vehicleMode || dashActive || isRunning)
        ? Math.max(0.08, MAX_STEP_HEIGHT_M * 0.45)
        : 0.08;
    if (y <= support.supportY + snapTolerance && vy <= 0) {
      y = support.supportY;
      vy = 0;
      ridingElevatorId = support.elevatorId;
      subGrounded = true;
      activeSurfaceProps = getSurfacePhysics(support.surface);
    } else if (support.elevatorId && ridingElevatorId === support.elevatorId) {
      y = support.supportY;
      vy = 0;
      subGrounded = true;
      activeSurfaceProps = getSurfacePhysics(support.surface);
    } else {
      vy = Math.max(TERMINAL_VELOCITY_MPS, vy - GRAVITY_MPS2 * subDt);
      y += vy * subDt;
      if (y <= support.supportY) {
        y = support.supportY;
        vy = 0;
        ridingElevatorId = support.elevatorId;
        subGrounded = true;
        activeSurfaceProps = getSurfacePhysics(support.surface);
      } else {
        ridingElevatorId = null;
        subGrounded = false;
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

  // Evaluate non-solid TriggerVolumes (omitted when world has no triggers or none active).
  let activeTriggerIds: string[] | undefined;
  if (world.triggers && world.triggers.length > 0) {
    const trigRadius = vehicleMode ? VEHICLE_COLLISION_RADIUS_M : PLAYER_RADIUS_M;
    const trigHeight = vehicleMode ? VEHICLE_COLLISION_HEIGHT_M : PLAYER_HEIGHT_M;
    const scratchIds = stepScratch.activeTriggerIds;
    scratchIds.length = 0;
    for (const t of world.triggers) {
      if (
        x + trigRadius >= t.minX &&
        x - trigRadius <= t.maxX &&
        z + trigRadius >= t.minZ &&
        z - trigRadius <= t.maxZ &&
        y + trigHeight >= t.minY &&
        y <= t.maxY
      ) {
        scratchIds.push(t.id);
      }
    }
    if (scratchIds.length > 0) {
      activeTriggerIds = scratchIds.slice();
    }
  }

  const actualVx = (x - startX) / dt;
  const actualVz = (z - startZ) / dt;
  const nextYaw = vehicleMode
    ? vehicleYaw
    : input.controlScheme === 'camera-relative'
      ? updateCharacterHeading(safeYaw, worldMove, 'camera-relative', basisYaw, dt, input.turnLambda)
      : safeYaw;

  const result: PlayerPhysicsState = {
    x,
    y,
    z,
    vx: needsSubsteppedIntegration ? simVx : actualVx,
    vy,
    vz: needsSubsteppedIntegration ? simVz : actualVz,
    yaw: nextYaw,
    pitch: safePitch,
    grounded,
    ridingElevatorId,
    speedMps: Math.hypot(actualVx, actualVz),
    isRunning: isRunning || usedDash,
    dashRemainingSec,
    dashCooldownRemainingSec,
    dashDirX: dashRemainingSec > 0 ? dashDirX : 0,
    dashDirZ: dashRemainingSec > 0 ? dashDirZ : 0,
    groundSurface: finalSupport.surface,
    groundNormalY: finalSupport.normalY,
    lastContactNormalX: lastContactNx,
    lastContactNormalZ: lastContactNz,
  };
  if (activeTriggerIds) {
    result.activeTriggerIds = activeTriggerIds;
  }
  return result;
}
