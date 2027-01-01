/**
 * NOCTURNE — Unified Physical Transportation Network Specification & Simulation.
 *
 * Pure TypeScript module (zero Three.js / DOM / Node imports) driving:
 * - 9 Monumental District Maglev Stations (platform elevation Y = 6.2 m)
 * - 2 High-Speed Maglev Lines (Core Loop + Horizon Spur) on elevated viaducts
 * - Live articulated Maglev trains with deceleration, station dwell & doors
 * - Personal Rapid-Transit (PRT) Pod network connecting plazas directly
 * - 3 Walkable Glass Skybridges with escalators from plaza level
 * - 1 Covered Twin-Lane Moving Walkway Travelator (Central Nexus <-> Task Court)
 * - 1 Illuminated Underground Transit Tunnel (Central Nexus <-> Archive, Y = -4.2 m)
 * - Physical Station Wall Terminals for diegetic destination selection
 *
 * Single source of truth: the exact coordinates here build both the rendered
 * Three.js structures and the physics colliders / interactables.
 */

import type { MasterplanDistrictId } from './nocturneMasterplan';
import {
  queryPhysicsWorldSolids,
  type AABBCollider,
  type MovingWalkwayVolume,
  type PhysicsWorld,
  type StairVolume,
  type UndergroundVolume,
} from './nocturnePhysics';
import {
  PRT_POD_HALF_LENGTH_M,
  PRT_POD_HALF_WIDTH_M,
  PRT_POD_HEIGHT_M,
  PRT_POD_MASS_KG,
  createPrtPodEntity,
  type DynamicEntity,
} from './dynamicCollision';
import type { WorldBuildingInteractable } from './nocturneBuildingSpecs';
import { appendTransitStructureColliders } from './worldCollisionRegistry';

export const MAGLEV_PLATFORM_Y = 6.2;
export const MAGLEV_TRACK_OFFSET_X = 7.4;
export const MAGLEV_TRAIN_CRUISE_MPS = 42;
export const MAGLEV_DWELL_SEC = 5.5;
export const POD_CRUISE_MPS = 20;
export const UNDERGROUND_FLOOR_Y = -4.2;
export const UNDERGROUND_CEILING_Y = -0.3;

/** Authoritative PRT pod physical envelope derived directly from rendered geometry. */
export const PRT_POD_DIMENSIONS = {
  halfWidthM: PRT_POD_HALF_WIDTH_M,
  halfLengthM: PRT_POD_HALF_LENGTH_M,
  heightM: PRT_POD_HEIGHT_M,
  widthM: PRT_POD_HALF_WIDTH_M * 2,
  lengthM: PRT_POD_HALF_LENGTH_M * 2,
  massKg: PRT_POD_MASS_KG,
} as const;

export const PRT_POD_ACCEL_MPS2 = 8.5;
export const PRT_POD_COMFORT_BRAKE_MPS2 = 12.0;
export const PRT_POD_EMERGENCY_BRAKE_MPS2 = 22.0;
export const PRT_POD_MIN_STOP_GAP_M = 2.6;
export const PRT_POD_FOLLOW_TIME_HEADWAY_SEC = 0.85;
export const PRT_POD_RESUME_HOLD_SEC = 0.45;
export const PRT_POD_LATERAL_CORRIDOR_MARGIN_M = 0.45;

export type MaglevLineId = 'core-loop' | 'horizon-spur';

export type StationRoofStyle =
  | 'vault-arch'
  | 'cantilever-fin'
  | 'stepped-pergola'
  | 'bronze-colonnade'
  | 'horizon-wing'
  | 'timber-canopy'
  | 'aero-shell'
  | 'monolith-portal'
  | 'glass-gable';

export interface MaglevStationSpec {
  id: string;
  districtId: MasterplanDistrictId;
  name: string;
  shortName: string;
  code: string;
  /** Center of station platform deck in world XZ */
  x: number;
  z: number;
  /** Orientation of platform/track axis */
  axis: 'x' | 'z';
  /** Platform deck footprint dimensions */
  lengthM: number;
  widthM: number;
  /** Side of platform where escalators descend to ground plaza (+1 or -1 perpendicular to axis) */
  accessSide: 1 | -1;
  accentHex: number;
  accentKey: 'violet' | 'cyan' | 'amber' | 'white';
  roofStyle: StationRoofStyle;
  lines: MaglevLineId[];
  /** Valid arrival spawn on the elevated platform facing outward toward district */
  platformSpawn: { x: number; y: number; z: number; yaw: number };
}

export interface MaglevLineSpec {
  id: MaglevLineId;
  name: string;
  colorHex: number;
  accentKey: 'violet' | 'cyan';
  closed: boolean;
  /** Ordered sequence of station IDs visited by the line */
  stationIds: string[];
  /** Full world-space polyline waypoints passing directly through every station track */
  trackPoints: Array<{ x: number; y: number; z: number }>;
}

export interface MaglevTrainState {
  id: string;
  lineId: MaglevLineId;
  /** Distance traveled along track polyline (0..totalLength) */
  distanceM: number;
  speedMps: number;
  direction: 1 | -1;
  stoppedAtStationId: string | null;
  dwellTimerSec: number;
  doorProgress: number; // 0 closed, 1 open
  nextStationId: string;
  etaSec: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface PrtPodStopSpec {
  id: string;
  districtId: MasterplanDistrictId;
  stationId: string;
  label: string;
  x: number;
  z: number;
  /** Facing angle of shelter open side */
  yaw: number;
  connectedStopIds: string[];
}

export interface PrtPodRouteSpec {
  id: string;
  fromStopId: string;
  toStopId: string;
  colorHex: number;
  waypoints: Array<{ x: number; y: number; z: number }>;
}

export type PrtPodObstacleKind = 'none' | 'pedestrian' | 'vehicle' | 'pod' | 'world' | 'station';

export interface PrtPodObstacle {
  id: string;
  x: number;
  y: number;
  z: number;
  radiusM: number;
  halfWidthM?: number;
  halfLengthM?: number;
  heightM?: number;
  roomScope?: string;
}

export interface PrtPodStepContext {
  pedestrians?: readonly PrtPodObstacle[];
  vehicles?: readonly PrtPodObstacle[];
  world?: PhysicsWorld;
  /** Optional per-simulation reusable scratch storage (auto-created per pod array if omitted). */
  scratch?: PrtPodSimulationScratch;
}

export interface PrtPodPerfSnapshot {
  simulatedPods: number;
  totalFixedStepUpdates: number;
  dynamicCandidatesBeforeBroadphase: number;
  dynamicCandidatesAfterBroadphase: number;
  pedestrianNarrowphaseChecks: number;
  vehicleNarrowphaseChecks: number;
  podToPodChecks: number;
  staticQueryCount: number;
  staticCandidatesReturned: number;
  obstacleContacts: number;
  lastStepMs: number;
  avgStepMs: number;
  maxStepMs: number;
}

export interface PrtPodDiagnosticEntry {
  id: string;
  routeId: string;
  distanceM: number;
  direction: 1 | -1;
  position: { x: number; y: number; z: number };
  velocity: { vx: number; vz: number; speedMps: number };
  yaw: number;
  braking: boolean;
  stoppedByObstacle: boolean;
  blockedByKind: PrtPodObstacleKind;
  blockedById: string | null;
  collisionCount: number;
  dimensions: { widthM: number; lengthM: number; heightM: number };
  interpolatedFrom: { x: number; y: number; z: number; yaw: number };
}

export interface PrtPodDiagnostics {
  activeCount: number;
  movingCount: number;
  brakingCount: number;
  stoppedCount: number;
  collisionCount: number;
  simulationHz: number;
  renderSyncHz: number;
  interpolationEnabled: boolean;
  lastInterpolationAlpha: number;
  nearbyCollisionEntities: string[];
  perf: PrtPodPerfSnapshot;
  blockedPods: Array<{
    id: string;
    routeId: string;
    speedMps: number;
    blockedByKind: PrtPodObstacleKind;
    blockedById: string | null;
    collisionCount: number;
  }>;
  pods: PrtPodDiagnosticEntry[];
}

export interface PrtPodState {
  id: string;
  routeId: string;
  distanceM: number;
  direction: 1 | -1;
  speedMps: number;
  dwellTimerSec: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  vx?: number;
  vz?: number;
  prevX?: number;
  prevY?: number;
  prevZ?: number;
  prevYaw?: number;
  targetSpeedMps?: number;
  braking?: boolean;
  stoppedByObstacle?: boolean;
  blockedByKind?: PrtPodObstacleKind;
  blockedById?: string | null;
  collisionCount?: number;
  blockedSec?: number;
  clearHoldSec?: number;
  lateralOffsetM?: number;
  lastImpactBrakeFactor?: number;
}

export interface SkybridgeSpec {
  id: string;
  label: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  elevationY: number;
  axis: 'x' | 'z';
  accentKey: 'violet' | 'cyan' | 'amber' | 'white';
}

export interface MovingWalkwaySpec {
  id: string;
  label: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  elevationY: number;
  /** Assisted velocity vector in m/s */
  vx: number;
  vz: number;
}

export interface UndergroundSegmentSpec {
  id: string;
  label: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  floorY: number;
  ceilingY: number;
}

export interface EscalatorSpec {
  id: string;
  label: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  axis: 'x' | 'z';
  startY: number;
  endY: number;
  /** Optional travel-assist velocity along escalator axis */
  assistSpeedMps: number;
}

export interface ActiveTransitJourney {
  mode: 'maglev' | 'pod';
  lineName: string;
  fromStationId: string;
  fromName: string;
  toStationId: string;
  toName: string;
  waypoints: Array<{ x: number; y: number; z: number }>;
  totalLengthM: number;
  elapsedSec: number;
  durationSec: number;
  cabinHeightOffsetM: number;
}

export const MAGLEV_STATIONS: readonly MaglevStationSpec[] = [
  {
    id: 'st-central-nexus',
    districtId: 'central-nexus',
    name: 'Central Nexus Station',
    shortName: 'Central Nexus',
    code: 'M1',
    x: 78,
    z: 0,
    axis: 'z',
    lengthM: 46,
    widthM: 12,
    accessSide: -1,
    accentHex: 0xa78bfa,
    accentKey: 'violet',
    roofStyle: 'vault-arch',
    lines: ['core-loop', 'horizon-spur'],
    platformSpawn: { x: 74, y: MAGLEV_PLATFORM_Y, z: 0, yaw: Math.PI },
  },
  {
    id: 'st-project-district',
    districtId: 'project-district',
    name: 'Project District Station',
    shortName: 'Project District',
    code: 'M2',
    x: 290,
    z: -108,
    axis: 'x',
    lengthM: 44,
    widthM: 12,
    accessSide: 1,
    accentHex: 0x38bdf8,
    accentKey: 'cyan',
    roofStyle: 'cantilever-fin',
    lines: ['core-loop', 'horizon-spur'],
    platformSpawn: { x: 290, y: MAGLEV_PLATFORM_Y, z: -104, yaw: Math.PI * 0.5 },
  },
  {
    id: 'st-exchange',
    districtId: 'exchange',
    name: 'Exchange Reserve Station',
    shortName: 'Exchange',
    code: 'M3',
    x: 625,
    z: -152,
    axis: 'x',
    lengthM: 40,
    widthM: 12,
    accessSide: 1,
    accentHex: 0xf59e0b,
    accentKey: 'amber',
    roofStyle: 'monolith-portal',
    lines: ['core-loop'],
    platformSpawn: { x: 625, y: MAGLEV_PLATFORM_Y, z: -148, yaw: Math.PI * 0.5 },
  },
  {
    id: 'st-frontier',
    districtId: 'frontier',
    name: 'Frontier Arena Station',
    shortName: 'Frontier',
    code: 'M4',
    x: 670,
    z: 394,
    axis: 'x',
    lengthM: 44,
    widthM: 12,
    accessSide: -1,
    accentHex: 0x38bdf8,
    accentKey: 'cyan',
    roofStyle: 'aero-shell',
    lines: ['core-loop'],
    platformSpawn: { x: 670, y: MAGLEV_PLATFORM_Y, z: 390, yaw: -Math.PI * 0.5 },
  },
  {
    id: 'st-task-court',
    districtId: 'task-court',
    name: 'Task Court Station',
    shortName: 'Task Court',
    code: 'M5',
    x: 10,
    z: 384,
    axis: 'x',
    lengthM: 42,
    widthM: 12,
    accessSide: -1,
    accentHex: 0xa78bfa,
    accentKey: 'violet',
    roofStyle: 'stepped-pergola',
    lines: ['core-loop'],
    platformSpawn: { x: 10, y: MAGLEV_PLATFORM_Y, z: 380, yaw: -Math.PI * 0.5 },
  },
  {
    id: 'st-commons',
    districtId: 'commons',
    name: 'Commons House Station',
    shortName: 'Commons',
    code: 'M6',
    x: -320,
    z: 382,
    axis: 'x',
    lengthM: 40,
    widthM: 12,
    accessSide: -1,
    accentHex: 0xf59e0b,
    accentKey: 'amber',
    roofStyle: 'timber-canopy',
    lines: ['core-loop'],
    platformSpawn: { x: -320, y: MAGLEV_PLATFORM_Y, z: 378, yaw: Math.PI * 0.5 },
  },
  {
    id: 'st-archive',
    districtId: 'archive',
    name: 'Archive Library Station',
    shortName: 'Archive',
    code: 'M7',
    x: -402,
    z: -70,
    axis: 'z',
    lengthM: 42,
    widthM: 12,
    accessSide: 1,
    accentHex: 0xf59e0b,
    accentKey: 'amber',
    roofStyle: 'bronze-colonnade',
    lines: ['core-loop'],
    platformSpawn: { x: -398, y: MAGLEV_PLATFORM_Y, z: -70, yaw: 0 },
  },
  {
    id: 'st-observatory',
    districtId: 'observatory',
    name: 'Observatory Horizon Station',
    shortName: 'Observatory',
    code: 'H1',
    x: -72,
    z: -555,
    axis: 'z',
    lengthM: 40,
    widthM: 12,
    accessSide: 1,
    accentHex: 0x60a5fa,
    accentKey: 'white',
    roofStyle: 'horizon-wing',
    lines: ['horizon-spur'],
    platformSpawn: { x: -68, y: MAGLEV_PLATFORM_Y, z: -555, yaw: 0 },
  },
  {
    id: 'st-the-academy',
    districtId: 'the-academy',
    name: 'Academy University Station',
    shortName: 'The Academy',
    code: 'H2',
    x: 320,
    z: -610,
    axis: 'x',
    lengthM: 44,
    widthM: 12,
    accessSide: 1,
    accentHex: 0x60a5fa,
    accentKey: 'white',
    roofStyle: 'glass-gable',
    lines: ['horizon-spur'],
    platformSpawn: { x: 320, y: MAGLEV_PLATFORM_Y, z: -606, yaw: -Math.PI * 0.5 },
  },
];

export function getStationById(id: string): MaglevStationSpec | undefined {
  return MAGLEV_STATIONS.find((s) => s.id === id);
}

export function getStationByDistrict(districtId: MasterplanDistrictId): MaglevStationSpec {
  return MAGLEV_STATIONS.find((s) => s.districtId === districtId) ?? MAGLEV_STATIONS[0];
}

function getStationTrackPoint(st: MaglevStationSpec): { x: number; y: number; z: number } {
  const offset = -st.accessSide * MAGLEV_TRACK_OFFSET_X;
  return {
    x: st.axis === 'z' ? st.x + offset : st.x,
    y: MAGLEV_PLATFORM_Y + 0.1,
    z: st.axis === 'x' ? st.z + offset : st.z,
  };
}

function buildCoreLoopWaypoints(): Array<{ x: number; y: number; z: number }> {
  const y = MAGLEV_PLATFORM_Y + 0.1;
  const cn = getStationTrackPoint(getStationById('st-central-nexus')!);
  const pd = getStationTrackPoint(getStationById('st-project-district')!);
  const ex = getStationTrackPoint(getStationById('st-exchange')!);
  const fr = getStationTrackPoint(getStationById('st-frontier')!);
  const tc = getStationTrackPoint(getStationById('st-task-court')!);
  const cm = getStationTrackPoint(getStationById('st-commons')!);
  const ar = getStationTrackPoint(getStationById('st-archive')!);

  return [
    cn,
    { x: cn.x, y, z: -115 },
    { x: 165, y, z: -145 },
    pd,
    { x: 470, y, z: -158 },
    ex,
    { x: 760, y, z: -150 },
    { x: 780, y, z: 130 },
    { x: 770, y, z: 396 },
    fr,
    { x: 380, y, z: 404 },
    tc,
    cm,
    { x: -415, y, z: 375 },
    { x: -425, y, z: 135 },
    ar,
    { x: -390, y, z: -205 },
    { x: -135, y, z: -210 },
    { x: 85, y, z: -185 },
    cn,
  ];
}

function buildHorizonSpurWaypoints(): Array<{ x: number; y: number; z: number }> {
  const y = MAGLEV_PLATFORM_Y + 0.1;
  const cn = getStationTrackPoint(getStationById('st-central-nexus')!);
  const ob = getStationTrackPoint(getStationById('st-observatory')!);
  const ac = getStationTrackPoint(getStationById('st-the-academy')!);
  const pd = getStationTrackPoint(getStationById('st-project-district')!);

  return [
    cn,
    { x: 85, y, z: -180 },
    { x: 82, y, z: -365 },
    { x: -79, y, z: -420 },
    ob,
    { x: -79, y, z: -618 },
    { x: 110, y, z: -626 },
    ac,
    { x: 448, y, z: -612 },
    { x: 465, y, z: -340 },
    { x: 395, y, z: -115 },
    pd,
  ];
}

export const MAGLEV_LINES: readonly MaglevLineSpec[] = [
  {
    id: 'core-loop',
    name: 'Core Ring Express',
    colorHex: 0xa78bfa,
    accentKey: 'violet',
    closed: true,
    stationIds: [
      'st-central-nexus',
      'st-project-district',
      'st-exchange',
      'st-frontier',
      'st-task-court',
      'st-commons',
      'st-archive',
    ],
    trackPoints: buildCoreLoopWaypoints(),
  },
  {
    id: 'horizon-spur',
    name: 'Horizon North Line',
    colorHex: 0x38bdf8,
    accentKey: 'cyan',
    closed: false,
    stationIds: [
      'st-central-nexus',
      'st-observatory',
      'st-the-academy',
      'st-project-district',
    ],
    trackPoints: buildHorizonSpurWaypoints(),
  },
];

export function getPolylineLength(points: Array<{ x: number; y: number; z: number }>): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(
      points[i].x - points[i - 1].x,
      points[i].y - points[i - 1].y,
      points[i].z - points[i - 1].z,
    );
  }
  return total;
}

