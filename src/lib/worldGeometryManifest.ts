/**
 * NOCTURNE — Render-to-Physics World Geometry Manifest.
 *
 * Pure TypeScript single source of truth (zero React / Three.js / DOM imports)
 * shared by:
 * - `src/components/world/nocturneMasterplanBuilder.ts` (civic arrival plazas)
 * - `src/components/world/nocturneArchitectureBuilder.ts` (atrium props, cafeteria arch, theatre stage)
 * - `src/lib/nocturneBuildingSpecs.ts` (`buildMasterPhysicsWorld()`)
 *
 * Every collision-relevant custom architectural asset is classified explicitly as:
 * - `'solid'`               — blocks walking & (unless low/transparent) camera boom
 * - `'walkable-support'`    — floor / raised stage / access step surface supporting feet
 * - `'non-walkable-volume'` — environmental barrier (e.g. reflecting pools) that blocks walking
 *                             without acting as a walkable floor or snapping the camera boom
 * - `'decorative'`          — visual-only dressing with zero collision volume
 */

import { COMMUNITY_THEATRE_ENTRANCE_LOCAL, COMMUNITY_THEATRE_STAGE } from './communityTheatre.ts';
import type { AABBCollider, ColliderCategory } from './nocturnePhysics.ts';

export type GeometrySurfaceRole =
  | 'solid'
  | 'walkable-support'
  | 'non-walkable-volume'
  | 'decorative';

export type FacadeOrientation = 'north' | 'south' | 'east' | 'west';

export interface FacadeSpanSegment {
  centerOffsetM: number;
  spanM: number;
}

/** Split a facade trim/spandrel into two grounded wings around a real doorway. */
export function splitFacadeSpanAroundOpening(
  facadeSpanM: number,
  openingWidthM: number,
  edgeOverhangM = 0.9,
): FacadeSpanSegment[] {
  if (
    !Number.isFinite(facadeSpanM) ||
    !Number.isFinite(openingWidthM) ||
    !Number.isFinite(edgeOverhangM) ||
    facadeSpanM <= 0 ||
    openingWidthM <= 0 ||
    edgeOverhangM < 0
  ) {
    return [];
  }
  const totalSpan = facadeSpanM + edgeOverhangM * 2;
  const openingSpan = Math.min(totalSpan, openingWidthM + edgeOverhangM * 2);
  const wingSpan = (totalSpan - openingSpan) * 0.5;
  if (wingSpan < 0.2) return [];
  const centerOffset = openingSpan * 0.5 + wingSpan * 0.5;
  return [
    { centerOffsetM: -centerOffset, spanM: wingSpan },
    { centerOffsetM: centerOffset, spanM: wingSpan },
  ];
}

export interface LocalXZBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface BuildingEntranceCorridorInput {
  widthM: number;
  depthM: number;
  atriumWidthM: number;
  atriumDepthM: number;
  doorWidthM: number;
  entranceSide: FacadeOrientation;
  /** Extra shoulder width beyond each side of the clear door opening. */
  lateralClearanceM?: number;
  /** Small reach beyond the atrium edge so a front partition cannot cap the route. */
  atriumReachM?: number;
  /** How far the public approach corridor continues beyond the outer facade. */
  exteriorApproachM?: number;
}

/**
 * Ground-floor approach volume from the public facade to the open atrium.
 * This is intentionally facade-oriented: north/south doors travel on Z;
 * east/west doors travel on X. Geometry generators use it to reject blocking
 * partitions, signs and furniture before they become visible assets.
 */
export function getBuildingEntranceCorridorBounds(
  input: BuildingEntranceCorridorInput,
): LocalXZBounds {
  const lateral = Number.isFinite(input.lateralClearanceM)
    ? Math.max(0, input.lateralClearanceM ?? 0.55)
    : 0.55;
  const reach = Number.isFinite(input.atriumReachM)
    ? Math.max(0, input.atriumReachM ?? 0.65)
    : 0.65;
  const exteriorApproach = Number.isFinite(input.exteriorApproachM)
    ? Math.max(0.5, input.exteriorApproachM ?? 0.5)
    : 0.5;
  const halfDoor = Math.max(0.5, input.doorWidthM * 0.5 + lateral);
  const atriumHalfX = input.atriumWidthM * 0.5 + 2.4;
  const atriumHalfZ = input.atriumDepthM * 0.5 + 2.4;
  const halfW = input.widthM * 0.5;
  const halfD = input.depthM * 0.5;

  switch (input.entranceSide) {
    case 'north':
      return {
        minX: -halfDoor,
        maxX: halfDoor,
        minZ: -halfD - exteriorApproach,
        maxZ: -atriumHalfZ + reach,
      };
    case 'south':
      return {
        minX: -halfDoor,
        maxX: halfDoor,
        minZ: atriumHalfZ - reach,
        maxZ: halfD + exteriorApproach,
      };
    case 'west':
      return {
        minX: -halfW - exteriorApproach,
        maxX: -atriumHalfX + reach,
        minZ: -halfDoor,
        maxZ: halfDoor,
      };
    case 'east':
      return {
        minX: atriumHalfX - reach,
        maxX: halfW + exteriorApproach,
        minZ: -halfDoor,
        maxZ: halfDoor,
      };
  }
}

/**
 * Choose the far-side wall position for atrium pinboards.
 *
 * North/south entrances move boards to the opposite end of the atrium.
 * East/west entrances keep the board footprint outside the central door
 * approach lane. The returned center accounts for the full timber frame.
 */
export function getAtriumSideWallPinboardCenterZ(input: {
  entranceSide: FacadeOrientation;
  atriumDepthM: number;
  doorWidthM: number;
  pinboardWidthM?: number;
  clearanceM?: number;
}): number {
  const halfDepth = Number.isFinite(input.atriumDepthM)
    ? Math.max(0, input.atriumDepthM * 0.5)
    : 0;
  const boardWidth = Number.isFinite(input.pinboardWidthM)
    ? Math.max(0.5, input.pinboardWidthM ?? 4.84)
    : 4.84;
  const clearance = Number.isFinite(input.clearanceM)
    ? Math.max(0.35, input.clearanceM ?? 0.8)
    : 0.8;
  const halfDoorCorridor = Math.max(
    0.5,
    (Number.isFinite(input.doorWidthM) ? input.doorWidthM : 8.4) * 0.5 + 0.55,
  );
  const maximumCenterOffset = Math.max(0, halfDepth - boardWidth * 0.5 - clearance);
  const doorLaneClearance = input.entranceSide === 'east' || input.entranceSide === 'west'
    ? halfDoorCorridor + boardWidth * 0.5 + clearance
    : 0;
  const desiredOffset = Math.max(halfDepth * 0.72, doorLaneClearance);
  const centerOffset = Math.min(maximumCenterOffset, desiredOffset);
  return input.entranceSide === 'north' ? centerOffset : -centerOffset;
}

