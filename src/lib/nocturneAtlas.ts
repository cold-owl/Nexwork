/**
 * NOCTURNE — Cinematic 3D City Atlas & Building Exploration State Machine.
 *
 * Pure deterministic TypeScript module (zero Three.js / React / DOM imports).
 * Unifies all 9 real districts, real megabuilding geometry (`MEGABUILDING_SPECS`),
 * and canonical endpoint-to-room registry (`DISTRICT_ENDPOINT_ROOMS`) into a
 * continuous two-perspective navigation system:
 *
 *   CITY_ATLAS → BUILDING_HOVER → BUILDING_SELECTED → BUILDING_APPROACH
 *     → BUILDING_OVERVIEW → FLOOR_SELECTION → ROOM_SELECTION
 *     → ROOM_ENTRY → FIRST_PERSON_INTERIOR → RETURN_TO_BUILDING → RETURN_TO_ATLAS
 */

import {
  MASTERPLAN_DISTRICTS,
  getMasterplanCenterWorld,
  getMasterplanDistrictById,
  type MasterplanDistrictId,
} from './nocturneMasterplan';
import {
  MEGABUILDING_SPECS,
  getMegabuildingSpec,
  type BuildingFacadeSide,
  type FloorSpec,
  type MegabuildingSpec,
  type RoomSpec,
} from './nocturneBuildingSpecs';
import {
  DISTRICT_BUILDING_INFO,
  getEndpointRoomsByDistrict,
  resolveEndpointRoomForUrl,
  type RoomArchetype,
  type SpatialEndpointRoom,
} from './nocturneEndpointRegistry';
import type { Vec3 } from './nocturneChoreography';
import { getDistrictById } from './spatialWorld';
import { resolveWorldCameraPreset } from './nocturneCameraPresets';

export type AtlasCameraState =
  | 'CITY_ATLAS'
  | 'BUILDING_HOVER'
  | 'BUILDING_SELECTED'
  | 'BUILDING_APPROACH'
  | 'BUILDING_OVERVIEW'
  | 'FLOOR_SELECTION'
  | 'ROOM_SELECTION'
  | 'ROOM_ENTRY'
  | 'FIRST_PERSON_INTERIOR'
  | 'RETURN_TO_BUILDING'
  | 'RETURN_TO_ATLAS';

export interface AtlasRoomEntry {
  roomId: string;
  name: string;
  floorIndex: number;
  floorLabel: string;
  purpose: string;
  archetype: RoomArchetype | 'atrium';
  route: string;
  workstationLabel: string;
  accentHex: string;
  economyBoundary?: SpatialEndpointRoom['economyBoundary'];
  requiresAuth?: boolean;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  centerLocal: Vec3;
  isAtrium: boolean;
}

export interface AtlasFloorEntry {
  index: number;
  label: string;
  elevationY: number;
  slabThicknessM: number;
  rooms: AtlasRoomEntry[];
}

export interface AtlasBuildingRecord {
  districtId: MasterplanDistrictId;
  buildingId: string;
  code: string;
  name: string;
  districtName: string;
  primaryFunction: string;
  description: string;
  route: string;
  accentHex: string;
  accentKey: MegabuildingSpec['accentKey'];
  style: MegabuildingSpec['style'];
  worldCenter: Vec3;
  widthM: number;
  depthM: number;
  shellHeightM: number;
  entranceSide: BuildingFacadeSide;
  doorWidthM: number;
  doorHeightM: number;
  floors: AtlasFloorEntry[];
  totalRooms: number;
  mainEntranceRoomId: string;
}

export interface AtlasCameraPose {
  position: Vec3;
  target: Vec3;
  fov: number;
}

export interface AtlasTrajectory {
  kind: 'approach' | 'room-entry' | 'return-building' | 'return-atlas';
  districtId: MasterplanDistrictId;
  roomId: string | null;
  positions: Vec3[];
  lookTargets: Vec3[];
  durationSec: number;
  targetStateAfter: AtlasCameraState;
  doorOpenAtProgress?: number;
  arrivalPlayerState?: { x: number; y: number; z: number; yaw: number };
}

