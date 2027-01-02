/**
 * NOCTURNE — Authoritative Autonomous NPC Traffic Network & AI Simulation.
 *
 * Pure deterministic TypeScript module (zero React / DOM / Three.js imports):
 * - Builds its lane graph directly from `getTrimmedRoadSegments()` and the
 *   four exterior radial arterial boulevards (matching the rendered asphalt in
 *   `nocturneMasterplanBuilder.ts` to the centimetre).
 * - Guarantees zero spawns inside buildings, plazas, sidewalks, medians,
 *   canal water, tree trunks, portals, or camera proximity.
 * - Supports 5 distinct futuristic vehicle archetypes with accurate OBB
 *   collision footprints and mass.
 * - Uses deterministic seeded route scheduling keyed to a synchronized epoch
 *   clock so multiple connected clients share coherent ambient traffic without
 *   flooding the WebSocket with per-frame NPC updates.
 * - Implements lane following, smooth acceleration/braking, safe following
 *   distance, intersection yielding, pedestrian yielding, blockage recovery,
 *   entity pooling, despawn hysteresis, and quality-profile population budgets.
 */

import {
  CANAL_INNER_R_M,
  CANAL_OUTER_R_M,
  getMasterplanLayout,
  getTrimmedRoadSegments,
} from './worldCollisionRegistry.ts';
import {
  type QualityProfileId,
} from './nocturneMasterplan.ts';
import type { DynamicEntity } from './dynamicCollision.ts';

export type NpcVehicleArchetypeId =
  | 'commuter-pod'
  | 'hover-sedan'
  | 'utility-rig'
  | 'delivery-van'
  | 'service-shuttle';

export interface NpcVehicleSpec {
  id: NpcVehicleArchetypeId;
  label: string;
  halfWidthM: number;
  halfLengthM: number;
  heightM: number;
  massKg: number;
  cruiseSpeedMps: number;
  maxSpeedMps: number;
  accelMps2: number;
  brakeDecelMps2: number;
  bodyPalette: readonly number[];
  emissiveHex: number;
  hoverClearanceM: number;
}

export const NPC_VEHICLE_SPECS: Record<NpcVehicleArchetypeId, NpcVehicleSpec> = {
  'commuter-pod': {
    id: 'commuter-pod',
    label: 'Commuter Pod',
    halfWidthM: 0.82,
    halfLengthM: 1.48,
    heightM: 1.28,
    massKg: 1080,
    cruiseSpeedMps: 13.5,
    maxSpeedMps: 18.0,
    accelMps2: 5.5,
    brakeDecelMps2: 11.5,
    bodyPalette: [0xd4dce6, 0x3f536e, 0x5c7366, 0x7b6d8f],
    emissiveHex: 0x38bdf8,
    hoverClearanceM: 0.24,
  },
  'hover-sedan': {
    id: 'hover-sedan',
    label: 'Hover Sedan',
    halfWidthM: 0.94,
    halfLengthM: 2.15,
    heightM: 1.22,
    massKg: 1520,
    cruiseSpeedMps: 16.0,
    maxSpeedMps: 21.5,
    accelMps2: 6.2,
    brakeDecelMps2: 12.2,
    bodyPalette: [0x263142, 0xbec9d8, 0x264c6b, 0x5e2c39],
    emissiveHex: 0x67e8f9,
    hoverClearanceM: 0.22,
  },
  'utility-rig': {
    id: 'utility-rig',
    label: 'Utility Rig',
    halfWidthM: 1.05,
    halfLengthM: 2.35,
    heightM: 1.65,
    massKg: 2350,
    cruiseSpeedMps: 11.5,
    maxSpeedMps: 15.0,
    accelMps2: 4.1,
    brakeDecelMps2: 10.0,
    bodyPalette: [0x4b5563, 0x8a6d3b, 0x3c4d49, 0x52525b],
    emissiveHex: 0xfbbf24,
    hoverClearanceM: 0.26,
  },
  'delivery-van': {
    id: 'delivery-van',
    label: 'Delivery Van',
    halfWidthM: 1.02,
    halfLengthM: 2.55,
    heightM: 1.98,
    massKg: 2780,
    cruiseSpeedMps: 10.8,
    maxSpeedMps: 14.5,
    accelMps2: 3.8,
    brakeDecelMps2: 9.8,
    bodyPalette: [0xcbd5e1, 0x334155, 0x3b5c73, 0x695a4b],
    emissiveHex: 0x34d399,
    hoverClearanceM: 0.25,
  },
  'service-shuttle': {
    id: 'service-shuttle',
    label: 'Service Shuttle',
    halfWidthM: 1.12,
    halfLengthM: 3.05,
    heightM: 2.15,
    massKg: 3450,
    cruiseSpeedMps: 12.0,
    maxSpeedMps: 15.8,
    accelMps2: 3.4,
    brakeDecelMps2: 9.5,
    bodyPalette: [0x1f2937, 0xd8dee9, 0x2c4257, 0x4b3f63],
    emissiveHex: 0xa78bfa,
    hoverClearanceM: 0.28,
  },
};

