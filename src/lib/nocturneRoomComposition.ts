/**
 * NOCTURNE — Architectural Room Composition Specifications (All 9 Districts · All 79 Rooms).
 *
 * Pure TypeScript module (zero Three.js or DOM imports).
 * Drives the reusable procedural interior kit (`nocturneArchitectureKit.ts`),
 * physical wall-mounted HUD frames, furniture clearances, lighting moods,
 * ceiling treatments, and guaranteed unobstructed camera viewing poses.
 */

import type { MasterplanDistrictId } from './nocturneMasterplan';
import {
  computeRoomBoundsInBuilding,
  NOCTURNE_ENDPOINT_ROOMS,
  type RoomArchetype,
  type RoomLightingMood,
  type SpatialEndpointRoom,
} from './nocturneEndpointRegistry';
import {
  COMMUNITY_THEATRE_ROOM_ID,
  COMMUNITY_THEATRE_STAGE,
} from './communityTheatre.ts';
import {
  getBuildingEntranceCorridorBounds,
  intersectsLocalXZBounds,
  type LocalXZBounds,
} from './worldGeometryManifest.ts';

export type CompositionFurnitureKind =
  | 'desk'
  | 'table'
  | 'chair'
  | 'bench'
  | 'bookshelf'
  | 'server-rack'
  | 'pedestal'
  | 'trophy-case'
  | 'lecture-row'
  | 'planter'
  | 'counter'
  | 'kiosk'
  | 'console'
  | 'podium'
  | 'sofa-cluster';

export type CeilingStyle =
  | 'coffered'
  | 'steel-truss'
  | 'acoustic-baffle'
  | 'vault-rib'
  | 'skylight-grid'
  | 'timber-slat';

export interface CompositionVec3 {
  x: number;
  y: number;
  z: number;
}

export interface CompositionFurniturePlacement {
  id: string;
  kind: CompositionFurnitureKind;
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  /** Y-axis rotation in radians (0 = faces +Z south, Math.PI = faces -Z north). */
  rotationY: number;
  role: 'primary' | 'secondary' | 'seating' | 'storage' | 'display' | 'foliage';
  collides: boolean;
  /** Optional local elevation above floorY (e.g. speaker podium resting on a raised stage). */
  baseY?: number;
}

export interface CompositionPropPlacement {
  id: string;
  kind: 'area-rug' | 'standing-lamp' | 'wall-pinboard' | 'directional-sign' | 'wall-pilaster' | 'floor-inlay';
  x: number;
  y: number;
  z: number;
  w: number;
  d: number;
  h: number;
  rotationY: number;
  accentHex?: string;
}

export interface DistrictArchitecturalIdentity {
  districtId: MasterplanDistrictId;
  title: string;
  architecturalCharacter: string;
  ceilingStyle: CeilingStyle;
  primaryTrimHex: string;
  secondaryTrimHex: string;
  rugBaseHex: string;
  rugBorderHex: string;
  lightingTempHex: string;
  fillLightHex: string;
  hasPanoramicWindows: boolean;
  dadoHeightM: number;
  bezelStyle: 'civic-bronze' | 'studio-titanium' | 'ops-slate' | 'archive-walnut' | 'observatory-brass' | 'commons-oak' | 'arena-graphite' | 'exchange-marble' | 'academy-ash';
}

