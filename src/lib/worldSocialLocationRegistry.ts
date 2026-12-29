/**
 * Dedicated Social World Location Registry.
 *
 * Pure TypeScript module (zero React / Three.js / DOM / DB imports).
 *
 * Architectural boundary:
 * - Separate from `nocturneEndpointRegistry.ts`, which maps Draftwork application routes.
 * - Reuses the 9 existing Nocturne `MasterplanDistrictId` identifiers.
 * - Reuses existing canonical physical location ID builders from `worldLocationIdentity.ts`.
 * - Reuses existing realtime room scopes (`public:<districtId>` and `project:<slug>`)
 *   and authorization semantics enforced by `server/realtimeHub.ts` and `workers/src/realtimeDo.ts`.
 * - Derives all coordinates and spawn poses directly from `MEGABUILDING_SPECS`,
 *   `getPlazaSpawnWorld`, and `MAGLEV_STATIONS` (single source of truth).
 */

import {
  MASTERPLAN_DISTRICTS,
  WORLD_ENVELOPE,
  type MasterplanDistrictId,
} from './nocturneMasterplan.ts';
import {
  getMegabuildingSpec,
  getPlazaSpawnWorld,
  type MegabuildingSpec,
} from './nocturneBuildingSpecs.ts';
import {
  MAGLEV_PLATFORM_Y,
  getStationByDistrict,
} from './nocturneTransit.ts';
import {
  extractProjectSlugFromScope,
  isPublicRoomScope,
  isValidPhysicalLocationId,
  isValidRoomScope,
} from './nocturneRealtime.ts';
import {
  buildAtriumLocationId,
  buildPlazaLocationId,
  buildTransitPlatformLocationId,
  isValidMasterplanDistrictId,
} from './worldLocationIdentity.ts';
import {
  isDynamicRouteTemplate,
  isRecognizedEndpointUrl,
} from './nocturneEndpointRegistry.ts';
import {
  DRAFTWORK_CAFETERIA_DISPLAY_NAME,
  DRAFTWORK_CAFETERIA_DISTRICT_ID,
  DRAFTWORK_CAFETERIA_ID,
  DRAFTWORK_CAFETERIA_ROOM_SCOPE,
  getDraftworkCafeteriaSpawnWorld,
  getDraftworkCafeteriaWorldCoords,
} from './draftworkCafeteria.ts';
import {
  DRAFTWORK_PARK_DISPLAY_NAME,
  DRAFTWORK_PARK_DISTRICT_ID,
  DRAFTWORK_PARK_ID,
  DRAFTWORK_PARK_ROOM_SCOPE,
  getDraftworkParkSpawnWorld,
  getDraftworkParkWorldCoords,
} from './draftworkPark.ts';

export type WorldLocationInteractionType =
  | 'gather'
  | 'social'
  | 'transit'
  | 'showcase'
  | 'collaborate'
  | 'learn';

export type WorldLocationVisibility = 'public' | 'members' | 'project-members';

export interface WorldLocationAccessRules {
  /** Whether a signed-in session is required to join/interact at this location. */
  requiresAuth: boolean;
  /** Whether active project membership (or owner/admin) is required (mirrors `canAccessRoom`). */
  requiresProjectMembership: boolean;
  /** Optional explicit role allow-list when further restricted. */
  allowedRoles?: readonly string[];
}

export interface WorldVec3 {
  x: number;
  y: number;
  z: number;
}

export interface WorldSpawnPose {
  position: WorldVec3;
  yawRad: number;
}

export interface WorldSocialLocationDefinition {
  /** Stable unique canonical location ID (never slugified from display labels). */
  id: string;
  /** Human-readable name displayed in social presence / location lists. */
  displayName: string;
  /** One of the 9 existing Nocturne masterplan district IDs. */
  districtId: MasterplanDistrictId;
  /** Authoritative world-space anchor coordinates (metres, Y-up). */
  coordinates: WorldVec3;
  /** Grounded/safe arrival spawn position and heading (radians). */
  spawn: WorldSpawnPose;
  /** Primary social/spatial interaction affordance. */
  interactionType: WorldLocationInteractionType;
  /** Visibility classification aligned with realtime access checks. */
  visibility: WorldLocationVisibility;
  /** Access enforcement rules matching `server/realtimeHub.ts` / `workers/src/realtimeDo.ts`. */
  access: WorldLocationAccessRules;
  /** Associated realtime room scope (`public:<districtId>` or `project:<slug>`). */
  roomScope: string;
  /** Optional linked Draftwork application route (`null` for pure physical locations). */
  linkedRoute: string | null;
}