export function samplePolyline(
  points: Array<{ x: number; y: number; z: number }>,
  distanceM: number,
): { x: number; y: number; z: number; yaw: number; totalLengthM: number } {
  const totalLengthM = getPolylineLength(points);
  if (points.length < 2 || totalLengthM <= 0.001) {
    const p = points[0] ?? { x: 0, y: 0, z: 0 };
    return { x: p.x, y: p.y, z: p.z, yaw: 0, totalLengthM: 0 };
  }
  const d = Math.max(0, Math.min(totalLengthM, distanceM));
  let acc = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const segLen = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    if (acc + segLen >= d || i === points.length - 1) {
      const t = segLen > 0.0001 ? Math.max(0, Math.min(1, (d - acc) / segLen)) : 0;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      return {
        x: a.x + dx * t,
        y: a.y + (b.y - a.y) * t,
        z: a.z + dz * t,
        yaw: Math.atan2(dx, dz),
        totalLengthM,
      };
    }
    acc += segLen;
  }
  const last = points[points.length - 1];
  return { x: last.x, y: last.y, z: last.z, yaw: 0, totalLengthM };
}

/** Precompute station arc-length distances along a maglev line polyline */
export function getLineStationDistances(line: MaglevLineSpec): Array<{ stationId: string; distM: number }> {
  const results: Array<{ stationId: string; distM: number }> = [];
  for (const sid of line.stationIds) {
    const st = getStationById(sid);
    if (!st) continue;
    const tp = getStationTrackPoint(st);
    let bestDist = 0;
    let bestErr = Infinity;
    let acc = 0;
    for (let i = 0; i < line.trackPoints.length; i++) {
      const p = line.trackPoints[i];
      if (i > 0) {
        const prev = line.trackPoints[i - 1];
        acc += Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z);
      }
      const err = Math.hypot(p.x - tp.x, p.z - tp.z);
      if (err < bestErr) {
        bestErr = err;
        bestDist = acc;
      }
    }
    results.push({ stationId: sid, distM: bestDist });
  }
  results.sort((a, b) => a.distM - b.distM);
  return results;
}

export function createInitialMaglevTrains(): MaglevTrainState[] {
  const trains: MaglevTrainState[] = [];
  for (const line of MAGLEV_LINES) {
    const len = getPolylineLength(line.trackPoints);
    const stops = getLineStationDistances(line);
    const startOffsets = [stops[0]?.distM ?? 0, len * 0.48];
    startOffsets.forEach((d, idx) => {
      const s = samplePolyline(line.trackPoints, d);
      const nextStop = stops[(idx + 1) % stops.length]?.stationId ?? line.stationIds[0];
      trains.push({
        id: `${line.id}-train-${idx + 1}`,
        lineId: line.id,
        distanceM: d,
        speedMps: idx === 0 ? 0 : MAGLEV_TRAIN_CRUISE_MPS,
        direction: 1,
        stoppedAtStationId: idx === 0 ? stops[0]?.stationId ?? null : null,
        dwellTimerSec: idx === 0 ? MAGLEV_DWELL_SEC : 0,
        doorProgress: idx === 0 ? 1 : 0,
        nextStationId: nextStop,
        etaSec: idx === 0 ? 0 : 12,
        x: s.x,
        y: s.y,
        z: s.z,
        yaw: s.yaw,
      });
    });
  }
  return trains;
}

/** Advance all live maglev trains with physical deceleration, dwell, door cycles & smooth cruise */
export function stepMaglevTrains(trains: MaglevTrainState[], dtRaw: number): void {
  const dt = Math.max(0, Math.min(0.1, dtRaw));
  if (dt <= 0) return;

  for (const train of trains) {
    const line = MAGLEV_LINES.find((l) => l.id === train.lineId)!;
    const totalLen = getPolylineLength(line.trackPoints);
    const stops = getLineStationDistances(line);

    if (train.stoppedAtStationId) {
      train.speedMps = 0;
      train.dwellTimerSec -= dt;
      // Open doors for first 4.2s, close during final 1.3s
      const targetDoor = train.dwellTimerSec > 1.3 ? 1 : 0;
      train.doorProgress += (targetDoor - train.doorProgress) * Math.min(1, dt * 4.5);
      if (train.dwellTimerSec <= 0) {
        train.doorProgress = 0;
        train.stoppedAtStationId = null;
        // Nudge slightly past current station so we don't re-trigger immediately
        train.distanceM += train.direction * 3.5;
        if (!line.closed && (train.distanceM >= totalLen - 2 || train.distanceM <= 2)) {
          train.direction = train.distanceM >= totalLen - 2 ? -1 : 1;
        }
        train.speedMps = 6;
      }
      const p = samplePolyline(line.trackPoints, train.distanceM);
      train.x = p.x;
      train.y = p.y;
      train.z = p.z;
      train.yaw = train.direction === 1 ? p.yaw : p.yaw + Math.PI;
      train.etaSec = 0;
      continue;
    }

    // Find nearest upcoming station ahead along direction of travel
    let nextDist = Infinity;
    let nextStationId = stops[0]?.stationId ?? '';
    for (const st of stops) {
      let delta = train.direction === 1 ? st.distM - train.distanceM : train.distanceM - st.distM;
      if (line.closed && delta < 0) delta += totalLen;
      if (delta >= 2.0 && delta < nextDist) {
        nextDist = delta;
        nextStationId = st.stationId;
      }
    }
    train.nextStationId = nextStationId;

    // Smooth deceleration when approaching station platform (< 72 m)
    const targetSpeed = nextDist < 72 ? Math.max(4.5, (nextDist / 72) * MAGLEV_TRAIN_CRUISE_MPS) : MAGLEV_TRAIN_CRUISE_MPS;
    const accel = targetSpeed > train.speedMps ? 12 : 18;
    if (train.speedMps < targetSpeed) {
      train.speedMps = Math.min(targetSpeed, train.speedMps + accel * dt);
    } else {
      train.speedMps = Math.max(targetSpeed, train.speedMps - accel * dt);
    }
    train.doorProgress = Math.max(0, train.doorProgress - dt * 3);

    const step = train.speedMps * dt * train.direction;
    const prevD = train.distanceM;
    train.distanceM += step;

    // Wrap closed loop or bounce cleanly at open spur endpoints
    if (line.closed) {
      if (train.distanceM >= totalLen) train.distanceM -= totalLen;
      if (train.distanceM < 0) train.distanceM += totalLen;
    } else {
      if (train.distanceM >= totalLen) {
        train.distanceM = totalLen;
        train.direction = -1;
      } else if (train.distanceM <= 0) {
        train.distanceM = 0;
        train.direction = 1;
      }
    }

    // Check station arrival
    const arrivedDelta = Math.abs(train.distanceM - prevD);
    if (nextDist <= Math.max(2.6, arrivedDelta + 0.5)) {
      const targetStop = stops.find((s) => s.stationId === nextStationId);
      if (targetStop) {
        train.distanceM = targetStop.distM;
        train.stoppedAtStationId = targetStop.stationId;
        train.dwellTimerSec = MAGLEV_DWELL_SEC;
        train.speedMps = 0;
      }
    }

    const p = samplePolyline(line.trackPoints, train.distanceM);
    train.x = p.x;
    train.y = p.y;
    train.z = p.z;
    train.yaw = train.direction === 1 ? p.yaw : p.yaw + Math.PI;
    train.etaSec = Number.isFinite(nextDist) ? Math.max(1, Math.round(nextDist / Math.max(8, train.speedMps))) : 0;
  }
}

