/**
 * NOCTURNE — Spatial HUD Surface Specs, Scaling & Analytical Wall Occlusion.
 *
 * @deprecated Retired from live runtime mounting in Diegetic Workspace Phase 1.
 * Functional React routes no longer mount inside Three.js CSS3D geometry.
 * Physical in-world display anchors now derive from `worldDisplayRegistry.ts` and
 * coordinate interactions through `worldDisplayController.ts`.
 * This pure-math module is retained strictly for unit-test compatibility.
 */

import { MEGABUILDING_SPECS, type MegabuildingSpec } from './nocturneBuildingSpecs';
import type { MasterplanDistrictId } from './nocturneMasterplan';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface SpatialHudSurfaceSpec {
  id: string;
  roomId: string;
  districtId: MasterplanDistrictId;
  routePrefix: string;
  label: string;
  /** World-space center of the front display plane. */
  worldCenter: Vec3;
  /** Building-local center of the front display plane. */
  localPosition: Vec3;
  /** Outward unit normal pointing into the walkable room. */
  normal: Vec3;
  /** Y-axis rotation (radians) matching the outward normal. */
  rotationY: number;
  /** Physical width and height in world meters. */
  widthM: number;
  heightM: number;
  /** Internal CSS layout resolution rendered inside the 3D surface. */
  pxWidth: number;
  pxHeight: number;
  /** Maximum distance (meters) at which the surface stays visible. */
  maxDistanceM: number;
  /** Minimum facing dot product before backface culling hides the display. */
  minFacingDot: number;
  /** Distance tolerance (meters) near the target surface so its own backing wall never self-occludes. */
  wallBackingEpsilonM: number;
  /** Accent stripe color for the surrounding architectural frame. */
  accentHex: string;
  /** Guaranteed clear interior viewing pose (building-local coordinates) facing the wall display. */
  interiorViewPose: {
    camLocal: Vec3;
    lookLocal: Vec3;
    fov: number;
  };
}

