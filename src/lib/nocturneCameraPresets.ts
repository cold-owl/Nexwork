/**
 * NOCTURNE — Phase 3 Cinematic Room Camera Presets, HUD Framing & Transition Math.
 *
 * Pure deterministic TypeScript module (zero Three.js / React / DOM imports).
 * Extends the existing Nocturne Atlas, Room Composition, and Choreography systems
 * with 6 room-specific camera presets per room, safe wall/display standoff clamping,
 * smooth FOV interpolation curves, and reduced-motion-aware transition timings.
 */

import type { MasterplanDistrictId } from './nocturneMasterplan';
import type {
  RoomCompositionSpec,
  CompositionFurniturePlacement,
} from './nocturneRoomComposition';
import { getMegabuildingSpec, type BuildingFacadeSide, type MegabuildingSpec } from './nocturneBuildingSpecs';
import type { Vec3 } from './nocturneChoreography';

export type RoomCameraPresetId =
  | 'establishing'
  | 'entry'
  | 'hud'
  | 'workstation'
  | 'inspection'
  | 'exit';

export interface RoomCameraPoseLocal {
  id: RoomCameraPresetId;
  label: string;
  description: string;
  camLocal: Vec3;
  lookLocal: Vec3;
  fov: number;
  /** Optional world-space focus label (e.g. "Bookshelf", "Trophy Case"). */
  focusTargetLabel?: string;
}

export interface RoomCameraPoseWorld {
  position: Vec3;
  target: Vec3;
  fov: number;
  roomId: string;
  districtId: MasterplanDistrictId;
  presetId: RoomCameraPresetId;
  floorY: number;
}

export interface PresetTransitionSpec {
  id: string;
  from: { position: Vec3; target: Vec3; fov: number };
  to: { position: Vec3; target: Vec3; fov: number };
  controlPositions: Vec3[];
  controlTargets: Vec3[];
  durationSec: number;
  presetId: RoomCameraPresetId | 'return' | 'custom';
  roomId: string | null;
  districtId: MasterplanDistrictId | null;
  floorY: number;
}

export interface CinematicEntryPath {
  kind: 'cinematic-room-entry';
  districtId: MasterplanDistrictId;
  roomId: string;
  positions: Vec3[];
  lookTargets: Vec3[];
  fovStops: number[];
  durationSec: number;
  doorOpenAtProgress: number;
  floorY: number;
  arrivalPose: RoomCameraPoseWorld;
  targetPresetId: RoomCameraPresetId;
}

export const ROOM_CAMERA_PRESET_ORDER: readonly RoomCameraPresetId[] = [
  'establishing',
  'entry',
  'hud',
  'workstation',
  'inspection',
  'exit',
] as const;

export const ROOM_CAMERA_PRESET_SHORT_LABELS: Record<RoomCameraPresetId, string> = {
  establishing: 'Wide',
  entry: 'Entry',
  hud: 'HUD',
  workstation: 'Desk',
  inspection: 'Detail',
  exit: 'Exit',
};

const WALL_MARGIN_M = 1.05;
const MIN_HUD_STANDOFF_M = 3.2;

function clamp(val: number, min: number, max: number): number {
  if (min >= max) return (min + max) * 0.5;
  return Math.max(min, Math.min(max, val));
}

function getFacadeNormal(side: BuildingFacadeSide): { x: number; z: number } {
  switch (side) {
    case 'north':
      return { x: 0, z: -1 };
    case 'south':
      return { x: 0, z: 1 };
    case 'east':
      return { x: 1, z: 0 };
    case 'west':
      return { x: -1, z: 0 };
  }
}

function getDoorLocalCenter(spec: MegabuildingSpec): Vec3 {
  const hw = spec.widthM * 0.5;
  const hd = spec.depthM * 0.5;
  switch (spec.entranceSide) {
    case 'north':
      return { x: 0, y: 0, z: -hd };
    case 'south':
      return { x: 0, y: 0, z: hd };
    case 'east':
      return { x: hw, y: 0, z: 0 };
    case 'west':
      return { x: -hw, y: 0, z: 0 };
  }
}