/** True only when two horizontal footprints overlap by positive area. */
export function intersectsLocalXZBounds(a: LocalXZBounds, b: LocalXZBounds): boolean {
  return (
    a.minX < b.maxX - 1e-6 &&
    a.maxX > b.minX + 1e-6 &&
    a.minZ < b.maxZ - 1e-6 &&
    a.maxZ > b.minZ + 1e-6
  );
}

export interface PlazaHostSpec {
  districtId: string;
  worldCenterX: number;
  worldCenterZ: number;
  widthM: number;
  depthM: number;
  entranceSide: FacadeOrientation;
}

export interface PlazaLocalBox {
  id: string;
  plazaX: number;
  plazaZ: number;
  w: number;
  d: number;
  minY: number;
  maxY: number;
  category: ColliderCategory;
  role: Exclude<GeometrySurfaceRole, 'decorative'>;
}

export interface LocalGeometryBox {
  id: string;
  x: number;
  z: number;
  w: number;
  d: number;
  minY: number;
  maxY: number;
  category: ColliderCategory;
  role: Exclude<GeometrySurfaceRole, 'decorative'>;
}

/** Map a runtime `ColliderCategory` to its canonical geometric role. */
export function classifyColliderRole(category: ColliderCategory): GeometrySurfaceRole {
  switch (category) {
    case 'floor':
      return 'walkable-support';
    case 'water':
      return 'non-walkable-volume';
    case 'wall':
    case 'ceiling':
    case 'pillar':
    case 'railing':
    case 'furniture':
    case 'door':
    case 'curb':
      return 'solid';
  }
}

/**
 * Canonical portico dimensions shared by the Three.js builder and world physics.
 * Any change here updates both the visible structure and its collision footprint.
 */
export const CIVIC_PORTICO_GEOMETRY = Object.freeze({
  depthM: 9.5,
  widthBeyondDoorM: 10.5,
  heightBeyondDoorM: 3.4,
  pierInsetFromOuterEdgeM: 1.1,
  pierBodyFootprintM: 1.56,
  pierBaseFootprintM: 2.24,
  pierBaseHeightM: 0.52,
  pierTrimFootprintM: 1.88,
  pierTrimHeightM: 0.14,
  pierTrimCenterY: 0.58,
  bollardDoorClearanceM: 2.05,
  bollardForwardOffsetM: 5.6,
  bollardCollisionRadiusM: 0.23,
});

/**
 * Canonical boulevard streetlight dimensions shared by instanced rendering and physics.
 * The plinth and narrow tapered shaft intentionally have separate collision volumes.
 */
export const CIVIC_STREETLIGHT_GEOMETRY = Object.freeze({
  plinthTopRadiusM: 0.28,
  plinthBottomRadiusM: 0.42,
  plinthHeightM: 0.78,
  plinthCenterY: 0.39,
  baseRingRadiusM: 0.32,
  baseRingTubeM: 0.032,
  baseRingCenterY: 0.82,
  poleTopRadiusM: 0.085,
  poleBottomRadiusM: 0.175,
  poleHeightM: 9.6,
  poleCenterY: 5.4,
});

/**
 * Civic and Park bench backrests extend 0.32m above the declared seat height.
 * Keep the collision volume tall enough to cover this visible upper section.
 */
export const BENCH_BACKREST_TOP_EXTENSION_M = 0.32;

/**
 * Shared layout dimensions for ALL 9 megabuilding civic arrival plazas.
 * Central promenade (`|plazaX| < 7.25`) stays strictly unobstructed so every
 * building spawn walks cleanly straight into its automatic portal doors.
 */
export const CIVIC_PLAZA_LAYOUT = Object.freeze({
  apron: Object.freeze({
    extraWidthM: 30,
    depthM: 52,
    heightM: 0.96,
    centerY: -0.38,
    centerZ: 25,
  }),
  promenade: Object.freeze({
    w: 14.5,
    h: 0.16,
    d: 50,
    centerY: 0.14,
    centerZ: 24,
  }),
  pavingJointZ: Object.freeze([8, 14, 20, 26, 32, 38, 44] as const),
  lawnStrips: Object.freeze([
    { id: 'lawn-l', plazaX: -36, plazaZ: 25, w: 16, d: 34, h: 0.14, centerY: 0.08 },
    { id: 'lawn-r', plazaX: 36, plazaZ: 25, w: 16, d: 34, h: 0.14, centerY: 0.08 },
  ] as const),
  pools: Object.freeze([
    {
      id: 'pool-l',
      plazaX: -18,
      plazaZ: 25,
      curbW: 14,
      curbH: 0.34,
      curbD: 24,
      curbCenterY: 0.1,
      waterW: 12.6,
      waterH: 0.16,
      waterD: 22.6,
      waterCenterY: 0.10,
      /** Raised above `groundY + MAX_STEP_HEIGHT_M * 0.55` and promenade edge so walking into water is blocked. */
      barrierMaxY: 0.55,
    },
    {
      id: 'pool-r',
      plazaX: 18,
      plazaZ: 25,
      curbW: 14,
      curbH: 0.34,
      curbD: 24,
      curbCenterY: 0.1,
      waterW: 12.6,
      waterH: 0.16,
      waterD: 22.6,
      waterCenterY: 0.10,
      barrierMaxY: 0.55,
    },
  ] as const),
  planters: Object.freeze([
    { id: 'planter-l-14', plazaX: -33, plazaZ: 14, w: 3.8, d: 3.8, h: 0.68 },
    { id: 'planter-l-36', plazaX: -33, plazaZ: 36, w: 3.8, d: 3.8, h: 0.68 },
    { id: 'planter-r-14', plazaX: 33, plazaZ: 14, w: 3.8, d: 3.8, h: 0.68 },
    { id: 'planter-r-36', plazaX: 33, plazaZ: 36, w: 3.8, d: 3.8, h: 0.68 },
  ] as const),
  benches: Object.freeze([
    { id: 'bench-l-22', plazaX: -10.25, plazaZ: 22, w: 0.9, d: 3.8, h: 0.52 },
    { id: 'bench-l-32', plazaX: -10.25, plazaZ: 32, w: 0.9, d: 3.8, h: 0.52 },
    { id: 'bench-r-22', plazaX: 10.25, plazaZ: 22, w: 0.9, d: 3.8, h: 0.52 },
    { id: 'bench-r-32', plazaX: 10.25, plazaZ: 32, w: 0.9, d: 3.8, h: 0.52 },
  ] as const),
  // Shared row geometry for the rendered and physical plaza path bollards.
  pathBollards: Object.freeze({
    offsetX: 7.85,
    radiusM: 0.14,
    z: [10, 16, 22, 28, 34, 40, 46] as const,
  }),
  // Dedicated pedestrian lanes between the promenade, bollard line, benches and pools.
  // A 0.8 m centre-to-centre offset from bollards leaves room for the full pedestrian body.
  pedestrianLanes: Object.freeze({ laneX: [-8.65, 8.65] as const, startZ: 16, endZ: 44 }),
});

