/**
 * NOCTURNE — Unified Architectural Specifications & Single-Source-of-Truth Colliders
 * for all 9 Real Enclosed Multi-Floor Megabuildings.
 *
 * Pure TypeScript module (zero Three.js / DOM imports).
 * Every building defines:
 * - Substantial enclosed exterior shell walls with REAL doorway portal cutouts
 * - Exact floor plate elevations matching exterior curtain-wall & window bands
 * - Signature central atrium cutout with balcony floor plates & physical railings
 * - ≥3 interior supporting rooms/wings separated by real partition walls with wide openings
 * - Physical staircase flight(s) connecting Ground Floor (L1) to upper floor(s)
 * - Working enclosed elevator shaft & cab serving all floors
 * - Sliding monumental entrance doors (auto-open on approach or manual interact)
 * - Furniture/workstation colliders + raycastable interaction stations
 *
 * The exact same numbers generate both rendered Three.js geometry AND physics colliders,
 * guaranteeing zero desynchronization between visuals and collisions.
 */

import {
  MASTERPLAN_DISTRICTS,
  getMasterplanCenterWorld,
  type MasterplanDistrictId,
} from './nocturneMasterplan';
import { appendMasterplanPhysics, getTrimmedRoadSegments } from './worldCollisionRegistry';
import type {
  AABBCollider,
  DoorState,
  ElevatorFloorStop,
  ElevatorState,
  OrientedDeckVolume,
  PhysicsWorld,
  StairVolume,
} from './nocturnePhysics';
import type { InteractableKind } from './nocturneEvents';
import {
  computeRoomBoundsInBuilding,
  getConcreteNavigationRoute,
  getEndpointRoomsByDistrict,
  type RoomArchetype,
  type RoomLightingMood,
} from './nocturneEndpointRegistry';
import {
  buildRoomComposition,
  type CompositionFurnitureKind,
  type RoomCompositionSpec,
} from './nocturneRoomComposition';
import {
  DRAFTWORK_CAFETERIA_BOUNDS,
  DRAFTWORK_CAFETERIA_DISPLAY_NAME,
  DRAFTWORK_CAFETERIA_FURNITURE,
  DRAFTWORK_CAFETERIA_ID,
  DRAFTWORK_CAFETERIA_INTERACTABLES,
} from './draftworkCafeteria';
import {
  DRAFTWORK_PARK_FURNITURE,
  DRAFTWORK_PARK_INTERACTABLES,
  parkPlazaLocalToWorld,
} from './draftworkPark';
import {
  BENCH_BACKREST_TOP_EXTENSION_M,
  BRIDGE_DECK_STANDARD,
  NOCTURNE_BUILDING_STANDARD,
  computeBridgeRampTransform,
  getAtriumCornerColumnSpecs,
  getBuildingEntranceCorridorBounds,
  getAtriumSideWallPinboardCenterZ,
  getFloorCeilingElevationY,
  intersectsLocalXZBounds,
  normalizeSpanOpenings,
  subtractSpanOpeningsFromSpan,
} from './worldGeometryManifest';
import {
  civicPlazaLocalToWorldAABB,
  getAtriumFixtureLocalBoxes,
  getCafeteriaArchwayLocalBoxes,
  getCivicPlazaLocalBoxes,
  getCommunityTheatreLocalBoxes,
} from './worldGeometryManifest';

export type BuildingFacadeSide = 'north' | 'south' | 'east' | 'west';

export const NOCTURNE_ROOF_STANDARD = {
  perimeterThicknessM: 1.6,
} as const;

/** Place a roof-mounted feature so its underside rests on the structural roof top. */
export function getRoofMountedFeatureCenterY(shellHeightM: number, featureThicknessM: number): number {
  return shellHeightM + NOCTURNE_ROOF_STANDARD.perimeterThicknessM + featureThicknessM * 0.5;
}

export interface FloorSpec {
  index: number;
  label: string;
  elevationY: number;
  slabThicknessM: number;
}

export interface RoomSpec {
  id: string;
  name: string;
  floorIndex: number;
  /** Building-local XZ bounds */
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  purpose: string;
  endpointId?: string;
  route?: string;
  archetype?: RoomArchetype;
  accentHex?: string;
  lightingMood?: RoomLightingMood;
  doorFacing?: 'north' | 'south' | 'east' | 'west';
  workstationLabel?: string;
}

export interface FurnitureSpec {
  id: string;
  kind: 'desk' | 'table' | 'bench' | 'bookshelf' | 'kiosk' | 'console' | 'counter' | 'planter';
  floorIndex: number;
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  /** Optional local elevation above floorY (e.g. stage-mounted podium). */
  baseY?: number;
}

export interface StairFlightSpec {
  id: string;
  /** Local XZ footprint of the staircase ramp */
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  axis: 'x' | 'z';
  fromFloor: number;
  toFloor: number;
}

export interface WallSegmentSpec {
  id: string;
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  kind: 'exterior' | 'partition' | 'railing' | 'pillar' | 'spandrel' | 'slab' | 'ceiling';
  /** Optional window glazing pattern flags for exterior facade rendering */
  glazed?: boolean;
  /** Optional accent colour strip flag (neon applied ONLY in stage 5) */
  accent?: boolean;
}

export interface BuildingInteractableSpec {
  id: string;
  kind: InteractableKind;
  label: string;
  subtitle?: string;
  actionLabel: string;
  /** Building-local position */
  localX: number;
  localY: number;
  localZ: number;
  floorIndex: number;
  route?: string;
  roomId?: string;
  doorId?: string;
  elevatorId?: string;
  targetFloor?: number;
}

export interface MegabuildingSpec {
  districtId: MasterplanDistrictId;
  name: string;
  route: string;
  worldCenterX: number;
  worldCenterZ: number;
  /** Exterior shell footprint (centered on local 0,0) */
  widthM: number;
  depthM: number;
  wallThicknessM: number;
  /** Height of full exterior architectural shell */
  shellHeightM: number;
  /** Which facade hosts the monumental public entrance doorway */
  entranceSide: BuildingFacadeSide;
  doorWidthM: number;
  doorHeightM: number;
  /** Atrium clear void cutout on upper floors */
  atriumWidthM: number;
  atriumDepthM: number;
  /** Safe outdoor spawn on plaza facing the entrance door */
  plazaSpawnLocal: { x: number; z: number; yaw: number };
  /** District architectural personality */
  style:
    | 'rotunda-civic'
    | 'cantilever-studio'
    | 'terraced-court'
    | 'clerestory-archive'
    | 'panoramic-observatory'
    | 'timber-commons'
    | 'arena-frontier'
    | 'vault-exchange'
    | 'academy-quad';
  accentKey: 'violet' | 'cyan' | 'blue' | 'amber' | 'white';
  floors: FloorSpec[];
  rooms: RoomSpec[];
  walls: WallSegmentSpec[];
  stairs: StairFlightSpec[];
  furniture: FurnitureSpec[];
  compositions: RoomCompositionSpec[];
  elevator: {
    id: string;
    label: string;
    localMinX: number;
    localMaxX: number;
    localMinZ: number;
    localMaxZ: number;
    doorSide: 'north' | 'south' | 'east' | 'west';
  };
  interactables: BuildingInteractableSpec[];
}

interface BuildingTemplate {
  districtId: MasterplanDistrictId;
  name: string;
  route: string;
  widthM: number;
  depthM: number;
  floorsCount: number;
  floorHeightM: number;
  entranceSide: BuildingFacadeSide;
  style: MegabuildingSpec['style'];
  accentKey: MegabuildingSpec['accentKey'];
  wingNames: [string, string, string, string];
  atriumName: string;
  upperName: string;
}