function formatFurnitureLabel(kind: CompositionFurniturePlacement['kind']): string {
  switch (kind) {
    case 'bookshelf':
      return 'Archive Shelves';
    case 'trophy-case':
      return 'Trophy Display';
    case 'server-rack':
      return 'Server Array';
    case 'pedestal':
      return 'Exhibition Pedestal';
    case 'lecture-row':
      return 'Lecture Seating';
    case 'sofa-cluster':
      return 'Lounge Seating';
    case 'planter':
      return 'Botanical Planter';
    case 'table':
      return 'Collaboration Table';
    case 'bench':
      return 'Gallery Bench';
    default:
      return 'Architectural Detail';
  }
}

function pickSecondaryInspectionObject(comp: RoomCompositionSpec): CompositionFurniturePlacement | null {
  const priority: CompositionFurniturePlacement['kind'][] = [
    'trophy-case',
    'bookshelf',
    'server-rack',
    'pedestal',
    'lecture-row',
    'sofa-cluster',
    'table',
    'planter',
    'bench',
  ];
  for (const kind of priority) {
    const found = comp.furniture.find(
      (f) => f.role !== 'primary' && f.kind === kind,
    );
    if (found) return found;
  }
  return comp.furniture.find((f) => f.role !== 'primary') ?? null;
}

/** Deterministic subtle lateral preference per room so adjacent rooms don't share identical angles. */
function roomLateralSign(roomId: string): number {
  let hash = 0;
  for (let i = 0; i < roomId.length; i++) {
    hash = (hash * 31 + roomId.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) % 2 === 0 ? 1 : -1;
}

/** Strictly clamp a local camera position inside room walls and clear of the wall HUD plane. */
export function clampLocalCameraToRoom(
  comp: RoomCompositionSpec,
  pos: Vec3,
  enforceHudStandoff = true,
): Vec3 {
  const { minX, maxX, minZ, maxZ, floorY, heightM } = comp.dimensions;
  const x = clamp(pos.x, minX + WALL_MARGIN_M, maxX - WALL_MARGIN_M);
  let z = clamp(pos.z, minZ + WALL_MARGIN_M, maxZ - WALL_MARGIN_M);

  if (enforceHudStandoff) {
    const inward = comp.hudMount.normal.z >= 0 ? 1 : -1;
    const hudZ = comp.hudMount.localCenter.z;
    if (inward > 0 && z < hudZ + MIN_HUD_STANDOFF_M) {
      z = Math.min(maxZ - WALL_MARGIN_M, hudZ + MIN_HUD_STANDOFF_M);
    } else if (inward < 0 && z > hudZ - MIN_HUD_STANDOFF_M) {
      z = Math.max(minZ + WALL_MARGIN_M, hudZ - MIN_HUD_STANDOFF_M);
    }
  }

  const y = clamp(pos.y, floorY + 1.25, floorY + Math.max(2.2, heightM - 0.55));
  return { x, y, z };
}

const PRESET_CLEAR_RADIUS_M = 0.52;

function getFurnitureWorldHalfExtents(f: CompositionFurniturePlacement): { hw: number; hd: number } {
  const rot = f.rotationY ?? 0;
  const c = Math.abs(Math.cos(rot));
  const s = Math.abs(Math.sin(rot));
  return {
    hw: (f.w * c + f.d * s) * 0.5,
    hd: (f.w * s + f.d * c) * 0.5,
  };
}

function overlapsCollidingFurniture(
  comp: RoomCompositionSpec,
  x: number,
  z: number,
  radius = PRESET_CLEAR_RADIUS_M,
): boolean {
  const floorY = comp.dimensions.floorY;
  const playerMinY = floorY + 0.25;
  const playerMaxY = floorY + 1.72;
  for (const f of comp.furniture) {
    if (!f.collides) continue;
    const fMinY = floorY + (f.baseY ?? 0);
    const fMaxY = fMinY + f.h;
    if (fMaxY <= playerMinY || fMinY >= playerMaxY) continue;
    const { hw, hd } = getFurnitureWorldHalfExtents(f);
    const cx = clamp(x, f.x - hw, f.x + hw);
    const cz = clamp(z, f.z - hd, f.z + hd);
    const dx = x - cx;
    const dz = z - cz;
    if (dx * dx + dz * dz < radius * radius) {
      return true;
    }
  }
  return false;
}

/**
 * Clamp a preset camera/player spawn inside room walls and, if it collides with
 * any furniture AABB, deterministically nudge it to the nearest clear aisle position.
 * Already-clear positions are returned completely unchanged.
 */
function resolveClearPresetPos(
  comp: RoomCompositionSpec,
  pos: Vec3,
  inwardDir: number,
  enforceHudStandoff = true,
): Vec3 {
  const base = clampLocalCameraToRoom(comp, pos, enforceHudStandoff);
  if (!overlapsCollidingFurniture(comp, base.x, base.z)) {
    return base;
  }

  // First try stepping along the room's primary depth axis (preferring inward toward open aisle)
  const stepOffsets = [0.6, 1.0, 1.4, 1.9, 2.5, 3.2, 4.0, 5.0, 6.0];
  for (const dist of stepOffsets) {
    const candidates: Array<[number, number]> = [
      [base.x, base.z + inwardDir * dist],
      [base.x, base.z - inwardDir * dist],
      [base.x + dist, base.z],
      [base.x - dist, base.z],
      [base.x + dist * 0.7, base.z + inwardDir * dist * 0.7],
      [base.x - dist * 0.7, base.z + inwardDir * dist * 0.7],
      [base.x + dist * 0.7, base.z - inwardDir * dist * 0.7],
      [base.x - dist * 0.7, base.z - inwardDir * dist * 0.7],
    ];
    for (const [cx, cz] of candidates) {
      const clamped = clampLocalCameraToRoom(comp, { x: cx, y: base.y, z: cz }, enforceHudStandoff);
      if (!overlapsCollidingFurniture(comp, clamped.x, clamped.z)) {
        return clamped;
      }
    }
  }

  // Fallback fine grid scan across room aisle centered on desired position
  let best: Vec3 = base;
  let bestDistSq = Infinity;
  const { minX, maxX, minZ, maxZ } = comp.dimensions;
  for (let gx = minX + WALL_MARGIN_M; gx <= maxX - WALL_MARGIN_M; gx += 0.85) {
    for (let gz = minZ + WALL_MARGIN_M; gz <= maxZ - WALL_MARGIN_M; gz += 0.85) {
      const candidate = clampLocalCameraToRoom(comp, { x: gx, y: base.y, z: gz }, enforceHudStandoff);
      if (overlapsCollidingFurniture(comp, candidate.x, candidate.z)) continue;
      const dSq = (candidate.x - base.x) ** 2 + (candidate.z - base.z) ** 2;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        best = candidate;
      }
    }
  }
  return best;
}