/** Height for water-surface effects, offset slightly above the rendered pool slab. */
export function getCivicPlazaWaterSurfaceY(
  pool: Pick<(typeof CIVIC_PLAZA_LAYOUT.pools)[number], 'waterCenterY' | 'waterH'>,
  clearanceM = 0.015,
): number {
  const clearance = Number.isFinite(clearanceM) ? Math.max(0, clearanceM) : 0.015;
  return pool.waterCenterY + pool.waterH * 0.5 + clearance;
}

/**
 * Minimum road-centreline trim from a district centre so inter-district roads
 * begin beyond the full civic entrance apron, not through its pools or sculpture.
 */
export function getCivicPlazaRoadSetback(
  spec: PlazaHostSpec,
  targetX: number,
  targetZ: number,
  roadHalfWidthM = 0,
  clearanceM = 12,
): number {
  const roadHalfWidth = Number.isFinite(roadHalfWidthM) ? Math.max(0, roadHalfWidthM) : 0;
  const clearance = Number.isFinite(clearanceM) ? Math.max(0, clearanceM) : 12;
  const start = civicPlazaWorldToLocal(spec, spec.worldCenterX, spec.worldCenterZ);
  const target = civicPlazaWorldToLocal(spec, targetX, targetZ);
  const dx = target.plazaX - start.plazaX;
  const dz = target.plazaZ - start.plazaZ;
  const length = Math.hypot(dx, dz);
  if (length < 1e-6) return Math.max(spec.widthM, spec.depthM) * 0.5 + clearance;
  const dirX = dx / length;
  const dirZ = dz / length;

  const rayExit = (
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
  ): number | null => {
    let entry = 0;
    let exit = Number.POSITIVE_INFINITY;
    const slabs: Array<[number, number, number, number]> = [
      [start.plazaX, dirX, minX, maxX],
      [start.plazaZ, dirZ, minZ, maxZ],
    ];
    for (const [origin, direction, min, max] of slabs) {
      if (Math.abs(direction) < 1e-8) {
        if (origin < min || origin > max) return null;
        continue;
      }
      let a = (min - origin) / direction;
      let b = (max - origin) / direction;
      if (a > b) [a, b] = [b, a];
      entry = Math.max(entry, a);
      exit = Math.min(exit, b);
      if (exit < entry) return null;
    }
    return exit >= 0 ? exit : null;
  };

  // East/west entrances rotate the building footprint relative to plaza-local X/Z.
  const swapsXZ = spec.entranceSide === 'east' || spec.entranceSide === 'west';
  const buildingHalfX = (swapsXZ ? spec.depthM : spec.widthM) * 0.5;
  const buildingDepthZ = swapsXZ ? spec.widthM : spec.depthM;
  // Include the complete road + sidewalk corridor envelope, not only its
  // centreline. Civic approaches must remain clear even for wide boulevards.
  const buildingExit = rayExit(
    -buildingHalfX - roadHalfWidth,
    buildingHalfX + roadHalfWidth,
    -buildingDepthZ - roadHalfWidth,
    roadHalfWidth,
  );
  const apron = CIVIC_PLAZA_LAYOUT.apron;
  const apronExit = rayExit(
    -(spec.widthM + apron.extraWidthM) * 0.5 - roadHalfWidth,
    (spec.widthM + apron.extraWidthM) * 0.5 + roadHalfWidth,
    apron.centerZ - apron.depthM * 0.5 - roadHalfWidth,
    apron.centerZ + apron.depthM * 0.5 + roadHalfWidth,
  );

  // Only extend the road when its actual direction intersects the apron. This
  // protects pools/sculptures without deleting short inter-district connections
  // that approach a building from another side.
  return Math.max(buildingExit ?? 0, apronExit ?? 0) + clearance;
}

export interface SpanInterval {
  min: number;
  max: number;
}

/** Clip, sort, and merge overlapping door/approach openings along a wall span. */
export function normalizeSpanOpenings(
  spanMin: number,
  spanMax: number,
  openings: readonly SpanInterval[],
): SpanInterval[] {
  if (!Number.isFinite(spanMin) || !Number.isFinite(spanMax) || spanMax <= spanMin) return [];
  const clipped = openings
    .filter((opening) =>
      Number.isFinite(opening.min) &&
      Number.isFinite(opening.max) &&
      opening.max > opening.min,
    )
    .map((opening) => ({
      min: Math.max(spanMin, Math.min(spanMax, opening.min)),
      max: Math.max(spanMin, Math.min(spanMax, opening.max)),
    }))
    .filter((opening) => opening.max - opening.min > 1e-6)
    .sort((a, b) => a.min - b.min || a.max - b.max);

  const merged: SpanInterval[] = [];
  for (const opening of clipped) {
    const previous = merged[merged.length - 1];
    if (previous && opening.min <= previous.max + 1e-6) {
      previous.max = Math.max(previous.max, opening.max);
    } else {
      merged.push({ ...opening });
    }
  }
  return merged;
}

