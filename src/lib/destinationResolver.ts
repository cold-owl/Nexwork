/**
 * NOCTURNE / NEXWORK — Universal Destination Resolver & Route Coverage Manifest (Phase 4).
 *
 * Pure deterministic TypeScript single source of truth (zero React / DOM / Three.js imports).
 * Extends `resolveSpatialLocation`, `resolveEndpointRoomForUrl`, and `WORLD_DISPLAY_REGISTRY`
 * without duplicating route matching tables or competing navigation state.
 *
 * Canonical flow:
 *   URL (pathname + search)
 *     -> resolveCanonicalDestination()
 *     -> { canonicalRoute, districtId, roomId, displayId, routeParams, queryParams, workspacePresentation, cameraPreset }
 *     -> World & Camera sync coordinator (buildRouteSyncAction)
 *     -> Single authoritative React route tree inside AdaptiveWorkspaceHost
 */

import type { MasterplanDistrictId } from './nocturneMasterplan';
import type { RoomCameraPresetId } from './nocturneCameraPresets';
import {
  isRecognizedEndpointUrl,
  NOCTURNE_ENDPOINT_ROOMS,
  type SpatialEndpointRoom,
} from './nocturneEndpointRegistry';
import {
  resolveSpatialLocation,
  resolveWorkspaceModeForNavigation,
  type NavigationIntent,
  type PortalLifecycleSnapshot,
  type SpatialLocation,
} from './spatialLocation';
import {
  resolveExperienceMode,
  type ExperienceMode,
} from './experienceSwitch';
import type { WorldViewMode, WorkspaceCompositionMode } from './spatialWorld';
import { parseRouteParts } from './nocturneNavigation';
import {
  getWorldDisplayForRoom,
  validateWorldDisplayRegistry,
  type WorldDisplayDefinition,
} from './worldDisplayRegistry';
import {
  createViewportMetrics,
  resolveAdaptiveWorkspacePresentation,
  type AdaptiveViewportMetrics,
  type AdaptiveWorkspacePresentation,
} from './adaptiveWorkspace';

export type RouteClassification =
  | 'spatial-room'
  | 'spatial-open-concourse'
  | 'shared-room-alias'
  | 'query-driven-parent'
  | 'auth'
  | 'fallback';

export interface RouteCoverageEntry {
  /** Exact React Router `path` pattern from `src/App.tsx`. */
  pattern: string;
  classification: RouteClassification;
  /** Whether the application page requires an authenticated session (advisory metadata; backend/page guards remain authoritative). */
  requiresAuth: boolean;
  /** Query parameter names that select a distinct canonical room inside the route. */
  roomSelectingQueryParams: readonly string[];
  /** Sample concrete URL exercised by automated coverage tests. */
  samplePath: string;
  notes: string;
}

/**
 * Complete explicit classification of all 53 React Router `<Route>` declarations in `src/App.tsx`.
 * Zero routes are silently ignored.
 */