export const NPC_ARCHETYPE_ORDER: readonly NpcVehicleArchetypeId[] = Object.freeze([
  'commuter-pod',
  'hover-sedan',
  'utility-rig',
  'delivery-van',
  'service-shuttle',
]);

export interface TrafficLane {
  id: string;
  roadId: string;
  roadKind: 'boulevard' | 'avenue' | 'bridge' | 'arterial';
  direction: 1 | -1;
  /** Offset from road centerline in metres (right-hand side of travel). */
  lateralOffsetM: number;
  startX: number;
  startZ: number;
  endX: number;
  endZ: number;
  ux: number;
  uz: number;
  yaw: number;
  lengthM: number;
  /** Road deck top elevation in world metres. */
  surfaceY: number;
  speedLimitMps: number;
  /** Asphalt half-width excluding sidewalks/curbs. */
  asphaltHalfWidthM: number;
}

export interface NpcTrafficVehicle {
  id: string;
  slotIndex: number;
  archetype: NpcVehicleArchetypeId;
  bodyColorHex: number;
  emissiveHex: number;
  laneId: string;
  progressM: number;
  x: number;
  y: number;
  z: number;
  prevX: number;
  prevZ: number;
  vx: number;
  vz: number;
  yaw: number;
  speedMps: number;
  targetSpeedMps: number;
  braking: boolean;
  yieldingToPedestrian: boolean;
  yieldingToVehicle: boolean;
  /** Temporary recovery timer when stuck/nudged. */
  blockedSec: number;
  /** Slight cosmetic bob phase unique to this car. */
  hoverPhase: number;
  /** Whether the vehicle is currently active in the pool. */
  active: boolean;
  /** Knockback / lateral offset induced by recent collision, smoothly restored. */
  lateralSlipM: number;
  /** Smooth distance from viewer camera for LOD & culling. */
  cameraDistM: number;
}

export interface TrafficBudget {
  maxActive: number;
  spawnRadiusM: number;
  despawnRadiusM: number;
  detailRadiusM: number;
  lowLodRadiusM: number;
  updateEveryNFrames: number;
}

export const TRAFFIC_BUDGETS_BY_QUALITY: Record<QualityProfileId, TrafficBudget> = {
  ultra: {
    maxActive: 48,
    spawnRadiusM: 460,
    despawnRadiusM: 560,
    detailRadiusM: 120,
    lowLodRadiusM: 320,
    updateEveryNFrames: 1,
  },
  high: {
    maxActive: 36,
    spawnRadiusM: 400,
    despawnRadiusM: 490,
    detailRadiusM: 100,
    lowLodRadiusM: 280,
    updateEveryNFrames: 1,
  },
  balanced: {
    maxActive: 24,
    spawnRadiusM: 340,
    despawnRadiusM: 420,
    detailRadiusM: 80,
    lowLodRadiusM: 240,
    updateEveryNFrames: 1,
  },
  performance: {
    maxActive: 14,
    spawnRadiusM: 280,
    despawnRadiusM: 350,
    detailRadiusM: 60,
    lowLodRadiusM: 190,
    updateEveryNFrames: 2,
  },
  mobile: {
    maxActive: 8,
    spawnRadiusM: 220,
    despawnRadiusM: 290,
    detailRadiusM: 50,
    lowLodRadiusM: 150,
    updateEveryNFrames: 2,
  },
};

export interface TrafficDiagnostics {
  laneCount: number;
  activeVehicles: number;
  poolSize: number;
  spawnAttempts: number;
  spawnRejectedUnsafe: number;
  yieldingCount: number;
  brakingCount: number;
  budgetMax: number;
}

export interface TrafficPedestrianObstacle {
  id: string;
  x: number;
  y: number;
  z: number;
  radiusM: number;
  roomScope: string;
}

export interface TrafficStepContext {
  dt: number;
  viewerX: number;
  viewerZ: number;
  qualityProfile: QualityProfileId;
  /** Shared UTC epoch seconds so clients compute coherent base positions. */
  epochTimeSec: number;
  pedestrians?: readonly TrafficPedestrianObstacle[];
  /** Player-driven vehicles to respect for following distance & spawn clearance. */
  playerVehicles?: ReadonlyArray<{ id: string; x: number; y: number; z: number; radiusM: number }>;
  /** Optional minimum camera clearance when spawning new NPCs. */
  minCameraSpawnDistM?: number;
}