/** Return the wall sections remaining after one or more doorway/corridor openings. */
export function subtractSpanOpeningsFromSpan(
  spanMin: number,
  spanMax: number,
  openings: readonly SpanInterval[],
  minimumSegmentM = 0.2,
): SpanInterval[] {
  if (!Number.isFinite(minimumSegmentM) || minimumSegmentM < 0) return [];
  const merged = normalizeSpanOpenings(spanMin, spanMax, openings);
  const segments: SpanInterval[] = [];
  let cursor = spanMin;
  for (const opening of merged) {
    if (opening.min - cursor >= minimumSegmentM) {
      segments.push({ min: cursor, max: opening.min });
    }
    cursor = Math.max(cursor, opening.max);
  }
  if (spanMax - cursor >= minimumSegmentM) {
    segments.push({ min: cursor, max: spanMax });
  }
  return segments;
}

/** Compute the plaza group's world origin and Y rotation matching `buildCivicEntrancePlaza()`. */
export function getCivicPlazaFrame(spec: PlazaHostSpec): {
  originX: number;
  originZ: number;
  rotY: number;
  swapsXZ: boolean;
} {
  const hw = spec.widthM * 0.5;
  const hd = spec.depthM * 0.5;
  let offX = 0;
  let offZ = 0;
  let rotY = 0;
  if (spec.entranceSide === 'north') {
    offZ = -hd;
    rotY = Math.PI;
  } else if (spec.entranceSide === 'south') {
    offZ = hd;
    rotY = 0;
  } else if (spec.entranceSide === 'east') {
    offX = hw;
    rotY = Math.PI * 0.5;
  } else {
    offX = -hw;
    rotY = -Math.PI * 0.5;
  }
  return {
    originX: spec.worldCenterX + offX,
    originZ: spec.worldCenterZ + offZ,
    rotY,
    swapsXZ: spec.entranceSide === 'east' || spec.entranceSide === 'west',
  };
}

/**
 * Transform plaza-local coordinates `(plazaX, plazaZ, y)` to world space using the
 * exact Three.js right-handed Y-up rotation convention (`applyAxisAngle(+Y, rotY)`).
 */
export function civicPlazaLocalToWorld(
  spec: PlazaHostSpec,
  plazaX: number,
  plazaZ: number,
  y = 0,
): { x: number; y: number; z: number } {
  const { originX, originZ, rotY } = getCivicPlazaFrame(spec);
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  // Three.js Y-up rotation: x' = x*cos + z*sin, z' = -x*sin + z*cos
  return {
    x: originX + plazaX * cos + plazaZ * sin,
    y,
    z: originZ - plazaX * sin + plazaZ * cos,
  };
}

/** Inverse transform from world `(worldX, worldZ)` back to plaza-local `(plazaX, plazaZ)`. */
export function civicPlazaWorldToLocal(
  spec: PlazaHostSpec,
  worldX: number,
  worldZ: number,
): { plazaX: number; plazaZ: number } {
  const { originX, originZ, rotY } = getCivicPlazaFrame(spec);
  const dx = worldX - originX;
  const dz = worldZ - originZ;
  const cos = Math.cos(-rotY);
  const sin = Math.sin(-rotY);
  return {
    plazaX: dx * cos + dz * sin,
    plazaZ: -dx * sin + dz * cos,
  };
}

/** Transform an axis-aligned plaza-local box into an exact world-space `AABBCollider`. */
export function civicPlazaLocalToWorldAABB(
  spec: PlazaHostSpec,
  box: PlazaLocalBox,
): AABBCollider {
  const frame = getCivicPlazaFrame(spec);
  const center = civicPlazaLocalToWorld(spec, box.plazaX, box.plazaZ, 0);
  const halfWorldX = (frame.swapsXZ ? box.d : box.w) * 0.5;
  const halfWorldZ = (frame.swapsXZ ? box.w : box.d) * 0.5;
  return {
    id: `${spec.districtId}:plaza:${box.id}`,
    category: box.category,
    minX: center.x - halfWorldX,
    maxX: center.x + halfWorldX,
    minY: box.minY,
    maxY: box.maxY,
    minZ: center.z - halfWorldZ,
    maxZ: center.z + halfWorldZ,
  };
}

/** Enumerate all collision-relevant civic entrance plaza features (pools, planters, benches). */
export function getCivicPlazaLocalBoxes(): PlazaLocalBox[] {
  const out: PlazaLocalBox[] = [];
  for (const pool of CIVIC_PLAZA_LAYOUT.pools) {
    out.push({
      id: pool.id,
      plazaX: pool.plazaX,
      plazaZ: pool.plazaZ,
      w: pool.curbW,
      d: pool.curbD,
      minY: 0,
      maxY: pool.barrierMaxY,
      category: 'water',
      role: 'non-walkable-volume',
    });
  }
  for (const planter of CIVIC_PLAZA_LAYOUT.planters) {
    out.push({
      id: planter.id,
      plazaX: planter.plazaX,
      plazaZ: planter.plazaZ,
      w: planter.w,
      d: planter.d,
      minY: 0,
      maxY: planter.h,
      category: 'furniture',
      role: 'solid',
    });
  }
  for (const bench of CIVIC_PLAZA_LAYOUT.benches) {
    out.push({
      id: bench.id,
      plazaX: bench.plazaX,
      plazaZ: bench.plazaZ,
      w: bench.w,
      d: bench.d,
      minY: 0,
      maxY: bench.h + BENCH_BACKREST_TOP_EXTENSION_M,
      category: 'furniture',
      role: 'solid',
    });
  }
  return out;
}

export interface AtriumFixtureGeometrySpec {
  wayfindingColumn: {
    id: string;
    x: number;
    z: number;
    baseW: number;
    baseH: number;
    baseD: number;
    shaftW: number;
    shaftH: number;
    shaftD: number;
    capW: number;
    capH: number;
    capD: number;
    totalH: number;
  };
  planters: readonly {
    id: string;
    x: number;
    z: number;
    scale: number;
    /** Bronze rim footprint used for both visual top lip and solid collision clearance. */
    rimW: number;
    rimD: number;
    baseH: number;
  }[];
}