/**
 * Derive all 6 distinct cinematic camera presets strictly from the room's composition spec.
 * Preserves Phase 1's exact pixel-aligned CSS3D wall pose for `pd-discovery-gallery`.
 */
export function buildRoomCameraPresets(
  comp: RoomCompositionSpec,
): Record<RoomCameraPresetId, RoomCameraPoseLocal> {
  const { minX, maxX, minZ, maxZ, floorY, widthM, depthM } = comp.dimensions;
  const isAtrium = comp.roomId === 'cn-arrival-atrium' || comp.roomId === 'ac-entrance';
  const isNorth = isAtrium
    ? comp.roomId === 'cn-arrival-atrium'
    : comp.hudMount.wall === 'north';
  const inwardDir = isNorth ? 1 : -1; // +Z for north-wall rooms, -Z for south-wall rooms
  const hudZ = comp.hudMount.localCenter.z;
  const hudX = comp.hudMount.localCenter.x;
  const hudY = comp.hudMount.localCenter.y;
  const ws = comp.primaryWorkstation;
  const latSign = roomLateralSign(comp.roomId);
  const isLivePortalRoom = comp.hudMount.usesLivePortalFrame;

  const doorZ = isNorth ? maxZ - 1.35 : minZ + 1.35;
  const roomCx = (minX + maxX) * 0.5;

  // 1. Wide architectural establishing shot from the far diagonal corner
  const estSideX = latSign * Math.min(widthM * 0.34, 8.2);
  const estCam = resolveClearPresetPos(comp, {
    x: roomCx + estSideX,
    y: floorY + Math.min(2.15, comp.dimensions.heightM * 0.44),
    z: doorZ - inwardDir * 0.65,
  }, inwardDir, !isAtrium);

  // 2. Room-entry doorway threshold shot guiding the eye inward onto the wall HUD
  const entryCam = resolveClearPresetPos(comp, {
    x: isLivePortalRoom ? hudX + 1.8 : roomCx - latSign * Math.min(1.4, widthM * 0.1),
    y: floorY + 1.68,
    z: doorZ - inwardDir * 0.35,
  }, inwardDir, !isAtrium);

  // 3. Crisp HUD presentation shot framing the entire wall display + architectural context
  const idealHudDist = isAtrium
    ? 8.5
    : Math.max(
        MIN_HUD_STANDOFF_M + 1.8,
        Math.min(depthM - 2.6, Math.max(comp.hudMount.widthM * 0.86, 5.4)),
      );
  const hudCam: Vec3 = isLivePortalRoom
    ? { x: -25.6, y: 1.64, z: -34.75 }
    : isAtrium
      ? resolveClearPresetPos(comp, {
          x: hudX + latSign * 1.4,
          y: floorY + 1.78,
          z: hudZ + inwardDir * idealHudDist,
        }, inwardDir, false)
      : resolveClearPresetPos(comp, {
          x: comp.cameraPose.camLocal.x,
          y: comp.cameraPose.camLocal.y,
          z: isNorth
            ? Math.max(comp.cameraPose.camLocal.z, hudZ + idealHudDist)
            : Math.min(comp.cameraPose.camLocal.z, hudZ - idealHudDist),
        }, inwardDir, true);
  const hudLook: Vec3 = isLivePortalRoom
    ? { x: -25.6, y: 1.98, z: hudZ }
    : { x: comp.cameraPose.lookLocal.x, y: comp.cameraPose.lookLocal.y, z: hudZ };

  // 4. Workstation close-up angled cleanly beside the desk/console keeping the HUD visible behind
  const wsOffsetSide = -latSign * Math.min(2.05, Math.max(1.25, ws.w * 0.65));
  const wsCam = resolveClearPresetPos(
    comp,
    {
      x: ws.x + wsOffsetSide,
      y: floorY + 1.54,
      z: ws.z + inwardDir * Math.max(2.3, ws.d * 1.45),
    },
    inwardDir,
    true,
  );
  const wsLook: Vec3 = {
    x: ws.x * 0.65 + hudX * 0.35,
    y: floorY + Math.min(1.58, ws.h + 0.58),
    z: ws.z * 0.6 + hudZ * 0.4,
  };

  // 5. Secondary object inspection shot (bookshelf / trophy case / server rack / pedestal / lecture rows)
  const targetObj = pickSecondaryInspectionObject(comp);
  const inspObjPos: Vec3 = targetObj
    ? { x: targetObj.x, y: floorY + Math.min(1.65, targetObj.h * 0.62), z: targetObj.z }
    : { x: roomCx + latSign * Math.min(3.5, widthM * 0.25), y: floorY + 1.45, z: (minZ + maxZ) * 0.5 };
  const inspToCenterX = roomCx - inspObjPos.x;
  const inspToCenterZ = ((minZ + maxZ) * 0.5) - inspObjPos.z;
  const inspLen = Math.hypot(inspToCenterX, inspToCenterZ) || 1;
  const inspDist = targetObj ? Math.max(3.1, Math.min(5.2, Math.max(targetObj.w, targetObj.d) * 1.35 + 1.8)) : 3.8;
  const inspCam = resolveClearPresetPos(
    comp,
    {
      x: inspObjPos.x + (inspToCenterX / inspLen) * inspDist,
      y: floorY + 1.62,
      z: inspObjPos.z + (inspToCenterZ / inspLen) * inspDist,
    },
    inwardDir,
    false,
  );

  // 6. Exit & return shot positioned near the workstation facing back out through the doorway
  const exitCam = resolveClearPresetPos(
    comp,
    {
      x: hudX + latSign * 1.2,
      y: floorY + 1.68,
      z: hudZ + inwardDir * Math.min(depthM * 0.48, 6.2),
    },
    inwardDir,
    true,
  );
  const exitLook: Vec3 = {
    x: roomCx,
    y: floorY + 1.62,
    z: isNorth ? maxZ + 2.0 : minZ - 2.0,
  };

  return {
    establishing: {
      id: 'establishing',
      label: 'Wide Establishing',
      description: `Full architectural view of ${comp.roomName}`,
      camLocal: estCam,
      lookLocal: { x: (hudX + ws.x) * 0.5, y: hudY - 0.15, z: hudZ },
      fov: 66,
    },
    entry: {
      id: 'entry',
      label: 'Room Entry',
      description: `Arrival view entering ${comp.roomName} from the doorway`,
      camLocal: entryCam,
      lookLocal: { x: hudX, y: hudY, z: hudZ },
      fov: 62,
    },
    hud: {
      id: 'hud',
      label: 'HUD Display',
      description: `Unobstructed framing of the ${comp.roomName} wall display`,
      camLocal: hudCam,
      lookLocal: hudLook,
      fov: isLivePortalRoom ? 58 : 60,
    },
    workstation: {
      id: 'workstation',
      label: 'Workstation',
      description: `Close-up on ${comp.primaryWorkstation.label} with display context`,
      camLocal: wsCam,
      lookLocal: wsLook,
      fov: 54,
      focusTargetLabel: comp.primaryWorkstation.label,
    },
    inspection: {
      id: 'inspection',
      label: targetObj ? formatFurnitureLabel(targetObj.kind) : 'Detail View',
      description: targetObj
        ? `Inspecting ${formatFurnitureLabel(targetObj.kind)} inside ${comp.roomName}`
        : `Secondary architectural inspection inside ${comp.roomName}`,
      camLocal: inspCam,
      lookLocal: inspObjPos,
      fov: 55,
      focusTargetLabel: targetObj ? formatFurnitureLabel(targetObj.kind) : undefined,
    },
    exit: {
      id: 'exit',
      label: 'Exit View',
      description: `Looking toward the exit of ${comp.roomName}`,
      camLocal: exitCam,
      lookLocal: exitLook,
      fov: 62,
    },
  };
}

