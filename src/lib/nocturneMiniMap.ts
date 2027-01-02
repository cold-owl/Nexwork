/**
 * NOCTURNE — Illustrated Architectural Field-Guide Minimap Engine.
 *
 * Pure TypeScript: zero React, DOM, or Three.js dependencies.
 * Derives ALL geometry strictly from canonical world sources:
 * - `MASTERPLAN_DISTRICTS` & `getMasterplanRoadSegments()`
 * - `MEGABUILDING_SPECS` & `getAtlasBuildings()`
 * - `CIVIC_PLAZA_LAYOUT` & `getCivicPlazaFrame()`
 * - `getMasterplanLayout()` (inner parks, canal bridges)
 * - `MAGLEV_LINES`, `MAGLEV_STATIONS`, `PRT_POD_STOPS`, `PRT_POD_ROUTES`
 * - `DRAFTWORK_PARK_BOUNDS_LOCAL`
 *
 * Includes accurate Three.js yaw → SVG compass rotation, three map levels
 * (city overview, district close-up, building floor plan), real road-network
 * Dijkstra routing, and collision-aware floor-plan A* pathfinding.
 */

import {
  MASTERPLAN_DISTRICTS,
  getMasterplanCenterWorld,
  getMasterplanDistrictById,
  getMasterplanRoadSegments,
  type MasterplanDistrictId,
  type SubComponentSpec,
} from './nocturneMasterplan';
import {
  MEGABUILDING_SPECS,
  type BuildingFacadeSide,
  type FloorSpec,
  type FurnitureSpec,
  type MegabuildingSpec,
  type StairFlightSpec,
  type WallSegmentSpec,
} from './nocturneBuildingSpecs';
import {
  CANAL_INNER_R_M,
  CANAL_OUTER_R_M,
  getMasterplanLayout,
  getTrimmedRoadSegments,
} from './worldCollisionRegistry';
import {
  CIVIC_PLAZA_LAYOUT,
  civicPlazaLocalToWorld,
  getBuildingEntranceCorridorBounds,
  type LocalXZBounds,
} from './worldGeometryManifest';
import {
  MAGLEV_LINES,
  MAGLEV_STATIONS,
  PRT_POD_ROUTES,
  PRT_POD_STOPS,
} from './nocturneTransit';
import {
  DRAFTWORK_PARK_BOUNDS_LOCAL,
  parkPlazaLocalToWorld,
} from './draftworkPark';
import type { AtlasBuildingRecord } from './nocturneAtlas';

export const NOCTURNE_MINIMAP_SIZE = {
  width: 320,
  height: 212,
  padding: 18,
} as const;

export type MiniMapLevel = 'city' | 'district' | 'floor';

export interface MiniMapPoint {
  x: number;
  y: number;
}

export interface MiniMapRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MiniMapLayerVisibility {
  transit: boolean;
  details: boolean;
  labels: boolean;
}

export const DEFAULT_MINIMAP_LAYERS: MiniMapLayerVisibility = {
  transit: true,
  details: true,
  labels: true,
};

export interface MiniMapDestination {
  kind: 'district' | 'room';
  districtId: MasterplanDistrictId;
  buildingId?: string;
  roomId?: string;
  label: string;
  subtitle?: string;
  route?: string;
  floorIndex?: number;
  localX?: number;
  localZ?: number;
  worldX?: number;
  worldZ?: number;
}

export interface CityMiniMapBuildingFootprint {
  x: number;
  y: number;
  width: number;
  height: number;
  entranceSide: BuildingFacadeSide;
  door: { x1: number; y1: number; x2: number; y2: number };
  atrium: MiniMapRect;
}

export interface CityMiniMapDistrict {
  id: MasterplanDistrictId;
  code: string;
  name: string;
  route: string;
  center: MiniMapPoint;
  worldCenter: { x: number; z: number };
  x: number;
  y: number;
  width: number;
  height: number;
  building: CityMiniMapBuildingFootprint;
  plazaPolygon: MiniMapPoint[];
  subFootprints: Array<{
    id: string;
    kind: SubComponentSpec['kind'];
    x: number;
    y: number;
    width: number;
    height: number;
  }>;
}

export interface CityMiniMapRoad {
  id: string;
  from: MasterplanDistrictId;
  to: MasterplanDistrictId;
  kind: 'boulevard' | 'avenue' | 'bridge';
  widthM: number;
  start: MiniMapPoint;
  end: MiniMapPoint;
  fullStart: MiniMapPoint;
  fullEnd: MiniMapPoint;
}

export interface CityMiniMapPark {
  id: string;
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  rotDeg: number;
  hasPond: boolean;
  pondR: number;
}

export interface CityMiniMapTransitLine {
  id: 'core-loop' | 'horizon-spur';
  name: string;
  closed: boolean;
  points: MiniMapPoint[];
}

export interface CityMiniMapStation {
  id: string;
  districtId: MasterplanDistrictId;
  code: string;
  name: string;
  shortName: string;
  x: number;
  y: number;
  axis: 'x' | 'z';
  lines: readonly ('core-loop' | 'horizon-spur')[];
}

export interface CityMiniMapPodStop {
  id: string;
  districtId: MasterplanDistrictId;
  label: string;
  x: number;
  y: number;
}

export interface CityMiniMapPodRoute {
  id: string;
  fromStopId: string;
  toStopId: string;
  points: MiniMapPoint[];
}

export interface CityMiniMapLayout {
  width: number;
  height: number;
  districts: CityMiniMapDistrict[];
  roads: CityMiniMapRoad[];
  parks: CityMiniMapPark[];
  transitLines: CityMiniMapTransitLine[];
  stations: CityMiniMapStation[];
  podStops: CityMiniMapPodStop[];
  podRoutes: CityMiniMapPodRoute[];
  canalCenter: MiniMapPoint;
  canalInnerR: number;
  canalOuterR: number;
  scale: number;
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
  originX: number;
  originY: number;
  worldMetersPerGrid: number;
}

export interface DistrictMiniMapComponent {
  id: string;
  label: string;
  kind: SubComponentSpec['kind'];
  x: number;
  y: number;
  width: number;
  height: number;
  floors?: number;
}

export interface DistrictMiniMapEdgeIndicator {
  id: string;
  label: string;
  kind: 'station' | 'pod' | 'district';
  x: number;
  y: number;
  bearingDeg: number;
  distanceM: number;
}

export interface DistrictMiniMapLayout {
  width: number;
  height: number;
  districtId: MasterplanDistrictId;
  code: string;
  name: string;
  buildingName: string;
  route: string;
  worldCenter: { x: number; z: number };
  scale: number;
  minX: number;
  minZ: number;
  originX: number;
  originY: number;
  parcelBounds: MiniMapRect;
  buildingBounds: MiniMapRect;
  atriumBounds: MiniMapRect;
  entranceSide: BuildingFacadeSide;
  entranceDoor: { x1: number; y1: number; x2: number; y2: number };
  entranceWorld: { x: number; z: number };
  entrancePoint: MiniMapPoint;
  exitPoint: MiniMapPoint;
  components: DistrictMiniMapComponent[];
  plaza: {
    apronPolygon: MiniMapPoint[];
    promenadePolygon: MiniMapPoint[];
    lawns: MiniMapPoint[][];
    pools: MiniMapPoint[][];
    planters: MiniMapPoint[];
    benches: MiniMapPoint[][];
    parkPolygon: MiniMapPoint[] | null;
  };
  roads: Array<{
    id: string;
    toDistrictId: MasterplanDistrictId;
    kind: 'boulevard' | 'avenue' | 'bridge';
    widthPx: number;
    start: MiniMapPoint;
    end: MiniMapPoint;
  }>;
  stations: CityMiniMapStation[];
  podStops: CityMiniMapPodStop[];
  edgeIndicators: DistrictMiniMapEdgeIndicator[];
  floorsCount: number;
  totalRooms: number;
}

export interface FloorMiniMapRoom {
  roomId: string;
  name: string;
  floorIndex: number;
  route: string;
  purpose: string;
  x: number;
  y: number;
  width: number;
  height: number;
  center: MiniMapPoint;
  boundsLocal: LocalXZBounds;
  isAtrium: boolean;
  accentHex: string;
}

