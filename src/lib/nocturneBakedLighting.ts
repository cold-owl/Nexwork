/**
 * NOCTURNE — Shared Baked Static Lighting Constants & Calibration.
 *
 * Pure module (zero Three.js / DOM imports) shared across:
 *  - Deterministic offline baker (`scripts/bake-world-lighting.mjs`)
 *  - Runtime material & shader integration (`nocturneMaterials.ts`, `nocturneObsidianFoundation.ts`, `nocturneMasterplanBuilder.ts`)
 *  - Asset manifest & validator (`worldAssetManifest.ts`, `scripts/validate-world-assets.mjs`)
 *  - Automated tests (`src/lib/nocturneBakedLighting.test.ts`)
 */

import type { NocturneTimeOfDay } from './nocturneArtDirection';
import type { QualityProfileId } from './nocturneMasterplan';

/**
 * World-space XZ extent covered by the city ground baked lightmap & AO atlases.
 * Encompasses all 9 hero megabuildings, 309 Layer-B urban blocks, Grand Ring Canal,
 * both elevated mag-lev transit rings (max r = 1560 m), and all 12 outer arcologies (max r ≈ 2080 m).
 */
export const BAKED_GROUND_BOUNDS = {
  minX: -2200,
  maxX: 2200,
  minZ: -2200,
  maxZ: 2200,
  spanM: 4400,
} as const;

export const BAKED_LIGHTMAP_PATHS = {
  groundLightmapHigh: '/assets/lightmaps/city-ground-lightmap.png',
  groundLightmapLow: '/assets/lightmaps/city-ground-lightmap-low.png',
  groundAoHigh: '/assets/lightmaps/city-ground-ao.png',
  groundAoLow: '/assets/lightmaps/city-ground-ao-low.png',
  facadeLightmapHigh: '/assets/lightmaps/architectural-facade-lightmap.png',
  facadeLightmapLow: '/assets/lightmaps/architectural-facade-lightmap-low.png',
} as const;

export interface BakedLightingTodCalibration {
  /** Multiplier for baked ground indirect diffuse irradiance (additive in Three.js r187 lights_fragment_maps). */
  groundLightMapIntensity: number;
  /** Multiplier for baked architectural facade indirect diffuse irradiance (vertical canyon GI + bounce). */
  facadeLightMapIntensity: number;
  /** Strength of world-space baked ground ambient occlusion (contact shadows + bridge/viaduct underpasses). */
  groundAoIntensity: number;
  /** Strength of subtle baked static violet landmark/street spill preserved in evening & night. */
  violetSpillWeight: number;
}

/**
 * Physically calibrated multipliers so static baked GI/AO complements dynamic
 * directional sun/moon lighting without double-lighting, overexposure, or washing out night mode.
 */
export const BAKED_LIGHTING_TOD_CALIBRATION: Readonly<Record<NocturneTimeOfDay, BakedLightingTodCalibration>> =
  Object.freeze({
    day: Object.freeze({
      groundLightMapIntensity: 0.34,
      facadeLightMapIntensity: 0.30,
      groundAoIntensity: 0.72,
      violetSpillWeight: 0.25,
    }),
    evening: Object.freeze({
      groundLightMapIntensity: 0.48,
      facadeLightMapIntensity: 0.42,
      groundAoIntensity: 0.80,
      violetSpillWeight: 0.75,
    }),
    night: Object.freeze({
      groundLightMapIntensity: 0.26,
      facadeLightMapIntensity: 0.24,
      groundAoIntensity: 0.88,
      violetSpillWeight: 1.0,
    }),
  });

/** Map a world XZ coordinate into clamped `[0, 1]` UV1 space for the ground lightmap & AO atlas. */
export function worldXzToGroundBakeUv(wx: number, wz: number): [number, number] {
  const u = (wx - BAKED_GROUND_BOUNDS.minX) / BAKED_GROUND_BOUNDS.spanM;
  const v = (wz - BAKED_GROUND_BOUNDS.minZ) / BAKED_GROUND_BOUNDS.spanM;
  return [
    u < 0 ? 0 : u > 1 ? 1 : u,
    v < 0 ? 0 : v > 1 ? 1 : v,
  ];
}

export interface BakedLightmapTierSelection {
  useExternal: boolean;
  groundLightmapAssetId: string | null;
  groundAoAssetId: string | null;
  facadeLightmapAssetId: string | null;
  resolutionTier: 'high' | 'low' | 'procedural';
}

export const BAKED_LIGHTMAP_ASSET_IDS = {
  groundLightmapHigh: 'lightmap:city-ground-high',
  groundLightmapLow: 'lightmap:city-ground-low',
  groundAoHigh: 'lightmap:city-ground-ao-high',
  groundAoLow: 'lightmap:city-ground-ao-low',
  facadeLightmapHigh: 'lightmap:facade-vertical-high',
  facadeLightmapLow: 'lightmap:facade-vertical-low',
} as const;

/** Select baked lightmap asset IDs for the active quality profile. */
export function resolveBakedLightmapTier(profileId: QualityProfileId): BakedLightmapTierSelection {
  if (profileId === 'ultra' || profileId === 'high') {
    return {
      useExternal: true,
      groundLightmapAssetId: BAKED_LIGHTMAP_ASSET_IDS.groundLightmapHigh,
      groundAoAssetId: BAKED_LIGHTMAP_ASSET_IDS.groundAoHigh,
      facadeLightmapAssetId: BAKED_LIGHTMAP_ASSET_IDS.facadeLightmapHigh,
      resolutionTier: 'high',
    };
  }
  if (profileId === 'balanced' || profileId === 'performance') {
    return {
      useExternal: true,
      groundLightmapAssetId: BAKED_LIGHTMAP_ASSET_IDS.groundLightmapLow,
      groundAoAssetId: BAKED_LIGHTMAP_ASSET_IDS.groundAoLow,
      facadeLightmapAssetId: BAKED_LIGHTMAP_ASSET_IDS.facadeLightmapLow,
      resolutionTier: 'low',
    };
  }
  return {
    useExternal: false,
    groundLightmapAssetId: null,
    groundAoAssetId: null,
    facadeLightmapAssetId: null,
    resolutionTier: 'procedural',
  };
}

/**
 * Deterministic signed distance to an oriented 2D box centered at `(cx, cz)`
 * with half-extents `(hw, hd)` and yaw rotation `yawRad` (Three.js +Y rotation).
 */
export function signedDistanceToObb2D(
  px: number,
  pz: number,
  cx: number,
  cz: number,
  hw: number,
  hd: number,
  yawRad: number,
): number {
  const dx = px - cx;
  const dz = pz - cz;
  const c = Math.cos(yawRad);
  const s = Math.sin(yawRad);
  // Inverse +Y rotation in Three.js XZ plane: local = (dx*c - dz*s, dx*s + dz*c)
  const lx = Math.abs(dx * c - dz * s) - hw;
  const lz = Math.abs(dx * s + dz * c) - hd;
  const ox = lx > 0 ? lx : 0;
  const oz = lz > 0 ? lz : 0;
  const outside = Math.hypot(ox, oz);
  const inside = Math.min(Math.max(lx, lz), 0);
  return outside + inside;
}

/** Deterministic distance from point `(px, pz)` to 2D line segment `(ax, az)-(bx, bz)`. */
export function distanceToSegment2D(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  if (lenSq < 1e-8) return Math.hypot(px - ax, pz - az);
  let t = ((px - ax) * abx + (pz - az) * abz) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  return Math.hypot(px - (ax + abx * t), pz - (az + abz * t));
}
