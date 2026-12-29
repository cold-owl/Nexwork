/**
 * Canonical Spatial Location & Navigation Contract for Draftwork — NOCTURNE.
 *
 * Pure TypeScript module (zero React / DOM / Three.js imports) establishing
 * ONE authoritative route -> district -> building -> floor -> room -> workspace
 * resolver so WorldContext, AppLayout, UnifiedTopBar, SpatialWorldOverlay,
 * and SpatialWorldCanvas never drift out of sync or compete over route state.
 */

import type { MasterplanDistrictId } from './nocturneMasterplan';
import {
  resolveEndpointRoomForUrl,
  type RoomInterfaceMode,
  type SpatialEndpointRoom,
} from './nocturneEndpointRegistry';
import {
  getPlaceByMasterplanId,
  resolveMasterplanDistrictForRoute,
  type UnifiedPlace,
} from './nocturneNavigation';
import {
  getDistrictForRoute,
  type WorldDistrictId,
  type WorldViewMode,
  type WorkspaceCompositionMode,
} from './spatialWorld';

export type SpatialCameraMode = 'first-person' | 'third-person' | 'orbit';

export type SpatialTransitionKind =
  | 'none'
  | 'environmental'
  | 'room'
  | 'chamber'
  | 'workspace';

export interface SpatialCameraState {
  mode: SpatialCameraMode;
  viewMode: WorldViewMode;
  districtId: MasterplanDistrictId;
  roomId: string;
}

export interface SpatialTransitionState {
  active: boolean;
  kind: SpatialTransitionKind;
  phase: 'idle' | 'transitioning' | 'settling' | 'complete';
  label: string;
  fromDistrictId: MasterplanDistrictId | null;
  toDistrictId: MasterplanDistrictId;
  toRoomId: string;
  progress: number;
}

/**
 * Authoritative classification of WHY a route or spatial transition occurred.
 * Eliminates fragile timeout flags when distinguishing direct URLs, in-app page
 * navigation, physical world travel, and in-room display portal activations.
 */
export type NavigationIntent =
  | 'direct'       // Direct URL entry, bookmark, reload, or browser back/forward
  | 'in-app'       // Normal link/action inside an already-open workspace (or explicit workspace open)
  | 'world-travel' // Physical world navigation; keep workspace hidden until display activation
  | 'portal';      // Physical in-room display activation via PortalTransitionController

export type PortalLifecycleSnapshot =
  | 'idle'
  | 'preparing'
  | 'approaching'
  | 'expanding'
  | 'open'
  | 'collapsing'
  | 'returning'
  | 'cancelled';

export interface NavigationResolutionInput {
  location: Pick<SpatialLocation, 'isHome' | 'isProjectSanctuary' | 'defaultViewMode' | 'defaultWorkspaceMode'>;
  intent: NavigationIntent;
  previousWorkspaceMode: WorkspaceCompositionMode;
  portalState?: PortalLifecycleSnapshot;
}

export interface NavigationResolutionResult {
  viewMode: WorldViewMode;
  workspaceMode: WorkspaceCompositionMode;
  intent: NavigationIntent;
}

/**
 * Pure deterministic resolver mapping navigation intention + portal state to
 * (viewMode, workspaceMode). Keeps AdaptiveWorkspaceHost hidden during physical
 * world travel and during pre-open portal approach/expansion phases.
 */
export function resolveWorkspaceModeForNavigation(
  input: NavigationResolutionInput,
): NavigationResolutionResult {
  if (input.location.isHome) {
    return {
      viewMode: 'overview',
      workspaceMode: 'explore',
      intent: 'world-travel',
    };
  }

  if (input.intent === 'world-travel') {
    return {
      viewMode: 'district',
      workspaceMode: 'explore',
      intent: 'world-travel',
    };
  }

  if (input.intent === 'portal') {
    const portalOpen = input.portalState === 'open';
    return {
      viewMode: 'district',
      workspaceMode: portalOpen
        ? input.previousWorkspaceMode === 'focused'
          ? 'focused'
          : 'destination'
        : 'explore',
      intent: 'portal',
    };
  }

  return {
    viewMode: 'district',
    workspaceMode: input.previousWorkspaceMode === 'focused' ? 'focused' : 'destination',
    intent: input.intent,
  };
}

