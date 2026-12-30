/**
 * Draftwork Cafeteria — First Playable Social Destination.
 *
 * Pure TypeScript specification (zero React / Three.js / DOM imports).
 * Reuses the existing Commons district (`commons`) and its Main Gathering Hall
 * (`commons:r:atrium`, Commons Civic House) — never introduces a new district.
 *
 * Single source of truth consumed by:
 * - `nocturneBuildingSpecs.ts` (room bounds, physics colliders, interactables)
 * - `nocturneArchitectureBuilder.ts` (streamed interior furniture & signage)
 * - `worldLocationIdentity.ts` (stable canonical location identity)
 * - `worldSocialLocationRegistry.ts` (social location registration)
 * - `SpatialWorldCanvas.tsx` (entrance spawn & table/espresso interactions)
 * - `NocturneCollaborationPanel.tsx` (nearby participant distance sorting)
 */

import type { MasterplanDistrictId } from './nocturneMasterplan.ts';
import type { RemoteParticipant } from './nocturneRealtime.ts';
import { computeHorizontalForward, type Vec2XZ } from './characterLocomotion.ts';

export const DRAFTWORK_CAFETERIA_ID = 'commons:r:cafeteria';
export const DRAFTWORK_CAFETERIA_DISPLAY_NAME = 'Draftwork Cafeteria';
export const DRAFTWORK_CAFETERIA_DISTRICT_ID: MasterplanDistrictId = 'commons';
export const DRAFTWORK_CAFETERIA_ROOM_SCOPE = 'public:commons';

/**
 * Building-local footprint inside the open southern wing of Commons Civic House
 * Gathering Courtyard Hall (`X ∈ [-17, 17], Z ∈ [-13, 13]`).
 * Keeps clear clearance from:
 * - Main stair (`X ∈ [-3.8, 3.8], Z ∈ [-13.5, 5.0]`)
 * - Existing benches (`(-12, -6)`, `(12, -6)`)
 * - Elevator shaft (`X ∈ [19.2, 23.6], Z ∈ [-2.2, 2.2]`)
 * - Corner planters (`(±15, ±11)`)
 * - Perimeter rooms (`minZ = 15.4`)
 */
export const DRAFTWORK_CAFETERIA_BOUNDS = Object.freeze({
  floorIndex: 0,
  minX: -14.0,
  maxX: 14.0,
  minZ: 5.8,
  maxZ: 13.0,
});

export interface CafeteriaPoseLocal {
  x: number;
  y: number;
  z: number;
  /**
   * Canonical right-handed Y-up heading in radians (shared with `characterLocomotion.ts`
   * & `nocturnePhysics.ts`): 0 = +Z (South), +PI/2 = +X (East), PI = -Z (North),
   * -PI/2 = -X (West). Forward unit vector = `(sin(yaw), 0, cos(yaw))`.
   */
  yaw: number;
}

/** Reuse the canonical yaw-to-forward horizontal unit vector `(sin(yaw), cos(yaw))`. */
export function yawToForwardXZ(yawRad: number): Vec2XZ {
  return computeHorizontalForward(yawRad);
}

/** Compute canonical Y-up yaw in radians facing from `(fromX, fromZ)` toward `(targetX, targetZ)`. */
export function computeYawTowardTarget(
  fromX: number,
  fromZ: number,
  targetX: number,
  targetZ: number,
): number {
  const dx = targetX - fromX;
  const dz = targetZ - fromZ;
  if (Math.hypot(dx, dz) <= 1e-8) return 0;
  return Math.atan2(dx, dz);
}

/** Clear East-side threshold entering directly into the Cafeteria seating area facing West. */
export const DRAFTWORK_CAFETERIA_ENTRANCE_LOCAL: CafeteriaPoseLocal = Object.freeze({
  x: 13.4,
  y: 0,
  z: 7.4,
  yaw: -Math.PI * 0.5,
});