/** Personal Rapid-Transit (PRT) Pod Stops placed cleanly along outer district plaza aprons (clear of pools & doorways) */
export const PRT_POD_STOPS: readonly PrtPodStopSpec[] = [
  { id: 'pod-cn', districtId: 'central-nexus', stationId: 'st-central-nexus', label: 'Central Plaza Pod Stop', x: 46, z: -78, yaw: Math.PI, connectedStopIds: ['pod-pd', 'pod-tc', 'pod-ar'] },
  { id: 'pod-pd', districtId: 'project-district', stationId: 'st-project-district', label: 'Project Pavilion Pod Stop', x: 188, z: -22, yaw: Math.PI * 0.5, connectedStopIds: ['pod-cn', 'pod-ex'] },
  { id: 'pod-tc', districtId: 'task-court', stationId: 'st-task-court', label: 'Task Court Pod Stop', x: 48, z: 242, yaw: 0, connectedStopIds: ['pod-cn', 'pod-cm'] },
  { id: 'pod-ar', districtId: 'archive', stationId: 'st-archive', label: 'Archive Plaza Pod Stop', x: -232, z: -50, yaw: -Math.PI * 0.5, connectedStopIds: ['pod-cn', 'pod-cm'] },
  { id: 'pod-ex', districtId: 'exchange', stationId: 'st-exchange', label: 'Exchange Plaza Pod Stop', x: 536, z: -66, yaw: Math.PI * 0.5, connectedStopIds: ['pod-pd', 'pod-fr'] },
  { id: 'pod-fr', districtId: 'frontier', stationId: 'st-frontier', label: 'Frontier Arena Pod Stop', x: 570, z: 298, yaw: Math.PI * 0.5, connectedStopIds: ['pod-ex', 'pod-tc'] },
  { id: 'pod-cm', districtId: 'commons', stationId: 'st-commons', label: 'Commons Plaza Pod Stop', x: -218, z: 290, yaw: -Math.PI * 0.5, connectedStopIds: ['pod-tc', 'pod-ar'] },
  { id: 'pod-ob', districtId: 'observatory', stationId: 'st-observatory', label: 'Observatory Pod Stop', x: 32, z: -488, yaw: 0, connectedStopIds: ['pod-ac', 'pod-cn'] },
  { id: 'pod-ac', districtId: 'the-academy', stationId: 'st-the-academy', label: 'Academy Quad Pod Stop', x: 284, z: -468, yaw: 0, connectedStopIds: ['pod-ob', 'pod-pd'] },
];

export const PRT_POD_ROUTES: readonly PrtPodRouteSpec[] = [
  {
    id: 'pod-r-cn-pd',
    fromStopId: 'pod-cn',
    toStopId: 'pod-pd',
    colorHex: 0x38bdf8,
    waypoints: [
      { x: 46, y: 0.45, z: -78 },
      { x: 118, y: 0.45, z: -78 },
      { x: 152, y: 0.45, z: -22 },
      { x: 188, y: 0.45, z: -22 },
    ],
  },
  {
    id: 'pod-r-cn-tc',
    fromStopId: 'pod-cn',
    toStopId: 'pod-tc',
    colorHex: 0xa78bfa,
    waypoints: [
      { x: 46, y: 0.45, z: -78 },
      { x: 96, y: 0.45, z: -78 },
      { x: 96, y: 0.45, z: 95 },
      { x: 48, y: 0.45, z: 195 },
      { x: 48, y: 0.45, z: 242 },
    ],
  },
  {
    id: 'pod-r-cn-ar',
    fromStopId: 'pod-cn',
    toStopId: 'pod-ar',
    colorHex: 0xf59e0b,
    waypoints: [
      { x: 46, y: 0.45, z: -78 },
      { x: 46, y: 0.45, z: -102 },
      { x: -120, y: 0.45, z: -102 },
      { x: -195, y: 0.45, z: -88 },
      { x: -232, y: 0.45, z: -50 },
    ],
  },
  {
    id: 'pod-r-ob-ac',
    fromStopId: 'pod-ob',
    toStopId: 'pod-ac',
    colorHex: 0x60a5fa,
    waypoints: [
      { x: 32, y: 0.45, z: -488 },
      { x: 38, y: 0.45, z: -478 },
      { x: 48, y: 0.45, z: -478 },
      { x: 110, y: 0.45, z: -468 },
      { x: 268, y: 0.45, z: -468 },
      { x: 268, y: 0.45, z: -454 },
      { x: 284, y: 0.45, z: -454 },
      { x: 284, y: 0.45, z: -468 },
    ],
  },
  {
    id: 'pod-r-pd-ex',
    fromStopId: 'pod-pd',
    toStopId: 'pod-ex',
    colorHex: 0x38bdf8,
    waypoints: [
      { x: 188, y: 0.45, z: -22 },
      { x: 188, y: 0.45, z: -98 },
      { x: 350, y: 0.45, z: -98 },
      { x: 480, y: 0.45, z: -98 },
      { x: 536, y: 0.45, z: -66 },
    ],
  },
  {
    id: 'pod-r-cm-tc',
    fromStopId: 'pod-cm',
    toStopId: 'pod-tc',
    colorHex: 0xf59e0b,
    waypoints: [
      { x: -218, y: 0.45, z: 290 },
      { x: -130, y: 0.45, z: 256.3 },
      { x: 48, y: 0.45, z: 256.3 },
      { x: 48, y: 0.45, z: 242 },
    ],
  },
  {
    id: 'pod-r-ex-fr',
    fromStopId: 'pod-ex',
    toStopId: 'pod-fr',
    colorHex: 0x38bdf8,
    waypoints: [
      { x: 536, y: 0.45, z: -66 },
      { x: 536, y: 0.45, z: 120 },
      { x: 570, y: 0.45, z: 298 },
    ],
  },
];

const prtRouteCache = new Map<string, { spec: PrtPodRouteSpec; lengthM: number }>();

function getPrtRouteMeta(routeId: string): { spec: PrtPodRouteSpec; lengthM: number } | undefined {
  let cached = prtRouteCache.get(routeId);
  if (cached) return cached;
  const spec = PRT_POD_ROUTES.find((r) => r.id === routeId);
  if (!spec) return undefined;
  cached = { spec, lengthM: getPolylineLength(spec.waypoints) };
  prtRouteCache.set(routeId, cached);
  return cached;
}

export function createInitialPrtPods(): PrtPodState[] {
  return PRT_POD_ROUTES.map((r, idx) => {
    const direction: 1 | -1 = idx % 2 === 0 ? 1 : -1;
    const len = getPolylineLength(r.waypoints);
    // Stagger initial positions cleanly along each route so pods sharing the Central Nexus
    // hub never spawn piled on top of each other at distanceM = 0.
    const startFrac = 0.14 + ((idx * 0.19) % 0.72);
    const startD = len * startFrac;
    const p = samplePolyline(r.waypoints, startD);
    const yaw = normalizeYawAngle(direction === 1 ? p.yaw : p.yaw + Math.PI);
    const speedMps = POD_CRUISE_MPS * 0.55;
    return {
      id: `pod-veh-${r.id}`,
      routeId: r.id,
      distanceM: startD,
      direction,
      speedMps,
      dwellTimerSec: 0,
      x: p.x,
      y: p.y,
      z: p.z,
      yaw,
      vx: Math.sin(yaw) * speedMps,
      vz: Math.cos(yaw) * speedMps,
      prevX: p.x,
      prevY: p.y,
      prevZ: p.z,
      prevYaw: yaw,
      targetSpeedMps: POD_CRUISE_MPS,
      braking: false,
      stoppedByObstacle: false,
      blockedByKind: 'none',
      blockedById: null,
      collisionCount: 0,
      blockedSec: 0,
      clearHoldSec: 0,
      lateralOffsetM: 0,
      lastImpactBrakeFactor: 1,
    };
  });
}

export function normalizeYawAngle(rad: number): number {
  if (!Number.isFinite(rad)) return 0;
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/** Shortest-arc angular interpolation so rotating pods never spin the long way around. */
export function lerpAngleShortest(fromRad: number, toRad: number, alphaRaw: number): number {
  const alpha = Number.isFinite(alphaRaw) ? Math.max(0, Math.min(1, alphaRaw)) : 1;
  const delta = normalizeYawAngle(toRad - fromRad);
  return normalizeYawAngle(fromRad + delta * alpha);
}

/** Smooth local travel tangent around `distanceM` so corners turn progressively without snapping. */
export function sampleSmoothPolylineYaw(
  points: Array<{ x: number; y: number; z: number }>,
  distanceM: number,
  windowM = 6.5,
): number {
  const totalLen = getPolylineLength(points);
  if (points.length < 2 || totalLen <= 0.001) return 0;
  const span = Math.min(Math.max(1.0, windowM), totalLen * 0.25);
  const dBack = Math.max(0, distanceM - span);
  const dFwd = Math.min(totalLen, distanceM + span);
  const pBack = samplePolyline(points, dBack);
  const pFwd = samplePolyline(points, dFwd);
  const dx = pFwd.x - pBack.x;
  const dz = pFwd.z - pBack.z;
  if (Math.hypot(dx, dz) < 1e-4) {
    return samplePolyline(points, distanceM).yaw;
  }
  return Math.atan2(dx, dz);
}

/** Interpolate rendered PRT pod transform between previous and current fixed-step states. */
export function interpolatePrtPodState(
  pod: PrtPodState,
  alphaRaw: number,
): { x: number; y: number; z: number; yaw: number } {
  const alpha = Number.isFinite(alphaRaw) ? Math.max(0, Math.min(1, alphaRaw)) : 1;
  const prevX = Number.isFinite(pod.prevX) ? (pod.prevX as number) : pod.x;
  const prevY = Number.isFinite(pod.prevY) ? (pod.prevY as number) : pod.y;
  const prevZ = Number.isFinite(pod.prevZ) ? (pod.prevZ as number) : pod.z;
  const prevYaw = Number.isFinite(pod.prevYaw) ? (pod.prevYaw as number) : pod.yaw;
  return {
    x: prevX + (pod.x - prevX) * alpha,
    y: prevY + (pod.y - prevY) * alpha,
    z: prevZ + (pod.z - prevZ) * alpha,
    yaw: lerpAngleShortest(prevYaw, pod.yaw, alpha),
  };
}

/** Reset interpolation history so resuming from suspend/context-loss never causes a jump. */
export function snapshotPrtPodRenderState(pods: PrtPodState[]): void {
  for (const pod of pods) {
    pod.prevX = pod.x;
    pod.prevY = pod.y;
    pod.prevZ = pod.z;
    pod.prevYaw = pod.yaw;
  }
}

function hasPrtVerticalOverlap(
  podY: number,
  obsY: number,
  obsHeightM: number,
): boolean {
  const podMinY = podY;
  const podMaxY = podY + PRT_POD_HEIGHT_M;
  const obsMinY = obsY;
  const obsMaxY = obsY + Math.max(0.5, obsHeightM);
  return podMaxY > obsMinY + 0.08 && obsMaxY > podMinY + 0.08;
}

function safeApproachSpeed(
  gapM: number,
  stopGapM: number,
  brakeMps2: number,
): number {
  const netGap = gapM - stopGapM;
  if (netGap <= 0) return 0;
  return Math.sqrt(2 * brakeMps2 * netGap);
}

const PRT_BROADPHASE_CELL_M = 16;
const PRT_CELL_KEY_BIAS = 32768;
const PRT_CELL_KEY_STRIDE = 65536;

function packPrtCellKey(cx: number, cz: number): number {
  return (cx + PRT_CELL_KEY_BIAS) * PRT_CELL_KEY_STRIDE + (cz + PRT_CELL_KEY_BIAS);
}

interface IndexedPrtObstacle {
  kind: 0 | 1; // 0 = pedestrian, 1 = vehicle
  obs: PrtPodObstacle;
  stamp: number;
}

interface PrtPodSnapshot {
  id: string;
  routeId: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  fwdX: number;
  fwdZ: number;
  speedMps: number;
  direction: 1 | -1;
  distanceM: number;
  dwellTimerSec: number;
  blockedByKind: PrtPodObstacleKind;
  blockedById: string | null;
}

/**
 * Compact, reusable 2D uniform grid spatial index for PRT dynamic obstacles
 * (exterior pedestrians and vehicles). Zero string keys, zero per-step Set/Map allocation.
 */
export interface PrtDynamicBroadphase {
  grid: Map<number, IndexedPrtObstacle[]>;
  touchedKeys: number[];
  itemPool: IndexedPrtObstacle[];
  itemCount: number;
  queryStamp: number;
  pedCount: number;
  vehCount: number;
}

export interface PrtPodSimulationScratch {
  broadphase: PrtDynamicBroadphase;
  prevPositions: PrtPodSnapshot[];
  pedCandidates: PrtPodObstacle[];
  vehCandidates: PrtPodObstacle[];
  perf: PrtPodPerfSnapshot;
  stepSampleCount: number;
}

function nowPerfMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : 0;
}

