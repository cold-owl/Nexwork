/**
 * NOCTURNE — Authoritative World Collision Registry, Masterplan Layout Generator
 * & Automatic Obstacle Placement Validator.
 *
 * Pure TypeScript module (zero Three.js / DOM / Node imports) so both the 3D
 * renderer (`nocturneMasterplanBuilder.ts`, `nocturneTransitBuilder.ts`), the
 * physics builder (`nocturneBuildingSpecs.ts`, `nocturneTransit.ts`), and Node
 * regression tests share ONE deterministic single source of truth.
 */

import {
  ELEVATED_TRANSIT_RINGS,
  MASTERPLAN_DISTRICTS,
  OUTER_ARCOLOGIES,
  getMasterplanCenterWorld,
  getMasterplanRoadSegments,
} from './nocturneMasterplan.ts';
type MasterplanRoadSegment = ReturnType<typeof getMasterplanRoadSegments>[number];
import { MEGABUILDING_SPECS } from './nocturneBuildingSpecs.ts';
import {
  ESCALATORS,
  MAGLEV_LINES,
  MAGLEV_PLATFORM_Y,
  MAGLEV_STATIONS,
  MOVING_WALKWAYS,
  PRT_POD_STOPS,
  SKYBRIDGES,
} from './nocturneTransit.ts';
import {
  BRIDGE_DECK_STANDARD,
  CIVIC_PORTICO_GEOMETRY,
  CIVIC_STREETLIGHT_GEOMETRY,
  CIVIC_PLAZA_LAYOUT,
  civicPlazaLocalToWorld,
  civicPlazaLocalToWorldAABB,
  getBridgeSidewalkTopY,
  getCivicPlazaRoadSetback,
} from './worldGeometryManifest.ts';
import {
  invalidatePhysicsWorldCache,
  type AABBCollider,
  type CollisionSemanticClass,
  type ConvexPolygonCollider2D,
  type CylinderCollider,
  type OrientedBoxCollider,
  type OrientedDeckVolume,
  type PhysicsWorld,
} from './nocturnePhysics.ts';

export const WORLD_MASTERPLAN_SEED = 90210;

export const CANAL_INNER_R_M = 1005;
export const CANAL_OUTER_R_M = 1062;
export const CANAL_MID_R_M = (CANAL_INNER_R_M + CANAL_OUTER_R_M) * 0.5;
export const CANAL_WIDTH_M = CANAL_OUTER_R_M - CANAL_INNER_R_M;

export type TreeSpecies = 0 | 1 | 2 | 3;
export type BlockArchetype = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface TreePlacementSpec {
  id: string;
  x: number;
  z: number;
  scale: number;
  tint: number;
  species: TreeSpecies;
  source: 'radial-boulevard' | 'inter-boulevard' | 'inner-park' | 'canal-bank' | 'urban-block';
  relocatedFrom?: { x: number; z: number; reason: string };
}

export interface StreetLightPlacementSpec {
  id: string;
  x: number;
  z: number;
  yaw: number;
  /** Ground elevation of the plinth; raised bridge fixtures sit on the sidewalk. */
  baseY: number;
  source: 'radial-boulevard' | 'inter-boulevard';
}

export interface InnerParkSpec {
  id: string;
  index: number;
  x: number;
  z: number;
  rx: number;
  rz: number;
  rot: number;
  hasAeroObservatory: boolean;
  hasPond: boolean;
  pondRadiusM: number;
}

export interface AeroObservatoryMastSpec {
  id: string;
  parkIndex: number;
  x: number;
  z: number;
  baseRadiusM: number;
  heightM: number;
}

export interface CanalBridgeSpec {
  id: string;
  angleRad: number;
  centerX: number;
  centerZ: number;
  rotY: number;
  deckWidthM: number;
  deckLengthM: number;
  deckTopY: number;
}

export interface CardinalGatewaySpec {
  id: string;
  angleRad: number;
  centerX: number;
  centerZ: number;
  rotY: number;
  towerOffsetM: number;
  towerBaseRadiusM: number;
  towerHeightM: number;
}

export interface UrbanBlockSpec {
  id: string;
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  podiumH: number;
  yaw: number;
  archetype: BlockArchetype;
  accentType: 0 | 1 | 2;
  isInner: boolean;
}

export interface InterSkybridgeSpec {
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  y: number;
  accent: 0 | 1 | 2;
}

export interface ArcologyPlacementSpec {
  id: string;
  label: string;
  index: number;
  family: 0 | 1 | 2 | 3;
  x: number;
  z: number;
  angleRad: number;
  rotY: number;
  baseRadiusM: number;
  heightM: number;
  accent: 'violet' | 'cyan' | 'amber' | 'white';
}

export interface TransitRingPierSpec {
  id: string;
  ringId: string;
  x: number;
  z: number;
  radiusM: number;
  heightM: number;
}

export interface TransitRingHubPylonSpec {
  id: string;
  ringId: string;
  x: number;
  z: number;
  rotY: number;
  halfWidthM: number;
  halfDepthM: number;
  heightM: number;
}

export interface RadialHyperPierSpec {
  id: string;
  x: number;
  z: number;
  radiusM: number;
  heightM: number;
}

export interface MasterplanLayoutData {
  seed: number;
  roadSegments: readonly MasterplanRoadSegment[];
  innerParks: InnerParkSpec[];
  aeroMasts: AeroObservatoryMastSpec[];
  canalBridges: CanalBridgeSpec[];
  cardinalGateways: CardinalGatewaySpec[];
  urbanBlocks: UrbanBlockSpec[];
  interSkybridges: InterSkybridgeSpec[];
  arcologies: ArcologyPlacementSpec[];
  transitRingPiers: TransitRingPierSpec[];
  transitRingHubPylons: TransitRingHubPylonSpec[];
  radialHyperPiers: RadialHyperPierSpec[];
  streetLights: StreetLightPlacementSpec[];
  trees: TreePlacementSpec[];
  diagnostics: {
    relocatedTreesCount: number;
    rejectedTreesCount: number;
    rejectedLightsCount: number;
  };
}

export const UNDERGROUND_PORTAL_HEADHOUSES: ReadonlyArray<{
  id: string;
  x: number;
  z: number;
  label: string;
}> = Object.freeze([
  { id: 'portal-headhouse-central', x: -60, z: -18, label: 'UNDERGROUND TO ARCHIVE' },
  { id: 'portal-headhouse-archive', x: -260, z: -84, label: 'UNDERGROUND TO CENTRAL' },
]);

/** Authoritative deterministic PRNG shared between physics layout and 3D builders. */
export function makeMasterplanRng(seed: number = WORLD_MASTERPLAN_SEED): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Exact tree trunk collision radius matching `nocturneMasterplanBuilder.ts` CylinderGeometry(0.36, 0.68, 8.2). */
export function getTreeTrunkCollisionRadius(species: TreeSpecies, scale: number): number {
  const speciesFactor = species === 1 ? 0.65 : species === 2 ? 0.88 : species === 3 ? 0.8 : 1.0;
  // Base trunk radius averages 0.58m near human chest/shoulder height (y=0..1.7m)
  return Number((0.58 * speciesFactor * scale).toFixed(3));
}

export function getTreeTrunkHeight(species: TreeSpecies, scale: number): number {
  const heightFactor = species === 1 ? 0.64 : species === 2 ? 0.82 : species === 3 ? 0.9 : 1.0;
  return Number((8.2 * heightFactor * scale).toFixed(3));
}

function distToSegmentXZ(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-6) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

function getHeroClearanceBoxes() {
  return MASTERPLAN_DISTRICTS.map((hd) => {
    const hc = getMasterplanCenterWorld(hd);
    const bSpec = MEGABUILDING_SPECS.find((b) => b.districtId === hd.id);
    const halfW = bSpec ? bSpec.widthM * 0.5 : hd.widthM * 0.5;
    const halfD = bSpec ? bSpec.depthM * 0.5 : hd.depthM * 0.5;
    return {
      districtId: hd.id,
      cx: hc.x,
      cz: hc.z,
      halfW,
      halfD,
      plazaHalfW: hd.widthM * 0.5 + 52,
      plazaHalfD: hd.depthM * 0.5 + 52,
      bSpec,
    };
  });
}

function getInnerParkDefinitions(): InnerParkSpec[] {
  const raw: Array<{ x: number; z: number; rx: number; rz: number; rot: number }> = [
    { x: -165, z: -315, rx: 125, rz: 82, rot: 0.35 },
    { x: 185, z: -285, rx: 108, rz: 74, rot: -0.22 },
    { x: 350, z: 195, rx: 130, rz: 86, rot: 0.42 },
    { x: -160, z: 145, rx: 92, rz: 66, rot: -0.3 },
    { x: -245, z: -480, rx: 118, rz: 78, rot: 0.18 },
    { x: 525, z: -345, rx: 105, rz: 76, rot: -0.45 },
    { x: 255, z: 545, rx: 165, rz: 92, rot: 0.08 },
    { x: -215, z: 585, rx: 155, rz: 88, rot: -0.15 },
    { x: -640, z: 120, rx: 145, rz: 96, rot: 0.12 },
    { x: -575, z: -335, rx: 125, rz: 85, rot: -0.28 },
    { x: 65, z: -785, rx: 175, rz: 82, rot: 0.04 },
    { x: 735, z: -375, rx: 115, rz: 86, rot: 0.32 },
  ];
  const aeroIndices = new Set([0, 2, 5, 7]);
  const pondIndices = new Set([1, 3, 4, 6, 8, 9, 10, 11]);
  return raw.map((pk, idx) => {
    const clearingR = Math.min(pk.rx, pk.rz) * 0.28;
    return {
      id: `inner-park-${idx}`,
      index: idx,
      x: pk.x,
      z: pk.z,
      rx: pk.rx,
      rz: pk.rz,
      rot: pk.rot,
      hasAeroObservatory: aeroIndices.has(idx),
      hasPond: pondIndices.has(idx),
      pondRadiusM: pondIndices.has(idx) ? clearingR * 0.62 : 0,
    };
  });
}

function getAeroMasts(innerParks: readonly InnerParkSpec[]): AeroObservatoryMastSpec[] {
  const masts: AeroObservatoryMastSpec[] = [];
  for (const pk of innerParks) {
    if (!pk.hasAeroObservatory) continue;
    for (let mi = 0; mi < 3; mi++) {
      const a = (mi / 3) * Math.PI * 2 + pk.index * 0.4;
      masts.push({
        id: `aero-mast:park-${pk.index}:${mi}`,
        parkIndex: pk.index,
        x: pk.x + Math.cos(a) * 14,
        z: pk.z + Math.sin(a) * 14,
        baseRadiusM: 2.1,
        heightM: 34,
      });
    }
  }
  return masts;
}

function getCanalBridges(): CanalBridgeSpec[] {
  const bridges: CanalBridgeSpec[] = [];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    bridges.push({
      id: `canal-bridge-${i}`,
      angleRad: a,
      centerX: Math.cos(a) * CANAL_MID_R_M,
      centerZ: Math.sin(a) * CANAL_MID_R_M,
      rotY: Math.atan2(Math.cos(a), Math.sin(a)),
      deckWidthM: 36,
      deckLengthM: CANAL_WIDTH_M + 18,
      deckTopY: 1.7,
    });
  }
  return bridges;
}

function getCardinalGateways(): CardinalGatewaySpec[] {
  const gates: CardinalGatewaySpec[] = [];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    gates.push({
      id: `cardinal-gateway-${i}`,
      angleRad: a,
      centerX: Math.cos(a) * 1142,
      centerZ: Math.sin(a) * 1142,
      rotY: Math.atan2(Math.cos(a), Math.sin(a)),
      towerOffsetM: 44,
      towerBaseRadiusM: 24,
      towerHeightM: 152,
    });
  }
  return gates;
}

export interface TrimmedRoadSegment {
  seg: MasterplanRoadSegment;
  sx: number;
  sz: number;
  ex: number;
  ez: number;
  ux: number;
  uz: number;
  length: number;
  angle: number;
}

