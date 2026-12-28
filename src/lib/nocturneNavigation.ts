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
  getConcreteNavigationRoute,
  getEndpointRoomsByDistrict,
  resolveEndpointRoomForUrl,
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
    route: '/discover?view=roadmap',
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
 * Resolve ANY application route pathname to its canonical physical district
 * so the 3D world and application workspace never drift out of sync.
 */
export function resolveMasterplanDistrictForRoute(pathname: string, search = ''): MasterplanDistrictId {
  return resolveEndpointRoomForUrl(pathname, search).districtId;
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
  cameraMode: 'first-person' | 'orbit';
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
  return state.cameraMode === 'first-person';
}

/**
 * Format compact unified route titles for secondary routes not equal to
 * their parent district's primary route (e.g. `/settings`, `/login`, `/u/:name`).
 */
export function resolveHeaderRouteLabel(pathname: string): string {
  const path = pathname.toLowerCase();
  if (path.startsWith('/admin')) return 'Admin';
  if (path.startsWith('/settings')) return 'Settings';
  if (path.startsWith('/ecosystem')) return 'Ecosystem';
  if (path.startsWith('/profile') || path.startsWith('/u/') || path.startsWith('/portfolio/')) return 'Profile';
  if (path.startsWith('/login')) return 'Sign in';
  if (path.startsWith('/register')) return 'Create account';
  if (path.startsWith('/forgot-password') || path.startsWith('/reset-password') || path.startsWith('/verify-email')) {
    return 'Account';
  }
  if (path.startsWith('/projects/create')) return 'New project';
  if (path.startsWith('/projects/')) return 'Project';
  if (path.startsWith('/services') || path.startsWith('/orders')) return 'Commerce';
  if (path.startsWith('/nysor')) return 'Nysor';
  if (path.startsWith('/gaming')) return 'Gaming';
  if (path.startsWith('/challenges')) return 'Challenges';
  if (path.startsWith('/leaderboards')) return 'Leaderboards';
  if (path.startsWith('/achievements')) return 'Achievements';
  if (path.startsWith('/network')) return 'Network';
  if (path.startsWith('/search')) return 'Search';
  if (path.startsWith('/cloud')) return 'Cloud';
  if (path.startsWith('/extensions')) return 'Extensions';
  if (path.startsWith('/organizations')) return 'Organizations';
  if (path.startsWith('/opportunities') || path.startsWith('/talent')) return 'Opportunities';
  if (path.startsWith('/mentorship')) return 'Mentorship';
  if (path.startsWith('/assistant')) return 'Assistant';
  return resolvePlaceForRoute(pathname).label;
}

export interface NavigableDistrictDoorway {
  room: SpatialEndpointRoom;
  route: string;
}

/**
 * Returns district rooms deduplicated strictly by their concrete navigable URL
 * so room doorway corridors never render multiple buttons pointing to the same
 * fallback route (e.g. five `:slug` project sub-rooms all collapsing to `/discover`).
 */
export function getUniqueNavigableDistrictRooms(
  districtId: MasterplanDistrictId,
  limit = 8,
): NavigableDistrictDoorway[] {
  const rooms = getEndpointRoomsByDistrict(districtId);
  const seenRoutes = new Set<string>();
  const unique: NavigableDistrictDoorway[] = [];

  for (const room of rooms) {
    // Skip dynamic `:slug` sub-rooms when no concrete project is selected
    const route = getConcreteNavigationRoute(room);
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

