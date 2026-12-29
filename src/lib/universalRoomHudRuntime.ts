/**
 * NOCTURNE / NEXWORK — Pure Runtime State Helpers for UniversalRoomHud.
 *
 * Pure TypeScript (zero React / Three.js / DOM imports) so active room
 * resolution, visibility coordination, event coalescing, and floor switching
 * are deterministically unit-testable with `node:test`.
 */

import {
  NOCTURNE_ENDPOINT_ROOMS,
  getEndpointRoomByRoomId,
} from './nocturneEndpointRegistry';
import type { MasterplanDistrictId } from './nocturneMasterplan';
import type {
  AtlasStateSnapshot,
  CameraStateSnapshot,
  NocturneOrientationSnapshot,
} from './nocturneEvents';
import type { PortalTransitionState } from './portalTransitionController';
import type { RealtimeConnectionStatus } from '../app/RealtimeContext';
import type { WorldViewMode } from './spatialWorld';

export interface ResolveActiveHudRoomInput {
  cameraState: CameraStateSnapshot | null;
  atlasState: AtlasStateSnapshot | null;
  travelRoomId: string | null;
  exitedToExterior: boolean;
  homeRoam: boolean;
  isHomeHub: boolean;
  isProjectSanctuary: boolean;
  routeRoomId: string;
  viewMode: WorldViewMode;
  workspaceMode: 'explore' | 'destination' | 'focused';
  insideBuilding: boolean;
}

const EXTERIOR_ATLAS_STATES = new Set<AtlasStateSnapshot['state']>([
  'CITY_ATLAS',
  'BUILDING_HOVER',
  'BUILDING_SELECTED',
  'BUILDING_APPROACH',
  'BUILDING_OVERVIEW',
  'FLOOR_SELECTION',
  'ROOM_SELECTION',
  'RETURN_TO_BUILDING',
  'RETURN_TO_ATLAS',
]);

/**
 * Single authoritative precedence rule determining which room (if any) the
 * UniversalRoomHud represents at runtime. Never returns an unregistered roomId.
 */
export function resolveActiveHudRoomId(input: ResolveActiveHudRoomInput): string | null {
  // 1. Live interior camera state is authoritative while inside a registered room.
  if (
    input.cameraState?.inBuilding &&
    input.cameraState.roomId &&
    getEndpointRoomByRoomId(input.cameraState.roomId)
  ) {
    return input.cameraState.roomId;
  }

  // 2. Explicit Atlas entry trajectory or interior state.
  if (
    input.atlasState &&
    (input.atlasState.state === 'ROOM_ENTRY' ||
      input.atlasState.state === 'FIRST_PERSON_INTERIOR') &&
    input.atlasState.selectedRoomId &&
    getEndpointRoomByRoomId(input.atlasState.selectedRoomId)
  ) {
    return input.atlasState.selectedRoomId;
  }

  // 3. Explicit exit back to exterior/atlas clears room HUD unless on a room route.
  if (
    input.exitedToExterior &&
    (input.viewMode === 'overview' || input.isHomeHub) &&
    !input.homeRoam &&
    !input.insideBuilding
  ) {
    return null;
  }

  // 4. Exterior Atlas browsing hides the enclosed-room HUD while in overview mode.
  if (
    input.viewMode === 'overview' &&
    !input.homeRoam &&
    !input.insideBuilding &&
    (!input.atlasState || EXTERIOR_ATLAS_STATES.has(input.atlasState.state))
  ) {
    return null;
  }

  // 5. Explicit room-travel command target (before camera state settles).
  if (
    !input.exitedToExterior &&
    input.travelRoomId &&
    getEndpointRoomByRoomId(input.travelRoomId)
  ) {
    return input.travelRoomId;
  }

  // 6. Arrival concourse (cn-arrival-atrium) when exploring Central Nexus / home roam.
  if (input.isHomeHub) {
    if (input.homeRoam || input.insideBuilding || input.viewMode === 'district') {
      return getEndpointRoomByRoomId(input.routeRoomId) ? input.routeRoomId : null;
    }
    return null;
  }

  // 7. Project Sanctuary live 3D room.
  if (input.isProjectSanctuary && getEndpointRoomByRoomId(input.routeRoomId)) {
    return input.routeRoomId;
  }

  // 8. Destination room route while exploring the 3D room (workspace closed).
  if (
    input.workspaceMode === 'explore' &&
    getEndpointRoomByRoomId(input.routeRoomId)
  ) {
    return input.routeRoomId;
  }

  // 9. Fallback if inside a physical building on any route.
  if (input.insideBuilding && getEndpointRoomByRoomId(input.routeRoomId)) {
    return input.routeRoomId;
  }

  return null;
}

export interface ShouldShowUniversalRoomHudInput {
  activeRoomId: string | null;
  hudHidden: boolean;
  showRoomStage: boolean;
  portalState: PortalTransitionState;
  inTransit?: boolean;
}