export const VALID_INTERACTION_TYPES: ReadonlySet<WorldLocationInteractionType> = new Set([
  'gather',
  'social',
  'transit',
  'showcase',
  'collaborate',
  'learn',
]);

export const VALID_LOCATION_VISIBILITIES: ReadonlySet<WorldLocationVisibility> = new Set([
  'public',
  'members',
  'project-members',
]);

const PUBLIC_ACCESS_RULES: WorldLocationAccessRules = Object.freeze({
  requiresAuth: true,
  requiresProjectMembership: false,
});

const PROJECT_ACCESS_RULES: WorldLocationAccessRules = Object.freeze({
  requiresAuth: true,
  requiresProjectMembership: true,
});

const MAX_DISPLAY_NAME_LEN = 80;
const WORLD_HALF_X = WORLD_ENVELOPE.widthM * 0.5;
const WORLD_HALF_Z = WORLD_ENVELOPE.lengthM * 0.5;
const MIN_WORLD_Y = -20;
const MAX_WORLD_Y = WORLD_ENVELOPE.maxMegacityTowerHeightM;

/** Canonical public realtime room scope for a Nocturne masterplan district. */
export function buildPublicDistrictRoomScope(districtId: MasterplanDistrictId): string {
  return `public:${districtId}`;
}

/**
 * Canonical project collaboration realtime room scope (`project:<slug>`).
 * Returns `null` when the supplied slug is invalid so callers never fabricate scopes.
 */
export function buildProjectRoomScope(projectSlug: string): string | null {
  if (typeof projectSlug !== 'string') return null;
  const trimmed = projectSlug.trim().toLowerCase();
  if (!trimmed) return null;
  const scope = `project:${trimmed}`;
  return isValidRoomScope(scope) ? scope : null;
}

function roundM(value: number): number {
  return Number(value.toFixed(3));
}

function derivePlazaLocation(
  districtId: MasterplanDistrictId,
  displayName: string,
  interactionType: WorldLocationInteractionType,
  linkedRoute: string | null,
): WorldSocialLocationDefinition {
  const spawnWorld = getPlazaSpawnWorld(districtId);
  const position: WorldVec3 = {
    x: roundM(spawnWorld.x),
    y: roundM(spawnWorld.y),
    z: roundM(spawnWorld.z),
  };

  return {
    id: buildPlazaLocationId(districtId),
    displayName,
    districtId,
    coordinates: position,
    spawn: {
      position,
      yawRad: roundM(spawnWorld.yaw),
    },
    interactionType,
    visibility: 'public',
    access: PUBLIC_ACCESS_RULES,
    roomScope: buildPublicDistrictRoomScope(districtId),
    linkedRoute,
  };
}

function deriveAtriumSpawn(spec: MegabuildingSpec): WorldSpawnPose {
  const inset = Math.min(8, Math.min(spec.atriumWidthM, spec.atriumDepthM) * 0.28);
  let dx = 0;
  let dz = 0;
  if (spec.entranceSide === 'north') dz = -inset;
  else if (spec.entranceSide === 'south') dz = inset;
  else if (spec.entranceSide === 'west') dx = -inset;
  else if (spec.entranceSide === 'east') dx = inset;

  return {
    position: {
      x: roundM(spec.worldCenterX + dx),
      y: 0,
      z: roundM(spec.worldCenterZ + dz),
    },
    yawRad: roundM(spec.plazaSpawnLocal.yaw),
  };
}

function deriveAtriumLocation(
  districtId: MasterplanDistrictId,
  displayName: string,
  interactionType: WorldLocationInteractionType,
  linkedRoute: string | null,
): WorldSocialLocationDefinition {
  const spec = getMegabuildingSpec(districtId);
  return {
    id: buildAtriumLocationId(districtId),
    displayName,
    districtId,
    coordinates: {
      x: roundM(spec.worldCenterX),
      y: 0,
      z: roundM(spec.worldCenterZ),
    },
    spawn: deriveAtriumSpawn(spec),
    interactionType,
    visibility: 'public',
    access: PUBLIC_ACCESS_RULES,
    roomScope: buildPublicDistrictRoomScope(districtId),
    linkedRoute,
  };
}

