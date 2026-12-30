/**
 * Draftwork Park — Second Playable Social Destination.
 *
 * Pure TypeScript specification (zero React / Three.js / DOM imports).
 * Reuses the existing Commons district (`commons`) Garden Courtyard and
 * Gathering Plaza (`plaza:commons`) — never introduces a new district,
 * heavy unique geometry, water simulations, or particle effects.
 *
 * Single source of truth consumed by:
 * - `nocturneMasterplanBuilder.ts` (instanced seating, planters, lanterns, wayfinder, gentle animations)
 * - `nocturneBuildingSpecs.ts` (world-space physics colliders & interactables)
 * - `worldLocationIdentity.ts` (friendly canonical label)
 * - `worldSocialLocationRegistry.ts` (social location registration)
 * - `SpatialWorldCanvas.tsx` (park spawn & social/travel interaction handling)
 * - `NocturneCollaborationPanel.tsx` (quick travel between Park, Cafeteria & World destinations)
 */

import type { MasterplanDistrictId } from './nocturneMasterplan.ts';

export const DRAFTWORK_PARK_ID = 'plaza:commons';
export const DRAFTWORK_PARK_DISPLAY_NAME = 'Draftwork Park';
export const DRAFTWORK_PARK_DISTRICT_ID: MasterplanDistrictId = 'commons';
export const DRAFTWORK_PARK_ROOM_SCOPE = 'public:commons';

/** Commons Civic House half-width (54m): plaza origin sits on its East facade (`offX = +54, rotY = +PI/2`). */
export const COMMONS_PLAZA_OFFSET_X = 54;
export const COMMONS_PLAZA_OFFSET_Z = 0;

/**
 * Footprint of Draftwork Park inside Commons civic plaza-local coordinates:
 * - `plazaX` runs North (+X) / South (-X) along the East facade
 * - `plazaZ` runs East (+Z) outward from the monumental entrance doors
 */
export const DRAFTWORK_PARK_BOUNDS_LOCAL = Object.freeze({
  minX: -45.0,
  maxX: 45.0,
  minZ: 4.0,
  maxZ: 48.0,
});

/** Existing plaza features kept 100% unobstructed by new seating & props. */
export const EXISTING_COMMONS_PLAZA_FEATURES = Object.freeze({
  promenade: { x: 0, z: 24, w: 14.5, d: 50 },
  pools: [
    { id: 'pool-south', x: -18, z: 25, w: 14, d: 24 },
    { id: 'pool-north', x: 18, z: 25, w: 14, d: 24 },
  ],
  planters: [
    { x: -33, z: 14, w: 3.8, d: 3.8 },
    { x: -33, z: 36, w: 3.8, d: 3.8 },
    { x: 33, z: 14, w: 3.8, d: 3.8 },
    { x: 33, z: 36, w: 3.8, d: 3.8 },
  ],
  existingBenches: [
    { x: -9.5, z: 22, w: 0.9, d: 3.8 },
    { x: -9.5, z: 32, w: 0.9, d: 3.8 },
    { x: 9.5, z: 22, w: 0.9, d: 3.8 },
    { x: 9.5, z: 32, w: 0.9, d: 3.8 },
  ],
});

export interface ParkPoseLocal {
  plazaX: number;
  y: number;
  plazaZ: number;
  /** World-space heading in radians (0 = +Z South, -PI/2 = -X West toward Commons Hall & Cafeteria). */
  yaw: number;
}

/**
 * Safe arrival spawn on the central limestone promenade looking West straight across
 * the twin reflecting pools, benches, lanterns, and Commons Civic House / Cafeteria entrance.
 */
export const DRAFTWORK_PARK_SPAWN_LOCAL: ParkPoseLocal = Object.freeze({
  plazaX: 0,
  y: 0,
  plazaZ: 46.5,
  yaw: -Math.PI * 0.5,
});

export const DRAFTWORK_PARK_CENTER_LOCAL = Object.freeze({
  plazaX: 0,
  y: 0,
  plazaZ: 26,
});

/**
 * Convert Commons civic plaza-local coordinates (`rotY = +PI/2` at `(worldCenterX + 54, 0, worldCenterZ)`)
 * into world-space `(x, y, z)`.
 */