export function createPrtDynamicBroadphase(): PrtDynamicBroadphase {
  return {
    grid: new Map<number, IndexedPrtObstacle[]>(),
    touchedKeys: [],
    itemPool: [],
    itemCount: 0,
    queryStamp: 1,
    pedCount: 0,
    vehCount: 0,
  };
}

export function createPrtPodSimulationScratch(): PrtPodSimulationScratch {
  return {
    broadphase: createPrtDynamicBroadphase(),
    prevPositions: [],
    pedCandidates: [],
    vehCandidates: [],
    perf: {
      simulatedPods: 0,
      totalFixedStepUpdates: 0,
      dynamicCandidatesBeforeBroadphase: 0,
      dynamicCandidatesAfterBroadphase: 0,
      pedestrianNarrowphaseChecks: 0,
      vehicleNarrowphaseChecks: 0,
      podToPodChecks: 0,
      staticQueryCount: 0,
      staticCandidatesReturned: 0,
      obstacleContacts: 0,
      lastStepMs: 0,
      avgStepMs: 0,
      maxStepMs: 0,
    },
    stepSampleCount: 0,
  };
}

const defaultScratchByPods = new WeakMap<PrtPodState[], PrtPodSimulationScratch>();

function getDefaultPrtScratch(pods: PrtPodState[]): PrtPodSimulationScratch {
  let scratch = defaultScratchByPods.get(pods);
  if (!scratch) {
    scratch = createPrtPodSimulationScratch();
    defaultScratchByPods.set(pods, scratch);
  }
  return scratch;
}

function resetPrtBroadphase(bp: PrtDynamicBroadphase): void {
  for (let i = 0; i < bp.touchedKeys.length; i++) {
    const bucket = bp.grid.get(bp.touchedKeys[i]);
    if (bucket) bucket.length = 0;
  }
  bp.touchedKeys.length = 0;
  bp.itemCount = 0;
  bp.pedCount = 0;
  bp.vehCount = 0;
}

function insertPrtBroadphaseItem(
  bp: PrtDynamicBroadphase,
  kind: 0 | 1,
  obs: PrtPodObstacle,
): void {
  if (obs.roomScope && obs.roomScope !== 'exterior') return;
  if (!Number.isFinite(obs.x) || !Number.isFinite(obs.y) || !Number.isFinite(obs.z)) return;
  let item = bp.itemPool[bp.itemCount];
  if (!item) {
    item = { kind, obs, stamp: 0 };
    bp.itemPool[bp.itemCount] = item;
  } else {
    item.kind = kind;
    item.obs = obs;
    item.stamp = 0;
  }
  bp.itemCount += 1;
  if (kind === 0) bp.pedCount += 1;
  else bp.vehCount += 1;

  const extent =
    kind === 0
      ? Math.max(0.25, obs.radiusM)
      : Math.max(0.5, obs.radiusM, obs.halfWidthM ?? 0.92, obs.halfLengthM ?? 1.68);
  const minCx = Math.floor((obs.x - extent) / PRT_BROADPHASE_CELL_M);
  const maxCx = Math.floor((obs.x + extent) / PRT_BROADPHASE_CELL_M);
  const minCz = Math.floor((obs.z - extent) / PRT_BROADPHASE_CELL_M);
  const maxCz = Math.floor((obs.z + extent) / PRT_BROADPHASE_CELL_M);
  for (let cx = minCx; cx <= maxCx; cx++) {
    for (let cz = minCz; cz <= maxCz; cz++) {
      const key = packPrtCellKey(cx, cz);
      let bucket = bp.grid.get(key);
      if (!bucket) {
        bucket = [];
        bp.grid.set(key, bucket);
      }
      if (bucket.length === 0) bp.touchedKeys.push(key);
      bucket.push(item);
    }
  }
}

/** Populate the reusable uniform grid once per fixed step with valid exterior obstacles. */
export function populatePrtDynamicBroadphase(
  bp: PrtDynamicBroadphase,
  pedestrians: readonly PrtPodObstacle[],
  vehicles: readonly PrtPodObstacle[],
): void {
  resetPrtBroadphase(bp);
  for (let i = 0; i < pedestrians.length; i++) {
    insertPrtBroadphaseItem(bp, 0, pedestrians[i]);
  }
  for (let i = 0; i < vehicles.length; i++) {
    insertPrtBroadphaseItem(bp, 1, vehicles[i]);
  }
}

/** Query only cells overlapping a pod's forward collision corridor into caller-owned arrays. */
export function queryPrtDynamicCorridor(
  bp: PrtDynamicBroadphase,
  podX: number,
  podZ: number,
  fwdX: number,
  fwdZ: number,
  lookaheadM: number,
  lateralHalfW: number,
  outPeds: PrtPodObstacle[],
  outVehs: PrtPodObstacle[],
): number {
  outPeds.length = 0;
  outVehs.length = 0;
  if (bp.itemCount === 0) return 0;

  // Tight world-space AABB around the oriented forward braking corridor rectangle
  // spanning from slightly behind pod rear bumper to lookahead ahead.
  const backM = PRT_POD_HALF_LENGTH_M + 2.5;
  const frontM = lookaheadM + PRT_POD_HALF_LENGTH_M + 2.5;
  const rightX = fwdZ;
  const rightZ = -fwdX;
  const midOff = (frontM - backM) * 0.5;
  const halfLen = (frontM + backM) * 0.5;
  const cx = podX + fwdX * midOff;
  const cz = podZ + fwdZ * midOff;
  const extX = Math.abs(fwdX) * halfLen + Math.abs(rightX) * lateralHalfW;
  const extZ = Math.abs(fwdZ) * halfLen + Math.abs(rightZ) * lateralHalfW;

  const minCx = Math.floor((cx - extX) / PRT_BROADPHASE_CELL_M);
  const maxCx = Math.floor((cx + extX) / PRT_BROADPHASE_CELL_M);
  const minCz = Math.floor((cz - extZ) / PRT_BROADPHASE_CELL_M);
  const maxCz = Math.floor((cz + extZ) / PRT_BROADPHASE_CELL_M);

  bp.queryStamp += 1;
  if (bp.queryStamp > 0x7ffffff0) {
    bp.queryStamp = 1;
    for (let i = 0; i < bp.itemCount; i++) bp.itemPool[i].stamp = 0;
  }
  const stamp = bp.queryStamp;

  for (let gx = minCx; gx <= maxCx; gx++) {
    for (let gz = minCz; gz <= maxCz; gz++) {
      const bucket = bp.grid.get(packPrtCellKey(gx, gz));
      if (!bucket || bucket.length === 0) continue;
      for (let k = 0; k < bucket.length; k++) {
        const entry = bucket[k];
        if (entry.stamp === stamp) continue;
        entry.stamp = stamp;
        if (entry.kind === 0) outPeds.push(entry.obs);
        else outVehs.push(entry.obs);
      }
    }
  }
  return outPeds.length + outVehs.length;
}

/**
 * Step existing PRT transit pods with real forward-lookahead braking, safe
 * following distance, pedestrian/player-vehicle yielding, pod-to-pod collision
 * separation, world static obstacle detection, and smooth resume recovery.
 */