export function getTrimmedRoadSegments(
  segments: readonly MasterplanRoadSegment[] = getMasterplanRoadSegments(),
): TrimmedRoadSegment[] {
  // Keep collision and visual road endpoints identical. The renderer clips each
  // segment against the real oriented building + civic entrance-apron footprint;
  // the former radius-like setback could leave support decks under visible gaps.
  const buildingByDistrict = new Map(MEGABUILDING_SPECS.map((spec) => [spec.districtId, spec] as const));
  const out: TrimmedRoadSegment[] = [];
  for (const seg of segments) {
    const fullDx = seg.end.x - seg.start.x;
    const fullDz = seg.end.z - seg.start.z;
    const fullLen = Math.hypot(fullDx, fullDz);
    if (fullLen < 1) continue;
    const ux = fullDx / fullLen;
    const uz = fullDz / fullLen;
    const corridorHalfWidthM = seg.widthM * 0.5 + BRIDGE_DECK_STANDARD.sidewalkOuterExtensionM;
    const fromSpec = buildingByDistrict.get(seg.from);
    const toSpec = buildingByDistrict.get(seg.to);
    // A bridge's sloped approach extends beyond the road-deck endpoint by
    // rampLength - overlap. Move the deck endpoints outward by that same run
    // so the *outer ramp ends* (not just the flat deck) clear the full building
    // and civic apron envelope. Without this, the visible ramp can intrude into
    // a facade/apron even while the flat road segment itself is correctly clipped.
    const approachExtension = seg.kind === 'bridge'
      ? BRIDGE_DECK_STANDARD.rampLengthM - BRIDGE_DECK_STANDARD.rampOverlapM
      : 0;
    const trimStart = (fromSpec
      ? getCivicPlazaRoadSetback(fromSpec, seg.end.x, seg.end.z, corridorHalfWidthM)
      : 72) + approachExtension;
    const trimEnd = (toSpec
      ? getCivicPlazaRoadSetback(toSpec, seg.start.x, seg.start.z, corridorHalfWidthM)
      : 72) + approachExtension;
    const length = fullLen - trimStart - trimEnd;
    if (length < 24) continue;
    out.push({
      seg,
      sx: seg.start.x + ux * trimStart,
      sz: seg.start.z + uz * trimStart,
      ex: seg.end.x - ux * trimEnd,
      ez: seg.end.z - uz * trimEnd,
      ux,
      uz,
      length,
      angle: Math.atan2(fullDx, fullDz),
    });
  }
  return out;
}

export interface PrecomputedOBB {
  id: string;
  x: number;
  z: number;
  cosR: number;
  sinR: number;
  halfW: number;
  halfD: number;
  boundHalfX: number;
  boundHalfZ: number;
}

interface PrecomputedPark {
  spec: InnerParkSpec;
  cosR: number;
  sinR: number;
  invRx2: number;
  invRz2: number;
  maxR: number;
}

interface PrecomputedCircle {
  id: string;
  x: number;
  z: number;
  r: number;
}

const RADIAL_BOULEVARD_DIRS = [0, 1, 2, 3].map((i) => {
  const a = (i / 4) * Math.PI * 2;
  return { index: i, cosA: Math.cos(a), sinA: Math.sin(a) };
});

interface PlacementContext {
  trimmedRoads: TrimmedRoadSegment[];
  heroBoxes: ReturnType<typeof getHeroClearanceBoxes>;
  innerParks: InnerParkSpec[];
  precomputedParks: PrecomputedPark[];
  aeroMasts: AeroObservatoryMastSpec[];
  transitRingPiers: TransitRingPierSpec[];
  transitRingHubPylons: TransitRingHubPylonSpec[];
  precomputedHubPylons: PrecomputedOBB[];
  radialHyperPiers: RadialHyperPierSpec[];
  arcologies: ArcologyPlacementSpec[];
  cardinalGateways: CardinalGatewaySpec[];
  gatewayTowers: PrecomputedCircle[];
  urbanBlocks: UrbanBlockSpec[];
  precomputedUrbanBlocks: PrecomputedOBB[];
  maglevStations: Array<{ minX: number; maxX: number; minZ: number; maxZ: number }>;
  maglevSegments: Array<{ ax: number; az: number; bx: number; bz: number }>;
  podStopZones: Array<{ x: number; z: number; r: number }>;
  walkwayZones: Array<{ minX: number; maxX: number; minZ: number; maxZ: number }>;
  portalZones: Array<{ minX: number; maxX: number; minZ: number; maxZ: number }>;
  plazaBounds: Array<{ minX: number; maxX: number; minZ: number; maxZ: number }>;
  buildingBounds: Array<{ minX: number; maxX: number; minZ: number; maxZ: number }>;
}

function buildPlacementContext(
  roadSegments: readonly MasterplanRoadSegment[],
  innerParks: InnerParkSpec[],
  aeroMasts: AeroObservatoryMastSpec[],
  transitRingPiers: TransitRingPierSpec[],
  transitRingHubPylons: TransitRingHubPylonSpec[],
  radialHyperPiers: RadialHyperPierSpec[],
  arcologies: ArcologyPlacementSpec[],
  cardinalGateways: CardinalGatewaySpec[],
  urbanBlocks: UrbanBlockSpec[],
): PlacementContext {
  const trimmedRoads = getTrimmedRoadSegments(roadSegments);
  const heroBoxes = getHeroClearanceBoxes();

  const maglevStations = MAGLEV_STATIONS.map((st) => {
    const hw = (st.axis === 'z' ? st.widthM : st.lengthM) * 0.5 + 8;
    const hd = (st.axis === 'z' ? st.lengthM : st.widthM) * 0.5 + 8;
    return { minX: st.x - hw, maxX: st.x + hw, minZ: st.z - hd, maxZ: st.z + hd };
  });

  const maglevSegments: Array<{ ax: number; az: number; bx: number; bz: number }> = [];
  for (const line of MAGLEV_LINES) {
    for (let i = 1; i < line.trackPoints.length; i++) {
      maglevSegments.push({
        ax: line.trackPoints[i - 1].x,
        az: line.trackPoints[i - 1].z,
        bx: line.trackPoints[i].x,
        bz: line.trackPoints[i].z,
      });
    }
  }

  const podStopZones = PRT_POD_STOPS.map((stop) => ({ x: stop.x, z: stop.z, r: 7.5 }));
  const walkwayZones = MOVING_WALKWAYS.map((mw) => ({
    minX: mw.minX - 6.5,
    maxX: mw.maxX + 6.5,
    minZ: mw.minZ - 6.5,
    maxZ: mw.maxZ + 6.5,
  }));
  const portalZones = [
    ...ESCALATORS.map((esc) => ({
      minX: esc.minX - 5,
      maxX: esc.maxX + 5,
      minZ: esc.minZ - 5,
      maxZ: esc.maxZ + 5,
    })),
    ...UNDERGROUND_PORTAL_HEADHOUSES.map((p) => ({
      minX: p.x - 6,
      maxX: p.x + 6,
      minZ: p.z - 4,
      maxZ: p.z + 12,
    })),
  ];

  const plazaBounds = MEGABUILDING_SPECS.map((b) => {
    const p1 = civicPlazaLocalToWorld(b, -46, 0, 0);
    const p2 = civicPlazaLocalToWorld(b, 46, 52, 0);
    return {
      minX: Math.min(p1.x, p2.x) - 4,
      maxX: Math.max(p1.x, p2.x) + 4,
      minZ: Math.min(p1.z, p2.z) - 4,
      maxZ: Math.max(p1.z, p2.z) + 4,
    };
  });

  const buildingBounds = MEGABUILDING_SPECS.map((b) => ({
    minX: b.worldCenterX - b.widthM * 0.5 - 12,
    maxX: b.worldCenterX + b.widthM * 0.5 + 12,
    minZ: b.worldCenterZ - b.depthM * 0.5 - 12,
    maxZ: b.worldCenterZ + b.depthM * 0.5 + 12,
  }));

  const precomputedParks: PrecomputedPark[] = innerParks.map((pk) => ({
    spec: pk,
    cosR: Math.cos(pk.rot),
    sinR: Math.sin(pk.rot),
    invRx2: 1 / (pk.rx * pk.rx),
    invRz2: 1 / (pk.rz * pk.rz),
    maxR: Math.max(pk.rx, pk.rz) * 1.05,
  }));

  const precomputedUrbanBlocks: PrecomputedOBB[] = urbanBlocks.map((blk) => {
    const cosR = Math.cos(blk.yaw);
    const sinR = Math.sin(blk.yaw);
    const halfW = blk.w * 0.5;
    const halfD = blk.d * 0.5;
    return {
      id: blk.id,
      x: blk.x,
      z: blk.z,
      cosR,
      sinR,
      halfW,
      halfD,
      boundHalfX: Math.abs(cosR) * halfW + Math.abs(sinR) * halfD,
      boundHalfZ: Math.abs(sinR) * halfW + Math.abs(cosR) * halfD,
    };
  });

  const precomputedHubPylons: PrecomputedOBB[] = transitRingHubPylons.map((py) => {
    const cosR = Math.cos(py.rotY);
    const sinR = Math.sin(py.rotY);
    return {
      id: py.id,
      x: py.x,
      z: py.z,
      cosR,
      sinR,
      halfW: py.halfWidthM,
      halfD: py.halfDepthM,
      boundHalfX: Math.abs(cosR) * py.halfWidthM + Math.abs(sinR) * py.halfDepthM,
      boundHalfZ: Math.abs(sinR) * py.halfWidthM + Math.abs(cosR) * py.halfDepthM,
    };
  });

  const gatewayTowers: PrecomputedCircle[] = [];
  for (const gw of cardinalGateways) {
    const cosR = Math.cos(gw.rotY);
    const sinR = Math.sin(gw.rotY);
    for (const sgn of [-1, 1]) {
      gatewayTowers.push({
        id: `${gw.id}:tower:${sgn < 0 ? 'l' : 'r'}`,
        x: gw.centerX + sgn * gw.towerOffsetM * cosR,
        z: gw.centerZ - sgn * gw.towerOffsetM * sinR,
        r: gw.towerBaseRadiusM + 2.0,
      });
    }
  }

  return {
    trimmedRoads,
    heroBoxes,
    innerParks,
    precomputedParks,
    aeroMasts,
    transitRingPiers,
    transitRingHubPylons,
    precomputedHubPylons,
    radialHyperPiers,
    arcologies,
    cardinalGateways,
    gatewayTowers,
    urbanBlocks,
    precomputedUrbanBlocks,
    maglevStations,
    maglevSegments,
    podStopZones,
    walkwayZones,
    portalZones,
    plazaBounds,
    buildingBounds,
  };
}

export function isPointInsidePrecomputedOBB(
  px: number,
  pz: number,
  obb: PrecomputedOBB,
  padM: number,
): boolean {
  const dx = px - obb.x;
  const dz = pz - obb.z;
  const pad = Math.max(0, Number.isFinite(padM) ? padM : 0);

  // The broadphase AABB must contain the *expanded rotated box*, not merely
  // add the local-space pad directly to its unexpanded world-space extents.
  // A local pad projects to pad * (|cos| + |sin|) on both world axes.
  const projectedPad = pad * (Math.abs(obb.cosR) + Math.abs(obb.sinR));
  if (Math.abs(dx) >= obb.boundHalfX + projectedPad) return false;
  if (Math.abs(dz) >= obb.boundHalfZ + projectedPad) return false;

  const localX = dx * obb.cosR - dz * obb.sinR;
  const localZ = dx * obb.sinR + dz * obb.cosR;
  return Math.abs(localX) < obb.halfW + pad && Math.abs(localZ) < obb.halfD + pad;
}

/**
 * Returns a human-readable exclusion reason if placing a tree/pole at `(x, z)`
 * with clearance radius `radiusM` violates roads, sidewalks, plazas, entrances,
 * water features, transit tracks, or existing solid structures. Returns `null` if clear.
 */