export const DISTRICT_ARCHITECTURAL_IDENTITIES: Record<MasterplanDistrictId, DistrictArchitecturalIdentity> = {
  'central-nexus': {
    districtId: 'central-nexus',
    title: 'Civic Rotunda & Arrival Hall',
    architecturalCharacter: 'Warm travertine civic hall with grand orientation wall, limestone pilasters, and coffered beams.',
    ceilingStyle: 'coffered',
    primaryTrimHex: '#9c7c48',
    secondaryTrimHex: '#c8bfb0',
    rugBaseHex: '#5c556e',
    rugBorderHex: '#b89a64',
    lightingTempHex: '#fff0d6',
    fillLightHex: '#d9e0f0',
    hasPanoramicWindows: false,
    dadoHeightM: 1.2,
    bezelStyle: 'civic-bronze',
  },
  'project-district': {
    districtId: 'project-district',
    title: 'Titanium Studio Pavilion',
    architecturalCharacter: 'Cantilevered studio bays with exposed trusses, brushed titanium exhibition frames, and drafting tables.',
    ceilingStyle: 'steel-truss',
    primaryTrimHex: '#22d3ee',
    secondaryTrimHex: '#334155',
    rugBaseHex: '#384654',
    rugBorderHex: '#22d3ee',
    lightingTempHex: '#f0f9ff',
    fillLightHex: '#cbe4f4',
    hasPanoramicWindows: true,
    dadoHeightM: 0.95,
    bezelStyle: 'studio-titanium',
  },
  'task-court': {
    districtId: 'task-court',
    title: 'Operations & Workflow Court',
    architecturalCharacter: 'Acoustic-baffled workflow hall with dual-console stations and wide telemetry wall displays.',
    ceilingStyle: 'acoustic-baffle',
    primaryTrimHex: '#8b5cf6',
    secondaryTrimHex: '#2e2a40',
    rugBaseHex: '#3e3852',
    rugBorderHex: '#8b5cf6',
    lightingTempHex: '#ede9fe',
    fillLightHex: '#c8d0ea',
    hasPanoramicWindows: false,
    dadoHeightM: 1.05,
    bezelStyle: 'ops-slate',
  },
  archive: {
    districtId: 'archive',
    title: 'Knowledge & Stacks Library',
    architecturalCharacter: 'Warm walnut reading rooms with full-height stocked shelves, brass study lamps, and timber dado wainscoting.',
    ceilingStyle: 'vault-rib',
    primaryTrimHex: '#d97706',
    secondaryTrimHex: '#5a3e28',
    rugBaseHex: '#5c3c31',
    rugBorderHex: '#d9a452',
    lightingTempHex: '#ffdfaa',
    fillLightHex: '#e6d2b4',
    hasPanoramicWindows: false,
    dadoHeightM: 1.35,
    bezelStyle: 'archive-walnut',
  },
  observatory: {
    districtId: 'observatory',
    title: 'Horizon Observatory Complex',
    architecturalCharacter: 'Panoramic skylight bays with brass viewing plinths and wide horizon timeline walls.',
    ceilingStyle: 'skylight-grid',
    primaryTrimHex: '#38bdf8',
    secondaryTrimHex: '#6c7a89',
    rugBaseHex: '#3c4c5c',
    rugBorderHex: '#93c5fd',
    lightingTempHex: '#e0f2fe',
    fillLightHex: '#cce4f6',
    hasPanoramicWindows: true,
    dadoHeightM: 0.85,
    bezelStyle: 'observatory-brass',
  },
  commons: {
    districtId: 'commons',
    title: 'Timber Commons & Forum',
    architecturalCharacter: 'Welcoming oak gathering halls with meeting tables, soft lounge clusters, and abundant indoor foliage.',
    ceilingStyle: 'timber-slat',
    primaryTrimHex: '#10b981',
    secondaryTrimHex: '#7d5a3b',
    rugBaseHex: '#4f5a4f',
    rugBorderHex: '#a58b66',
    lightingTempHex: '#fff4de',
    fillLightHex: '#dae6d8',
    hasPanoramicWindows: true,
    dadoHeightM: 1.1,
    bezelStyle: 'commons-oak',
  },
  frontier: {
    districtId: 'frontier',
    title: 'Competitive Arena & Hall',
    architecturalCharacter: 'High-contrast graphite arena bays with rankings walls, illuminated trophy cases, and spectator benches.',
    ceilingStyle: 'steel-truss',
    primaryTrimHex: '#f59e0b',
    secondaryTrimHex: '#1f2937',
    rugBaseHex: '#333642',
    rugBorderHex: '#f59e0b',
    lightingTempHex: '#fef3c7',
    fillLightHex: '#cbd5e1',
    hasPanoramicWindows: false,
    dadoHeightM: 1.0,
    bezelStyle: 'arena-graphite',
  },
  exchange: {
    districtId: 'exchange',
    title: 'Reserve & Advisory Hall',
    architecturalCharacter: 'Refined marble-topped service counters, brass divider fins, and private consultation booths.',
    ceilingStyle: 'coffered',
    primaryTrimHex: '#b8944c',
    secondaryTrimHex: '#2f3640',
    rugBaseHex: '#3f464f',
    rugBorderHex: '#c8a65a',
    lightingTempHex: '#fff0d4',
    fillLightHex: '#d8dee8',
    hasPanoramicWindows: false,
    dadoHeightM: 1.25,
    bezelStyle: 'exchange-marble',
  },
  'the-academy': {
    districtId: 'the-academy',
    title: 'Academy University Complex',
    architecturalCharacter: 'Tiered lecture halls, coding laboratories with server bays, mentor study shelves, and sunlit library wings.',
    ceilingStyle: 'timber-slat',
    primaryTrimHex: '#3b82f6',
    secondaryTrimHex: '#6e5239',
    rugBaseHex: '#3a465c',
    rugBorderHex: '#60a5fa',
    lightingTempHex: '#eff6ff',
    fillLightHex: '#dbeafe',
    hasPanoramicWindows: true,
    dadoHeightM: 1.15,
    bezelStyle: 'academy-ash',
  },
};

export interface RoomCompositionSpec {
  roomId: string;
  endpointId: string;
  route: string;
  roomName: string;
  districtId: MasterplanDistrictId;
  floorIndex: number;
  archetype: RoomArchetype;
  districtIdentity: DistrictArchitecturalIdentity;
  dimensions: {
    widthM: number;
    depthM: number;
    heightM: number;
    areaSqM: number;
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
    floorY: number;
  };
  hudMount: {
    wall: 'north' | 'south';
    localCenter: CompositionVec3;
    normal: CompositionVec3;
    rotationY: number;
    widthM: number;
    heightM: number;
    accentHex: string;
    bezelStyle: DistrictArchitecturalIdentity['bezelStyle'];
    /** True when the live React CSS3D portal owns this wall's bezel (Phase 1: pd-discovery-gallery). */
    usesLivePortalFrame: boolean;
  };
  cameraPose: {
    camLocal: CompositionVec3;
    lookLocal: CompositionVec3;
    fov: number;
  };
  primaryWorkstation: CompositionFurniturePlacement & { label: string };
  furniture: CompositionFurniturePlacement[];
  secondaryProps: CompositionPropPlacement[];
  ceilingDetails: {
    style: CeilingStyle;
    beamCount: number;
    pendantCount: number;
    elevationY: number;
  };
  wallDetails: {
    dadoHeightM: number;
    trimHex: string;
    accentPanelCount: number;
    hasPanoramicWindows: boolean;
    framingAccentHex: string;
  };
  lighting: {
    mood: RoomLightingMood;
    colorHex: string;
    fillHex: string;
    intensity: number;
    accentHex: string;
  };
  focalPoint: string;
  walkingClearance: {
    entranceAxisClear: boolean;
    minAisleWidthM: number;
    circulationPath: string;
  };
}

export interface BuildingGeometryInput {
  districtId: MasterplanDistrictId;
  widthM: number;
  depthM: number;
  atriumWidthM: number;
  atriumDepthM: number;
  wallThicknessM: number;
  floorHeightM: number;
  entranceSide: 'north' | 'south' | 'east' | 'west';
  doorWidthM?: number;
  shellHeightM?: number;
  floorsCount?: number;
  slabThicknessM?: number;
}

function getRotatedPlacementBounds(placement: {
  x: number;
  z: number;
  w: number;
  d: number;
  rotationY: number;
}): LocalXZBounds {
  const cos = Math.abs(Math.cos(placement.rotationY));
  const sin = Math.abs(Math.sin(placement.rotationY));
  const halfX = (placement.w * cos + placement.d * sin) * 0.5;
  const halfZ = (placement.w * sin + placement.d * cos) * 0.5;
  return {
    minX: placement.x - halfX,
    maxX: placement.x + halfX,
    minZ: placement.z - halfZ,
    maxZ: placement.z + halfZ,
  };
}

function getLightingIntensity(mood: RoomLightingMood): number {
  switch (mood) {
    case 'studio-crisp':
      return 0.98;
    case 'civic-neutral':
      return 0.92;
    case 'observatory-cool':
      return 0.9;
    case 'focused-amber':
      return 0.86;
    case 'warm-library':
      return 0.82;
    case 'vault-quiet':
      return 0.72;
    case 'arena-electric':
      return 0.96;
  }
}