/** Shared geometry & collider dimensions for custom ground-atrium architectural fixtures. */
export function getAtriumFixtureSpecs(
  districtId: string,
  atriumWidthM: number,
  atriumDepthM: number,
): AtriumFixtureGeometrySpec {
  const aHalfW = atriumWidthM * 0.5;
  const aHalfD = atriumDepthM * 0.5;
  const rawPlanters = [
    { suffix: 'sw', x: -aHalfW + 2.0, z: aHalfD - 2.0, scale: 1.0 },
    { suffix: 'se', x: aHalfW - 2.0, z: aHalfD - 2.0, scale: 1.0 },
    { suffix: 'ne', x: aHalfW - 2.0, z: -aHalfD + 2.0, scale: 0.92 },
  ];
  return {
    wayfindingColumn: {
      id: `${districtId}:atrium:wayfinder-col`,
      // Keep the directory marker tucked into the atrium corner instead of
      // projecting into the clear circulation path.
      x: -aHalfW + 0.95,
      z: -aHalfD + 0.95,
      baseW: 0.72,
      baseH: 0.28,
      baseD: 0.72,
      shaftW: 0.48,
      shaftH: 3.2,
      shaftD: 0.48,
      capW: 0.62,
      capH: 0.16,
      capD: 0.62,
      totalH: 3.64,
    },
    planters: rawPlanters.map((p) => ({
      id: `${districtId}:atrium:planter-${p.suffix}`,
      x: p.x,
      z: p.z,
      scale: p.scale,
      rimW: 1.58 * p.scale,
      rimD: 1.58 * p.scale,
      baseH: 0.7 * p.scale,
    })),
  };
}

/** Convert atrium custom fixture specs into building-local collider definitions. */
export function getAtriumFixtureLocalBoxes(
  districtId: string,
  atriumWidthM: number,
  atriumDepthM: number,
): LocalGeometryBox[] {
  const fx = getAtriumFixtureSpecs(districtId, atriumWidthM, atriumDepthM);
  const col = fx.wayfindingColumn;
  return [
    {
      id: col.id,
      x: col.x,
      z: col.z,
      w: col.baseW,
      d: col.baseD,
      minY: 0,
      maxY: col.totalH,
      category: 'pillar',
      role: 'solid',
    },
    ...fx.planters.map((p): LocalGeometryBox => ({
      id: p.id,
      x: p.x,
      z: p.z,
      w: p.rimW,
      d: p.rimD,
      minY: 0,
      maxY: p.baseH,
      category: 'furniture',
      role: 'solid',
    })),
  ];
}

export const DRAFTWORK_CAFETERIA_ARCH = Object.freeze({
  x: 12.6,
  postZ: Object.freeze([5.95, 8.85] as const),
  baseW: 0.52,
  baseH: 0.34,
  baseD: 0.52,
  postW: 0.34,
  postH: 3.2,
  postD: 0.34,
  lintelW: 0.38,
  lintelH: 0.34,
  lintelD: 3.45,
  lintelCenterY: 3.58,
  totalH: 3.81,
  centerZ: 7.4,
});

export function getCafeteriaArchwayLocalBoxes(): LocalGeometryBox[] {
  return DRAFTWORK_CAFETERIA_ARCH.postZ.map((az, idx): LocalGeometryBox => ({
    id: `commons:cafeteria:arch-post-${idx === 0 ? 'n' : 's'}`,
    x: DRAFTWORK_CAFETERIA_ARCH.x,
    z: az,
    w: DRAFTWORK_CAFETERIA_ARCH.baseW,
    d: DRAFTWORK_CAFETERIA_ARCH.baseD,
    minY: 0,
    maxY: DRAFTWORK_CAFETERIA_ARCH.totalH,
    category: 'pillar',
    role: 'solid',
  }));
}

export const COMMUNITY_THEATRE_GEOMETRY = Object.freeze({
  entrance: Object.freeze({
    x: COMMUNITY_THEATRE_ENTRANCE_LOCAL.x,
    z: COMMUNITY_THEATRE_ENTRANCE_LOCAL.z,
    widthM: COMMUNITY_THEATRE_ENTRANCE_LOCAL.widthM,
    heightM: COMMUNITY_THEATRE_ENTRANCE_LOCAL.heightM,
    postBaseW: 0.58,
    postBaseH: 0.4,
    postBaseD: 0.58,
    postW: 0.42,
    bollardOffsetX: 0.85,
    bollardOffsetZ: 0.55,
    bollardDia: 0.16,
    bollardH: 0.92,
    bollardCapH: 0.16,
  }),
  stage: Object.freeze({
    x: COMMUNITY_THEATRE_STAGE.x,
    z: COMMUNITY_THEATRE_STAGE.z,
    w: COMMUNITY_THEATRE_STAGE.w,
    d: COMMUNITY_THEATRE_STAGE.d,
    h: COMMUNITY_THEATRE_STAGE.h,
    stepW: 2.1,
    stepD: 0.55,
    stepH: COMMUNITY_THEATRE_STAGE.h * 0.5,
    stepInsetX: 1.35,
    stepCenterZ: COMMUNITY_THEATRE_STAGE.z - COMMUNITY_THEATRE_STAGE.d * 0.5 - 0.28,
    prosceniumHalfSpan: COMMUNITY_THEATRE_STAGE.prosceniumHalfSpan,
    prosceniumZ: COMMUNITY_THEATRE_STAGE.z - 2.05,
    prosceniumColW: 0.44,
    prosceniumBaseW: 0.52,
    prosceniumBeamY: 4.66,
    bannerY: 4.14,
  }),
});

