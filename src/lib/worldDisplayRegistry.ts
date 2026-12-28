/**
 * NOCTURNE / NEXWORK — Unified World Display Registry (Diegetic Workspace Phase 1).
 *
 * Pure deterministic TypeScript single source of truth (zero React / Three.js / DOM imports).
 *
 * Describes every physical in-world display anchor across Nocturne's architectural rooms
 * by deriving directly from `NOCTURNE_ENDPOINT_ROOMS` and `MEGABUILDING_SPECS` — zero
 * duplicated route tables, zero per-room custom components, zero CSS3D route mounting.
 *
 * Displays are physical interaction anchors (portals into ordinary responsive React DOM
 * routes), NOT duplicate React pages or CanvasTexture screenshots.
 */

import type { MasterplanDistrictId } from './nocturneMasterplan';
import {
  NOCTURNE_ENDPOINT_ROOMS,
  getConcreteNavigationRoute,
  getEndpointRoomByRoomId,
  isRecognizedEndpointUrl,
  resolveEndpointRoomForUrl,
  type RoomArchetype,
  type SpatialEndpointRoom,
} from './nocturneEndpointRegistry';
import type { RoomCameraPresetId } from './nocturneCameraPresets';

export type WorldDisplayType =
  | 'monument-wall'
  | 'console-wall'
  | 'gallery-panel'
  | 'archive-folio'
  | 'ops-telemetry'
  | 'arena-board'
  | 'vault-slate'
  | 'academy-lectern';

export type WorldDisplayPreviewType =
  | 'directory'
  | 'kanban'
  | 'editorial'
  | 'timeline'
  | 'telemetry'
  | 'forum'
  | 'arena'
  | 'ledger'
  | 'curriculum'
  | 'auth'
  | 'settings';

export type WorldDisplayBezelTone =
  | 'civic-bronze'
  | 'studio-titanium'
  | 'ops-slate'
  | 'archive-walnut'
  | 'observatory-brass'
  | 'commons-oak'
  | 'arena-graphite'
  | 'exchange-marble'
  | 'academy-ash';

export interface WorldDisplayDestination {
  /** Canonical route pattern from `nocturneEndpointRegistry` (may include `:slug`/`:username` or query params). */
  route: string;
  /** Safe concrete destination route with no unresolved template parameters. */
  concreteRoute: string;
  /** Query-driven destination parameters parsed from `route` (e.g. `{ tab: 'tasks' }`). */
  params: Record<string, string>;
  /** True when `route` contains dynamic path segments like `:slug` or `:username`. */
  isParameterized: boolean;
  /** Explicit aliases sharing this exact room destination. */
  aliases: readonly string[];
  title: string;
  description: string;
  requiresAuth: boolean;
  economyBoundary: SpatialEndpointRoom['economyBoundary'] | null;
}

export interface WorldDisplayAppearance {
  accent: string;
  displayType: WorldDisplayType;
  previewType: WorldDisplayPreviewType;
  bezelTone: WorldDisplayBezelTone;
  /** Subtle dark/light recessed screen substrate matching room lighting character. */
  darkSubstrate: boolean;
  /** Short architectural signage code shown cleanly above the screen frame. */
  sectorCode: string;
}

export interface WorldDisplayInteraction {
  action: 'open-workspace';
  cameraPreset: RoomCameraPresetId;
  enabled: boolean;
  /** Human-readable action cue for proximity prompts / aria labels. */
  actionLabel: string;
}

export interface WorldDisplayDefinition {
  id: string;
  roomId: string;
  districtId: MasterplanDistrictId;
  buildingId: string;
  buildingName: string;
  floorIndex: number;
  floorLabel: string;
  endpointId: string;
  destination: WorldDisplayDestination;
  appearance: WorldDisplayAppearance;
  interaction: WorldDisplayInteraction;
}

/**
 * Rooms that represent open arrival/concourse volumes rather than enclosed wall-display chambers.
 * They remain valid navigation destinations (`/` and `/academy`), but do not mount a wall portal bezel
 * via the room composition kit.
 */