const BUILDING_TEMPLATES: readonly BuildingTemplate[] = [
  {
    districtId: 'central-nexus',
    name: 'Central Nexus Civic Hall',
    route: '/',
    widthM: 92,
    depthM: 76,
    floorsCount: 3,
    floorHeightM: 5.4,
    entranceSide: 'north',
    style: 'rotunda-civic',
    accentKey: 'violet',
    atriumName: 'Grand Civic Atrium',
    wingNames: ['Arrival Foyer', 'Navigation Hall', 'Identity Gallery', 'Bulletin Chamber'],
    upperName: 'Panoramic Concourse',
  },
  {
    districtId: 'project-district',
    name: 'Project District Pavilion',
    route: '/discover',
    widthM: 108,
    depthM: 82,
    floorsCount: 3,
    floorHeightM: 5.2,
    entranceSide: 'west',
    style: 'cantilever-studio',
    accentKey: 'cyan',
    atriumName: 'Exhibition Atrium',
    wingNames: ['Discovery Hall', 'Creation Studio', 'Collaboration Wing', 'Showcase Gallery'],
    upperName: 'Studio Mezzanine',
  },
  {
    districtId: 'task-court',
    name: 'Task Court Operations Hall',
    route: '/dashboard',
    widthM: 98,
    depthM: 84,
    floorsCount: 3,
    floorHeightM: 5.0,
    entranceSide: 'north',
    style: 'terraced-court',
    accentKey: 'violet',
    atriumName: 'Central Workflow Court',
    wingNames: ['Backlog Territory', 'In Progress Territory', 'In Review Territory', 'Completed Territory'],
    upperName: 'Operations Gallery',
  },
  {
    districtId: 'archive',
    name: 'Archive Knowledge Library',
    route: '/repositories',
    widthM: 90,
    depthM: 74,
    floorsCount: 3,
    floorHeightM: 5.6,
    entranceSide: 'east',
    style: 'clerestory-archive',
    accentKey: 'amber',
    atriumName: 'Reading Rotunda',
    wingNames: ['Repository Stacks', 'Reading Chamber', 'Document Vault', 'Research Hall'],
    upperName: 'Archive Stacks Gallery',
  },
  {
    districtId: 'observatory',
    name: 'Observatory Horizon Complex',
    route: '/roadmap',
    widthM: 80,
    depthM: 72,
    floorsCount: 2,
    floorHeightM: 5.4,
    entranceSide: 'south',
    style: 'panoramic-observatory',
    accentKey: 'blue',
    atriumName: 'Celestial Observation Hall',
    wingNames: ['Roadmap Hall', 'Milestone Gallery', 'Progress Deck', 'Activity Observatory'],
    upperName: 'Panoramic Horizon Deck',
  },
  {
    districtId: 'commons',
    name: 'Commons Civic House',
    route: '/community',
    widthM: 108,
    depthM: 82,
    floorsCount: 3,
    floorHeightM: 5.4,
    entranceSide: 'east',
    style: 'timber-commons',
    accentKey: 'amber',
    atriumName: 'Gathering Courtyard Hall',
    wingNames: ['Forum Lounge', 'Meeting Pavilion', 'Member Gallery', 'Discussion Hall'],
    upperName: 'Guilds & Talent Mezzanine',
  },
  {
    districtId: 'frontier',
    name: 'Frontier Competition Arena',
    route: '/gaming',
    widthM: 106,
    depthM: 84,
    floorsCount: 3,
    floorHeightM: 5.6,
    entranceSide: 'west',
    style: 'arena-frontier',
    accentKey: 'cyan',
    atriumName: 'Main Arena Floor',
    wingNames: ['Match Lobby', 'Nysor Rank Hall', 'Control Room', 'Trophy Gallery'],
    upperName: 'Spectator Gallery',
  },
  {
    districtId: 'exchange',
    name: 'Exchange Reserve Hall',
    route: '/wallet',
    widthM: 84,
    depthM: 68,
    floorsCount: 3,
    floorHeightM: 5.2,
    entranceSide: 'west',
    style: 'vault-exchange',
    accentKey: 'amber',
    atriumName: 'Main Exchange Hall',
    wingNames: ['DP Ledger Desk', 'PR Credential Gallery', 'Commerce Advisory', 'Vault Foyer'],
    upperName: 'Private Consultation Tier',
  },
  {
    districtId: 'the-academy',
    name: 'Academy University Complex',
    route: '/academy',
    widthM: 112,
    depthM: 86,
    floorsCount: 3,
    floorHeightM: 5.4,
    entranceSide: 'south',
    style: 'academy-quad',
    accentKey: 'blue',
    atriumName: 'Grand Academy Atrium',
    wingNames: ['Lecture Hall', 'CS & Dev Labs', 'Language Wing', 'Mentor & Library'],
    upperName: 'Achievement Gallery',
  },
];