export interface SpatialLocation {
  /** Unique key representing the canonical destination URL (pathname + normalized query) */
  routeKey: string;
  pathname: string;
  search: string;
  canonicalPath: string;
  /** Legacy WorldContext district key (kept unified with masterplan district) */
  appDistrictId: WorldDistrictId;
  /** Authoritative physical 3D city district */
  districtId: MasterplanDistrictId;
  place: UnifiedPlace;
  buildingId: string;
  buildingName: string;
  floorIndex: number;
  floorLabel: string;
  roomId: string;
  roomName: string;
  roomPurpose: string;
  interfaceMode: RoomInterfaceMode;
  economyBoundary: SpatialEndpointRoom['economyBoundary'] | null;
  /** Logical workspace classification */
  activeWorkspace:
    | 'courtyard'
    | 'project-sanctuary'
    | 'academy-chamber'
    | 'admin-ops'
    | 'room-stage';
  defaultWorkspaceMode: WorkspaceCompositionMode;
  defaultViewMode: WorldViewMode;
  isHome: boolean;
  isProjectSanctuary: boolean;
  isAcademy: boolean;
  isAdmin: boolean;
  academyChamber: string | null;
  projectSlug: string | null;
  projectTab: string | null;
  dashboardStatus: string | null;
  networkTab: string | null;
  room: SpatialEndpointRoom;
}

const PROJECT_SANCTUARY_RE = /^\/projects\/(?!create$)([^/]+)\/?$/i;
const ACADEMY_ROUTE_RE = /^\/academy(?:\/([^/]+))?\/?$/i;

function normalizeSearch(search: string): string {
  if (!search) return '';
  const raw = search.startsWith('?') ? search.slice(1) : search;
  if (!raw) return '';
  const params = new URLSearchParams(raw);
  const sorted = new URLSearchParams();
  for (const key of [...new Set(params.keys())].sort()) {
    for (const val of params.getAll(key)) {
      sorted.append(key, val);
    }
  }
  const encoded = sorted.toString();
  return encoded ? `?${encoded}` : '';
}