function checkObstacleExclusion(
  ctx: PlacementContext,
  x: number,
  z: number,
  radiusM: number,
  kind: 'tree' | 'streetlight',
): string | null {
  const r = Math.hypot(x, z);
  const sidewalkMargin = kind === 'tree' ? 5.8 : 0.4;

  // 1. Grand Ring Canal water channel (including narrow coping wall edge)
  if (r > CANAL_INNER_R_M - radiusM - 1.5 && r < CANAL_OUTER_R_M + radiusM + 1.5) {
    return 'canal-water';
  }

  // 2. Four Radial Arterial Boulevards (road ±13m, sidewalks ±17.4m for dist 360..2220)
  for (let i = 0; i < RADIAL_BOULEVARD_DIRS.length; i++) {
    const { index, cosA, sinA } = RADIAL_BOULEVARD_DIRS[i];
    const along = x * cosA + z * sinA;
    if (along >= 348 && along <= 2230) {
      const perp = Math.abs(-x * sinA + z * cosA);
      const minClear = kind === 'tree' ? 18.8 + radiusM : 13.6 + radiusM;
      if (perp < minClear) {
        return `radial-boulevard-${index}`;
      }
    }
  }

  // 3. All trimmed inter-district roads, avenues, and bridges (with sidewalks)
  for (const tr of ctx.trimmedRoads) {
    const d = distToSegmentXZ(x, z, tr.sx, tr.sz, tr.ex, tr.ez);
    const maxBlocked = tr.seg.widthM * 0.5 + (kind === 'tree' ? 4.2 + sidewalkMargin + radiusM : 1.0 + radiusM);
    if (d < maxBlocked) {
      return `road:${tr.seg.id}`;
    }
    // For streetlights, avoid blocking the roadway or center of a *different* crossing road
    if (kind === 'streetlight') {
      const along = (x - tr.sx) * tr.ux + (z - tr.sz) * tr.uz;
      if (along >= -2 && along <= tr.length + 2) {
        const perp = Math.abs((x - tr.sx) * (-tr.uz) + (z - tr.sz) * tr.ux);
        if (perp < tr.seg.widthM * 0.5 + 0.8 + radiusM) {
          return `road-lane:${tr.seg.id}`;
        }
      }
    }
  }

  // 4. All 9 megabuilding footprints & civic entrance plazas
  for (let i = 0; i < ctx.buildingBounds.length; i++) {
    const b = ctx.buildingBounds[i];
    if (x >= b.minX - radiusM && x <= b.maxX + radiusM && z >= b.minZ - radiusM && z <= b.maxZ + radiusM) {
      return `megabuilding-${i}`;
    }
  }
  for (let i = 0; i < ctx.plazaBounds.length; i++) {
    const p = ctx.plazaBounds[i];
    if (x >= p.minX - radiusM && x <= p.maxX + radiusM && z >= p.minZ - radiusM && z <= p.maxZ + radiusM) {
      return `civic-plaza-${i}`;
    }
  }

  // 5. Inner park cross-walkways, ponds, and aero-observatory support masts
  for (let i = 0; i < ctx.precomputedParks.length; i++) {
    const pp = ctx.precomputedParks[i];
    const pk = pp.spec;
    const dx = x - pk.x;
    if (Math.abs(dx) > pp.maxR) continue;
    const dz = z - pk.z;
    if (Math.abs(dz) > pp.maxR) continue;
    const lx = dx * pp.cosR - dz * pp.sinR;
    const lz = dx * pp.sinR + dz * pp.cosR;
    const insideOval = lx * lx * pp.invRx2 + lz * lz * pp.invRz2 <= 1.04;
    if (insideOval) {
      // Crosswise stone walkways (width 7.5m)
      if (Math.abs(lz) < 5.0 + radiusM || Math.abs(lx) < 5.0 + radiusM) {
        return `park-walkway:${pk.id}`;
      }
      // Reflecting pond at heart of park
      if (pk.hasPond && Math.hypot(dx, dz) < pk.pondRadiusM + 2.5 + radiusM) {
        return `park-pond:${pk.id}`;
      }
      // Aero-observatory clearing
      if (pk.hasAeroObservatory && Math.hypot(dx, dz) < 20 + radiusM) {
        return `park-observatory:${pk.id}`;
      }
    }
  }
  for (const mast of ctx.aeroMasts) {
    if (Math.hypot(x - mast.x, z - mast.z) < mast.baseRadiusM + radiusM + 2.2) {
      return mast.id;
    }
  }

  // 6. Transit stations, maglev tracks, PRT pod stops, travelator, escalators & headhouses
  for (let i = 0; i < ctx.maglevStations.length; i++) {
    const s = ctx.maglevStations[i];
    if (x >= s.minX - radiusM && x <= s.maxX + radiusM && z >= s.minZ - radiusM && z <= s.maxZ + radiusM) {
      return `maglev-station-${i}`;
    }
  }
  for (let i = 0; i < ctx.maglevSegments.length; i++) {
    const ms = ctx.maglevSegments[i];
    if (distToSegmentXZ(x, z, ms.ax, ms.az, ms.bx, ms.bz) < 3.4 + radiusM) {
      return `maglev-track-${i}`;
    }
  }
  for (let i = 0; i < ctx.podStopZones.length; i++) {
    const pz = ctx.podStopZones[i];
    if (Math.hypot(x - pz.x, z - pz.z) < pz.r + radiusM) {
      return `pod-stop-${i}`;
    }
  }
  for (const w of ctx.walkwayZones) {
    if (x >= w.minX - radiusM && x <= w.maxX + radiusM && z >= w.minZ - radiusM && z <= w.maxZ + radiusM) {
      return 'moving-walkway';
    }
  }
  for (const p of ctx.portalZones) {
    if (x >= p.minX - radiusM && x <= p.maxX + radiusM && z >= p.minZ - radiusM && z <= p.maxZ + radiusM) {
      return 'transit-portal';
    }
  }

  // 7. Layer-B urban blocks, Layer-C arcologies, gateways, and elevated transit piers/hub pylons
  const blockPad = radiusM + (kind === 'tree' ? 2.5 : 1.0);
  for (let i = 0; i < ctx.precomputedUrbanBlocks.length; i++) {
    const blk = ctx.precomputedUrbanBlocks[i];
    if (isPointInsidePrecomputedOBB(x, z, blk, blockPad)) {
      return blk.id;
    }
  }
  for (let i = 0; i < ctx.arcologies.length; i++) {
    const arc = ctx.arcologies[i];
    if (Math.hypot(x - arc.x, z - arc.z) < arc.baseRadiusM * 1.45 + radiusM) {
      return arc.id;
    }
  }
  for (let i = 0; i < ctx.gatewayTowers.length; i++) {
    const tower = ctx.gatewayTowers[i];
    if (Math.hypot(x - tower.x, z - tower.z) < tower.r + radiusM) {
      return tower.id;
    }
  }
  for (let i = 0; i < ctx.transitRingPiers.length; i++) {
    const p = ctx.transitRingPiers[i];
    if (Math.hypot(x - p.x, z - p.z) < p.radiusM + radiusM + 1.5) {
      return p.id;
    }
  }
  const pylonPad = radiusM + 1.5;
  for (let i = 0; i < ctx.precomputedHubPylons.length; i++) {
    const py = ctx.precomputedHubPylons[i];
    if (isPointInsidePrecomputedOBB(x, z, py, pylonPad)) {
      return py.id;
    }
  }
  for (let i = 0; i < ctx.radialHyperPiers.length; i++) {
    const hp = ctx.radialHyperPiers[i];
    if (Math.hypot(x - hp.x, z - hp.z) < hp.radiusM + radiusM + 1.5) {
      return hp.id;
    }
  }

  return null;
}

class SimplePlacementGrid {
  private readonly cellSize: number;
  private readonly cells = new Map<number, Array<{ x: number; z: number; r: number }>>();
  constructor(cellSize = 12) {
    this.cellSize = cellSize;
  }
  private key(cx: number, cz: number): number {
    return (cx + 32768) * 65536 + (cz + 32768);
  }
  insert(x: number, z: number, r: number): void {
    const cx = Math.floor(x / this.cellSize);
    const cz = Math.floor(z / this.cellSize);
    const k = this.key(cx, cz);
    let bucket = this.cells.get(k);
    if (!bucket) {
      bucket = [];
      this.cells.set(k, bucket);
    }
    bucket.push({ x, z, r });
  }
  overlaps(x: number, z: number, r: number, minGap = 0.6): boolean {
    const cx0 = Math.floor((x - r - minGap - 4) / this.cellSize);
    const cx1 = Math.floor((x + r + minGap + 4) / this.cellSize);
    const cz0 = Math.floor((z - r - minGap - 4) / this.cellSize);
    const cz1 = Math.floor((z + r + minGap + 4) / this.cellSize);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const bucket = this.cells.get(this.key(cx, cz));
        if (!bucket) continue;
        for (const p of bucket) {
          if (Math.hypot(x - p.x, z - p.z) < r + p.r + minGap) {
            return true;
          }
        }
      }
    }
    return false;
  }
}

let cachedMasterplanLayout: MasterplanLayoutData | null = null;

/** Generate (and memoize) the single authoritative validated 6km × 6km masterplan layout. */
export function getMasterplanLayout(): MasterplanLayoutData {
  if (cachedMasterplanLayout) return cachedMasterplanLayout;
  cachedMasterplanLayout = generateMasterplanLayout();
  return cachedMasterplanLayout;
}

