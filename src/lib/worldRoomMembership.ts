/**
 * Pure World-aware realtime room membership resolver.
 *
 * Zero React / DOM / Three.js imports so social location transitions,
 * project-scope preservation, building-to-building handoffs, and join-rejection
 * recovery are deterministically unit-testable via `node --test`.
 *
 * Core invariants:
 * - Application route changes NEVER dictate public social room scopes.
 * - Physical World location membership resolves through `worldSocialLocationRegistry`
 *   (falling back to `public:<districtId>`).
 * - Entering a project workspace switches membership to the authorized `project:<slug>`
 *   scope while keeping physical World location metadata intact.
 * - Moving in World while inside a project workspace preserves `project:<slug>` membership.
 */

import type { MasterplanDistrictId } from './nocturneMasterplan.ts';
import {
  isPublicRoomScope,
  type PhysicalLocationKind,
} from './nocturneRealtime.ts';
import { buildAtriumLocationId } from './worldLocationIdentity.ts';
import {
  buildProjectRoomScope,
  buildPublicDistrictRoomScope,
  getSocialLocationById,
} from './worldSocialLocationRegistry.ts';

export const DEFAULT_WORLD_DISTRICT_ID: MasterplanDistrictId = 'central-nexus';
export const DEFAULT_WORLD_ROOM_ID = buildAtriumLocationId(DEFAULT_WORLD_DISTRICT_ID);
export const DEFAULT_WORLD_ROOM_SCOPE = buildPublicDistrictRoomScope(DEFAULT_WORLD_DISTRICT_ID);

export interface PhysicalWorldRoomLocation {
  districtId: MasterplanDistrictId;
  roomId: string;
  locationKind?: PhysicalLocationKind;
  buildingId?: string;
  stationId?: string;
}

export interface RoomMembershipTarget {
  roomScope: string;
  districtId: MasterplanDistrictId;
  roomId: string;
  locationKind?: PhysicalLocationKind;
  buildingId?: string;
  stationId?: string;
  isProjectScoped: boolean;
}

export function createDefaultRoomMembership(): RoomMembershipTarget {
  return {
    roomScope: DEFAULT_WORLD_ROOM_SCOPE,
    districtId: DEFAULT_WORLD_DISTRICT_ID,
    roomId: DEFAULT_WORLD_ROOM_ID,
    isProjectScoped: false,
  };
}

/**
 * Resolve the authoritative public realtime room scope for a physical World location.
 * Checks the curated social World location registry first, then falls back to the
 * canonical district public scope (`public:<districtId>`).
 */
export function resolveSocialRoomScopeForLocation(location: {
  districtId: MasterplanDistrictId;
  locationId?: string | null;
}): string {
  if (typeof location.locationId === 'string' && location.locationId.length > 0) {
    const socialLoc = getSocialLocationById(location.locationId);
    if (socialLoc && isPublicRoomScope(socialLoc.roomScope)) {
      return socialLoc.roomScope;
    }
  }
  return buildPublicDistrictRoomScope(location.districtId);
}

/**
 * Resolve the desired realtime room membership from physical World location and
 * optional active project workspace slug.
 */
export function resolveWorldRoomMembershipTarget(input: {
  physicalLocation: PhysicalWorldRoomLocation | null;
  projectSlug: string | null;
}): RoomMembershipTarget {
  const { physicalLocation, projectSlug } = input;
  const projectScope = projectSlug ? buildProjectRoomScope(projectSlug) : null;

  if (projectScope) {
    const districtId: MasterplanDistrictId = physicalLocation?.districtId ?? 'project-district';
    const roomId = physicalLocation?.roomId || buildAtriumLocationId(districtId);
    return {
      roomScope: projectScope,
      districtId,
      roomId,
      ...(physicalLocation?.locationKind ? { locationKind: physicalLocation.locationKind } : {}),
      ...(physicalLocation?.buildingId ? { buildingId: physicalLocation.buildingId } : {}),
      ...(physicalLocation?.stationId ? { stationId: physicalLocation.stationId } : {}),
      isProjectScoped: true,
    };
  }

  if (physicalLocation) {
    return {
      roomScope: resolveSocialRoomScopeForLocation({
        districtId: physicalLocation.districtId,
        locationId: physicalLocation.roomId,
      }),
      districtId: physicalLocation.districtId,
      roomId: physicalLocation.roomId,
      ...(physicalLocation.locationKind ? { locationKind: physicalLocation.locationKind } : {}),
      ...(physicalLocation.buildingId ? { buildingId: physicalLocation.buildingId } : {}),
      ...(physicalLocation.stationId ? { stationId: physicalLocation.stationId } : {}),
      isProjectScoped: false,
    };
  }

  return createDefaultRoomMembership();
}

/**
 * Returns true when a `room:join` frame is required to keep server room membership
 * and canonical location metadata strictly synchronized with the client state.
 */
export function hasRoomMembershipChanged(
  current: RoomMembershipTarget | null,
  next: RoomMembershipTarget,
): boolean {
  if (!current) return true;
  return (
    current.roomScope !== next.roomScope ||
    current.districtId !== next.districtId ||
    current.roomId !== next.roomId ||
    current.locationKind !== next.locationKind ||
    current.buildingId !== next.buildingId ||
    current.stationId !== next.stationId
  );
}

/**
 * Reconcile client room state when the server emits `room:error`.
 * - Rejecting an optimistic `room:join` restores the last confirmed membership.
 * - An error on an already-confirmed `project:*` scope signals possible membership
 *   eviction so the server's fallback `room:history` is accepted cleanly.
 */
export function computeMembershipAfterJoinError(
  confirmed: RoomMembershipTarget,
  active: RoomMembershipTarget,
  errorRoomScope: string,
): { nextActive: RoomMembershipTarget; pendingProjectEviction: boolean; reverted: boolean } {
  if (errorRoomScope === active.roomScope && active.roomScope !== confirmed.roomScope) {
    return {
      nextActive: confirmed,
      pendingProjectEviction: false,
      reverted: true,
    };
  }
  if (errorRoomScope === confirmed.roomScope && !isPublicRoomScope(confirmed.roomScope)) {
    return {
      nextActive: active,
      pendingProjectEviction: true,
      reverted: false,
    };
  }
  return {
    nextActive: active,
    pendingProjectEviction: false,
    reverted: false,
  };
}