function buildMegabuildingSpec(t: BuildingTemplate): MegabuildingSpec {
  const dMeta = MASTERPLAN_DISTRICTS.find((d) => d.id === t.districtId)!;
  const center = getMasterplanCenterWorld(dMeta);
  const w = t.widthM;
  const d = t.depthM;
  const hw = w * 0.5;
  const hd = d * 0.5;
  const wt = 1.6;
  const doorW = 8.4;
  const doorH = 4.6;
  const shellH = t.floorsCount * t.floorHeightM + 2.4;

  const floors: FloorSpec[] = [];
  for (let i = 0; i < t.floorsCount; i++) {
    floors.push({
      index: i,
      label: i === 0 ? 'Ground · L1' : `Level ${i + 1}`,
      elevationY: i * t.floorHeightM,
      slabThicknessM: 0.48,
    });
  }

  // The room ceiling is the underside of the next floor slab, or the underside
  // of the perimeter roof on the top floor. Keep every partition on that datum.
  const getFloorCeilingY = (floorIndex: number): number => {
    const nextFloor = floors[floorIndex + 1];
    return nextFloor
      ? nextFloor.elevationY - nextFloor.slabThicknessM
      : shellH;
  };

  // Clear monumental atrium void in center of upper floors
  const atriumW = Math.min(34, w * 0.36);
  const atriumD = Math.min(26, d * 0.36);
  const ahw = atriumW * 0.5;
  const ahd = atriumD * 0.5;

  const walls: WallSegmentSpec[] = [];
  const furniture: FurnitureSpec[] = [];
  const rooms: RoomSpec[] = [];
  const stairs: StairFlightSpec[] = [];
  const compositions: RoomCompositionSpec[] = [];
  const interactables: BuildingInteractableSpec[] = [];

  const mapFurnKind = (k: CompositionFurnitureKind): FurnitureSpec['kind'] => {
    switch (k) {
      case 'server-rack':
      case 'trophy-case':
      case 'bookshelf':
        return 'bookshelf';
      case 'lecture-row':
      case 'sofa-cluster':
      case 'bench':
        return 'bench';
      case 'pedestal':
      case 'podium':
      case 'kiosk':
        return 'kiosk';
      case 'planter':
        return 'planter';
      case 'counter':
        return 'counter';
      case 'table':
        return 'table';
      case 'desk':
      case 'chair':
        return 'desk';
      default:
        return 'console';
    }
  };

  const bldgGeom = {
    districtId: t.districtId,
    widthM: w,
    depthM: d,
    atriumWidthM: atriumW,
    atriumDepthM: atriumD,
    wallThicknessM: wt,
    floorHeightM: t.floorHeightM,
    entranceSide: t.entranceSide,
    doorWidthM: doorW,
    shellHeightM: shellH,
    floorsCount: t.floorsCount,
    slabThicknessM: NOCTURNE_BUILDING_STANDARD.envelope.slabThicknessM,
  };
  const mainEntranceCorridor = getBuildingEntranceCorridorBounds({
    widthM: w,
    depthM: d,
    atriumWidthM: atriumW,
    atriumDepthM: atriumD,
    doorWidthM: doorW,
    entranceSide: t.entranceSide,
  });

  // 1. Ground floor slab (solid full footprint, top at Y = 0)
  walls.push({
    id: `${t.districtId}:slab:ground`,
    x: 0,
    y: -0.24,
    z: 0,
    w: w + wt,
    h: 0.48,
    d: d + wt,
    kind: 'slab',
  });

  // Pre-compute elevator shaft (NE atrium bay — clear of east entrance axis z=0 & corner column,
  // offset by NOCTURNE_BUILDING_STANDARD so upper-floor elevator lobby meets >= 2.4m secondary corridor width)
  // and upper staircase bounds so upper floor slabs leave exact vertical openings.
  const elOffsetM = NOCTURNE_BUILDING_STANDARD.interior.verticalClearance.elevatorShaftOffsetFromAtriumM;
  const elWidthM = NOCTURNE_BUILDING_STANDARD.interior.verticalClearance.elevatorShaftWidthM;
  const elDepthM = NOCTURNE_BUILDING_STANDARD.interior.verticalClearance.elevatorShaftDepthM;
  const elMinX = ahw + elOffsetM;
  const elMaxX = elMinX + elWidthM;
  const elMinZ = -ahd + 0.8;
  const elMaxZ = elMinZ + elDepthM;
  const elCenterX = (elMinX + elMaxX) * 0.5;
  const elCenterZ = (elMinZ + elMaxZ) * 0.5;

  const upperStairMinX = -(ahw + 6.4);
  const upperStairMaxX = -(ahw + 1.4);
  const upperStairMinZ = -ahd - 0.4;
  const upperStairMaxZ = ahd - 1.2;

  // 2. Upper floor slabs built as strips around the open atrium, elevator shaft & upper stairwell cutouts
  for (let fi = 1; fi < t.floorsCount; fi++) {
    const flY = floors[fi].elevationY;
    const thick = floors[fi].slabThicknessM;
    const slabCenterY = flY - thick * 0.5;

    // North strip (minZ to -ahd)
    const northD = hd - ahd;
    if (northD > 1) {
      walls.push({
        id: `${t.districtId}:slab:f${fi}:n`,
        x: 0,
        y: slabCenterY,
        z: -(ahd + northD * 0.5),
        w: w - wt * 0.5,
        h: thick,
        d: northD,
        kind: 'slab',
      });
    }
    // South strip (+ahd to maxZ)
    const southD = hd - ahd;
    if (southD > 1) {
      walls.push({
        id: `${t.districtId}:slab:f${fi}:s`,
        x: 0,
        y: slabCenterY,
        z: ahd + southD * 0.5,
        w: w - wt * 0.5,
        h: thick,
        d: southD,
        kind: 'slab',
      });
    }
    // West strip (-hw to -ahw, between -ahd and +ahd) — cut out upper stairwell opening on fi >= 2
    const westW = hw - ahw;
    if (westW > 1) {
      if (fi >= 2 && t.floorsCount >= 3 && upperStairMinX > -hw + 0.5 && upperStairMaxX < -ahw - 0.5) {
        const cutMinZ = Math.max(-ahd, upperStairMinZ);
        const cutMaxZ = Math.min(ahd, upperStairMaxZ);
        const outerW = upperStairMinX - (-hw);
        if (outerW > 0.4) {
          walls.push({
            id: `${t.districtId}:slab:f${fi}:w:outer`,
            x: -hw + outerW * 0.5,
            y: slabCenterY,
            z: 0,
            w: outerW,
            h: thick,
            d: atriumD,
            kind: 'slab',
          });
        }
        const innerW = -ahw - upperStairMaxX;
        if (innerW > 0.4) {
          walls.push({
            id: `${t.districtId}:slab:f${fi}:w:inner`,
            x: upperStairMaxX + innerW * 0.5,
            y: slabCenterY,
            z: 0,
            w: innerW,
            h: thick,
            d: atriumD,
            kind: 'slab',
          });
        }
        const southLandingD = ahd - cutMaxZ;
        if (southLandingD > 0.4) {
          walls.push({
            id: `${t.districtId}:slab:f${fi}:w:south`,
            x: (upperStairMinX + upperStairMaxX) * 0.5,
            y: slabCenterY,
            z: cutMaxZ + southLandingD * 0.5,
            w: upperStairMaxX - upperStairMinX,
            h: thick,
            d: southLandingD,
            kind: 'slab',
          });
        }
        void cutMinZ;
      } else {
        walls.push({
          id: `${t.districtId}:slab:f${fi}:w`,
          x: -(ahw + westW * 0.5),
          y: slabCenterY,
          z: 0,
          w: westW,
          h: thick,
          d: atriumD,
          kind: 'slab',
        });
      }
    }
    // East strip (+ahw to +hw, between -ahd and +ahd) — cut out open elevator shaft vertically on ALL upper floors
    const eastW = hw - ahw;
    if (eastW > 1) {
      const cutMinZ = Math.max(-ahd, elMinZ);
      const cutMaxZ = Math.min(ahd, elMaxZ);
      const northCapD = cutMinZ - (-ahd);
      if (northCapD > 0.4) {
        walls.push({
          id: `${t.districtId}:slab:f${fi}:e:north`,
          x: ahw + eastW * 0.5,
          y: slabCenterY,
          z: -ahd + northCapD * 0.5,
          w: eastW,
          h: thick,
          d: northCapD,
          kind: 'slab',
        });
      }
      const southCapD = ahd - cutMaxZ;
      if (southCapD > 0.4) {
        walls.push({
          id: `${t.districtId}:slab:f${fi}:e:south`,
          x: ahw + eastW * 0.5,
          y: slabCenterY,
          z: cutMaxZ + southCapD * 0.5,
          w: eastW,
          h: thick,
          d: southCapD,
          kind: 'slab',
        });
      }
      const lobbyW = elMinX - ahw;
      if (lobbyW > 0.4) {
        walls.push({
          id: `${t.districtId}:slab:f${fi}:e:lobby`,
          x: ahw + lobbyW * 0.5,
          y: slabCenterY,
          z: (cutMinZ + cutMaxZ) * 0.5,
          w: lobbyW,
          h: thick,
          d: cutMaxZ - cutMinZ,
          kind: 'slab',
        });
      }
      const backW = hw - elMaxX;
      if (backW > 0.4) {
        walls.push({
          id: `${t.districtId}:slab:f${fi}:e:back`,
          x: elMaxX + backW * 0.5,
          y: slabCenterY,
          z: (cutMinZ + cutMaxZ) * 0.5,
          w: backW,
          h: thick,
          d: cutMaxZ - cutMinZ,
          kind: 'slab',
        });
      }
    }

    // Physical waist-high glass/metal atrium railings around balcony cutout
    const railH = 1.1;
    const railT = 0.24;
    const railY = flY + railH * 0.5;
    // Skip railing on the side where staircase arrives at L2? Place stairs inside the atrium edge cleanly
    const stairLandingGapMinX = -4.2;
    const stairLandingGapMaxX = 4.2;
    const leaveNorthGap = fi === 1;
    if (leaveNorthGap) {
      // North balcony railing split cleanly around staircase landing
      const segW = ahw - stairLandingGapMaxX;
      if (segW > 0.5) {
        walls.push({
          id: `${t.districtId}:rail:f${fi}:nl`,
          x: -(stairLandingGapMaxX + segW * 0.5),
          y: railY,
          z: -ahd,
          w: segW,
          h: railH,
          d: railT,
          kind: 'railing',
        });
        walls.push({
          id: `${t.districtId}:rail:f${fi}:nr`,
          x: stairLandingGapMaxX + segW * 0.5,
          y: railY,
          z: -ahd,
          w: segW,
          h: railH,
          d: railT,
          kind: 'railing',
        });
      }
      void stairLandingGapMinX;
    } else {
      walls.push({
        id: `${t.districtId}:rail:f${fi}:n`,
        x: 0,
        y: railY,
        z: -ahd,
        w: atriumW,
        h: railH,
        d: railT,
        kind: 'railing',
      });
    }
    walls.push({
      id: `${t.districtId}:rail:f${fi}:s`,
      x: 0,
      y: railY,
      z: ahd,
      w: atriumW,
      h: railH,
      d: railT,
      kind: 'railing',
    });
    walls.push({
      id: `${t.districtId}:rail:f${fi}:w`,
      x: -ahw,
      y: railY,
      z: 0,
      w: railT,
      h: railH,
      d: atriumD,
      kind: 'railing',
    });
    walls.push({
      id: `${t.districtId}:rail:f${fi}:e`,
      x: ahw,
      y: railY,
      z: 0,
      w: railT,
      h: railH,
      d: atriumD,
      kind: 'railing',
    });

    // Guard the three open drop edges (west, east, south) of the upper stairwell
    // slab cutout on fi >= 2 while keeping the north top landing completely open.
    // Offset outward by railT * 0.5 so each guardrail sits solidly on the F2 slab.
    if (fi >= 2 && t.floorsCount >= 3 && upperStairMinX > -hw + 0.5 && upperStairMaxX < -ahw - 0.5) {
      const cutMinZ = Math.max(-ahd, upperStairMinZ);
      const cutMaxZ = Math.min(ahd, upperStairMaxZ);
      const cutDepth = cutMaxZ - cutMinZ;
      const cutWidth = upperStairMaxX - upperStairMinX;
      if (cutDepth > 1.0 && cutWidth > 1.0) {
        const halfRailT = railT * 0.5;
        const sideDepth = cutDepth + railT;
        const sideCenterZ = (cutMinZ + cutMaxZ + railT) * 0.5;
        walls.push(
          {
            id: `${t.districtId}:rail:f${fi}:stair:w`,
            x: upperStairMinX - halfRailT,
            y: railY,
            z: sideCenterZ,
            w: railT,
            h: railH,
            d: sideDepth,
            kind: 'railing',
          },
          {
            id: `${t.districtId}:rail:f${fi}:stair:e`,
            x: upperStairMaxX + halfRailT,
            y: railY,
            z: sideCenterZ,
            w: railT,
            h: railH,
            d: sideDepth,
            kind: 'railing',
          },
          {
            id: `${t.districtId}:rail:f${fi}:stair:s`,
            x: (upperStairMinX + upperStairMaxX) * 0.5,
            y: railY,
            z: cutMaxZ + halfRailT,
            w: cutWidth,
            h: railH,
            d: railT,
            kind: 'railing',
          },
        );
      }
    }
  }

  // 3. Enclosed exterior shell walls with real portal doorway cutout on entranceSide
  const addExteriorSide = (side: BuildingFacadeSide) => {
    const isHorizontal = side === 'north' || side === 'south';
    const span = isHorizontal ? w : d;
    const isEntrance = side === t.entranceSide;
    const fixedPos =
      side === 'north' ? -hd : side === 'south' ? hd : side === 'west' ? -hw : hw;

    if (!isEntrance) {
      walls.push({
        id: `${t.districtId}:ext:${side}`,
        x: isHorizontal ? 0 : fixedPos,
        y: shellH * 0.5,
        z: isHorizontal ? fixedPos : 0,
        w: isHorizontal ? w : wt,
        h: shellH,
        d: isHorizontal ? wt : d,
        kind: 'exterior',
        glazed: true,
      });
      return;
    }

    // Split wall into Left pier + Right pier + Lintel header above doorway
    const wingLen = (span - doorW) * 0.5;
    for (const sign of [-1, 1]) {
      const offset = sign * (doorW * 0.5 + wingLen * 0.5);
      walls.push({
        id: `${t.districtId}:ext:${side}:pier:${sign > 0 ? 'p' : 'n'}`,
        x: isHorizontal ? offset : fixedPos,
        y: shellH * 0.5,
        z: isHorizontal ? fixedPos : offset,
        w: isHorizontal ? wingLen : wt,
        h: shellH,
        d: isHorizontal ? wt : wingLen,
        kind: 'exterior',
        glazed: true,
      });
    }
    const lintelH = shellH - doorH;
    if (lintelH > 0.2) {
      walls.push({
        id: `${t.districtId}:ext:${side}:lintel`,
        x: isHorizontal ? 0 : fixedPos,
        y: doorH + lintelH * 0.5,
        z: isHorizontal ? fixedPos : 0,
        w: isHorizontal ? doorW + 0.4 : wt,
        h: lintelH,
        d: isHorizontal ? wt : doorW + 0.4,
        kind: 'exterior',
        glazed: false,
      });
    }
  };
  addExteriorSide('north');
  addExteriorSide('south');
  addExteriorSide('west');
  addExteriorSide('east');

  // Roof perimeter panels frame the central skylight. Their bounds are part of
  // this specification so the renderer and overhead collision use identical geometry.
  const roofThicknessM = NOCTURNE_ROOF_STANDARD.perimeterThicknessM;
  const roofCenterY = shellH + roofThicknessM * 0.5;
  const skylightW = atriumW + 4;
  const skylightD = atriumD + 4;
  const sideRoofW = (w - skylightW) * 0.5 + 1.4;
  const sideRoofD = (d - skylightD) * 0.5 + 1.4;
  walls.push(
    { id: `${t.districtId}:ceiling:roof:n`, x: 0, y: roofCenterY, z: -(skylightD * 0.5 + sideRoofD * 0.5), w: w + 4.4, h: roofThicknessM, d: sideRoofD + 1.2, kind: 'ceiling' },
    { id: `${t.districtId}:ceiling:roof:s`, x: 0, y: roofCenterY, z: skylightD * 0.5 + sideRoofD * 0.5, w: w + 4.4, h: roofThicknessM, d: sideRoofD + 1.2, kind: 'ceiling' },
    { id: `${t.districtId}:ceiling:roof:w`, x: -(skylightW * 0.5 + sideRoofW * 0.5), y: roofCenterY, z: 0, w: sideRoofW + 1.2, h: roofThicknessM, d: skylightD, kind: 'ceiling' },
    { id: `${t.districtId}:ceiling:roof:e`, x: skylightW * 0.5 + sideRoofW * 0.5, y: roofCenterY, z: 0, w: sideRoofW + 1.2, h: roofThicknessM, d: skylightD, kind: 'ceiling' },
    { id: `${t.districtId}:ceiling:skylight`, x: 0, y: shellH + 1.2, z: 0, w: skylightW, h: 0.25, d: skylightD, kind: 'ceiling', glazed: true },
  );

  // 4. Ground-atrium side directory boards now have real supporting wall panels.
  // Their full footprints are also used by physics, so neither board floats nor
  // introduces a new obstruction inside the public entrance corridor.
  const atriumSideBoardZ = getAtriumSideWallPinboardCenterZ({
    entranceSide: t.entranceSide,
    atriumDepthM: atriumD,
    doorWidthM: doorW,
    pinboardWidthM: 4.84,
  });
  for (const side of [-1, 1] as const) {
    walls.push({
      id: `${t.districtId}:atrium:side-board-wall:${side < 0 ? 'west' : 'east'}`,
      x: side * atriumW * 0.5,
      y: getFloorCeilingY(0) * 0.5,
      z: atriumSideBoardZ,
      w: 0.36,
      h: getFloorCeilingY(0),
      d: 5.08,
      kind: 'partition',
    });
  }

  // Structural atrium-edge corner columns share exact footprints & ceiling spans
  // with `nocturneArchitectureBuilder.ts` via `getAtriumCornerColumnSpecs()`.
  const atriumCornerCols = getAtriumCornerColumnSpecs(atriumW, atriumD);
  for (let fi = 0; fi < t.floorsCount; fi++) {
    const flY = floors[fi].elevationY;
    const ceilY = getFloorCeilingElevationY(floors, fi, shellH);
    const colH = ceilY - flY;
    for (const col of atriumCornerCols) {
      walls.push({
        id: `${t.districtId}:atrium:col:f${fi}:${col.idSuffix}`,
        x: col.x,
        y: flY + colH * 0.5,
        z: col.z,
        w: col.footprintM,
        h: colH,
        d: col.footprintM,
        kind: 'pillar',
      });
    }
  }

  // 5. Legacy 4-quadrant generic wing partitions replaced below by dedicated per-endpoint
  // room dividers and framed portals derived directly from NOCTURNE_ENDPOINT_ROOMS.

  // 6. Monumental Staircases: L1->L2 central atrium stair + L2->L3 west gallery stair
  stairs.push({
    id: `${t.districtId}:stair:main`,
    minX: -3.8,
    maxX: 3.8,
    minZ: -ahd - 0.5,
    maxZ: 5.0,
    axis: 'z',
    fromFloor: 0,
    toFloor: 1,
  });
  if (t.floorsCount >= 3) {
    stairs.push({
      id: `${t.districtId}:stair:upper`,
      minX: upperStairMinX,
      maxX: upperStairMaxX,
      minZ: upperStairMinZ,
      maxZ: upperStairMaxZ,
      axis: 'z',
      fromFloor: 1,
      toFloor: 2,
    });
  }

  // 7. Enclosed Glass Elevator Shaft on the NE side of the atrium serving ALL floors
  // (bounds pre-computed above so upper floor slabs cut out cleanly around the shaft)
  // Solid side walls of elevator shaft (west side left open as doorSide = 'west')
  const elH = shellH;
  walls.push(
    { id: `${t.districtId}:el:n`, x: elCenterX, y: elH * 0.5, z: elMinZ, w: 4.4, h: elH, d: 0.35, kind: 'partition' },
    { id: `${t.districtId}:el:s`, x: elCenterX, y: elH * 0.5, z: elMaxZ, w: 4.4, h: elH, d: 0.35, kind: 'partition' },
    { id: `${t.districtId}:el:e`, x: elMaxX, y: elH * 0.5, z: elCenterZ, w: 0.35, h: elH, d: 4.4, kind: 'partition' },
  );

  // 8. Dedicated Endpoint Rooms, Partition Dividers, Archetype-Matched Furniture & Workstations
  const districtEndpoints = getEndpointRoomsByDistrict(t.districtId);

  // Atrium seating benches kept well clear of entrance portal & staircase
  furniture.push(
    { id: `${t.districtId}:f:bench-w`, kind: 'bench', floorIndex: 0, x: -12, z: -6, w: 0.9, d: 3.2, h: 0.55 },
    { id: `${t.districtId}:f:bench-e`, kind: 'bench', floorIndex: 0, x: 12, z: -6, w: 0.9, d: 3.2, h: 0.55 },
  );

  // Group endpoint rooms by floor so adjacent rooms on the same band receive real dividing walls
  const clearAHW = ahw + 2.4;
  const clearAHD = ahd + 2.4;

  for (let fi = 0; fi < t.floorsCount; fi++) {
    const flY = floors[fi].elevationY;
    const flRooms = districtEndpoints.filter((r) => r.floorIndex === fi);
    const perimeter = flRooms.filter((r) => r.roomId !== 'cn-arrival-atrium' && r.roomId !== 'ac-entrance');
    const northCount = Math.ceil(perimeter.length / 2);

    // Build real interior atrium arrival rooms if present on this floor
    for (const r of flRooms) {
      if (r.roomId === 'cn-arrival-atrium' || r.roomId === 'ac-entrance') {
        const comp = buildRoomComposition(r, bldgGeom);
        compositions.push(comp);
        const ws = comp.primaryWorkstation;
        rooms.push({
          id: r.roomId,
          name: r.roomName,
          floorIndex: fi,
          minX: comp.dimensions.minX,
          maxX: comp.dimensions.maxX,
          minZ: comp.dimensions.minZ,
          maxZ: comp.dimensions.maxZ,
          purpose: r.roomPurpose,
          endpointId: r.endpointId,
          route: r.route,
          archetype: r.roomArchetype,
          accentHex: r.accentHex,
          lightingMood: r.lightingMood,
          doorFacing: comp.hudMount.wall === 'north' ? 'south' : 'north',
          workstationLabel: r.workstationLabel,
        });
        for (const f of comp.furniture) {
          if (!f.collides) continue;
          furniture.push({
            id: f.id,
            kind: mapFurnKind(f.kind),
            floorIndex: fi,
            x: f.x,
            z: f.z,
            w: f.w,
            d: f.d,
            h: f.h,
            ...(f.baseY !== undefined ? { baseY: f.baseY } : {}),
          });
        }
        interactables.push({
          id: `${r.roomId}:int:ws`,
          kind: 'workstation',
          label: r.workstationLabel,
          subtitle: `${r.roomName} · ${r.floorLabel}`,
          actionLabel: r.workstationActionLabel,
          localX: ws.x,
          localY: flY + 1.35,
          localZ: ws.z,
          floorIndex: fi,
          route: getConcreteNavigationRoute(r),
          roomId: r.roomId,
        });
      }
    }

    // Build every dedicated perimeter room sorted strictly by slot-computed bounds (never declaration order!)
    const perimeterWithBounds = perimeter.map((r) => ({
      room: r,
      bounds: computeRoomBoundsInBuilding(r, w, d, atriumW, atriumD, wt),
    }));
    const northPlaced = perimeterWithBounds
      .filter((x) => x.bounds.doorFacing === 'south')
      .sort((a, b) => a.bounds.minX - b.bounds.minX);
    const southPlaced = perimeterWithBounds
      .filter((x) => x.bounds.doorFacing === 'north')
      .sort((a, b) => a.bounds.minX - b.bounds.minX);
    void northCount;

    const placeBand = (band: typeof perimeterWithBounds, isNorthBand: boolean) => {
      band.forEach(({ room: r, bounds: b }, bandIdx) => {
        const comp = buildRoomComposition(r, bldgGeom);
        compositions.push(comp);
        const rMinX = b.minX;
        const rMaxX = b.maxX;
        const rMinZ = b.minZ;
        const rMaxZ = b.maxZ;
        const rCx = b.centerX;
        const rW = rMaxX - rMinX;
        const roomPartH = getFloorCeilingY(fi) - flY;
        const portalClearH = 3.25;

        rooms.push({
          id: r.roomId,
          name: r.roomName,
          floorIndex: fi,
          minX: rMinX,
          maxX: rMaxX,
          minZ: rMinZ,
          maxZ: rMaxZ,
          purpose: r.roomPurpose,
          endpointId: r.endpointId,
          route: r.route,
          archetype: r.roomArchetype,
          accentHex: r.accentHex,
          lightingMood: r.lightingMood,
          doorFacing: b.doorFacing,
          workstationLabel: r.workstationLabel,
        });

        // Full-height divider partition between adjacent rooms in the same band,
        // extending continuously to the back exterior wall inner face and omitting
        // any segment that would bisect the ground-floor entrance corridor.
        if (bandIdx > 0) {
          const divX = rMinX - 0.6;
          const overlapM = NOCTURNE_BUILDING_STANDARD.interior.partitions.junctionOverlapM;
          const backInnerZ = isNorthBand ? -(hd - wt * 0.5) : hd - wt * 0.5;
          const dividerMinZ = isNorthBand ? backInnerZ - overlapM : rMinZ;
          const dividerMaxZ = isNorthBand ? rMaxZ : backInnerZ + overlapM;
          const dividerFootprint = {
            minX: divX - 0.18,
            maxX: divX + 0.18,
            minZ: dividerMinZ,
            maxZ: dividerMaxZ,
          };
          const dividerIntersectsEntry =
            fi === 0 && intersectsLocalXZBounds(dividerFootprint, mainEntranceCorridor);
          const dividerOpenings = dividerIntersectsEntry
            ? normalizeSpanOpenings(dividerMinZ, dividerMaxZ, [{
                min: mainEntranceCorridor.minZ,
                max: mainEntranceCorridor.maxZ,
              }])
            : [];
          const dividerSegments = subtractSpanOpeningsFromSpan(
            dividerMinZ,
            dividerMaxZ,
            dividerOpenings,
            0.45,
          );
          dividerSegments.forEach((segment, segmentIndex) => {
            walls.push({
              id: segmentIndex === 0
                ? `${r.roomId}:div:w`
                : `${r.roomId}:div:w:${segmentIndex}`,
              x: divX,
              y: flY + roomPartH * 0.5,
              z: (segment.min + segment.max) * 0.5,
              w: 0.36,
              h: roomPartH,
              d: segment.max - segment.min,
              kind: 'partition',
            });
          });
        }

        // Preserve every room front wall. Cut only the room door and the exact
        // public-approach overlap from the wall span.
        if (rW >= 7.5) {
          const portalW = Math.min(5.2, Math.max(3.4, rW * 0.44));
          const frontZ = isNorthBand ? rMaxZ - 0.25 : rMinZ + 0.25;
          const wallHalfDepth = 0.19;
          const openings = [{
            min: rCx - portalW * 0.5,
            max: rCx + portalW * 0.5,
          }];
          const publicApproachTouchesFront =
            fi === 0 &&
            mainEntranceCorridor.minZ <= frontZ + wallHalfDepth &&
            mainEntranceCorridor.maxZ >= frontZ - wallHalfDepth;
          if (publicApproachTouchesFront) {
            const publicOpening = {
              min: Math.max(rMinX, mainEntranceCorridor.minX),
              max: Math.min(rMaxX, mainEntranceCorridor.maxX),
            };
            if (publicOpening.max - publicOpening.min > 0.2) openings.push(publicOpening);
          }

          const mergedOpenings = normalizeSpanOpenings(rMinX, rMaxX, openings);
          const frontWallSegments = subtractSpanOpeningsFromSpan(
            rMinX,
            rMaxX,
            mergedOpenings,
            0.2,
          );
          frontWallSegments.forEach((segment, segmentIndex) => {
            walls.push({
              id: `${r.roomId}:front:side:${segmentIndex}`,
              x: (segment.min + segment.max) * 0.5,
              y: flY + roomPartH * 0.5,
              z: frontZ,
              w: segment.max - segment.min,
              h: roomPartH,
              d: 0.34,
              kind: 'partition',
            });
          });

          // Close the 0.42m gap at divider/front-wall T-junctions with a
          // continuous return that overlaps both wall pieces by 0.03m.
          const addFrontReturn = (side: 'left' | 'right', dividerX: number, hasPanel: boolean) => {
            if (!hasPanel) return;
            const gapMin = side === 'left' ? dividerX + 0.18 : rMaxX;
            const gapMax = side === 'left' ? rMinX : dividerX - 0.18;
            const gapWidth = gapMax - gapMin;
            if (gapWidth <= 0.04) return;
            const returnBounds = {
              minX: gapMin - 0.03,
              maxX: gapMax + 0.03,
              minZ: frontZ - 0.17,
              maxZ: frontZ + 0.17,
            };
            if (fi === 0 && intersectsLocalXZBounds(returnBounds, mainEntranceCorridor)) return;
            walls.push({
              id: `${r.roomId}:front:return:${side}`,
              x: (gapMin + gapMax) * 0.5,
              y: flY + roomPartH * 0.5,
              z: frontZ,
              w: gapWidth + 0.06,
              h: roomPartH,
              d: 0.34,
              kind: 'partition',
            });
          };
          if (bandIdx > 0) {
            const dividerX = rMinX - 0.6;
            addFrontReturn(
              'left',
              dividerX,
              frontWallSegments.some((segment) => Math.abs(segment.min - rMinX) < 1e-6),
            );
          }
          if (bandIdx + 1 < band.length) {
            const nextRoomMinX = band[bandIdx + 1].bounds.minX;
            const dividerX = nextRoomMinX - 0.6;
            addFrontReturn(
              'right',
              dividerX,
              frontWallSegments.some((segment) => Math.abs(segment.max - rMaxX) < 1e-6),
            );
          }

          const lintelH = roomPartH - portalClearH;
          if (lintelH > 0.2) {
            mergedOpenings.forEach((opening, openingIndex) => {
              walls.push({
                id: openingIndex === 0
                  ? `${r.roomId}:front:lintel`
                  : `${r.roomId}:front:lintel:${openingIndex}`,
                x: (opening.min + opening.max) * 0.5,
                y: flY + portalClearH + lintelH * 0.5,
                z: frontZ,
                w: opening.max - opening.min + 0.12,
                h: lintelH,
                d: 0.38,
                kind: 'partition',
              });
            });
          }
        }

        // Sync colliders directly from the room's composition furniture list using
        // true rotated XZ footprints so physics always matches rendered meshes.
        for (const f of comp.furniture) {
          if (!f.collides) continue;
          const cos = Math.abs(Math.cos(f.rotationY));
          const sin = Math.abs(Math.sin(f.rotationY));
          const worldW = f.w * cos + f.d * sin;
          const worldD = f.w * sin + f.d * cos;
          furniture.push({
            id: f.id,
            kind: mapFurnKind(f.kind),
            floorIndex: fi,
            x: f.x,
            z: f.z,
            w: worldW,
            d: worldD,
            h: f.h,
            ...(f.baseY !== undefined ? { baseY: f.baseY } : {}),
          });
        }

        interactables.push({
          id: `${r.roomId}:int:ws`,
          kind: 'workstation',
          label: r.workstationLabel,
          subtitle: `${r.roomName} · ${r.floorLabel}`,
          actionLabel: r.workstationActionLabel,
          localX: comp.primaryWorkstation.x,
          localY: flY + 1.35,
          localZ: comp.primaryWorkstation.z,
          floorIndex: fi,
          route: getConcreteNavigationRoute(r),
          roomId: r.roomId,
        });
      });
    };

    placeBand(northPlaced, true);
    placeBand(southPlaced, false);
  }

  // Draftwork Cafeteria zone inside the existing Commons Main Gathering Hall
  if (t.districtId === 'commons') {
    rooms.push({
      id: DRAFTWORK_CAFETERIA_ID,
      name: DRAFTWORK_CAFETERIA_DISPLAY_NAME,
      floorIndex: DRAFTWORK_CAFETERIA_BOUNDS.floorIndex,
      minX: DRAFTWORK_CAFETERIA_BOUNDS.minX,
      maxX: DRAFTWORK_CAFETERIA_BOUNDS.maxX,
      minZ: DRAFTWORK_CAFETERIA_BOUNDS.minZ,
      maxZ: DRAFTWORK_CAFETERIA_BOUNDS.maxZ,
      purpose: 'Public gathering cafeteria inside the Commons Main Gathering Hall',
    });
    for (const f of DRAFTWORK_CAFETERIA_FURNITURE) {
      furniture.push({
        id: f.id,
        kind: f.kind === 'chair' ? 'bench' : f.kind,
        floorIndex: 0,
        x: f.x,
        z: f.z,
        w: f.w,
        d: f.d,
        h: f.h,
      });
    }
    for (const item of DRAFTWORK_CAFETERIA_INTERACTABLES) {
      interactables.push({
        id: item.id,
        kind: 'social',
        label: item.label,
        subtitle: item.subtitle,
        actionLabel: item.actionLabel,
        localX: item.localX,
        localY: item.localY,
        localZ: item.localZ,
        floorIndex: 0,
        roomId: DRAFTWORK_CAFETERIA_ID,
      });
    }
  }

  // Retain central fallback atrium label record if building has no ground atrium room
  if (!rooms.some((r) => r.floorIndex === 0 && r.minX <= 0 && r.maxX >= 0 && r.minZ <= 0 && r.maxZ >= 0)) {
    rooms.push({
      id: `${t.districtId}:r:atrium`,
      name: t.atriumName,
      floorIndex: 0,
      minX: -ahw - 4,
      maxX: ahw + 4,
      minZ: -ahd - 4,
      maxZ: ahd + 4,
      purpose: 'Central civic hall',
    });
  }

  // 10. Plaza spawn point placed comfortably outside entrance facing directly INTO the portal doors
  const doorId = `${t.districtId}:door:main`;
  const elId = `${t.districtId}:elevator:main`;
  let plazaSpawnLocal = { x: 0, z: -(hd + 40), yaw: 0 };
  if (t.entranceSide === 'south') plazaSpawnLocal = { x: 0, z: hd + 40, yaw: Math.PI };
  if (t.entranceSide === 'west') plazaSpawnLocal = { x: -(hw + 40), z: 0, yaw: Math.PI * 0.5 };
  if (t.entranceSide === 'east') plazaSpawnLocal = { x: hw + 40, z: 0, yaw: -Math.PI * 0.5 };

  // Interactables: Door, Elevator Call buttons on each floor, Workspace Stations
  const doorLocalX = t.entranceSide === 'west' ? -hw : t.entranceSide === 'east' ? hw : 0;
  const doorLocalZ = t.entranceSide === 'north' ? -hd : t.entranceSide === 'south' ? hd : 0;

  interactables.push({
    id: `${t.districtId}:int:door`,
    kind: 'door',
    label: `${t.name} Entrance`,
    subtitle: 'Automatic two-way sliding glass portal',
    actionLabel: 'Open / close entry',
    localX: doorLocalX,
    localY: 1.6,
    localZ: doorLocalZ,
    floorIndex: 0,
    doorId,
  });

  floors.forEach((f) => {
    interactables.push({
      id: `${t.districtId}:int:el-call-${f.index}`,
      kind: 'elevator-call',
      label: `${t.name} Lift`,
      subtitle: `Call elevator to ${f.label}`,
      actionLabel: 'Call lift',
      localX: elMinX - 0.6,
      localY: f.elevationY + 1.4,
      localZ: elCenterZ + 1.8,
      floorIndex: f.index,
      elevatorId: elId,
      targetFloor: f.index,
    });
  });

  // Generic atrium consoles only kept if no endpoint workstation already sits in the atrium
  if (!interactables.some((i) => i.floorIndex === 0 && Math.abs(i.localX) <= clearAHW && Math.abs(i.localZ) <= clearAHD)) {
    interactables.push({
      id: `${t.districtId}:int:ws-primary`,
      kind: 'display',
      label: `${t.name} Directory`,
      subtitle: t.atriumName,
      actionLabel: `Open ${t.name.split(' ')[0]} workspace`,
      localX: -11.5,
      localY: 1.35,
      localZ: 4.5,
      floorIndex: 0,
      route: t.route,
    });
  }

  return {
    districtId: t.districtId,
    name: t.name,
    route: t.route,
    worldCenterX: center.x,
    worldCenterZ: center.z,
    widthM: w,
    depthM: d,
    wallThicknessM: wt,
    shellHeightM: shellH,
    entranceSide: t.entranceSide,
    doorWidthM: doorW,
    doorHeightM: doorH,
    atriumWidthM: atriumW,
    atriumDepthM: atriumD,
    plazaSpawnLocal,
    style: t.style,
    accentKey: t.accentKey,
    floors,
    rooms,
    walls,
    stairs,
    furniture,
    compositions,
    elevator: {
      id: elId,
      label: `${t.name.split(' ')[0]} Lift`,
      localMinX: elMinX,
      localMaxX: elMaxX,
      localMinZ: elMinZ,
      localMaxZ: elMaxZ,
      doorSide: 'west',
    },
    interactables,
  };
}

