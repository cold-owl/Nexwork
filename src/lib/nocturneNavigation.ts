/**
 * NOCTURNE — Unified Product Taxonomy & Navigation Registry.
 *
 * Pure TypeScript single source of truth (zero React / Three.js / DOM imports)
 * that reconciles the application routes (`WorldDistrictId`) with the physical
 * 3D city districts (`MasterplanDistrictId`) so users experience ONE coherent
 * product rather than a separate game and website.
 */

import type { MasterplanDistrictId } from './nocturneMasterplan';
import {
  getEndpointRoomByRoomId,
  getEndpointRoomsByDistrict,
  isDynamicRouteTemplate,
  isRecognizedEndpointUrl,
  resolveDynamicRouteWithContext,
  resolveEndpointRoomForUrl,
  type DynamicRouteContext,
  type SpatialEndpointRoom,
} from './nocturneEndpointRegistry';
import type { WorldDistrictId, WorkspaceCompositionMode } from './spatialWorld';

export interface UnifiedPlace {
  id: MasterplanDistrictId;
  code: string;
  /** Plain-language primary product name shown everywhere in UI */
  label: string;
  /** Concise physical architectural district name shown as secondary spatial context */
  worldName: string;
  /** One-line functional purpose for discoverability without tutorials */
  purpose: string;
  /** Primary canonical route */
  route: string;
  /** Linked app district ID in WorldContext */
  appDistrictId: WorldDistrictId;
  /** Default composition mode when opening this place */
  defaultWorkspaceMode: WorkspaceCompositionMode;
  /** Whether this place should appear in the compact home quick-jump strip */
  showInQuickStrip: boolean;
  /** Optional primary task action shortcut for this place */
  primaryAction?: { label: string; route: string };
}

/**
 * The 9 canonical places of NOCTURNE — every navigation surface
 * (Top Bar, Places Drawer, Command Palette, Landing Entry, and 3D World Sync)
 * reads from this single registry.
 */
export const NOCTURNE_PLACES: readonly UnifiedPlace[] = [
  {
    id: 'central-nexus',
    code: '01',
    label: 'Home',
    worldName: 'Central Nexus',
    purpose: 'Orientation, notifications, account, and city entry',
    route: '/',
    appDistrictId: 'home',
    defaultWorkspaceMode: 'explore',
    showInQuickStrip: false,
    primaryAction: { label: 'Open dashboard', route: '/dashboard' },
  },
  {
    id: 'task-court',
    code: '03',
    label: 'Dashboard',
    worldName: 'Task Court',
    purpose: 'Assigned tasks, daily focus, and invitations',
    route: '/dashboard',
    appDistrictId: 'dashboard',
    defaultWorkspaceMode: 'destination',
    showInQuickStrip: true,
    primaryAction: { label: 'New project', route: '/projects/create' },
  },
  {
    id: 'project-district',
    code: '02',
    label: 'Projects',
    worldName: 'Project District',
    purpose: 'Browse, create, and collaborate on builds',
    route: '/discover',
    appDistrictId: 'discover',
    defaultWorkspaceMode: 'destination',
    showInQuickStrip: true,
    primaryAction: { label: 'New project', route: '/projects/create' },
  },
  {
    id: 'archive',
    code: '04',
    label: 'Docs & Code',
    worldName: 'Archive',
    purpose: 'Repositories, records, and knowledge library',
    route: '/repositories',
    appDistrictId: 'discover',
    defaultWorkspaceMode: 'destination',
    showInQuickStrip: true,
  },
  {
    id: 'observatory',
    code: '05',
    label: 'Roadmaps',
    worldName: 'Observatory',
    purpose: 'Roadmaps, milestones, timelines, and project progress',
    route: '/roadmap',
    appDistrictId: 'discover',
    defaultWorkspaceMode: 'destination',
    showInQuickStrip: false,
  },
  {
    id: 'commons',
    code: '06',
    label: 'Community',
    worldName: 'Commons',
    purpose: 'Discussions, people, events, and messages',
    route: '/community',
    appDistrictId: 'community',
    defaultWorkspaceMode: 'destination',
    showInQuickStrip: true,
  },
  {
    id: 'exchange',
    code: '08',
    label: 'Wallet',
    worldName: 'Exchange',
    purpose: 'DP points, PR reputation, and Commerce orders',
    route: '/wallet',
    appDistrictId: 'wallet',
    defaultWorkspaceMode: 'destination',
    showInQuickStrip: true,
  },
  {
    id: 'the-academy',
    code: '09',
    label: 'Academy',
    worldName: 'The Academy',
    purpose: 'Language tracks, labs, and architecture guides',
    route: '/academy',
    appDistrictId: 'academy',
    defaultWorkspaceMode: 'destination',
    showInQuickStrip: true,
  },
  {
    id: 'frontier',
    code: '07',
    label: 'Gaming & Nysor',
    worldName: 'Frontier',
    purpose: 'Missions, XP tracks, and ranked lobbies',
    route: '/gaming',
    appDistrictId: 'gaming',
    defaultWorkspaceMode: 'destination',
    showInQuickStrip: false,
  },
];