/** Safe arrival spawn inside the Cafeteria facing the espresso bar and gathering tables. */
export const DRAFTWORK_CAFETERIA_SPAWN_LOCAL: CafeteriaPoseLocal = Object.freeze({
  x: 11.8,
  y: 0,
  z: 7.4,
  yaw: -Math.PI * 0.5,
});

export const DRAFTWORK_CAFETERIA_CENTER_LOCAL = Object.freeze({
  x: 0,
  y: 0,
  z: 9.4,
});

export const DRAFTWORK_CAFETERIA_RUG = Object.freeze({
  x: 0,
  z: 9.4,
  w: 24.4,
  d: 5.8,
});

export interface CafeteriaFixtureSpec {
  id: string;
  kind: 'counter' | 'kiosk' | 'table' | 'bench' | 'chair';
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
}

export const DRAFTWORK_CAFETERIA_COUNTER: CafeteriaFixtureSpec = Object.freeze({
  id: 'commons:cafeteria:counter',
  kind: 'counter',
  x: -8.8,
  z: 10.6,
  w: 5.8,
  d: 1.4,
  h: 1.15,
});

export const DRAFTWORK_CAFETERIA_KIOSK: CafeteriaFixtureSpec = Object.freeze({
  id: 'commons:cafeteria:kiosk',
  kind: 'kiosk',
  x: 11.2,
  z: 11.4,
  w: 1.4,
  d: 0.65,
  h: 1.85,
});

export interface CafeteriaTableSpec {
  id: string;
  interactableId: string;
  label: string;
  table: CafeteriaFixtureSpec;
  seats: readonly CafeteriaFixtureSpec[];
  gatherPoseLocal: CafeteriaPoseLocal;
}

export const DRAFTWORK_CAFETERIA_TABLES: readonly CafeteriaTableSpec[] = Object.freeze([
  {
    id: 'commons:cafeteria:table-1',
    interactableId: 'commons:cafeteria:int:table-1',
    label: 'West Gathering Table',
    table: { id: 'commons:cafeteria:t1', kind: 'table', x: -2.8, z: 9.2, w: 2.4, d: 1.35, h: 0.78 },
    seats: [
      { id: 'commons:cafeteria:t1:s1', kind: 'bench', x: -2.8, z: 7.95, w: 2.0, d: 0.48, h: 0.48 },
      { id: 'commons:cafeteria:t1:s2', kind: 'bench', x: -2.8, z: 10.45, w: 2.0, d: 0.48, h: 0.48 },
    ],
    gatherPoseLocal: { x: -2.8, y: 0, z: 7.0, yaw: computeYawTowardTarget(-2.8, 7.0, -2.8, 9.2) },
  },
  {
    id: 'commons:cafeteria:table-2',
    interactableId: 'commons:cafeteria:int:table-2',
    label: 'East Gathering Table',
    table: { id: 'commons:cafeteria:t2', kind: 'table', x: 2.8, z: 9.2, w: 2.4, d: 1.35, h: 0.78 },
    seats: [
      { id: 'commons:cafeteria:t2:s1', kind: 'bench', x: 2.8, z: 7.95, w: 2.0, d: 0.48, h: 0.48 },
      { id: 'commons:cafeteria:t2:s2', kind: 'bench', x: 2.8, z: 10.45, w: 2.0, d: 0.48, h: 0.48 },
    ],
    gatherPoseLocal: { x: 2.8, y: 0, z: 7.0, yaw: computeYawTowardTarget(2.8, 7.0, 2.8, 9.2) },
  },
  {
    id: 'commons:cafeteria:table-3',
    interactableId: 'commons:cafeteria:int:table-3',
    label: 'Espresso Bistro Table',
    table: { id: 'commons:cafeteria:t3', kind: 'table', x: -8.8, z: 7.35, w: 1.35, d: 1.35, h: 0.78 },
    seats: [
      { id: 'commons:cafeteria:t3:s1', kind: 'chair', x: -10.0, z: 7.35, w: 0.52, d: 0.52, h: 0.5 },
      { id: 'commons:cafeteria:t3:s2', kind: 'chair', x: -7.6, z: 7.35, w: 0.52, d: 0.52, h: 0.5 },
    ],
    gatherPoseLocal: { x: -8.8, y: 0, z: 6.1, yaw: computeYawTowardTarget(-8.8, 6.1, -8.8, 7.35) },
  },
  {
    id: 'commons:cafeteria:table-4',
    interactableId: 'commons:cafeteria:int:table-4',
    label: 'Corner Courtyard Table',
    table: { id: 'commons:cafeteria:t4', kind: 'table', x: 7.8, z: 10.45, w: 1.4, d: 1.4, h: 0.78 },
    seats: [
      { id: 'commons:cafeteria:t4:s1', kind: 'chair', x: 6.55, z: 10.45, w: 0.52, d: 0.52, h: 0.5 },
      { id: 'commons:cafeteria:t4:s2', kind: 'chair', x: 9.05, z: 10.45, w: 0.52, d: 0.52, h: 0.5 },
    ],
    gatherPoseLocal: { x: 7.8, y: 0, z: 9.05, yaw: computeYawTowardTarget(7.8, 9.05, 7.8, 10.45) },
  },
]);