export interface OccluderBox {
  id: string;
  kind: 'exterior' | 'partition' | 'slab' | 'pillar' | 'spandrel' | 'ceiling';
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface SurfaceVisibilityResult {
  visible: boolean;
  occluded: boolean;
  culledByBackface: boolean;
  culledByDistance: boolean;
  facingDot: number;
  distanceM: number;
  hitCount: number;
  totalRays: number;
  opacity: number;
  interactive: boolean;
}

const projectDistrictSpec = MEGABUILDING_SPECS.find((b) => b.districtId === 'project-district');
const PD_CENTER_X = projectDistrictSpec?.worldCenterX ?? 290;
const PD_CENTER_Z = projectDistrictSpec?.worldCenterZ ?? -35;
const PD_NORTH_INNER_Z = projectDistrictSpec
  ? -(projectDistrictSpec.depthM * 0.5 - projectDistrictSpec.wallThicknessM * 0.5)
  : -40.2;

/**
 * Phase 1 prototype registry: strictly ONE representative room first
 * (`pd-discovery-gallery` / `/discover` in the Project District Pavilion).
 */
export const SPATIAL_HUD_SURFACES: readonly SpatialHudSurfaceSpec[] = [
  {
    id: 'hud-pd-discovery-gallery',
    roomId: 'pd-discovery-gallery',
    districtId: 'project-district',
    routePrefix: '/discover',
    label: 'Project Discovery Gallery Wall',
    localPosition: {
      x: -25.6,
      y: 2.05,
      z: PD_NORTH_INNER_Z + 0.18,
    },
    worldCenter: {
      x: PD_CENTER_X - 25.6,
      y: 2.05,
      z: PD_CENTER_Z + PD_NORTH_INNER_Z + 0.18,
    },
    normal: { x: 0, y: 0, z: 1 },
    rotationY: 0,
    widthM: 6.6,
    heightM: 3.2,
    pxWidth: 1160,
    pxHeight: 562,
    maxDistanceM: 28,
    minFacingDot: 0.05,
    wallBackingEpsilonM: 0.42,
    accentHex: '#22d3ee',
    interiorViewPose: {
      camLocal: { x: -25.6, y: 1.64, z: -34.75 },
      lookLocal: { x: -25.6, y: 1.98, z: PD_NORTH_INNER_Z + 0.18 },
      fov: 58,
    },
  },
];

export function getSpatialHudSurfaceById(id: string): SpatialHudSurfaceSpec | null {
  return SPATIAL_HUD_SURFACES.find((s) => s.id === id) ?? null;
}

export function getSpatialHudSurfaceForRoom(roomId: string): SpatialHudSurfaceSpec | null {
  return SPATIAL_HUD_SURFACES.find((s) => s.roomId === roomId) ?? null;
}

export function getSpatialHudSurfaceForRoute(pathname: string): SpatialHudSurfaceSpec | null {
  const clean = pathname.split('?')[0].split('#')[0];
  return (
    SPATIAL_HUD_SURFACES.find(
      (s) => clean === s.routePrefix || clean.startsWith(`${s.routePrefix}/`),
    ) ?? null
  );
}

/** Convert physical meters + CSS layout px into exact CSS3DObject uniform scale. */
export function computeCss3DScale(spec: Pick<SpatialHudSurfaceSpec, 'widthM' | 'heightM' | 'pxWidth' | 'pxHeight'>): Vec3 {
  const sx = spec.pxWidth > 0 ? spec.widthM / spec.pxWidth : 1;
  const sy = spec.pxHeight > 0 ? spec.heightM / spec.pxHeight : 1;
  return { x: sx, y: sy, z: 1 };
}

/** Dot product between the surface outward normal and the unit direction toward the camera. */
export function computeSurfaceFacingDot(camPos: Vec3, spec: Pick<SpatialHudSurfaceSpec, 'worldCenter' | 'normal'>): number {
  const vx = camPos.x - spec.worldCenter.x;
  const vy = camPos.y - spec.worldCenter.y;
  const vz = camPos.z - spec.worldCenter.z;
  const len = Math.hypot(vx, vy, vz);
  if (len < 1e-6) return 0;
  return (vx * spec.normal.x + vy * spec.normal.y + vz * spec.normal.z) / len;
}

/** Precompute world-space AABBs for solid architectural walls, partitions, slabs, and pillars. */
export function buildWallOccluderBoxes(
  specs: readonly MegabuildingSpec[] = MEGABUILDING_SPECS,
): OccluderBox[] {
  const out: OccluderBox[] = [];
  for (const b of specs) {
    for (const w of b.walls) {
      if (w.kind === 'railing') continue;
      // Glass curtain walls remain visually see-through; solid opaque panels occlude DOM screens.
      if (w.kind === 'exterior' && w.glazed) continue;
      const cx = b.worldCenterX + w.x;
      const cy = w.y;
      const cz = b.worldCenterZ + w.z;
      const hx = w.w * 0.5;
      const hy = w.h * 0.5;
      const hz = w.d * 0.5;
      out.push({
        id: w.id,
        kind: w.kind,
        minX: cx - hx,
        maxX: cx + hx,
        minY: cy - hy,
        maxY: cy + hy,
        minZ: cz - hz,
        maxZ: cz + hz,
      });
    }
  }
  return out;
}

/** Fast slab-method ray-AABB intersection returning hit distance in [0, maxDist] or null. */
export function rayIntersectsAabb(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDist: number,
  box: OccluderBox,
): number | null {
  let tmin = 0;
  let tmax = maxDist;

  if (Math.abs(dx) < 1e-8) {
    if (ox < box.minX || ox > box.maxX) return null;
  } else {
    const inv = 1 / dx;
    let t1 = (box.minX - ox) * inv;
    let t2 = (box.maxX - ox) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }

  if (Math.abs(dy) < 1e-8) {
    if (oy < box.minY || oy > box.maxY) return null;
  } else {
    const inv = 1 / dy;
    let t1 = (box.minY - oy) * inv;
    let t2 = (box.maxY - oy) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }

  if (Math.abs(dz) < 1e-8) {
    if (oz < box.minZ || oz > box.maxZ) return null;
  } else {
    const inv = 1 / dz;
    let t1 = (box.minZ - oz) * inv;
    let t2 = (box.maxZ - oz) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }

  return tmin >= 0 && tmin <= maxDist ? tmin : null;
}

const _sampleOffsets: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [-0.42, 0.38],
  [0.42, 0.38],
  [-0.42, -0.38],
  [0.42, -0.38],
];