export interface AtlasOrbitState {
  target: Vec3;
  radius: number;
  theta: number;
  phi: number;
}

const ACCENT_HEX_BY_KEY: Record<MegabuildingSpec['accentKey'], string> = {
  violet: '#a855f7',
  cyan: '#22d3ee',
  blue: '#3b82f6',
  amber: '#f59e0b',
  white: '#dbeafe',
};

const VALID_TRANSITIONS: Record<AtlasCameraState, readonly AtlasCameraState[]> = {
  CITY_ATLAS: [
    'CITY_ATLAS',
    'BUILDING_HOVER',
    'BUILDING_SELECTED',
    'BUILDING_APPROACH',
    'ROOM_ENTRY',
    'FIRST_PERSON_INTERIOR',
  ],
  BUILDING_HOVER: [
    'CITY_ATLAS',
    'BUILDING_HOVER',
    'BUILDING_SELECTED',
    'BUILDING_APPROACH',
    'FIRST_PERSON_INTERIOR',
  ],
  BUILDING_SELECTED: [
    'CITY_ATLAS',
    'BUILDING_APPROACH',
    'BUILDING_OVERVIEW',
    'RETURN_TO_ATLAS',
  ],
  BUILDING_APPROACH: [
    'BUILDING_OVERVIEW',
    'FLOOR_SELECTION',
    'ROOM_SELECTION',
    'RETURN_TO_ATLAS',
    'CITY_ATLAS',
    'BUILDING_APPROACH',
    'ROOM_ENTRY',
  ],
  BUILDING_OVERVIEW: [
    'BUILDING_OVERVIEW',
    'FLOOR_SELECTION',
    'ROOM_SELECTION',
    'ROOM_ENTRY',
    'RETURN_TO_ATLAS',
    'BUILDING_APPROACH',
    'FIRST_PERSON_INTERIOR',
  ],
  FLOOR_SELECTION: [
    'BUILDING_OVERVIEW',
    'FLOOR_SELECTION',
    'ROOM_SELECTION',
    'ROOM_ENTRY',
    'RETURN_TO_ATLAS',
    'BUILDING_APPROACH',
  ],
  ROOM_SELECTION: [
    'BUILDING_OVERVIEW',
    'FLOOR_SELECTION',
    'ROOM_SELECTION',
    'ROOM_ENTRY',
    'RETURN_TO_ATLAS',
    'BUILDING_APPROACH',
  ],
  ROOM_ENTRY: [
    'FIRST_PERSON_INTERIOR',
    'RETURN_TO_BUILDING',
    'RETURN_TO_ATLAS',
    'ROOM_ENTRY',
  ],
  FIRST_PERSON_INTERIOR: [
    'FIRST_PERSON_INTERIOR',
    'RETURN_TO_BUILDING',
    'RETURN_TO_ATLAS',
    'FLOOR_SELECTION',
    'ROOM_SELECTION',
    'ROOM_ENTRY',
    'BUILDING_APPROACH',
  ],
  RETURN_TO_BUILDING: [
    'BUILDING_OVERVIEW',
    'FLOOR_SELECTION',
    'ROOM_SELECTION',
    'RETURN_TO_ATLAS',
    'BUILDING_APPROACH',
  ],
  RETURN_TO_ATLAS: [
    'CITY_ATLAS',
    'BUILDING_APPROACH',
    'BUILDING_SELECTED',
  ],
};

export function canTransitionAtlasState(from: AtlasCameraState, to: AtlasCameraState): boolean {
  return VALID_TRANSITIONS[from].includes(to);
}

/** True when the high-altitude / exterior Atlas orbit camera owns the viewport */
export function isAtlasCameraOwned(state: AtlasCameraState): boolean {
  return state !== 'FIRST_PERSON_INTERIOR';
}

/** True when the user is viewing the full city overview */
export function isCityOverviewState(state: AtlasCameraState): boolean {
  return state === 'CITY_ATLAS' || state === 'BUILDING_HOVER';
}