function getFocalDescription(room: SpatialEndpointRoom): string {
  switch (room.roomArchetype) {
    case 'exhibition-gallery':
      return `Illuminated exhibition wall paired with display pedestals and ${room.workstationLabel.toLowerCase()}`;
    case 'planning-table':
      return `Broad drafting collaboration table framed beneath pendant lamps and ${room.workstationLabel.toLowerCase()}`;
    case 'kanban-court':
      return `Wide operational workflow display backed by dual command consoles`;
    case 'archive-stacks':
      return `Floor-to-ceiling book stacks flanking a warm reading aisle`;
    case 'reading-room':
      return `Quiet study tables with brass lamps bordered by stocked timber bookshelves`;
    case 'mentor-study':
      return `Intimate seminar table, bookshelf alcoves, and warm lamp glow`;
    case 'lecture-hall':
      return `Speaker podium facing tiered timber lecture seating rows`;
    case 'coding-lab':
      return `Dual workstation coding benches with adjacent server equipment rack`;
    case 'server-bay':
      return `Anodized server rack aisle paired with diagnostics console`;
    case 'trophy-gallery':
      return `Glass-and-bronze trophy cabinet alongside illuminated ranking pedestals`;
    case 'arena-bay':
    case 'ranked-lobby':
      return `Competitive console deck bordered by rankings display wall and spectator benches`;
    case 'wallet-vault':
    case 'commerce-exchange':
      return `Marble-topped service counter with brass divider rail and isolated terminal kiosks`;
    case 'timeline-gallery':
      return `Horizon timeline wall anchored by brass viewing pedestals and observation bench`;
    case 'forum-lounge':
      return `Warm lounge seating cluster around low table and indoor planters`;
    case 'meeting-room':
      return `Conference table with seating overlooking the room display wall`;
    case 'reception-desk':
    case 'command-atrium':
      return `Central orientation desk overlooking the civic information wall`;
    case 'admin-ops':
      return `High-security command deck flanked by monitoring racks`;
    default:
      return `Dedicated ${room.workstationLabel.toLowerCase()} anchored against the ${room.roomName} display wall`;
  }
}

/**
 * Clamp a furniture item strictly inside room bounds while keeping a clean wall margin.
 */
function clampX(val: number, halfW: number, minX: number, maxX: number, margin = 0.7): number {
  const lo = minX + halfW + margin;
  const hi = maxX - halfW - margin;
  if (lo >= hi) return (minX + maxX) * 0.5;
  return Math.max(lo, Math.min(hi, val));
}

function clampZ(val: number, halfD: number, minZ: number, maxZ: number, margin = 0.7): number {
  const lo = minZ + halfD + margin;
  const hi = maxZ - halfD - margin;
  if (lo >= hi) return (minZ + maxZ) * 0.5;
  return Math.max(lo, Math.min(hi, val));
}

/**
 * Build a complete, collision-aware architectural composition spec for any registered room.
 */