export interface FloorMiniMapWall {
  id: string;
  kind: 'exterior' | 'partition' | 'railing' | 'pillar';
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FloorMiniMapStair {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fromFloor: number;
  toFloor: number;
  direction: 'up' | 'down';
  center: MiniMapPoint;
  treads: Array<{ x1: number; y1: number; x2: number; y2: number }>;
}

export interface FloorMiniMapFurniture {
  id: string;
  kind: FurnitureSpec['kind'];
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FloorMiniMapLayout {
  width: number;
  height: number;
  districtId: MasterplanDistrictId;
  buildingId: string;
  buildingName: string;
  floorIndex: number;
  floorLabel: string;
  elevationY: number;
  totalFloors: number;
  entranceSide: BuildingFacadeSide;
  buildingBounds: MiniMapRect;
  atriumBounds: MiniMapRect & { isOpenVoid: boolean };
  entranceGap: { x1: number; y1: number; x2: number; y2: number; center: MiniMapPoint };
  entranceCorridor: MiniMapRect | null;
  rooms: FloorMiniMapRoom[];
  walls: FloorMiniMapWall[];
  stairs: FloorMiniMapStair[];
  elevator: {
    id: string;
    label: string;
    x: number;
    y: number;
    width: number;
    height: number;
    center: MiniMapPoint;
    doorSide: BuildingFacadeSide;
  };
  furniture: FloorMiniMapFurniture[];
  scale: number;
  originX: number;
  originY: number;
}

export interface CityRouteResult {
  reachable: boolean;
  districtIds: MasterplanDistrictId[];
  segments: Array<{
    id: string;
    from: MasterplanDistrictId;
    to: MasterplanDistrictId;
    kind: 'boulevard' | 'avenue' | 'bridge';
    startWorld: { x: number; z: number };
    endWorld: { x: number; z: number };
  }>;
  totalDistanceM: number;
}

export interface FloorRouteResult {
  reachable: boolean;
  pointsLocal: Array<{ x: number; z: number }>;
  distanceM: number;
}

export interface MiniMapGuidance {
  status: 'arrived' | 'same-floor' | 'cross-floor' | 'cross-building' | 'outdoor-route' | 'unreachable';
  distanceM: number;
  bearingDeg: number;
  cardinal: string;
  headline: string;
  detail: string;
  cityPointsWorld: Array<{ x: number; z: number }>;
  floorPointsLocal: Array<{ x: number; z: number }>;
  targetIndicator: 'room' | 'stair' | 'elevator' | 'entrance' | 'district' | 'none';
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function normalizeDeg(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  return ((deg % 360) + 360) % 360;
}

/**
 * Convert `SpatialWorldCanvas` yaw-derived `headingDeg` (`forward = (sin yaw, cos yaw)`)
 * to the SVG rotation angle for a North-up (`M 0 -8`) pointer arrow.
 *
 * - yaw 0° (+Z South)  → SVG 180° (pointing down)
 * - yaw 90° (+X East)  → SVG 90°  (pointing right)
 * - yaw 180° (-Z North)→ SVG 0°   (pointing up)
 * - yaw 270° (-X West) → SVG 270° (pointing left)
 */
export function headingYawToSvgRotationDeg(headingDeg: number): number {
  return normalizeDeg(180 - headingDeg);
}

/** Compass bearing in degrees where 0° = North (-Z), 90° = East (+X), 180° = South (+Z), 270° = West (-X). */
export function headingYawToCompassBearingDeg(headingDeg: number): number {
  return normalizeDeg(180 - headingDeg);
}

/** Compute compass bearing from world point `(ax, az)` to `(bx, bz)`. */
export function computeWorldBearingDeg(ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  if (Math.hypot(dx, dz) < 1e-4) return 0;
  // North = -Z (0°), East = +X (90°), South = +Z (180°), West = -X (270°)
  return normalizeDeg((Math.atan2(dx, -dz) * 180) / Math.PI);
}

const CARDINALS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;

export function compassBearingToCardinal(bearingDeg: number): string {
  const idx = Math.round(normalizeDeg(bearingDeg) / 45) % 8;
  return CARDINALS[idx];
}

/**
 * Automatically chooses the useful map scale from the real player location:
 * floor plan inside a building, district plan on its parcel/approach, otherwise city.
 *
 * Uses enter/exit hysteresis when `previousLevel` is provided so walking along a
 * district boundary never flickers between `district` and `city`.
 */
export function resolveAutomaticMiniMapLevel(params: {
  insideBuilding: boolean;
  districtId: MasterplanDistrictId;
  playerX: number;
  playerZ: number;
  previousLevel?: MiniMapLevel;
  districtPaddingM?: number;
  enterPaddingM?: number;
  exitPaddingM?: number;
}): MiniMapLevel {
  if (params.insideBuilding) return 'floor';
  if (!Number.isFinite(params.playerX) || !Number.isFinite(params.playerZ)) return 'city';

  const district = MASTERPLAN_DISTRICTS.find((entry) => entry.id === params.districtId);
  if (!district) return 'city';

  const center = getMasterplanCenterWorld(district);
  const enterPad = Math.max(0, params.enterPaddingM ?? params.districtPaddingM ?? 20);
  const exitPad = Math.max(enterPad, params.exitPaddingM ?? (params.districtPaddingM !== undefined ? params.districtPaddingM + 20 : 44));
  const padding = params.previousLevel === 'district' ? exitPad : enterPad;
  const withinDistrictX = Math.abs(params.playerX - center.x) <= district.widthM * 0.5 + padding;
  const withinDistrictZ = Math.abs(params.playerZ - center.z) <= district.depthM * 0.5 + padding;
  return withinDistrictX && withinDistrictZ ? 'district' : 'city';
}

/** Compact fixed panel dimensions; expanded sizing remains available to other callers. */
export function resolveMiniMapDimensions(
  viewportWidth: number,
  viewportHeight: number,
  expanded: boolean,
): { panelWidthPx: number; isCompact: boolean; maxSvgHeightPx: number } {
  const vw = Math.max(320, Number.isFinite(viewportWidth) ? viewportWidth : 1280);
  const vh = Math.max(480, Number.isFinite(viewportHeight) ? viewportHeight : 720);
  const isCompact = vw < 640;
  if (expanded) {
    const target = isCompact ? Math.min(280, vw - 20) : Math.min(360, Math.round(vw * 0.28));
    return {
      panelWidthPx: Math.max(220, target),
      isCompact,
      maxSvgHeightPx: Math.round(Math.min(300, vh * 0.38)),
    };
  }
  const target = isCompact ? Math.min(160, vw - 20) : 184;
  return {
    panelWidthPx: Math.max(152, target),
    isCompact,
    maxSvgHeightPx: Math.round(Math.min(128, vh * 0.24)),
  };
}

function getBuildingSpecByDistrict(districtId: MasterplanDistrictId): MegabuildingSpec {
  return MEGABUILDING_SPECS.find((s) => s.districtId === districtId) ?? MEGABUILDING_SPECS[0];
}

function getDoorSegmentLocal(spec: MegabuildingSpec): { x1: number; z1: number; x2: number; z2: number; cx: number; cz: number } {
  const hw = spec.widthM * 0.5;
  const hd = spec.depthM * 0.5;
  const halfDoor = spec.doorWidthM * 0.5;
  switch (spec.entranceSide) {
    case 'north':
      return { x1: -halfDoor, z1: -hd, x2: halfDoor, z2: -hd, cx: 0, cz: -hd };
    case 'south':
      return { x1: -halfDoor, z1: hd, x2: halfDoor, z2: hd, cx: 0, cz: hd };
    case 'east':
      return { x1: hw, z1: -halfDoor, x2: hw, z2: halfDoor, cx: hw, cz: 0 };
    case 'west':
      return { x1: -hw, z1: -halfDoor, x2: -hw, z2: halfDoor, cx: -hw, cz: 0 };
  }
}

export function getBuildingEntranceWorld(districtId: MasterplanDistrictId): { x: number; z: number } {
  const spec = getBuildingSpecByDistrict(districtId);
  const door = getDoorSegmentLocal(spec);
  return {
    x: spec.worldCenterX + door.cx,
    z: spec.worldCenterZ + door.cz,
  };
}

function getFacadeSpanM(spec: MegabuildingSpec): number {
  return spec.entranceSide === 'east' || spec.entranceSide === 'west' ? spec.depthM : spec.widthM;
}

function buildCivicRectWorldCorners(
  spec: MegabuildingSpec,
  centerX: number,
  centerZ: number,
  w: number,
  d: number,
): Array<{ x: number; z: number }> {
  const hw = w * 0.5;
  const hd = d * 0.5;
  return [
    civicPlazaLocalToWorld(spec, centerX - hw, centerZ - hd),
    civicPlazaLocalToWorld(spec, centerX + hw, centerZ - hd),
    civicPlazaLocalToWorld(spec, centerX + hw, centerZ + hd),
    civicPlazaLocalToWorld(spec, centerX - hw, centerZ + hd),
  ];
}

function createProjector(
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
  width: number,
  height: number,
  padding: number,
) {
  const spanX = Math.max(1, maxX - minX);
  const spanZ = Math.max(1, maxZ - minZ);
  const scale = Math.min(
    (width - padding * 2) / spanX,
    (height - padding * 2) / spanZ,
  );
  const contentWidth = spanX * scale;
  const contentHeight = spanZ * scale;
  const originX = (width - contentWidth) * 0.5;
  const originY = (height - contentHeight) * 0.5;
  const project = (x: number, z: number): MiniMapPoint => ({
    x: originX + (x - minX) * scale,
    y: originY + (z - minZ) * scale,
  });
  return { scale, originX, originY, project };
}

function projectToClampedEdge(
  pt: MiniMapPoint,
  width: number,
  height: number,
  inset: number,
): MiniMapPoint & { atMapEdge: boolean } {
  const x = clamp(pt.x, inset, width - inset);
  const y = clamp(pt.y, inset, height - inset);
  return {
    x,
    y,
    atMapEdge: Math.abs(pt.x - x) > 0.01 || Math.abs(pt.y - y) > 0.01,
  };
}

let _cachedCityLayout: CityMiniMapLayout | null = null;

export function createNocturneCityMiniMapLayout(): CityMiniMapLayout {
  if (_cachedCityLayout) return _cachedCityLayout;

  const { width, height, padding } = NOCTURNE_MINIMAP_SIZE;
  const worldBounds: Array<{ minX: number; maxX: number; minZ: number; maxZ: number }> = [];

  for (const district of MASTERPLAN_DISTRICTS) {
    const center = getMasterplanCenterWorld(district);
    worldBounds.push({
      minX: center.x - district.widthM * 0.5,
      maxX: center.x + district.widthM * 0.5,
      minZ: center.z - district.depthM * 0.5,
      maxZ: center.z + district.depthM * 0.5,
    });
    const spec = getBuildingSpecByDistrict(district.id);
    const apronW = getFacadeSpanM(spec) + CIVIC_PLAZA_LAYOUT.apron.extraWidthM;
    const apronCorners = buildCivicRectWorldCorners(
      spec,
      0,
      CIVIC_PLAZA_LAYOUT.apron.centerZ,
      apronW,
      CIVIC_PLAZA_LAYOUT.apron.depthM,
    );
    for (const c of apronCorners) {
      worldBounds.push({ minX: c.x, maxX: c.x, minZ: c.z, maxZ: c.z });
    }
  }

  for (const st of MAGLEV_STATIONS) {
    worldBounds.push({ minX: st.x - 10, maxX: st.x + 10, minZ: st.z - 10, maxZ: st.z + 10 });
  }

  const minX = Math.min(...worldBounds.map((entry) => entry.minX)) - 8;
  const maxX = Math.max(...worldBounds.map((entry) => entry.maxX)) + 8;
  const minZ = Math.min(...worldBounds.map((entry) => entry.minZ)) - 8;
  const maxZ = Math.max(...worldBounds.map((entry) => entry.maxZ)) + 8;

  const { scale, originX, originY, project } = createProjector(
    minX,
    maxX,
    minZ,
    maxZ,
    width,
    height,
    Math.max(8, padding - 6),
  );

  const districts: CityMiniMapDistrict[] = MASTERPLAN_DISTRICTS.map((district) => {
    const centerWorld = getMasterplanCenterWorld(district);
    const spec = getBuildingSpecByDistrict(district.id);
    const topLeft = project(
      centerWorld.x - district.widthM * 0.5,
      centerWorld.z - district.depthM * 0.5,
    );
    const bTopLeft = project(
      spec.worldCenterX - spec.widthM * 0.5,
      spec.worldCenterZ - spec.depthM * 0.5,
    );
    const atriumTopLeft = project(
      spec.worldCenterX - spec.atriumWidthM * 0.5,
      spec.worldCenterZ - spec.atriumDepthM * 0.5,
    );
    const door = getDoorSegmentLocal(spec);
    const d1 = project(spec.worldCenterX + door.x1, spec.worldCenterZ + door.z1);
    const d2 = project(spec.worldCenterX + door.x2, spec.worldCenterZ + door.z2);

    const apronW = getFacadeSpanM(spec) + CIVIC_PLAZA_LAYOUT.apron.extraWidthM;
    const plazaPolygon = buildCivicRectWorldCorners(
      spec,
      0,
      CIVIC_PLAZA_LAYOUT.apron.centerZ,
      apronW,
      CIVIC_PLAZA_LAYOUT.apron.depthM,
    ).map((pt) => project(pt.x, pt.z));

    const subFootprints = district.components
      .filter((c) => c.kind !== 'plaza' && c.kind !== 'courtyard' && c.kind !== 'garden')
      .slice(0, 6)
      .map((c) => {
        const subTL = project(
          centerWorld.x + c.offsetX - c.widthM * 0.5,
          centerWorld.z + c.offsetZ - c.depthM * 0.5,
        );
        return {
          id: c.id,
          kind: c.kind,
          x: subTL.x,
          y: subTL.y,
          width: c.widthM * scale,
          height: c.depthM * scale,
        };
      });

    return {
      id: district.id,
      code: district.code,
      name: district.name,
      route: district.route,
      center: project(spec.worldCenterX, spec.worldCenterZ),
      worldCenter: { x: spec.worldCenterX, z: spec.worldCenterZ },
      x: topLeft.x,
      y: topLeft.y,
      width: district.widthM * scale,
      height: district.depthM * scale,
      building: {
        x: bTopLeft.x,
        y: bTopLeft.y,
        width: spec.widthM * scale,
        height: spec.depthM * scale,
        entranceSide: spec.entranceSide,
        door: { x1: d1.x, y1: d1.y, x2: d2.x, y2: d2.y },
        atrium: {
          x: atriumTopLeft.x,
          y: atriumTopLeft.y,
          width: spec.atriumWidthM * scale,
          height: spec.atriumDepthM * scale,
        },
      },
      plazaPolygon,
      subFootprints,
    };
  });

  const rawSegments = getMasterplanRoadSegments();
  const trimmedById = new Map(getTrimmedRoadSegments(rawSegments).map((tr) => [tr.seg.id, tr]));

  const roads: CityMiniMapRoad[] = rawSegments.map((road) => {
    const tr = trimmedById.get(road.id);
    const start = tr ? project(tr.sx, tr.sz) : project(road.start.x, road.start.z);
    const end = tr ? project(tr.ex, tr.ez) : project(road.end.x, road.end.z);
    return {
      id: road.id,
      from: road.from,
      to: road.to,
      kind: road.kind,
      widthM: road.widthM,
      start,
      end,
      fullStart: project(road.start.x, road.start.z),
      fullEnd: project(road.end.x, road.end.z),
    };
  });

  const masterplanLayout = getMasterplanLayout();
  const parks: CityMiniMapPark[] = masterplanLayout.innerParks
    .filter((pk) => pk.x + pk.rx >= minX && pk.x - pk.rx <= maxX && pk.z + pk.rz >= minZ && pk.z - pk.rz <= maxZ)
    .map((pk) => {
      const c = project(pk.x, pk.z);
      return {
        id: pk.id,
        cx: c.x,
        cy: c.y,
        rx: pk.rx * scale,
        ry: pk.rz * scale,
        rotDeg: (pk.rot * 180) / Math.PI,
        hasPond: pk.hasPond,
        pondR: pk.pondRadiusM * scale,
      };
    });

  const transitLines: CityMiniMapTransitLine[] = MAGLEV_LINES.map((line) => ({
    id: line.id,
    name: line.name,
    closed: line.closed,
    points: line.trackPoints.map((pt) => project(pt.x, pt.z)),
  }));

  const stations: CityMiniMapStation[] = MAGLEV_STATIONS.map((st) => {
    const p = project(st.x, st.z);
    return {
      id: st.id,
      districtId: st.districtId,
      code: st.code,
      name: st.name,
      shortName: st.shortName,
      x: p.x,
      y: p.y,
      axis: st.axis,
      lines: st.lines,
    };
  });

  const podStops: CityMiniMapPodStop[] = PRT_POD_STOPS.map((stop) => {
    const p = project(stop.x, stop.z);
    return {
      id: stop.id,
      districtId: stop.districtId,
      label: stop.label,
      x: p.x,
      y: p.y,
    };
  });

  const podRoutes: CityMiniMapPodRoute[] = PRT_POD_ROUTES.map((route) => ({
    id: route.id,
    fromStopId: route.fromStopId,
    toStopId: route.toStopId,
    points: route.waypoints.map((pt) => project(pt.x, pt.z)),
  }));

  _cachedCityLayout = {
    width,
    height,
    districts,
    roads,
    parks,
    transitLines,
    stations,
    podStops,
    podRoutes,
    canalCenter: project(0, 0),
    canalInnerR: CANAL_INNER_R_M * scale,
    canalOuterR: CANAL_OUTER_R_M * scale,
    scale,
    minX,
    minZ,
    maxX,
    maxZ,
    originX,
    originY,
    worldMetersPerGrid: 100,
  };
  return _cachedCityLayout;
}

export function projectNocturneCityPlayer(
  layout: CityMiniMapLayout,
  worldX: number,
  worldZ: number,
): MiniMapPoint & { atMapEdge: boolean } {
  const raw = {
    x: layout.originX + (worldX - layout.minX) * layout.scale,
    y: layout.originY + (worldZ - layout.minZ) * layout.scale,
  };
  return projectToClampedEdge(raw, layout.width, layout.height, NOCTURNE_MINIMAP_SIZE.padding * 0.5);
}

const _districtLayoutCache = new Map<MasterplanDistrictId, DistrictMiniMapLayout>();

export function createNocturneDistrictMiniMapLayout(
  districtId: MasterplanDistrictId,
): DistrictMiniMapLayout {
  const cached = _districtLayoutCache.get(districtId);
  if (cached) return cached;

  const { width, height, padding } = NOCTURNE_MINIMAP_SIZE;
  const district = getMasterplanDistrictById(districtId);
  const spec = getBuildingSpecByDistrict(districtId);
  const centerWorld = getMasterplanCenterWorld(district);
  const apronW = getFacadeSpanM(spec) + CIVIC_PLAZA_LAYOUT.apron.extraWidthM;

  const allXs = [
    centerWorld.x - district.widthM * 0.5,
    centerWorld.x + district.widthM * 0.5,
    spec.worldCenterX - spec.widthM * 0.5 - 12,
    spec.worldCenterX + spec.widthM * 0.5 + 12,
  ];
  const allZs = [
    centerWorld.z - district.depthM * 0.5,
    centerWorld.z + district.depthM * 0.5,
    spec.worldCenterZ - spec.depthM * 0.5 - 12,
    spec.worldCenterZ + spec.depthM * 0.5 + 12,
  ];

  const apronWorld = buildCivicRectWorldCorners(
    spec,
    0,
    CIVIC_PLAZA_LAYOUT.apron.centerZ,
    apronW,
    CIVIC_PLAZA_LAYOUT.apron.depthM,
  );
  for (const pt of apronWorld) {
    allXs.push(pt.x);
    allZs.push(pt.z);
  }

  for (const comp of district.components) {
    allXs.push(centerWorld.x + comp.offsetX - comp.widthM * 0.5);
    allXs.push(centerWorld.x + comp.offsetX + comp.widthM * 0.5);
    allZs.push(centerWorld.z + comp.offsetZ - comp.depthM * 0.5);
    allZs.push(centerWorld.z + comp.offsetZ + comp.depthM * 0.5);
  }

  // Include nearby pod stops & stations when they sit right around the district apron
  const nearStations = MAGLEV_STATIONS.filter(
    (st) => Math.hypot(st.x - spec.worldCenterX, st.z - spec.worldCenterZ) <= 175,
  );
  const nearPods = PRT_POD_STOPS.filter(
    (pod) => Math.hypot(pod.x - spec.worldCenterX, pod.z - spec.worldCenterZ) <= 165,
  );
  for (const pod of nearPods) {
    allXs.push(pod.x - 10, pod.x + 10);
    allZs.push(pod.z - 10, pod.z + 10);
  }

  const minX = Math.min(...allXs) - 10;
  const maxX = Math.max(...allXs) + 10;
  const minZ = Math.min(...allZs) - 10;
  const maxZ = Math.max(...allZs) + 10;

  const { scale, originX, originY, project } = createProjector(
    minX,
    maxX,
    minZ,
    maxZ,
    width,
    height,
    padding,
  );

  const parcelTL = project(centerWorld.x - district.widthM * 0.5, centerWorld.z - district.depthM * 0.5);
  const buildingTL = project(spec.worldCenterX - spec.widthM * 0.5, spec.worldCenterZ - spec.depthM * 0.5);
  const atriumTL = project(spec.worldCenterX - spec.atriumWidthM * 0.5, spec.worldCenterZ - spec.atriumDepthM * 0.5);
  const door = getDoorSegmentLocal(spec);
  const d1 = project(spec.worldCenterX + door.x1, spec.worldCenterZ + door.z1);
  const d2 = project(spec.worldCenterX + door.x2, spec.worldCenterZ + door.z2);

  const apronPolygon = apronWorld.map((pt) => project(pt.x, pt.z));
  const promenadePolygon = buildCivicRectWorldCorners(
    spec,
    0,
    CIVIC_PLAZA_LAYOUT.promenade.centerZ,
    CIVIC_PLAZA_LAYOUT.promenade.w,
    CIVIC_PLAZA_LAYOUT.promenade.d,
  ).map((pt) => project(pt.x, pt.z));
  const lawns = CIVIC_PLAZA_LAYOUT.lawnStrips.map((strip) =>
    buildCivicRectWorldCorners(spec, strip.plazaX, strip.plazaZ, strip.w, strip.d).map((pt) =>
      project(pt.x, pt.z),
    ),
  );
  const pools = CIVIC_PLAZA_LAYOUT.pools.map((pool) =>
    buildCivicRectWorldCorners(spec, pool.plazaX, pool.plazaZ, pool.curbW, pool.curbD).map((pt) =>
      project(pt.x, pt.z),
    ),
  );
  const planters = CIVIC_PLAZA_LAYOUT.planters.map((pl) => {
    const wp = civicPlazaLocalToWorld(spec, pl.plazaX, pl.plazaZ);
    return project(wp.x, wp.z);
  });
  const benches = CIVIC_PLAZA_LAYOUT.benches.map((b) =>
    buildCivicRectWorldCorners(spec, b.plazaX, b.plazaZ, b.w, b.d).map((pt) =>
      project(pt.x, pt.z),
    ),
  );

  // Commons hosts Draftwork Park on its real East arrival plaza
  let parkPolygon: MiniMapPoint[] | null = null;
  if (districtId === 'commons') {
    const b = DRAFTWORK_PARK_BOUNDS_LOCAL;
    parkPolygon = [
      parkPlazaLocalToWorld(spec.worldCenterX, spec.worldCenterZ, b.minX, b.minZ),
      parkPlazaLocalToWorld(spec.worldCenterX, spec.worldCenterZ, b.maxX, b.minZ),
      parkPlazaLocalToWorld(spec.worldCenterX, spec.worldCenterZ, b.maxX, b.maxZ),
      parkPlazaLocalToWorld(spec.worldCenterX, spec.worldCenterZ, b.minX, b.maxZ),
    ].map((pt) => project(pt.x, pt.z));
  }

  const components: DistrictMiniMapComponent[] = district.components.map((comp) => {
    const tl = project(
      centerWorld.x + comp.offsetX - comp.widthM * 0.5,
      centerWorld.z + comp.offsetZ - comp.depthM * 0.5,
    );
    return {
      id: comp.id,
      label: comp.label,
      kind: comp.kind,
      x: tl.x,
      y: tl.y,
      width: comp.widthM * scale,
      height: comp.depthM * scale,
      floors: comp.floors,
    };
  });

  const roadSegments = getMasterplanRoadSegments().filter(
    (seg) => seg.from === districtId || seg.to === districtId,
  );
  const roads = roadSegments.map((seg) => ({
    id: seg.id,
    toDistrictId: seg.from === districtId ? seg.to : seg.from,
    kind: seg.kind,
    widthPx: Math.max(2.5, Math.min(10, seg.widthM * scale * 0.45)),
    start: project(seg.start.x, seg.start.z),
    end: project(seg.end.x, seg.end.z),
  }));

  const stations: CityMiniMapStation[] = nearStations
    .map((st) => {
      const p = project(st.x, st.z);
      return {
        id: st.id,
        districtId: st.districtId,
        code: st.code,
        name: st.name,
        shortName: st.shortName,
        x: p.x,
        y: p.y,
        axis: st.axis,
        lines: st.lines,
      };
    })
    .filter((st) => st.x >= 8 && st.x <= width - 8 && st.y >= 8 && st.y <= height - 8);

  const podStops: CityMiniMapPodStop[] = nearPods
    .map((pod) => {
      const p = project(pod.x, pod.z);
      return {
        id: pod.id,
        districtId: pod.districtId,
        label: pod.label,
        x: p.x,
        y: p.y,
      };
    })
    .filter((pod) => pod.x >= 8 && pod.x <= width - 8 && pod.y >= 8 && pod.y <= height - 8);

  const edgeIndicators: DistrictMiniMapEdgeIndicator[] = [];
  const districtStation = MAGLEV_STATIONS.find((s) => s.districtId === districtId);
  if (districtStation && !stations.some((s) => s.id === districtStation.id)) {
    const raw = project(districtStation.x, districtStation.z);
    const clamped = projectToClampedEdge(raw, width, height, 15);
    edgeIndicators.push({
      id: districtStation.id,
      label: districtStation.code,
      kind: 'station',
      x: clamped.x,
      y: clamped.y,
      bearingDeg: computeWorldBearingDeg(spec.worldCenterX, spec.worldCenterZ, districtStation.x, districtStation.z),
      distanceM: Math.round(Math.hypot(districtStation.x - spec.worldCenterX, districtStation.z - spec.worldCenterZ)),
    });
  }

  const layout: DistrictMiniMapLayout = {
    width,
    height,
    districtId,
    code: district.code,
    name: district.name,
    buildingName: spec.name,
    route: district.route,
    worldCenter: { x: spec.worldCenterX, z: spec.worldCenterZ },
    scale,
    minX,
    minZ,
    originX,
    originY,
    parcelBounds: {
      x: parcelTL.x,
      y: parcelTL.y,
      width: district.widthM * scale,
      height: district.depthM * scale,
    },
    buildingBounds: {
      x: buildingTL.x,
      y: buildingTL.y,
      width: spec.widthM * scale,
      height: spec.depthM * scale,
    },
    atriumBounds: {
      x: atriumTL.x,
      y: atriumTL.y,
      width: spec.atriumWidthM * scale,
      height: spec.atriumDepthM * scale,
    },
    entranceSide: spec.entranceSide,
    entranceDoor: { x1: d1.x, y1: d1.y, x2: d2.x, y2: d2.y },
    entranceWorld: { x: spec.worldCenterX + door.cx, z: spec.worldCenterZ + door.cz },
    entrancePoint: project(spec.worldCenterX + door.cx, spec.worldCenterZ + door.cz),
    exitPoint: project(centerWorld.x + district.exitOffset.x, centerWorld.z + district.exitOffset.z),
    components,
    plaza: {
      apronPolygon,
      promenadePolygon,
      lawns,
      pools,
      planters,
      benches,
      parkPolygon,
    },
    roads,
    stations,
    podStops,
    edgeIndicators,
    floorsCount: spec.floors.length,
    totalRooms: spec.rooms.length,
  };

  _districtLayoutCache.set(districtId, layout);
  return layout;
}

export function projectNocturneDistrictPlayer(
  layout: DistrictMiniMapLayout,
  worldX: number,
  worldZ: number,
): MiniMapPoint & { atMapEdge: boolean } {
  const raw = {
    x: layout.originX + (worldX - layout.minX) * layout.scale,
    y: layout.originY + (worldZ - layout.minZ) * layout.scale,
  };
  return projectToClampedEdge(raw, layout.width, layout.height, 10);
}

function wallIntersectsFloor(wall: WallSegmentSpec, floor: FloorSpec): boolean {
  const bottom = wall.y - wall.h * 0.5;
  const top = wall.y + wall.h * 0.5;
  return bottom < floor.elevationY + 2.0 && top > floor.elevationY + 0.35;
}

function stairTouchesFloor(stair: StairFlightSpec, floorIndex: number): boolean {
  return stair.fromFloor === floorIndex || stair.toFloor === floorIndex;
}

const _floorLayoutCache = new Map<string, FloorMiniMapLayout>();

export function createNocturneFloorMiniMapLayout(
  building: AtlasBuildingRecord,
  floorIndex: number,
): FloorMiniMapLayout | null {
  const floor = building.floors.find((entry) => entry.index === floorIndex) ?? building.floors[0];
  if (!floor) return null;

  const cacheKey = `${building.buildingId}:${floor.index}`;
  const cached = _floorLayoutCache.get(cacheKey);
  if (cached) return cached;

  const spec = getBuildingSpecByDistrict(building.districtId);
  const specFloor = spec.floors.find((entry) => entry.index === floor.index) ?? spec.floors[0];

  const { width, height, padding } = NOCTURNE_MINIMAP_SIZE;
  const scale = Math.min(
    (width - padding * 2) / Math.max(1, building.widthM),
    (height - padding * 2) / Math.max(1, building.depthM),
  );
  const centerX = width * 0.5;
  const centerY = height * 0.5;
  const project = (x: number, z: number): MiniMapPoint => ({
    x: centerX + x * scale,
    y: centerY + z * scale,
  });

  const topLeft = project(-building.widthM * 0.5, -building.depthM * 0.5);
  const atriumTL = project(-spec.atriumWidthM * 0.5, -spec.atriumDepthM * 0.5);
  const door = getDoorSegmentLocal(spec);
  const d1 = project(door.x1, door.z1);
  const d2 = project(door.x2, door.z2);

  let entranceCorridor: MiniMapRect | null = null;
  if (floor.index === 0) {
    const corr = getBuildingEntranceCorridorBounds({
      widthM: spec.widthM,
      depthM: spec.depthM,
      atriumWidthM: spec.atriumWidthM,
      atriumDepthM: spec.atriumDepthM,
      doorWidthM: spec.doorWidthM,
      entranceSide: spec.entranceSide,
    });
    const ca = project(
      clamp(corr.minX, -spec.widthM * 0.5, spec.widthM * 0.5),
      clamp(corr.minZ, -spec.depthM * 0.5, spec.depthM * 0.5),
    );
    const cb = project(
      clamp(corr.maxX, -spec.widthM * 0.5, spec.widthM * 0.5),
      clamp(corr.maxZ, -spec.depthM * 0.5, spec.depthM * 0.5),
    );
    entranceCorridor = {
      x: Math.min(ca.x, cb.x),
      y: Math.min(ca.y, cb.y),
      width: Math.abs(cb.x - ca.x),
      height: Math.abs(cb.y - ca.y),
    };
  }

  const rooms: FloorMiniMapRoom[] = floor.rooms.map((room) => {
    const a = project(room.bounds.minX, room.bounds.minZ);
    const b = project(room.bounds.maxX, room.bounds.maxZ);
    const w = Math.max(0, b.x - a.x);
    const h = Math.max(0, b.y - a.y);
    return {
      roomId: room.roomId,
      name: room.name,
      floorIndex: room.floorIndex,
      route: room.route,
      purpose: room.purpose,
      x: a.x,
      y: a.y,
      width: w,
      height: h,
      center: { x: a.x + w * 0.5, y: a.y + h * 0.5 },
      boundsLocal: room.bounds,
      isAtrium: room.isAtrium,
      accentHex: room.accentHex,
    };
  });

  const walls: FloorMiniMapWall[] = spec.walls
    .filter(
      (w) =>
        (w.kind === 'exterior' || w.kind === 'partition' || w.kind === 'railing' || w.kind === 'pillar') &&
        wallIntersectsFloor(w, specFloor),
    )
    .map((w) => {
      const tl = project(w.x - w.w * 0.5, w.z - w.d * 0.5);
      return {
        id: w.id,
        kind: w.kind as FloorMiniMapWall['kind'],
        x: tl.x,
        y: tl.y,
        width: Math.max(0.8, w.w * scale),
        height: Math.max(0.8, w.d * scale),
      };
    });

  const stairs: FloorMiniMapStair[] = spec.stairs
    .filter((s) => stairTouchesFloor(s, floor.index))
    .map((s) => {
      const a = project(s.minX, s.minZ);
      const b = project(s.maxX, s.maxZ);
      const sx = Math.min(a.x, b.x);
      const sy = Math.min(a.y, b.y);
      const sw = Math.abs(b.x - a.x);
      const sh = Math.abs(b.y - a.y);
      const treadCount = Math.max(4, Math.min(10, Math.floor(sh / 3.8)));
      const treads: FloorMiniMapStair['treads'] = [];
      for (let i = 1; i < treadCount; i++) {
        const ty = sy + (sh * i) / treadCount;
        treads.push({ x1: sx + 1, y1: ty, x2: sx + sw - 1, y2: ty });
      }
      return {
        id: s.id,
        x: sx,
        y: sy,
        width: sw,
        height: sh,
        fromFloor: s.fromFloor,
        toFloor: s.toFloor,
        direction: s.fromFloor === floor.index ? 'up' : 'down',
        center: { x: sx + sw * 0.5, y: sy + sh * 0.5 },
        treads,
      };
    });

  const elA = project(spec.elevator.localMinX, spec.elevator.localMinZ);
  const elB = project(spec.elevator.localMaxX, spec.elevator.localMaxZ);
  const elX = Math.min(elA.x, elB.x);
  const elY = Math.min(elA.y, elB.y);
  const elW = Math.abs(elB.x - elA.x);
  const elH = Math.abs(elB.y - elA.y);

  const furniture: FloorMiniMapFurniture[] = spec.furniture
    .filter((f) => f.floorIndex === floor.index)
    .map((f) => {
      const tl = project(f.x - f.w * 0.5, f.z - f.d * 0.5);
      return {
        id: f.id,
        kind: f.kind,
        x: tl.x,
        y: tl.y,
        width: Math.max(1.2, f.w * scale),
        height: Math.max(1.2, f.d * scale),
      };
    });

  const layout: FloorMiniMapLayout = {
    width,
    height,
    districtId: building.districtId,
    buildingId: building.buildingId,
    buildingName: building.name,
    floorIndex: floor.index,
    floorLabel: floor.label,
    elevationY: floor.elevationY,
    totalFloors: building.floors.length,
    entranceSide: spec.entranceSide,
    buildingBounds: {
      x: topLeft.x,
      y: topLeft.y,
      width: building.widthM * scale,
      height: building.depthM * scale,
    },
    atriumBounds: {
      x: atriumTL.x,
      y: atriumTL.y,
      width: spec.atriumWidthM * scale,
      height: spec.atriumDepthM * scale,
      isOpenVoid: floor.index > 0,
    },
    entranceGap: {
      x1: d1.x,
      y1: d1.y,
      x2: d2.x,
      y2: d2.y,
      center: project(door.cx, door.cz),
    },
    entranceCorridor,
    rooms,
    walls,
    stairs,
    elevator: {
      id: spec.elevator.id,
      label: spec.elevator.label,
      x: elX,
      y: elY,
      width: elW,
      height: elH,
      center: { x: elX + elW * 0.5, y: elY + elH * 0.5 },
      doorSide: spec.elevator.doorSide,
    },
    furniture,
    scale,
    originX: centerX,
    originY: centerY,
  };

  _floorLayoutCache.set(cacheKey, layout);
  return layout;
}

export function projectNocturneFloorPlayer(
  layout: FloorMiniMapLayout,
  localX: number,
  localZ: number,
): MiniMapPoint {
  return {
    x: layout.width * 0.5 + localX * layout.scale,
    y: layout.height * 0.5 + localZ * layout.scale,
  };
}

export function projectNocturneFloorPlayerClamped(
  layout: FloorMiniMapLayout,
  localX: number,
  localZ: number,
): MiniMapPoint & { atMapEdge: boolean } {
  return projectToClampedEdge(
    projectNocturneFloorPlayer(layout, localX, localZ),
    layout.width,
    layout.height,
    8,
  );
}

/**
 * Shortest valid road-network route between two districts using Dijkstra
 * over canonical `getMasterplanRoadSegments()`.
 * Never fabricates edges through voids when disconnected.
 */
export function findCityRoadRoute(
  fromDistrictId: MasterplanDistrictId,
  toDistrictId: MasterplanDistrictId,
  options: { blockedEdgeIds?: ReadonlySet<string> } = {},
): CityRouteResult {
  if (fromDistrictId === toDistrictId) {
    return {
      reachable: true,
      districtIds: [fromDistrictId],
      segments: [],
      totalDistanceM: 0,
    };
  }

  const blocked = options.blockedEdgeIds;
  const rawSegments = getMasterplanRoadSegments().filter((seg) => !blocked?.has(seg.id));
  const adjacency = new Map<
    MasterplanDistrictId,
    Array<{
      to: MasterplanDistrictId;
      seg: (typeof rawSegments)[number];
      dist: number;
      startWorld: { x: number; z: number };
      endWorld: { x: number; z: number };
    }>
  >();

  for (const seg of rawSegments) {
    const dist = Math.hypot(seg.end.x - seg.start.x, seg.end.z - seg.start.z);
    if (!adjacency.has(seg.from)) adjacency.set(seg.from, []);
    if (!adjacency.has(seg.to)) adjacency.set(seg.to, []);
    adjacency.get(seg.from)!.push({ to: seg.to, seg, dist, startWorld: seg.start, endWorld: seg.end });
    adjacency.get(seg.to)!.push({ to: seg.from, seg, dist, startWorld: seg.end, endWorld: seg.start });
  }

  const distMap = new Map<MasterplanDistrictId, number>([[fromDistrictId, 0]]);
  const prevMap = new Map<
    MasterplanDistrictId,
    {
      from: MasterplanDistrictId;
      edge: {
        seg: (typeof rawSegments)[number];
        startWorld: { x: number; z: number };
        endWorld: { x: number; z: number };
      };
    }
  >();
  const visited = new Set<MasterplanDistrictId>();

  while (true) {
    let current: MasterplanDistrictId | null = null;
    let best = Infinity;
    for (const [node, d] of distMap.entries()) {
      if (!visited.has(node) && d < best) {
        best = d;
        current = node;
      }
    }
    if (!current) break;
    if (current === toDistrictId) break;
    visited.add(current);

    for (const neighbor of adjacency.get(current) ?? []) {
      if (visited.has(neighbor.to)) continue;
      const alt = best + neighbor.dist;
      if (alt < (distMap.get(neighbor.to) ?? Infinity)) {
        distMap.set(neighbor.to, alt);
        prevMap.set(neighbor.to, { from: current, edge: neighbor });
      }
    }
  }

  if (!distMap.has(toDistrictId)) {
    return {
      reachable: false,
      districtIds: [],
      segments: [],
      totalDistanceM: 0,
    };
  }

  const districtIds: MasterplanDistrictId[] = [];
  const segments: CityRouteResult['segments'] = [];
  let cursor: MasterplanDistrictId | undefined = toDistrictId;
  while (cursor) {
    districtIds.unshift(cursor);
    const prev = prevMap.get(cursor);
    if (!prev) break;
    segments.unshift({
      id: prev.edge.seg.id,
      from: prev.from,
      to: cursor,
      kind: prev.edge.seg.kind,
      startWorld: prev.edge.startWorld,
      endWorld: prev.edge.endWorld,
    });
    cursor = prev.from;
  }

  return {
    reachable: true,
    districtIds,
    segments,
    totalDistanceM: Math.round(distMap.get(toDistrictId) ?? 0),
  };
}

interface FloorGridCacheEntry {
  cellSizeM: number;
  cols: number;
  rows: number;
  minX: number;
  minZ: number;
  blocked: Uint8Array;
}

const _floorGridCache = new Map<string, FloorGridCacheEntry>();

function getFloorWalkabilityGrid(
  spec: MegabuildingSpec,
  floorIndex: number,
  extraWalls: readonly WallSegmentSpec[] = [],
): FloorGridCacheEntry {
  const isDefault = extraWalls.length === 0;
  const cacheKey = `${spec.districtId}:${floorIndex}`;
  if (isDefault) {
    const cached = _floorGridCache.get(cacheKey);
    if (cached) return cached;
  }

  const floor = spec.floors.find((f) => f.index === floorIndex) ?? spec.floors[0];
  // 0.8m cell grid with accurate cell-center containment + 0.4m player clearance pad:
  // guarantees even thin 0.3m partitions block >= 1 full cell (0.3 + 2*0.4 = 1.1m > 0.8m)
  // while keeping real 3.1m doorway-to-elevator corridors fully open and navigable.
  const cellSizeM = 0.8;
  const minX = -spec.widthM * 0.5;
  const minZ = -spec.depthM * 0.5;
  const cols = Math.ceil(spec.widthM / cellSizeM);
  const rows = Math.ceil(spec.depthM / cellSizeM);
  const blocked = new Uint8Array(cols * rows);

  const markBoxBlocked = (bMinX: number, bMaxX: number, bMinZ: number, bMaxZ: number, pad = 0.4) => {
    const x0 = bMinX - pad;
    const x1 = bMaxX + pad;
    const z0 = bMinZ - pad;
    const z1 = bMaxZ + pad;
    const c0 = clamp(Math.floor((x0 - minX) / cellSizeM), 0, cols - 1);
    const c1 = clamp(Math.floor((x1 - minX) / cellSizeM), 0, cols - 1);
    const r0 = clamp(Math.floor((z0 - minZ) / cellSizeM), 0, rows - 1);
    const r1 = clamp(Math.floor((z1 - minZ) / cellSizeM), 0, rows - 1);
    for (let r = r0; r <= r1; r++) {
      const wz = minZ + (r + 0.5) * cellSizeM;
      if (wz < z0 || wz > z1) continue;
      for (let c = c0; c <= c1; c++) {
        const wx = minX + (c + 0.5) * cellSizeM;
        if (wx < x0 || wx > x1) continue;
        blocked[r * cols + c] = 1;
      }
    }
  };

  const walls = extraWalls.length > 0 ? [...spec.walls, ...extraWalls] : spec.walls;
  for (const w of walls) {
    if (w.kind !== 'exterior' && w.kind !== 'partition' && w.kind !== 'railing' && w.kind !== 'pillar') continue;
    if (!wallIntersectsFloor(w, floor)) continue;
    markBoxBlocked(w.x - w.w * 0.5, w.x + w.w * 0.5, w.z - w.d * 0.5, w.z + w.d * 0.5, 0.4);
  }

  // Block solid elevator shaft interior (target endpoint snaps right outside its door side!)
  markBoxBlocked(
    spec.elevator.localMinX,
    spec.elevator.localMaxX,
    spec.elevator.localMinZ,
    spec.elevator.localMaxZ,
    0.4,
  );

  // On upper floors, open atrium cutout is void — keep blocked except stair landing corridors
  if (floorIndex > 0) {
    markBoxBlocked(
      -spec.atriumWidthM * 0.5 + 0.6,
      spec.atriumWidthM * 0.5 - 0.6,
      -spec.atriumDepthM * 0.5 + 0.6,
      spec.atriumDepthM * 0.5 - 0.6,
      0,
    );
  }

  const entry: FloorGridCacheEntry = { cellSizeM, cols, rows, minX, minZ, blocked };
  if (isDefault) _floorGridCache.set(cacheKey, entry);
  return entry;
}

function findNearestWalkableCell(
  grid: FloorGridCacheEntry,
  col: number,
  row: number,
  maxRadius = 3,
): { c: number; r: number } | null {
  const cc = clamp(col, 0, grid.cols - 1);
  const cr = clamp(row, 0, grid.rows - 1);
  if (!grid.blocked[cr * grid.cols + cc]) return { c: cc, r: cr };
  for (let rad = 1; rad <= maxRadius; rad++) {
    for (let dr = -rad; dr <= rad; dr++) {
      for (let dc = -rad; dc <= rad; dc++) {
        if (Math.abs(dc) !== rad && Math.abs(dr) !== rad) continue;
        const nc = cc + dc;
        const nr = cr + dr;
        if (nc < 0 || nr < 0 || nc >= grid.cols || nr >= grid.rows) continue;
        if (!grid.blocked[nr * grid.cols + nc]) return { c: nc, r: nr };
      }
    }
  }
  return null;
}

/**
 * Collision-aware A* pathfinder over the real floor plan walls & atrium cutout.
 * Returns `reachable: false` with empty waypoints when blocked by walls/voids.
 */
export function findFloorNavigationRoute(
  districtId: MasterplanDistrictId,
  floorIndex: number,
  startLocalX: number,
  startLocalZ: number,
  targetLocalX: number,
  targetLocalZ: number,
  options: { extraWalls?: readonly WallSegmentSpec[] } = {},
): FloorRouteResult {
  const spec = getBuildingSpecByDistrict(districtId);
  const grid = getFloorWalkabilityGrid(spec, floorIndex, options.extraWalls);
  const toCell = (x: number, z: number) => ({
    c: Math.floor((x - grid.minX) / grid.cellSizeM),
    r: Math.floor((z - grid.minZ) / grid.cellSizeM),
  });
  const toWorld = (c: number, r: number) => ({
    x: grid.minX + (c + 0.5) * grid.cellSizeM,
    z: grid.minZ + (r + 0.5) * grid.cellSizeM,
  });

  const start = findNearestWalkableCell(grid, toCell(startLocalX, startLocalZ).c, toCell(startLocalX, startLocalZ).r, 3);
  const goal = findNearestWalkableCell(grid, toCell(targetLocalX, targetLocalZ).c, toCell(targetLocalX, targetLocalZ).r, 3);
  if (!start || !goal) {
    return { reachable: false, pointsLocal: [], distanceM: 0 };
  }

  if (start.c === goal.c && start.r === goal.r) {
    return {
      reachable: true,
      pointsLocal: [
        { x: startLocalX, z: startLocalZ },
        { x: targetLocalX, z: targetLocalZ },
      ],
      distanceM: Math.round(Math.hypot(targetLocalX - startLocalX, targetLocalZ - startLocalZ)),
    };
  }

  const total = grid.cols * grid.rows;
  const gScore = new Float32Array(total);
  gScore.fill(Infinity);
  const fScore = new Float32Array(total);
  fScore.fill(Infinity);
  const cameFrom = new Int32Array(total);
  cameFrom.fill(-1);
  const closed = new Uint8Array(total);
  const heap: number[] = [];
  const heapPos = new Int32Array(total);
  heapPos.fill(-1);

  const heapSwap = (a: number, b: number) => {
    const tmp = heap[a];
    heap[a] = heap[b];
    heap[b] = tmp;
    heapPos[heap[a]] = a;
    heapPos[heap[b]] = b;
  };
  const heapSiftUp = (pos: number) => {
    let i = pos;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (fScore[heap[i]] >= fScore[heap[parent]]) break;
      heapSwap(i, parent);
      i = parent;
    }
  };
  const heapSiftDown = (pos: number) => {
    let i = pos;
    const n = heap.length;
    while (true) {
      const left = (i << 1) + 1;
      const right = left + 1;
      let smallest = i;
      if (left < n && fScore[heap[left]] < fScore[heap[smallest]]) smallest = left;
      if (right < n && fScore[heap[right]] < fScore[heap[smallest]]) smallest = right;
      if (smallest === i) break;
      heapSwap(i, smallest);
      i = smallest;
    }
  };
  const heapPushOrUpdate = (node: number) => {
    const existing = heapPos[node];
    if (existing !== -1) {
      heapSiftUp(existing);
      return;
    }
    const pos = heap.length;
    heap.push(node);
    heapPos[node] = pos;
    heapSiftUp(pos);
  };
  const heapPop = (): number => {
    const min = heap[0];
    heapPos[min] = -1;
    const last = heap.pop()!;
    if (heap.length > 0) {
      heap[0] = last;
      heapPos[last] = 0;
      heapSiftDown(0);
    }
    return min;
  };