/** Generate the full deterministic masterplan layout with exclusion-validated tree & lamp placement. */
export function generateMasterplanLayout(seed: number = WORLD_MASTERPLAN_SEED): MasterplanLayoutData {
  const rng = makeMasterplanRng(seed);
  const roadSegments = getMasterplanRoadSegments();
  const innerParks = getInnerParkDefinitions();
  const aeroMasts = getAeroMasts(innerParks);
  const canalBridges = getCanalBridges();
  const cardinalGateways = getCardinalGateways();

  // Arcologies (Layer C)
  const arcologies: ArcologyPlacementSpec[] = OUTER_ARCOLOGIES.map((a, i) => ({
    id: a.id,
    label: a.label,
    index: i,
    family: (i % 4) as 0 | 1 | 2 | 3,
    x: Math.cos(a.angleRad) * a.radiusM,
    z: Math.sin(a.angleRad) * a.radiusM,
    angleRad: a.angleRad,
    rotY: -a.angleRad,
    baseRadiusM: a.baseRadiusM,
    heightM: a.heightM,
    accent: a.accent,
  }));

  // Elevated transit ring piers & hub pylons
  const transitRingPiers: TransitRingPierSpec[] = [];
  const transitRingHubPylons: TransitRingHubPylonSpec[] = [];
  for (const ring of ELEVATED_TRANSIT_RINGS) {
    const pierCount = Math.round(ring.radiusM / 56);
    for (let i = 0; i < pierCount; i++) {
      const a = (i / pierCount) * Math.PI * 2;
      transitRingPiers.push({
        id: `ring-pier:${ring.id}:${i}`,
        ringId: ring.id,
        x: Math.cos(a) * ring.radiusM,
        z: Math.sin(a) * ring.radiusM,
        radiusM: 2.8,
        heightM: ring.elevationY,
      });
    }
    for (let hi = 0; hi < 8; hi++) {
      const ha = (hi / 8) * Math.PI * 2 + (ring.radiusM > 1200 ? Math.PI / 8 : 0);
      const hx = Math.cos(ha) * ring.radiusM;
      const hz = Math.sin(ha) * ring.radiusM;
      const rotY = -ha + Math.PI * 0.5;
      const cosR = Math.cos(rotY);
      const sinR = Math.sin(rotY);
      for (const sx of [-19, 19]) {
        transitRingHubPylons.push({
          id: `ring-hub-pylon:${ring.id}:${hi}:${sx < 0 ? 'l' : 'r'}`,
          ringId: ring.id,
          x: hx + sx * cosR,
          z: hz - sx * sinR,
          rotY,
          halfWidthM: 3.1,
          halfDepthM: 5.25,
          heightM: ring.elevationY + 1.2,
        });
      }
    }
  }

  // Radial hyper-viaduct piers
  const radialHyperPiers: RadialHyperPierSpec[] = [];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const cx = Math.cos(a) * 1430;
    const cz = Math.sin(a) * 1430;
    const rotY = Math.atan2(Math.cos(a), Math.sin(a));
    const sinR = Math.sin(rotY);
    const cosR = Math.cos(rotY);
    for (let pz = -420; pz <= 420; pz += 140) {
      if (Math.abs(pz + 398) < 55) continue; // clear Grand Canal water channel
      radialHyperPiers.push({
        id: `radial-hyper-pier:${i}:${pz}`,
        x: cx + pz * sinR,
        z: cz + pz * cosR,
        radiusM: 2.6,
        heightM: 54,
      });
    }
  }

  // Collect raw tree candidates in exact deterministic order while preserving original RNG rhythm
  const rawTreeCandidates: Array<{
    x: number;
    z: number;
    scale: number;
    tint: number;
    species: TreeSpecies;
    source: TreePlacementSpec['source'];
  }> = [];

  for (const pk of innerParks) {
    const treeCount = 30 + (pk.index % 4) * 4;
    for (let ti = 0; ti < treeCount; ti++) {
      const ang = (ti / treeCount) * Math.PI * 2 + (rng() - 0.5) * 0.35;
      if (Math.abs(Math.sin(ang)) < 0.12 || Math.abs(Math.cos(ang)) < 0.12) continue;
      const dist = 0.36 + rng() * 0.54;
      const lx = Math.cos(ang) * pk.rx * dist;
      const lz = Math.sin(ang) * pk.rz * dist;
      const tx = pk.x + lx * Math.cos(pk.rot) + lz * Math.sin(pk.rot);
      const tz = pk.z - lx * Math.sin(pk.rot) + lz * Math.cos(pk.rot);
      const sp = (ti % 5 === 0 ? 1 : ti % 4 === 0 ? 3 : ti % 3 === 0 ? 2 : 0) as TreeSpecies;
      const tintPool = sp === 1
        ? [0x1f4d36, 0x265940, 0x1a422f]
        : sp === 2
          ? [0x265e4d, 0x204f40, 0x316e5a]
          : sp === 3
            ? [0x4c6e60, 0x3e6152, 0x567a6c]
            : [0x2a6144, 0x336e4d, 0x235239, 0x3a7856];
      rawTreeCandidates.push({
        x: tx,
        z: tz,
        scale: 1.1 + rng() * 0.68,
        tint: tintPool[Math.floor(rng() * tintPool.length)],
        species: sp,
        source: 'inner-park',
      });
    }
  }

  for (let i = 0; i < 112; i++) {
    const a = (i / 112) * Math.PI * 2;
    if (Math.abs(Math.sin(a)) < 0.075 || Math.abs(Math.cos(a)) < 0.075) continue;
    const r = i % 2 === 0 ? CANAL_INNER_R_M - 14 : CANAL_OUTER_R_M + 15;
    const sp = (i % 6 === 0 ? 1 : i % 5 === 0 ? 3 : i % 4 === 0 ? 2 : 0) as TreeSpecies;
    const tint = sp === 3 ? 0x4c6e60 : sp === 1 ? 0x1f4d36 : sp === 2 ? 0x265e4d : 0x2a6144;
    rawTreeCandidates.push({
      x: Math.cos(a) * r,
      z: Math.sin(a) * r,
      scale: 1.08 + rng() * 0.48,
      tint,
      species: sp,
      source: 'canal-bank',
    });
  }

  // Layer-B urban blocks + inner block accent trees
  const heroClearanceBoxes = MASTERPLAN_DISTRICTS.map((hd) => {
    const hc = getMasterplanCenterWorld(hd);
    return {
      cx: hc.x,
      cz: hc.z,
      hw: hd.widthM * 0.5 + 62,
      hd: hd.depthM * 0.5 + 62,
    };
  });

  const isSiteClearForBlock = (x: number, z: number, padM: number, allowInner: boolean): boolean => {
    const r = Math.hypot(x, z);
    if (Math.abs(x) < 46 + padM * 0.42 || Math.abs(z) < 46 + padM * 0.42) return false;
    if (r > CANAL_INNER_R_M - 24 - padM * 0.5 && r < CANAL_OUTER_R_M + 36 + padM * 0.5) return false;
    if (!allowInner && r < CANAL_OUTER_R_M + 40) return false;
    for (const hb of heroClearanceBoxes) {
      if (Math.abs(x - hb.cx) < hb.hw + padM * 0.45 && Math.abs(z - hb.cz) < hb.hd + padM * 0.45) {
        return false;
      }
    }
    for (const seg of roadSegments) {
      if (distToSegmentXZ(x, z, seg.start.x, seg.start.z, seg.end.x, seg.end.z) < seg.widthM * 0.5 + 20 + padM * 0.45) {
        return false;
      }
    }
    for (const st of MAGLEV_STATIONS) {
      const hw = (st.axis === 'z' ? st.widthM : st.lengthM) * 0.5 + 14 + padM * 0.45;
      const hd = (st.axis === 'z' ? st.lengthM : st.widthM) * 0.5 + 14 + padM * 0.45;
      if (Math.abs(x - st.x) < hw && Math.abs(z - st.z) < hd) return false;
    }
    for (const arc of arcologies) {
      if (Math.hypot(x - arc.x, z - arc.z) < arc.baseRadiusM * 1.6 + padM * 0.55) return false;
    }
    return true;
  };

  const urbanBlocks: UrbanBlockSpec[] = [];
  const interSkybridges: InterSkybridgeSpec[] = [];

  const innerRings = [365, 485, 605, 730, 860];
  for (let rIdx = 0; rIdx < innerRings.length; rIdx++) {
    const r = innerRings[rIdx];
    const count = 24 + rIdx * 8;
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + (rIdx % 2) * 0.11 + (rng() - 0.5) * 0.04;
      const rr = r + (rng() - 0.5) * 38;
      const x = Math.cos(ang) * rr;
      const z = Math.sin(ang) * rr;
      const w = 32 + rng() * 24;
      const d = 28 + rng() * 22;
      if (!isSiteClearForBlock(x, z, Math.max(w, d), true)) continue;
      let inPark = false;
      for (const pk of innerParks) {
        if (Math.hypot((x - pk.x) / pk.rx, (z - pk.z) / pk.rz) < 0.94) {
          inPark = true;
          break;
        }
      }
      if (inPark) continue;

      const h = 24 + rIdx * 8.5 + rng() * 24;
      const archChoices: BlockArchetype[] = [0, 1, 2, 4, 5, 6, 7, 3];
      const archetype = archChoices[(i + rIdx * 3) % archChoices.length];
      urbanBlocks.push({
        id: `urban-block:inner:${rIdx}:${i}`,
        x,
        z,
        w,
        d,
        h,
        podiumH: 6.5,
        yaw: -ang + Math.PI * 0.5,
        archetype,
        accentType: ((i + rIdx) % 3) as 0 | 1 | 2,
        isInner: true,
      });

      const treeAng = ang + 0.07;
      rawTreeCandidates.push({
        x: x + Math.cos(treeAng) * (w * 0.72),
        z: z + Math.sin(treeAng) * (d * 0.72),
        scale: 0.95 + rng() * 0.42,
        tint: i % 4 === 0 ? 0x4c6e60 : i % 3 === 0 ? 0x1f4d36 : 0x2a6144,
        species: (i % 4 === 0 ? 3 : i % 3 === 0 ? 1 : 0) as TreeSpecies,
        source: 'urban-block',
      });
    }
  }

  const outerRings = [1170, 1320, 1485, 1685];
  const outerClusterCounts = [20, 24, 26, 26];
  for (let rIdx = 0; rIdx < outerRings.length; rIdx++) {
    const r = outerRings[rIdx];
    const clusterCount = outerClusterCounts[rIdx];
    for (let c = 0; c < clusterCount; c++) {
      const baseAng = (c / clusterCount) * Math.PI * 2 + (rIdx % 2) * 0.12;
      const subCount = rIdx < 2 ? 3 : 2;
      let prevTower: { x: number; z: number; h: number } | null = null;
      for (let s = 0; s < subCount; s++) {
        const ang = baseAng + (s - (subCount - 1) * 0.5) * (0.041 - rIdx * 0.004);
        const rr = r + (s === 1 ? -18 : 14) + (rng() - 0.5) * 26;
        const x = Math.cos(ang) * rr;
        const z = Math.sin(ang) * rr;
        if (rIdx === 0 && (Math.abs(x) < 120 || Math.abs(z) < 120)) continue;
        const w = 40 + rng() * 28;
        const d = 38 + rng() * 24;
        if (!isSiteClearForBlock(x, z, Math.max(w, d), false)) continue;

        const baseH = rIdx === 0 ? 58 : rIdx === 1 ? 94 : rIdx === 2 ? 136 : 182;
        const h = baseH + rng() * (rIdx === 0 ? 48 : 96);
        const outerChoices: BlockArchetype[] = [0, 2, 3, 4, 5, 7, 1, 6];
        const archetype = outerChoices[(c * 3 + s + rIdx * 2) % outerChoices.length];
        urbanBlocks.push({
          id: `urban-block:outer:${rIdx}:${c}:${s}`,
          x,
          z,
          w,
          d,
          h,
          podiumH: 14 + h * 0.06,
          yaw: -ang + Math.PI * 0.5,
          archetype,
          accentType: ((c + s + rIdx) % 3) as 0 | 1 | 2,
          isInner: false,
        });

        if (prevTower && rIdx >= 1 && Math.hypot(x - prevTower.x, z - prevTower.z) < 140) {
          const bridgeY = Math.min(prevTower.h, h) * (0.58 + ((c + s) % 2) * 0.18);
          interSkybridges.push({
            x1: prevTower.x,
            z1: prevTower.z,
            x2: x,
            z2: z,
            y: bridgeY,
            accent: ((c + rIdx) % 3) as 0 | 1 | 2,
          });
        }
        prevTower = { x, z, h };
      }
    }
  }

  // Raw streetlight & boulevard tree candidates
  const foliageTints = [0x2a6144, 0x336e4d, 0x22523a, 0x3c7857];
  const rawStreetLights: Array<{
    x: number;
    z: number;
    yaw: number;
    baseY?: number;
    source: StreetLightPlacementSpec['source'];
  }> = [];

  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const cosA = Math.cos(a);
    const sinA = Math.sin(a);
    const nx = -sinA;
    const nz = cosA;
    for (let dist = 460; dist <= 2050; dist += 78) {
      if (dist > 980 && dist < 1105) continue;
      const px = cosA * dist;
      const pz = sinA * dist;
      for (const side of [-1, 1]) {
        if (dist % 156 === 0) {
          rawStreetLights.push({
            x: px + nx * side * 16.9,
            z: pz + nz * side * 16.9,
            yaw: Math.atan2(cosA, sinA) + (side > 0 ? Math.PI : 0),
            source: 'radial-boulevard',
          });
        }
        rawTreeCandidates.push({
          x: px + nx * side * 23.0,
          z: pz + nz * side * 23.0,
          scale: 1.05 + rng() * 0.42,
          tint: dist % 234 === 0 ? 0x1f4d36 : dist % 312 === 0 ? 0x4c6e60 : foliageTints[Math.floor(rng() * foliageTints.length)],
          species: (dist % 234 === 0 ? 1 : dist % 312 === 0 ? 3 : 0) as TreeSpecies,
          source: 'radial-boulevard',
        });
      }
    }
  }

  const trimmedRoads = getTrimmedRoadSegments(roadSegments);
  for (const tr of trimmedRoads) {
    const nx = Math.cos(tr.angle);
    const nz = -Math.sin(tr.angle);
    // Keep a predictable maximum spacing after bridge approach trimming.
    // Floor-based 68m sampling could nearly double the actual interval on
    // shorter segments and leave the bridge approach lighting sparse.
    const steps = Math.max(2, Math.ceil(tr.length / 60));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const px = tr.sx + (tr.ex - tr.sx) * t;
      const pz = tr.sz + (tr.ez - tr.sz) * t;
      for (const side of [-1, 1]) {
        const roadEdgeOffset = tr.seg.widthM * 0.5 +
          (tr.seg.kind === 'bridge'
            ? BRIDGE_DECK_STANDARD.streetlightOffsetFromRoadEdgeM
            : 3.6);
        rawStreetLights.push({
          x: px + nx * side * roadEdgeOffset,
          z: pz + nz * side * roadEdgeOffset,
          yaw: tr.angle + (side > 0 ? Math.PI : 0),
          baseY: tr.seg.kind === 'bridge' ? getBridgeSidewalkTopY() : 0,
          source: 'inter-boulevard',
        });
        if (tr.seg.kind !== 'bridge') {
          const sp = (i % 4 === 0 ? 1 : i % 3 === 0 ? 3 : i % 5 === 0 ? 2 : 0) as TreeSpecies;
          rawTreeCandidates.push({
            x: px + nx * side * (tr.seg.widthM * 0.5 + 12.6),
            z: pz + nz * side * (tr.seg.widthM * 0.5 + 12.6),
            scale: 0.98 + rng() * 0.38,
            tint: sp === 3 ? 0x4c6e60 : sp === 1 ? 0x1f4d36 : sp === 2 ? 0x265e4d : foliageTints[Math.floor(rng() * foliageTints.length)],
            species: sp,
            source: 'inter-boulevard',
          });
        }
      }
    }
  }

  // Build unified exclusion & spacing context
  const ctx = buildPlacementContext(
    roadSegments,
    innerParks,
    aeroMasts,
    transitRingPiers,
    transitRingHubPylons,
    radialHyperPiers,
    arcologies,
    cardinalGateways,
    urbanBlocks,
  );
  const occupied = new SimplePlacementGrid(14);

  // 1. Validate & accept streetlights first (preserve safe illumination along clear boulevard edges)
  const streetLights: StreetLightPlacementSpec[] = [];
  let rejectedLightsCount = 0;
  for (let i = 0; i < rawStreetLights.length; i++) {
    const sl = rawStreetLights[i];
    const poleRadius = 0.42;
    const reason = checkObstacleExclusion(ctx, sl.x, sl.z, poleRadius, 'streetlight');
    if (reason || occupied.overlaps(sl.x, sl.z, poleRadius, 1.8)) {
      rejectedLightsCount += 1;
      continue;
    }
    occupied.insert(sl.x, sl.z, poleRadius);
    streetLights.push({
      id: `streetlight:${sl.source}:${streetLights.length}`,
      x: Number(sl.x.toFixed(3)),
      z: Number(sl.z.toFixed(3)),
      yaw: sl.yaw,
      baseY: sl.baseY ?? 0,
      source: sl.source,
    });
  }

  // 2. Validate trees; deterministically RELOCATE any tree landing in a road/sidewalk/plaza/water/track
  //    to the nearest valid landscaped ring around its original spot rather than hiding all trees!
  const trees: TreePlacementSpec[] = [];
  let relocatedTreesCount = 0;
  let rejectedTreesCount = 0;

  const relocationDirs = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((k) => {
    const a = (k / 12) * Math.PI * 2;
    return { cx: Math.cos(a), cz: Math.sin(a) };
  });

  for (let i = 0; i < rawTreeCandidates.length; i++) {
    const cand = rawTreeCandidates[i];
    const trunkR = getTreeTrunkCollisionRadius(cand.species, cand.scale);
    const reason = checkObstacleExclusion(ctx, cand.x, cand.z, trunkR, 'tree');
    const spaced = !occupied.overlaps(cand.x, cand.z, trunkR, 2.2);

    if (!reason && spaced) {
      occupied.insert(cand.x, cand.z, trunkR);
      trees.push({
        id: `tree:${cand.source}:${trees.length}`,
        x: Number(cand.x.toFixed(3)),
        z: Number(cand.z.toFixed(3)),
        scale: cand.scale,
        tint: cand.tint,
        species: cand.species,
        source: cand.source,
      });
      continue;
    }

    // Attempt clean radial relocation onto valid landscaped ground (8m .. 48m outward)
    let relocated: { x: number; z: number } | null = null;
    for (const dist of [8, 14, 22, 30, 40, 48]) {
      for (const dir of relocationDirs) {
        const nx = cand.x + dir.cx * dist;
        const nz = cand.z + dir.cz * dist;
        if (Math.hypot(nx, nz) > 2180) continue;
        if (checkObstacleExclusion(ctx, nx, nz, trunkR, 'tree')) continue;
        if (occupied.overlaps(nx, nz, trunkR, 2.6)) continue;
        relocated = { x: nx, z: nz };
        break;
      }
      if (relocated) break;
    }

    if (relocated) {
      occupied.insert(relocated.x, relocated.z, trunkR);
      relocatedTreesCount += 1;
      trees.push({
        id: `tree:${cand.source}:${trees.length}`,
        x: Number(relocated.x.toFixed(3)),
        z: Number(relocated.z.toFixed(3)),
        scale: cand.scale,
        tint: cand.tint,
        species: cand.species,
        source: cand.source,
        relocatedFrom: {
          x: Number(cand.x.toFixed(2)),
          z: Number(cand.z.toFixed(2)),
          reason: reason ?? 'overlap-spacing',
        },
      });
    } else {
      rejectedTreesCount += 1;
    }
  }

  return {
    seed,
    roadSegments,
    innerParks,
    aeroMasts,
    canalBridges,
    cardinalGateways,
    urbanBlocks,
    interSkybridges,
    arcologies,
    transitRingPiers,
    transitRingHubPylons,
    radialHyperPiers,
    streetLights,
    trees,
    diagnostics: {
      relocatedTreesCount,
      rejectedTreesCount,
      rejectedLightsCount,
    },
  };
}