export const ROUTE_COVERAGE_MANIFEST: readonly RouteCoverageEntry[] = [
  // Open 3D arrival concourse (pure 3D hub, excluded from wall display bezels)
  { pattern: '/', classification: 'spatial-open-concourse', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/', notes: 'Central Nexus Arrival Courtyard (pure 3D hub).' },

  // Dedicated spatial rooms with display anchors
  { pattern: '/academy', classification: 'spatial-room', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/academy', notes: 'Academy Grand Entrance workspace room.' },

  // Dedicated spatial rooms with display anchors
  { pattern: '/discover', classification: 'query-driven-parent', requiresAuth: false, roomSelectingQueryParams: ['view'], samplePath: '/discover', notes: 'Project Discovery Gallery; ?view=roadmap resolves to Observatory.' },
  { pattern: '/projects', classification: 'shared-room-alias', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/projects', notes: 'Legacy project-list URL; redirects to the canonical Project Discovery Gallery.' },
  { pattern: '/repositories', classification: 'spatial-room', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/repositories', notes: 'Archive Repositories Hall.' },
  { pattern: '/search', classification: 'spatial-room', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/search', notes: 'Archive Search Index.' },
  { pattern: '/roadmap', classification: 'spatial-room', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/roadmap', notes: 'Observatory Horizon Overview.' },
  { pattern: '/analytics', classification: 'shared-room-alias', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/analytics', notes: 'Alias sharing Observatory Horizon Overview room.' },
  { pattern: '/projects/create', classification: 'spatial-room', requiresAuth: true, roomSelectingQueryParams: [], samplePath: '/projects/create', notes: 'Project Creation Studio.' },
  { pattern: '/projects/:slug', classification: 'query-driven-parent', requiresAuth: false, roomSelectingQueryParams: ['tab'], samplePath: '/projects/kestrel-spatial-engine', notes: '3D Project Sanctuary; ?tab= selects dedicated chamber rooms.' },
  { pattern: '/community', classification: 'spatial-room', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/community', notes: 'Commons Community Forum.' },
  { pattern: '/u/:username', classification: 'spatial-room', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/u/elena-vance', notes: 'Commons Profile Gallery.' },
  { pattern: '/u/:username/portfolio', classification: 'spatial-room', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/u/elena-vance/portfolio', notes: 'Commons Portfolio Wing.' },
  { pattern: '/portfolio/:username', classification: 'shared-room-alias', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/portfolio/elena-vance', notes: 'Alias sharing Portfolio Wing room.' },
  { pattern: '/dashboard', classification: 'query-driven-parent', requiresAuth: true, roomSelectingQueryParams: ['status'], samplePath: '/dashboard', notes: 'Task Court; ?status= routes to status-specific rooms.' },
  { pattern: '/notifications', classification: 'spatial-room', requiresAuth: true, roomSelectingQueryParams: [], samplePath: '/notifications', notes: 'Central Nexus Notifications Bay.' },
  { pattern: '/settings', classification: 'spatial-room', requiresAuth: true, roomSelectingQueryParams: [], samplePath: '/settings', notes: 'Central Nexus Settings Control.' },
  { pattern: '/mentorship', classification: 'spatial-room', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/mentorship', notes: 'Academy Mentorship Hall.' },
  { pattern: '/organizations', classification: 'spatial-room', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/organizations', notes: 'Project District Organizations Directory.' },
  { pattern: '/organizations/:slug', classification: 'spatial-room', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/organizations/acme-labs', notes: 'Organization Detail Hall.' },
  { pattern: '/opportunities', classification: 'spatial-room', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/opportunities', notes: 'Commons Opportunities Hall.' },
  { pattern: '/services', classification: 'spatial-room', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/services', notes: 'Exchange Services Market.' },
  { pattern: '/orders', classification: 'shared-room-alias', requiresAuth: true, roomSelectingQueryParams: [], samplePath: '/orders', notes: 'Alias sharing Exchange Services room.' },
  { pattern: '/ecosystem', classification: 'spatial-room', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/ecosystem', notes: 'Central Nexus Ecosystem Hall.' },
  { pattern: '/extensions', classification: 'spatial-room', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/extensions', notes: 'Project District Extensions Atelier.' },
  { pattern: '/wallet', classification: 'query-driven-parent', requiresAuth: true, roomSelectingQueryParams: ['section'], samplePath: '/wallet', notes: 'Exchange Wallet Vault; ?section= selects dedicated ledger rooms.' },
  { pattern: '/credits', classification: 'shared-room-alias', requiresAuth: true, roomSelectingQueryParams: ['section'], samplePath: '/credits', notes: 'Alias sharing Exchange Wallet Vault.' },
  { pattern: '/cloud', classification: 'spatial-room', requiresAuth: true, roomSelectingQueryParams: [], samplePath: '/cloud', notes: 'Task Court Cloud Bay.' },
  { pattern: '/achievements', classification: 'spatial-room', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/achievements', notes: 'Frontier Achievements Hall.' },
  { pattern: '/gaming', classification: 'query-driven-parent', requiresAuth: false, roomSelectingQueryParams: ['track'], samplePath: '/gaming', notes: 'Frontier Gaming Arena; ?track=nysor enters Nysor track room.' },
  { pattern: '/nysor', classification: 'spatial-room', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/nysor', notes: 'Frontier Nysor Lobby.' },
  { pattern: '/challenges', classification: 'spatial-room', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/challenges', notes: 'Frontier Challenges Hall.' },
  { pattern: '/challenges/:slug', classification: 'spatial-room', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/challenges/latency-sprint', notes: 'Frontier Challenge Detail Room.' },
  { pattern: '/guilds', classification: 'spatial-room', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/guilds', notes: 'Commons Guilds Hall.' },
  { pattern: '/guilds/:slug', classification: 'spatial-room', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/guilds/systems-guild', notes: 'Commons Guild Detail Room.' },
  { pattern: '/collaboration', classification: 'spatial-room', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/collaboration', notes: 'Commons Collaboration Hall.' },
  { pattern: '/leaderboards', classification: 'spatial-room', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/leaderboards', notes: 'Frontier Leaderboards Hall.' },
  { pattern: '/talent', classification: 'spatial-room', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/talent', notes: 'Commons Talent Hub.' },
  { pattern: '/assistant', classification: 'spatial-room', requiresAuth: true, roomSelectingQueryParams: [], samplePath: '/assistant', notes: 'Task Court Assistant Lab.' },
  { pattern: '/admin', classification: 'spatial-room', requiresAuth: true, roomSelectingQueryParams: [], samplePath: '/admin', notes: 'Central Nexus Operations Control Deck (admin role guarded).' },
  { pattern: '/network', classification: 'query-driven-parent', requiresAuth: false, roomSelectingQueryParams: ['tab'], samplePath: '/network', notes: 'Commons Network Hub; ?tab= selects dedicated social/message rooms.' },
  { pattern: '/academy/:chamber', classification: 'spatial-room', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/academy/labs', notes: 'Academy chambers (languages, architecture, labs, library, theatre, assignments, forum, mentor, achievements).' },

  // Archive charter & utility documents
  { pattern: '/about', classification: 'spatial-room', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/about', notes: 'Archive About Folio.' },
  { pattern: '/guidelines', classification: 'spatial-room', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/guidelines', notes: 'Archive Community Guidelines Folio.' },
  { pattern: '/privacy', classification: 'spatial-room', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/privacy', notes: 'Archive Privacy Charter.' },
  { pattern: '/terms', classification: 'spatial-room', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/terms', notes: 'Archive Terms of Use Charter.' },
  { pattern: '/contact', classification: 'spatial-room', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/contact', notes: 'Central Nexus Contact Desk.' },

  // Authentication routes (non-blocking workspace forms; mapped to kiosk rooms when world active)
  { pattern: '/login', classification: 'auth', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/login', notes: 'Authentication sign-in flow.' },
  { pattern: '/register', classification: 'auth', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/register', notes: 'Authentication registration flow.' },
  { pattern: '/forgot-password', classification: 'auth', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/forgot-password', notes: 'Password recovery request.' },
  { pattern: '/reset-password', classification: 'auth', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/reset-password', notes: 'Password reset completion.' },
  { pattern: '/verify-email', classification: 'auth', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/verify-email', notes: 'Email verification confirmation.' },

  // Catch-all 404 fallback
  { pattern: '*', classification: 'fallback', requiresAuth: false, roomSelectingQueryParams: [], samplePath: '/unmapped-sector-404', notes: 'Intentionally unmapped 404 chamber fallback.' },
];

/**
 * Query parameters whose values affect canonical room selection.
 * All other query parameters (e.g. `?q=`, `?sort=`, `?page=`, `?lesson=`, `?utm_*`)
 * are preserved as content-only state and never trigger camera travel or stale-room resets.
 */
export const ROOM_SELECTING_QUERY_PARAMS: Readonly<Record<string, readonly string[]>> = {
  '/discover': ['view'],
  '/projects/': ['tab'],
  '/dashboard': ['status'],
  '/wallet': ['section'],
  '/credits': ['section'],
  '/gaming': ['track'],
  '/network': ['tab'],
};

export interface CanonicalDestination {
  routeKey: string;
  pathname: string;
  search: string;
  canonicalRoute: string;
  districtId: MasterplanDistrictId;
  buildingId: string;
  roomId: string;
  roomName: string;
  displayId: string | null;
  routeParams: Record<string, string>;
  queryParams: Record<string, string>;
  roomSelectingParams: Record<string, string>;
  contentOnlyParams: Record<string, string>;
  workspacePresentation: AdaptiveWorkspacePresentation;
  cameraPreset: RoomCameraPresetId;
  requiresAuth: boolean;
  isMapped: boolean;
  classification: RouteClassification;
  spatialLocation: SpatialLocation;
  display: WorldDisplayDefinition | null;
  room: SpatialEndpointRoom;
}

export interface NavigationDecision {
  canonicalRoute: string;
  routeKey: string;
  districtId: MasterplanDistrictId;
  buildingId: string;
  roomId: string;
  roomName: string;
  displayId: string | null;
  workspaceMode: WorkspaceCompositionMode;
  viewMode: WorldViewMode;
  experienceMode: ExperienceMode;
  cameraPreset: RoomCameraPresetId;
  transitionIntent: NavigationIntent;
  workspacePresentation: AdaptiveWorkspacePresentation;
  routeSyncAction: RouteSyncAction;
  isMapped: boolean;
  requiresAuth: boolean;
  destination: CanonicalDestination;
}

export type RouteSyncActionKind =
  | 'none'
  | 'query-only'
  | 'same-room'
  | 'same-district-room'
  | 'cross-district-room'
  | 'full-3d-scene'
  | 'unmapped-fallback';

export interface RouteSyncAction {
  kind: RouteSyncActionKind;
  shouldTravelCamera: boolean;
  /** True when switching directly between interior rooms inside the same building (skip exterior approach). */
  sameBuilding: boolean;
  targetDistrictId: MasterplanDistrictId;
  targetRoomId: string;
  targetDisplayId: string | null;
  cameraPreset: RoomCameraPresetId;
}

function getRoomSelectingKeysForPath(pathname: string): readonly string[] {
  const lower = pathname.toLowerCase().replace(/\/+$/, '') || '/';
  if (/^\/projects\/(?!create$)[^/]+$/i.test(lower)) return ROOM_SELECTING_QUERY_PARAMS['/projects/'];
  if (lower === '/discover') return ROOM_SELECTING_QUERY_PARAMS['/discover'];
  if (lower === '/dashboard') return ROOM_SELECTING_QUERY_PARAMS['/dashboard'];
  if (lower === '/wallet') return ROOM_SELECTING_QUERY_PARAMS['/wallet'];
  if (lower === '/credits') return ROOM_SELECTING_QUERY_PARAMS['/credits'];
  if (lower === '/gaming') return ROOM_SELECTING_QUERY_PARAMS['/gaming'];
  if (lower === '/network') return ROOM_SELECTING_QUERY_PARAMS['/network'];
  return [];
}

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function extractRouteParams(pathname: string): Record<string, string> {
  const out: Record<string, string> = {};
  const projectMatch = /^\/projects\/(?!create$)([^/]+)\/?$/i.exec(pathname);
  if (projectMatch) out.slug = safeDecode(projectMatch[1]);
  const orgMatch = /^\/organizations\/([^/]+)\/?$/i.exec(pathname);
  if (orgMatch) out.slug = safeDecode(orgMatch[1]);
  const guildMatch = /^\/guilds\/([^/]+)\/?$/i.exec(pathname);
  if (guildMatch) out.slug = safeDecode(guildMatch[1]);
  const chalMatch = /^\/challenges\/([^/]+)\/?$/i.exec(pathname);
  if (chalMatch) out.slug = safeDecode(chalMatch[1]);
  const userMatch = /^\/u\/([^/]+)(?:\/portfolio)?\/?$/i.exec(pathname);
  if (userMatch) out.username = safeDecode(userMatch[1]);
  const portfolioMatch = /^\/portfolio\/([^/]+)\/?$/i.exec(pathname);
  if (portfolioMatch) out.username = safeDecode(portfolioMatch[1]);
  const academyMatch = /^\/academy\/([^/]+)\/?$/i.exec(pathname);
  if (academyMatch) out.chamber = safeDecode(academyMatch[1]).toLowerCase();
  return out;
}

function findManifestEntry(pathname: string): RouteCoverageEntry {
  const clean = pathname.toLowerCase().replace(/\/+$/, '') || '/';
  for (const entry of ROUTE_COVERAGE_MANIFEST) {
    if (entry.pattern === '*') continue;
    const p = entry.pattern.toLowerCase();
    if (p === clean) return entry;
    if (p.includes(':')) {
      const regexStr = `^${p.replace(/:[^/]+/g, '[^/]+')}$`;
      if (new RegExp(regexStr, 'i').test(clean)) return entry;
    }
  }
  return ROUTE_COVERAGE_MANIFEST[ROUTE_COVERAGE_MANIFEST.length - 1];
}

/**
 * Authoritative universal destination resolver used across URL sync, world navigation,
 * portal transition guards, and route coverage checks.
 */
export function resolveCanonicalDestination(
  pathname: string,
  search = '',
  options: {
    viewport?: AdaptiveViewportMetrics;
    webglAvailable?: boolean;
    explicitFocus?: boolean;
  } = {},
): CanonicalDestination {
  const spatialLocation = resolveSpatialLocation(pathname, search);
  const isMapped = isRecognizedEndpointUrl(spatialLocation.pathname);
  const entry = isMapped
    ? findManifestEntry(spatialLocation.pathname)
    : ROUTE_COVERAGE_MANIFEST[ROUTE_COVERAGE_MANIFEST.length - 1];

  const display = isMapped ? getWorldDisplayForRoom(spatialLocation.roomId) : null;
  const routeParams = extractRouteParams(spatialLocation.pathname);

  const sp = new URLSearchParams(
    spatialLocation.search.startsWith('?') ? spatialLocation.search.slice(1) : spatialLocation.search,
  );
  const queryParams: Record<string, string> = {};
  const roomSelectingParams: Record<string, string> = {};
  const contentOnlyParams: Record<string, string> = {};
  const roomSelectingKeys = new Set(getRoomSelectingKeysForPath(spatialLocation.pathname));

  sp.forEach((value, key) => {
    queryParams[key] = value;
    if (roomSelectingKeys.has(key.toLowerCase())) {
      roomSelectingParams[key.toLowerCase()] = value.toLowerCase();
    } else {
      contentOnlyParams[key] = value;
    }
  });

  const viewport = options.viewport ?? createViewportMetrics(1440, 900);
  const workspacePresentation = resolveAdaptiveWorkspacePresentation({
    viewport,
    webglAvailable: options.webglAvailable ?? true,
    explicitFocus: options.explicitFocus,
  });

  const cameraPreset: RoomCameraPresetId = display?.interaction.cameraPreset ?? 'hud';
  const requiresAuth = Boolean(entry.requiresAuth || spatialLocation.room.requiresAuth);

  return {
    routeKey: spatialLocation.routeKey,
    pathname: spatialLocation.pathname,
    search: spatialLocation.search,
    canonicalRoute: spatialLocation.canonicalPath,
    districtId: spatialLocation.districtId,
    buildingId: spatialLocation.buildingId,
    roomId: spatialLocation.roomId,
    roomName: spatialLocation.roomName,
    displayId: display?.id ?? null,
    routeParams,
    queryParams,
    roomSelectingParams,
    contentOnlyParams,
    workspacePresentation,
    cameraPreset,
    requiresAuth,
    isMapped,
    classification: isMapped ? entry.classification : 'fallback',
    spatialLocation,
    display,
    room: spatialLocation.room,
  };
}

export interface ResolveNavigationDecisionInput {
  pathname: string;
  search?: string;
  intent: NavigationIntent;
  previousDestination?: CanonicalDestination | null;
  previousWorkspaceMode?: WorkspaceCompositionMode;
  portalState?: PortalLifecycleSnapshot;
  isInitialLoad?: boolean;
  hudHidden?: boolean;
  viewport?: AdaptiveViewportMetrics;
  webglAvailable?: boolean;
  explicitFocus?: boolean;
}

/**
 * Single authoritative navigation decision resolver combining destination metadata,
 * workspace/view/experience modes, camera preset, transition intent, and camera sync plan.
 * Reuses existing pure registries and state machines without duplicating route tables.
 */
export function resolveNavigationDecision(
  input: ResolveNavigationDecisionInput,
): NavigationDecision {
  const destination = resolveCanonicalDestination(input.pathname, input.search ?? '', {
    viewport: input.viewport,
    webglAvailable: input.webglAvailable,
    explicitFocus: input.explicitFocus,
  });
  const modeResult = resolveWorkspaceModeForNavigation({
    location: destination.spatialLocation,
    intent: input.intent,
    previousWorkspaceMode: input.previousWorkspaceMode ?? destination.spatialLocation.defaultWorkspaceMode,
    portalState: input.portalState,
  });
  const experienceMode = resolveExperienceMode({
    isHome: destination.spatialLocation.isHome,
    viewMode: modeResult.viewMode,
    workspaceMode: modeResult.workspaceMode,
    hudHidden: input.hudHidden,
  });
  const routeSyncAction = buildRouteSyncAction(
    input.previousDestination ?? null,
    destination,
    { isInitialLoad: input.isInitialLoad },
  );

  return {
    canonicalRoute: destination.canonicalRoute,
    routeKey: destination.routeKey,
    districtId: destination.districtId,
    buildingId: destination.buildingId,
    roomId: destination.roomId,
    roomName: destination.roomName,
    displayId: destination.displayId,
    workspaceMode: modeResult.workspaceMode,
    viewMode: modeResult.viewMode,
    experienceMode,
    cameraPreset: destination.cameraPreset,
    transitionIntent: modeResult.intent,
    workspacePresentation: destination.workspacePresentation,
    routeSyncAction,
    isMapped: destination.isMapped,
    requiresAuth: destination.requiresAuth,
    destination,
  };
}

/**
 * Compute whether and how the 3D world camera should synchronize when transitioning
 * from `previous` destination to `next` destination.
 * Fixes the legacy same-district early-return bug and prevents unnecessary exterior resets.
 */
export function buildRouteSyncAction(
  previous: CanonicalDestination | null,
  next: CanonicalDestination,
  options: { isInitialLoad?: boolean } = {},
): RouteSyncAction {
  if (!next.isMapped) {
    return {
      kind: 'unmapped-fallback',
      shouldTravelCamera: false,
      sameBuilding: false,
      targetDistrictId: next.districtId,
      targetRoomId: next.roomId,
      targetDisplayId: null,
      cameraPreset: 'hud',
    };
  }

  if (options.isInitialLoad) {
    if (next.spatialLocation.isHome) {
      return {
        kind: 'full-3d-scene',
        shouldTravelCamera: false,
        sameBuilding: false,
        targetDistrictId: next.districtId,
        targetRoomId: next.roomId,
        targetDisplayId: next.displayId,
        cameraPreset: next.cameraPreset,
      };
    }
    return {
      kind: 'cross-district-room',
      shouldTravelCamera: true,
      sameBuilding: false,
      targetDistrictId: next.districtId,
      targetRoomId: next.roomId,
      targetDisplayId: next.displayId,
      cameraPreset: next.cameraPreset,
    };
  }

  if (
    previous &&
    previous.pathname.toLowerCase() === next.pathname.toLowerCase() &&
    previous.search === next.search
  ) {
    return {
      kind: 'none',
      shouldTravelCamera: false,
      sameBuilding: previous.districtId === next.districtId,
      targetDistrictId: next.districtId,
      targetRoomId: next.roomId,
      targetDisplayId: next.displayId,
      cameraPreset: next.cameraPreset,
    };
  }

  if (
    previous &&
    previous.pathname.toLowerCase() === next.pathname.toLowerCase() &&
    previous.roomId === next.roomId
  ) {
    return {
      kind: 'query-only',
      shouldTravelCamera: false,
      sameBuilding: true,
      targetDistrictId: next.districtId,
      targetRoomId: next.roomId,
      targetDisplayId: next.displayId,
      cameraPreset: next.cameraPreset,
    };
  }

  if (next.spatialLocation.isHome) {
    return {
      kind: 'full-3d-scene',
      shouldTravelCamera: false,
      sameBuilding: false,
      targetDistrictId: next.districtId,
      targetRoomId: next.roomId,
      targetDisplayId: next.displayId,
      cameraPreset: next.cameraPreset,
    };
  }

  if (previous && previous.roomId === next.roomId) {
    return {
      kind: 'same-room',
      shouldTravelCamera: false,
      sameBuilding: true,
      targetDistrictId: next.districtId,
      targetRoomId: next.roomId,
      targetDisplayId: next.displayId,
      cameraPreset: next.cameraPreset,
    };
  }

  if (previous && previous.districtId === next.districtId) {
    return {
      kind: 'same-district-room',
      shouldTravelCamera: true,
      sameBuilding: true,
      targetDistrictId: next.districtId,
      targetRoomId: next.roomId,
      targetDisplayId: next.displayId,
      cameraPreset: next.cameraPreset,
    };
  }

  return {
    kind: 'cross-district-room',
    shouldTravelCamera: true,
    sameBuilding: false,
    targetDistrictId: next.districtId,
    targetRoomId: next.roomId,
    targetDisplayId: next.displayId,
    cameraPreset: next.cameraPreset,
  };
}

/**
 * Compare two route keys purely by room-selecting state (ignoring content-only query changes
 * such as `?q=`, `?sort=`, `?page=`) so portal origin stays attached when filtering inside the same room.
 */
export function isSameCanonicalRoomDestination(
  routeA: string,
  routeB: string,
): boolean {
  const partsA = parseRouteParts(routeA);
  const partsB = parseRouteParts(routeB);
  const a = resolveCanonicalDestination(partsA.pathname, partsA.search);
  const b = resolveCanonicalDestination(partsB.pathname, partsB.search);
  return (
    a.isMapped &&
    b.isMapped &&
    a.roomId === b.roomId &&
    a.pathname.toLowerCase() === b.pathname.toLowerCase()
  );
}

export interface RouteCoverageReport {
  activeRouteCount: number;
  spatialRoomCount: number;
  openConcourseCount: number;
  sharedAliasCount: number;
  queryDrivenParentCount: number;
  authRouteCount: number;
  fallbackRouteCount: number;
  unmappedRouteCount: number;
  spatiallyMappedCount: number;
  displayCount: number;
  roomCount: number;
  displayRegistryValid: boolean;
  errors: string[];
}

/**
 * Generate a truthful programmatic audit report across all declared routes & displays.
 */
export function computeRouteCoverageReport(): RouteCoverageReport {
  const displayReport = validateWorldDisplayRegistry();
  const errors = [...displayReport.errors];
  const seenPatterns = new Set<string>();

  let spatialRoomCount = 0;
  let openConcourseCount = 0;
  let sharedAliasCount = 0;
  let queryDrivenParentCount = 0;
  let authRouteCount = 0;
  let fallbackRouteCount = 0;

  for (const entry of ROUTE_COVERAGE_MANIFEST) {
    if (seenPatterns.has(entry.pattern)) {
      errors.push(`Duplicate manifest pattern: ${entry.pattern}`);
    }
    seenPatterns.add(entry.pattern);

    switch (entry.classification) {
      case 'spatial-room':
        spatialRoomCount++;
        break;
      case 'spatial-open-concourse':
        openConcourseCount++;
        break;
      case 'shared-room-alias':
        sharedAliasCount++;
        break;
      case 'query-driven-parent':
        queryDrivenParentCount++;
        break;
      case 'auth':
        authRouteCount++;
        break;
      case 'fallback':
        fallbackRouteCount++;
        break;
    }

    if (entry.classification !== 'fallback') {
      const resolved = resolveCanonicalDestination(entry.samplePath);
      if (!resolved.isMapped) {
        errors.push(`Route ${entry.pattern} sample (${entry.samplePath}) failed isRecognizedEndpointUrl`);
      }
      if (!resolved.room || !resolved.roomId) {
        errors.push(`Route ${entry.pattern} failed to resolve a room`);
      }
    }
  }

  return {
    activeRouteCount: ROUTE_COVERAGE_MANIFEST.length,
    spatialRoomCount,
    openConcourseCount,
    sharedAliasCount,
    queryDrivenParentCount,
    authRouteCount,
    fallbackRouteCount,
    unmappedRouteCount: fallbackRouteCount,
    spatiallyMappedCount:
      spatialRoomCount + openConcourseCount + sharedAliasCount + queryDrivenParentCount,
    displayCount: displayReport.displayCount,
    roomCount: NOCTURNE_ENDPOINT_ROOMS.length,
    displayRegistryValid: displayReport.valid,
    errors,
  };
}