function deriveCentralTransitPlatformLocation(): WorldSocialLocationDefinition {
  const station = getStationByDistrict('central-nexus');
  return {
    id: buildTransitPlatformLocationId(station.id),
    displayName: `${station.name} Platform`,
    districtId: station.districtId,
    coordinates: {
      x: roundM(station.x),
      y: roundM(MAGLEV_PLATFORM_Y),
      z: roundM(station.z),
    },
    spawn: {
      position: {
        x: roundM(station.platformSpawn.x),
        y: roundM(station.platformSpawn.y),
        z: roundM(station.platformSpawn.z),
      },
      yawRad: roundM(station.platformSpawn.yaw),
    },
    interactionType: 'transit',
    visibility: 'public',
    access: PUBLIC_ACCESS_RULES,
    roomScope: buildPublicDistrictRoomScope(station.districtId),
    linkedRoute: null,
  };
}

function deriveDraftworkCafeteriaLocation(): WorldSocialLocationDefinition {
  const spec = getMegabuildingSpec(DRAFTWORK_CAFETERIA_DISTRICT_ID);
  const coords = getDraftworkCafeteriaWorldCoords(spec.worldCenterX, spec.worldCenterZ);
  const spawn = getDraftworkCafeteriaSpawnWorld(spec.worldCenterX, spec.worldCenterZ);
  return {
    id: DRAFTWORK_CAFETERIA_ID,
    displayName: DRAFTWORK_CAFETERIA_DISPLAY_NAME,
    districtId: DRAFTWORK_CAFETERIA_DISTRICT_ID,
    coordinates: coords,
    spawn: {
      position: { x: spawn.x, y: spawn.y, z: spawn.z },
      yawRad: spawn.yaw,
    },
    interactionType: 'social',
    visibility: 'public',
    access: PUBLIC_ACCESS_RULES,
    roomScope: DRAFTWORK_CAFETERIA_ROOM_SCOPE,
    linkedRoute: '/community',
  };
}

function deriveDraftworkParkLocation(): WorldSocialLocationDefinition {
  const spec = getMegabuildingSpec(DRAFTWORK_PARK_DISTRICT_ID);
  const coords = getDraftworkParkWorldCoords(spec.worldCenterX, spec.worldCenterZ);
  const spawn = getDraftworkParkSpawnWorld(spec.worldCenterX, spec.worldCenterZ);
  return {
    id: DRAFTWORK_PARK_ID,
    displayName: DRAFTWORK_PARK_DISPLAY_NAME,
    districtId: DRAFTWORK_PARK_DISTRICT_ID,
    coordinates: coords,
    spawn: {
      position: { x: spawn.x, y: spawn.y, z: spawn.z },
      yawRad: spawn.yaw,
    },
    interactionType: 'social',
    visibility: 'public',
    access: PUBLIC_ACCESS_RULES,
    roomScope: DRAFTWORK_PARK_ROOM_SCOPE,
    linkedRoute: '/community',
  };
}

/**
 * Curated, small registry of persistent social World locations spanning all 9
 * existing Nocturne masterplan districts.
 *
 * Project-scoped collaboration spaces are NOT hardcoded here with fake slugs;
 * resolve them dynamically via `resolveProjectCollaborationLocation(projectSlug)`.
 */
export const WORLD_SOCIAL_LOCATIONS: readonly WorldSocialLocationDefinition[] = Object.freeze([
  derivePlazaLocation('central-nexus', 'Central Nexus Plaza', 'gather', null),
  deriveAtriumLocation('central-nexus', 'Grand Civic Atrium', 'gather', '/'),
  deriveCentralTransitPlatformLocation(),
  derivePlazaLocation('project-district', 'Project District Plaza', 'collaborate', '/discover'),
  derivePlazaLocation('task-court', 'Task Court Plaza', 'gather', '/dashboard'),
  derivePlazaLocation('archive', 'Archive Plaza', 'social', '/repositories'),
  derivePlazaLocation('observatory', 'Observatory Plaza', 'showcase', '/roadmap'),
  deriveDraftworkParkLocation(),
  deriveAtriumLocation('commons', 'Commons Gathering Courtyard', 'social', '/network'),
  deriveDraftworkCafeteriaLocation(),
  derivePlazaLocation('frontier', 'Frontier Arena Plaza', 'showcase', '/gaming'),
  derivePlazaLocation('exchange', 'Exchange Plaza', 'social', '/wallet'),
  derivePlazaLocation('the-academy', 'Academy Quad Plaza', 'learn', '/academy'),
]);