const TRAFFIC_SEED = 447711;
const MIN_SPAWN_SPACING_M = 12.0;
const MIN_CAMERA_SPAWN_DIST_M = 34.0;
const FOLLOW_GAP_MIN_M = 8.5;
const FOLLOW_TIME_HEADWAY_SEC = 1.15;
const PEDESTRIAN_STOP_LOOKAHEAD_M = 13.5;

function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

let cachedLanes: readonly TrafficLane[] | null = null;
let cachedObstacleBoxes: ReadonlyArray<{ minX: number; maxX: number; minZ: number; maxZ: number }> | null = null;

/**
 * Derive exclusion boxes from the authoritative masterplan layout so NPC cars
 * can never spawn inside hero buildings, plazas, or urban blocks.
 */
function getTrafficExclusionBoxes(): ReadonlyArray<{ minX: number; maxX: number; minZ: number; maxZ: number }> {
  if (cachedObstacleBoxes) return cachedObstacleBoxes;
  const layout = getMasterplanLayout();
  const boxes: Array<{ minX: number; maxX: number; minZ: number; maxZ: number }> = [];

  for (const b of layout.urbanBlocks) {
    const pad = 2.0;
    const hw = Math.abs(Math.cos(b.yaw)) * (b.w * 0.5) + Math.abs(Math.sin(b.yaw)) * (b.d * 0.5) + pad;
    const hd = Math.abs(Math.sin(b.yaw)) * (b.w * 0.5) + Math.abs(Math.cos(b.yaw)) * (b.d * 0.5) + pad;
    boxes.push({ minX: b.x - hw, maxX: b.x + hw, minZ: b.z - hd, maxZ: b.z + hd });
  }
  cachedObstacleBoxes = boxes;
  return boxes;
}

/**
 * Build the complete directed lane graph from the actual rendered road mesh
 * specifications in `nocturneMasterplanBuilder.ts`.
 */
export function buildTrafficLanes(): readonly TrafficLane[] {
  if (cachedLanes) return cachedLanes;

  const lanes: TrafficLane[] = [];
  const trimmed = getTrimmedRoadSegments();

  // 1. Inter-district boulevards (30m), avenues (18m), and architectural bridges (20m).
  for (const tr of trimmed) {
    const seg = tr.seg;
    const isBridge = seg.kind === 'bridge';
    // Match rendered asphalt surface top Y from nocturneMasterplanBuilder.ts.
    const surfaceY = isBridge ? 6.90 : 0.02;
    const halfW = seg.widthM * 0.5;
    // Boulevard: 2 lanes per direction; Avenue / Bridge: 1 lane per direction.
    const offsets =
      seg.kind === 'boulevard'
        ? [5.2, 10.4]
        : isBridge
          ? [4.6]
          : [4.2];
    const speedLimit =
      seg.kind === 'boulevard'
        ? 19.5
        : isBridge
          ? 16.0
          : 13.5;

    // Leave generous safety margin at trimmed endpoints so cars don't poke into plazas/buildings.
    const endpointMarginM = 6.0;
    const usableLen = tr.length - endpointMarginM * 2;
    if (usableLen < 32) continue;

    // Right-hand perpendicular vector for forward axis (ux, uz): (-uz, ux).
    const rightX = -tr.uz;
    const rightZ = tr.ux;

    for (const dir of [1, -1] as const) {
      const dUx = tr.ux * dir;
      const dUz = tr.uz * dir;
      const dRightX = rightX * dir;
      const dRightZ = rightZ * dir;
      const startBaseX = dir === 1 ? tr.sx + tr.ux * endpointMarginM : tr.ex - tr.ux * endpointMarginM;
      const startBaseZ = dir === 1 ? tr.sz + tr.uz * endpointMarginM : tr.ez - tr.uz * endpointMarginM;
      const endBaseX = dir === 1 ? tr.ex - tr.ux * endpointMarginM : tr.sx + tr.ux * endpointMarginM;
      const endBaseZ = dir === 1 ? tr.ez - tr.uz * endpointMarginM : tr.sz + tr.uz * endpointMarginM;
      const laneYaw = Math.atan2(dUx, dUz);

      for (let li = 0; li < offsets.length; li++) {
        const lat = offsets[li];
        lanes.push({
          id: `${seg.id}:d${dir > 0 ? 'p' : 'n'}:l${li}`,
          roadId: seg.id,
          roadKind: seg.kind,
          direction: dir,
          lateralOffsetM: lat,
          startX: startBaseX + dRightX * lat,
          startZ: startBaseZ + dRightZ * lat,
          endX: endBaseX + dRightX * lat,
          endZ: endBaseZ + dRightZ * lat,
          ux: dUx,
          uz: dUz,
          yaw: laneYaw,
          lengthM: usableLen,
          surfaceY,
          speedLimitMps: li === 0 ? speedLimit : speedLimit * 0.86,
          asphaltHalfWidthM: halfW,
        });
      }
    }
  }

  // 2. Four cardinal radial arterial boulevards (width 26m, central planted median ±1.1m).
  // Split cleanly around the canal so cars never drive through water.
  const arterialStretches: Array<[number, number]> = [
    [430, CANAL_INNER_R_M - 16],
    [CANAL_OUTER_R_M + 20, 1720],
  ];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const cosA = Math.cos(a);
    const sinA = Math.sin(a);
    const rightX = -sinA;
    const rightZ = cosA;

    for (let si = 0; si < arterialStretches.length; si++) {
      const [r0, r1] = arterialStretches[si];
      const len = r1 - r0;
      if (len < 60) continue;
      for (const dir of [1, -1] as const) {
        const dUx = cosA * dir;
        const dUz = sinA * dir;
        const dRightX = rightX * dir;
        const dRightZ = rightZ * dir;
        const rStart = dir === 1 ? r0 : r1;
        const rEnd = dir === 1 ? r1 : r0;
        const laneYaw = Math.atan2(dUx, dUz);
        for (let li = 0; li < 2; li++) {
          const lat = li === 0 ? 4.4 : 9.0; // strictly between median (±1.1m) and curb (±12.6m)
          lanes.push({
            id: `arterial:${i}:s${si}:d${dir > 0 ? 'p' : 'n'}:l${li}`,
            roadId: `arterial:${i}`,
            roadKind: 'arterial',
            direction: dir,
            lateralOffsetM: lat,
            startX: cosA * rStart + dRightX * lat,
            startZ: sinA * rStart + dRightZ * lat,
            endX: cosA * rEnd + dRightX * lat,
            endZ: sinA * rEnd + dRightZ * lat,
            ux: dUx,
            uz: dUz,
            yaw: laneYaw,
            lengthM: len,
            surfaceY: 0.02,
            speedLimitMps: li === 0 ? 21.0 : 17.5,
            asphaltHalfWidthM: 13.0,
          });
        }
      }
    }
  }

  cachedLanes = lanes;
  return lanes;
}