/** Building-local colliders & walkable surfaces for the Commons Community Theatre. */
export function getCommunityTheatreLocalBoxes(): LocalGeometryBox[] {
  const ent = COMMUNITY_THEATRE_GEOMETRY.entrance;
  const st = COMMUNITY_THEATRE_GEOMETRY.stage;
  const halfEnt = ent.widthM * 0.5;
  const boxes: LocalGeometryBox[] = [
    // Raised presentation stage deck (walkable elevated floor surface)
    {
      id: 'commons:theatre:stage-deck',
      x: st.x,
      z: st.z,
      w: st.w,
      d: st.d,
      minY: 0,
      maxY: st.h,
      category: 'floor',
      role: 'walkable-support',
    },
  ];

  for (const side of [-1, 1] as const) {
    const label = side < 0 ? 'w' : 'e';
    const entPostX = ent.x + side * halfEnt;
    // Entrance archway piers
    boxes.push({
      id: `commons:theatre:arch-post-${label}`,
      x: entPostX,
      z: ent.z,
      w: ent.postBaseW,
      d: ent.postBaseD,
      minY: 0,
      maxY: ent.heightM + 0.46,
      category: 'pillar',
      role: 'solid',
    });
    // Entrance stanchion bollards
    boxes.push({
      id: `commons:theatre:bollard-${label}`,
      x: entPostX + side * ent.bollardOffsetX,
      z: ent.z + ent.bollardOffsetZ,
      w: ent.bollardDia + 0.08,
      d: ent.bollardDia + 0.08,
      minY: 0,
      maxY: ent.bollardH + ent.bollardCapH * 0.5,
      category: 'pillar',
      role: 'solid',
    });
    // Side stage access steps (half stage height = 0.28 m <= MAX_STEP_HEIGHT_M = 0.42 m)
    boxes.push({
      id: `commons:theatre:stage-step-${label}`,
      x: st.x + side * (st.w * 0.5 - st.stepInsetX),
      z: st.stepCenterZ,
      w: st.stepW,
      d: st.stepD,
      minY: 0,
      maxY: st.stepH,
      category: 'floor',
      role: 'walkable-support',
    });
    // Proscenium support columns seated on top of stage deck
    boxes.push({
      id: `commons:theatre:proscenium-col-${label}`,
      x: st.x + side * st.prosceniumHalfSpan,
      z: st.prosceniumZ,
      w: st.prosceniumBaseW,
      d: st.prosceniumBaseW,
      minY: st.h,
      maxY: st.prosceniumBeamY,
      category: 'pillar',
      role: 'solid',
    });
  }

  return boxes;
}

export interface RenderPhysicsAssetMapping {
  assetKey: string;
  sourceBuilder: 'nocturneMasterplanBuilder.ts' | 'nocturneArchitectureBuilder.ts' | 'nocturneArchitectureKit.ts';
  role: GeometrySurfaceRole;
  colliderCategory: ColliderCategory | null;
  colliderIdPattern: string;
  notes: string;
}

/**
 * Explicit reconciliation matrix tying every custom rendered architectural asset
 * to its physics representation (or marking it intentionally decorative).
 */
export const RENDER_PHYSICS_ASSET_MANIFEST: readonly RenderPhysicsAssetMapping[] = Object.freeze([
  {
    assetKey: 'plaza-reflecting-pools',
    sourceBuilder: 'nocturneMasterplanBuilder.ts',
    role: 'non-walkable-volume',
    colliderCategory: 'water',
    colliderIdPattern: '{districtId}:plaza:pool-{l|r}',
    notes: 'Twin reflecting pools on all 9 civic plazas block walking without snapping camera boom.',
  },
  {
    assetKey: 'plaza-granite-planters',
    sourceBuilder: 'nocturneMasterplanBuilder.ts',
    role: 'solid',
    colliderCategory: 'furniture',
    colliderIdPattern: '{districtId}:plaza:planter-{l|r}-{14|36}',
    notes: 'Four granite tree planters per civic plaza.',
  },
  {
    assetKey: 'plaza-timber-benches',
    sourceBuilder: 'nocturneMasterplanBuilder.ts',
    role: 'solid',
    colliderCategory: 'furniture',
    colliderIdPattern: '{districtId}:plaza:bench-{l|r}-{22|32}',
    notes: 'Four timber promenade benches per civic plaza.',
  },
  {
    assetKey: 'draftwork-park-furniture',
    sourceBuilder: 'nocturneMasterplanBuilder.ts',
    role: 'solid',
    colliderCategory: 'furniture',
    colliderIdPattern: 'commons:park:*',
    notes: 'Poolside benches, lawn tables, garden planters, lanterns, and wayfinder.',
  },
  {
    assetKey: 'plaza-apron-promenade-lawn-ripples-canopies',
    sourceBuilder: 'nocturneMasterplanBuilder.ts',
    role: 'decorative',
    colliderCategory: null,
    colliderIdPattern: 'none',
    notes: 'Flush ground paving, joint inlays, lawn strips, water ripple rings, and elevated tree crowns.',
  },
  {
    assetKey: 'atrium-wayfinding-column',
    sourceBuilder: 'nocturneArchitectureBuilder.ts',
    role: 'solid',
    colliderCategory: 'pillar',
    colliderIdPattern: '{districtId}:atrium:wayfinder-col',
    notes: 'NW ground-atrium timber/travertine wayfinding column.',
  },
  {
    assetKey: 'atrium-indoor-planters',
    sourceBuilder: 'nocturneArchitectureBuilder.ts',
    role: 'solid',
    colliderCategory: 'furniture',
    colliderIdPattern: '{districtId}:atrium:planter-{sw|se|ne}',
    notes: 'Three corner indoor planters in every megabuilding ground atrium.',
  },
  {
    assetKey: 'cafeteria-archway-posts',
    sourceBuilder: 'nocturneArchitectureBuilder.ts',
    role: 'solid',
    colliderCategory: 'pillar',
    colliderIdPattern: 'commons:cafeteria:arch-post-{n|s}',
    notes: 'Twin East arrival posts framing Draftwork Cafeteria entrance.',
  },
  {
    assetKey: 'cafeteria-furniture',
    sourceBuilder: 'nocturneArchitectureBuilder.ts',
    role: 'solid',
    colliderCategory: 'furniture',
    colliderIdPattern: 'commons:cafeteria:*',
    notes: 'Espresso counter, welcome kiosk, 4 gathering tables, benches, and chairs.',
  },
  {
    assetKey: 'theatre-entrance-arch-and-bollards',
    sourceBuilder: 'nocturneArchitectureBuilder.ts',
    role: 'solid',
    colliderCategory: 'pillar',
    colliderIdPattern: 'commons:theatre:{arch-post|bollard}-{w|e}',
    notes: 'Entrance piers and stanchion bollards flanking auditorium doorway.',
  },
  {
    assetKey: 'theatre-stage-deck',
    sourceBuilder: 'nocturneArchitectureBuilder.ts',
    role: 'walkable-support',
    colliderCategory: 'floor',
    colliderIdPattern: 'commons:theatre:stage-deck',
    notes: 'Elevated 0.56 m presentation stage floor.',
  },
  {
    assetKey: 'theatre-stage-access-steps',
    sourceBuilder: 'nocturneArchitectureBuilder.ts',
    role: 'walkable-support',
    colliderCategory: 'floor',
    colliderIdPattern: 'commons:theatre:stage-step-{w|e}',
    notes: 'Two 0.28 m side access steps connecting auditorium floor (0 m) to stage (0.56 m).',
  },
  {
    assetKey: 'theatre-proscenium-columns',
    sourceBuilder: 'nocturneArchitectureBuilder.ts',
    role: 'solid',
    colliderCategory: 'pillar',
    colliderIdPattern: 'commons:theatre:proscenium-col-{w|e}',
    notes: 'Twin vertical proscenium piers resting on top of the 0.56 m stage.',
  },
  {
    assetKey: 'theatre-podium',
    sourceBuilder: 'nocturneArchitectureKit.ts',
    role: 'solid',
    colliderCategory: 'furniture',
    colliderIdPattern: 'cm-events-pavilion:ws',
    notes: 'Speaker podium seated flush at baseY = stage height (0.56 m).',
  },
  {
    assetKey: 'theatre-beam-banner-runner-pendants',
    sourceBuilder: 'nocturneArchitectureBuilder.ts',
    role: 'decorative',
    colliderCategory: null,
    colliderIdPattern: 'none',
    notes: 'Overhead proscenium header/banner, floor runner carpet, woven rugs, pinboards, and pendant lights.',
  },
  {
    assetKey: 'building-structural-shell-slabs-railings',
    sourceBuilder: 'nocturneArchitectureBuilder.ts',
    role: 'solid',
    colliderCategory: 'wall',
    colliderIdPattern: '{districtId}:{ext|slab|rail|col|el}:*',
    notes: 'Structural walls/partitions/columns/railings (solid), floor slabs (walkable-support), main portal door.',
  },
]);