export function getPlaceByMasterplanId(id: MasterplanDistrictId): UnifiedPlace {
  return NOCTURNE_PLACES.find((p) => p.id === id) ?? NOCTURNE_PLACES[0];
}

/**
 * Safely split a combined route string (such as `/discover?view=roadmap`) into
 * separate `pathname` and `search` components without losing query parameters.
 */
export function parseRouteParts(route: string, explicitSearch = ''): { pathname: string; search: string } {
  const raw = (route || '/').trim();
  const hashIdx = raw.indexOf('#');
  const noHash = hashIdx >= 0 ? raw.slice(0, hashIdx) : raw;
  const qIdx = noHash.indexOf('?');
  const pathname = (qIdx >= 0 ? noHash.slice(0, qIdx) : noHash) || '/';
  const embeddedSearch = qIdx >= 0 ? noHash.slice(qIdx) : '';
  const normalizedExplicit = explicitSearch
    ? explicitSearch.startsWith('?')
      ? explicitSearch
      : `?${explicitSearch}`
    : '';

  if (embeddedSearch && normalizedExplicit) {
    const merged = new URLSearchParams(embeddedSearch.slice(1));
    const override = new URLSearchParams(normalizedExplicit.slice(1));
    for (const key of new Set(override.keys())) {
      merged.delete(key);
      for (const value of override.getAll(key)) {
        merged.append(key, value);
      }
    }
    const qs = merged.toString();
    return { pathname, search: qs ? `?${qs}` : '' };
  }

  return {
    pathname,
    search: normalizedExplicit || embeddedSearch,
  };
}

export interface PhysicalDestinationInput {
  route?: string;
  districtId?: MasterplanDistrictId;
  buildingId?: string;
  roomId?: string;
}

export interface PhysicalDestinationTarget {
  districtId: MasterplanDistrictId;
  buildingId: string;
  roomId: string;
  room: SpatialEndpointRoom;
  route: string;
  pathname: string;
  search: string;
}

/**
 * Resolve a physical navigation target while strictly preserving an explicit
 * `roomId`, `buildingId`, and `districtId` whenever provided, and separating
 * query strings from pathnames when resolving from a route URL.
 */
export function resolvePhysicalDestination(input: PhysicalDestinationInput): PhysicalDestinationTarget {
  const parsed = input.route ? parseRouteParts(input.route) : null;
  let room: SpatialEndpointRoom | undefined = input.roomId
    ? getEndpointRoomByRoomId(input.roomId)
    : undefined;

  if (!room && parsed) {
    const resolvedFromRoute = resolveEndpointRoomForUrl(parsed.pathname, parsed.search);
    if (
      resolvedFromRoute.endpointId === 'home' &&
      input.districtId &&
      input.districtId !== 'central-nexus'
    ) {
      room = getEndpointRoomsByDistrict(input.districtId)[0] ?? resolvedFromRoute;
    } else {
      room = resolvedFromRoute;
    }
  }

  if (!room && input.districtId) {
    const place = getPlaceByMasterplanId(input.districtId);
    const placeParts = parseRouteParts(place.route);
    room =
      resolveEndpointRoomForUrl(placeParts.pathname, placeParts.search) ??
      getEndpointRoomsByDistrict(input.districtId)[0];
  }

  if (!room) {
    room = resolveEndpointRoomForUrl('/');
  }

  const safeInputRoute =
    input.route && input.route.startsWith('/') && !input.route.startsWith('//')
      ? input.route
      : null;
  const route = safeInputRoute ?? resolveDynamicRouteWithContext(room) ?? '/';
  const routeParts = parseRouteParts(route);

  return {
    districtId: room.districtId,
    buildingId: input.buildingId && input.buildingId === room.buildingId ? input.buildingId : room.buildingId,
    roomId: room.roomId,
    room,
    route,
    pathname: routeParts.pathname,
    search: routeParts.search,
  };
}

/**
 * Resolve ANY application route pathname (+ optional query string, embedded or separate)
 * to its canonical physical district so the 3D world and application workspace never drift.
 */
export function resolveMasterplanDistrictForRoute(pathname: string, search = ''): MasterplanDistrictId {
  const parts = parseRouteParts(pathname, search);
  return resolveEndpointRoomForUrl(parts.pathname, parts.search).districtId;
}