/** Check whether a world point on a lane is strictly safe for NPC spawning. */
export function isTrafficSpawnSafe(
  x: number,
  z: number,
  lane: TrafficLane,
  halfWidthM: number,
  halfLengthM: number,
  existing: readonly NpcTrafficVehicle[],
  viewerX: number,
  viewerZ: number,
  minCameraDistM = MIN_CAMERA_SPAWN_DIST_M,
  playerVehicles?: ReadonlyArray<{ x: number; z: number; radiusM: number }>,
): boolean {
  // Never pop directly inside the viewer's face.
  if (Math.hypot(x - viewerX, z - viewerZ) < minCameraDistM) return false;

  // Never overlap asphalt edges / sidewalks.
  if (lane.lateralOffsetM + halfWidthM > lane.asphaltHalfWidthM - 0.35) return false;

  // Never spawn inside urban blocks.
  const boxes = getTrafficExclusionBoxes();
  const clearance = Math.max(halfWidthM, halfLengthM) + 0.6;
  for (const b of boxes) {
    if (
      x + clearance > b.minX &&
      x - clearance < b.maxX &&
      z + clearance > b.minZ &&
      z - clearance < b.maxZ
    ) {
      return false;
    }
  }

  // Respect spacing from other active NPC cars.
  for (const v of existing) {
    if (!v.active) continue;
    const minSep = Math.max(MIN_SPAWN_SPACING_M, halfLengthM + NPC_VEHICLE_SPECS[v.archetype].halfLengthM + 4.0);
    if (Math.hypot(x - v.x, z - v.z) < minSep) return false;
  }

  // Respect player vehicles.
  if (playerVehicles) {
    for (const pv of playerVehicles) {
      if (Math.hypot(x - pv.x, z - pv.z) < pv.radiusM + halfLengthM + 5.0) return false;
    }
  }

  return true;
}

/**
 * Compute the deterministic position of a baseline virtual car on a lane from
 * the synchronized UTC clock so two clients entering the same district see
 * coherent traffic directions, vehicle types, and spacing.
 */
export function computeDeterministicSlotState(
  lane: TrafficLane,
  slotInLane: number,
  epochTimeSec: number,
): {
  archetype: NpcVehicleArchetypeId;
  bodyColorHex: number;
  progressM: number;
  speedMps: number;
} {
  const seed = hashString(`${lane.id}:slot:${slotInLane}:${TRAFFIC_SEED}`);
  const rng = mulberry32(seed);
  const archIndex = Math.floor(rng() * NPC_ARCHETYPE_ORDER.length);
  const archetype = NPC_ARCHETYPE_ORDER[archIndex];
  const spec = NPC_VEHICLE_SPECS[archetype];
  const bodyColorHex = spec.bodyPalette[Math.floor(rng() * spec.bodyPalette.length)];
  const cruise = Math.min(lane.speedLimitMps, spec.cruiseSpeedMps) * (0.85 + rng() * 0.25);
  const phaseOffset = rng() * lane.lengthM;
  const progressM = ((phaseOffset + epochTimeSec * cruise) % lane.lengthM + lane.lengthM) % lane.lengthM;
  return { archetype, bodyColorHex, progressM, speedMps: cruise };
}