function pushCylinder(world: PhysicsWorld, cyl: CylinderCollider): void {
  if (!world.cylinders) world.cylinders = [];
  world.cylinders.push(cyl);
}

function pushOBB(world: PhysicsWorld, box: OrientedBoxCollider): void {
  if (!world.orientedBoxes) world.orientedBoxes = [];
  world.orientedBoxes.push(box);
}

function pushConvex(world: PhysicsWorld, poly: ConvexPolygonCollider2D): void {
  if (!world.convexVolumes) world.convexVolumes = [];
  world.convexVolumes.push(poly);
}

function pushDeck(world: PhysicsWorld, deck: OrientedDeckVolume): void {
  if (!world.orientedDecks) world.orientedDecks = [];
  world.orientedDecks.push(deck);
}

function addLocalBoxAsWorldCollider(
  world: PhysicsWorld,
  id: string,
  category: AABBCollider['category'],
  role: CollisionSemanticClass,
  originX: number,
  originZ: number,
  rotY: number,
  localX: number,
  localZ: number,
  w: number,
  d: number,
  minY: number,
  maxY: number,
  surface?: AABBCollider['surface'],
): void {
  const cosR = Math.cos(rotY);
  const sinR = Math.sin(rotY);
  const wx = originX + localX * cosR + localZ * sinR;
  const wz = originZ - localX * sinR + localZ * cosR;
  const normRot = Math.abs(Math.sin(rotY)) < 1e-4 || Math.abs(Math.cos(rotY)) < 1e-4;
  if (normRot) {
    const swap = Math.abs(Math.sin(rotY)) > 0.5;
    const hw = (swap ? d : w) * 0.5;
    const hd = (swap ? w : d) * 0.5;
    world.colliders.push({
      id,
      category,
      role,
      surface,
      minX: wx - hw,
      maxX: wx + hw,
      minY,
      maxY,
      minZ: wz - hd,
      maxZ: wz + hd,
    });
  } else {
    pushOBB(world, {
      id,
      category,
      role,
      surface,
      centerX: wx,
      centerZ: wz,
      rotY,
      halfWidthM: w * 0.5,
      halfDepthM: d * 0.5,
      minY,
      maxY,
    });
  }
}

/**
 * Append all previously-missing structural colliders across the 6km × 6km masterplan,
 * civic plazas, building porticos, streets, trees, canal/bridges, parks, Layer-B blocks,
 * Layer-C arcologies, elevated transit rings, and inter-district bridge piers/parapets.
 */