export function stepPrtPods(
  pods: PrtPodState[],
  dtRaw: number,
  context?: PrtPodStepContext,
): void {
  const dt = Number.isFinite(dtRaw) ? Math.max(0, Math.min(0.1, dtRaw)) : 0;
  if (dt <= 0) return;

  const tStart = nowPerfMs();
  const scratch = context?.scratch ?? getDefaultPrtScratch(pods);
  const bp = scratch.broadphase;
  const prevPositions = scratch.prevPositions;
  const pedCandidates = scratch.pedCandidates;
  const vehCandidates = scratch.vehCandidates;
  const perf = scratch.perf;

  const pedestrians = context?.pedestrians ?? [];
  const vehicles = context?.vehicles ?? [];
  const world = context?.world;

  // Build compact 2D dynamic broadphase grid ONCE per fixed step (only valid exterior entities).
  populatePrtDynamicBroadphase(bp, pedestrians, vehicles);

  let dynamicAfterBroadphase = 0;
  let pedNarrowChecks = 0;
  let vehNarrowChecks = 0;
  let podToPodChecks = 0;
  let staticQueryCount = 0;
  let staticCandidatesReturned = 0;
  let obstacleContacts = 0;

  // Snapshot start-of-step positions in-place (zero allocation per fixed step)
  prevPositions.length = pods.length;
  for (let i = 0; i < pods.length; i++) {
    const pod = pods[i];
    const fwdX = Math.sin(pod.yaw);
    const fwdZ = Math.cos(pod.yaw);
    let snap = prevPositions[i];
    if (!snap) {
      snap = {
        id: pod.id,
        routeId: pod.routeId,
        x: pod.x,
        y: pod.y,
        z: pod.z,
        yaw: pod.yaw,
        fwdX,
        fwdZ,
        speedMps: pod.speedMps,
        direction: pod.direction,
        distanceM: pod.distanceM,
        dwellTimerSec: pod.dwellTimerSec,
        blockedByKind: pod.blockedByKind ?? 'none',
        blockedById: pod.blockedById ?? null,
      };
      prevPositions[i] = snap;
    } else {
      snap.id = pod.id;
      snap.routeId = pod.routeId;
      snap.x = pod.x;
      snap.y = pod.y;
      snap.z = pod.z;
      snap.yaw = pod.yaw;
      snap.fwdX = fwdX;
      snap.fwdZ = fwdZ;
      snap.speedMps = pod.speedMps;
      snap.direction = pod.direction;
      snap.distanceM = pod.distanceM;
      snap.dwellTimerSec = pod.dwellTimerSec;
      snap.blockedByKind = pod.blockedByKind ?? 'none';
      snap.blockedById = pod.blockedById ?? null;
    }
  }

  for (let i = 0; i < pods.length; i++) {
    const pod = pods[i];
    const meta = getPrtRouteMeta(pod.routeId);
    if (!meta) continue;
    const { spec: route, lengthM: len } = meta;

    pod.prevX = pod.x;
    pod.prevY = pod.y;
    pod.prevZ = pod.z;
    pod.prevYaw = pod.yaw;
    pod.collisionCount = pod.collisionCount ?? 0;
    pod.blockedSec = pod.blockedSec ?? 0;
    pod.clearHoldSec = pod.clearHoldSec ?? 0;
    pod.lateralOffsetM = pod.lateralOffsetM ?? 0;

    if (pod.clearHoldSec > 0) {
      pod.clearHoldSec = Math.max(0, pod.clearHoldSec - dt);
    }

    if (pod.dwellTimerSec > 0) {
      pod.dwellTimerSec = Math.max(0, pod.dwellTimerSec - dt);
      pod.speedMps = 0;
      pod.vx = 0;
      pod.vz = 0;
      pod.targetSpeedMps = 0;
      pod.braking = false;
      pod.stoppedByObstacle = false;
      pod.blockedByKind = 'station';
      pod.blockedById = pod.direction === 1 ? route.fromStopId : route.toStopId;
      // Smoothly rotate toward the new departure direction across the dwell window (no 180 deg snap).
      const smoothTrackYaw = sampleSmoothPolylineYaw(route.waypoints, pod.distanceM, 6.5);
      const desiredYaw = normalizeYawAngle(pod.direction === 1 ? smoothTrackYaw : smoothTrackYaw + Math.PI);
      const yawDiff = normalizeYawAngle(desiredYaw - pod.yaw);
      const maxTurnRad = (Math.PI / 2.0) * dt;
      if (Math.abs(yawDiff) <= maxTurnRad) {
        pod.yaw = desiredYaw;
      } else {
        pod.yaw = normalizeYawAngle(pod.yaw + Math.sign(yawDiff) * maxTurnRad);
      }
      continue;
    }

    const fwdX = prevPositions[i].fwdX;
    const fwdZ = prevPositions[i].fwdZ;
    const rightX = fwdZ;
    const rightZ = -fwdX;

    // 1. Baseline cruise & terminal station deceleration envelope
    const distToEnd = pod.direction === 1 ? len - pod.distanceM : pod.distanceM;
    const distFromStart = pod.direction === 1 ? pod.distanceM : len - pod.distanceM;
    const edgeDist = Math.min(distToEnd, distFromStart);
    let targetSpeed =
      edgeDist < 24 ? Math.max(3.5, (edgeDist / 24) * POD_CRUISE_MPS) : POD_CRUISE_MPS;
    let blockedByKind: PrtPodObstacleKind = 'none';
    let blockedById: string | null = null;
    let emergencyBrake = false;

    const baseLookaheadM =
      (pod.speedMps * pod.speedMps) / (2 * PRT_POD_COMFORT_BRAKE_MPS2) +
      PRT_POD_MIN_STOP_GAP_M +
      pod.speedMps * PRT_POD_FOLLOW_TIME_HEADWAY_SEC +
      6.0;

    const considerLimit = (
      candidateSpeed: number,
      kind: PrtPodObstacleKind,
      id: string,
      isEmergency: boolean,
    ) => {
      if (candidateSpeed < targetSpeed) {
        targetSpeed = Math.max(0, candidateSpeed);
        blockedByKind = kind;
        blockedById = id;
        if (isEmergency) emergencyBrake = true;
      }
    };

    // Retrieve ONLY nearby exterior dynamic obstacles overlapping this pod's forward corridor
    if (bp.itemCount > 0) {
      const maxCorridorHalfW = PRT_POD_HALF_WIDTH_M + 2.4 + PRT_POD_LATERAL_CORRIDOR_MARGIN_M;
      dynamicAfterBroadphase += queryPrtDynamicCorridor(
        bp,
        pod.x,
        pod.z,
        fwdX,
        fwdZ,
        baseLookaheadM + 2.0,
        maxCorridorHalfW,
        pedCandidates,
        vehCandidates,
      );

      // 2. Pedestrian yielding & safe stopping (broadphase-filtered candidates only)
      const pedMaxDistSq = (baseLookaheadM + PRT_POD_HALF_LENGTH_M + 2.0) * (baseLookaheadM + PRT_POD_HALF_LENGTH_M + 2.0);
      for (let pi = 0; pi < pedCandidates.length; pi++) {
        const ped = pedCandidates[pi];
        const dx = ped.x - pod.x;
        const dz = ped.z - pod.z;
        if (dx * dx + dz * dz > pedMaxDistSq) continue;
        if (!hasPrtVerticalOverlap(pod.y, ped.y, ped.heightM ?? 1.72)) continue;
        pedNarrowChecks += 1;
        const localX = dx * rightX + dz * rightZ;
        const localZ = dx * fwdX + dz * fwdZ;
        const pedR = Math.max(0.25, ped.radiusM);
        const corridorHalfW = PRT_POD_HALF_WIDTH_M + pedR + PRT_POD_LATERAL_CORRIDOR_MARGIN_M;
        if (Math.abs(localX) > corridorHalfW) continue;
        const gapM = localZ - PRT_POD_HALF_LENGTH_M - pedR;
        if (gapM < -PRT_POD_HALF_LENGTH_M || gapM > baseLookaheadM) continue;
        const limit = safeApproachSpeed(gapM, PRT_POD_MIN_STOP_GAP_M, PRT_POD_COMFORT_BRAKE_MPS2);
        considerLimit(limit, 'pedestrian', ped.id, gapM < PRT_POD_MIN_STOP_GAP_M + 2.5);
      }

      // 3. Player hover-vehicle yielding & safe stopping (broadphase-filtered candidates only)
      const vehMaxDist = baseLookaheadM + PRT_POD_HALF_LENGTH_M + 4.5;
      const vehMaxDistSq = vehMaxDist * vehMaxDist;
      for (let vi = 0; vi < vehCandidates.length; vi++) {
        const veh = vehCandidates[vi];
        const dx = veh.x - pod.x;
        const dz = veh.z - pod.z;
        if (dx * dx + dz * dz > vehMaxDistSq) continue;
        if (!hasPrtVerticalOverlap(pod.y, veh.y, veh.heightM ?? 1.25)) continue;
        vehNarrowChecks += 1;
        const localX = dx * rightX + dz * rightZ;
        const localZ = dx * fwdX + dz * fwdZ;
        const vehExtent = Math.max(veh.radiusM, veh.halfWidthM ?? 0.92, veh.halfLengthM ?? 1.68);
        const corridorHalfW = PRT_POD_HALF_WIDTH_M + Math.min(1.65, vehExtent) + 0.35;
        if (Math.abs(localX) > corridorHalfW) continue;
        const gapM = localZ - PRT_POD_HALF_LENGTH_M - Math.min(1.9, vehExtent);
        if (gapM < -PRT_POD_HALF_LENGTH_M || gapM > baseLookaheadM + 2.0) continue;
        const limit = safeApproachSpeed(gapM, PRT_POD_MIN_STOP_GAP_M + 0.6, PRT_POD_COMFORT_BRAKE_MPS2);
        considerLimit(limit, 'vehicle', veh.id, gapM < PRT_POD_MIN_STOP_GAP_M + 3.0);
      }
    }

    // 4. Pod-to-pod following distance & intersecting/shared-stop conflict arbitration
    const maxPodCheck = baseLookaheadM + PRT_POD_HALF_LENGTH_M * 2 + 8.0;
    const maxPodCheckSq = maxPodCheck * maxPodCheck;
    for (let j = 0; j < prevPositions.length; j++) {
      if (i === j) continue;
      const other = prevPositions[j];
      const dx = other.x - pod.x;
      const dz = other.z - pod.z;
      if (dx * dx + dz * dz > maxPodCheckSq) continue;
      if (!hasPrtVerticalOverlap(pod.y, other.y, PRT_POD_HEIGHT_M)) continue;
      podToPodChecks += 1;
      const localX = dx * rightX + dz * rightZ;
      const localZ = dx * fwdX + dz * fwdZ;
      const otherFwdX = other.fwdX;
      const otherFwdZ = other.fwdZ;
      const headingDot = fwdX * otherFwdX + fwdZ * otherFwdZ;

      const sameCorridor =
        Math.abs(localX) <= PRT_POD_HALF_WIDTH_M * 2 + 0.45 &&
        localZ - PRT_POD_HALF_LENGTH_M * 2 >= -PRT_POD_HALF_LENGTH_M &&
        localZ - PRT_POD_HALF_LENGTH_M * 2 <= baseLookaheadM + 2.0;

      if (sameCorridor) {
        const gapM = localZ - PRT_POD_HALF_LENGTH_M * 2;
        const mutuallyBlocked =
          other.blockedByKind === 'pod' && other.blockedById === pod.id;
        // Head-on or mutually blocked at a shared stop: deterministic ID tie-break lets
        // the priority pod clear through cleanly instead of deadlocking forever.
        if (other.routeId !== pod.routeId && (headingDot < -0.35 || mutuallyBlocked) && pod.id < other.id) {
          if (other.dwellTimerSec > 0 && gapM > 0.5) {
            const followStopGap = PRT_POD_MIN_STOP_GAP_M + 0.8;
            const limit = safeApproachSpeed(gapM, followStopGap, PRT_POD_COMFORT_BRAKE_MPS2);
            considerLimit(limit, 'pod', other.id, gapM < followStopGap + 1.5);
          } else {
            considerLimit(Math.min(targetSpeed, 6.0), 'pod', other.id, false);
          }
          continue;
        }
        const followStopGap =
          PRT_POD_MIN_STOP_GAP_M + 1.0 + pod.speedMps * (PRT_POD_FOLLOW_TIME_HEADWAY_SEC * 0.5);
        const limit = safeApproachSpeed(gapM, followStopGap, PRT_POD_COMFORT_BRAKE_MPS2);
        considerLimit(limit, 'pod', other.id, gapM < followStopGap + 2.0);
        continue;
      }

      // Intersecting/crossing route lookahead: yield lower-priority pod if projected paths converge.
      if (Math.abs(headingDot) < 0.88 && (pod.speedMps > 0.2 || other.speedMps > 0.2)) {
        const rvx = otherFwdX * other.speedMps - fwdX * pod.speedMps;
        const rvz = otherFwdZ * other.speedMps - fwdZ * pod.speedMps;
        const rvSq = rvx * rvx + rvz * rvz;
        if (rvSq > 0.25) {
          const tClosest = -(dx * rvx + dz * rvz) / rvSq;
          if (tClosest > 0 && tClosest <= 1.8) {
            const cDx = dx + rvx * tClosest;
            const cDz = dz + rvz * tClosest;
            const minClearDist = PRT_POD_HALF_LENGTH_M * 2 + 1.2;
            if (cDx * cDx + cDz * cDz < minClearDist * minClearDist && pod.id > other.id) {
              const distToConflict = Math.max(0, tClosest * pod.speedMps - PRT_POD_HALF_LENGTH_M);
              const limit = safeApproachSpeed(distToConflict, PRT_POD_MIN_STOP_GAP_M, PRT_POD_COMFORT_BRAKE_MPS2);
              considerLimit(limit, 'pod', other.id, distToConflict < 5.0);
            }
          }
        }
      }
    }

    // 5. Static world solid obstacle detection along the actual forward guideway route
    // using the allocation-free solids-only cached spatial grid query.
    if (world) {
      const lookMaxM = Math.min(20.0, Math.max(6.0, baseLookaheadM));
      const checkDistM = Math.max(0, Math.min(lookMaxM, distToEnd));
      const sampleStepM = 2.0;
      const nearbySolids = queryPhysicsWorldSolids(
        world,
        pod.x + fwdX * (Math.min(10, checkDistM) * 0.5),
        pod.z + fwdZ * (Math.min(10, checkDistM) * 0.5),
        checkDistM + PRT_POD_HALF_LENGTH_M + 2.5,
      );
      staticQueryCount += 1;
      staticCandidatesReturned += nearbySolids.length;
      if (nearbySolids.length > 0) {
        for (let s = sampleStepM; s <= checkDistM + 0.01; s += sampleStepM) {
          const sampleD = Math.max(0, Math.min(len, pod.distanceM + pod.direction * s));
          const sp = samplePolyline(route.waypoints, sampleD);
          const sYaw = normalizeYawAngle(pod.direction === 1 ? sp.yaw : sp.yaw + Math.PI);
          const sFwdX = Math.sin(sYaw);
          const sFwdZ = Math.cos(sYaw);
          const sRightX = sFwdZ;
          const sRightZ = -sFwdX;
          let hit = false;
          for (let ci = 0; ci < nearbySolids.length; ci++) {
            const c = nearbySolids[ci];
            if (
              c.active === false ||
              c.category === 'floor' ||
              c.category === 'ceiling' ||
              c.category === 'curb' ||
              c.category === 'water'
            ) {
              continue;
            }
            if (c.maxY <= sp.y + 0.35 || c.minY >= sp.y + PRT_POD_HEIGHT_M - 0.1) continue;
            const cx = (c.minX + c.maxX) * 0.5;
            const cz = (c.minZ + c.maxZ) * 0.5;
            const halfW = (c.maxX - c.minX) * 0.5;
            const halfD = (c.maxZ - c.minZ) * 0.5;
            const dx = cx - sp.x;
            const dz = cz - sp.z;
            const localX = dx * sRightX + dz * sRightZ;
            const localZ = dx * sFwdX + dz * sFwdZ;
            const projHalfW = halfW * Math.abs(sRightX) + halfD * Math.abs(sRightZ);
            const projHalfL = halfW * Math.abs(sFwdX) + halfD * Math.abs(sFwdZ);
            if (Math.abs(localX) > PRT_POD_HALF_WIDTH_M + projHalfW - 0.08) continue;
            if (Math.abs(localZ) > PRT_POD_HALF_LENGTH_M + projHalfL) continue;
            const gapM = Math.max(0, s - PRT_POD_HALF_LENGTH_M - projHalfL);
            const limit = gapM <= 0.25 ? 0 : safeApproachSpeed(gapM, 1.4, PRT_POD_COMFORT_BRAKE_MPS2);
            considerLimit(limit, 'world', c.id, gapM < 2.8);
            hit = true;
            break;
          }
          if (hit) break;
        }
      }
    }

    if (blockedByKind !== 'none') {
      obstacleContacts += 1;
    }

    // Anti-oscillation hold after an obstacle clears or recent physical impact
    if (blockedByKind === 'none' && pod.clearHoldSec > 0) {
      targetSpeed = Math.min(targetSpeed, pod.speedMps + PRT_POD_ACCEL_MPS2 * dt * 0.25);
    } else if (blockedByKind !== 'none' && targetSpeed <= 0.05) {
      pod.clearHoldSec = Math.max(pod.clearHoldSec, PRT_POD_RESUME_HOLD_SEC);
    }

    const prevSpeed = pod.speedMps;
    if (pod.speedMps < targetSpeed) {
      pod.speedMps = Math.min(targetSpeed, pod.speedMps + PRT_POD_ACCEL_MPS2 * dt);
    } else if (pod.speedMps > targetSpeed) {
      const brakeRate = emergencyBrake ? PRT_POD_EMERGENCY_BRAKE_MPS2 : PRT_POD_COMFORT_BRAKE_MPS2;
      pod.speedMps = Math.max(targetSpeed, pod.speedMps - brakeRate * dt);
    }

    pod.targetSpeedMps = targetSpeed;
    pod.braking = pod.speedMps < prevSpeed - 0.02 || (blockedByKind !== 'none' && targetSpeed < POD_CRUISE_MPS - 0.5);
    pod.stoppedByObstacle = blockedByKind !== 'none' && pod.speedMps < 0.15;
    pod.blockedByKind = blockedByKind;
    pod.blockedById = blockedById;
    pod.blockedSec = blockedByKind !== 'none' ? pod.blockedSec + dt : 0;
    // Ease any residual lateral bump offset smoothly back onto the guideway
    pod.lateralOffsetM *= Math.exp(-6.0 * dt);
    if (Math.abs(pod.lateralOffsetM) < 0.005) pod.lateralOffsetM = 0;

    pod.distanceM += pod.direction * pod.speedMps * dt;
    let reversedAtEndpoint = false;
    if (pod.distanceM >= len) {
      pod.distanceM = len;
      pod.direction = -1;
      pod.dwellTimerSec = 3.2;
      pod.speedMps = 0;
      pod.braking = false;
      pod.blockedByKind = 'station';
      pod.blockedById = route.toStopId;
      reversedAtEndpoint = true;
    } else if (pod.distanceM <= 0) {
      pod.distanceM = 0;
      pod.direction = 1;
      pod.dwellTimerSec = 3.2;
      pod.speedMps = 0;
      pod.braking = false;
      pod.blockedByKind = 'station';
      pod.blockedById = route.fromStopId;
      reversedAtEndpoint = true;
    }

    const p = samplePolyline(route.waypoints, pod.distanceM);
    const smoothTrackYaw = sampleSmoothPolylineYaw(route.waypoints, pod.distanceM, 6.5);
    const desiredYaw = normalizeYawAngle(pod.direction === 1 ? smoothTrackYaw : smoothTrackYaw + Math.PI);
    // Keep yaw continuous on endpoint reversal; the station dwell loop rotates smoothly toward departure heading.
    const yaw = reversedAtEndpoint
      ? pod.yaw
      : lerpAngleShortest(pod.yaw, desiredYaw, 1 - Math.exp(-10.0 * dt));
    pod.x = p.x;
    pod.y = p.y;
    pod.z = p.z;
    pod.yaw = yaw;
    pod.vx = Math.sin(yaw) * pod.speedMps;
    pod.vz = Math.cos(yaw) * pod.speedMps;
  }

  // 6. Post-step pod-to-pod solid overlap separation (route-constrained so pods never leave guideway).
  // Reject vertically separated and distant pairs via squared-distance before trig/sqrt.
  const minSep = PRT_POD_HALF_LENGTH_M * 1.92;
  const minSepSq = minSep * minSep;
  for (let i = 0; i < pods.length; i++) {
    const first = pods[i];
    for (let j = i + 1; j < pods.length; j++) {
      const second = pods[j];
      const rawDx = second.x - first.x;
      const rawDz = second.z - first.z;
      const distSq = rawDx * rawDx + rawDz * rawDz;
      if (distSq >= minSepSq) continue;
      if (!hasPrtVerticalOverlap(first.y, second.y, PRT_POD_HEIGHT_M)) continue;
      const dist = Math.sqrt(distSq);

      const fFwdX = Math.sin(first.yaw);
      const fFwdZ = Math.cos(first.yaw);
      const sFwdX = Math.sin(second.yaw);
      const sFwdZ = Math.cos(second.yaw);
      const headingDot = fFwdX * sFwdX + fFwdZ * sFwdZ;
      const secondAlongFirst = rawDx * fFwdX + rawDz * fFwdZ;
      let priorityPod: PrtPodState;
      let yieldPod: PrtPodState;
      if (headingDot > 0.3 && Math.abs(secondAlongFirst) > 0.5) {
        // Same-direction following: the pod in front clears forward, the trailing pod yields.
        [priorityPod, yieldPod] = secondAlongFirst > 0 ? [second, first] : [first, second];
      } else {
        [priorityPod, yieldPod] = first.id <= second.id ? [first, second] : [second, first];
      }

      const dx = yieldPod.x - priorityPod.x;
      const dz = yieldPod.z - priorityPod.z;
      const nx = dist > 1e-4 ? dx / dist : Math.sin(priorityPod.yaw);
      const nz = dist > 1e-4 ? dz / dist : Math.cos(priorityPod.yaw);
      const relVx = (yieldPod.vx ?? 0) - (priorityPod.vx ?? 0);
      const relVz = (yieldPod.vz ?? 0) - (priorityPod.vz ?? 0);
      const closingSpeed = -(relVx * nx + relVz * nz);

      const metaYield = getPrtRouteMeta(yieldPod.routeId);
      const overlap = minSep - Math.max(0.01, dist);
      // Separate strictly along the direction that INCREASES distance to priorityPod, capped smoothly at 0.08m/step.
      if (metaYield && yieldPod.dwellTimerSec <= 0) {
        const sepStep = Math.min(0.08, overlap * 0.5);
        const dBack = Math.max(0, Math.min(metaYield.lengthM, yieldPod.distanceM - yieldPod.direction * sepStep));
        const dFwd = Math.max(0, Math.min(metaYield.lengthM, yieldPod.distanceM + yieldPod.direction * sepStep));
        const pBack = samplePolyline(metaYield.spec.waypoints, dBack);
        const pFwd = samplePolyline(metaYield.spec.waypoints, dFwd);
        const dBx = pBack.x - priorityPod.x;
        const dBz = pBack.z - priorityPod.z;
        const dFx = pFwd.x - priorityPod.x;
        const dFz = pFwd.z - priorityPod.z;
        const distBackSq = dBx * dBx + dBz * dBz;
        const distFwdSq = dFx * dFx + dFz * dFz;
        const thresholdSq = (dist + 1e-4) * (dist + 1e-4);
        if (distBackSq > thresholdSq || distFwdSq > thresholdSq) {
          const chosenD = distBackSq >= distFwdSq ? dBack : dFwd;
          const py = distBackSq >= distFwdSq ? pBack : pFwd;
          yieldPod.distanceM = chosenD;
          yieldPod.x = py.x;
          yieldPod.y = py.y;
          yieldPod.z = py.z;
          const smoothYaw = sampleSmoothPolylineYaw(metaYield.spec.waypoints, chosenD, 6.5);
          yieldPod.yaw = lerpAngleShortest(
            yieldPod.yaw,
            normalizeYawAngle(yieldPod.direction === 1 ? smoothYaw : smoothYaw + Math.PI),
            0.2,
          );
        }
      }

      const wasAlreadyBlockedByPair =
        yieldPod.blockedByKind === 'pod' && yieldPod.blockedById === priorityPod.id;
      if (yieldPod.speedMps > 0.25) {
        yieldPod.speedMps = Math.max(0, yieldPod.speedMps * 0.65);
      } else {
        yieldPod.speedMps = 0;
      }
      yieldPod.vx = Math.sin(yieldPod.yaw) * yieldPod.speedMps;
      yieldPod.vz = Math.cos(yieldPod.yaw) * yieldPod.speedMps;
      yieldPod.braking = true;
      yieldPod.stoppedByObstacle = yieldPod.speedMps < 0.15;
      yieldPod.blockedByKind = 'pod';
      yieldPod.blockedById = priorityPod.id;
      yieldPod.clearHoldSec = Math.max(yieldPod.clearHoldSec ?? 0, PRT_POD_RESUME_HOLD_SEC);
      obstacleContacts += 1;

      if (closingSpeed > 0.25 && !wasAlreadyBlockedByPair) {
        priorityPod.collisionCount = (priorityPod.collisionCount ?? 0) + 1;
        yieldPod.collisionCount = (yieldPod.collisionCount ?? 0) + 1;
      }
    }
  }

  const elapsedMs = Math.max(0, nowPerfMs() - tStart);
  perf.simulatedPods = pods.length;
  perf.totalFixedStepUpdates += 1;
  perf.dynamicCandidatesBeforeBroadphase = bp.itemCount;
  perf.dynamicCandidatesAfterBroadphase = dynamicAfterBroadphase;
  perf.pedestrianNarrowphaseChecks = pedNarrowChecks;
  perf.vehicleNarrowphaseChecks = vehNarrowChecks;
  perf.podToPodChecks = podToPodChecks;
  perf.staticQueryCount = staticQueryCount;
  perf.staticCandidatesReturned = staticCandidatesReturned;
  perf.obstacleContacts = obstacleContacts;
  perf.lastStepMs = elapsedMs;
  scratch.stepSampleCount += 1;
  perf.avgStepMs =
    scratch.stepSampleCount === 1
      ? elapsedMs
      : perf.avgStepMs * 0.9 + elapsedMs * 0.1;
  if (elapsedMs > perf.maxStepMs) perf.maxStepMs = elapsedMs;
}