export function buildRoomComposition(
  room: SpatialEndpointRoom,
  bldg: BuildingGeometryInput,
): RoomCompositionSpec {
  const identity = DISTRICT_ARCHITECTURAL_IDENTITIES[room.districtId];
  const bounds = computeRoomBoundsInBuilding(
    room,
    bldg.widthM,
    bldg.depthM,
    bldg.atriumWidthM,
    bldg.atriumDepthM,
    bldg.wallThicknessM,
  );
  const entranceCorridor = room.floorIndex === 0
    ? getBuildingEntranceCorridorBounds({
        widthM: bldg.widthM,
        depthM: bldg.depthM,
        atriumWidthM: bldg.atriumWidthM,
        atriumDepthM: bldg.atriumDepthM,
        doorWidthM: bldg.doorWidthM ?? 8.4,
        entranceSide: bldg.entranceSide,
      })
    : null;
  const floorY = room.floorIndex * bldg.floorHeightM;
  const slabThick = bldg.slabThicknessM ?? 0.48;
  const isTopFloor =
    bldg.floorsCount !== undefined &&
    bldg.shellHeightM !== undefined &&
    room.floorIndex >= bldg.floorsCount - 1;
  const ceilingDatumY = isTopFloor
    ? bldg.shellHeightM!
    : (room.floorIndex + 1) * bldg.floorHeightM - slabThick;
  const clearHeightM = Math.max(3.6, ceilingDatumY - floorY);
  const rMinX = bounds.minX;
  const rMaxX = bounds.maxX;
  const rMinZ = bounds.minZ;
  const rMaxZ = bounds.maxZ;
  const rW = Math.max(6, rMaxX - rMinX);
  const rD = Math.max(6, rMaxZ - rMinZ);
  const rCx = bounds.centerX;
  const rCz = bounds.centerZ;
  const isAtrium = room.roomId === 'cn-arrival-atrium' || room.roomId === 'ac-entrance';
  const isNorthBand = bounds.doorFacing === 'south';
  // Freestanding atrium kiosks sit opposite the camera side: cn-arrival-atrium (-12 → faces +Z), ac-entrance (+12 → faces -Z).
  const isHudFacingPosZ = isAtrium ? room.roomId === 'cn-arrival-atrium' : isNorthBand;
  const hudWall: 'north' | 'south' = isHudFacingPosZ ? 'north' : 'south';
  const hudDirZ = isHudFacingPosZ ? 1 : -1; // points inward from HUD display toward viewer
  const backWallZ = isNorthBand
    ? -(bldg.depthM * 0.5 - bldg.wallThicknessM * 0.5)
    : bldg.depthM * 0.5 - bldg.wallThicknessM * 0.5;
  const hudWallZ = isAtrium
    ? (room.roomId === 'cn-arrival-atrium' ? -12.0 : 12.0)
    : backWallZ + hudDirZ * 0.18;

  // Match Phase 1 live CSS3D portal coordinates verbatim for pd-discovery-gallery
  const isLivePortalRoom = room.roomId === 'pd-discovery-gallery';
  const hudW = isLivePortalRoom
    ? 6.6
    : Math.min(7.2, Math.max(3.8, rW * 0.54));
  const hudH = isLivePortalRoom
    ? 3.2
    : Math.min(3.2, Math.max(2.15, clearHeightM * 0.62));
  const hudCenterY = isLivePortalRoom ? 2.05 : floorY + Math.min(2.2, 0.55 + hudH * 0.5);
  const roomPortalWidthM = rW >= 7.5
    ? Math.min(5.2, Math.max(3.4, rW * 0.44))
    : 0;
  const roomFrontZ = isNorthBand ? rMaxZ - 0.25 : rMinZ + 0.25;
  const roomDoorApproachDepthM = Math.min(5.0, Math.max(3.0, rD * 0.38));
  const roomDoorApproach = !isAtrium && roomPortalWidthM > 0
    ? {
        minX: rCx - roomPortalWidthM * 0.5 - 0.45,
        maxX: rCx + roomPortalWidthM * 0.5 + 0.45,
        minZ: isNorthBand ? roomFrontZ - roomDoorApproachDepthM : roomFrontZ - 0.3,
        maxZ: isNorthBand ? roomFrontZ + 0.3 : roomFrontZ + roomDoorApproachDepthM,
      }
    : null;

  const overlapsEntranceAxis = Boolean(
    entranceCorridor &&
    !isAtrium &&
    intersectsLocalXZBounds(
      { minX: rMinX, maxX: rMaxX, minZ: rMinZ, maxZ: rMaxZ },
      entranceCorridor,
    ),
  );

  // Primary workstation offset cleanly off entrance axis when needed
  const wsKind: CompositionFurnitureKind =
    room.roomArchetype === 'planning-table' || room.roomArchetype === 'meeting-room' || room.roomArchetype === 'timeline-gallery'
      ? 'table'
      : room.roomArchetype === 'commerce-exchange' || room.roomArchetype === 'reception-desk' || room.roomArchetype === 'catalog-desk' || room.roomArchetype === 'wallet-vault'
        ? 'counter'
        : room.roomArchetype === 'auth-kiosk' || room.roomArchetype === 'private-booth'
          ? 'kiosk'
          : room.roomArchetype === 'lecture-hall'
            ? 'podium'
            : 'console';

  const wsW = Math.min(
    wsKind === 'table' ? 4.4 : wsKind === 'counter' ? 4.2 : wsKind === 'podium' ? 1.5 : 3.4,
    Math.max(1.4, rW * 0.34),
  );
  const wsD = wsKind === 'table' ? 1.85 : wsKind === 'counter' ? 1.25 : wsKind === 'podium' ? 0.95 : 1.25;
  const wsH = wsKind === 'kiosk' ? 1.45 : wsKind === 'table' ? 0.86 : wsKind === 'podium' ? 1.18 : 1.12;

  const entryHalfWidthX = entranceCorridor
    ? (entranceCorridor.maxX - entranceCorridor.minX) * 0.5
    : 0;
  const entrySideSign = rCx >= 0 ? 1 : -1;
  const workstationEntryClearanceX =
    entryHalfWidthX + wsW * 0.5 + 0.3;
  const rawWsX = isAtrium
    ? -11.5
    : overlapsEntranceAxis
      ? rCx + entrySideSign * Math.max(
          Math.min(5.8, rW * 0.34),
          Math.min(workstationEntryClearanceX, Math.max(4.8, rW * 0.42)),
        )
      : rCx;
  const rawWsZ = isAtrium
    ? (room.roomId === 'cn-arrival-atrium' ? 4.5 : -4.5)
    : isNorthBand
      ? rMinZ + Math.min(4.8, rD * 0.35)
      : rMaxZ - Math.min(4.8, rD * 0.35);

  const wsX = isAtrium ? rawWsX : clampX(rawWsX, wsW * 0.5, rMinX, rMaxX, 1.2);
  const wsZ = isAtrium ? rawWsZ : clampZ(rawWsZ, wsD * 0.5, rMinZ, rMaxZ, 2.2);
  const wsRotY = isNorthBand ? 0 : Math.PI;

  const isOnTheatreStage =
    room.roomId === COMMUNITY_THEATRE_ROOM_ID &&
    wsZ >= COMMUNITY_THEATRE_STAGE.z - COMMUNITY_THEATRE_STAGE.d * 0.5 &&
    wsZ <= COMMUNITY_THEATRE_STAGE.z + COMMUNITY_THEATRE_STAGE.d * 0.5 &&
    Math.abs(wsX - COMMUNITY_THEATRE_STAGE.x) <= COMMUNITY_THEATRE_STAGE.w * 0.5;
  const wsBaseY = isOnTheatreStage ? COMMUNITY_THEATRE_STAGE.h : undefined;

  const primaryWorkstation: CompositionFurniturePlacement & { label: string } = {
    id: `${room.roomId}:ws`,
    kind: wsKind,
    x: wsX,
    z: wsZ,
    w: wsW,
    d: wsD,
    h: wsH,
    rotationY: wsRotY,
    role: 'primary',
    collides: true,
    ...(wsBaseY !== undefined ? { baseY: wsBaseY } : {}),
    label: room.workstationLabel,
  };

  const furniture: CompositionFurniturePlacement[] = [primaryWorkstation];
  const secondaryProps: CompositionPropPlacement[] = [];

  const overlapsExistingFurniture = (candidate: LocalXZBounds, clearanceM = 0.08): boolean => {
    const padded: LocalXZBounds = {
      minX: candidate.minX - clearanceM,
      maxX: candidate.maxX + clearanceM,
      minZ: candidate.minZ - clearanceM,
      maxZ: candidate.maxZ + clearanceM,
    };
    return furniture.some((existing) =>
      intersectsLocalXZBounds(padded, getRotatedPlacementBounds(existing)),
    );
  };

  const addFurn = (
    item: Omit<CompositionFurniturePlacement, 'id'>,
    suffix: string,
    opts?: { skipIfOverlaps?: boolean; clearanceM?: number },
  ) => {
    // Keep strictly inside non-atrium room bounds using TRUE rotated half-extents.
    const cos = Math.abs(Math.cos(item.rotationY));
    const sin = Math.abs(Math.sin(item.rotationY));
    const rotHalfX = (item.w * cos + item.d * sin) * 0.5;
    const rotHalfZ = (item.w * sin + item.d * cos) * 0.5;
    const fx = isAtrium ? item.x : clampX(item.x, rotHalfX, rMinX, rMaxX, 0.72);
    const fz = isAtrium ? item.z : clampZ(item.z, rotHalfZ, rMinZ, rMaxZ, 0.85);
    const footprint = getRotatedPlacementBounds({ ...item, x: fx, z: fz });
    if (
      (entranceCorridor && intersectsLocalXZBounds(footprint, entranceCorridor)) ||
      (roomDoorApproach && intersectsLocalXZBounds(footprint, roomDoorApproach))
    ) return;
    if (opts?.skipIfOverlaps && overlapsExistingFurniture(footprint, opts.clearanceM ?? 0.25)) {
      return;
    }
    furniture.push({ ...item, id: `${room.roomId}:${suffix}`, x: fx, z: fz });
  };

  const addProp = (prop: Omit<CompositionPropPlacement, 'id'>, suffix: string) => {
    // Both furniture and visual props use the same exact rotated-footprint test.
    const footprint = getRotatedPlacementBounds(prop);
    if (
      (entranceCorridor && intersectsLocalXZBounds(footprint, entranceCorridor)) ||
      (roomDoorApproach && intersectsLocalXZBounds(footprint, roomDoorApproach))
    ) return;
    secondaryProps.push({ ...prop, id: `${room.roomId}:prop:${suffix}` });
  };

  // Floor area rug anchoring the focal zone (zero collision; skipped inside Community Theatre stage zone so rug never clips stage lip)
  if (!isAtrium && room.roomId !== COMMUNITY_THEATRE_ROOM_ID && rW >= 7 && rD >= 8) {
    addProp(
      {
        kind: 'area-rug',
        x: wsX,
        y: floorY + 0.015,
        z: isNorthBand ? wsZ + 1.1 : wsZ - 1.1,
        w: Math.min(rW - 2.6, Math.max(4.4, wsW + 3.2)),
        d: Math.min(rD - 4.2, Math.max(3.6, wsD + 3.4)),
        h: 0.025,
        rotationY: 0,
        accentHex: identity.rugBorderHex,
      },
      'rug',
    );
  }

  // Indoor planters flanking wide room corners/entrances for organic human scale
  if (rW >= 9.5 && !isAtrium) {
    const cornerZ = isNorthBand ? rMinZ + 1.35 : rMaxZ - 1.35;
    addFurn(
      {
        kind: 'planter',
        x: rMinX + 1.35,
        z: cornerZ,
        w: 0.92,
        d: 0.92,
        h: 1.45,
        rotationY: 0,
        role: 'foliage',
        collides: true,
      },
      'planter-l',
    );
    if (rW >= 15) {
      addFurn(
        {
          kind: 'planter',
          x: rMaxX - 1.35,
          z: cornerZ,
          w: 0.92,
          d: 0.92,
          h: 1.45,
          rotationY: 0,
          role: 'foliage',
          collides: true,
        },
        'planter-r',
      );
    }
  }

  // Warm standing lamp beside focal workstation in study/lounge/archive/exchange spaces
  if (
    !isAtrium &&
    rW >= 8 &&
    (room.districtId === 'archive' ||
      room.districtId === 'commons' ||
      room.districtId === 'exchange' ||
      room.roomArchetype === 'mentor-study' ||
      room.roomArchetype === 'reading-room')
  ) {
    addProp(
      {
        kind: 'standing-lamp',
        x: clampX(wsX + wsW * 0.5 + 0.9, 0.3, rMinX, rMaxX, 0.6),
        y: floorY + (wsBaseY ?? 0),
        z: wsZ,
        w: 0.42,
        d: 0.42,
        h: 2.05,
        rotationY: 0,
        accentHex: identity.lightingTempHex,
      },
      'lamp-0',
    );
  }

  // ── Archetype-Specific Furniture Compositions (ZERO empty generic boxes) ──
  const arch = room.roomArchetype;
  const frontStep = isNorthBand ? 1 : -1;

  if (arch === 'lecture-hall') {
    const rowCount = rD >= 15 ? 3 : 2;
    const rowW = Math.min(rW - 4.2, Math.max(4.6, rW * 0.58));
    for (let i = 0; i < rowCount; i++) {
      addFurn(
        {
          kind: 'lecture-row',
          x: rCx,
          z: wsZ + frontStep * (2.6 + i * 2.15),
          w: rowW,
          d: 0.88,
          h: 0.92,
          rotationY: isNorthBand ? Math.PI : 0,
          role: 'seating',
          collides: true,
        },
        `lecture-row-${i}`,
      );
    }
    if (rW >= 14) {
      addFurn(
        { kind: 'bookshelf', x: rMinX + 1.25, z: rCz, w: 0.72, d: Math.min(4.6, rD * 0.42), h: 2.95, rotationY: 0, role: 'storage', collides: true },
        'shelf-l',
      );
    }
  } else if (arch === 'archive-stacks' || arch === 'reading-room' || arch === 'mentor-study') {
    if (rW >= 9.5) {
      addFurn(
        { kind: 'bookshelf', x: rMinX + 1.2, z: rCz, w: 0.78, d: Math.min(5.2, rD * 0.48), h: 3.1, rotationY: 0, role: 'storage', collides: true },
        'shelf-l',
      );
    }
    if (rW >= 15) {
      addFurn(
        { kind: 'bookshelf', x: rMaxX - 1.2, z: rCz, w: 0.78, d: Math.min(5.2, rD * 0.48), h: 3.1, rotationY: Math.PI, role: 'storage', collides: true },
        'shelf-r',
      );
    }
    // Paired reading table & seating in front of primary workstation
    if (rD >= 12) {
      const tblZ = wsZ + frontStep * 3.4;
      addFurn(
        { kind: 'table', x: rCx, z: tblZ, w: Math.min(3.8, rW * 0.42), d: 1.45, h: 0.82, rotationY: 0, role: 'secondary', collides: true },
        'read-table',
      );
      addFurn(
        { kind: 'chair', x: rCx - 0.9, z: tblZ + frontStep * 1.05, w: 0.56, d: 0.56, h: 0.86, rotationY: isNorthBand ? Math.PI : 0, role: 'seating', collides: false },
        'read-chair-0',
      );
      addFurn(
        { kind: 'chair', x: rCx + 0.9, z: tblZ + frontStep * 1.05, w: 0.56, d: 0.56, h: 0.86, rotationY: isNorthBand ? Math.PI : 0, role: 'seating', collides: false },
        'read-chair-1',
      );
    }
  } else if (arch === 'coding-lab' || arch === 'server-bay' || arch === 'admin-ops') {
    if (rW >= 9.5) {
      // Match buildServerRack local axes (span along local X, LEDs facing +Z -> -PI/2 faces west into room).
      addFurn(
        { kind: 'server-rack', x: rMaxX - 1.25, z: wsZ, w: Math.min(4.2, rD * 0.4), d: 0.95, h: 2.75, rotationY: -Math.PI * 0.5, role: 'storage', collides: true },
        'rack-0',
        { skipIfOverlaps: true, clearanceM: 0.35 },
      );
    }
    if (rW >= 15) {
      // Match buildServerRack local axes (+PI/2 faces east into room).
      addFurn(
        { kind: 'server-rack', x: rMinX + 1.25, z: wsZ, w: Math.min(4.2, rD * 0.4), d: 0.95, h: 2.75, rotationY: Math.PI * 0.5, role: 'storage', collides: true },
        'rack-1',
        { skipIfOverlaps: true, clearanceM: 0.35 },
      );
    }
    if (rD >= 12) {
      const benchZ = wsZ + frontStep * 3.1;
      addFurn(
        { kind: 'desk', x: rCx - Math.min(2.6, rW * 0.18), z: benchZ, w: 2.4, d: 1.05, h: 0.82, rotationY: wsRotY, role: 'secondary', collides: true },
        'lab-desk-l',
      );
      if (rW >= 14) {
        addFurn(
          { kind: 'desk', x: rCx + Math.min(2.6, rW * 0.18), z: benchZ, w: 2.4, d: 1.05, h: 0.82, rotationY: wsRotY, role: 'secondary', collides: true },
          'lab-desk-r',
        );
      }
      addFurn(
        { kind: 'chair', x: rCx - Math.min(2.6, rW * 0.18), z: benchZ + frontStep * 0.95, w: 0.56, d: 0.56, h: 0.86, rotationY: isNorthBand ? Math.PI : 0, role: 'seating', collides: false },
        'lab-chair-l',
      );
    }
  } else if (arch === 'exhibition-gallery' || arch === 'profile-gallery' || arch === 'project-studio') {
    // Exhibition pedestals flanking the display gallery + studio collaboration table
    const pedOffset = Math.min(rW * 0.28, 6.2);
    if (rW >= 14) {
      addFurn(
        { kind: 'pedestal', x: rCx - pedOffset, z: wsZ + frontStep * 2.4, w: 1.15, d: 1.15, h: 1.38, rotationY: 0, role: 'display', collides: true },
        'pedestal-l',
      );
      addFurn(
        { kind: 'pedestal', x: rCx + pedOffset, z: wsZ + frontStep * 2.4, w: 1.15, d: 1.15, h: 1.38, rotationY: 0.4, role: 'display', collides: true },
        'pedestal-r',
      );
    }
    if (rW >= 22 && rD >= 15) {
      addFurn(
        { kind: 'table', x: rCx - Math.min(9.5, rW * 0.24), z: rCz + frontStep * 2.5, w: 3.6, d: 1.55, h: 0.82, rotationY: 0, role: 'secondary', collides: true },
        'collab-table-l',
      );
      addFurn(
        { kind: 'bench', x: rCx + Math.min(9.5, rW * 0.24), z: rCz + frontStep * 2.5, w: 3.2, d: 0.82, h: 0.52, rotationY: 0, role: 'seating', collides: true },
        'gallery-bench-r',
      );
    } else if (rD >= 13) {
      addFurn(
        { kind: 'bench', x: rCx, z: wsZ + frontStep * 3.8, w: Math.min(3.6, rW * 0.42), d: 0.82, h: 0.52, rotationY: 0, role: 'seating', collides: true },
        'gallery-bench',
      );
    }
  } else if (arch === 'trophy-gallery' || arch === 'arena-bay' || arch === 'ranked-lobby') {
    const caseX = rMaxX - Math.min(2.2, rW * 0.14);
    if (rW >= 11) {
      // Match buildTrophyCase local axes (span along local X, glass facing +Z -> -PI/2 faces west into room).
      addFurn(
        { kind: 'trophy-case', x: caseX, z: rCz, w: Math.min(4.0, rD * 0.42), d: 0.8, h: 2.35, rotationY: -Math.PI * 0.5, role: 'display', collides: true },
        'trophy-case-0',
        { skipIfOverlaps: true, clearanceM: 0.35 },
      );
    }
    if (rW >= 17) {
      addFurn(
        { kind: 'pedestal', x: rMinX + 2.4, z: wsZ + frontStep * 2.4, w: 1.2, d: 1.2, h: 1.45, rotationY: 0, role: 'display', collides: true },
        'rank-pedestal',
      );
    }
    addFurn(
      { kind: 'bench', x: rCx, z: wsZ + frontStep * 3.4, w: Math.min(4.2, rW * 0.48), d: 0.82, h: 0.52, rotationY: 0, role: 'seating', collides: true },
      'arena-bench',
    );
  } else if (arch === 'forum-lounge' || arch === 'meeting-room' || arch === 'planning-table') {
    if (rW >= 11) {
      addFurn(
        { kind: 'sofa-cluster', x: rCx, z: wsZ + frontStep * 3.4, w: Math.min(4.4, rW * 0.46), d: 2.1, h: 0.78, rotationY: wsRotY, role: 'seating', collides: true },
        'lounge-0',
      );
    }
    if (rW >= 16) {
      addFurn(
        { kind: 'kiosk', x: rMinX + 2.2, z: wsZ + frontStep * 0.8, w: 1.25, d: 0.85, h: 1.42, rotationY: wsRotY, role: 'secondary', collides: true },
        'aux-kiosk',
      );
    }
  } else if (arch === 'wallet-vault' || arch === 'commerce-exchange' || arch === 'reception-desk' || arch === 'catalog-desk') {
    if (rW >= 10) {
      addFurn(
        { kind: 'kiosk', x: rMinX + 2.2, z: wsZ + frontStep * 0.9, w: 1.35, d: 0.92, h: 1.45, rotationY: wsRotY, role: 'secondary', collides: true },
        'term-kiosk-l',
      );
    }
    if (rW >= 15) {
      addFurn(
        { kind: 'kiosk', x: rMaxX - 2.2, z: wsZ + frontStep * 0.9, w: 1.35, d: 0.92, h: 1.45, rotationY: wsRotY, role: 'secondary', collides: true },
        'term-kiosk-r',
      );
    }
    addFurn(
      { kind: 'bench', x: rCx, z: wsZ + frontStep * 3.2, w: Math.min(3.4, rW * 0.36), d: 0.76, h: 0.5, rotationY: 0, role: 'seating', collides: true },
      'wait-bench',
    );
  } else if (arch === 'timeline-gallery' || arch === 'analytics-observatory') {
    if (rW >= 11) {
      addFurn(
        { kind: 'pedestal', x: rMinX + 2.6, z: wsZ + frontStep * 2.2, w: 1.12, d: 1.12, h: 1.4, rotationY: 0, role: 'display', collides: true },
        'obs-pedestal-l',
      );
      addFurn(
        { kind: 'pedestal', x: rMaxX - 2.6, z: wsZ + frontStep * 2.2, w: 1.12, d: 1.12, h: 1.4, rotationY: 0, role: 'display', collides: true },
        'obs-pedestal-r',
      );
    }
    addFurn(
      { kind: 'bench', x: rCx, z: wsZ + frontStep * 3.3, w: Math.min(3.8, rW * 0.42), d: 0.78, h: 0.5, rotationY: 0, role: 'seating', collides: true },
      'obs-bench',
    );
  } else if (arch === 'kanban-court') {
    if (rW >= 12) {
      addFurn(
        { kind: 'desk', x: rCx - Math.min(3.0, rW * 0.2), z: wsZ + frontStep * 3.0, w: 2.5, d: 1.05, h: 0.84, rotationY: wsRotY, role: 'secondary', collides: true },
        'ops-desk-l',
      );
      addFurn(
        { kind: 'desk', x: rCx + Math.min(3.0, rW * 0.2), z: wsZ + frontStep * 3.0, w: 2.5, d: 1.05, h: 0.84, rotationY: wsRotY, role: 'secondary', collides: true },
        'ops-desk-r',
      );
    }
  } else if (arch === 'command-atrium') {
    // Civic orientation atrium already has architectural benches; add flanking planters & display pedestals
    addFurn(
      { kind: 'pedestal', x: -7.5, z: -8.5, w: 1.1, d: 1.1, h: 1.38, rotationY: 0, role: 'display', collides: true },
      'atrium-ped-w',
    );
    addFurn(
      { kind: 'pedestal', x: 7.5, z: -8.5, w: 1.1, d: 1.1, h: 1.38, rotationY: 0, role: 'display', collides: true },
      'atrium-ped-e',
    );
  } else {
    // Compact kiosk / vault / workshop / settings rooms still receive chair + secondary shelf/table + sign
    if (rD >= 10) {
      addFurn(
        { kind: 'chair', x: wsX, z: wsZ + frontStep * 1.15, w: 0.56, d: 0.56, h: 0.86, rotationY: isNorthBand ? Math.PI : 0, role: 'seating', collides: false },
        'ws-chair',
      );
    }
    if (rW >= 10) {
      addFurn(
        { kind: 'bench', x: rCx, z: wsZ + frontStep * 2.9, w: Math.min(2.8, rW * 0.34), d: 0.72, h: 0.48, rotationY: 0, role: 'seating', collides: true },
        'side-bench',
      );
    }
    if (rW >= 14) {
      addFurn(
        { kind: 'bookshelf', x: rMaxX - 1.25, z: rCz, w: 0.74, d: Math.min(3.8, rD * 0.36), h: 2.6, rotationY: Math.PI, role: 'storage', collides: true },
        'side-shelf',
      );
    }
  }

  // Side-wall boards are anchored to the actual generated wall face.
  // The room clear bounds are inset from the west partition/exterior shell and must
  // never be used as a physical mount coordinate.
  const westWall = bounds.westWall;
  if (!isAtrium && westWall && rD >= 11) {
    let segmentMinZ = westWall.segmentMinZ + 0.45;
    let segmentMaxZ = westWall.segmentMaxZ - 0.45;
    const doorHalfWidth = (bldg.doorWidthM ?? 8.4) * 0.5 + 0.5;

    // The west facade itself is split around its public door. Keep the board on
    // the same side of that cutout as its room rather than spanning the doorway.
    if (
      westWall.kind === 'exterior' &&
      room.floorIndex === 0 &&
      bldg.entranceSide === 'west' &&
      segmentMinZ < doorHalfWidth &&
      segmentMaxZ > -doorHalfWidth
    ) {
      if (rCz < 0) segmentMaxZ = Math.min(segmentMaxZ, -doorHalfWidth);
      else segmentMinZ = Math.max(segmentMinZ, doorHalfWidth);
    }

    const boardW = Math.min(4.2, segmentMaxZ - segmentMinZ - 0.8);
    const boardH = Math.min(1.7, clearHeightM - 1.25);
    if (boardW >= 1.8 && boardH >= 1.2) {
      const boardDepth = 0.08;
      const wallRevealM = 0.012;
      addProp(
        {
          kind: 'wall-pinboard',
          x: westWall.innerFaceX + boardDepth * 0.5 + wallRevealM,
          y: floorY + Math.min(2.15, clearHeightM - boardH * 0.5 - 0.35),
          z: (segmentMinZ + segmentMaxZ) * 0.5,
          w: boardW,
          d: 0.14,
          h: boardH,
          rotationY: Math.PI * 0.5,
          accentHex: room.accentHex,
        },
        'pin-l',
      );
    }
  }

  // Wide gallery / hall bay filler so 25–50m rooms never feel empty beside the central focal zone
  if (!isAtrium && rW >= 24) {
    const sideWallZ = isNorthBand ? rMinZ + 2.1 : rMaxZ - 2.1;
    const clearHalf = isLivePortalRoom ? 5.2 : Math.max(4.4, hudW * 0.5 + 1.8);
    const leftBayX = wsX - clearHalf - 3.8;
    const rightBayX = wsX + clearHalf + 3.8;
    if (leftBayX > rMinX + 2.6) {
      addFurn(
        { kind: 'pedestal', x: leftBayX, z: sideWallZ, w: 0.96, d: 0.96, h: 1.55, rotationY: 0, role: 'display', collides: true },
        'wide-pedestal-l',
        { skipIfOverlaps: true, clearanceM: 0.35 },
      );
      addFurn(
        { kind: 'bench', x: leftBayX - 1.5, z: sideWallZ + frontStep * 2.8, w: 2.8, d: 0.82, h: 0.48, rotationY: 0, role: 'seating', collides: true },
        'wide-bench-l',
        { skipIfOverlaps: true, clearanceM: 0.35 },
      );
    }
    if (rightBayX < rMaxX - 2.6) {
      addFurn(
        { kind: 'pedestal', x: rightBayX, z: sideWallZ, w: 0.96, d: 0.96, h: 1.55, rotationY: 0, role: 'display', collides: true },
        'wide-pedestal-r',
        { skipIfOverlaps: true, clearanceM: 0.35 },
      );
      addFurn(
        { kind: 'planter', x: rightBayX + 2.6, z: sideWallZ, w: 0.98, d: 0.98, h: 1.55, rotationY: 0, role: 'foliage', collides: true },
        'wide-planter-r',
        { skipIfOverlaps: true, clearanceM: 0.45 },
      );
      addFurn(
        { kind: 'bench', x: rightBayX + 0.8, z: sideWallZ + frontStep * 2.8, w: 2.8, d: 0.82, h: 0.48, rotationY: 0, role: 'seating', collides: true },
        'wide-bench-r',
        { skipIfOverlaps: true, clearanceM: 0.35 },
      );
    }
  }

  // Safe interior 3/4 architectural camera pose revealing wall HUD, workstation, ceiling, and flanking furniture
  // (pd-discovery-gallery keeps its exact Phase 1 pixel-aligned CSS3D wall pose!)
  const camOffsetX = rW >= 12 ? Math.min(2.6, rW * 0.14) : 0;
  const camBackDist = rD >= 14 ? 6.8 : Math.max(4.6, rD * 0.56);
  const camLocal: CompositionVec3 = isLivePortalRoom
    ? { x: -25.6, y: 1.64, z: -34.75 }
    : isAtrium
      ? { x: 2.4, y: floorY + 1.72, z: room.roomId === 'cn-arrival-atrium' ? 11.2 : -11.2 }
      : {
          x: clampX(wsX + camOffsetX, 0.5, rMinX, rMaxX, 1.4),
          y: floorY + 1.74,
          z: isNorthBand
            ? Math.min(rMaxZ - 1.6, wsZ + camBackDist)
            : Math.max(rMinZ + 1.6, wsZ - camBackDist),
        };
  const lookLocal: CompositionVec3 = isLivePortalRoom
    ? { x: -25.6, y: 1.98, z: hudWallZ }
    : { x: isAtrium ? 0 : rCx, y: Math.max(floorY + 1.55, hudCenterY - 0.12), z: hudWallZ };

  // This is a computed guarantee, not a hard-coded promise. Include the primary
  // workstation, every furniture footprint and every visible board/prop.
  const entranceAxisClear = !entranceCorridor || (
    !furniture.some((item) => intersectsLocalXZBounds(getRotatedPlacementBounds(item), entranceCorridor)) &&
    !secondaryProps.some((item) => intersectsLocalXZBounds(getRotatedPlacementBounds(item), entranceCorridor))
  );

  return {
    roomId: room.roomId,
    endpointId: room.endpointId,
    route: room.route,
    roomName: room.roomName,
    districtId: room.districtId,
    floorIndex: room.floorIndex,
    archetype: room.roomArchetype,
    districtIdentity: identity,
    dimensions: {
      widthM: Number(rW.toFixed(2)),
      depthM: Number(rD.toFixed(2)),
      heightM: Number(clearHeightM.toFixed(2)),
      areaSqM: Number((rW * rD).toFixed(1)),
      minX: rMinX,
      maxX: rMaxX,
      minZ: rMinZ,
      maxZ: rMaxZ,
      floorY,
    },
    hudMount: {
      wall: hudWall,
      localCenter: {
        x: isLivePortalRoom ? -25.6 : isAtrium ? 0 : rCx,
        y: hudCenterY,
        z: hudWallZ,
      },
      normal: { x: 0, y: 0, z: hudDirZ },
      rotationY: isHudFacingPosZ ? 0 : Math.PI,
      widthM: Number(hudW.toFixed(2)),
      heightM: Number(hudH.toFixed(2)),
      accentHex: room.accentHex || identity.primaryTrimHex,
      bezelStyle: identity.bezelStyle,
      usesLivePortalFrame: isLivePortalRoom,
    },
    cameraPose: {
      camLocal,
      lookLocal,
      fov: isLivePortalRoom ? 58 : 62,
    },
    primaryWorkstation,
    furniture,
    secondaryProps,
    ceilingDetails: {
      style: identity.ceilingStyle,
      beamCount: Math.max(2, Math.min(6, Math.round(rW / 6.5))),
      pendantCount: Math.max(1, Math.min(4, Math.round(rW / 8.5))),
      elevationY: floorY + clearHeightM,
    },
    wallDetails: {
      dadoHeightM: identity.dadoHeightM,
      trimHex: identity.primaryTrimHex,
      accentPanelCount: Math.max(2, Math.min(6, Math.round(rW / 5.5))),
      hasPanoramicWindows: identity.hasPanoramicWindows,
      framingAccentHex: room.accentHex || identity.primaryTrimHex,
    },
    lighting: {
      mood: room.lightingMood,
      colorHex: identity.lightingTempHex,
      fillHex: identity.fillLightHex,
      intensity: getLightingIntensity(room.lightingMood),
      accentHex: room.accentHex || identity.primaryTrimHex,
    },
    focalPoint: getFocalDescription(room),
    walkingClearance: {
      entranceAxisClear,
      minAisleWidthM: rW >= 12 ? 2.2 : 1.6,
      circulationPath: isAtrium
        ? 'Central plaza portal → Grand atrium floor → Perimeter wing doorways'
        : `${room.entryDoorLabel} → Clear central aisle → ${room.workstationLabel} & wall display`,
    },
  };
}

/**
 * Generate room compositions for every registered room inside one building.
 */
export function buildBuildingRoomCompositions(bldg: BuildingGeometryInput): RoomCompositionSpec[] {
  return NOCTURNE_ENDPOINT_ROOMS.filter((r) => r.districtId === bldg.districtId).map((r) =>
    buildRoomComposition(r, bldg),
  );
}