export function parkPlazaLocalToWorld(
  buildingCenterX: number,
  buildingCenterZ: number,
  plazaX: number,
  plazaZ: number,
  y = 0,
): { x: number; y: number; z: number } {
  return {
    x: Number((buildingCenterX + COMMONS_PLAZA_OFFSET_X + plazaZ).toFixed(3)),
    y: Number(y.toFixed(3)),
    z: Number((buildingCenterZ + COMMONS_PLAZA_OFFSET_Z - plazaX).toFixed(3)),
  };
}

export function getDraftworkParkWorldCoords(buildingCenterX: number, buildingCenterZ: number) {
  return parkPlazaLocalToWorld(
    buildingCenterX,
    buildingCenterZ,
    DRAFTWORK_PARK_CENTER_LOCAL.plazaX,
    DRAFTWORK_PARK_CENTER_LOCAL.plazaZ,
    DRAFTWORK_PARK_CENTER_LOCAL.y,
  );
}

export function getDraftworkParkSpawnWorld(buildingCenterX: number, buildingCenterZ: number) {
  const pos = parkPlazaLocalToWorld(
    buildingCenterX,
    buildingCenterZ,
    DRAFTWORK_PARK_SPAWN_LOCAL.plazaX,
    DRAFTWORK_PARK_SPAWN_LOCAL.plazaZ,
    DRAFTWORK_PARK_SPAWN_LOCAL.y,
  );
  return { ...pos, yaw: Number(DRAFTWORK_PARK_SPAWN_LOCAL.yaw.toFixed(3)) };
}

export interface ParkFixtureSpec {
  id: string;
  kind: 'bench' | 'table' | 'planter' | 'lantern' | 'signpost';
  plazaX: number;
  plazaZ: number;
  /** Footprint width along plaza X, depth along plaza Z, and height Y (metres). */
  w: number;
  d: number;
  h: number;
  /** Base elevation above world ground (`0.15` on raised lawn beds, `0.22` on promenade). */
  baseY: number;
  /** Optional canopy height/scale for ornamental planter trees. */
  treeScale?: number;
}

/**
 * Reusable lightweight garden & seating assets batched through `plazaBatcher`
 * using only `sharedKit.geos` (`box`, `cyl`, `bollDodec`, `plane`).
 */
export const DRAFTWORK_PARK_BENCHES: readonly ParkFixtureSpec[] = Object.freeze([
  // Poolside overlook benches flanking North & South edges of the twin reflecting pools
  { id: 'commons:park:bench-pool-sw', kind: 'bench', plazaX: -18, plazaZ: 10.6, w: 3.4, d: 0.85, h: 0.56, baseY: 0.1 },
  { id: 'commons:park:bench-pool-nw', kind: 'bench', plazaX: 18, plazaZ: 10.6, w: 3.4, d: 0.85, h: 0.56, baseY: 0.1 },
  { id: 'commons:park:bench-pool-se', kind: 'bench', plazaX: -18, plazaZ: 39.4, w: 3.4, d: 0.85, h: 0.56, baseY: 0.1 },
  { id: 'commons:park:bench-pool-ne', kind: 'bench', plazaX: 18, plazaZ: 39.4, w: 3.4, d: 0.85, h: 0.56, baseY: 0.1 },
  // Quiet lawn grove benches facing the reflecting pools
  { id: 'commons:park:bench-north-grove', kind: 'bench', plazaX: 38.8, plazaZ: 25.0, w: 0.9, d: 3.6, h: 0.56, baseY: 0.15 },
  { id: 'commons:park:bench-south-grove', kind: 'bench', plazaX: -38.8, plazaZ: 25.0, w: 0.9, d: 3.6, h: 0.56, baseY: 0.15 },
]);

export const DRAFTWORK_PARK_TABLES: readonly ParkFixtureSpec[] = Object.freeze([
  { id: 'commons:park:table-south', kind: 'table', plazaX: -34.0, plazaZ: 25.0, w: 2.2, d: 3.0, h: 0.78, baseY: 0.15 },
  { id: 'commons:park:table-north', kind: 'table', plazaX: 34.0, plazaZ: 25.0, w: 2.2, d: 3.0, h: 0.78, baseY: 0.15 },
]);