export const MEGABUILDING_SPECS: readonly MegabuildingSpec[] = BUILDING_TEMPLATES.map(buildMegabuildingSpec);

export function getMegabuildingSpec(id: MasterplanDistrictId): MegabuildingSpec {
  return MEGABUILDING_SPECS.find((b) => b.districtId === id) ?? MEGABUILDING_SPECS[0];
}

export function getPlazaSpawnWorld(id: MasterplanDistrictId): { x: number; y: number; z: number; yaw: number } {
  const b = getMegabuildingSpec(id);
  return {
    x: b.worldCenterX + b.plazaSpawnLocal.x,
    y: 0,
    z: b.worldCenterZ + b.plazaSpawnLocal.z,
    yaw: b.plazaSpawnLocal.yaw,
  };
}

/**
 * Resolve a player-safe point just outside a building's real public entrance.
 * This is the physical counterpart to the camera-only exit choreography.
 */
export function getBuildingExteriorExitSpawnWorld(
  id: MasterplanDistrictId,
  clearanceM = 2.8,
): { x: number; y: number; z: number; yaw: number } {
  const building = getMegabuildingSpec(id);
  const clearance = Number.isFinite(clearanceM)
    ? Math.max(1.5, Math.min(12, clearanceM))
    : 2.8;
  let x = building.worldCenterX;
  let z = building.worldCenterZ;
  let yaw = 0;

  switch (building.entranceSide) {
    case 'north':
      z -= building.depthM * 0.5 + clearance;
      yaw = 0; // Face +Z, back toward the north entrance.
      break;
    case 'south':
      z += building.depthM * 0.5 + clearance;
      yaw = Math.PI; // Face -Z, back toward the south entrance.
      break;
    case 'west':
      x -= building.widthM * 0.5 + clearance;
      yaw = Math.PI * 0.5; // Face +X, back toward the west entrance.
      break;
    case 'east':
      x += building.widthM * 0.5 + clearance;
      yaw = -Math.PI * 0.5; // Face -X, back toward the east entrance.
      break;
  }

  return { x, y: 0, z, yaw };
}