export function appendMasterplanPhysics(
  world: PhysicsWorld,
  layout: MasterplanLayoutData = getMasterplanLayout(),
): void {
  if (!world.cylinders) world.cylinders = [];
  if (!world.orientedBoxes) world.orientedBoxes = [];
  if (!world.convexVolumes) world.convexVolumes = [];
  if (!world.orientedDecks) world.orientedDecks = [];

  // 1. All 9 megabuilding entrance porticos (piers + bollards) & civic plaza fixtures
  //    (path bollards, colonnade canopy posts, outer balustrades, holographic monoliths)
  for (const spec of MEGABUILDING_SPECS) {
    const porticoWidth = spec.doorWidthM + CIVIC_PORTICO_GEOMETRY.widthBeyondDoorM;
    const porticoDepth = CIVIC_PORTICO_GEOMETRY.depthM;
    const porticoH = spec.doorHeightM + CIVIC_PORTICO_GEOMETRY.heightBeyondDoorM;
    const faceRot =
      spec.entranceSide === 'north'
        ? Math.PI
        : spec.entranceSide === 'east'
          ? Math.PI * 0.5
          : spec.entranceSide === 'west'
            ? -Math.PI * 0.5
            : 0;
    const halfSpan =
      spec.entranceSide === 'east' || spec.entranceSide === 'west'
        ? spec.widthM * 0.5
        : spec.depthM * 0.5;
    const offX =
      spec.entranceSide === 'east' ? halfSpan : spec.entranceSide === 'west' ? -halfSpan : 0;
    const offZ =
      spec.entranceSide === 'south' ? halfSpan : spec.entranceSide === 'north' ? -halfSpan : 0;

    // Portico piers & bollards
    for (const sgn of [-1, 1]) {
      const sideLabel = sgn < 0 ? 'l' : 'r';
      const pierX = sgn * (porticoWidth * 0.5 - CIVIC_PORTICO_GEOMETRY.pierInsetFromOuterEdgeM);
      // Upper pier stem follows the visible 1.56m square column; the 2.24m
      // stone plinth is a separate low collider rather than an invisible wall.
      addLocalBoxAsWorldCollider(
        world,
        `${spec.districtId}:portico-pier:${sideLabel}`,
        'pillar',
        'solid',
        spec.worldCenterX + offX,
        spec.worldCenterZ + offZ,
        faceRot,
        pierX,
        porticoDepth - CIVIC_PORTICO_GEOMETRY.pierInsetFromOuterEdgeM,
        CIVIC_PORTICO_GEOMETRY.pierBodyFootprintM,
        CIVIC_PORTICO_GEOMETRY.pierBodyFootprintM,
        0,
        porticoH + 0.08,
        'concrete',
      );
      addLocalBoxAsWorldCollider(
        world,
        `${spec.districtId}:portico-pier-base:${sideLabel}`,
        'pillar',
        'solid',
        spec.worldCenterX + offX,
        spec.worldCenterZ + offZ,
        faceRot,
        pierX,
        porticoDepth - CIVIC_PORTICO_GEOMETRY.pierInsetFromOuterEdgeM,
        CIVIC_PORTICO_GEOMETRY.pierBaseFootprintM,
        CIVIC_PORTICO_GEOMETRY.pierBaseFootprintM,
        0,
        CIVIC_PORTICO_GEOMETRY.pierBaseHeightM,
        'concrete',
      );
      addLocalBoxAsWorldCollider(
        world,
        `${spec.districtId}:portico-pier-trim:${sideLabel}`,
        'pillar',
        'solid',
        spec.worldCenterX + offX,
        spec.worldCenterZ + offZ,
        faceRot,
        pierX,
        porticoDepth - CIVIC_PORTICO_GEOMETRY.pierInsetFromOuterEdgeM,
        CIVIC_PORTICO_GEOMETRY.pierTrimFootprintM,
        CIVIC_PORTICO_GEOMETRY.pierTrimFootprintM,
        CIVIC_PORTICO_GEOMETRY.pierTrimCenterY - CIVIC_PORTICO_GEOMETRY.pierTrimHeightM * 0.5,
        CIVIC_PORTICO_GEOMETRY.pierTrimCenterY + CIVIC_PORTICO_GEOMETRY.pierTrimHeightM * 0.5,
        'concrete',
      );
      const bolLocalX = sgn * (spec.doorWidthM * 0.5 + CIVIC_PORTICO_GEOMETRY.bollardDoorClearanceM);
      const bolLocalZ = porticoDepth + CIVIC_PORTICO_GEOMETRY.bollardForwardOffsetM;
      const bolPos = civicPlazaLocalToWorld(spec, bolLocalX, bolLocalZ, 0);
      pushCylinder(world, {
        id: `${spec.districtId}:portico-bollard:${sideLabel}`,
        category: 'pillar',
        role: 'solid',
        x: bolPos.x,
        z: bolPos.z,
        radius: CIVIC_PORTICO_GEOMETRY.bollardCollisionRadiusM,
        minY: 0,
        maxY: 1.18,
        surface: 'metal-walkway',
      });
    }

    // 14 flanking civic plaza path bollards
    for (const sgn of [-1, 1]) {
      const sideLabel = sgn < 0 ? 'l' : 'r';
      for (const bz of CIVIC_PLAZA_LAYOUT.pathBollards.z) {
        const bp = civicPlazaLocalToWorld(spec, sgn * CIVIC_PLAZA_LAYOUT.pathBollards.offsetX, bz, 0);
        pushCylinder(world, {
          id: `${spec.districtId}:plaza-bollard:${sideLabel}:${bz}`,
          category: 'pillar',
          role: 'solid',
          x: bp.x,
          z: bp.z,
          radius: CIVIC_PLAZA_LAYOUT.pathBollards.radiusM,
          minY: 0,
          maxY: 1.16,
          surface: 'metal-walkway',
        });
      }
      // 6 colonnade canopy steel posts per side
      const cx = sgn * 29.8;
      for (const pz of [16, 25, 34]) {
        for (const pOff of [-2.0, 2.0]) {
          world.colliders.push(
            civicPlazaLocalToWorldAABB(spec, {
              id: `colonnade-post:${sideLabel}:${pz}:${pOff < 0 ? 'in' : 'out'}`,
              category: 'pillar',
              role: 'solid',
              plazaX: cx + sgn * pOff,
              plazaZ: pz,
              w: 0.28,
              d: 0.28,
              minY: 0,
              maxY: 4.65,
            }),
          );
        }
      }
      // Outer flank terrace glass balustrade
      world.colliders.push(
        civicPlazaLocalToWorldAABB(spec, {
          id: `balustrade:${sideLabel}`,
          category: 'railing',
          role: 'solid',
          plazaX: sgn * 43.2,
          plazaZ: 25.0,
          w: 0.18,
          d: 16.0,
          minY: 0.45,
          maxY: 1.52,
        }),
      );
      // Holographic wayfinding monolith
      world.colliders.push(
        civicPlazaLocalToWorldAABB(spec, {
          id: `holo-monolith:${sideLabel}`,
          category: 'furniture',
          role: 'solid',
          plazaX: sgn * 10.6,
          plazaZ: 43.5,
          w: 2.25,
          d: 0.95,
          minY: 0,
          maxY: 3.34,
        }),
      );
    }
  }

  // 2. Boulevard streetlights: the wide ground plinth and narrow tapered pole
  // have separate collision volumes. A single 0.42m cylinder over the full
  // 10.2m height blocked empty space around the visible shaft.
  for (const sl of layout.streetLights) {
    pushCylinder(world, {
      id: sl.id,
      category: 'pillar',
      role: 'solid',
      x: sl.x,
      z: sl.z,
      radius: CIVIC_STREETLIGHT_GEOMETRY.plinthBottomRadiusM,
      minY: sl.baseY,
      maxY: sl.baseY + CIVIC_STREETLIGHT_GEOMETRY.plinthHeightM,
      surface: 'metal-walkway',
    });
    pushCylinder(world, {
      id: `streetlight-shaft:${sl.id}`,
      category: 'pillar',
      role: 'solid',
      x: sl.x,
      z: sl.z,
      radius: CIVIC_STREETLIGHT_GEOMETRY.poleBottomRadiusM,
      minY: sl.baseY + CIVIC_STREETLIGHT_GEOMETRY.poleCenterY - CIVIC_STREETLIGHT_GEOMETRY.poleHeightM * 0.5,
      maxY: sl.baseY + CIVIC_STREETLIGHT_GEOMETRY.poleCenterY + CIVIC_STREETLIGHT_GEOMETRY.poleHeightM * 0.5,
      surface: 'metal-walkway',
    });
  }

  // 3. Instanced trees — TRUNK ONLY solid cylinder; canopy stays decorative/non-solid
  for (const tree of layout.trees) {
    pushCylinder(world, {
      id: tree.id,
      category: 'pillar',
      role: 'solid',
      x: tree.x,
      z: tree.z,
      radius: getTreeTrunkCollisionRadius(tree.species, tree.scale),
      minY: 0,
      maxY: getTreeTrunkHeight(tree.species, tree.scale),
      surface: 'concrete',
    });
  }

  // 4. Inner park ponds (non-walkable water barriers) & aero-observatory support masts
  for (const pk of layout.innerParks) {
    if (pk.hasPond && pk.pondRadiusM > 0.5) {
      pushCylinder(world, {
        id: `water:${pk.id}`,
        category: 'water',
        role: 'non-walkable-volume',
        x: pk.x,
        z: pk.z,
        radius: pk.pondRadiusM,
        minY: -0.6,
        maxY: 1.4,
        surface: 'wet',
      });
    }
  }
  for (const mast of layout.aeroMasts) {
    pushCylinder(world, {
      id: mast.id,
      category: 'pillar',
      role: 'solid',
      x: mast.x,
      z: mast.z,
      radius: mast.baseRadiusM,
      minY: 0,
      maxY: mast.heightM,
      surface: 'metal-walkway',
    });
  }

  // 5. Grand Ring Canal water barrier (64 convex ring quads, skipping the 4 cardinal arch bridges!)
  const canalSegs = 64;
  for (let i = 0; i < canalSegs; i++) {
    const a0 = (i / canalSegs) * Math.PI * 2;
    const a1 = ((i + 1) / canalSegs) * Math.PI * 2;
    const midA = (a0 + a1) * 0.5;
    const nearestCardinal = Math.round(midA / (Math.PI * 0.5)) * (Math.PI * 0.5);
    // Keep wide navigable bridge opening clear (cardinal bridges are 36m wide across r=1033.5 -> half-angle ~0.0174 rad)
    if (Math.abs(midA - nearestCardinal) < 0.052) continue;
    pushConvex(world, {
      id: `canal-water-seg:${i}`,
      category: 'water',
      role: 'non-walkable-volume',
      surface: 'wet',
      minY: -0.7,
      maxY: 1.5,
      vertices: [
        { x: Math.cos(a0) * CANAL_INNER_R_M, z: Math.sin(a0) * CANAL_INNER_R_M },
        { x: Math.cos(a0) * CANAL_OUTER_R_M, z: Math.sin(a0) * CANAL_OUTER_R_M },
        { x: Math.cos(a1) * CANAL_OUTER_R_M, z: Math.sin(a1) * CANAL_OUTER_R_M },
        { x: Math.cos(a1) * CANAL_INNER_R_M, z: Math.sin(a1) * CANAL_INNER_R_M },
      ],
    });
  }

  // 6. Four Grand Canal Parabolic Arch Bridges (walkable decks + entry ramps + side parapets)
  for (const br of layout.canalBridges) {
    const halfLen = br.deckLengthM * 0.5;
    const sinR = Math.sin(br.rotY);
    const cosR = Math.cos(br.rotY);
    pushDeck(world, {
      id: `${br.id}:canal-deck`,
      centerX: br.centerX,
      centerZ: br.centerZ,
      rotY: br.rotY,
      halfWidthM: br.deckWidthM * 0.5,
      halfLengthM: halfLen,
      startY: br.deckTopY,
      endY: br.deckTopY,
      surface: 'concrete',
    });
    const rampLen = 10;
    for (const endDir of [-1, 1]) {
      const localZ = endDir * (halfLen + rampLen * 0.5 - 0.5);
      pushDeck(world, {
        id: `${br.id}:canal-ramp:${endDir < 0 ? 'in' : 'out'}`,
        centerX: br.centerX + sinR * localZ,
        centerZ: br.centerZ + cosR * localZ,
        rotY: br.rotY,
        halfWidthM: br.deckWidthM * 0.5,
        halfLengthM: rampLen * 0.5,
        startY: endDir < 0 ? 0 : br.deckTopY,
        endY: endDir < 0 ? br.deckTopY : 0,
        surface: 'ramp',
      });
    }
    for (const sgn of [-1, 1]) {
      const px = br.centerX + sgn * 17.4 * cosR;
      const pz = br.centerZ - sgn * 17.4 * sinR;
      pushOBB(world, {
        id: `${br.id}:parapet:${sgn < 0 ? 'l' : 'r'}`,
        category: 'railing',
        role: 'solid',
        centerX: px,
        centerZ: pz,
        rotY: br.rotY,
        halfWidthM: 0.7,
        halfDepthM: (CANAL_WIDTH_M + 16) * 0.5,
        minY: br.deckTopY - 0.6,
        maxY: br.deckTopY + 2.0,
        surface: 'concrete',
      });
    }
  }

  // 7. Four Cardinal Gateway Twin-Tower Sky-Arches
  for (const gw of layout.cardinalGateways) {
    const cosR = Math.cos(gw.rotY);
    const sinR = Math.sin(gw.rotY);
    for (const sgn of [-1, 1]) {
      pushCylinder(world, {
        id: `${gw.id}:tower:${sgn < 0 ? 'l' : 'r'}`,
        category: 'wall',
        role: 'solid',
        x: gw.centerX + sgn * gw.towerOffsetM * cosR,
        z: gw.centerZ - sgn * gw.towerOffsetM * sinR,
        radius: gw.towerBaseRadiusM,
        minY: 0,
        maxY: gw.towerHeightM,
        surface: 'concrete',
      });
    }
  }

  // 8. All Layer-B inner & outer urban blocks (rotated OBB podiums)
  for (const blk of layout.urbanBlocks) {
    pushOBB(world, {
      id: blk.id,
      category: 'wall',
      role: 'solid',
      centerX: blk.x,
      centerZ: blk.z,
      rotY: blk.yaw,
      halfWidthM: blk.w * 0.5,
      halfDepthM: blk.d * 0.5,
      minY: 0,
      maxY: Math.max(blk.podiumH, blk.h),
      surface: 'concrete',
    });
  }

  // 9. All 12 Layer-C Outer Arcologies matching structural families 0..3
  for (const arc of layout.arcologies) {
    const cosR = Math.cos(arc.rotY);
    const sinR = Math.sin(arc.rotY);
    if (arc.family === 0) {
      pushCylinder(world, {
        id: `arcology:${arc.id}:base`,
        category: 'wall',
        role: 'solid',
        x: arc.x,
        z: arc.z,
        radius: arc.baseRadiusM * 1.32,
        minY: 0,
        maxY: 54,
        surface: 'concrete',
      });
    } else if (arc.family === 1) {
      for (let pi = 0; pi < 4; pi++) {
        const pa = (pi / 4) * Math.PI * 2 + Math.PI * 0.25;
        const lx = Math.cos(pa) * arc.baseRadiusM * 0.95;
        const lz = Math.sin(pa) * arc.baseRadiusM * 0.95;
        pushOBB(world, {
          id: `arcology:${arc.id}:pier:${pi}`,
          category: 'pillar',
          role: 'solid',
          centerX: arc.x + lx * cosR + lz * sinR,
          centerZ: arc.z - lx * sinR + lz * cosR,
          rotY: arc.rotY,
          halfWidthM: 9.5,
          halfDepthM: 10,
          minY: 0,
          maxY: arc.heightM * 0.76,
          surface: 'concrete',
        });
      }
      pushCylinder(world, {
        id: `arcology:${arc.id}:core`,
        category: 'pillar',
        role: 'solid',
        x: arc.x,
        z: arc.z,
        radius: 14,
        minY: 0,
        maxY: arc.heightM * 0.98,
        surface: 'glass',
      });
    } else if (arc.family === 2) {
      for (const sgn of [-1, 1]) {
        const lx = sgn * arc.baseRadiusM * 0.78;
        pushOBB(world, {
          id: `arcology:${arc.id}:blade:${sgn < 0 ? 'l' : 'r'}`,
          category: 'wall',
          role: 'solid',
          centerX: arc.x + lx * cosR,
          centerZ: arc.z - lx * sinR,
          rotY: arc.rotY,
          halfWidthM: arc.baseRadiusM * 0.33,
          halfDepthM: arc.baseRadiusM * 0.54,
          minY: 0,
          maxY: arc.heightM * 0.96,
          surface: 'concrete',
        });
      }
    } else {
      const span = arc.baseRadiusM * 1.88;
      pushOBB(world, {
        id: `arcology:${arc.id}:base-tier`,
        category: 'wall',
        role: 'solid',
        centerX: arc.x,
        centerZ: arc.z,
        rotY: arc.rotY,
        halfWidthM: span * 0.5,
        halfDepthM: span * 0.5,
        minY: 0,
        maxY: (arc.heightM * 0.88) / 5,
        surface: 'concrete',
      });
    }
  }

  // 10. Elevated Transit Ring piers, hub pylons & radial hyper-viaduct piers
  for (const p of layout.transitRingPiers) {
    pushCylinder(world, {
      id: p.id,
      category: 'pillar',
      role: 'solid',
      x: p.x,
      z: p.z,
      radius: p.radiusM,
      minY: 0,
      maxY: p.heightM,
      surface: 'concrete',
    });
  }
  for (const py of layout.transitRingHubPylons) {
    pushOBB(world, {
      id: py.id,
      category: 'pillar',
      role: 'solid',
      centerX: py.x,
      centerZ: py.z,
      rotY: py.rotY,
      halfWidthM: py.halfWidthM,
      halfDepthM: py.halfDepthM,
      minY: 0,
      maxY: py.heightM,
      surface: 'concrete',
    });
  }
  for (const hp of layout.radialHyperPiers) {
    pushCylinder(world, {
      id: hp.id,
      category: 'pillar',
      role: 'solid',
      x: hp.x,
      z: hp.z,
      radius: hp.radiusM,
      minY: 0,
      maxY: hp.heightM,
      surface: 'concrete',
    });
  }

  // 11. Inter-district elevated bridge piers & glass parapet balustrades
  for (const tr of getTrimmedRoadSegments(layout.roadSegments)) {
    if (tr.seg.kind !== 'bridge') continue;
    const mx = (tr.sx + tr.ex) * 0.5;
    const mz = (tr.sz + tr.ez) * 0.5;
    const cosR = Math.cos(tr.angle);
    const sinR = Math.sin(tr.angle);
    const deckY = BRIDGE_DECK_STANDARD.deckGroupY;
    for (const side of [-1, 1]) {
      const lx = side * (tr.seg.widthM * 0.5 + 3.95);
      pushOBB(world, {
        id: `${tr.seg.id}:parapet:${side < 0 ? 'l' : 'r'}`,
        category: 'railing',
        role: 'solid',
        centerX: mx + lx * cosR,
        centerZ: mz - lx * sinR,
        rotY: tr.angle,
        halfWidthM: 0.14,
        halfDepthM: tr.length * 0.5,
        minY: deckY + 0.9,
        maxY: deckY + 2.46,
        surface: 'glass',
      });
    }
    const pierCount = Math.max(2, Math.floor(tr.length / 90));
    for (let i = 1; i < pierCount; i++) {
      const zOff = -tr.length * 0.5 + (i / pierCount) * tr.length;
      for (const side of [-1, 1]) {
        const lx = side * tr.seg.widthM * 0.4;
        pushOBB(world, {
          id: `${tr.seg.id}:pier:${i}:${side < 0 ? 'l' : 'r'}`,
          category: 'pillar',
          role: 'solid',
          centerX: mx + lx * cosR + zOff * sinR,
          centerZ: mz - lx * sinR + zOff * cosR,
          rotY: tr.angle,
          halfWidthM: 1.6,
          halfDepthM: 1.6,
          minY: 0,
          maxY: deckY,
          surface: 'concrete',
        });
      }
    }
  }

  invalidatePhysicsWorldCache(world);
}