/** Convert a local room preset to world coordinates using its megabuilding world center. */
export function resolveWorldCameraPreset(
  districtId: MasterplanDistrictId,
  roomId: string,
  presetId: RoomCameraPresetId,
): RoomCameraPoseWorld | null {
  const spec = getMegabuildingSpec(districtId);
  const comp = spec.compositions.find((c) => c.roomId === roomId);
  if (!comp) return null;
  const presets = buildRoomCameraPresets(comp);
  const preset = presets[presetId];
  return {
    position: {
      x: spec.worldCenterX + preset.camLocal.x,
      y: preset.camLocal.y,
      z: spec.worldCenterZ + preset.camLocal.z,
    },
    target: {
      x: spec.worldCenterX + preset.lookLocal.x,
      y: preset.lookLocal.y,
      z: spec.worldCenterZ + preset.lookLocal.z,
    },
    fov: preset.fov,
    roomId,
    districtId,
    presetId,
    floorY: comp.dimensions.floorY,
  };
}

/** Interpolate a smooth FOV curve across normalized progress t ∈ [0, 1]. */
export function sampleFovCurve(fovStops: readonly number[], t: number): number {
  if (fovStops.length === 0) return 58;
  if (fovStops.length === 1) return fovStops[0];
  const clamped = clamp(t, 0, 1);
  const scaled = clamped * (fovStops.length - 1);
  const idx = Math.min(fovStops.length - 2, Math.floor(scaled));
  const local = scaled - idx;
  // Smoothstep blend inside each segment
  const s = local * local * (3 - 2 * local);
  return fovStops[idx] + (fovStops[idx + 1] - fovStops[idx]) * s;
}