  const idx = (c: number, r: number) => r * grid.cols + c;
  const startIdx = idx(start.c, start.r);
  const goalIdx = idx(goal.c, goal.r);

  const h = (c: number, r: number) => Math.hypot(goal.c - c, goal.r - r);
  gScore[startIdx] = 0;
  fScore[startIdx] = h(start.c, start.r);
  heapPushOrUpdate(startIdx);

  const dirs = [
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 1],
    [0, -1, 1],
    [1, 1, Math.SQRT2],
    [1, -1, Math.SQRT2],
    [-1, 1, Math.SQRT2],
    [-1, -1, Math.SQRT2],
  ] as const;

  let found = false;
  while (heap.length > 0) {
    const current = heapPop();
    if (current === goalIdx) {
      found = true;
      break;
    }
    closed[current] = 1;
    const cc = current % grid.cols;
    const cr = Math.floor(current / grid.cols);

    for (const [dc, dr, stepCost] of dirs) {
      const nc = cc + dc;
      const nr = cr + dr;
      if (nc < 0 || nr < 0 || nc >= grid.cols || nr >= grid.rows) continue;
      const nIdx = idx(nc, nr);
      if (closed[nIdx] || grid.blocked[nIdx]) continue;
      // Prevent diagonal corner clipping through walls
      if (dc !== 0 && dr !== 0) {
        if (grid.blocked[idx(cc + dc, cr)] || grid.blocked[idx(cc, cr + dr)]) continue;
      }
      const tentative = gScore[current] + stepCost;
      if (tentative < gScore[nIdx]) {
        cameFrom[nIdx] = current;
        gScore[nIdx] = tentative;
        fScore[nIdx] = tentative + h(nc, nr);
        heapPushOrUpdate(nIdx);
      }
    }
  }