/** Apply controlled collision feedback from dynamic solver without knocking a pod off its route. */
export function applyPrtPodCollisionImpact(
  pods: PrtPodState[],
  podId: string,
  brakeFactorRaw: number,
  backupDistanceM = 0.05,
): boolean {
  const pod = pods.find((p) => p.id === podId);
  if (!pod) return false;
  const wasMoving = pod.speedMps > 0.15;
  const brakeFactor = Math.max(0.0, Math.min(1.0, brakeFactorRaw));
  if (wasMoving) {
    pod.speedMps *= brakeFactor;
    pod.lastImpactBrakeFactor = brakeFactor;
    pod.braking = true;
    pod.clearHoldSec = Math.max(pod.clearHoldSec ?? 0, PRT_POD_RESUME_HOLD_SEC);
  }
  pod.collisionCount = (pod.collisionCount ?? 0) + 1;
  // Never jerk a stationary parked pod backward when a player calmly brushes against it.
  if (wasMoving && backupDistanceM > 0) {
    const meta = getPrtRouteMeta(pod.routeId);
    if (meta) {
      const clampedBack = Math.min(0.05, backupDistanceM);
      pod.distanceM = Math.max(0, Math.min(meta.lengthM, pod.distanceM - pod.direction * clampedBack));
      const p = samplePolyline(meta.spec.waypoints, pod.distanceM);
      const smoothYaw = sampleSmoothPolylineYaw(meta.spec.waypoints, pod.distanceM, 6.5);
      pod.x = p.x;
      pod.y = p.y;
      pod.z = p.z;
      pod.yaw = lerpAngleShortest(
        pod.yaw,
        normalizeYawAngle(pod.direction === 1 ? smoothYaw : smoothYaw + Math.PI),
        0.2,
      );
    }
  }
  pod.vx = Math.sin(pod.yaw) * pod.speedMps;
  pod.vz = Math.cos(pod.yaw) * pod.speedMps;
  return true;
}

/** Convert existing PRT pods to authoritative DynamicEntity OBBs for swept collision solving. */
export function getPrtPodDynamicEntities(
  pods: readonly PrtPodState[],
  nearX?: number,
  nearZ?: number,
  radiusM = Infinity,
  out?: DynamicEntity[],
): DynamicEntity[] {
  const target = out ?? [];
  target.length = 0;
  const checkDist = Number.isFinite(nearX) && Number.isFinite(nearZ) && Number.isFinite(radiusM);
  const rSq = radiusM * radiusM;
  for (let i = 0; i < pods.length; i++) {
    const pod = pods[i];
    if (checkDist) {
      const dx = pod.x - (nearX as number);
      const dz = pod.z - (nearZ as number);
      if (dx * dx + dz * dz > rSq) continue;
    }
    target.push(
      createPrtPodEntity({
        id: pod.id,
        x: pod.x,
        y: pod.y,
        z: pod.z,
        prevX: pod.prevX ?? pod.x,
        prevZ: pod.prevZ ?? pod.z,
        vx: pod.vx ?? Math.sin(pod.yaw) * pod.speedMps,
        vy: 0,
        vz: pod.vz ?? Math.cos(pod.yaw) * pod.speedMps,
        yaw: pod.yaw,
        roomScope: 'exterior',
        kinematic: false,
      }),
    );
  }
  return target;
}