export interface ColliderValidationResult {
  valid: boolean;
  duplicateIds: string[];
  invalidBoundIds: string[];
  totalColliders: number;
}

/** Validate collider registry integrity: unique IDs and finite positive bounds. */
export function validatePhysicsWorldColliders(
  colliders: readonly AABBCollider[],
): ColliderValidationResult {
  const seen = new Set<string>();
  const duplicateIds: string[] = [];
  const invalidBoundIds: string[] = [];

  for (const c of colliders) {
    if (!c.id || seen.has(c.id)) {
      duplicateIds.push(c.id || '<empty>');
    } else {
      seen.add(c.id);
    }
    const vals = [c.minX, c.maxX, c.minY, c.maxY, c.minZ, c.maxZ];
    const ok =
      vals.every(Number.isFinite) &&
      c.minX < c.maxX &&
      c.minY < c.maxY &&
      c.minZ < c.maxZ;
    if (!ok) {
      invalidBoundIds.push(c.id);
    }
  }

  return {
    valid: duplicateIds.length === 0 && invalidBoundIds.length === 0,
    duplicateIds,
    invalidBoundIds,
    totalColliders: colliders.length,
  };
}

/**
 * Shared architectural & structural construction standard for all 9 Nocturne
 * megabuildings and elevated civic bridges.
 *
 * Pure data specification reconciling rendered Three.js geometry, material
 * roles, lighting preset defaults, LOD tiers, and physics colliders.
 */
export const NOCTURNE_BUILDING_STANDARD = Object.freeze({
  coordinateConvention: Object.freeze({
    handedness: 'right-handed' as const,
    upAxis: 'Y' as const,
    metersPerUnit: 1,
    groundDatumY: 0,
    originStrategy: 'building-footprint-center-at-ground-y0' as const,
  }),
  envelope: Object.freeze({
    wallThicknessM: 1.6,
    slabThicknessM: 0.48,
    floorHeightMinM: 5.0,
    floorHeightStandardM: 5.2,
    floorHeightMaxM: 5.6,
    partitionThicknessMinM: 0.34,
    partitionThicknessMaxM: 0.38,
  }),
  openings: Object.freeze({
    portalDoorWidthM: 8.4,
    portalDoorHeightM: 4.6,
    windowBandClearRatioMin: 0.42,
    windowBandClearRatioMax: 0.68,
    windowSillHeightM: 0.95,
  }),
  railings: Object.freeze({
    heightM: 1.1,
    colliderThicknessM: 0.24,
    glassThicknessRatio: 0.45,
    handrailHeightM: 0.1,
    handrailThicknessRatio: 0.8,
    handrailMinThicknessM: 0.14,
  }),
  interior: Object.freeze({
    corridors: Object.freeze({
      mainPublicMinM: 3.6,
      secondaryMinM: 2.4,
      roomAisleMinM: 1.5,
      turningClearanceM: 1.8,
    }),
    partitions: Object.freeze({
      standardThicknessM: 0.36,
      thicknessMinM: 0.34,
      thicknessMaxM: 0.38,
      junctionOverlapM: 0.03,
    }),
    pillars: Object.freeze({
      minRouteClearanceM: 0.6,
      atriumCornerFootprintM: 0.64,
      atriumCornerInsetFromClearEdgeM: 0.26,
      atriumCornerShaftWidthM: 0.42,
      atriumCornerBaseHeightM: 0.34,
      atriumCornerCapWidthM: 0.56,
      atriumCornerCapHeightM: 0.22,
    }),
    boardsAndSignage: Object.freeze({
      wallRevealM: 0.012,
      roomPortalSignThicknessM: 0.12,
      roomPortalSignHeightM: 0.92,
      roomPortalSignCenterOffsetY: 3.72,
      roomPortalSignPlaneOffsetM: 0.065,
      minMountBottomY: 0.4,
      maxCeilingMarginM: 0.25,
    }),
    verticalClearance: Object.freeze({
      minHeadroomM: 2.4,
      portalClearHeightM: 3.25,
      elevatorDoorHeightM: 2.45,
      elevatorShaftOffsetFromAtriumM: 2.6,
      elevatorShaftWidthM: 4.4,
      elevatorShaftDepthM: 4.4,
      elevatorLobbyMinDepthM: 2.4,
      stairClearWidthMinM: 3.6,
    }),
  }),
  materialsAndLighting: Object.freeze({
    colorTextureSpace: 'srgb' as const,
    dataTextureSpace: 'linear' as const,
    emissiveTextureSpace: 'srgb' as const,
    defaultTimeOfDayPreset: 'day' as const,
    maxAnisotropyCap: 8,
    perDistrictInkEdgeBudget: 46,
    transitInkEdgeBudget: 96,
  }),
  collision: Object.freeze({
    surfaceRoles: ['solid', 'walkable-support', 'non-walkable-volume', 'decorative'] as const,
    requirePositiveFiniteBounds: true,
    requireUniqueColliderIds: true,
  }),
  lod: Object.freeze({
    levels: ['lod0', 'lod1', 'lod2', 'lod3'] as const,
    // Distance thresholds match NocturneWorldStreamer profiles (desktop balanced/high reference)
    interiorLoadRequiresProximityOrEnter: true,
    mobileUsesLightweightTier: true,
  }),
});