/**
 * Coordinates UniversalRoomHud visibility with `hudHidden`, `showRoomStage`,
 * and portal transitions. Never leaves the HUD stuck hidden after a cancelled
 * or failed portal transition (`idle` / `cancelled` immediately allow display).
 */
export function shouldShowUniversalRoomHud(input: ShouldShowUniversalRoomHudInput): boolean {
  if (!input.activeRoomId) return false;
  if (input.hudHidden) return false;
  if (input.showRoomStage) return false;
  if (input.inTransit) return false;
  if (
    input.portalState === 'preparing' ||
    input.portalState === 'approaching' ||
    input.portalState === 'expanding' ||
    input.portalState === 'open'
  ) {
    return false;
  }
  return true;
}

/** Coalescing equality check ignoring 60Hz sub-meter coordinate/heading jitter. */
export function isSameOrientationForHud(
  a: NocturneOrientationSnapshot | null,
  b: NocturneOrientationSnapshot | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.cameraMode === b.cameraMode &&
    a.districtId === b.districtId &&
    a.districtName === b.districtName &&
    a.buildingName === b.buildingName &&
    a.floorIndex === b.floorIndex &&
    a.floorLabel === b.floorLabel &&
    a.roomName === b.roomName &&
    a.insideBuilding === b.insideBuilding &&
    (a.nearbyInteractable?.id ?? null) === (b.nearbyInteractable?.id ?? null) &&
    (a.nearbyInteractable?.actionLabel ?? null) === (b.nearbyInteractable?.actionLabel ?? null) &&
    (a.activeElevator?.elevatorId ?? null) === (b.activeElevator?.elevatorId ?? null) &&
    (a.activeElevator?.currentFloor ?? null) === (b.activeElevator?.currentFloor ?? null) &&
    (a.activeElevator?.targetFloor ?? null) === (b.activeElevator?.targetFloor ?? null) &&
    (a.activeElevator?.moving ?? false) === (b.activeElevator?.moving ?? false) &&
    (a.activeElevator?.doorOpen ?? false) === (b.activeElevator?.doorOpen ?? false)
  );
}

/** Equality check preventing redundant React renders on duplicate camera snapshots. */
export function isSameCameraStateForHud(
  a: CameraStateSnapshot | null,
  b: CameraStateSnapshot | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.inBuilding === b.inBuilding &&
    a.districtId === b.districtId &&
    a.roomId === b.roomId &&
    a.activePreset === b.activePreset &&
    a.canReturn === b.canReturn &&
    a.transitioning === b.transitioning &&
    a.inspectionLabel === b.inspectionLabel
  );
}

/** Equality check preventing redundant renders on duplicate atlas progress ticks. */
export function isSameAtlasStateForHud(
  a: AtlasStateSnapshot | null,
  b: AtlasStateSnapshot | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.state === b.state &&
    a.uiMode === b.uiMode &&
    a.selectedDistrictId === b.selectedDistrictId &&
    a.selectedFloorIndex === b.selectedFloorIndex &&
    a.selectedRoomId === b.selectedRoomId &&
    a.activeBuildingName === b.activeBuildingName &&
    a.activeRoomName === b.activeRoomName
  );
}

/** Find the first registered room on the specified building floor for floor switching. */
export function resolveFirstRoomOnFloor(
  districtId: MasterplanDistrictId,
  floorIndex: number,
): string | null {
  const match = NOCTURNE_ENDPOINT_ROOMS.find(
    (room) => room.districtId === districtId && room.floorIndex === floorIndex,
  );
  return match?.roomId ?? null;
}

/** Human-readable label for portal transition status in the HUD status strip. */
export function formatPortalStatusLabel(
  portalState: PortalTransitionState,
  isWorkspaceVisible: boolean,
): string {
  if (isWorkspaceVisible || portalState === 'open') return 'Open';
  switch (portalState) {
    case 'preparing':
      return 'Preparing';
    case 'approaching':
      return 'Approaching';
    case 'expanding':
      return 'Opening';
    case 'collapsing':
      return 'Closing';
    case 'returning':
      return 'Returning';
    case 'cancelled':
      return 'Cancelled';
    case 'idle':
    default:
      return 'Idle';
  }
}

/** Human-readable label for realtime connection status with safe fallback. */
export function formatRealtimeStatusLabel(
  status: RealtimeConnectionStatus | undefined,
  onlineCount: number | undefined,
  worldFallback: boolean,
): string {
  if (worldFallback) return '2D Fallback';
  if (!status || status === 'disconnected') return 'Local';
  if (status === 'connecting') return 'Connecting';
  if (status === 'reconnecting') return 'Reconnecting';
  if (status === 'unavailable') return 'Offline';
  const count = Math.max(0, onlineCount ?? 0);
  return count > 0 ? `Live · ${count}` : 'Live';
}