export const DRAFTWORK_PARK_PLANTERS: readonly ParkFixtureSpec[] = Object.freeze([
  // Ornamental garden planters positioned cleanly inside the lawn strips between existing corner trees
  { id: 'commons:park:planter-sw', kind: 'planter', plazaX: -39.5, plazaZ: 18.0, w: 2.6, d: 2.6, h: 0.56, baseY: 0.15, treeScale: 0.68 },
  { id: 'commons:park:planter-se', kind: 'planter', plazaX: -39.5, plazaZ: 32.0, w: 2.6, d: 2.6, h: 0.56, baseY: 0.15, treeScale: 0.62 },
  { id: 'commons:park:planter-nw', kind: 'planter', plazaX: 39.5, plazaZ: 18.0, w: 2.6, d: 2.6, h: 0.56, baseY: 0.15, treeScale: 0.62 },
  { id: 'commons:park:planter-ne', kind: 'planter', plazaX: 39.5, plazaZ: 32.0, w: 2.6, d: 2.6, h: 0.56, baseY: 0.15, treeScale: 0.68 },
]);

export const DRAFTWORK_PARK_LANTERNS: readonly ParkFixtureSpec[] = Object.freeze([
  { id: 'commons:park:lantern-1', kind: 'lantern', plazaX: -8.2, plazaZ: 12.0, w: 0.42, d: 0.42, h: 1.35, baseY: 0.1 },
  { id: 'commons:park:lantern-2', kind: 'lantern', plazaX: 8.2, plazaZ: 12.0, w: 0.42, d: 0.42, h: 1.35, baseY: 0.1 },
  { id: 'commons:park:lantern-3', kind: 'lantern', plazaX: -8.2, plazaZ: 27.0, w: 0.42, d: 0.42, h: 1.35, baseY: 0.1 },
  { id: 'commons:park:lantern-4', kind: 'lantern', plazaX: 8.2, plazaZ: 27.0, w: 0.42, d: 0.42, h: 1.35, baseY: 0.1 },
  { id: 'commons:park:lantern-5', kind: 'lantern', plazaX: -8.2, plazaZ: 42.0, w: 0.42, d: 0.42, h: 1.35, baseY: 0.1 },
  { id: 'commons:park:lantern-6', kind: 'lantern', plazaX: 8.2, plazaZ: 42.0, w: 0.42, d: 0.42, h: 1.35, baseY: 0.1 },
]);

export const DRAFTWORK_PARK_WAYFINDER: ParkFixtureSpec = Object.freeze({
  id: 'commons:park:wayfinder',
  kind: 'signpost',
  plazaX: 8.6,
  plazaZ: 38.8,
  w: 1.25,
  d: 0.55,
  h: 2.05,
  baseY: 0.1,
});

export const DRAFTWORK_PARK_FURNITURE: readonly ParkFixtureSpec[] = Object.freeze([
  ...DRAFTWORK_PARK_BENCHES,
  ...DRAFTWORK_PARK_TABLES,
  ...DRAFTWORK_PARK_PLANTERS,
  ...DRAFTWORK_PARK_LANTERNS,
  DRAFTWORK_PARK_WAYFINDER,
]);

export type ParkInteractableRole = 'cafeteria-link' | 'pool-deck' | 'north-grove' | 'south-grove' | 'wayfinder';

export interface ParkInteractableSpec {
  id: string;
  role: ParkInteractableRole;
  label: string;
  subtitle: string;
  actionLabel: string;
  plazaX: number;
  plazaZ: number;
  localY: number;
  gatherPoseLocal?: ParkPoseLocal;
}