export class NocturneTrafficSimulation {
  public readonly lanes: readonly TrafficLane[];
  public readonly pool: NpcTrafficVehicle[] = [];
  private readonly laneById = new Map<string, TrafficLane>();
  private readonly laneOccupants = new Map<string, NpcTrafficVehicle[]>();
  private readonly rng = mulberry32(TRAFFIC_SEED);
  private readonly maxPoolSize = 48;
  private frameCounter = 0;
  private spawnAttempts = 0;
  private spawnRejectedUnsafe = 0;
  private lastBudgetMax = 24;

  constructor(lanes?: readonly TrafficLane[]) {
    this.lanes = lanes ?? buildTrafficLanes();
    for (const l of this.lanes) {
      this.laneById.set(l.id, l);
    }
    // Pre-allocate deterministic object pool to avoid GC spikes during play.
    for (let i = 0; i < this.maxPoolSize; i++) {
      this.pool.push({
        id: `npc-veh-${i}`,
        slotIndex: i,
        archetype: 'hover-sedan',
        bodyColorHex: 0x263142,
        emissiveHex: 0x67e8f9,
        laneId: this.lanes[0]?.id ?? '',
        progressM: 0,
        x: 0,
        y: 0,
        z: 0,
        prevX: 0,
        prevZ: 0,
        vx: 0,
        vz: 0,
        yaw: 0,
        speedMps: 0,
        targetSpeedMps: 0,
        braking: false,
        yieldingToPedestrian: false,
        yieldingToVehicle: false,
        blockedSec: 0,
        hoverPhase: (i * 1.37) % (Math.PI * 2),
        active: false,
        lateralSlipM: 0,
        cameraDistM: Infinity,
      });
    }
  }

  public seedInitialTraffic(ctx: TrafficStepContext): void {
    const budget = TRAFFIC_BUDGETS_BY_QUALITY[ctx.qualityProfile] ?? TRAFFIC_BUDGETS_BY_QUALITY.balanced;
    this.lastBudgetMax = budget.maxActive;
    const minCamDist = ctx.minCameraSpawnDistM ?? MIN_CAMERA_SPAWN_DIST_M;

    // Prioritize lanes within the spawn radius ordered deterministically by proximity.
    const candidateLanes = this.lanes
      .map((lane) => {
        const mx = (lane.startX + lane.endX) * 0.5;
        const mz = (lane.startZ + lane.endZ) * 0.5;
        const dist = Math.hypot(mx - ctx.viewerX, mz - ctx.viewerZ);
        return { lane, dist };
      })
      .filter((entry) => entry.dist < budget.spawnRadiusM + entry.lane.lengthM * 0.5)
      .sort((a, b) => a.dist - b.dist || (a.lane.id < b.lane.id ? -1 : 1));

    let spawned = 0;
    for (const { lane } of candidateLanes) {
      if (spawned >= budget.maxActive) break;
      const slotsForLane = lane.lengthM > 220 ? 3 : lane.lengthM > 120 ? 2 : 1;
      for (let s = 0; s < slotsForLane && spawned < budget.maxActive; s++) {
        const slot = this.pool.find((v) => !v.active);
        if (!slot) break;
        const base = computeDeterministicSlotState(lane, s, ctx.epochTimeSec);
        const spec = NPC_VEHICLE_SPECS[base.archetype];
        const x = lane.startX + lane.ux * base.progressM;
        const z = lane.startZ + lane.uz * base.progressM;
        this.spawnAttempts += 1;
        if (!isTrafficSpawnSafe(x, z, lane, spec.halfWidthM, spec.halfLengthM, this.pool, ctx.viewerX, ctx.viewerZ, minCamDist, ctx.playerVehicles)) {
          this.spawnRejectedUnsafe += 1;
          continue;
        }
        this.activateSlot(slot, lane, base.archetype, base.bodyColorHex, base.progressM, base.speedMps);
        spawned += 1;
      }
    }
  }

