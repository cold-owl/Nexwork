/**
 * Authoritative physical World location identity resolver.
 *
 * Pure TypeScript module (zero Three.js / DOM / React imports).
 *
 * Core invariants:
 * - Canonical room/location IDs are NEVER derived by slugifying display labels.
 * - Application route identity (`route: string | null`) is kept separate from
 *   physical World location identity (`locationId`, `locationKind`, `districtId`).
 * - Locations outside registered application workrooms (atrium halls, civic plazas,
 *   underground transit concourses, maglev platforms, exterior district grounds)
 *   have deterministic, stable canonical IDs and remain navigable in World.
 * - Invalid or legacy slugified IDs fail safely without triggering broken navigation.
 */

import {
  MASTERPLAN_DISTRICTS,
  type MasterplanDistrictId,
} from './nocturneMasterplan.ts';
import {
  getConcreteNavigationRoute,
  getEndpointRoomByRoomId,
  type SpatialEndpointRoom,
} from './nocturneEndpointRegistry.ts';
import {
  getStationByDistrict,
  getStationById,
} from './nocturneTransit.ts';
import {
  CANONICAL_LOCATION_ID_PATTERN,
  isValidPhysicalLocationId,
  isValidPhysicalLocationKind,
  type PhysicalLocationKind,
} from './nocturneRealtime.ts';
import {
  DRAFTWORK_CAFETERIA_DISPLAY_NAME,
  DRAFTWORK_CAFETERIA_ID,
} from './draftworkCafeteria.ts';
import {
  DRAFTWORK_PARK_DISPLAY_NAME,
  DRAFTWORK_PARK_ID,
} from './draftworkPark.ts';

export {
  CANONICAL_LOCATION_ID_PATTERN,
  isValidPhysicalLocationId,
  isValidPhysicalLocationKind,
  type PhysicalLocationKind,
};

const VALID_DISTRICT_IDS = new Set<MasterplanDistrictId>(
  MASTERPLAN_DISTRICTS.map((d) => d.id),
);

export function isValidMasterplanDistrictId(value: unknown): value is MasterplanDistrictId {
  return typeof value === 'string' && VALID_DISTRICT_IDS.has(value as MasterplanDistrictId);
}

export function buildBuildingId(districtId: MasterplanDistrictId): string {
  return `bldg-${districtId}`;
}

export function buildAtriumLocationId(districtId: MasterplanDistrictId): string {
  return `${districtId}:r:atrium`;
}

export function buildPlazaLocationId(districtId: MasterplanDistrictId): string {
  return `plaza:${districtId}`;
}

export function buildTransitConcourseLocationId(stationId: string): string {
  return `transit:${stationId}:concourse`;
}

export function buildTransitPlatformLocationId(stationId: string): string {
  return `transit:${stationId}:platform`;
}

export function buildExteriorLocationId(districtId: MasterplanDistrictId): string {
  return `exterior:${districtId}`;
}

export interface ResolvePhysicalWorldLocationInput {
  districtId: MasterplanDistrictId;
  insideBuilding: boolean;
  /** Authoritative room ID from building room spec / endpoint registry (never a display label). */
  roomId?: string | null;
  buildingId?: string | null;
  floorIndex?: number;
  playerY?: number;
  stationId?: string | null;
  distToStationM?: number;
  nearPlaza?: boolean;
}

export interface ResolvedPhysicalWorldLocation {
  locationId: string;
  locationKind: PhysicalLocationKind;
  districtId: MasterplanDistrictId;
  buildingId?: string;
  stationId?: string;
  floorIndex: number;
  isRegisteredRoom: boolean;
}

/**
 * Resolve a player's live physical coordinates & building membership into a stable,
 * canonical World location identity without ever slugifying display labels.
 */