/**
 * Evaluate facing, distance, and 5-ray architectural wall occlusion for a surface.
 * Zero object allocations inside the ray loop.
 */
export function evaluateSurfaceVisibility(
  camPos: Vec3,
  spec: SpatialHudSurfaceSpec,
  occluders: readonly OccluderBox[],
): SurfaceVisibilityResult {
  const vx = camPos.x - spec.worldCenter.x;
  const vy = camPos.y - spec.worldCenter.y;
  const vz = camPos.z - spec.worldCenter.z;
  const distanceM = Math.hypot(vx, vy, vz);
  const facingDot = distanceM > 1e-6
    ? (vx * spec.normal.x + vy * spec.normal.y + vz * spec.normal.z) / distanceM
    : 0;

  const culledByDistance = distanceM > spec.maxDistanceM || distanceM < 0.5;
  const culledByBackface = facingDot <= spec.minFacingDot;

  if (culledByDistance || culledByBackface) {
    return {
      visible: false,
      occluded: false,
      culledByBackface,
      culledByDistance,
      facingDot,
      distanceM,
      hitCount: 0,
      totalRays: _sampleOffsets.length,
      opacity: 0,
      interactive: false,
    };
  }

  // Right basis vector = up(0,1,0) × normal(nx, 0, nz) = (nz, 0, -nx)
  const rightX = Math.cos(spec.rotationY);
  const rightZ = -Math.sin(spec.rotationY);

  let hitCount = 0;
  for (let i = 0; i < _sampleOffsets.length; i++) {
    const oxOff = _sampleOffsets[i][0] * spec.widthM;
    const oyOff = _sampleOffsets[i][1] * spec.heightM;
    const tx = spec.worldCenter.x + rightX * oxOff;
    const ty = spec.worldCenter.y + oyOff;
    const tz = spec.worldCenter.z + rightZ * oxOff;

    const rvx = tx - camPos.x;
    const rvy = ty - camPos.y;
    const rvz = tz - camPos.z;
    const rayLen = Math.hypot(rvx, rvy, rvz);
    if (rayLen < 1e-5) continue;

    const dx = rvx / rayLen;
    const dy = rvy / rayLen;
    const dz = rvz / rayLen;
    const maxHitDist = Math.max(0, rayLen - spec.wallBackingEpsilonM);

    let blocked = false;
    for (let j = 0; j < occluders.length; j++) {
      if (rayIntersectsAabb(camPos.x, camPos.y, camPos.z, dx, dy, dz, maxHitDist, occluders[j]) !== null) {
        blocked = true;
        break;
      }
    }
    if (blocked) hitCount += 1;
  }

  const totalRays = _sampleOffsets.length;
  // Center ray blocked or majority of corners blocked => occluded behind wall/partition.
  const occluded = hitCount >= 3;
  const visible = !occluded;
  const clearRatio = 1 - hitCount / totalRays;
  // Smooth distance fade only in the outer 25% of range
  const fadeStart = spec.maxDistanceM * 0.75;
  const distFade = distanceM <= fadeStart
    ? 1
    : Math.max(0, 1 - (distanceM - fadeStart) / Math.max(0.001, spec.maxDistanceM - fadeStart));
  const opacity = visible ? Number((Math.min(1, 0.35 + clearRatio * 0.65) * distFade).toFixed(3)) : 0;

  return {
    visible,
    occluded,
    culledByBackface: false,
    culledByDistance: false,
    facingDot,
    distanceM,
    hitCount,
    totalRays,
    opacity,
    interactive: visible && opacity > 0.25 && distanceM <= 18,
  };
}

/** Decide whether to mount the live route inside the 3D wall display vs flat room stage. */
export function shouldMountWallHud(params: {
  roomId: string;
  worldFallback: boolean;
  isNarrowViewport: boolean;
  readMode: boolean;
}): boolean {
  if (params.worldFallback || params.isNarrowViewport || params.readMode) return false;
  return getSpatialHudSurfaceForRoom(params.roomId) !== null;
}