export const DISPLAY_EXCLUDED_ROOM_IDS: ReadonlySet<string> = new Set([
  'cn-arrival-atrium',
]);

const DISTRICT_BEZEL_TONE: Record<MasterplanDistrictId, WorldDisplayBezelTone> = {
  'central-nexus': 'civic-bronze',
  'project-district': 'studio-titanium',
  'task-court': 'ops-slate',
  archive: 'archive-walnut',
  observatory: 'observatory-brass',
  commons: 'commons-oak',
  frontier: 'arena-graphite',
  exchange: 'exchange-marble',
  'the-academy': 'academy-ash',
};

const DISTRICT_DARK_SUBSTRATE: ReadonlySet<MasterplanDistrictId> = new Set([
  'frontier',
  'task-court',
  'observatory',
]);

const DISTRICT_CODE: Record<MasterplanDistrictId, string> = {
  'central-nexus': 'NX',
  'project-district': 'PD',
  'task-court': 'TC',
  archive: 'AR',
  observatory: 'OB',
  commons: 'CM',
  frontier: 'FR',
  exchange: 'EX',
  'the-academy': 'AC',
};

function mapArchetypeToDisplayType(archetype: RoomArchetype): WorldDisplayType {
  switch (archetype) {
    case 'exhibition-gallery':
    case 'profile-gallery':
      return 'gallery-panel';
    case 'archive-stacks':
    case 'reading-room':
    case 'mentor-study':
      return 'archive-folio';
    case 'kanban-court':
    case 'server-bay':
    case 'coding-lab':
    case 'admin-ops':
    case 'analytics-observatory':
      return 'ops-telemetry';
    case 'arena-bay':
    case 'ranked-lobby':
    case 'trophy-gallery':
      return 'arena-board';
    case 'wallet-vault':
    case 'commerce-exchange':
    case 'vault-room':
      return 'vault-slate';
    case 'lecture-hall':
      return 'academy-lectern';
    case 'command-atrium':
    case 'reception-desk':
    case 'auth-kiosk':
    case 'private-booth':
      return 'monument-wall';
    default:
      return 'console-wall';
  }
}

function mapArchetypeToPreviewType(archetype: RoomArchetype): WorldDisplayPreviewType {
  switch (archetype) {
    case 'kanban-court':
      return 'kanban';
    case 'timeline-gallery':
      return 'timeline';
    case 'analytics-observatory':
    case 'server-bay':
    case 'coding-lab':
    case 'admin-ops':
      return 'telemetry';
    case 'forum-lounge':
    case 'meeting-room':
    case 'private-booth':
      return 'forum';
    case 'arena-bay':
    case 'ranked-lobby':
    case 'trophy-gallery':
      return 'arena';
    case 'wallet-vault':
    case 'commerce-exchange':
      return 'ledger';
    case 'lecture-hall':
    case 'mentor-study':
      return 'curriculum';
    case 'auth-kiosk':
      return 'auth';
    case 'settings-control':
      return 'settings';
    case 'archive-stacks':
    case 'reading-room':
    case 'vault-room':
      return 'editorial';
    default:
      return 'directory';
  }
}

function parseRouteParams(route: string): Record<string, string> {
  const qIdx = route.indexOf('?');
  if (qIdx === -1) return {};
  const qs = route.slice(qIdx + 1).split('#')[0];
  if (!qs) return {};
  const out: Record<string, string> = {};
  const sp = new URLSearchParams(qs);
  sp.forEach((value, key) => {
    out[key] = value;
  });
  return out;
}