export function getPrtPodDiagnostics(
  pods: PrtPodState[],
  runtimeMeta?: {
    simulationHz?: number;
    renderSyncHz?: number;
    interpolationAlpha?: number;
    nearbyCollisionEntities?: string[];
    scratch?: PrtPodSimulationScratch;
  },
): PrtPodDiagnostics {
  let movingCount = 0;
  let brakingCount = 0;
  let stoppedCount = 0;
  let collisionCount = 0;
  const alpha = runtimeMeta?.interpolationAlpha ?? 1;
  const blockedPods: PrtPodDiagnostics['blockedPods'] = [];
  const podEntries: PrtPodDiagnosticEntry[] = [];
  for (const pod of pods) {
    if (pod.speedMps > 0.1) movingCount += 1;
    if (pod.braking) brakingCount += 1;
    if (pod.stoppedByObstacle || (pod.speedMps <= 0.05 && pod.dwellTimerSec <= 0)) stoppedCount += 1;
    collisionCount += pod.collisionCount ?? 0;
    if (pod.blockedByKind && pod.blockedByKind !== 'none' && pod.blockedByKind !== 'station') {
      blockedPods.push({
        id: pod.id,
        routeId: pod.routeId,
        speedMps: Math.round(pod.speedMps * 100) / 100,
        blockedByKind: pod.blockedByKind,
        blockedById: pod.blockedById ?? null,
        collisionCount: pod.collisionCount ?? 0,
      });
    }
    podEntries.push({
      id: pod.id,
      routeId: pod.routeId,
      distanceM: Math.round(pod.distanceM * 100) / 100,
      direction: pod.direction,
      position: {
        x: Math.round(pod.x * 100) / 100,
        y: Math.round(pod.y * 100) / 100,
        z: Math.round(pod.z * 100) / 100,
      },
      velocity: {
        vx: Math.round((pod.vx ?? 0) * 100) / 100,
        vz: Math.round((pod.vz ?? 0) * 100) / 100,
        speedMps: Math.round(pod.speedMps * 100) / 100,
      },
      yaw: Math.round(pod.yaw * 1000) / 1000,
      braking: Boolean(pod.braking),
      stoppedByObstacle: Boolean(pod.stoppedByObstacle),
      blockedByKind: pod.blockedByKind ?? 'none',
      blockedById: pod.blockedById ?? null,
      collisionCount: pod.collisionCount ?? 0,
      dimensions: {
        widthM: PRT_POD_DIMENSIONS.widthM,
        lengthM: PRT_POD_DIMENSIONS.lengthM,
        heightM: PRT_POD_DIMENSIONS.heightM,
      },
      interpolatedFrom: {
        x: Math.round((pod.prevX ?? pod.x) * 100) / 100,
        y: Math.round((pod.prevY ?? pod.y) * 100) / 100,
        z: Math.round((pod.prevZ ?? pod.z) * 100) / 100,
        yaw: Math.round((pod.prevYaw ?? pod.yaw) * 1000) / 1000,
      },
    });
  }
  const activeScratch = runtimeMeta?.scratch ?? defaultScratchByPods.get(pods);
  const perfSrc = activeScratch?.perf;
  const perf: PrtPodPerfSnapshot = perfSrc
    ? {
        simulatedPods: perfSrc.simulatedPods,
        totalFixedStepUpdates: perfSrc.totalFixedStepUpdates,
        dynamicCandidatesBeforeBroadphase: perfSrc.dynamicCandidatesBeforeBroadphase,
        dynamicCandidatesAfterBroadphase: perfSrc.dynamicCandidatesAfterBroadphase,
        pedestrianNarrowphaseChecks: perfSrc.pedestrianNarrowphaseChecks,
        vehicleNarrowphaseChecks: perfSrc.vehicleNarrowphaseChecks,
        podToPodChecks: perfSrc.podToPodChecks,
        staticQueryCount: perfSrc.staticQueryCount,
        staticCandidatesReturned: perfSrc.staticCandidatesReturned,
        obstacleContacts: perfSrc.obstacleContacts,
        lastStepMs: Math.round(perfSrc.lastStepMs * 1000) / 1000,
        avgStepMs: Math.round(perfSrc.avgStepMs * 1000) / 1000,
        maxStepMs: Math.round(perfSrc.maxStepMs * 1000) / 1000,
      }
    : {
        simulatedPods: pods.length,
        totalFixedStepUpdates: 0,
        dynamicCandidatesBeforeBroadphase: 0,
        dynamicCandidatesAfterBroadphase: 0,
        pedestrianNarrowphaseChecks: 0,
        vehicleNarrowphaseChecks: 0,
        podToPodChecks: 0,
        staticQueryCount: 0,
        staticCandidatesReturned: 0,
        obstacleContacts: 0,
        lastStepMs: 0,
        avgStepMs: 0,
        maxStepMs: 0,
      };
  return {
    activeCount: pods.length,
    movingCount,
    brakingCount,
    stoppedCount,
    collisionCount,
    simulationHz: runtimeMeta?.simulationHz ?? 60,
    renderSyncHz: Math.round((runtimeMeta?.renderSyncHz ?? 0) * 10) / 10,
    interpolationEnabled: true,
    lastInterpolationAlpha: Math.round(alpha * 1000) / 1000,
    nearbyCollisionEntities: runtimeMeta?.nearbyCollisionEntities ?? [],
    perf,
    blockedPods,
    pods: podEntries,
  };
}

/** 3 Architectural Skybridges linking neighboring districts at elevated concourse deck Y = 6.2 m */
export const SKYBRIDGES: readonly SkybridgeSpec[] = [
  {
    id: 'sb-cn-pd',
    label: 'Central–Project Skywalk',
    minX: 84,
    maxX: 218,
    minZ: -38,
    maxZ: -30,
    elevationY: MAGLEV_PLATFORM_Y,
    axis: 'x',
    accentKey: 'cyan',
  },
  {
    id: 'sb-ob-ac',
    label: 'Horizon Campus Skybridge',
    minX: 62,
    maxX: 242,
    minZ: -552,
    maxZ: -544,
    elevationY: MAGLEV_PLATFORM_Y,
    axis: 'x',
    accentKey: 'white',
  },
  {
    id: 'sb-ar-cm',
    label: 'Cultural Colonnade Bridge',
    minX: -326,
    maxX: -318,
    minZ: -12,
    maxZ: 248,
    elevationY: MAGLEV_PLATFORM_Y,
    axis: 'z',
    accentKey: 'amber',
  },
];

/** Covered Twin-Lane Moving Walkway linking Central Nexus South Terrace <-> Task Court Plaza */
export const MOVING_WALKWAYS: readonly MovingWalkwaySpec[] = [
  {
    id: 'mw-cn-tc-south',
    label: 'South Express Travelator',
    minX: -3.6,
    maxX: -0.4,
    minZ: 46,
    maxZ: 254,
    elevationY: 0.14,
    vx: 0,
    vz: 3.6,
  },
  {
    id: 'mw-cn-tc-north',
    label: 'North Express Travelator',
    minX: 0.4,
    maxX: 3.6,
    minZ: 46,
    maxZ: 254,
    elevationY: 0.14,
    vx: 0,
    vz: -3.6,
  },
];

/** Orthogonal Illuminated Underground Transit Tunnel (Central Nexus <-> Archive, Y = -4.2 m) */
export const UNDERGROUND_SEGMENTS: readonly UndergroundSegmentSpec[] = [
  {
    id: 'ug-cn-west-gallery',
    label: 'Subterranean Transit Concourse',
    minX: -264,
    maxX: -56,
    minZ: -4.2,
    maxZ: 4.2,
    floorY: UNDERGROUND_FLOOR_Y,
    ceilingY: UNDERGROUND_CEILING_Y,
  },
  {
    id: 'ug-archive-leg',
    label: 'Archive Subterranean Passage',
    minX: -264,
    maxX: -255.6,
    minZ: -65,
    maxZ: 4.2,
    floorY: UNDERGROUND_FLOOR_Y,
    ceilingY: UNDERGROUND_CEILING_Y,
  },
];

/** Physical Escalators connecting Ground Plaza (Y=0) <-> Elevated Platforms/Skybridges (Y=6.2) & Underground (Y=-4.2) */
export function buildEscalatorSpecs(): EscalatorSpec[] {
  const escalators: EscalatorSpec[] = [];

  // 1. One dedicated escalator for every Maglev Station connecting ground plaza up to platform Y=6.2
  for (const st of MAGLEV_STATIONS) {
    if (st.axis === 'z') {
      const sideSign = st.accessSide;
      const minX = sideSign < 0 ? st.x - st.widthM * 0.5 - 14 : st.x + st.widthM * 0.5;
      const maxX = sideSign < 0 ? st.x - st.widthM * 0.5 : st.x + st.widthM * 0.5 + 14;
      escalators.push({
        id: `esc-${st.id}`,
        label: `${st.shortName} Station Escalator`,
        minX,
        maxX,
        minZ: st.z - 2.6,
        maxZ: st.z + 2.6,
        axis: 'x',
        startY: sideSign < 0 ? 0 : MAGLEV_PLATFORM_Y,
        endY: sideSign < 0 ? MAGLEV_PLATFORM_Y : 0,
        assistSpeedMps: 0,
      });
    } else {
      const sideSign = st.accessSide;
      const minZ = sideSign < 0 ? st.z - st.widthM * 0.5 - 14 : st.z + st.widthM * 0.5;
      const maxZ = sideSign < 0 ? st.z - st.widthM * 0.5 : st.z + st.widthM * 0.5 + 14;
      escalators.push({
        id: `esc-${st.id}`,
        label: `${st.shortName} Station Escalator`,
        minX: st.x - 2.6,
        maxX: st.x + 2.6,
        minZ,
        maxZ,
        axis: 'z',
        startY: sideSign < 0 ? 0 : MAGLEV_PLATFORM_Y,
        endY: sideSign < 0 ? MAGLEV_PLATFORM_Y : 0,
        assistSpeedMps: 0,
      });
    }
  }

  // 2. Skybridge access escalators kept cleanly outside every building's exterior shell wall
  escalators.push(
    {
      id: 'esc-sb-cn-pd-east',
      label: 'Project Skywalk Escalator',
      minX: 218,
      maxX: 232,
      minZ: -36.5,
      maxZ: -31.5,
      axis: 'x',
      startY: MAGLEV_PLATFORM_Y,
      endY: 0,
      assistSpeedMps: 0,
    },
    {
      id: 'esc-sb-ob-ac-west',
      label: 'Observatory Skybridge Escalator',
      minX: 48,
      maxX: 62,
      minZ: -550.5,
      maxZ: -545.5,
      axis: 'x',
      startY: 0,
      endY: MAGLEV_PLATFORM_Y,
      assistSpeedMps: 0,
    },
    {
      id: 'esc-sb-ob-ac-east',
      label: 'Academy Skybridge Escalator',
      minX: 242,
      maxX: 256,
      minZ: -550.5,
      maxZ: -545.5,
      axis: 'x',
      startY: MAGLEV_PLATFORM_Y,
      endY: 0,
      assistSpeedMps: 0,
    },
    {
      id: 'esc-sb-ar-cm-north',
      label: 'Archive Bridge Escalator',
      minX: -324.5,
      maxX: -319.5,
      minZ: -26,
      maxZ: -12,
      axis: 'z',
      startY: 0,
      endY: MAGLEV_PLATFORM_Y,
      assistSpeedMps: 0,
    },
    {
      id: 'esc-sb-ar-cm-south',
      label: 'Commons Bridge Escalator',
      minX: -324.5,
      maxX: -319.5,
      minZ: 248,
      maxZ: 262,
      axis: 'z',
      startY: MAGLEV_PLATFORM_Y,
      endY: 0,
      assistSpeedMps: 0,
    },
    // 3. Underground transit portal escalators (Y=0 <-> Y=-4.2), clear of reflecting pools
    {
      id: 'esc-ug-cn',
      label: 'Central Underground Escalator',
      minX: -62.5,
      maxX: -57.5,
      minZ: -18,
      maxZ: -4.2,
      axis: 'z',
      startY: 0,
      endY: UNDERGROUND_FLOOR_Y,
      assistSpeedMps: 0,
    },
    {
      id: 'esc-ug-archive',
      label: 'Archive Underground Escalator',
      minX: -262.5,
      maxX: -257.5,
      minZ: -79,
      maxZ: -65,
      axis: 'z',
      startY: 0,
      endY: UNDERGROUND_FLOOR_Y,
      assistSpeedMps: 0,
    },
  );

  return escalators;
}

export const ESCALATORS: readonly EscalatorSpec[] = buildEscalatorSpecs();

/** Build a coherent, scenic transit journey along REAL elevated viaducts or boulevard pod routes */
export function buildTransitJourney(
  mode: 'maglev' | 'pod',
  fromStationId: string,
  toStationId: string,
): ActiveTransitJourney | null {
  const fromSt = getStationById(fromStationId);
  const toSt = getStationById(toStationId);
  if (!fromSt || !toSt || fromSt.id === toSt.id) return null;

  if (mode === 'pod') {
    const fromPod = PRT_POD_STOPS.find((p) => p.stationId === fromStationId);
    const toPod = PRT_POD_STOPS.find((p) => p.stationId === toStationId);
    if (!fromPod || !toPod) return null;
    // Try direct pod route first
    const direct = PRT_POD_ROUTES.find(
      (r) =>
        (r.fromStopId === fromPod.id && r.toStopId === toPod.id) ||
        (r.fromStopId === toPod.id && r.toStopId === fromPod.id),
    );
    const waypoints = direct
      ? direct.fromStopId === fromPod.id
        ? direct.waypoints
        : [...direct.waypoints].reverse()
      : [
          { x: fromPod.x, y: 0.45, z: fromPod.z },
          { x: (fromPod.x + toPod.x) * 0.5, y: 0.45, z: fromPod.z },
          { x: (fromPod.x + toPod.x) * 0.5, y: 0.45, z: toPod.z },
          { x: toPod.x, y: 0.45, z: toPod.z },
        ];
    const totalLengthM = getPolylineLength(waypoints);
    const durationSec = Math.max(4.5, Math.min(11, totalLengthM / 34));
    return {
      mode: 'pod',
      lineName: 'Personal Rapid Transit',
      fromStationId,
      fromName: fromSt.shortName,
      toStationId,
      toName: toSt.shortName,
      waypoints,
      totalLengthM,
      elapsedSec: 0,
      durationSec,
      cabinHeightOffsetM: 2.65,
    };
  }

  // Maglev journey: find shortest track arc along shared line, or scenic elevated transfer via Central Nexus
  const sharedLine = MAGLEV_LINES.find(
    (l) => l.stationIds.includes(fromStationId) && l.stationIds.includes(toStationId),
  );
  let waypoints: Array<{ x: number; y: number; z: number }>;
  let lineName: string;

  if (sharedLine) {
    lineName = sharedLine.name;
    const stops = getLineStationDistances(sharedLine);
    const sA = stops.find((s) => s.stationId === fromStationId)!;
    const sB = stops.find((s) => s.stationId === toStationId)!;
    const totalLen = getPolylineLength(sharedLine.trackPoints);
    const forwardDist = sB.distM >= sA.distM ? sB.distM - sA.distM : sharedLine.closed ? totalLen - sA.distM + sB.distM : Infinity;
    const backDist = sA.distM >= sB.distM ? sA.distM - sB.distM : sharedLine.closed ? totalLen - sB.distM + sA.distM : Infinity;

    waypoints = [];
    const dir = forwardDist <= backDist ? 1 : -1;
    const segLen = Math.min(forwardDist, backDist);
    const samples = Math.max(12, Math.ceil(segLen / 24));
    for (let i = 0; i <= samples; i++) {
      let d = sA.distM + dir * (i / samples) * segLen;
      if (sharedLine.closed) {
        while (d < 0) d += totalLen;
        while (d >= totalLen) d -= totalLen;
      }
      const p = samplePolyline(sharedLine.trackPoints, d);
      waypoints.push({ x: p.x, y: p.y, z: p.z });
    }
  } else {
    lineName = 'Cross-District Maglev Express';
    const tpA = getStationTrackPoint(fromSt);
    const tpB = getStationTrackPoint(toSt);
    const tpMid = getStationTrackPoint(getStationById('st-central-nexus')!);
    waypoints = [tpA, { x: tpA.x, y: MAGLEV_PLATFORM_Y + 0.1, z: tpMid.z }, tpMid, { x: tpB.x, y: MAGLEV_PLATFORM_Y + 0.1, z: tpMid.z }, tpB];
  }

  const totalLengthM = getPolylineLength(waypoints);
  const durationSec = Math.max(5.2, Math.min(12, totalLengthM / 78));
  return {
    mode: 'maglev',
    lineName,
    fromStationId,
    fromName: fromSt.shortName,
    toStationId,
    toName: toSt.shortName,
    waypoints,
    totalLengthM,
    elapsedSec: 0,
    durationSec,
    cabinHeightOffsetM: 3.1,
  };
}

