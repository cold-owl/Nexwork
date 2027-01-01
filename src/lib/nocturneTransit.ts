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
import type {
  AABBCollider,
  MovingWalkwayVolume,
  PhysicsWorld,
  StairVolume,
  UndergroundVolume,
} from './nocturnePhysics';
import type { WorldBuildingInteractable } from './nocturneBuildingSpecs';
import { appendTransitStructureColliders } from './worldCollisionRegistry';

export const MAGLEV_PLATFORM_Y = 6.2;
export const MAGLEV_TRACK_OFFSET_X = 7.4;
export const MAGLEV_TRAIN_CRUISE_MPS = 42;
export const MAGLEV_DWELL_SEC = 5.5;
export const POD_CRUISE_MPS = 20;
export const UNDERGROUND_FLOOR_Y = -4.2;
export const UNDERGROUND_CEILING_Y = -0.3;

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
      { x: 110, y: 0.45, z: -468 },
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
      { x: -130, y: 0.45, z: 242 },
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

export function createInitialPrtPods(): PrtPodState[] {
  return PRT_POD_ROUTES.map((r, idx) => {
    const startD = idx % 2 === 0 ? 0 : getPolylineLength(r.waypoints) * 0.5;
    const p = samplePolyline(r.waypoints, startD);
    return {
      id: `pod-veh-${r.id}`,
      routeId: r.id,
      distanceM: startD,
      direction: idx % 2 === 0 ? 1 : -1,
      speedMps: POD_CRUISE_MPS,
      dwellTimerSec: 0,
      x: p.x,
      y: p.y,
      z: p.z,
      yaw: p.yaw,
    };
  });
}

export function stepPrtPods(pods: PrtPodState[], dtRaw: number): void {
  const dt = Math.max(0, Math.min(0.1, dtRaw));
  if (dt <= 0) return;

  for (const pod of pods) {
    const route = PRT_POD_ROUTES.find((r) => r.id === pod.routeId);
    if (!route) continue;
    const len = getPolylineLength(route.waypoints);
    if (pod.dwellTimerSec > 0) {
      pod.dwellTimerSec = Math.max(0, pod.dwellTimerSec - dt);
      pod.speedMps = 0;
      continue;
    }
    const distToEnd = pod.direction === 1 ? len - pod.distanceM : pod.distanceM;
    const distFromStart = pod.direction === 1 ? pod.distanceM : len - pod.distanceM;
    const edgeDist = Math.min(distToEnd, distFromStart);
    const targetSpeed = edgeDist < 24 ? Math.max(3.5, (edgeDist / 24) * POD_CRUISE_MPS) : POD_CRUISE_MPS;
    const accel = targetSpeed > pod.speedMps ? 9.5 : 13.0;
    if (pod.speedMps < targetSpeed) {
      pod.speedMps = Math.min(targetSpeed, pod.speedMps + accel * dt);
    } else {
      pod.speedMps = Math.max(targetSpeed, pod.speedMps - accel * dt);
    }
    pod.distanceM += pod.direction * pod.speedMps * dt;
    if (pod.distanceM >= len) {
      pod.distanceM = len;
      pod.direction = -1;
      pod.dwellTimerSec = 3.2;
      pod.speedMps = 0;
    } else if (pod.distanceM <= 0) {
      pod.distanceM = 0;
      pod.direction = 1;
      pod.dwellTimerSec = 3.2;
      pod.speedMps = 0;
    }
    const p = samplePolyline(route.waypoints, pod.distanceM);
    pod.x = p.x;
    pod.y = p.y;
    pod.z = p.z;
    pod.yaw = pod.direction === 1 ? p.yaw : p.yaw + Math.PI;
  }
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