export function resolvePhysicalWorldLocation(
  input: ResolvePhysicalWorldLocationInput,
): ResolvedPhysicalWorldLocation {
  const districtId: MasterplanDistrictId = isValidMasterplanDistrictId(input.districtId)
    ? input.districtId
    : 'central-nexus';

  if (input.insideBuilding) {
    const candidateRoom =
      typeof input.roomId === 'string' ? getEndpointRoomByRoomId(input.roomId) : undefined;
    if (candidateRoom) {
      return {
        locationId: candidateRoom.roomId,
        locationKind: 'room',
        districtId: candidateRoom.districtId,
        buildingId: candidateRoom.buildingId,
        floorIndex: candidateRoom.floorIndex,
        isRegisteredRoom: true,
      };
    }

    if (input.roomId === DRAFTWORK_CAFETERIA_ID) {
      return {
        locationId: DRAFTWORK_CAFETERIA_ID,
        locationKind: 'atrium',
        districtId: 'commons',
        buildingId: buildBuildingId('commons'),
        floorIndex: 0,
        isRegisteredRoom: false,
      };
    }

    const fallbackBuildingId =
      input.buildingId && isValidPhysicalLocationId(input.buildingId)
        ? input.buildingId
        : buildBuildingId(districtId);
    const atriumId = buildAtriumLocationId(districtId);
    return {
      locationId: atriumId,
      locationKind: 'atrium',
      districtId,
      buildingId: fallbackBuildingId,
      floorIndex: typeof input.floorIndex === 'number' && Number.isFinite(input.floorIndex)
        ? input.floorIndex
        : 0,
      isRegisteredRoom: false,
    };
  }

  const station =
    (typeof input.stationId === 'string' ? getStationById(input.stationId) : undefined) ??
    getStationByDistrict(districtId);

  if (typeof input.playerY === 'number' && Number.isFinite(input.playerY)) {
    if (input.playerY <= -2.2) {
      return {
        locationId: buildTransitConcourseLocationId(station.id),
        locationKind: 'transit-concourse',
        districtId,
        stationId: station.id,
        floorIndex: -1,
        isRegisteredRoom: false,
      };
    }
    if (
      input.playerY >= 5.5 &&
      typeof input.distToStationM === 'number' &&
      Number.isFinite(input.distToStationM) &&
      input.distToStationM < 42
    ) {
      return {
        locationId: buildTransitPlatformLocationId(station.id),
        locationKind: 'transit-platform',
        districtId,
        stationId: station.id,
        floorIndex: 2,
        isRegisteredRoom: false,
      };
    }
  }

  if (input.nearPlaza !== false) {
    return {
      locationId: buildPlazaLocationId(districtId),
      locationKind: 'plaza',
      districtId,
      floorIndex: 0,
      isRegisteredRoom: false,
    };
  }

  return {
    locationId: buildExteriorLocationId(districtId),
    locationKind: 'exterior',
    districtId,
    floorIndex: 0,
    isRegisteredRoom: false,
  };
}

export interface ParsedNonRoomLocation {
  kind: Exclude<PhysicalLocationKind, 'room'>;
  districtId: MasterplanDistrictId;
  buildingId?: string;
  stationId?: string;
}

/**
 * Strictly parse canonical non-workroom location IDs (`plaza:<district>`,
 * `exterior:<district>`, `<district>:r:atrium`, `transit:<station>:concourse`,
 * `transit:<station>:platform`). Rejects arbitrary strings and legacy label slugs.
 */
export function parseNonRoomPhysicalLocationId(locationId: string): ParsedNonRoomLocation | null {
  if (!isValidPhysicalLocationId(locationId)) return null;

  if (locationId.startsWith('plaza:')) {
    const districtId = locationId.slice('plaza:'.length);
    if (!isValidMasterplanDistrictId(districtId)) return null;
    return { kind: 'plaza', districtId };
  }

  if (locationId.startsWith('exterior:')) {
    const districtId = locationId.slice('exterior:'.length);
    if (!isValidMasterplanDistrictId(districtId)) return null;
    return { kind: 'exterior', districtId };
  }

  if (locationId === DRAFTWORK_CAFETERIA_ID) {
    return { kind: 'atrium', districtId: 'commons', buildingId: buildBuildingId('commons') };
  }

  if (locationId.endsWith(':r:atrium')) {
    const districtId = locationId.slice(0, -':r:atrium'.length);
    if (!isValidMasterplanDistrictId(districtId)) return null;
    return { kind: 'atrium', districtId, buildingId: buildBuildingId(districtId) };
  }

  if (locationId.startsWith('transit:')) {
    const parts = locationId.split(':');
    if (parts.length !== 3) return null;
    const stationId = parts[1];
    const zone = parts[2];
    const station = getStationById(stationId);
    if (!station) return null;
    if (zone === 'concourse') {
      return { kind: 'transit-concourse', districtId: station.districtId, stationId: station.id };
    }
    if (zone === 'platform') {
      return { kind: 'transit-platform', districtId: station.districtId, stationId: station.id };
    }
  }

  return null;
}