/** Compute reduced-motion-safe duration in seconds. */
export function resolveTransitionDuration(baseSec: number, reducedMotion: boolean): number {
  if (reducedMotion) return 0;
  return Math.max(0.2, baseSec);
}

/**
 * Build a smooth interruptible camera transition between any two world poses.
 * Automatically arcs subtly over longer interior/exterior spans so the camera glides organically.
 */
export function buildPresetTransitionPath(
  from: { position: Vec3; target: Vec3; fov: number },
  to: { position: Vec3; target: Vec3; fov: number },
  options: {
    presetId: RoomCameraPresetId | 'return' | 'custom';
    roomId: string | null;
    districtId: MasterplanDistrictId | null;
    floorY: number;
    reducedMotion: boolean;
    baseDurationSec?: number;
  },
): PresetTransitionSpec {
  const dist = Math.hypot(
    to.position.x - from.position.x,
    to.position.y - from.position.y,
    to.position.z - from.position.z,
  );
  const midLift = dist > 6 ? Math.min(0.45, dist * 0.03) : 0;
  const midPos: Vec3 = {
    x: (from.position.x + to.position.x) * 0.5,
    y: (from.position.y + to.position.y) * 0.5 + midLift,
    z: (from.position.z + to.position.z) * 0.5,
  };
  const midTgt: Vec3 = {
    x: (from.target.x + to.target.x) * 0.5,
    y: (from.target.y + to.target.y) * 0.5,
    z: (from.target.z + to.target.z) * 0.5,
  };
  const defaultDuration = options.baseDurationSec ?? clamp(0.65 + dist / 18, 0.65, 1.45);
  return {
    id: `${options.presetId}:${Date.now()}`,
    from,
    to,
    controlPositions: [from.position, midPos, to.position],
    controlTargets: [from.target, midTgt, to.target],
    durationSec: resolveTransitionDuration(defaultDuration, options.reducedMotion),
    presetId: options.presetId,
    roomId: options.roomId,
    districtId: options.districtId,
    floorY: options.floorY,
  };
}