export function resolvePlaceForRoute(pathname: string, search = ''): UnifiedPlace {
  return getPlaceByMasterplanId(resolveMasterplanDistrictForRoute(pathname, search));
}

/**
 * Determine whether game-style world controls (gaze crosshair, WASD legend,
 * mobile touch joystick, and proximity interact prompt) should be visible.
 *
 * They MUST disappear immediately whenever the user is reading, typing,
 * or interacting with a focused/split workspace or modal dialog.
 */
export function shouldShowWorldExplorationChrome(state: {
  cameraMode: 'first-person' | 'third-person' | 'orbit';
  viewMode: 'district' | 'overview' | 'explore';
  workspaceVisible: boolean;
  isProjectSanctuary: boolean;
  homeHeroVisible: boolean;
  overlayOpen: boolean;
  inTransit: boolean;
}): boolean {
  if (state.overlayOpen || state.inTransit) return false;
  if (state.workspaceVisible || state.isProjectSanctuary) return false;
  if (state.homeHeroVisible) return false;
  if (state.viewMode === 'overview') return false;
  return state.cameraMode === 'first-person' || state.cameraMode === 'third-person';
}

/**
 * Format compact unified route titles for secondary routes not equal to
 * their parent district's primary route (e.g. `/settings`, `/login`, `/u/:name`).
 */
export function resolveHeaderRouteLabel(pathname: string, search = ''): string {
  const parts = parseRouteParts(pathname, search);
  const path = parts.pathname.toLowerCase().replace(/\/+$/, '') || '/';
  const fullUrl = parts.search ? `${path}${parts.search}` : path;

  if (!isRecognizedEndpointUrl(fullUrl)) return 'Not found';
  if (path === '/admin') return 'Admin';
  if (path === '/settings') return 'Settings';
  if (path === '/ecosystem') return 'Ecosystem';
  if (
    /^\/u\/[^/]+(?:\/portfolio)?$/.test(path) ||
    /^\/portfolio\/[^/]+$/.test(path)
  ) {
    return 'Profile';
  }
  if (path === '/login') return 'Sign in';
  if (path === '/register') return 'Create account';
  if (path === '/forgot-password' || path === '/reset-password' || path === '/verify-email') {
    return 'Account';
  }
  if (path === '/projects/create') return 'New project';
  if (/^\/projects\/[^/]+$/.test(path)) return 'Project';
  if (path === '/services' || path === '/orders') return 'Commerce';
  if (path === '/nysor') return 'Nysor';
  if (path === '/gaming') return 'Gaming';
  if (path === '/challenges' || /^\/challenges\/[^/]+$/.test(path)) return 'Challenges';
  if (path === '/leaderboards') return 'Leaderboards';
  if (path === '/achievements') return 'Achievements';
  if (path === '/network') return 'Network';
  if (path === '/search') return 'Search';
  if (path === '/cloud') return 'Cloud';
  if (path === '/extensions') return 'Extensions';
  if (path === '/organizations' || /^\/organizations\/[^/]+$/.test(path)) return 'Organizations';
  if (path === '/guilds' || /^\/guilds\/[^/]+$/.test(path)) return 'Guilds';
  if (path === '/opportunities' || path === '/talent') return 'Opportunities';
  if (path === '/mentorship') return 'Mentorship';
  if (path === '/assistant') return 'Assistant';
  return resolvePlaceForRoute(parts.pathname, parts.search).label;
}

export interface NavigableDistrictDoorway {
  room: SpatialEndpointRoom;
  route: string;
}

/**
 * Returns district rooms deduplicated strictly by their concrete navigable URL
 * and excluding dynamic `:slug`/`:username` template rooms whenever concrete context
 * is unavailable so doorway strips never point unrelated labels at a generic parent page.
 */
export function getUniqueNavigableDistrictRooms(
  districtId: MasterplanDistrictId,
  limit = 8,
  context?: DynamicRouteContext,
): NavigableDistrictDoorway[] {
  const rooms = getEndpointRoomsByDistrict(districtId);
  const seenRoutes = new Set<string>();
  const unique: NavigableDistrictDoorway[] = [];

  for (const room of rooms) {
    if (isDynamicRouteTemplate(room.route) && !context) continue;
    const route = resolveDynamicRouteWithContext(room, context);
    if (!route || seenRoutes.has(route)) continue;
    seenRoutes.add(route);
    unique.push({ room, route });
    if (unique.length >= limit) break;
  }

  return unique;
}

export const ARCHIVE_DOCUMENT_LINKS: ReadonlyArray<{ label: string; route: string }> = [
  { label: 'About', route: '/about' },
  { label: 'Guidelines', route: '/guidelines' },
  { label: 'Privacy', route: '/privacy' },
  { label: 'Terms', route: '/terms' },
  { label: 'Contact', route: '/contact' },
];