const LOCATIONS_BY_ID: ReadonlyMap<string, WorldSocialLocationDefinition> = new Map(
  WORLD_SOCIAL_LOCATIONS.map((loc) => [loc.id, loc]),
);

export function getSocialLocationById(id: string): WorldSocialLocationDefinition | undefined {
  return LOCATIONS_BY_ID.get(id);
}

export function getSocialLocationsByDistrict(
  districtId: MasterplanDistrictId,
): WorldSocialLocationDefinition[] {
  return WORLD_SOCIAL_LOCATIONS.filter((loc) => loc.districtId === districtId);
}

export function getSocialLocationsByRoomScope(roomScope: string): WorldSocialLocationDefinition[] {
  return WORLD_SOCIAL_LOCATIONS.filter((loc) => loc.roomScope === roomScope);
}

export function getPublicSocialLocations(): WorldSocialLocationDefinition[] {
  return WORLD_SOCIAL_LOCATIONS.filter((loc) => loc.visibility === 'public');
}

/**
 * Resolve a private project-collaboration social location anchored inside the
 * Project District Pavilion, reusing the existing `project:<slug>` realtime scope.
 * Returns `null` for missing, unsafe, or non-canonical project slugs.
 */
export function resolveProjectCollaborationLocation(
  projectSlug: string,
  options?: { displayName?: string },
): WorldSocialLocationDefinition | null {
  const roomScope = buildProjectRoomScope(projectSlug);
  if (!roomScope) return null;
  const normalizedSlug = extractProjectSlugFromScope(roomScope);
  if (!normalizedSlug || !isValidPhysicalLocationId(roomScope)) return null;

  const spec = getMegabuildingSpec('project-district');
  const label = options?.displayName?.trim()
    ? options.displayName.trim().slice(0, MAX_DISPLAY_NAME_LEN)
    : `Project Room · ${normalizedSlug}`;
  const candidateRoute = `/projects/${encodeURIComponent(normalizedSlug)}`;

  return {
    id: roomScope,
    displayName: label,
    districtId: 'project-district',
    coordinates: {
      x: roundM(spec.worldCenterX),
      y: 0,
      z: roundM(spec.worldCenterZ),
    },
    spawn: deriveAtriumSpawn(spec),
    interactionType: 'collaborate',
    visibility: 'project-members',
    access: PROJECT_ACCESS_RULES,
    roomScope,
    linkedRoute: isRecognizedEndpointUrl(candidateRoute) ? candidateRoute : null,
  };
}

export interface WorldSocialLocationValidationResult {
  valid: boolean;
  count: number;
  errors: string[];
}

function isFiniteVec3InWorldBounds(v: WorldVec3 | undefined): boolean {
  if (!v) return false;
  if (!Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.z)) return false;
  return (
    Math.abs(v.x) <= WORLD_HALF_X &&
    Math.abs(v.z) <= WORLD_HALF_Z &&
    v.y >= MIN_WORLD_Y &&
    v.y <= MAX_WORLD_Y
  );
}

function isSafeLinkedRoute(route: string): boolean {
  if (!route.startsWith('/') || route.startsWith('//') || route.includes('\\')) return false;
  if (/[\u0000-\u001f\u007f]/.test(route)) return false;
  if (isDynamicRouteTemplate(route)) return false;
  return isRecognizedEndpointUrl(route);
}