function getDistrictDisplayName(districtId: MasterplanDistrictId): string {
  return MASTERPLAN_DISTRICTS.find((d) => d.id === districtId)?.name ?? districtId;
}

function formatNonRoomLabel(parsed: ParsedNonRoomLocation): string {
  const districtName = getDistrictDisplayName(parsed.districtId);
  if (parsed.kind === 'atrium') return `${districtName} · Atrium`;
  if (parsed.kind === 'plaza') return `${districtName} Plaza`;
  if (parsed.kind === 'exterior') return `${districtName} Exterior`;
  const station = parsed.stationId ? getStationById(parsed.stationId) : undefined;
  const stationLabel = station?.name ?? `${districtName} Station`;
  return parsed.kind === 'transit-platform'
    ? `${stationLabel} · Platform`
    : `${stationLabel} · Underground Concourse`;
}

export interface ParticipantLocationInput {
  roomId: string;
  districtId: string;
  locationKind?: PhysicalLocationKind;
  buildingId?: string;
  stationId?: string;
}

export type ResolvedParticipantLocation =
  | {
      ok: true;
      kind: 'room';
      locationId: string;
      districtId: MasterplanDistrictId;
      buildingId: string;
      room: SpatialEndpointRoom;
      label: string;
      /** Application route identity, strictly separate from physical World location identity. */
      route: string;
      travelMode: 'room';
    }
  | {
      ok: true;
      kind: Exclude<PhysicalLocationKind, 'room'>;
      locationId: string;
      districtId: MasterplanDistrictId;
      buildingId?: string;
      stationId?: string;
      label: string;
      /** Physical locations outside registered application workrooms carry no app route identity. */
      route: null;
      travelMode: 'plaza';
    }
  | {
      ok: false;
      reason: 'invalid-district' | 'invalid-location-id' | 'unknown-location';
    };

/**
 * Resolve another participant's broadcast location into a navigable target.
 * - Matches registered rooms strictly by canonical `roomId` (never by display name).
 * - Resolves non-workroom World locations (plazas, atriums, concourses, platforms, exteriors).
 * - Fails safely on unknown, malformed, or legacy label-slugified identifiers.
 */
export function resolveParticipantLocationTarget(
  input: ParticipantLocationInput,
): ResolvedParticipantLocation {
  if (!isValidMasterplanDistrictId(input.districtId)) {
    return { ok: false, reason: 'invalid-district' };
  }
  if (!isValidPhysicalLocationId(input.roomId)) {
    return { ok: false, reason: 'invalid-location-id' };
  }

  const room = getEndpointRoomByRoomId(input.roomId);
  if (room) {
    return {
      ok: true,
      kind: 'room',
      locationId: room.roomId,
      districtId: room.districtId,
      buildingId: room.buildingId,
      room,
      label: `${room.buildingName} · ${room.roomName}`,
      route: getConcreteNavigationRoute(room),
      travelMode: 'room',
    };
  }

  const parsedNonRoom = parseNonRoomPhysicalLocationId(input.roomId);
  if (parsedNonRoom) {
    const label =
      input.roomId === DRAFTWORK_CAFETERIA_ID
        ? `${DRAFTWORK_CAFETERIA_DISPLAY_NAME} · Commons Hall`
        : input.roomId === DRAFTWORK_PARK_ID
          ? `${DRAFTWORK_PARK_DISPLAY_NAME} · Commons`
          : formatNonRoomLabel(parsedNonRoom);
    return {
      ok: true,
      kind: parsedNonRoom.kind,
      locationId: input.roomId,
      districtId: parsedNonRoom.districtId,
      buildingId: parsedNonRoom.buildingId,
      stationId: parsedNonRoom.stationId,
      label,
      route: null,
      travelMode: 'plaza',
    };
  }

  return { ok: false, reason: 'unknown-location' };
}

/**
 * Derive a human-readable location label from authoritative registry records so
 * renaming a room/station label updates display text without changing identity.
 */
export function formatParticipantLocationLabel(input: ParticipantLocationInput): string {
  const resolved = resolveParticipantLocationTarget(input);
  if (resolved.ok) return resolved.label;
  if (isValidMasterplanDistrictId(input.districtId)) {
    return getDistrictDisplayName(input.districtId);
  }
  return 'Unknown location';
}