  if (!found) {
    return { reachable: false, pointsLocal: [], distanceM: 0 };
  }

  const raw: Array<{ x: number; z: number }> = [];
  let cur = goalIdx;
  while (cur !== -1) {
    const c = cur % grid.cols;
    const r = Math.floor(cur / grid.cols);
    raw.unshift(toWorld(c, r));
    cur = cameFrom[cur];
  }
  raw[0] = { x: startLocalX, z: startLocalZ };
  raw[raw.length - 1] = { x: targetLocalX, z: targetLocalZ };

  // Simplify strictly collinear intermediate nodes
  const simplified: Array<{ x: number; z: number }> = [raw[0]];
  for (let i = 1; i < raw.length - 1; i++) {
    const prev = simplified[simplified.length - 1];
    const curr = raw[i];
    const next = raw[i + 1];
    const cross = Math.abs((curr.x - prev.x) * (next.z - curr.z) - (curr.z - prev.z) * (next.x - curr.x));
    if (cross > 0.15) simplified.push(curr);
  }
  if (raw.length > 1) simplified.push(raw[raw.length - 1]);

  let distM = 0;
  for (let i = 1; i < simplified.length; i++) {
    distM += Math.hypot(simplified[i].x - simplified[i - 1].x, simplified[i].z - simplified[i - 1].z);
  }