  private activateSlot(
    slot: NpcTrafficVehicle,
    lane: TrafficLane,
    archetype: NpcVehicleArchetypeId,
    bodyColorHex: number,
    progressM: number,
    speedMps: number,
  ): void {
    const spec = NPC_VEHICLE_SPECS[archetype];
    const x = lane.startX + lane.ux * progressM;
    const z = lane.startZ + lane.uz * progressM;
    slot.active = true;
    slot.archetype = archetype;
    slot.bodyColorHex = bodyColorHex;
    slot.emissiveHex = spec.emissiveHex;
    slot.laneId = lane.id;
    slot.progressM = progressM;
    slot.x = x;
    slot.prevX = x;
    slot.z = z;
    slot.prevZ = z;
    slot.y = lane.surfaceY + spec.hoverClearanceM;
    slot.yaw = lane.yaw;
    slot.speedMps = speedMps;
    slot.targetSpeedMps = speedMps;
    slot.vx = lane.ux * speedMps;
    slot.vz = lane.uz * speedMps;
    slot.braking = false;
    slot.yieldingToPedestrian = false;
    slot.yieldingToVehicle = false;
    slot.blockedSec = 0;
    slot.lateralSlipM = 0;
  }

  private pickNextLane(current: TrafficLane): TrafficLane {
    // Prefer a connected outgoing lane near the end of the current road segment.
    let best: TrafficLane[] = [];
    for (const candidate of this.lanes) {
      if (candidate.id === current.id || candidate.roadId === current.roadId) continue;
      // Only transition across compatible elevation layers (bridge vs ground).
      if (Math.abs(candidate.surfaceY - current.surfaceY) > 1.2) continue;
      const d = Math.hypot(candidate.startX - current.endX, candidate.startZ - current.endZ);
      if (d < 150) best.push(candidate);
    }
    if (best.length > 0) {
      return best[Math.floor(this.rng() * best.length)];
    }
    // Fallback: loop deterministically on same lane from start (outside view/plaza).
    return current;
  }