/** Flattened collider/furniture specs consumed by `nocturneBuildingSpecs.ts`. */
export const DRAFTWORK_CAFETERIA_FURNITURE: readonly CafeteriaFixtureSpec[] = Object.freeze([
  DRAFTWORK_CAFETERIA_COUNTER,
  DRAFTWORK_CAFETERIA_KIOSK,
  ...DRAFTWORK_CAFETERIA_TABLES.flatMap((t) => [t.table, ...t.seats]),
]);

export interface CafeteriaInteractableSpec {
  id: string;
  label: string;
  subtitle: string;
  actionLabel: string;
  localX: number;
  localY: number;
  localZ: number;
  role: 'espresso' | 'menu' | 'table';
  tableId?: string;
}

export const DRAFTWORK_CAFETERIA_INTERACTABLES: readonly CafeteriaInteractableSpec[] = Object.freeze([
  {
    id: 'commons:cafeteria:int:espresso',
    label: 'Espresso Bar',
    subtitle: 'Draftwork Cafeteria · Refreshments',
    actionLabel: 'Order espresso & chat',
    localX: DRAFTWORK_CAFETERIA_COUNTER.x,
    localY: 1.35,
    localZ: DRAFTWORK_CAFETERIA_COUNTER.z - 0.85,
    role: 'espresso',
  },
  {
    id: 'commons:cafeteria:int:menu',
    label: 'Cafeteria Welcome Board',
    subtitle: 'Draftwork Cafeteria · Commons Hall',
    actionLabel: 'See nearby people',
    localX: DRAFTWORK_CAFETERIA_KIOSK.x,
    localY: 1.45,
    localZ: DRAFTWORK_CAFETERIA_KIOSK.z - 0.45,
    role: 'menu',
  },
  ...DRAFTWORK_CAFETERIA_TABLES.map((t) => ({
    id: t.interactableId,
    label: t.label,
    subtitle: 'Draftwork Cafeteria · Shared seating',
    actionLabel: 'Gather & chat',
    localX: t.table.x,
    localY: 1.05,
    localZ: t.table.z,
    role: 'table' as const,
    tableId: t.id,
  })),
]);

export function getCafeteriaInteractableSpec(id: string): CafeteriaInteractableSpec | undefined {
  return DRAFTWORK_CAFETERIA_INTERACTABLES.find((i) => i.id === id);
}

export function getCafeteriaTableById(id: string): CafeteriaTableSpec | undefined {
  return DRAFTWORK_CAFETERIA_TABLES.find((t) => t.id === id);
}

export function isInsideDraftworkCafeteriaLocal(x: number, y: number, z: number): boolean {
  return (
    y >= -0.5 &&
    y <= 4.5 &&
    x >= DRAFTWORK_CAFETERIA_BOUNDS.minX &&
    x <= DRAFTWORK_CAFETERIA_BOUNDS.maxX &&
    z >= DRAFTWORK_CAFETERIA_BOUNDS.minZ &&
    z <= DRAFTWORK_CAFETERIA_BOUNDS.maxZ
  );
}