export interface AtriumCornerColumnSpec {
  idSuffix: 'nw' | 'ne' | 'sw' | 'se';
  x: number;
  z: number;
  footprintM: number;
  shaftWidthM: number;
  baseHeightM: number;
  capWidthM: number;
  capHeightM: number;
}

/**
 * Single source of truth for the four structural atrium-edge columns shared by
 * physics colliders (`nocturneBuildingSpecs.ts`) and rendered meshes
 * (`nocturneArchitectureBuilder.ts`).
 */
export function getAtriumCornerColumnSpecs(
  atriumWidthM: number,
  atriumDepthM: number,
): AtriumCornerColumnSpec[] {
  const {
    atriumCornerFootprintM,
    atriumCornerInsetFromClearEdgeM,
    atriumCornerShaftWidthM,
    atriumCornerBaseHeightM,
    atriumCornerCapWidthM,
    atriumCornerCapHeightM,
  } = NOCTURNE_BUILDING_STANDARD.interior.pillars;
  const atriumClearHalfW = atriumWidthM * 0.5 + 2.4;
  const atriumClearHalfD = atriumDepthM * 0.5 + 2.4;
  const cx = atriumClearHalfW - atriumCornerFootprintM * 0.5 - atriumCornerInsetFromClearEdgeM;
  const cz = atriumClearHalfD - atriumCornerFootprintM * 0.5 - atriumCornerInsetFromClearEdgeM;
  const specs: AtriumCornerColumnSpec[] = [];
  for (const sx of [-1, 1] as const) {
    for (const sz of [-1, 1] as const) {
      specs.push({
        idSuffix: `${sz < 0 ? 'n' : 's'}${sx < 0 ? 'w' : 'e'}` as 'nw' | 'ne' | 'sw' | 'se',
        x: sx * cx,
        z: sz * cz,
        footprintM: atriumCornerFootprintM,
        shaftWidthM: atriumCornerShaftWidthM,
        baseHeightM: atriumCornerBaseHeightM,
        capWidthM: atriumCornerCapWidthM,
        capHeightM: atriumCornerCapHeightM,
      });
    }
  }
  return specs;
}

/**
 * Shared ceiling datum for any building floor: underside of the slab above, or
 * underside of the structural roof slab on the top floor.
 */
export function getFloorCeilingElevationY(
  floors: ReadonlyArray<{ elevationY: number; slabThicknessM: number }>,
  floorIndex: number,
  shellHeightM: number,
): number {
  const nextFloor = floors[floorIndex + 1];
  return nextFloor ? nextFloor.elevationY - nextFloor.slabThicknessM : shellHeightM;
}

/** Single source of truth for elevated road bridge deck and sloped ramp alignment. */
export const BRIDGE_DECK_STANDARD = Object.freeze({
  deckGroupY: 6.0,
  deckThicknessM: 1.8,
  deckTopY: 6.9,
  sidewalkWidthM: 4.2,
  sidewalkThicknessM: 0.42,
  sidewalkCenterY: 0.92,
  sidewalkCenterOffsetM: 2.1,
  sidewalkOuterExtensionM: 4.2,
  // Keep the bridge luminaire behind the outer sidewalk rail with safe
  // clearance from both the pedestrian centreline and parapet collider.
  streetlightOffsetFromRoadEdgeM: 2.95,
  medianStripeHeightM: 0.08,
  medianStripeLocalY: 0.94,
  rampLengthM: 28,
  rampThicknessM: 0.9,
  rampOverlapM: 1.5,
});

/**
 * Compute bridge approach ramp local transform inside a roadGroup centered at
 * `y = BRIDGE_DECK_STANDARD.deckGroupY`.
 *
 * Guarantees the ramp TOP surface runs from exactly `worldY = 0.00m` at the
 * ground end to `worldY = BRIDGE_DECK_STANDARD.deckTopY` (6.90m) at the deck end.
 */
/** World-space top of the rendered raised bridge sidewalk. */
export function getBridgeSidewalkTopY(): number {
  return (
    BRIDGE_DECK_STANDARD.deckGroupY +
    BRIDGE_DECK_STANDARD.sidewalkCenterY +
    BRIDGE_DECK_STANDARD.sidewalkThicknessM * 0.5
  );
}

export function computeBridgeRampTransform(
  bridgeLengthM: number,
  endDir: -1 | 1,
): {
  lengthHypM: number;
  thicknessM: number;
  localY: number;
  localZ: number;
  rotationX: number;
  topStartWorldY: number;
  topEndWorldY: number;
} {
  const { deckGroupY, deckTopY, rampLengthM, rampThicknessM, rampOverlapM } = BRIDGE_DECK_STANDARD;
  const rampRiseM = deckTopY;
  const halfThick = rampThicknessM * 0.5;
  const lengthHypM = Math.hypot(rampLengthM, rampRiseM);
  const pitch = Math.atan2(rampRiseM, rampLengthM);
  const localY = -deckGroupY + rampRiseM * 0.5 - halfThick * Math.cos(pitch);
  const localZ = endDir * (bridgeLengthM * 0.5 + rampLengthM * 0.5 - rampOverlapM);
  const centerWorldY = deckGroupY + localY;
  const normalYOffset = halfThick * Math.cos(pitch);
  return {
    lengthHypM,
    thicknessM: rampThicknessM,
    localY,
    localZ,
    rotationX: endDir * pitch,
    topStartWorldY: centerWorldY - rampRiseM * 0.5 + normalYOffset,
    topEndWorldY: centerWorldY + rampRiseM * 0.5 + normalYOffset,
  };
}