function buildDisplayDefinition(room: SpatialEndpointRoom): WorldDisplayDefinition {
  const params = parseRouteParams(room.route);
  const isParameterized =
    room.route.includes(':slug') ||
    room.route.includes(':username') ||
    room.route.includes(':chamber');
  const concreteRoute = getConcreteNavigationRoute(room);
  const sectorCode = `${DISTRICT_CODE[room.districtId]}-L${room.floorIndex + 1}`;
  const isAcademy = room.districtId === 'the-academy';
  const cameraPreset: RoomCameraPresetId =
    room.roomArchetype === 'lecture-hall' || room.roomArchetype === 'kanban-court'
      ? 'establishing'
      : 'hud';

  return {
    id: `display:${room.roomId}`,
    roomId: room.roomId,
    districtId: room.districtId,
    buildingId: room.buildingId,
    buildingName: room.buildingName,
    floorIndex: room.floorIndex,
    floorLabel: room.floorLabel,
    endpointId: room.endpointId,
    destination: {
      route: room.route,
      concreteRoute,
      params,
      isParameterized,
      aliases: room.aliases,
      title: room.label,
      description: room.roomPurpose,
      requiresAuth: Boolean(room.requiresAuth),
      economyBoundary: room.economyBoundary ?? null,
    },
    appearance: {
      accent: room.accentHex,
      displayType: isAcademy && room.roomArchetype === 'planning-table'
        ? 'academy-lectern'
        : mapArchetypeToDisplayType(room.roomArchetype),
      previewType: isAcademy && room.roomArchetype === 'planning-table'
        ? 'curriculum'
        : mapArchetypeToPreviewType(room.roomArchetype),
      bezelTone: DISTRICT_BEZEL_TONE[room.districtId],
      darkSubstrate: DISTRICT_DARK_SUBSTRATE.has(room.districtId),
      sectorCode,
    },
    interaction: {
      action: 'open-workspace',
      cameraPreset,
      enabled: concreteRoute.startsWith('/') && !concreteRoute.startsWith('//'),
      actionLabel: isParameterized
        ? room.route.startsWith('/projects/')
          ? 'Browse projects'
          : room.route.startsWith('/organizations/')
            ? 'Browse organizations'
            : room.route.startsWith('/guilds/')
              ? 'Browse guilds'
              : room.route.startsWith('/challenges/')
                ? 'Browse challenges'
                : room.route.includes(':username')
                  ? 'Browse members'
                  : room.workstationActionLabel || `Open ${room.label}`
        : room.workstationActionLabel || `Open ${room.label}`,
    },
  };
}

/**
 * Authoritative registry of all physical in-world display anchors.
 * Derived 1:1 from `NOCTURNE_ENDPOINT_ROOMS` excluding open arrival concourses.
 */
export const WORLD_DISPLAY_REGISTRY: readonly WorldDisplayDefinition[] = NOCTURNE_ENDPOINT_ROOMS
  .filter((room) => !DISPLAY_EXCLUDED_ROOM_IDS.has(room.roomId))
  .map(buildDisplayDefinition);

const DISPLAYS_BY_ID = new Map<string, WorldDisplayDefinition>(
  WORLD_DISPLAY_REGISTRY.map((d) => [d.id, d]),
);
const DISPLAYS_BY_ROOM_ID = new Map<string, WorldDisplayDefinition>(
  WORLD_DISPLAY_REGISTRY.map((d) => [d.roomId, d]),
);

export function getWorldDisplayById(id: string): WorldDisplayDefinition | null {
  return DISPLAYS_BY_ID.get(id) ?? null;
}

export function getWorldDisplayForRoom(roomId: string): WorldDisplayDefinition | null {
  return DISPLAYS_BY_ROOM_ID.get(roomId) ?? null;
}

export function getWorldDisplaysByDistrict(
  districtId: MasterplanDistrictId,
): WorldDisplayDefinition[] {
  return WORLD_DISPLAY_REGISTRY.filter((d) => d.districtId === districtId);
}

/**
 * Resolve the physical display anchor associated with any browser pathname + query string.
 * Reuses the canonical `resolveEndpointRoomForUrl` resolver (zero duplicate route matching).
 */
export function getWorldDisplayForUrl(
  pathname: string,
  search = '',
): WorldDisplayDefinition | null {
  const room = resolveEndpointRoomForUrl(pathname, search);
  return getWorldDisplayForRoom(room.roomId);
}