export interface WorldBuildingInteractable {
  id: string;
  kind: InteractableKind;
  label: string;
  subtitle?: string;
  actionLabel: string;
  worldX: number;
  worldY: number;
  worldZ: number;
  floorIndex: number;
  districtId: MasterplanDistrictId;
  route?: string;
  roomId?: string;
  doorId?: string;
  elevatorId?: string;
  targetFloor?: number;
  stationId?: string;
  podStopId?: string;
  destinationStationId?: string;
  lineId?: 'core-loop' | 'horizon-spur';
}

/**
 * Generate the single-source-of-truth PhysicsWorld containing ALL 9 real enclosed
 * megabuildings' colliders, doors, staircases, and working elevators.
 */
export function buildMasterPhysicsWorld(): {
  physicsWorld: PhysicsWorld;
  interactables: WorldBuildingInteractable[];
} {
  const colliders: AABBCollider[] = [];
  const registeredColliderIds = new Set<string>();
  const registerCollider = (col: AABBCollider): void => {
    if (!col.id || registeredColliderIds.has(col.id)) {
      throw new Error(`Duplicate or empty physics collider id: "${col.id}"`);
    }
    registeredColliderIds.add(col.id);
    colliders.push(col);
  };
  const stairs: StairVolume[] = [];
  const doors: DoorState[] = [];
  const elevators: ElevatorState[] = [];
  const interactables: WorldBuildingInteractable[] = [];
  const sharedPlazaBoxes = getCivicPlazaLocalBoxes();

  for (const b of MEGABUILDING_SPECS) {
    const ox = b.worldCenterX;
    const oz = b.worldCenterZ;

    // 1. Structural walls, slabs, railings, columns, partitions
    for (const w of b.walls) {
      const cat =
        w.kind === 'slab'
          ? 'floor'
          : w.kind === 'ceiling'
            ? 'ceiling'
            : w.kind === 'railing'
              ? 'railing'
            : w.kind === 'pillar'
              ? 'pillar'
              : 'wall';
      registerCollider({
        id: w.id,
        category: cat,
        minX: ox + w.x - w.w * 0.5,
        maxX: ox + w.x + w.w * 0.5,
        minY: w.y - w.h * 0.5,
        maxY: w.y + w.h * 0.5,
        minZ: oz + w.z - w.d * 0.5,
        maxZ: oz + w.z + w.d * 0.5,
      });
    }

    // 2. Furniture colliders (respecting optional elevated baseY e.g. stage podium)
    for (const f of b.furniture) {
      const flY = (b.floors[f.floorIndex]?.elevationY ?? 0) + (f.baseY ?? 0);
      registerCollider({
        id: f.id,
        category: 'furniture',
        minX: ox + f.x - f.w * 0.5,
        maxX: ox + f.x + f.w * 0.5,
        minY: flY,
        maxY: flY + f.h,
        minZ: oz + f.z - f.d * 0.5,
        maxZ: oz + f.z + f.d * 0.5,
      });
    }

    // 3. Sliding monumental portal door (blocks when closed, opens on proximity)
    const doorId = `${b.districtId}:door:main`;
    const isHorizontal = b.entranceSide === 'north' || b.entranceSide === 'south';
    const dLocalX = b.entranceSide === 'west' ? -b.widthM * 0.5 : b.entranceSide === 'east' ? b.widthM * 0.5 : 0;
    const dLocalZ = b.entranceSide === 'north' ? -b.depthM * 0.5 : b.entranceSide === 'south' ? b.depthM * 0.5 : 0;
    const doorThick = 0.6;
    const doorCollider: AABBCollider = {
      id: `${doorId}:col`,
      category: 'door',
      doorId,
      minX: ox + dLocalX - (isHorizontal ? b.doorWidthM * 0.5 : doorThick * 0.5),
      maxX: ox + dLocalX + (isHorizontal ? b.doorWidthM * 0.5 : doorThick * 0.5),
      minY: 0,
      maxY: b.doorHeightM,
      minZ: oz + dLocalZ - (isHorizontal ? doorThick * 0.5 : b.doorWidthM * 0.5),
      maxZ: oz + dLocalZ + (isHorizontal ? doorThick * 0.5 : b.doorWidthM * 0.5),
    };
    registerCollider(doorCollider);
    doors.push({
      id: doorId,
      centerX: ox + dLocalX,
      centerY: 0,
      centerZ: oz + dLocalZ,
      slideAxis: isHorizontal ? 'x' : 'z',
      widthM: b.doorWidthM,
      heightM: b.doorHeightM,
      // Open early from either side so the public portal works as a clear entry and exit.
      autoOpenRadiusM: 13,
      openProgress: 0,
      manualOpen: false,
      collider: doorCollider,
    });

    // Protect every elevator landing with a normally-closed gate. Only the
    // landing aligned with the cabin may become passable.
    const elevatorDepthM = b.elevator.localMaxZ - b.elevator.localMinZ;
    const elevatorCenterZ = (b.elevator.localMinZ + b.elevator.localMaxZ) * 0.5;
    for (const floor of b.floors) {
      const landingDoorId = `${b.elevator.id}:landing:${floor.index}`;
      const collider: AABBCollider = {
        id: `${landingDoorId}:col`,
        category: 'door',
        doorId: landingDoorId,
        minX: ox + b.elevator.localMinX,
        maxX: ox + b.elevator.localMinX + 0.24,
        minY: floor.elevationY,
        maxY: floor.elevationY + 2.45,
        minZ: oz + b.elevator.localMinZ,
        maxZ: oz + b.elevator.localMaxZ,
      };
      registerCollider(collider);
      doors.push({
        id: landingDoorId,
        centerX: ox + b.elevator.localMinX + 0.12,
        centerY: floor.elevationY,
        centerZ: oz + elevatorCenterZ,
        slideAxis: 'z',
        widthM: elevatorDepthM,
        heightM: 2.45,
        autoOpenRadiusM: 0,
        openProgress: floor.index === 0 ? 1 : 0,
        manualOpen: false,
        collider,
        elevatorId: b.elevator.id,
        elevatorFloorIndex: floor.index,
      });
    }

    // 4. Physical staircases
    for (const s of b.stairs) {
      const fromY = b.floors[s.fromFloor]?.elevationY ?? 0;
      const toY = b.floors[s.toFloor]?.elevationY ?? 5.2;
      // Note: north edge (minZ) reaches upper landing toY, south edge (maxZ) rests on ground fromY
      stairs.push({
        id: s.id,
        minX: ox + s.minX,
        maxX: ox + s.maxX,
        minZ: oz + s.minZ,
        maxZ: oz + s.maxZ,
        axis: s.axis,
        startY: toY,
        endY: fromY,
      });
    }

    // 5. Working elevator shaft & stops
    const stops: ElevatorFloorStop[] = b.floors.map((f) => ({
      index: f.index,
      label: f.label,
      elevationY: f.elevationY,
    }));
    elevators.push({
      id: b.elevator.id,
      label: b.elevator.label,
      districtId: b.districtId,
      minX: ox + b.elevator.localMinX,
      maxX: ox + b.elevator.localMaxX,
      minZ: oz + b.elevator.localMinZ,
      maxZ: oz + b.elevator.localMaxZ,
      doorSide: b.elevator.doorSide,
      floors: stops,
      currentY: 0,
      currentFloorIndex: 0,
      targetFloorIndex: 0,
      moving: false,
      doorProgress: 1,
      dwellTimerSec: 0,
    });

    // 6. World-space interactable targets for raycasting & proximity prompts
    for (const int of b.interactables) {
      interactables.push({
        id: int.id,
        kind: int.kind,
        label: int.label,
        subtitle: int.subtitle,
        actionLabel: int.actionLabel,
        worldX: ox + int.localX,
        worldY: int.localY,
        worldZ: oz + int.localZ,
        floorIndex: int.floorIndex,
        districtId: b.districtId,
        route: int.route,
        roomId: int.roomId,
        doorId: int.doorId,
        elevatorId: int.elevatorId,
        targetFloor: int.targetFloor,
      });
    }

    // 7. Civic entrance plaza colliders for ALL 9 megabuildings (pools, granite planters, plaza benches)
    for (const box of sharedPlazaBoxes) {
      registerCollider(civicPlazaLocalToWorldAABB(b, box));
    }

    // 8. Ground-atrium custom fixtures (wayfinding column + 3 corner planters)
    for (const fx of getAtriumFixtureLocalBoxes(b.districtId, b.atriumWidthM, b.atriumDepthM)) {
      registerCollider({
        id: fx.id,
        category: fx.category,
        minX: ox + fx.x - fx.w * 0.5,
        maxX: ox + fx.x + fx.w * 0.5,
        minY: fx.minY,
        maxY: fx.maxY,
        minZ: oz + fx.z - fx.d * 0.5,
        maxZ: oz + fx.z + fx.d * 0.5,
      });
    }

    // 9. Commons custom architecture: Draftwork Cafeteria arch, Community Theatre stage/steps/arch/proscenium, & Draftwork Park
    if (b.districtId === 'commons') {
      for (const box of [...getCafeteriaArchwayLocalBoxes(), ...getCommunityTheatreLocalBoxes()]) {
        registerCollider({
          id: box.id,
          category: box.category,
          minX: ox + box.x - box.w * 0.5,
          maxX: ox + box.x + box.w * 0.5,
          minY: box.minY,
          maxY: box.maxY,
          minZ: oz + box.z - box.d * 0.5,
          maxZ: oz + box.z + box.d * 0.5,
        });
      }
      for (const f of DRAFTWORK_PARK_FURNITURE) {
        // Plaza uses rotY = +PI/2: plazaZ maps to world X, plazaX maps to world -Z
        const wpos = parkPlazaLocalToWorld(ox, oz, f.plazaX, f.plazaZ, f.baseY);
        const halfWorldX = f.d * 0.5;
        const halfWorldZ = f.w * 0.5;
        registerCollider({
          id: f.id,
          category: 'furniture',
          minX: wpos.x - halfWorldX,
          maxX: wpos.x + halfWorldX,
          minY: f.baseY,
          maxY: f.baseY + f.h + (f.kind === 'bench' ? BENCH_BACKREST_TOP_EXTENSION_M : 0),
          minZ: wpos.z - halfWorldZ,
          maxZ: wpos.z + halfWorldZ,
        });
      }
      for (const pint of DRAFTWORK_PARK_INTERACTABLES) {
        const wpos = parkPlazaLocalToWorld(ox, oz, pint.plazaX, pint.plazaZ, pint.localY);
        interactables.push({
          id: pint.id,
          kind: 'social',
          label: pint.label,
          subtitle: pint.subtitle,
          actionLabel: pint.actionLabel,
          worldX: wpos.x,
          worldY: pint.localY,
          worldZ: wpos.z,
          floorIndex: 0,
          districtId: 'commons',
        });
      }
    }
  }

  // 10. Walkable oriented decks, raised sidewalks and approach ramps for
  // inter-district road bridges. Consume the same exact road placements as
  // the renderer and structural collision registry.
  const orientedDecks: OrientedDeckVolume[] = [];
  for (const tr of getTrimmedRoadSegments()) {
    if (tr.seg.kind !== 'bridge') continue;
    const { seg, length, angle: rotY } = tr;
    const mx = (tr.sx + tr.ex) * 0.5;
    const mz = (tr.sz + tr.ez) * 0.5;
    const deckTopY = BRIDGE_DECK_STANDARD.deckTopY;
    const sinR = Math.sin(rotY);
    const cosR = Math.cos(rotY);
    orientedDecks.push({
      id: `${seg.id}:deck`,
      centerX: mx,
      centerZ: mz,
      rotY,
      halfWidthM: seg.widthM * 0.5,
      halfLengthM: length * 0.5,
      startY: deckTopY,
      endY: deckTopY,
      surface: 'concrete',
    });
    for (const side of [-1, 1]) {
      const sideOffset = side * (seg.widthM * 0.5 + BRIDGE_DECK_STANDARD.sidewalkCenterOffsetM);
      const sidewalkTopY =
        BRIDGE_DECK_STANDARD.deckGroupY +
        BRIDGE_DECK_STANDARD.sidewalkCenterY +
        BRIDGE_DECK_STANDARD.sidewalkThicknessM * 0.5;
      orientedDecks.push({
        id: `${seg.id}:sidewalk:${side < 0 ? 'l' : 'r'}`,
        centerX: mx + sideOffset * cosR,
        centerZ: mz - sideOffset * sinR,
        rotY,
        halfWidthM: BRIDGE_DECK_STANDARD.sidewalkWidthM * 0.5,
        halfLengthM: length * 0.5,
        startY: sidewalkTopY,
        endY: sidewalkTopY,
        surface: 'concrete',
      });
    }
    for (const endDir of [-1, 1] as const) {
      const ramp = computeBridgeRampTransform(length, endDir);
      orientedDecks.push({
        id: `${seg.id}:ramp:${endDir < 0 ? 'n' : 'p'}`,
        centerX: mx + sinR * ramp.localZ,
        centerZ: mz + cosR * ramp.localZ,
        rotY,
        halfWidthM:
          (seg.widthM + BRIDGE_DECK_STANDARD.sidewalkOuterExtensionM * 2) * 0.5,
        halfLengthM: BRIDGE_DECK_STANDARD.rampLengthM * 0.5,
        startY: endDir < 0 ? 0 : deckTopY,
        endY: endDir < 0 ? deckTopY : 0,
        surface: 'concrete',
      });
    }
  }

  const physicsWorld: PhysicsWorld = { colliders, stairs, doors, elevators, orientedDecks, groundY: 0 };
  appendMasterplanPhysics(physicsWorld);
  return {
    physicsWorld,
    interactables,
  };
}