  return {
    reachable: true,
    pointsLocal: simplified,
    distanceM: Math.round(distM),
  };
}

/**
 * Compute concise, honest navigation guidance and valid route geometry
 * between the player's current physical location and an active destination.
 */
export function computeMiniMapGuidance(params: {
  playerDistrictId: MasterplanDistrictId;
  playerBuildingId?: string | null;
  playerInsideBuilding: boolean;
  playerFloorIndex: number;
  playerLocationId?: string;
  playerX: number;
  playerZ: number;
  destination: MiniMapDestination;
  blockedRoadEdgeIds?: ReadonlySet<string>;
}): MiniMapGuidance {
  const { destination } = params;
  const destSpec = getBuildingSpecByDistrict(destination.districtId);
  const destWorld =
    destination.worldX !== undefined && destination.worldZ !== undefined
      ? { x: destination.worldX, z: destination.worldZ }
      : destination.kind === 'room' && destination.localX !== undefined && destination.localZ !== undefined
        ? { x: destSpec.worldCenterX + destination.localX, z: destSpec.worldCenterZ + destination.localZ }
        : { x: destSpec.worldCenterX, z: destSpec.worldCenterZ };

  const directDist = Math.round(Math.hypot(destWorld.x - params.playerX, destWorld.z - params.playerZ));
  const bearingDeg = computeWorldBearingDeg(params.playerX, params.playerZ, destWorld.x, destWorld.z);
  const cardinal = compassBearingToCardinal(bearingDeg);

  // Arrival detection using canonical room ID or outdoor proximity
  if (
    destination.kind === 'room' &&
    destination.roomId &&
    params.playerInsideBuilding &&
    params.playerLocationId === destination.roomId
  ) {
    return {
      status: 'arrived',
      distanceM: 0,
      bearingDeg,
      cardinal,
      headline: `Arrived · ${destination.label}`,
      detail: 'You are in this room',
      cityPointsWorld: [],
      floorPointsLocal: [],
      targetIndicator: 'room',
    };
  }

  if (
    destination.kind === 'district' &&
    !params.playerInsideBuilding &&
    params.playerDistrictId === destination.districtId &&
    directDist <= 38
  ) {
    return {
      status: 'arrived',
      distanceM: directDist,
      bearingDeg,
      cardinal,
      headline: `Arrived · ${destination.label}`,
      detail: 'At district plaza',
      cityPointsWorld: [],
      floorPointsLocal: [],
      targetIndicator: 'district',
    };
  }

  // Case 1: Inside the destination building
  if (params.playerInsideBuilding && params.playerDistrictId === destination.districtId) {
    const localX = params.playerX - destSpec.worldCenterX;
    const localZ = params.playerZ - destSpec.worldCenterZ;

    if (destination.kind === 'room' && destination.localX !== undefined && destination.localZ !== undefined) {
      const targetFloor = destination.floorIndex ?? params.playerFloorIndex;
      if (targetFloor === params.playerFloorIndex) {
        const floorRoute = findFloorNavigationRoute(
          destination.districtId,
          params.playerFloorIndex,
          localX,
          localZ,
          destination.localX,
          destination.localZ,
        );
        if (!floorRoute.reachable) {
          return {
            status: 'unreachable',
            distanceM: directDist,
            bearingDeg,
            cardinal,
            headline: `Toward ${destination.label}`,
            detail: `Direct bearing ${cardinal} · no clear passage`,
            cityPointsWorld: [],
            floorPointsLocal: [],
            targetIndicator: 'room',
          };
        }
        return {
          status: 'same-floor',
          distanceM: floorRoute.distanceM,
          bearingDeg,
          cardinal,
          headline: `${floorRoute.distanceM} m ${cardinal} to ${destination.label}`,
          detail: 'Same floor · clear passage',
          cityPointsWorld: [],
          floorPointsLocal: floorRoute.pointsLocal,
          targetIndicator: 'room',
        };
      }

      // Cross-floor: route to nearest elevator lobby or stair connecting toward destination floor
      const elLobbyX = destSpec.elevator.localMinX - 1.6;
      const elLobbyZ = (destSpec.elevator.localMinZ + destSpec.elevator.localMaxZ) * 0.5;
      const elRoute = findFloorNavigationRoute(
        destination.districtId,
        params.playerFloorIndex,
        localX,
        localZ,
        elLobbyX,
        elLobbyZ,
      );
      const connectingStair = destSpec.stairs.find(
        (s) =>
          (targetFloor > params.playerFloorIndex && s.fromFloor === params.playerFloorIndex) ||
          (targetFloor < params.playerFloorIndex && s.toFloor === params.playerFloorIndex),
      );
      const stairTarget = connectingStair
        ? { x: (connectingStair.minX + connectingStair.maxX) * 0.5, z: connectingStair.maxZ + 0.8 }
        : null;
      const stairRoute = stairTarget
        ? findFloorNavigationRoute(
            destination.districtId,
            params.playerFloorIndex,
            localX,
            localZ,
            stairTarget.x,
            stairTarget.z,
          )
        : null;

      const useStair = Boolean(
        stairRoute?.reachable && (!elRoute.reachable || stairRoute.distanceM < elRoute.distanceM),
      );
      const chosen = useStair ? stairRoute! : elRoute;
      const verb = targetFloor > params.playerFloorIndex ? 'up' : 'down';
      const targetFloorLabel = destSpec.floors.find((f) => f.index === targetFloor)?.label ?? `L${targetFloor + 1}`;

      return {
        status: 'cross-floor',
        distanceM: chosen.reachable ? chosen.distanceM : directDist,
        bearingDeg,
        cardinal,
        headline: `${useStair ? 'Stairs' : 'Lift'} ${verb} to ${targetFloorLabel}`,
        detail: `Then head to ${destination.label}`,
        cityPointsWorld: [],
        floorPointsLocal: chosen.reachable ? chosen.pointsLocal : [],
        targetIndicator: useStair ? 'stair' : 'elevator',
      };
    }
  }

  // Case 2: Inside a DIFFERENT building → go to ground floor first (if upstairs), then exit main doorway
  if (params.playerInsideBuilding && params.playerDistrictId !== destination.districtId) {
    const curSpec = getBuildingSpecByDistrict(params.playerDistrictId);
    const door = getDoorSegmentLocal(curSpec);
    const localX = params.playerX - curSpec.worldCenterX;
    const localZ = params.playerZ - curSpec.worldCenterZ;
    let exitRoute: FloorRouteResult;
    let headline = `Exit ${curSpec.entranceSide} entrance`;
    let targetIndicator: MiniMapGuidance['targetIndicator'] = 'entrance';

    if (params.playerFloorIndex > 0) {
      const downStair = curSpec.stairs.find((s) => s.toFloor === params.playerFloorIndex);
      const elLobbyX = curSpec.elevator.localMinX - 1.6;
      const elLobbyZ = (curSpec.elevator.localMinZ + curSpec.elevator.localMaxZ) * 0.5;
      const elRoute = findFloorNavigationRoute(
        params.playerDistrictId,
        params.playerFloorIndex,
        localX,
        localZ,
        elLobbyX,
        elLobbyZ,
      );
      const stairRoute = downStair
        ? findFloorNavigationRoute(
            params.playerDistrictId,
            params.playerFloorIndex,
            localX,
            localZ,
            (downStair.minX + downStair.maxX) * 0.5,
            downStair.minZ - 0.8,
          )
        : null;
      const useStair = Boolean(
        stairRoute?.reachable && (!elRoute.reachable || stairRoute.distanceM < elRoute.distanceM),
      );
      exitRoute = useStair ? stairRoute! : elRoute;
      headline = `${useStair ? 'Stairs' : 'Lift'} down to L1, then exit`;
      targetIndicator = useStair ? 'stair' : 'elevator';
    } else {
      exitRoute = findFloorNavigationRoute(
        params.playerDistrictId,
        params.playerFloorIndex,
        localX,
        localZ,
        door.cx,
        door.cz,
      );
    }

    const cityRoute = findCityRoadRoute(params.playerDistrictId, destination.districtId, {
      blockedEdgeIds: params.blockedRoadEdgeIds,
    });
    const cityPointsWorld = cityRoute.reachable
      ? cityRoute.segments.flatMap((s, i) => (i === 0 ? [s.startWorld, s.endWorld] : [s.endWorld]))
      : [];

    return {
      status: 'cross-building',
      distanceM: cityRoute.reachable ? cityRoute.totalDistanceM : directDist,
      bearingDeg,
      cardinal,
      headline,
      detail: cityRoute.reachable
        ? `Then ${cityRoute.totalDistanceM} m to ${destination.label}`
        : `Direct bearing ${cardinal} · no road link`,
      cityPointsWorld,
      floorPointsLocal: exitRoute.reachable ? exitRoute.pointsLocal : [],
      targetIndicator,
    };
  }

  // Case 3: Outdoors → real road network route between districts
  const cityRoute = findCityRoadRoute(params.playerDistrictId, destination.districtId, {
    blockedEdgeIds: params.blockedRoadEdgeIds,
  });
  if (!cityRoute.reachable) {
    return {
      status: 'unreachable',
      distanceM: directDist,
      bearingDeg,
      cardinal,
      headline: `${directDist} m ${cardinal} · ${destination.label}`,
      detail: 'Direct bearing · no road link',
      cityPointsWorld: [],
      floorPointsLocal: [],
      targetIndicator: 'district',
    };
  }

  const cityPointsWorld: Array<{ x: number; z: number }> = [{ x: params.playerX, z: params.playerZ }];
  for (const seg of cityRoute.segments) {
    cityPointsWorld.push(seg.endWorld);
  }
  if (cityRoute.segments.length === 0) {
    cityPointsWorld.push(destWorld);
  }
  const routeDist =
    cityRoute.segments.length > 0
      ? Math.round(
          cityRoute.segments.reduce(
            (sum, s, i) =>
              sum +
              Math.hypot(
                s.endWorld.x - (i === 0 ? params.playerX : s.startWorld.x),
                s.endWorld.z - (i === 0 ? params.playerZ : s.startWorld.z),
              ),
            0,
          ),
        )
      : directDist;

  return {
    status: 'outdoor-route',
    distanceM: routeDist,
    bearingDeg,
    cardinal,
    headline: `${routeDist} m ${cardinal} · ${destination.label}`,
    detail:
      destination.kind === 'room'
        ? `Enter ${destSpec.name} · ${destination.subtitle ?? 'Interior'}`
        : cityRoute.districtIds.length > 1
          ? `Via ${cityRoute.districtIds.length - 1} road ${cityRoute.districtIds.length === 2 ? 'link' : 'links'}`
          : 'Nearby in current district',
    cityPointsWorld,
    floorPointsLocal: [],
    targetIndicator: destination.kind === 'room' ? 'entrance' : 'district',
  };
}