/** True when the contextual building-selection HUD should display */
export function isBuildingHudState(state: AtlasCameraState): boolean {
  return (
    state === 'BUILDING_OVERVIEW' ||
    state === 'FLOOR_SELECTION' ||
    state === 'ROOM_SELECTION'
  );
}

function getFacadeOutwardNormal(side: BuildingFacadeSide): { x: number; z: number } {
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

function getDoorCenterLocal(spec: MegabuildingSpec): Vec3 {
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

function mapRoomToAtlasEntry(
  room: RoomSpec,
  floor: FloorSpec,
  spec: MegabuildingSpec,
  endpointsByRoomId: Map<string, SpatialEndpointRoom>,
): AtlasRoomEntry {
  const endpoint = room.endpointId
    ? endpointsByRoomId.get(room.id) ??
      Array.from(endpointsByRoomId.values()).find((e) => e.endpointId === room.endpointId)
    : endpointsByRoomId.get(room.id);

  const cx = (room.minX + room.maxX) * 0.5;
  const cz = (room.minZ + room.maxZ) * 0.5;
  const accentHex = room.accentHex ?? endpoint?.accentHex ?? ACCENT_HEX_BY_KEY[spec.accentKey];
  const isAtrium = room.id.endsWith(':r:atrium') || room.purpose.toLowerCase().includes('atrium');

  return {
    roomId: room.id,
    name: room.name,
    floorIndex: room.floorIndex,
    floorLabel: floor.label,
    purpose: room.purpose,
    archetype: room.archetype ?? endpoint?.roomArchetype ?? 'atrium',
    route: room.route ?? endpoint?.navigationPath ?? spec.route,
    workstationLabel: room.workstationLabel ?? endpoint?.workstationLabel ?? `${room.name} Console`,
    accentHex,
    economyBoundary: endpoint?.economyBoundary,
    requiresAuth: endpoint?.requiresAuth,
    bounds: { minX: room.minX, maxX: room.maxX, minZ: room.minZ, maxZ: room.maxZ },
    centerLocal: { x: cx, y: floor.elevationY, z: cz },
    isAtrium,
  };
}

let _cachedBuildings: AtlasBuildingRecord[] | null = null;

/**
 * Returns the canonical list of all 9 explorable megabuildings derived strictly from
 * `MASTERPLAN_DISTRICTS`, `MEGABUILDING_SPECS`, and `DISTRICT_ENDPOINT_ROOMS`.
 * Zero invented floors, zero orphan rooms.
 */
export function getAtlasBuildings(): readonly AtlasBuildingRecord[] {
  if (_cachedBuildings) return _cachedBuildings;

  _cachedBuildings = MASTERPLAN_DISTRICTS.map((d) => {
    const spec = MEGABUILDING_SPECS.find((s) => s.districtId === d.id)!;
    const info = DISTRICT_BUILDING_INFO[d.id];
    const appDistrict = getDistrictById(d.linkedAppDistrict);
    const endpoints = getEndpointRoomsByDistrict(d.id);
    const endpointsByRoomId = new Map<string, SpatialEndpointRoom>();
    for (const ep of endpoints) {
      endpointsByRoomId.set(ep.roomId, ep);
    }

    const floors: AtlasFloorEntry[] = spec.floors.map((f) => {
      const floorRooms = spec.rooms
        .filter((r) => r.floorIndex === f.index)
        .map((r) => mapRoomToAtlasEntry(r, f, spec, endpointsByRoomId));
      return {
        index: f.index,
        label: f.label,
        elevationY: f.elevationY,
        slabThicknessM: f.slabThicknessM,
        rooms: floorRooms,
      };
    });

    const groundRooms = floors[0]?.rooms ?? [];
    const mainEntranceRoom =
      groundRooms.find((r) => r.isAtrium) ??
      groundRooms[0] ??
      floors.flatMap((f) => f.rooms)[0];

    const totalRooms = floors.reduce((sum, f) => sum + f.rooms.length, 0);

    return {
      districtId: d.id,
      buildingId: info.buildingId,
      code: info.code,
      name: spec.name,
      districtName: info.districtName,
      primaryFunction: appDistrict.purpose,
      description: appDistrict.subtitle + ' ' + d.materials.summary,
      route: spec.route,
      accentHex: ACCENT_HEX_BY_KEY[spec.accentKey],
      accentKey: spec.accentKey,
      style: spec.style,
      worldCenter: { x: spec.worldCenterX, y: 0, z: spec.worldCenterZ },
      widthM: spec.widthM,
      depthM: spec.depthM,
      shellHeightM: spec.shellHeightM,
      entranceSide: spec.entranceSide,
      doorWidthM: spec.doorWidthM,
      doorHeightM: spec.doorHeightM,
      floors,
      totalRooms,
      mainEntranceRoomId: mainEntranceRoom?.roomId ?? `${d.id}:r:atrium`,
    };
  });

  return _cachedBuildings;
}

export function getAtlasBuilding(districtId: MasterplanDistrictId): AtlasBuildingRecord {
  return getAtlasBuildings().find((b) => b.districtId === districtId) ?? getAtlasBuildings()[0];
}

export function getAtlasRoom(
  districtId: MasterplanDistrictId,
  roomId: string,
): { building: AtlasBuildingRecord; floor: AtlasFloorEntry; room: AtlasRoomEntry } | null {
  const building = getAtlasBuilding(districtId);
  for (const floor of building.floors) {
    const room = floor.rooms.find((r) => r.roomId === roomId);
    if (room) return { building, floor, room };
  }
  return null;
}

/**
 * Exact bounding-box center encompassing all 9 districts inside the 6,000 × 6,000 m city.
 * All 9 districts span x ∈ [-325, 670], z ∈ [-555, 320] → center ≈ (172, 0, -118).
 */
export const CITY_ATLAS_CENTER: Vec3 = { x: 165, y: 0, z: -112 };

export const ATLAS_ORBIT_LIMITS = {
  minRadius: 120,
  maxRadius: 1480,
  minPhi: 0.34,
  maxPhi: 1.24,
  panHalfX: 780,
  panHalfZ: 680,
} as const;

export function getCityAtlasDefaultPose(options: { isMobile?: boolean } = {}): AtlasCameraPose {
  if (options.isMobile) {
    return {
      position: { x: -490, y: 690, z: 780 },
      target: { x: CITY_ATLAS_CENTER.x, y: 12, z: CITY_ATLAS_CENTER.z },
      fov: 54,
    };
  }
  return {
    position: { x: -395, y: 505, z: 625 },
    target: { x: CITY_ATLAS_CENTER.x, y: 18, z: CITY_ATLAS_CENTER.z },
    fov: 48,
  };
}

export function clampAtlasOrbit(orbit: AtlasOrbitState): AtlasOrbitState {
  const clampedTarget: Vec3 = {
    x: Math.max(
      CITY_ATLAS_CENTER.x - ATLAS_ORBIT_LIMITS.panHalfX,
      Math.min(CITY_ATLAS_CENTER.x + ATLAS_ORBIT_LIMITS.panHalfX, orbit.target.x),
    ),
    y: Math.max(0, Math.min(80, orbit.target.y)),
    z: Math.max(
      CITY_ATLAS_CENTER.z - ATLAS_ORBIT_LIMITS.panHalfZ,
      Math.min(CITY_ATLAS_CENTER.z + ATLAS_ORBIT_LIMITS.panHalfZ, orbit.target.z),
    ),
  };
  return {
    target: clampedTarget,
    radius: Math.max(ATLAS_ORBIT_LIMITS.minRadius, Math.min(ATLAS_ORBIT_LIMITS.maxRadius, orbit.radius)),
    theta: orbit.theta,
    phi: Math.max(ATLAS_ORBIT_LIMITS.minPhi, Math.min(ATLAS_ORBIT_LIMITS.maxPhi, orbit.phi)),
  };
}

/**
 * Carefully composed exterior viewing pose facing the building's true entrance portal.
 * Desktop offsets the look target gently right so the building frames cleanly beside
 * the right-side contextual HUD; mobile elevates & widens slightly so the building sits
 * cleanly above the bottom drawer.
 */
export function getBuildingExteriorPose(
  districtId: MasterplanDistrictId,
  options: { isMobile?: boolean } = {},
): AtlasCameraPose {
  const b = getAtlasBuilding(districtId);
  const spec = getMegabuildingSpec(districtId);
  const n = getFacadeOutwardNormal(spec.entranceSide);
  const sideX = -n.z;
  const sideZ = n.x;
  const doorLocal = getDoorCenterLocal(spec);
  const halfSpan = Math.max(spec.widthM, spec.depthM) * 0.5;
  const mobile = Boolean(options.isMobile);

  const standOffM = mobile ? halfSpan + 115 : halfSpan + 92;
  const sideAngleM = mobile ? 14 : 26;
  const camY = mobile ? Math.max(38, spec.shellHeightM * 1.1 + 14) : Math.max(28, spec.shellHeightM * 0.85 + 10);

  const position: Vec3 = {
    x: b.worldCenter.x + doorLocal.x + n.x * standOffM + sideX * sideAngleM,
    y: camY,
    z: b.worldCenter.z + doorLocal.z + n.z * standOffM + sideZ * sideAngleM,
  };

  // On desktop, shift target subtly toward screen-right so the building sits cleanly on the left 65%
  const hudShift = mobile ? 0 : 18;
  const lookUpY = mobile ? Math.max(8, spec.shellHeightM * 0.34) : Math.max(12, spec.shellHeightM * 0.42);
  const target: Vec3 = {
    x: b.worldCenter.x + doorLocal.x * 0.35 + sideX * hudShift,
    y: lookUpY,
    z: b.worldCenter.z + doorLocal.z * 0.35 + sideZ * hudShift,
  };

  return {
    position,
    target,
    fov: mobile ? 56 : 48,
  };
}

/**
 * Stage A → B → C → D: Continuous collision-free descent spline from current Atlas/world
 * camera straight down into the selected building's composed external viewing position.
 */
export function buildAtlasToBuildingPath(
  districtId: MasterplanDistrictId,
  startPos: Vec3,
  startTarget: Vec3,
  options: { isMobile?: boolean } = {},
): AtlasTrajectory {
  const b = getAtlasBuilding(districtId);
  const spec = getMegabuildingSpec(districtId);
  const endPose = getBuildingExteriorPose(districtId, options);
  const n = getFacadeOutwardNormal(spec.entranceSide);
  const sideX = -n.z;
  const sideZ = n.x;

  // High clearance midpoint stays well above every building crown & maglev viaduct
  const cruiseClearY = Math.max(
    startPos.y * 0.62,
    spec.shellHeightM + 86,
    endPose.position.y + 42,
  );
  const mid1: Vec3 = {
    x: startPos.x * 0.58 + endPose.position.x * 0.42,
    y: Math.max(cruiseClearY, startPos.y * 0.85),
    z: startPos.z * 0.58 + endPose.position.z * 0.42,
  };
  const approachArc: Vec3 = {
    x: endPose.position.x + n.x * 58 + sideX * 22,
    y: Math.max(endPose.position.y + 28, spec.shellHeightM + 26),
    z: endPose.position.z + n.z * 58 + sideZ * 22,
  };

  const lookMid1: Vec3 = {
    x: startTarget.x * 0.4 + b.worldCenter.x * 0.6,
    y: Math.max(14, b.shellHeightM * 0.5),
    z: startTarget.z * 0.4 + b.worldCenter.z * 0.6,
  };
  const lookMid2: Vec3 = {
    x: b.worldCenter.x * 0.6 + endPose.target.x * 0.4,
    y: Math.max(14, endPose.target.y + 4),
    z: b.worldCenter.z * 0.6 + endPose.target.z * 0.4,
  };

  const dist = Math.hypot(startPos.x - endPose.position.x, startPos.z - endPose.position.z);
  const durationSec = Math.max(1.45, Math.min(2.85, 1.3 + dist / 540));

  return {
    kind: 'approach',
    districtId,
    roomId: null,
    positions: [startPos, mid1, approachArc, endPose.position],
    lookTargets: [startTarget, lookMid1, lookMid2, endPose.target],
    durationSec,
    targetStateAfter: 'BUILDING_OVERVIEW',
  };
}

/**
 * Physically coherent room entry journey passing strictly through the real entrance doorway
 * portal centerline (never clipping walls or roofs) straight to the target room center.
 */
export function buildRoomEntryPath(
  districtId: MasterplanDistrictId,
  roomId: string,
  startPos: Vec3,
  startTarget: Vec3,
): AtlasTrajectory {
  const b = getAtlasBuilding(districtId);
  const spec = getMegabuildingSpec(districtId);
  const match = getAtlasRoom(districtId, roomId);
  const floor = match?.floor ?? b.floors[0];
  const room = match?.room ?? b.floors[0]?.rooms[0];

  const n = getFacadeOutwardNormal(spec.entranceSide);
  const doorLocal = getDoorCenterLocal(spec);
  const doorWorld: Vec3 = {
    x: b.worldCenter.x + doorLocal.x,
    y: 0,
    z: b.worldCenter.z + doorLocal.z,
  };

  const eyeHeight = 1.72;
  const outsideThreshold: Vec3 = {
    x: doorWorld.x + n.x * 16,
    y: 3.1,
    z: doorWorld.z + n.z * 16,
  };
  const doorOutside: Vec3 = {
    x: doorWorld.x + n.x * 5.2,
    y: 2.35,
    z: doorWorld.z + n.z * 5.2,
  };
  const doorInside: Vec3 = {
    x: doorWorld.x - n.x * 7.5,
    y: 2.35,
    z: doorWorld.z - n.z * 7.5,
  };

  // Safe atrium staging point (keeps floor-to-floor lift coherent inside hollow atrium!)
  const atriumStaging: Vec3 = {
    x: b.worldCenter.x,
    y: Math.max(eyeHeight, floor.elevationY + 2.4),
    z: b.worldCenter.z,
  };

  // Use the room's curated HUD presentation preset so every entry ends facing the wall HUD cleanly
  const hudPreset = room ? resolveWorldCameraPreset(districtId, room.roomId, 'hud') : null;
  const rx = room ? Math.max(-spec.widthM * 0.42, Math.min(spec.widthM * 0.42, room.centerLocal.x)) : 0;
  const rz = room ? Math.max(-spec.depthM * 0.42, Math.min(spec.depthM * 0.42, room.centerLocal.z)) : 0;
  const roomWorldY = hudPreset ? hudPreset.floorY : floor.elevationY;
  const roomArrivePos: Vec3 = hudPreset
    ? hudPreset.position
    : {
        x: b.worldCenter.x + rx - n.x * 0.5,
        y: roomWorldY + eyeHeight,
        z: b.worldCenter.z + rz - n.z * 0.5,
      };

  const lookTargetDirX = room && Math.hypot(room.centerLocal.x, room.centerLocal.z) > 1
    ? room.centerLocal.x / Math.hypot(room.centerLocal.x, room.centerLocal.z)
    : -n.x;
  const lookTargetDirZ = room && Math.hypot(room.centerLocal.x, room.centerLocal.z) > 1
    ? room.centerLocal.z / Math.hypot(room.centerLocal.x, room.centerLocal.z)
    : -n.z;
  const roomLookAt: Vec3 = hudPreset
    ? hudPreset.target
    : {
        x: roomArrivePos.x + lookTargetDirX * 14,
        y: roomWorldY + eyeHeight + 0.15,
        z: roomArrivePos.z + lookTargetDirZ * 14,
      };
  const arrivalYaw = Math.atan2(roomLookAt.x - roomArrivePos.x, roomLookAt.z - roomArrivePos.z);

  const positions: Vec3[] =
    floor.index > 0
      ? [startPos, outsideThreshold, doorOutside, doorInside, { x: b.worldCenter.x, y: 2.6, z: b.worldCenter.z }, atriumStaging, roomArrivePos]
      : [startPos, outsideThreshold, doorOutside, doorInside, roomArrivePos];

  const lookTargets: Vec3[] =
    floor.index > 0
      ? [startTarget, doorWorld, doorInside, atriumStaging, atriumStaging, roomLookAt, roomLookAt]
      : [startTarget, { x: doorWorld.x, y: 2.8, z: doorWorld.z }, doorInside, roomLookAt, roomLookAt];

  return {
    kind: 'room-entry',
    districtId,
    roomId: room?.roomId ?? null,
    positions,
    lookTargets,
    durationSec: floor.index > 0 ? 3.4 : 2.7,
    targetStateAfter: 'FIRST_PERSON_INTERIOR',
    doorOpenAtProgress: 0.25,
    arrivalPlayerState: {
      x: roomArrivePos.x,
      y: roomWorldY,
      z: roomArrivePos.z,
      yaw: arrivalYaw,
    },
  };
}

/** Smooth continuous exit back out through the doorway portal to the composed exterior vantage */
export function buildReturnToBuildingPath(
  districtId: MasterplanDistrictId,
  startPos: Vec3,
  startTarget: Vec3,
  options: { isMobile?: boolean } = {},
): AtlasTrajectory {
  const b = getAtlasBuilding(districtId);
  const spec = getMegabuildingSpec(districtId);
  const endPose = getBuildingExteriorPose(districtId, options);
  const n = getFacadeOutwardNormal(spec.entranceSide);
  const doorLocal = getDoorCenterLocal(spec);
  const doorWorld: Vec3 = {
    x: b.worldCenter.x + doorLocal.x,
    y: 2.4,
    z: b.worldCenter.z + doorLocal.z,
  };
  const doorInside: Vec3 = {
    x: doorWorld.x - n.x * 7.5,
    y: 2.5,
    z: doorWorld.z - n.z * 7.5,
  };
  const doorOutside: Vec3 = {
    x: doorWorld.x + n.x * 16,
    y: 5.5,
    z: doorWorld.z + n.z * 16,
  };

  return {
    kind: 'return-building',
    districtId,
    roomId: null,
    positions: [startPos, doorInside, doorWorld, doorOutside, endPose.position],
    lookTargets: [startTarget, doorWorld, doorOutside, endPose.target, endPose.target],
    durationSec: 2.3,
    targetStateAfter: 'BUILDING_OVERVIEW',
    doorOpenAtProgress: 0.1,
  };
}

/** Smooth continuous ascent back from a building (or interior!) up into the elevated City Atlas */
export function buildReturnToAtlasPath(
  districtId: MasterplanDistrictId,
  startPos: Vec3,
  startTarget: Vec3,
  options: { isMobile?: boolean } = {},
): AtlasTrajectory {
  const b = getAtlasBuilding(districtId);
  const spec = getMegabuildingSpec(districtId);
  const endPose = getCityAtlasDefaultPose(options);
  const n = getFacadeOutwardNormal(spec.entranceSide);
  const doorLocal = getDoorCenterLocal(spec);

  const inBuildingXZ =
    Math.abs(startPos.x - b.worldCenter.x) < spec.widthM * 0.52 &&
    Math.abs(startPos.z - b.worldCenter.z) < spec.depthM * 0.52 &&
    startPos.y < spec.shellHeightM;

  const doorInside: Vec3 = {
    x: b.worldCenter.x + doorLocal.x - n.x * 7.5,
    y: 2.5,
    z: b.worldCenter.z + doorLocal.z - n.z * 7.5,
  };
  const doorWorld: Vec3 = {
    x: b.worldCenter.x + doorLocal.x,
    y: 2.5,
    z: b.worldCenter.z + doorLocal.z,
  };
  const doorOutside: Vec3 = {
    x: b.worldCenter.x + doorLocal.x + n.x * 16,
    y: 5.5,
    z: b.worldCenter.z + doorLocal.z + n.z * 16,
  };

  const exitClear: Vec3 = inBuildingXZ
    ? {
        x: b.worldCenter.x + doorLocal.x + n.x * 48,
        y: Math.max(24, spec.shellHeightM + 14),
        z: b.worldCenter.z + doorLocal.z + n.z * 48,
      }
    : {
        x: startPos.x * 0.72 + endPose.position.x * 0.28,
        y: Math.max(startPos.y + 85, spec.shellHeightM + 110),
        z: startPos.z * 0.72 + endPose.position.z * 0.28,
      };

  const climbMid: Vec3 = {
    x: exitClear.x * 0.5 + endPose.position.x * 0.5,
    y: Math.max(exitClear.y + 120, endPose.position.y * 0.72),
    z: exitClear.z * 0.5 + endPose.position.z * 0.5,
  };

  // Exit through the exact same physical portal used by room entry. A direct
  // room-to-exterior chord can clip the nearest side wall when the room is offset.
  const positions: Vec3[] = inBuildingXZ
    ? [startPos, doorInside, doorWorld, doorOutside, exitClear, climbMid, endPose.position]
    : [startPos, exitClear, climbMid, endPose.position];

  const lookTargets: Vec3[] = inBuildingXZ
    ? [
        startTarget,
        doorWorld,
        { x: doorWorld.x, y: 3.0, z: doorWorld.z },
        { x: doorOutside.x + n.x * 5, y: 9, z: doorOutside.z + n.z * 5 },
        { x: b.worldCenter.x, y: 22, z: b.worldCenter.z },
        {
          x: b.worldCenter.x * 0.4 + endPose.target.x * 0.6,
          y: 22,
          z: b.worldCenter.z * 0.4 + endPose.target.z * 0.6,
        },
        endPose.target,
      ]
    : [
        startTarget,
        { x: b.worldCenter.x, y: 22, z: b.worldCenter.z },
        {
          x: b.worldCenter.x * 0.4 + endPose.target.x * 0.6,
          y: 22,
          z: b.worldCenter.z * 0.4 + endPose.target.z * 0.6,
        },
        endPose.target,
      ];

  return {
    kind: 'return-atlas',
    districtId,
    roomId: null,
    positions,
    lookTargets,
    durationSec: inBuildingXZ ? 2.9 : 2.25,
    targetStateAfter: 'CITY_ATLAS',
    doorOpenAtProgress: inBuildingXZ ? 0.16 : undefined,
  };
}

/** Resolve any live application URL/deep link to its matching building, floor, and real room */
export function resolveAtlasRoomForRoute(
  pathname: string,
  search = '',
): { building: AtlasBuildingRecord; floor: AtlasFloorEntry; room: AtlasRoomEntry } | null {
  const ep = resolveEndpointRoomForUrl(pathname, search);
  if (!ep) return null;
  const exact = getAtlasRoom(ep.districtId, ep.roomId);
  if (exact) return exact;
  const b = getAtlasBuilding(ep.districtId);
  const f = b.floors.find((fl) => fl.index === ep.floorIndex) ?? b.floors[0];
  const r = f?.rooms[0];
  if (!f || !r) return null;
  return { building: b, floor: f, room: r };
}

/** Find a building safely by ID (returns null for invalid destinations instead of crashing) */
export function findAtlasBuildingById(id: string | null | undefined): AtlasBuildingRecord | null {
  if (!id) return null;
  return getAtlasBuildings().find((b) => b.districtId === id || b.buildingId === id) ?? null;
}

export function getDistrictWorldCenter(districtId: MasterplanDistrictId): Vec3 {
  const c = getMasterplanCenterWorld(getMasterplanDistrictById(districtId));
  return { x: c.x, y: 0, z: c.z };
}