/** Identify which building, floor, and room a player coordinate currently occupies */
export function locatePlayerInWorld(
  worldX: number,
  feetY: number,
  worldZ: number,
): {
  districtId: MasterplanDistrictId;
  districtName: string;
  buildingId: string | null;
  buildingName: string | null;
  floorIndex: number;
  floorLabel: string;
  roomId: string | null;
  roomName: string | null;
  insideBuilding: boolean;
  nearPlaza: boolean;
} {
  let nearestDist = Infinity;
  let nearest = MEGABUILDING_SPECS[0];

  for (const b of MEGABUILDING_SPECS) {
    const lx = worldX - b.worldCenterX;
    const lz = worldZ - b.worldCenterZ;
    const inside =
      Math.abs(lx) <= b.widthM * 0.5 &&
      Math.abs(lz) <= b.depthM * 0.5 &&
      feetY >= -0.5 &&
      feetY <= b.shellHeightM + 2;

    if (inside) {
      // Find matching floor
      let floorIdx = 0;
      let bestDy = Infinity;
      for (const f of b.floors) {
        const dy = Math.abs(feetY - f.elevationY);
        if (dy < bestDy) {
          bestDy = dy;
          floorIdx = f.index;
        }
      }
      const floorObj = b.floors[floorIdx] ?? b.floors[0];
      const room = b.rooms.find(
        (r) =>
          r.floorIndex === floorIdx &&
          lx >= r.minX &&
          lx <= r.maxX &&
          lz >= r.minZ &&
          lz <= r.maxZ,
      );
      const atriumFallback =
        floorIdx === 0
          ? b.rooms.find(
              (r) => r.floorIndex === 0 && r.id === `${b.districtId}:r:atrium`,
            )
          : undefined;
      const dMeta = MASTERPLAN_DISTRICTS.find((d) => d.id === b.districtId)!;
      const fallbackRoomId =
        floorIdx === 0
          ? atriumFallback?.id ?? `${b.districtId}:r:atrium`
          : `${b.districtId}:f${floorIdx}:concourse`;
      const fallbackRoomName =
        floorIdx === 0
          ? atriumFallback?.name ?? b.rooms.find((r) => r.floorIndex === 0)?.name ?? null
          : `${floorObj.label} Concourse`;
      return {
        districtId: b.districtId,
        districtName: dMeta.name,
        buildingId: `bldg-${b.districtId}`,
        buildingName: b.name,
        floorIndex: floorIdx,
        floorLabel: floorObj.label,
        roomId: room?.id ?? fallbackRoomId,
        roomName: room?.name ?? fallbackRoomName,
        insideBuilding: true,
        nearPlaza: false,
      };
    }

    const dist = Math.hypot(lx, lz);
    if (dist < nearestDist) {
      nearestDist = dist;
      nearest = b;
    }
  }

  const dMeta = MASTERPLAN_DISTRICTS.find((d) => d.id === nearest.districtId)!;
  const nearPlaza = nearestDist < 125;
  return {
    districtId: nearest.districtId,
    districtName: dMeta.name,
    buildingId: null,
    buildingName: null,
    floorIndex: 0,
    floorLabel: 'Street · Plaza',
    roomId: null,
    roomName: nearPlaza ? `${dMeta.name} Plaza` : 'Boulevard',
    insideBuilding: false,
    nearPlaza,
  };
}