/** Sample smooth ease-in-out vehicle cabin pose during an active transit journey */
export function sampleTransitJourney(journey: ActiveTransitJourney): {
  x: number;
  y: number;
  z: number;
  yaw: number;
  progress: number;
  etaSec: number;
  done: boolean;
} {
  const rawT = Math.max(0, Math.min(1, journey.elapsedSec / Math.max(0.01, journey.durationSec)));
  // Cubic smoothstep mimics smooth maglev acceleration & station braking
  const easedT = rawT * rawT * (3 - 2 * rawT);
  const p = samplePolyline(journey.waypoints, easedT * journey.totalLengthM);
  return {
    x: p.x,
    y: p.y + journey.cabinHeightOffsetM,
    z: p.z,
    yaw: p.yaw,
    progress: rawT,
    etaSec: Math.max(0, Math.ceil(journey.durationSec - journey.elapsedSec)),
    done: rawT >= 1,
  };
}

/**
 * Append ALL transportation infrastructure colliders, platforms, railings,
 * skybridges, moving walkways, underground tunnels, escalators & station wall terminals
 * directly into the single-source-of-truth PhysicsWorld.
 */
export function appendTransitPhysics(
  physicsWorld: PhysicsWorld,
  interactables: WorldBuildingInteractable[],
): void {
  const colliders: AABBCollider[] = physicsWorld.colliders;
  const stairs: StairVolume[] = physicsWorld.stairs;
  const movingWalkways: MovingWalkwayVolume[] = physicsWorld.movingWalkways ?? [];
  const undergroundZones: UndergroundVolume[] = physicsWorld.undergroundZones ?? [];

  // 1. Maglev Station Elevated Platforms + Edge Safety Railings + Wall Terminals + Boarding Doors
  for (const st of MAGLEV_STATIONS) {
    const platW = st.axis === 'z' ? st.widthM : st.lengthM;
    const platD = st.axis === 'z' ? st.lengthM : st.widthM;
    const slabH = 0.5;
    colliders.push({
      id: `${st.id}:platform`,
      category: 'floor',
      minX: st.x - platW * 0.5,
      maxX: st.x + platW * 0.5,
      minY: MAGLEV_PLATFORM_Y - slabH,
      maxY: MAGLEV_PLATFORM_Y,
      minZ: st.z - platD * 0.5,
      maxZ: st.z + platD * 0.5,
    });

    // End guardrails so players cannot walk off platform ends
    const railH = 1.15;
    if (st.axis === 'z') {
      for (const s of [-1, 1]) {
        colliders.push({
          id: `${st.id}:rail:end:${s}`,
          category: 'railing',
          minX: st.x - platW * 0.5,
          maxX: st.x + platW * 0.5,
          minY: MAGLEV_PLATFORM_Y,
          maxY: MAGLEV_PLATFORM_Y + railH,
          minZ: st.z + s * (platD * 0.5 - 0.15) - 0.15,
          maxZ: st.z + s * (platD * 0.5 - 0.15) + 0.15,
        });
      }
      // Track-side screen guardrail wall (opposite access side)
      const trackSideX = st.x - st.accessSide * (platW * 0.5 - 0.15);
      colliders.push({
        id: `${st.id}:rail:track`,
        category: 'railing',
        minX: trackSideX - 0.2,
        maxX: trackSideX + 0.2,
        minY: MAGLEV_PLATFORM_Y,
        maxY: MAGLEV_PLATFORM_Y + railH,
        minZ: st.z - platD * 0.5,
        maxZ: st.z + platD * 0.5,
      });
    } else {
      for (const s of [-1, 1]) {
        colliders.push({
          id: `${st.id}:rail:end:${s}`,
          category: 'railing',
          minX: st.x + s * (platW * 0.5 - 0.15) - 0.15,
          maxX: st.x + s * (platW * 0.5 - 0.15) + 0.15,
          minY: MAGLEV_PLATFORM_Y,
          maxY: MAGLEV_PLATFORM_Y + railH,
          minZ: st.z - platD * 0.5,
          maxZ: st.z + platD * 0.5,
        });
      }
      const trackSideZ = st.z - st.accessSide * (platD * 0.5 - 0.15);
      colliders.push({
        id: `${st.id}:rail:track`,
        category: 'railing',
        minX: st.x - platW * 0.5,
        maxX: st.x + platW * 0.5,
        minY: MAGLEV_PLATFORM_Y,
        maxY: MAGLEV_PLATFORM_Y + railH,
        minZ: trackSideZ - 0.2,
        maxZ: trackSideZ + 0.2,
      });
    }

    // Physical Station Wall Transit Terminal (elevated concourse platform)
    const termX = st.axis === 'z' ? st.x + st.accessSide * 1.5 : st.x - 10;
    const termZ = st.axis === 'z' ? st.z - 10 : st.z + st.accessSide * 1.5;
    interactables.push({
      id: `${st.id}:terminal`,
      kind: 'transit-terminal',
      label: `${st.shortName} Transit Terminal`,
      subtitle: 'Live departures & maglev directory',
      actionLabel: 'Open terminal',
      worldX: termX,
      worldY: MAGLEV_PLATFORM_Y + 1.55,
      worldZ: termZ,
      floorIndex: 1,
      districtId: st.districtId,
      stationId: st.id,
    });

    // Ground-level station plaza terminal kiosk (convenient access straight off plaza)
    const groundKioskX = st.axis === 'z' ? st.x + st.accessSide * 15 : st.x - 8;
    const groundKioskZ = st.axis === 'z' ? st.z - 8 : st.z + st.accessSide * 15;
    interactables.push({
      id: `${st.id}:terminal-ground`,
      kind: 'transit-terminal',
      label: `${st.shortName} Station Directory`,
      subtitle: 'Maglev departures & PRT routes',
      actionLabel: 'Open terminal',
      worldX: groundKioskX,
      worldY: 1.55,
      worldZ: groundKioskZ,
      floorIndex: 0,
      districtId: st.districtId,
      stationId: st.id,
    });

    // Direct platform maglev boarding gate
    const gateX = st.axis === 'z' ? st.x - st.accessSide * (platW * 0.5 - 1.4) : st.x;
    const gateZ = st.axis === 'z' ? st.z : st.z - st.accessSide * (platD * 0.5 - 1.4);
    interactables.push({
      id: `${st.id}:board`,
      kind: 'maglev-board',
      label: `Board Maglev · ${st.code}`,
      subtitle: st.lines.includes('core-loop') ? 'Core Ring Express' : 'Horizon North Line',
      actionLabel: 'Board train',
      worldX: gateX,
      worldY: MAGLEV_PLATFORM_Y + 1.5,
      worldZ: gateZ,
      floorIndex: 1,
      districtId: st.districtId,
      stationId: st.id,
      lineId: st.lines[0],
    });
  }

  // 2. Personal Rapid-Transit (PRT) Pod Stops
  for (const stop of PRT_POD_STOPS) {
    const destStopId = stop.connectedStopIds[0];
    const destStop = PRT_POD_STOPS.find((p) => p.id === destStopId);
    const destStation = destStop ? getStationById(destStop.stationId) : undefined;
    interactables.push({
      id: `${stop.id}:board`,
      kind: 'pod-board',
      label: stop.label,
      subtitle: destStation ? `Automated pod → ${destStation.shortName}` : 'Automated transit pod',
      actionLabel: destStation ? `Board pod to ${destStation.shortName}` : 'Board pod',
      worldX: stop.x,
      worldY: 1.5,
      worldZ: stop.z,
      floorIndex: 0,
      districtId: stop.districtId,
      stationId: stop.stationId,
      podStopId: stop.id,
      destinationStationId: destStation?.id,
    });
  }

  // 3. Skybridge Walkable Decks & Glass Balustrades
  for (const sb of SKYBRIDGES) {
    colliders.push({
      id: `${sb.id}:deck`,
      category: 'floor',
      minX: sb.minX,
      maxX: sb.maxX,
      minY: sb.elevationY - 0.45,
      maxY: sb.elevationY,
      minZ: sb.minZ,
      maxZ: sb.maxZ,
    });
    if (sb.axis === 'x') {
      for (const z of [sb.minZ, sb.maxZ]) {
        colliders.push({
          id: `${sb.id}:rail:${z}`,
          category: 'railing',
          minX: sb.minX,
          maxX: sb.maxX,
          minY: sb.elevationY,
          maxY: sb.elevationY + 1.2,
          minZ: z - 0.15,
          maxZ: z + 0.15,
        });
      }
    } else {
      for (const x of [sb.minX, sb.maxX]) {
        colliders.push({
          id: `${sb.id}:rail:${x}`,
          category: 'railing',
          minX: x - 0.15,
          maxX: x + 0.15,
          minY: sb.elevationY,
          maxY: sb.elevationY + 1.2,
          minZ: sb.minZ,
          maxZ: sb.maxZ,
        });
      }
    }
  }

  // 4. Moving Walkway Decks + Velocity Propulsion Volumes
  for (const mw of MOVING_WALKWAYS) {
    colliders.push({
      id: `${mw.id}:deck`,
      category: 'floor',
      minX: mw.minX,
      maxX: mw.maxX,
      minY: 0,
      maxY: mw.elevationY,
      minZ: mw.minZ,
      maxZ: mw.maxZ,
    });
    movingWalkways.push({
      id: mw.id,
      minX: mw.minX,
      maxX: mw.maxX,
      minZ: mw.minZ,
      maxZ: mw.maxZ,
      elevationY: mw.elevationY,
      vx: mw.vx,
      vz: mw.vz,
    });
  }

  // 5. Underground Transit Tunnel Concourse Volumes (walkable floor Y = -4.2, enclosed walls & ceiling)
  for (const ug of UNDERGROUND_SEGMENTS) {
    undergroundZones.push({
      id: ug.id,
      minX: ug.minX,
      maxX: ug.maxX,
      minZ: ug.minZ,
      maxZ: ug.maxZ,
      floorY: ug.floorY,
      ceilingY: ug.ceilingY,
    });
    // Subterranean floor slab & ceiling slab
    colliders.push({
      id: `${ug.id}:floor`,
      category: 'floor',
      minX: ug.minX,
      maxX: ug.maxX,
      minY: ug.floorY - 0.4,
      maxY: ug.floorY,
      minZ: ug.minZ,
      maxZ: ug.maxZ,
    });
    colliders.push({
      id: `${ug.id}:ceiling`,
      category: 'ceiling',
      minX: ug.minX,
      maxX: ug.maxX,
      minY: ug.ceilingY,
      maxY: ug.ceilingY + 0.4,
      minZ: ug.minZ,
      maxZ: ug.maxZ,
    });
  }

  // Underground portal stairwells lower ground ceiling so player descends smoothly below Y=0
  for (const esc of ESCALATORS) {
    if (esc.startY < 0 || esc.endY < 0) {
      undergroundZones.push({
        id: `${esc.id}:well`,
        minX: esc.minX - 0.4,
        maxX: esc.maxX + 0.4,
        minZ: esc.minZ - 0.4,
        maxZ: esc.maxZ + 0.4,
        floorY: UNDERGROUND_FLOOR_Y,
        ceilingY: 4.5,
      });
    }
    stairs.push({
      id: esc.id,
      minX: esc.minX,
      maxX: esc.maxX,
      minZ: esc.minZ,
      maxZ: esc.maxZ,
      axis: esc.axis,
      startY: esc.startY,
      endY: esc.endY,
    });
  }

  physicsWorld.movingWalkways = movingWalkways;
  physicsWorld.undergroundZones = undergroundZones;
  appendTransitStructureColliders(physicsWorld);
}