function safeDecodeParam(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Resolve any browser pathname + query string into a single canonical
 * SpatialLocation describing district, building, floor, room, and workspace.
 */
export function resolveSpatialLocation(pathname: string, search = ''): SpatialLocation {
  const rawInput = pathname && pathname.startsWith('/') ? pathname : `/${pathname || ''}`;
  const hashIdx = rawInput.indexOf('#');
  const noHash = hashIdx >= 0 ? rawInput.slice(0, hashIdx) : rawInput;
  const qIdx = noHash.indexOf('?');
  const rawPath = qIdx >= 0 ? noHash.slice(0, qIdx) : noHash;
  const embeddedSearch = qIdx >= 0 ? noHash.slice(qIdx) : '';
  const cleanPath = rawPath.replace(/\/+$/, '') || '/';
  const lowerPath = cleanPath.toLowerCase();
  const normalizedSearch = normalizeSearch(search || embeddedSearch);
  const params = new URLSearchParams(normalizedSearch.startsWith('?') ? normalizedSearch.slice(1) : '');

  const districtId = resolveMasterplanDistrictForRoute(cleanPath, normalizedSearch);
  const place = getPlaceByMasterplanId(districtId);
  const room = resolveEndpointRoomForUrl(cleanPath, normalizedSearch);
  const appDistrictId = getDistrictForRoute(cleanPath);

  const projectMatch = PROJECT_SANCTUARY_RE.exec(cleanPath);
  const academyMatch = ACADEMY_ROUTE_RE.exec(cleanPath);

  const isHome = lowerPath === '/' || lowerPath === '';
  const isProjectSanctuary = Boolean(projectMatch);
  const isAcademy = Boolean(academyMatch) && room.districtId === 'the-academy';
  const isAdmin = lowerPath === '/admin';

  const projectSlug = projectMatch ? safeDecodeParam(projectMatch[1]) : null;
  const academyChamber = isAcademy
    ? safeDecodeParam(academyMatch?.[1] || 'entrance').toLowerCase()
    : null;
  const projectTab = isProjectSanctuary ? params.get('tab')?.toLowerCase() ?? 'overview' : null;
  const dashboardStatus = lowerPath === '/dashboard' ? params.get('status')?.toLowerCase() ?? null : null;
  const networkTab = lowerPath === '/network' ? params.get('tab')?.toLowerCase() ?? 'discover' : null;

  let activeWorkspace: SpatialLocation['activeWorkspace'] = 'room-stage';
  if (isHome) activeWorkspace = 'courtyard';
  else if (isProjectSanctuary) activeWorkspace = 'project-sanctuary';
  else if (isAcademy) activeWorkspace = 'academy-chamber';
  else if (isAdmin) activeWorkspace = 'admin-ops';

  const defaultWorkspaceMode: WorkspaceCompositionMode = isHome ? 'explore' : 'destination';
  const defaultViewMode: WorldViewMode = isHome ? 'overview' : 'district';

  return {
    routeKey: `${cleanPath}${normalizedSearch}`,
    pathname: cleanPath,
    search: normalizedSearch,
    canonicalPath: room.route,
    appDistrictId,
    districtId,
    place,
    buildingId: room.buildingId,
    buildingName: room.buildingName,
    floorIndex: room.floorIndex,
    floorLabel: room.floorLabel,
    roomId: room.roomId,
    roomName: room.roomName,
    roomPurpose: room.roomPurpose,
    interfaceMode: room.interfaceMode,
    economyBoundary: room.economyBoundary ?? null,
    activeWorkspace,
    defaultWorkspaceMode,
    defaultViewMode,
    isHome,
    isProjectSanctuary,
    isAcademy,
    isAdmin,
    academyChamber,
    projectSlug,
    projectTab,
    dashboardStatus,
    networkTab,
    room,
  };
}

/**
 * Deterministic classifier for spatial camera & interior transitions.
 * Eliminates ad-hoc competing transition heuristics across components.
 */
export function buildSpatialTransitionPlan(
  previous: SpatialLocation | null,
  next: SpatialLocation,
  options: { reducedMotion?: boolean } = {},
): SpatialTransitionState {
  if (!previous || previous.routeKey === next.routeKey) {
    return {
      active: false,
      kind: 'none',
      phase: 'idle',
      label: next.roomName,
      fromDistrictId: previous?.districtId ?? null,
      toDistrictId: next.districtId,
      toRoomId: next.roomId,
      progress: 1,
    };
  }

  let kind: SpatialTransitionKind = 'room';
  if (previous.districtId !== next.districtId) {
    kind = 'environmental';
  } else if (previous.isAcademy && next.isAcademy && previous.academyChamber !== next.academyChamber) {
    kind = 'chamber';
  } else if (previous.roomId === next.roomId && previous.activeWorkspace !== next.activeWorkspace) {
    kind = 'workspace';
  } else if (previous.roomId === next.roomId) {
    kind = 'none';
  }

  if (kind === 'none') {
    return {
      active: false,
      kind: 'none',
      phase: 'idle',
      label: next.roomName,
      fromDistrictId: previous.districtId,
      toDistrictId: next.districtId,
      toRoomId: next.roomId,
      progress: 1,
    };
  }

  return {
    active: !options.reducedMotion,
    kind,
    phase: options.reducedMotion ? 'complete' : 'transitioning',
    label: kind === 'environmental' ? next.buildingName : next.roomName,
    fromDistrictId: previous.districtId,
    toDistrictId: next.districtId,
    toRoomId: next.roomId,
    progress: options.reducedMotion ? 1 : kind === 'environmental' ? 0.28 : 0.45,
  };
}

export function mapTransitionKindToLegacyEventType(
  kind: SpatialTransitionKind,
): 'environmental' | 'unfold' | 'display' | 'focused' | 'micro' {
  switch (kind) {
    case 'environmental':
      return 'environmental';
    case 'chamber':
      return 'display';
    case 'workspace':
      return 'focused';
    case 'room':
      return 'unfold';
    default:
      return 'micro';
  }
}