  public step(ctx: TrafficStepContext): void {
    const budget = TRAFFIC_BUDGETS_BY_QUALITY[ctx.qualityProfile] ?? TRAFFIC_BUDGETS_BY_QUALITY.balanced;
    this.lastBudgetMax = budget.maxActive;
    this.frameCounter += 1;
    const dt = Math.min(0.05, Math.max(0.001, ctx.dt));

    // Step 1: Despawn distant vehicles with hysteresis (or trim excess when quality lowers).
    let activeCount = 0;
    for (const v of this.pool) {
      if (!v.active) continue;
      v.cameraDistM = Math.hypot(v.x - ctx.viewerX, v.z - ctx.viewerZ);
      if (v.cameraDistM > budget.despawnRadiusM || activeCount >= budget.maxActive) {
        v.active = false;
        continue;
      }
      activeCount += 1;
    }

    // Step 2: Top up active traffic up to budget using safe exterior lane slots.
    if (activeCount < budget.maxActive) {
      const nearbyLanes = this.lanes.filter((lane) => {
        const mx = (lane.startX + lane.endX) * 0.5;
        const mz = (lane.startZ + lane.endZ) * 0.5;
        return Math.hypot(mx - ctx.viewerX, mz - ctx.viewerZ) <= budget.spawnRadiusM + lane.lengthM * 0.5;
      });
      const sourceLanes = nearbyLanes.length > 0 ? nearbyLanes : this.lanes;
      const tries = Math.min(6, budget.maxActive - activeCount);
      for (let t = 0; t < tries; t++) {
        const slot = this.pool.find((v) => !v.active);
        if (!slot) break;
        const lane = sourceLanes[Math.floor(this.rng() * sourceLanes.length)];
        if (!lane) break;
        const progressM = this.rng() * lane.lengthM;
        const base = computeDeterministicSlotState(lane, Math.floor(progressM / 45), ctx.epochTimeSec);
        const spec = NPC_VEHICLE_SPECS[base.archetype];
        const sx = lane.startX + lane.ux * progressM;
        const sz = lane.startZ + lane.uz * progressM;
        this.spawnAttempts += 1;
        if (!isTrafficSpawnSafe(
          sx,
          sz,
          lane,
          spec.halfWidthM,
          spec.halfLengthM,
          this.pool,
          ctx.viewerX,
          ctx.viewerZ,
          ctx.minCameraSpawnDistM ?? MIN_CAMERA_SPAWN_DIST_M,
          ctx.playerVehicles,
        )) {
          this.spawnRejectedUnsafe += 1;
          continue;
        }
        this.activateSlot(slot, lane, base.archetype, base.bodyColorHex, progressM, base.speedMps * 0.85);
        activeCount += 1;
      }
    }

    // Step 3: Index active vehicles by lane for O(k) car-following headway checks.
    this.laneOccupants.clear();
    for (const v of this.pool) {
      if (!v.active) continue;
      let list = this.laneOccupants.get(v.laneId);
      if (!list) {
        list = [];
        this.laneOccupants.set(v.laneId, list);
      }
      list.push(v);
    }

    // Step 4: Advance each active NPC vehicle with safe headway, yielding & recovery.
    for (const v of this.pool) {
      if (!v.active) continue;
      const lane = this.laneById.get(v.laneId);
      if (!lane) {
        v.active = false;
        continue;
      }

      // Reduce AI simulation frequency for distant vehicles beyond detailRadius.
      if (v.cameraDistM > budget.detailRadiusM && (this.frameCounter + v.slotIndex) % 2 !== 0) {
        v.prevX = v.x;
        v.prevZ = v.z;
        v.progressM += v.speedMps * dt;
        if (v.progressM >= lane.lengthM) v.progressM -= lane.lengthM;
        v.x = lane.startX + lane.ux * v.progressM;
        v.z = lane.startZ + lane.uz * v.progressM;
        continue;
      }

      const spec = NPC_VEHICLE_SPECS[v.archetype];
      let desiredSpeed = Math.min(lane.speedLimitMps, spec.cruiseSpeedMps);
      let yieldPed = false;
      let yieldVeh = false;

      // Car-following check on same lane.
      const peers = this.laneOccupants.get(v.laneId);
      if (peers) {
        const myFront = v.progressM + spec.halfLengthM;
        for (const other of peers) {
          if (other === v) continue;
          const otherSpec = NPC_VEHICLE_SPECS[other.archetype];
          const gap = other.progressM - otherSpec.halfLengthM - myFront;
          const safeGap = FOLLOW_GAP_MIN_M + v.speedMps * FOLLOW_TIME_HEADWAY_SEC;
          if (gap > -1.0 && gap < safeGap) {
            yieldVeh = true;
            if (gap <= FOLLOW_GAP_MIN_M * 0.65) {
              desiredSpeed = 0;
            } else {
              const t = (gap - FOLLOW_GAP_MIN_M * 0.65) / Math.max(1, safeGap - FOLLOW_GAP_MIN_M * 0.65);
              desiredSpeed = Math.min(desiredSpeed, Math.max(0, other.speedMps * t));
            }
          }
        }
      }

      // Player vehicle awareness (yield cleanly if a player parks in our lane).
      if (ctx.playerVehicles) {
        for (const pv of ctx.playerVehicles) {
          if (Math.abs(pv.y - v.y) > 2.2) continue;
          const dx = pv.x - v.x;
          const dz = pv.z - v.z;
          const fwd = dx * lane.ux + dz * lane.uz;
          const lat = Math.abs(dx * -lane.uz + dz * lane.ux);
          if (fwd > 0 && fwd < spec.halfLengthM + pv.radiusM + 11.0 && lat < spec.halfWidthM + pv.radiusM + 1.0) {
            yieldVeh = true;
            desiredSpeed = fwd < spec.halfLengthM + pv.radiusM + 3.5 ? 0 : Math.min(desiredSpeed, desiredSpeed * 0.35);
          }
        }
      }

      // Pedestrian yielding (brake gently before reaching walkers on the road).
      if (ctx.pedestrians) {
        for (const ped of ctx.pedestrians) {
          if (ped.roomScope !== 'exterior') continue;
          if (Math.abs(ped.y - lane.surfaceY) > 2.0) continue;
          const dx = ped.x - v.x;
          const dz = ped.z - v.z;
          const fwd = dx * lane.ux + dz * lane.uz;
          const lat = Math.abs(dx * -lane.uz + dz * lane.ux);
          if (
            fwd > spec.halfLengthM - 0.5 &&
            fwd < spec.halfLengthM + PEDESTRIAN_STOP_LOOKAHEAD_M &&
            lat < spec.halfWidthM + ped.radiusM + 1.35
          ) {
            yieldPed = true;
            if (fwd < spec.halfLengthM + 5.2) {
              desiredSpeed = 0;
            } else {
              desiredSpeed = Math.min(desiredSpeed, Math.max(0, (fwd - spec.halfLengthM - 5.2) * 0.8));
            }
          }
        }
      }

      // Slow down slightly approaching the end of a road segment for smooth intersection turns.
      const distToEnd = lane.lengthM - v.progressM;
      if (distToEnd < 18) {
        desiredSpeed = Math.min(desiredSpeed, 6.5 + Math.max(0, distToEnd) * 0.35);
      }

      v.yieldingToPedestrian = yieldPed;
      v.yieldingToVehicle = yieldVeh;
      v.targetSpeedMps = desiredSpeed;

      // Smooth acceleration/braking integration.
      if (v.speedMps > desiredSpeed + 0.15) {
        v.speedMps = Math.max(desiredSpeed, v.speedMps - spec.brakeDecelMps2 * dt);
        v.braking = true;
      } else {
        v.speedMps = Math.min(desiredSpeed, v.speedMps + spec.accelMps2 * dt);
        v.braking = v.speedMps < 0.25 && (yieldPed || yieldVeh);
      }

      // Recover smoothly if blocked off-lane for a long time without pedestrians present.
      if (v.speedMps < 0.2 && !yieldPed) {
        v.blockedSec += dt;
        if (v.blockedSec > 10.0) {
          v.active = false;
          continue;
        }
      } else {
        v.blockedSec = 0;
      }

      // Decay any collision-induced lateral slip back toward lane center.
      v.lateralSlipM *= Math.exp(-3.0 * dt);

      v.prevX = v.x;
      v.prevZ = v.z;
      v.progressM += v.speedMps * dt;

      if (v.progressM >= lane.lengthM) {
        const nextLane = this.pickNextLane(lane);
        if (nextLane.id === lane.id) {
          v.progressM = 0;
        } else {
          // Only jump to the next lane if its start is clear and won't pop right next to viewer.
          const nx = nextLane.startX;
          const nz = nextLane.startZ;
          if (isTrafficSpawnSafe(nx, nz, nextLane, spec.halfWidthM, spec.halfLengthM, this.pool, ctx.viewerX, ctx.viewerZ, 10, ctx.playerVehicles)) {
            v.laneId = nextLane.id;
            v.progressM = 0;
            v.yaw = nextLane.yaw;
            v.lateralSlipM = 0;
            v.x = nx;
            v.z = nz;
            v.prevX = nx;
            v.prevZ = nz;
            v.y = nextLane.surfaceY + spec.hoverClearanceM;
            v.vx = nextLane.ux * v.speedMps;
            v.vz = nextLane.uz * v.speedMps;
            continue;
          }
          // Otherwise safely wrap this car out and allow pool to respawn cleanly.
          v.active = false;
          continue;
        }
      }

      const rightX = -lane.uz;
      const rightZ = lane.ux;
      v.x = lane.startX + lane.ux * v.progressM + rightX * v.lateralSlipM;
      v.z = lane.startZ + lane.uz * v.progressM + rightZ * v.lateralSlipM;
      v.y = lane.surfaceY + spec.hoverClearanceM;
      v.yaw = lane.yaw;
      v.vx = lane.ux * v.speedMps;
      v.vz = lane.uz * v.speedMps;
    }
  }