export const INTERIOR_EXIT_HYSTERESIS_HORIZONTAL_M = 1.2;
export const INTERIOR_EXIT_HYSTERESIS_VERTICAL_M = 1.5;

/**
 * Stabilizes building interior/exterior occupancy near doorway thresholds.
 * Entering a building uses the exact footprint from `locatePlayerInWorld`.
 * Exiting an already-active building requires stepping past a small margin
 * (1.2m horizontal, 1.5m vertical) or entering a different building, preventing
 * rapid `FIRST_PERSON_INTERIOR` <-> `BUILDING_OVERVIEW` camera/HUD thrashing.
 */
export function resolveInteriorOccupancyWithHysteresis(params: {
  worldX: number;
  feetY: number;
  worldZ: number;
  currentActiveDistrictId: MasterplanDistrictId | null;
  located: { insideBuilding: boolean; districtId: MasterplanDistrictId };
  horizontalMarginM?: number;
  verticalMarginM?: number;
}): MasterplanDistrictId | null {
  if (params.located.insideBuilding) {
    return params.located.districtId;
  }
  const activeId = params.currentActiveDistrictId;
  if (!activeId) return null;

  const building = MEGABUILDING_SPECS.find((b) => b.districtId === activeId);
  if (!building) return null;

  const hMargin = params.horizontalMarginM ?? INTERIOR_EXIT_HYSTERESIS_HORIZONTAL_M;
  const vMargin = params.verticalMarginM ?? INTERIOR_EXIT_HYSTERESIS_VERTICAL_M;
  const lx = Math.abs(params.worldX - building.worldCenterX);
  const lz = Math.abs(params.worldZ - building.worldCenterZ);
  const stillWithinMargin =
    lx <= building.widthM * 0.5 + hMargin &&
    lz <= building.depthM * 0.5 + hMargin &&
    params.feetY >= -0.5 - vMargin &&
    params.feetY <= building.shellHeightM + 2 + vMargin;

  return stillWithinMargin ? activeId : null;
}