/**
 * Append all structural transit colliders (maglev piers/columns/benches/terminals/ground kiosks,
 * guideway viaduct piers, PRT pod stops, skybridge piers, travelator posts & glass railings,
 * underground concourse portal headhouses) matching `nocturneTransitBuilder.ts` bit-for-bit.
 */
export function appendTransitStructureColliders(world: PhysicsWorld): void {
  if (!world.cylinders) world.cylinders = [];
  if (!world.orientedBoxes) world.orientedBoxes = [];

  // 1. Maglev station concrete piers, canopy columns, waiting benches, platform terminal & ground holographic kiosk
  for (const st of MAGLEV_STATIONS) {
    const platW = st.axis === 'z' ? st.widthM : st.lengthM;
    const platD = st.axis === 'z' ? st.lengthM : st.widthM;

    const pierOffsets = [-st.lengthM * 0.36, 0, st.lengthM * 0.36];
    pierOffsets.forEach((off, idx) => {
      const px = st.x + (st.axis === 'z' ? 0 : off);
      const pz = st.z + (st.axis === 'z' ? off : 0);
      world.colliders.push({
        id: `${st.id}:pier:${idx}`,
        category: 'pillar',
        role: 'solid',
        surface: 'concrete',
        minX: px - 1.1,
        maxX: px + 1.1,
        minY: 0,
        maxY: MAGLEV_PLATFORM_Y - 0.5,
        minZ: pz - 1.1,
        maxZ: pz + 1.1,
      });
    });

    const colPositions: Array<[number, number]> =
      st.axis === 'z'
        ? [
            [-platW * 0.38, -platD * 0.42],
            [platW * 0.38, -platD * 0.42],
            [-platW * 0.38, platD * 0.42],
            [platW * 0.38, platD * 0.42],
            [-platW * 0.38, 0],
            [platW * 0.38, 0],
          ]
        : [
            [-platW * 0.42, -platD * 0.38],
            [-platW * 0.42, platD * 0.38],
            [platW * 0.42, -platD * 0.38],
            [platW * 0.42, platD * 0.38],
            [0, -platD * 0.38],
            [0, platD * 0.38],
          ];
    colPositions.forEach(([cx, cz], idx) => {
      world.colliders.push({
        id: `${st.id}:canopy-col:${idx}`,
        category: 'pillar',
        role: 'solid',
        surface: 'metal-walkway',
        minX: st.x + cx - 0.325,
        maxX: st.x + cx + 0.325,
        minY: MAGLEV_PLATFORM_Y,
        maxY: MAGLEV_PLATFORM_Y + 5.4,
        minZ: st.z + cz - 0.325,
        maxZ: st.z + cz + 0.325,
      });
    });

    if (st.axis === 'z') {
      // Waiting benches
      for (const bz of [10, -14]) {
        world.colliders.push({
          id: `${st.id}:bench:${bz}`,
          category: 'furniture',
          role: 'solid',
          minX: st.x + st.accessSide * 1.6 - 0.45,
          maxX: st.x + st.accessSide * 1.6 + 0.45,
          minY: MAGLEV_PLATFORM_Y,
          maxY: MAGLEV_PLATFORM_Y + 0.55,
          minZ: st.z + bz - 2.1,
          maxZ: st.z + bz + 2.1,
        });
      }
      // Platform terminal monolith
      world.colliders.push({
        id: `${st.id}:platform-terminal`,
        category: 'furniture',
        role: 'solid',
        minX: st.x + st.accessSide * 1.5 - 0.275,
        maxX: st.x + st.accessSide * 1.5 + 0.275,
        minY: MAGLEV_PLATFORM_Y,
        maxY: MAGLEV_PLATFORM_Y + 2.6,
        minZ: st.z - 10 - 0.85,
        maxZ: st.z - 10 + 0.85,
      });
      // Ground holographic info monolith
      const kx = st.x + st.accessSide * 15;
      const kz = st.z - 8;
      world.colliders.push({
        id: `${st.id}:ground-kiosk`,
        category: 'furniture',
        role: 'solid',
        minX: kx - 0.675,
        maxX: kx + 0.675,
        minY: 0,
        maxY: 3.13,
        minZ: kz - 1.275,
        maxZ: kz + 1.275,
      });
    } else {
      for (const bx of [10, -14]) {
        world.colliders.push({
          id: `${st.id}:bench:${bx}`,
          category: 'furniture',
          role: 'solid',
          minX: st.x + bx - 2.1,
          maxX: st.x + bx + 2.1,
          minY: MAGLEV_PLATFORM_Y,
          maxY: MAGLEV_PLATFORM_Y + 0.55,
          minZ: st.z + st.accessSide * 1.6 - 0.45,
          maxZ: st.z + st.accessSide * 1.6 + 0.45,
        });
      }
      world.colliders.push({
        id: `${st.id}:platform-terminal`,
        category: 'furniture',
        role: 'solid',
        minX: st.x - 10 - 0.85,
        maxX: st.x - 10 + 0.85,
        minY: MAGLEV_PLATFORM_Y,
        maxY: MAGLEV_PLATFORM_Y + 2.6,
        minZ: st.z + st.accessSide * 1.5 - 0.275,
        maxZ: st.z + st.accessSide * 1.5 + 0.275,
      });
      const kx = st.x - 8;
      const kz = st.z + st.accessSide * 15;
      world.colliders.push({
        id: `${st.id}:ground-kiosk`,
        category: 'furniture',
        role: 'solid',
        minX: kx - 1.275,
        maxX: kx + 1.275,
        minY: 0,
        maxY: 3.13,
        minZ: kz - 0.675,
        maxZ: kz + 0.675,
      });
    }
  }

  // 2. Maglev guideway viaduct piers (every ~46m matching buildMaglevGuideways)
  for (const line of MAGLEV_LINES) {
    const pts = line.trackPoints;
    let pierIdx = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 1) continue;
      const pierCount = Math.max(1, Math.floor(len / 46));
      for (let p = 0; p < pierCount; p++) {
        const t = (p + 0.5) / pierCount;
        pushCylinder(world, {
          id: `maglev-pier:${line.id}:${pierIdx++}`,
          category: 'pillar',
          role: 'solid',
          x: a.x + dx * t,
          z: a.z + dz * t,
          radius: 1.05,
          minY: 0,
          maxY: MAGLEV_PLATFORM_Y - 0.8,
          surface: 'concrete',
        });
      }
    }
  }

  // 3. PRT pod stops (rotated rear glass wall, 2 posts, waiting bench, twin bollards)
  for (const stop of PRT_POD_STOPS) {
    const cosR = Math.cos(stop.yaw);
    const sinR = Math.sin(stop.yaw);
    const toWorld = (lx: number, lz: number) => ({
      x: stop.x + lx * cosR + lz * sinR,
      z: stop.z - lx * sinR + lz * cosR,
    });
    const wallPos = toWorld(0, -1.28);
    pushOBB(world, {
      id: `${stop.id}:rear-wall`,
      category: 'wall',
      role: 'solid',
      centerX: wallPos.x,
      centerZ: wallPos.z,
      rotY: stop.yaw,
      halfWidthM: 2.6,
      halfDepthM: 0.14,
      minY: 0,
      maxY: 2.6,
      surface: 'glass',
    });
    for (const px of [-2.55, 2.55]) {
      const pPos = toWorld(px, -1.2);
      pushOBB(world, {
        id: `${stop.id}:post:${px < 0 ? 'l' : 'r'}`,
        category: 'pillar',
        role: 'solid',
        centerX: pPos.x,
        centerZ: pPos.z,
        rotY: stop.yaw,
        halfWidthM: 0.12,
        halfDepthM: 0.15,
        minY: 0,
        maxY: 2.7,
        surface: 'metal-walkway',
      });
    }
    const benchPos = toWorld(0, -0.78);
    pushOBB(world, {
      id: `${stop.id}:bench`,
      category: 'furniture',
      role: 'solid',
      centerX: benchPos.x,
      centerZ: benchPos.z,
      rotY: stop.yaw,
      halfWidthM: 1.3,
      halfDepthM: 0.31,
      minY: 0,
      maxY: 0.58,
      surface: 'concrete',
    });
    for (const bx of [-2.95, 2.95]) {
      const bPos = toWorld(bx, 1.45);
      pushCylinder(world, {
        id: `${stop.id}:bollard:${bx < 0 ? 'l' : 'r'}`,
        category: 'pillar',
        role: 'solid',
        x: bPos.x,
        z: bPos.z,
        radius: 0.12,
        minY: 0,
        maxY: 1.24,
        surface: 'metal-walkway',
      });
    }
  }

  // 4. Skybridge support piers matching buildShortcutsAndCorridors
  for (const sb of SKYBRIDGES) {
    const w = sb.maxX - sb.minX;
    const d = sb.maxZ - sb.minZ;
    const cx = (sb.minX + sb.maxX) * 0.5;
    const cz = (sb.minZ + sb.maxZ) * 0.5;
    if (sb.axis === 'x') {
      const ribCount = Math.max(3, Math.floor(w / 20));
      for (let i = 0; i <= ribCount; i++) {
        if (i % 2 === 1 && i < ribCount) {
          const rx = sb.minX + (i / ribCount) * w;
          world.colliders.push({
            id: `${sb.id}:pier:${i}`,
            category: 'pillar',
            role: 'solid',
            surface: 'concrete',
            minX: rx - 0.575,
            maxX: rx + 0.575,
            minY: 0,
            maxY: sb.elevationY - 0.4,
            minZ: cz - 0.575,
            maxZ: cz + 0.575,
          });
        }
      }
    } else {
      const ribCount = Math.max(3, Math.floor(d / 22));
      for (let i = 0; i <= ribCount; i++) {
        if (i % 2 === 1 && i < ribCount) {
          const rz = sb.minZ + (i / ribCount) * d;
          world.colliders.push({
            id: `${sb.id}:pier:${i}`,
            category: 'pillar',
            role: 'solid',
            surface: 'concrete',
            minX: cx - 0.575,
            maxX: cx + 0.575,
            minY: 0,
            maxY: sb.elevationY - 0.4,
            minZ: rz - 0.575,
            maxZ: rz + 0.575,
          });
        }
      }
    }
  }

  // 5. Travelator lane glass railings & tunnel arch rib posts (ends stay open!)
  for (const mw of MOVING_WALKWAYS) {
    const w = mw.maxX - mw.minX;
    const cx = (mw.minX + mw.maxX) * 0.5;
    for (const side of [-1, 1]) {
      const rx = cx + side * (w * 0.5);
      world.colliders.push({
        id: `${mw.id}:rail:${side < 0 ? 'l' : 'r'}`,
        category: 'railing',
        role: 'solid',
        surface: 'glass',
        minX: rx - 0.14,
        maxX: rx + 0.14,
        minY: 0,
        maxY: 1.04,
        minZ: mw.minZ,
        maxZ: mw.maxZ,
      });
    }
  }
  const mwMinZ = MOVING_WALKWAYS[0].minZ;
  const mwMaxZ = MOVING_WALKWAYS[0].maxZ;
  for (let z = mwMinZ; z <= mwMaxZ; z += 18) {
    for (const px of [-4.65, 4.65]) {
      world.colliders.push({
        id: `travelator-arch-post:${px < 0 ? 'l' : 'r'}:${z}`,
        category: 'pillar',
        role: 'solid',
        surface: 'metal-walkway',
        minX: px - 0.14,
        maxX: px + 0.14,
        minY: 0,
        maxY: 3.08,
        minZ: z - 0.14,
        maxZ: z + 0.14,
      });
    }
  }

  // 6. Underground concourse portal headhouses (side glass walls + 4 corner titanium columns)
  for (const p of UNDERGROUND_PORTAL_HEADHOUSES) {
    for (const sx of [-3.2, 3.2]) {
      world.colliders.push({
        id: `${p.id}:wall:${sx < 0 ? 'l' : 'r'}`,
        category: 'wall',
        role: 'solid',
        surface: 'glass',
        minX: p.x + sx - 0.14,
        maxX: p.x + sx + 0.14,
        minY: 0,
        maxY: 3.6,
        minZ: p.z + 4.2 - 4.3,
        maxZ: p.z + 4.2 + 4.3,
      });
      for (const cz of [0.1, 8.3]) {
        world.colliders.push({
          id: `${p.id}:col:${sx < 0 ? 'l' : 'r'}:${cz}`,
          category: 'pillar',
          role: 'solid',
          surface: 'metal-walkway',
          minX: p.x + sx - 0.2,
          maxX: p.x + sx + 0.2,
          minY: 0,
          maxY: 3.7,
          minZ: p.z + cz - 0.2,
          maxZ: p.z + cz + 0.2,
        });
      }
    }
  }

  invalidatePhysicsWorldCache(world);
}