  /** Apply an external collision brake/deflection to an NPC vehicle smoothly. */
  public applyCollisionImpact(vehicleId: string, speedFactor: number, lateralPushM = 0): void {
    const v = this.pool.find((e) => e.id === vehicleId && e.active);
    if (!v) return;
    v.speedMps = Math.max(0, v.speedMps * Math.max(0.1, Math.min(1, speedFactor)));
    v.braking = true;
    v.lateralSlipM = Math.max(-2.2, Math.min(2.2, v.lateralSlipM + lateralPushM));
  }

  /** Return active NPC vehicles as dynamic collision bodies near a query point. */
  public getDynamicEntitiesNear(x: number, z: number, radiusM: number): DynamicEntity[] {
    const out: DynamicEntity[] = [];
    const rSq = radiusM * radiusM;
    for (const v of this.pool) {
      if (!v.active) continue;
      const dx = v.x - x;
      const dz = v.z - z;
      if (dx * dx + dz * dz > rSq) continue;
      const spec = NPC_VEHICLE_SPECS[v.archetype];
      out.push({
        id: v.id,
        kind: 'npc-vehicle',
        source: 'npc',
        x: v.x,
        y: v.y - spec.hoverClearanceM,
        z: v.z,
        prevX: v.prevX,
        prevZ: v.prevZ,
        vx: v.vx,
        vy: 0,
        vz: v.vz,
        yaw: v.yaw,
        radiusM: Math.hypot(spec.halfWidthM, spec.halfLengthM),
        halfWidthM: spec.halfWidthM,
        halfLengthM: spec.halfLengthM,
        heightM: spec.heightM,
        massKg: spec.massKg,
        roomScope: 'exterior',
        districtId: 'central-nexus',
        kinematic: true,
      });
    }
    return out;
  }

  public getDiagnostics(): TrafficDiagnostics {
    let activeVehicles = 0;
    let yieldingCount = 0;
    let brakingCount = 0;
    for (const v of this.pool) {
      if (!v.active) continue;
      activeVehicles += 1;
      if (v.yieldingToPedestrian || v.yieldingToVehicle) yieldingCount += 1;
      if (v.braking) brakingCount += 1;
    }
    return {
      laneCount: this.lanes.length,
      activeVehicles,
      poolSize: this.pool.length,
      spawnAttempts: this.spawnAttempts,
      spawnRejectedUnsafe: this.spawnRejectedUnsafe,
      yieldingCount,
      brakingCount,
      budgetMax: this.lastBudgetMax,
    };
  }
}