export const DRAFTWORK_PARK_INTERACTABLES: readonly ParkInteractableSpec[] = Object.freeze([
  {
    id: 'commons:park:int:cafeteria-link',
    role: 'cafeteria-link',
    label: 'Cafeteria Walkway',
    subtitle: 'Draftwork Park · Commons Hall Entrance',
    actionLabel: 'Enter Draftwork Cafeteria',
    plazaX: 0,
    plazaZ: 9.5,
    localY: 1.35,
  },
  {
    id: 'commons:park:int:pool-deck',
    role: 'pool-deck',
    label: 'Reflecting Pool Overlook',
    subtitle: 'Draftwork Park · Quiet gathering deck',
    actionLabel: 'Pause & chat',
    plazaX: -18,
    plazaZ: 10.6,
    localY: 1.15,
    // Plaza +Z maps to world +X; face East toward the pool overlook fixture.
    gatherPoseLocal: { plazaX: -18, y: 0, plazaZ: 8.6, yaw: Math.PI * 0.5 },
  },
  {
    id: 'commons:park:int:north-grove',
    role: 'north-grove',
    label: 'North Garden Table',
    subtitle: 'Draftwork Park · Shaded lawn seating',
    actionLabel: 'Sit & chat',
    plazaX: 34.0,
    plazaZ: 25.0,
    localY: 1.15,
    // Local +X maps to world -Z, so this pose faces world +Z toward the table.
    gatherPoseLocal: { plazaX: 31.4, y: 0, plazaZ: 25.0, yaw: 0 },
  },
  {
    id: 'commons:park:int:south-grove',
    role: 'south-grove',
    label: 'South Picnic Table',
    subtitle: 'Draftwork Park · Shaded lawn seating',
    actionLabel: 'Gather & chat',
    plazaX: -34.0,
    plazaZ: 25.0,
    localY: 1.15,
    gatherPoseLocal: { plazaX: -31.4, y: 0, plazaZ: 25.0, yaw: 0 },
  },
  {
    id: 'commons:park:int:wayfinder',
    role: 'wayfinder',
    label: 'Park Wayfinding Signpost',
    subtitle: 'Cafeteria · Commons Hall · City Atlas',
    actionLabel: 'See nearby people',
    plazaX: DRAFTWORK_PARK_WAYFINDER.plazaX,
    plazaZ: DRAFTWORK_PARK_WAYFINDER.plazaZ,
    localY: 1.5,
  },
]);

export function getParkInteractableSpec(id: string): ParkInteractableSpec | undefined {
  return DRAFTWORK_PARK_INTERACTABLES.find((i) => i.id === id);
}

export function isInsideDraftworkParkLocal(plazaX: number, plazaZ: number): boolean {
  return (
    plazaX >= DRAFTWORK_PARK_BOUNDS_LOCAL.minX &&
    plazaX <= DRAFTWORK_PARK_BOUNDS_LOCAL.maxX &&
    plazaZ >= DRAFTWORK_PARK_BOUNDS_LOCAL.minZ &&
    plazaZ <= DRAFTWORK_PARK_BOUNDS_LOCAL.maxZ
  );
}

export interface ParkAmbientMotionState {
  poolRippleSouthScale: number;
  poolRippleNorthScale: number;
  canopySwayX: number;
  canopySwayZ: number;
  canopyRotZ: number;
  /** Emissive intensity multiplier for shared garden lantern material (0.65–1.05). */
  lanternPulse: number;
}

/**
 * Pure, allocation-free harmonic ambient motion model for Draftwork Park:
 * subtle reflecting-pool ripples, gentle tree canopy breeze, and soft garden lantern breathing.
 */
export function computeParkAmbientMotion(timeSec: number, motionScale = 1): ParkAmbientMotionState {
  const s = Math.max(0, Math.min(2, Number.isFinite(motionScale) ? motionScale : 1));
  if (s <= 0) {
    return {
      poolRippleSouthScale: 1,
      poolRippleNorthScale: 1.4,
      canopySwayX: 0,
      canopySwayZ: 0,
      canopyRotZ: 0,
      lanternPulse: 0.85,
    };
  }
  const southPhase = (timeSec * 0.42) % 1;
  const northPhase = (timeSec * 0.36 + 0.5) % 1;
  const breeze = Math.sin(timeSec * 0.85) * 0.16 * s;
  return {
    poolRippleSouthScale: Number((0.65 + southPhase * 2.55).toFixed(4)),
    poolRippleNorthScale: Number((0.65 + northPhase * 2.55).toFixed(4)),
    canopySwayX: Number(breeze.toFixed(4)),
    canopySwayZ: Number((Math.cos(timeSec * 0.62) * 0.09 * s).toFixed(4)),
    canopyRotZ: Number((breeze * 0.08).toFixed(4)),
    lanternPulse: Number((0.85 + Math.sin(timeSec * 1.4) * 0.18 * Math.min(1, s)).toFixed(4)),
  };
}