/**
 * Resolve a concrete navigation path from a display definition, optionally substituting
 * dynamic route parameters (`slug`, `username`) and extra query parameters.
 */
export function resolveWorldDisplayRoute(
  display: WorldDisplayDefinition,
  overrides: {
    pathParams?: Record<string, string>;
    queryParams?: Record<string, string>;
  } = {},
): string {
  const pathParams = overrides.pathParams ?? {};
  const hasAllRequired =
    (!display.destination.route.includes(':slug') || Boolean(pathParams.slug)) &&
    (!display.destination.route.includes(':username') || Boolean(pathParams.username)) &&
    (!display.destination.route.includes(':chamber') || Boolean(pathParams.chamber));

  let base = hasAllRequired ? display.destination.route : display.destination.concreteRoute;
  if (hasAllRequired) {
    if (pathParams.slug) {
      base = base.replace(':slug', encodeURIComponent(pathParams.slug));
    }
    if (pathParams.username) {
      base = base.replace(':username', encodeURIComponent(pathParams.username));
    }
    if (pathParams.chamber) {
      base = base.replace(':chamber', encodeURIComponent(pathParams.chamber));
    }
  }

  const [rawPath, existingQuery = ''] = base.split('?');
  const merged = new URLSearchParams(existingQuery);
  if (overrides.queryParams) {
    for (const [k, v] of Object.entries(overrides.queryParams)) {
      if (v) merged.set(k, v);
      else merged.delete(k);
    }
  }
  const qs = merged.toString();
  const safePath = rawPath.startsWith('/') && !rawPath.startsWith('//') ? rawPath : '/';
  return qs ? `${safePath}?${qs}` : safePath;
}

export interface WorldDisplayRegistryReport {
  valid: boolean;
  displayCount: number;
  excludedRoomIds: string[];
  errors: string[];
}

/**
 * Self-validation helper verifying registry integrity invariants:
 * unique IDs, valid room references, safe concrete routes, and zero duplicate room mappings.
 */
export function validateWorldDisplayRegistry(): WorldDisplayRegistryReport {
  const errors: string[] = [];
  const seenIds = new Set<string>();
  const seenRooms = new Set<string>();

  for (const display of WORLD_DISPLAY_REGISTRY) {
    if (seenIds.has(display.id)) {
      errors.push(`Duplicate display id: ${display.id}`);
    }
    seenIds.add(display.id);

    if (seenRooms.has(display.roomId)) {
      errors.push(`Duplicate room mapping: ${display.roomId}`);
    }
    seenRooms.add(display.roomId);

    const room = getEndpointRoomByRoomId(display.roomId);
    if (!room) {
      errors.push(`Display ${display.id} references unknown room ${display.roomId}`);
    } else if (room.districtId !== display.districtId) {
      errors.push(`Display ${display.id} district mismatch (${display.districtId} vs ${room.districtId})`);
    }

    const r = display.destination.concreteRoute;
    const concretePath = r.split('?')[0];
    if (
      !r.startsWith('/') ||
      r.startsWith('//') ||
      r.includes(':slug') ||
      r.includes(':username') ||
      r.includes(':chamber')
    ) {
      errors.push(`Display ${display.id} has unsafe or unresolved concreteRoute: ${r}`);
    } else if (!isRecognizedEndpointUrl(concretePath)) {
      errors.push(`Display ${display.id} points to unrecognized/obsolete route: ${r}`);
    }
  }

  for (const room of NOCTURNE_ENDPOINT_ROOMS) {
    if (DISPLAY_EXCLUDED_ROOM_IDS.has(room.roomId)) continue;
    if (!seenRooms.has(room.roomId)) {
      errors.push(`Applicable room missing display anchor: ${room.roomId}`);
    }
  }

  return {
    valid: errors.length === 0,
    displayCount: WORLD_DISPLAY_REGISTRY.length,
    excludedRoomIds: [...DISPLAY_EXCLUDED_ROOM_IDS],
    errors,
  };
}