/** Convert building-local Cafeteria coordinates into world-space coordinates (single transform). */
export function cafeteriaLocalToWorld(
  buildingCenterX: number,
  buildingCenterZ: number,
  local: { x: number; y: number; z: number },
): { x: number; y: number; z: number } {
  return {
    x: Number((buildingCenterX + local.x).toFixed(3)),
    y: Number(local.y.toFixed(3)),
    z: Number((buildingCenterZ + local.z).toFixed(3)),
  };
}

export function getDraftworkCafeteriaWorldCoords(buildingCenterX: number, buildingCenterZ: number) {
  return cafeteriaLocalToWorld(buildingCenterX, buildingCenterZ, DRAFTWORK_CAFETERIA_CENTER_LOCAL);
}

export function getDraftworkCafeteriaSpawnWorld(buildingCenterX: number, buildingCenterZ: number) {
  return {
    ...cafeteriaLocalToWorld(buildingCenterX, buildingCenterZ, DRAFTWORK_CAFETERIA_SPAWN_LOCAL),
    yaw: Number(DRAFTWORK_CAFETERIA_SPAWN_LOCAL.yaw.toFixed(3)),
  };
}

/** Resolve a table's gathering pose in world space without duplicating coordinate math in the renderer. */
export function getDraftworkCafeteriaTableGatherPoseWorld(
  table: CafeteriaTableSpec,
  buildingCenterX: number,
  buildingCenterZ: number,
): CafeteriaPoseLocal {
  return {
    ...cafeteriaLocalToWorld(buildingCenterX, buildingCenterZ, table.gatherPoseLocal),
    yaw: Number(table.gatherPoseLocal.yaw.toFixed(6)),
  };
}

export interface NearbyParticipantEntry {
  participant: RemoteParticipant;
  distanceM: number | null;
  isNearby: boolean;
}

export function sortParticipantsByProximity(
  participants: readonly RemoteParticipant[],
  selfUserId: string | null,
  selfPos: { x: number; y: number; z: number } | null,
  currentRoomScope: string,
  nearbyRadiusM = 28,
): NearbyParticipantEntry[] {
  return participants
    .map((participant) => {
      const isSelf = selfUserId !== null && participant.userId === selfUserId;
      let distanceM: number | null = null;
      if (!isSelf && selfPos && participant.inWorld !== false) {
        distanceM = Math.round(
          Math.hypot(participant.x - selfPos.x, participant.y - selfPos.y, participant.z - selfPos.z),
        );
      }
      const isNearby =
        !isSelf &&
        participant.inWorld !== false &&
        participant.roomScope === currentRoomScope &&
        (distanceM === null || distanceM <= nearbyRadiusM);
      return { participant, distanceM, isNearby };
    })
    .sort((a, b) => {
      if (a.participant.userId === selfUserId) return 1;
      if (b.participant.userId === selfUserId) return -1;
      if (a.isNearby !== b.isNearby) return a.isNearby ? -1 : 1;
      const aSameRoom = a.participant.roomScope === currentRoomScope && a.participant.inWorld !== false;
      const bSameRoom = b.participant.roomScope === currentRoomScope && b.participant.inWorld !== false;
      if (aSameRoom !== bSameRoom) return aSameRoom ? -1 : 1;
      const aInWorld = a.participant.inWorld !== false;
      const bInWorld = b.participant.inWorld !== false;
      if (aInWorld !== bInWorld) return aInWorld ? -1 : 1;
      const aDist = a.distanceM ?? Number.POSITIVE_INFINITY;
      const bDist = b.distanceM ?? Number.POSITIVE_INFINITY;
      if (aDist !== bDist) return aDist - bDist;
      return a.participant.displayName.localeCompare(b.participant.displayName);
    });
}