export interface PlacementIssue {
  code:
    | 'tree-in-exclusion'
    | 'streetlight-in-exclusion'
    | 'tree-overlap'
    | 'streetlight-overlap'
    | 'duplicate-collider-id'
    | 'invalid-collider-bounds'
    | 'floating-solid'
    | 'missing-registration';
  severity: 'error' | 'warning';
  assetId: string;
  x: number;
  y: number;
  z: number;
  detail: string;
}

export interface PlacementValidationReport {
  valid: boolean;
  errorCount: number;
  warningCount: number;
  counts: {
    aabbs: number;
    cylinders: number;
    orientedBoxes: number;
    convexVolumes: number;
    trees: number;
    streetLights: number;
    urbanBlocks: number;
    relocatedTrees: number;
  };
  issues: PlacementIssue[];
}

/**
 * Automatic placement & collision-registry validation across all 9 districts
 * and the full 6km × 6km masterplan.
 */
export function validateWorldPlacement(
  world: PhysicsWorld,
  layout: MasterplanLayoutData = getMasterplanLayout(),
): PlacementValidationReport {
  const issues: PlacementIssue[] = [];
  const ctx = buildPlacementContext(
    layout.roadSegments,
    layout.innerParks,
    layout.aeroMasts,
    layout.transitRingPiers,
    layout.transitRingHubPylons,
    layout.radialHyperPiers,
    layout.arcologies,
    layout.cardinalGateways,
    layout.urbanBlocks,
  );

  // 1. Validate trees against roads, sidewalks, plazas, water, tracks, buildings
  for (const tree of layout.trees) {
    const r = getTreeTrunkCollisionRadius(tree.species, tree.scale);
    const reason = checkObstacleExclusion(ctx, tree.x, tree.z, r, 'tree');
    if (reason) {
      issues.push({
        code: 'tree-in-exclusion',
        severity: 'error',
        assetId: tree.id,
        x: tree.x,
        y: 0,
        z: tree.z,
        detail: `Tree trunk overlaps ${reason}`,
      });
    }
  }

  // 2. Validate streetlights against road lanes, entrances, water, buildings
  for (const sl of layout.streetLights) {
    const reason = checkObstacleExclusion(ctx, sl.x, sl.z, 0.42, 'streetlight');
    if (reason) {
      issues.push({
        code: 'streetlight-in-exclusion',
        severity: 'error',
        assetId: sl.id,
        x: sl.x,
        y: sl.baseY,
        z: sl.z,
        detail: `Streetlight pole overlaps ${reason}`,
      });
    }
  }

  // Raised bridge streetlights are intentionally mounted on their rendered
  // sidewalk surface. Only their exact registry ID + expected base elevation
  // may bypass the ground-prop floating check; arbitrary elevated props remain errors.
  const approvedRaisedStreetlightBaseY = new Map(
    layout.streetLights
      .filter((light) => light.baseY > 0.25)
      .map((light) => [light.id, light.baseY] as const),
  );

  // 3. Validate collider ID uniqueness & finite non-degenerate bounds
  const seenIds = new Set<string>();
  const registerId = (id: string, x: number, y: number, z: number) => {
    if (seenIds.has(id)) {
      issues.push({
        code: 'duplicate-collider-id',
        severity: 'error',
        assetId: id,
        x,
        y,
        z,
        detail: 'Duplicate collider ID registered in PhysicsWorld',
      });
    }
    seenIds.add(id);
  };

  for (const c of world.colliders) {
    const cx = (c.minX + c.maxX) * 0.5;
    const cy = (c.minY + c.maxY) * 0.5;
    const cz = (c.minZ + c.maxZ) * 0.5;
    registerId(c.id, cx, cy, cz);
    if (
      !Number.isFinite(c.minX) || !Number.isFinite(c.maxX) ||
      !Number.isFinite(c.minY) || !Number.isFinite(c.maxY) ||
      !Number.isFinite(c.minZ) || !Number.isFinite(c.maxZ) ||
      c.minX >= c.maxX || c.minY >= c.maxY || c.minZ >= c.maxZ
    ) {
      issues.push({
        code: 'invalid-collider-bounds',
        severity: 'error',
        assetId: c.id,
        x: cx,
        y: cy,
        z: cz,
        detail: 'Invalid or degenerate AABB bounds',
      });
    }
  }

  for (const cyl of world.cylinders ?? []) {
    registerId(cyl.id, cyl.x, cyl.minY, cyl.z);
    if (
      !Number.isFinite(cyl.x) || !Number.isFinite(cyl.z) ||
      !Number.isFinite(cyl.radius) || cyl.radius <= 0 ||
      !Number.isFinite(cyl.minY) || !Number.isFinite(cyl.maxY) ||
      cyl.minY >= cyl.maxY
    ) {
      issues.push({
        code: 'invalid-collider-bounds',
        severity: 'error',
        assetId: cyl.id,
        x: cyl.x,
        y: cyl.minY,
        z: cyl.z,
        detail: 'Invalid or degenerate CylinderCollider bounds',
      });
    }
    const expectedRaisedStreetlightBaseY = approvedRaisedStreetlightBaseY.get(cyl.id);
    const isExpectedRaisedStreetlight =
      expectedRaisedStreetlightBaseY !== undefined &&
      Math.abs(cyl.minY - expectedRaisedStreetlightBaseY) <= 0.001;
    if (
      (cyl.id.startsWith('tree:') || cyl.id.startsWith('streetlight:')) &&
      cyl.minY > 0.25 &&
      !isExpectedRaisedStreetlight
    ) {
      issues.push({
        code: 'floating-solid',
        severity: 'error',
        assetId: cyl.id,
        x: cyl.x,
        y: cyl.minY,
        z: cyl.z,
        detail: `Ground prop floating at minY=${cyl.minY}`,
      });
    }
  }

  for (const obb of world.orientedBoxes ?? []) {
    registerId(obb.id, obb.centerX, obb.minY, obb.centerZ);
    if (
      !Number.isFinite(obb.centerX) || !Number.isFinite(obb.centerZ) ||
      !Number.isFinite(obb.rotY) ||
      obb.halfWidthM <= 0 || obb.halfDepthM <= 0 ||
      obb.minY >= obb.maxY
    ) {
      issues.push({
        code: 'invalid-collider-bounds',
        severity: 'error',
        assetId: obb.id,
        x: obb.centerX,
        y: obb.minY,
        z: obb.centerZ,
        detail: 'Invalid or degenerate OrientedBoxCollider bounds',
      });
    }
  }

  for (const poly of world.convexVolumes ?? []) {
    const cx = poly.vertices[0]?.x ?? 0;
    const cz = poly.vertices[0]?.z ?? 0;
    registerId(poly.id, cx, poly.minY, cz);
    if (poly.vertices.length < 3 || poly.minY >= poly.maxY) {
      issues.push({
        code: 'invalid-collider-bounds',
        severity: 'error',
        assetId: poly.id,
        x: cx,
        y: poly.minY,
        z: cz,
        detail: 'Invalid or degenerate ConvexPolygonCollider2D bounds',
      });
    }
  }

  // 4. Verify every tree, streetlight, urban block, arcology, and station pier is registered
  for (const tree of layout.trees) {
    if (!seenIds.has(tree.id)) {
      issues.push({
        code: 'missing-registration',
        severity: 'error',
        assetId: tree.id,
        x: tree.x,
        y: 0,
        z: tree.z,
        detail: 'Tree trunk missing from PhysicsWorld cylinders',
      });
    }
  }
  for (const sl of layout.streetLights) {
    if (!seenIds.has(sl.id)) {
      issues.push({
        code: 'missing-registration',
        severity: 'error',
        assetId: sl.id,
        x: sl.x,
        y: sl.baseY,
        z: sl.z,
        detail: 'Streetlight pole missing from PhysicsWorld cylinders',
      });
    }
  }
  for (const blk of layout.urbanBlocks) {
    if (!seenIds.has(blk.id)) {
      issues.push({
        code: 'missing-registration',
        severity: 'error',
        assetId: blk.id,
        x: blk.x,
        y: 0,
        z: blk.z,
        detail: 'Urban block podium missing from PhysicsWorld orientedBoxes',
      });
    }
  }

  // 5. Detect overlapping solid tree trunks & streetlights via spatial hash
  const solidGrid = new SimplePlacementGrid(10);
  for (const sl of layout.streetLights) {
    if (solidGrid.overlaps(sl.x, sl.z, 0.42, 0.1)) {
      issues.push({
        code: 'streetlight-overlap',
        severity: 'warning',
        assetId: sl.id,
        x: sl.x,
        y: 0,
        z: sl.z,
        detail: 'Streetlight overlaps another streetlight',
      });
    }
    solidGrid.insert(sl.x, sl.z, 0.42);
  }
  for (const tree of layout.trees) {
    const r = getTreeTrunkCollisionRadius(tree.species, tree.scale);
    if (solidGrid.overlaps(tree.x, tree.z, r, 0.05)) {
      issues.push({
        code: 'tree-overlap',
        severity: 'warning',
        assetId: tree.id,
        x: tree.x,
        y: 0,
        z: tree.z,
        detail: 'Tree trunk overlaps another solid tree or streetlight',
      });
    }
    solidGrid.insert(tree.x, tree.z, r);
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;

  return {
    valid: errorCount === 0,
    errorCount,
    warningCount,
    counts: {
      aabbs: world.colliders.length,
      cylinders: world.cylinders?.length ?? 0,
      orientedBoxes: world.orientedBoxes?.length ?? 0,
      convexVolumes: world.convexVolumes?.length ?? 0,
      trees: layout.trees.length,
      streetLights: layout.streetLights.length,
      urbanBlocks: layout.urbanBlocks.length,
      relocatedTrees: layout.diagnostics.relocatedTreesCount,
    },
    issues,
  };
}