export function validateWorldSocialLocationRegistry(
  locations: readonly WorldSocialLocationDefinition[] = WORLD_SOCIAL_LOCATIONS,
  options: { requireAllDistricts?: boolean } = {},
): WorldSocialLocationValidationResult {
  const requireAllDistricts = options.requireAllDistricts ?? true;
  const errors: string[] = [];

  if (locations.length === 0) {
    errors.push('Registry must contain at least one social World location.');
  }

  const seenIds = new Set<string>();
  const coveredDistricts = new Set<MasterplanDistrictId>();

  for (let i = 0; i < locations.length; i++) {
    const loc = locations[i];
    const ref = loc?.id ? `"${loc.id}"` : `index ${i}`;

    if (!isValidPhysicalLocationId(loc.id)) {
      errors.push(`Location ${ref}: invalid canonical ID format.`);
    } else if (seenIds.has(loc.id)) {
      errors.push(`Location ${ref}: duplicate location ID.`);
    } else {
      seenIds.add(loc.id);
    }

    if (
      typeof loc.displayName !== 'string' ||
      loc.displayName.trim().length === 0 ||
      loc.displayName.trim().length > MAX_DISPLAY_NAME_LEN
    ) {
      errors.push(`Location ${ref}: displayName must be a non-empty string (max ${MAX_DISPLAY_NAME_LEN} chars).`);
    }

    if (!isValidMasterplanDistrictId(loc.districtId)) {
      errors.push(`Location ${ref}: invalid masterplan districtId "${String(loc.districtId)}".`);
    } else {
      coveredDistricts.add(loc.districtId);
    }

    if (!isFiniteVec3InWorldBounds(loc.coordinates)) {
      errors.push(`Location ${ref}: coordinates must be finite and within Nocturne world bounds.`);
    }

    if (!isFiniteVec3InWorldBounds(loc.spawn?.position)) {
      errors.push(`Location ${ref}: spawn.position must be finite and within Nocturne world bounds.`);
    }

    if (typeof loc.spawn?.yawRad !== 'number' || !Number.isFinite(loc.spawn.yawRad)) {
      errors.push(`Location ${ref}: spawn.yawRad must be a finite number.`);
    }

    if (!VALID_INTERACTION_TYPES.has(loc.interactionType)) {
      errors.push(`Location ${ref}: invalid interactionType "${String(loc.interactionType)}".`);
    }

    if (!VALID_LOCATION_VISIBILITIES.has(loc.visibility)) {
      errors.push(`Location ${ref}: invalid visibility "${String(loc.visibility)}".`);
    }

    if (!isValidRoomScope(loc.roomScope)) {
      errors.push(`Location ${ref}: invalid realtime roomScope "${String(loc.roomScope)}".`);
    } else if (loc.visibility === 'public') {
      if (!isPublicRoomScope(loc.roomScope)) {
        errors.push(`Location ${ref}: public location must use a public:* roomScope.`);
      }
      if (loc.access?.requiresProjectMembership) {
        errors.push(`Location ${ref}: public location cannot require project membership.`);
      }
    } else if (loc.visibility === 'project-members') {
      if (!extractProjectSlugFromScope(loc.roomScope)) {
        errors.push(`Location ${ref}: project-members location must use a project:<slug> roomScope.`);
      }
      if (!loc.access?.requiresAuth || !loc.access?.requiresProjectMembership) {
        errors.push(`Location ${ref}: project-members location must require auth and project membership.`);
      }
    } else if (loc.visibility === 'members') {
      if (!loc.access?.requiresAuth) {
        errors.push(`Location ${ref}: members location must require auth.`);
      }
      if (loc.access?.requiresProjectMembership) {
        errors.push(`Location ${ref}: members location cannot require project membership.`);
      }
      if (!isPublicRoomScope(loc.roomScope)) {
        errors.push(`Location ${ref}: members location must use a public:* roomScope.`);
      }
    }

    if (loc.access?.allowedRoles !== undefined) {
      if (
        !Array.isArray(loc.access.allowedRoles) ||
        loc.access.allowedRoles.length === 0 ||
        loc.access.allowedRoles.some((r) => typeof r !== 'string' || !r.trim())
      ) {
        errors.push(`Location ${ref}: access.allowedRoles must be a non-empty array of strings when set.`);
      }
    }

    if (loc.linkedRoute !== null) {
      if (typeof loc.linkedRoute !== 'string' || !isSafeLinkedRoute(loc.linkedRoute)) {
        errors.push(`Location ${ref}: linkedRoute "${String(loc.linkedRoute)}" is invalid or unrecognized.`);
      }
    }
  }

  if (requireAllDistricts) {
    for (const district of MASTERPLAN_DISTRICTS) {
      if (!coveredDistricts.has(district.id)) {
        errors.push(`Missing social World location coverage for district "${district.id}".`);
      }
    }
  }

  return {
    valid: errors.length === 0,
    count: locations.length,
    errors,
  };
}