/**
 * Full cinematic room entry trajectory from ANY starting point:
 * - Outside the building → exterior reveal → approach → doorway open & pass → atrium → room `entry` → glides onto `hud` preset.
 * - Already inside the same building → smooth interior corridor glide → room `entry` → `hud` preset.
 */
export function buildCinematicRoomEntryToHudPath(
  districtId: MasterplanDistrictId,
  roomId: string,
  startPos: Vec3,
  startTarget: Vec3,
  startFov: number,
  options: { reducedMotion?: boolean; targetPresetId?: RoomCameraPresetId } = {},
): CinematicEntryPath | null {
  const spec = getMegabuildingSpec(districtId);
  const comp = spec.compositions.find((c) => c.roomId === roomId);
  if (!comp) return null;
  const presets = buildRoomCameraPresets(comp);
  const targetPresetId = options.targetPresetId ?? 'hud';
  const entryPreset = presets.entry;
  const finalPreset = presets[targetPresetId];

  const toWorld = (v: Vec3): Vec3 => ({
    x: spec.worldCenterX + v.x,
    y: v.y,
    z: spec.worldCenterZ + v.z,
  });

  const entryPosW = toWorld(entryPreset.camLocal);
  const entryLookW = toWorld(entryPreset.lookLocal);
  const finalPosW = toWorld(finalPreset.camLocal);
  const finalLookW = toWorld(finalPreset.lookLocal);

  const insideSameBuilding =
    Math.abs(startPos.x - spec.worldCenterX) <= spec.widthM * 0.54 &&
    Math.abs(startPos.z - spec.worldCenterZ) <= spec.depthM * 0.54 &&
    startPos.y <= spec.shellHeightM + 1.5;

  const n = getFacadeNormal(spec.entranceSide);
  const doorLocal = getDoorLocalCenter(spec);
  const doorWorld: Vec3 = {
    x: spec.worldCenterX + doorLocal.x,
    y: 2.35,
    z: spec.worldCenterZ + doorLocal.z,
  };

  let positions: Vec3[];
  let lookTargets: Vec3[];
  let fovStops: number[];
  let baseDurationSec: number;
  let doorOpenAtProgress = 0.24;

  const stopsAtEntry = targetPresetId === 'entry';

  if (insideSameBuilding) {
    // Already inside the same megabuilding: glide cleanly across atrium/floor to entry (and optional HUD)
    const sameFloor = Math.abs(startPos.y - (comp.dimensions.floorY + 1.68)) < 2.4;
    if (sameFloor) {
      positions = stopsAtEntry ? [startPos, entryPosW] : [startPos, entryPosW, finalPosW];
      lookTargets = stopsAtEntry ? [startTarget, entryLookW] : [startTarget, entryLookW, finalLookW];
      fovStops = stopsAtEntry ? [startFov, entryPreset.fov] : [startFov, entryPreset.fov, finalPreset.fov];
      baseDurationSec = stopsAtEntry ? 1.15 : 1.45;
      doorOpenAtProgress = 1;
    } else {
      const atriumLow: Vec3 = { x: spec.worldCenterX, y: startPos.y, z: spec.worldCenterZ };
      const atriumHigh: Vec3 = { x: spec.worldCenterX, y: comp.dimensions.floorY + 2.2, z: spec.worldCenterZ };
      positions = stopsAtEntry
        ? [startPos, atriumLow, atriumHigh, entryPosW]
        : [startPos, atriumLow, atriumHigh, entryPosW, finalPosW];
      lookTargets = stopsAtEntry
        ? [startTarget, atriumHigh, entryLookW, entryLookW]
        : [startTarget, atriumHigh, entryLookW, entryLookW, finalLookW];
      fovStops = stopsAtEntry
        ? [startFov, 64, 64, entryPreset.fov]
        : [startFov, 64, 64, entryPreset.fov, finalPreset.fov];
      baseDurationSec = stopsAtEntry ? 1.85 : 2.15;
      doorOpenAtProgress = 1;
    }
  } else {
    // Full exterior approach → entrance architecture → pass doorway → atrium → room entry (→ optional HUD display)
    const outsideApproach: Vec3 = {
      x: doorWorld.x + n.x * 24,
      y: Math.max(4.5, Math.min(12, spec.shellHeightM * 0.28)),
      z: doorWorld.z + n.z * 24,
    };
    const doorOutside: Vec3 = { x: doorWorld.x + n.x * 6.5, y: 2.35, z: doorWorld.z + n.z * 6.5 };
    const doorInside: Vec3 = { x: doorWorld.x - n.x * 7.2, y: 2.35, z: doorWorld.z - n.z * 7.2 };
    const atriumStage: Vec3 = {
      x: spec.worldCenterX,
      y: comp.dimensions.floorY + 2.2,
      z: spec.worldCenterZ,
    };
    if (stopsAtEntry) {
      positions =
        comp.floorIndex > 0
          ? [startPos, outsideApproach, doorOutside, doorInside, { x: spec.worldCenterX, y: 2.6, z: spec.worldCenterZ }, atriumStage, entryPosW]
          : [startPos, outsideApproach, doorOutside, doorInside, entryPosW];
      lookTargets =
        comp.floorIndex > 0
          ? [startTarget, doorWorld, doorInside, atriumStage, atriumStage, entryLookW, entryLookW]
          : [startTarget, doorWorld, doorInside, entryLookW, entryLookW];
      fovStops =
        comp.floorIndex > 0
          ? [startFov, 50, 56, 62, 64, 62, entryPreset.fov]
          : [startFov, 50, 56, 62, entryPreset.fov];
      baseDurationSec = comp.floorIndex > 0 ? 2.9 : 2.35;
    } else {
      positions =
        comp.floorIndex > 0
          ? [startPos, outsideApproach, doorOutside, doorInside, { x: spec.worldCenterX, y: 2.6, z: spec.worldCenterZ }, atriumStage, entryPosW, finalPosW]
          : [startPos, outsideApproach, doorOutside, doorInside, entryPosW, finalPosW];
      lookTargets =
        comp.floorIndex > 0
          ? [startTarget, doorWorld, doorInside, atriumStage, atriumStage, entryLookW, finalLookW, finalLookW]
          : [startTarget, doorWorld, doorInside, entryLookW, finalLookW, finalLookW];
      fovStops =
        comp.floorIndex > 0
          ? [startFov, 50, 56, 62, 64, 62, entryPreset.fov, finalPreset.fov]
          : [startFov, 50, 56, 62, entryPreset.fov, finalPreset.fov];
      baseDurationSec = comp.floorIndex > 0 ? 3.2 : 2.65;
    }
    doorOpenAtProgress = 0.2;
  }

  return {
    kind: 'cinematic-room-entry',
    districtId,
    roomId,
    positions,
    lookTargets,
    fovStops,
    durationSec: resolveTransitionDuration(baseDurationSec, Boolean(options.reducedMotion)),
    doorOpenAtProgress,
    floorY: comp.dimensions.floorY,
    targetPresetId,
    arrivalPose: {
      position: finalPosW,
      target: finalLookW,
      fov: finalPreset.fov,
      roomId,
      districtId,
      presetId: targetPresetId,
      floorY: comp.dimensions.floorY,
    },
  };
}
