/**
 * Connected 3D World Topology for Draftwork — NOCTURNE Edition.
 *
 * Pure module (zero Three.js or DOM imports) defining the 10 architectural
 * districts, camera poses, pathway geometry, real-data project/community
 * spatial layouts, and route resolution. Tested deterministically via `node:test`.
 */

export type WorldDistrictId =
  | 'home'
  | 'discover'
  | 'projects'
  | 'dashboard'
  | 'community'
  | 'profile'
  | 'wallet'
  | 'gaming'
  | 'nysor'
  | 'academy'
  | 'settings';

export type WorldViewMode = 'district' | 'overview' | 'explore';

/**
 * Primary spatial composition state governing how the persistent 3D world
 * and application workspace share the viewport:
 * - explore:     World-first roaming, open landmarks, minimal UI chrome.
 * - destination: Integrated open stage where sculpture frames the route directly.
 * - focused:     Full-viewport work surface with calm architectural depth behind.
 */
export type WorkspaceCompositionMode = 'explore' | 'destination' | 'focused';

export interface SpatialReturnPoint {
  route: string;
  districtId: WorldDistrictId;
  label: string;
}

export interface ActiveProjectTelemetry {
  slug: string;
  name: string;
  category?: string;
  maturityLevel: 'idea' | 'active' | 'established' | string;
  tasksTotal: number;
  tasksCompleted: number;
  milestonesCount: number;
  membersCount: number;
  activeTab: string;
  updatedAt?: string;
}

export interface ProjectArchitectureSpec {
  maturityTiers: 1 | 2 | 3;
  completionRatio: number;
  hasTasks: boolean;
  progressColumnHeight: number;
  milestoneArcs: number;
  memberPylons: number;
  focusPlaneAngle: number;
  accentIntensity: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface WorldDistrict {
  id: WorldDistrictId;
  index: string;
  label: string;
  shortLabel: string;
  /** Plain-language functional cue so first-time users instantly understand each space */
  purpose: string;
  subtitle: string;
  route: string;
  hotkey: string;
  position: Vec3;
  /** Offset from district origin where the camera rests (desktop) */
  cameraOffset: Vec3;
  /** Offset from district origin where the camera looks */
  lookOffset: Vec3;
  /** Accent hex color strictly within Draftwork's Nocturne electric-violet & silver palette */
  accentHex: number;
  /** CSS accent color matching destination atmosphere (dark theme) */
  accentCss: string;
  /** CSS accent color matching destination atmosphere (light theme) */
  accentCssLight: string;
  /** Subtle sky zenith tint for smooth environmental cross-fade */
  moodSkyHex: number;
  /** Subtle sky horizon atmospheric tint */
  moodHorizonHex: number;
  /** Subtle ambient light aura hex */
  moodGlowHex: number;
  /** Approximate vertical label anchor above sculptural centerpiece */
  labelHeight: number;
  /** Radius of district ground sanctuary ring */
  plinthRadius: number;
  /** Connected sibling districts linked by luminous passages */
  connections: WorldDistrictId[];
}

export interface RecentProjectItem {
  slug: string;
  name: string;
  visitedAt: number;
}

export interface WorldHistoryState {
  recentDistricts: WorldDistrictId[];
  recentProjects: RecentProjectItem[];
}

export interface ProjectedLabelCandidate {
  id: WorldDistrictId;
  x: number;
  y: number;
  width: number;
  height: number;
  priority: number;
  visible: boolean;
}

export interface ResolvedLabelPlacement {
  id: WorldDistrictId;
  x: number;
  y: number;
  visible: boolean;
  dimmed: boolean;
}

export const WORLD_HISTORY_STORAGE_KEY = 'draftwork_world_history_v1';

export interface WorldCameraPose {
  position: Vec3;
  target: Vec3;
}

export interface WorldProjectNodeInput {
  slug: string;
  name: string;
  category?: string;
  maturityLevel?: number | string;
  openTaskCount?: number;
  contributorCount?: number;
}

export interface WorldProjectNodeLayout {
  slug: string;
  name: string;
  position: Vec3;
  height: number;
  angle: number;
}

export interface WorldCommunityNodeInput {
  id: string;
  label: string;
  username?: string;
}

export interface WorldCommunityNodeLayout {
  id: string;
  label: string;
  username?: string;
  position: Vec3;
}

/** Playable world plateau radius and free-roam pan bounds */
export const WORLD_RADIUS = 64;
export const WORLD_PAN_LIMIT = 46;
export const WORLD_DEFAULT_FOV = 38;

export const OVERVIEW_CAMERA_DESKTOP: WorldCameraPose = {
  position: { x: 0, y: 112, z: 148 },
  target: { x: 0, y: 4, z: 0 },
};

export const OVERVIEW_CAMERA_MOBILE: WorldCameraPose = {
  position: { x: 0, y: 138, z: 176 },
  target: { x: 0, y: 4, z: 0 },
};

/**
 * 10 distinct Nocturne architectural destinations positioned on one continuous
 * void-obsidian basin. Minimum pairwise center separation is >= 14.5m so no
 * monuments or sanctuary rings ever collide.
 */
export const WORLD_DISTRICTS: readonly WorldDistrict[] = [
  {
    id: 'home',
    index: '01',
    label: 'Atrium',
    shortLabel: 'Atrium',
    purpose: 'Home & orientation',
    subtitle: 'Monumental Pantheon rotunda connecting every Draftwork space',
    route: '/',
    hotkey: '1',
    position: { x: 0, y: 0, z: 0 },
    cameraOffset: { x: 26, y: 20, z: 62 },
    lookOffset: { x: -10, y: 12, z: -4 },
    accentHex: 0xa855f7,
    accentCss: '#a855f7',
    accentCssLight: '#6d28d9',
    moodSkyHex: 0x16162a,
    moodHorizonHex: 0x3b335c,
    moodGlowHex: 0x9b6ae8,
    labelHeight: 29.8,
    plinthRadius: 6.4,
    connections: ['dashboard', 'discover', 'community', 'wallet', 'gaming', 'nysor'],
  },
  {
    id: 'dashboard',
    index: '02',
    label: 'Dashboard',
    shortLabel: 'Dashboard',
    purpose: 'Tasks & daily focus',
    subtitle: 'Observatory tower housing active workspaces, tasks, and focus',
    route: '/dashboard',
    hotkey: '2',
    position: { x: 0, y: 0, z: -24 },
    cameraOffset: { x: 16.5, y: 12.2, z: 22.8 },
    lookOffset: { x: 0, y: 10.6, z: 0 },
    accentHex: 0xd8d2e2,
    accentCss: '#d8d2e2',
    accentCssLight: '#4c3f63',
    moodSkyHex: 0x191930,
    moodHorizonHex: 0x3e3962,
    moodGlowHex: 0xb4a4d8,
    labelHeight: 26.8,
    plinthRadius: 4.8,
    connections: ['home', 'discover', 'community', 'academy'],
  },
  {
    id: 'discover',
    index: '03',
    label: 'Discover',
    shortLabel: 'Discover',
    purpose: 'Browse projects & ideas',
    subtitle: 'Cantilevered exhibition hall framing live project monoliths',
    route: '/discover',
    hotkey: '3',
    position: { x: -22, y: 0, z: -15 },
    cameraOffset: { x: 15.8, y: 10.2, z: 21.4 },
    lookOffset: { x: 0, y: 7.8, z: 0 },
    accentHex: 0xa855f7,
    accentCss: '#a855f7',
    accentCssLight: '#6d28d9',
    moodSkyHex: 0x1c1832,
    moodHorizonHex: 0x433564,
    moodGlowHex: 0xa778ee,
    labelHeight: 21.4,
    plinthRadius: 5.4,
    connections: ['home', 'dashboard', 'projects', 'settings'],
  },
  {
    id: 'projects',
    index: '04',
    label: 'Projects',
    shortLabel: 'Projects',
    purpose: 'Workspaces & repositories',
    subtitle: 'Sanctuary gateway for repositories, tasks, milestones, and teams',
    route: '/discover',
    hotkey: '4',
    position: { x: -29, y: 0, z: 6 },
    cameraOffset: { x: 14.5, y: 9.8, z: 18.6 },
    lookOffset: { x: 0, y: 7.2, z: 0 },
    accentHex: 0xc084fc,
    accentCss: '#c084fc',
    accentCssLight: '#7c3aed',
    moodSkyHex: 0x1e1a36,
    moodHorizonHex: 0x423562,
    moodGlowHex: 0x9b6ae8,
    labelHeight: 24.4,
    plinthRadius: 4.8,
    connections: ['discover', 'wallet', 'settings'],
  },
  {
    id: 'community',
    index: '05',
    label: 'Community',
    shortLabel: 'Community',
    purpose: 'Discussions & people',
    subtitle: 'Commons amphitheater forum for discussions and collaboration',
    route: '/community',
    hotkey: '5',
    position: { x: 22, y: 0, z: -15 },
    cameraOffset: { x: -15.6, y: 10.6, z: 19.8 },
    lookOffset: { x: 0, y: 6.4, z: 0 },
    accentHex: 0xc084fc,
    accentCss: '#c084fc',
    accentCssLight: '#7c3aed',
    moodSkyHex: 0x1f1934,
    moodHorizonHex: 0x463666,
    moodGlowHex: 0xb48bf2,
    labelHeight: 16.5,
    plinthRadius: 5.0,
    connections: ['home', 'dashboard', 'profile', 'academy'],
  },
  {
    id: 'profile',
    index: '06',
    label: 'Profile',
    shortLabel: 'Profile',
    purpose: 'Identity & verified work',
    subtitle: 'Fluted identity spire celebrating reputation and verified work',
    route: '/login',
    hotkey: '6',
    position: { x: 29, y: 0, z: 6 },
    cameraOffset: { x: -16.8, y: 11.4, z: 21.8 },
    lookOffset: { x: 0, y: 12.2, z: 0 },
    accentHex: 0xd8d2e2,
    accentCss: '#d8d2e2',
    accentCssLight: '#5b4c70',
    moodSkyHex: 0x1b1830,
    moodHorizonHex: 0x3f375e,
    moodGlowHex: 0xa98ee6,
    labelHeight: 33.2,
    plinthRadius: 4.5,
    connections: ['community', 'nysor'],
  },
  {
    id: 'wallet',
    index: '07',
    label: 'Wallet & Economy',
    shortLabel: 'Wallet',
    purpose: 'DP, reputation & orders',
    subtitle: 'Octagonal vault separating DP, PR, Gaming XP, Nysor XP, and Commerce',
    route: '/wallet',
    hotkey: '7',
    position: { x: -18, y: 0, z: 21 },
    cameraOffset: { x: 16.4, y: 10.2, z: 20.6 },
    lookOffset: { x: 0, y: 8.6, z: 0 },
    accentHex: 0xd8d2e2,
    accentCss: '#d8d2e2',
    accentCssLight: '#4c3f63',
    moodSkyHex: 0x1a172e,
    moodHorizonHex: 0x3d335c,
    moodGlowHex: 0xb28ef0,
    labelHeight: 23.4,
    plinthRadius: 5.0,
    connections: ['home', 'projects', 'gaming'],
  },
  {
    id: 'gaming',
    index: '08',
    label: 'Gaming Hub',
    shortLabel: 'Gaming',
    purpose: 'Missions & leaderboards',
    subtitle: 'Frontier arena citadel for missions, seasons, and team challenges',
    route: '/gaming',
    hotkey: '8',
    position: { x: 0, y: 0, z: 27 },
    cameraOffset: { x: 17.8, y: 11.8, z: 22.4 },
    lookOffset: { x: 0, y: 9.8, z: 0 },
    accentHex: 0x8b5cf6,
    accentCss: '#a78bfa',
    accentCssLight: '#5b21b6',
    moodSkyHex: 0x181734,
    moodHorizonHex: 0x3a3466,
    moodGlowHex: 0x9470e8,
    labelHeight: 27.6,
    plinthRadius: 5.4,
    connections: ['home', 'wallet', 'nysor'],
  },
  {
    id: 'nysor',
    index: '09',
    label: 'Nysor Sanctuary',
    shortLabel: 'Nysor',
    purpose: 'Ranked contributor track',
    subtitle: 'Five-tier ziggurat ascending from Recruit to Steward',
    route: '/nysor',
    hotkey: '9',
    position: { x: 20, y: 0, z: 22 },
    cameraOffset: { x: -18.4, y: 12.6, z: 23.8 },
    lookOffset: { x: 0, y: 12.6, z: 0 },
    accentHex: 0xa855f7,
    accentCss: '#c084fc',
    accentCssLight: '#6d28d9',
    moodSkyHex: 0x1d1734,
    moodHorizonHex: 0x463468,
    moodGlowHex: 0x9d6ce6,
    labelHeight: 34.4,
    plinthRadius: 5.2,
    connections: ['home', 'gaming', 'profile'],
  },
  {
    id: 'settings',
    index: '10',
    label: 'Settings',
    shortLabel: 'Settings',
    purpose: 'Display, privacy & account',
    subtitle: 'Calibration chamber for quality, theme, motion, and security',
    route: '/settings',
    hotkey: '0',
    position: { x: -34, y: 0, z: -26 },
    cameraOffset: { x: 14.8, y: 9.6, z: 17.8 },
    lookOffset: { x: 0, y: 7.4, z: 0 },
    accentHex: 0xb9b0c9,
    accentCss: '#d8d2e2',
    accentCssLight: '#534768',
    moodSkyHex: 0x18172c,
    moodHorizonHex: 0x373356,
    moodGlowHex: 0xa194c8,
    labelHeight: 18.8,
    plinthRadius: 4.2,
    connections: ['discover', 'projects'],
  },
  {
    id: 'academy',
    index: '11',
    label: 'The Academy',
    shortLabel: 'Academy',
    purpose: 'Learn code, architecture & AI',
    subtitle: 'Monumental university campus with AI mentor, coding labs, and architecture hall',
    route: '/academy',
    hotkey: 'a',
    position: { x: 34, y: 0, z: -26 },
    cameraOffset: { x: -16.8, y: 12.2, z: 22.8 },
    lookOffset: { x: 0, y: 8.2, z: -1.0 },
    accentHex: 0xd8b4fe,
    accentCss: '#d8b4fe',
    accentCssLight: '#6d28d9',
    moodSkyHex: 0x1b1936,
    moodHorizonHex: 0x453b6e,
    moodGlowHex: 0xb794f4,
    labelHeight: 28.8,
    plinthRadius: 6.2,
    connections: ['dashboard', 'community', 'profile'],
  },
];

const DISTRICT_MAP: Record<WorldDistrictId, WorldDistrict> = Object.fromEntries(
  WORLD_DISTRICTS.map((d) => [d.id, d]),
) as Record<WorldDistrictId, WorldDistrict>;

export function getDistrictById(id: WorldDistrictId): WorldDistrict {
  return DISTRICT_MAP[id];
}

/**
 * Resolve any real Draftwork URL pathname into its connected 3D district.
 */
export function getDistrictForRoute(pathname: string): WorldDistrictId {
  const path = (pathname || '/').toLowerCase().split('?')[0].split('#')[0].replace(/\/+$/, '') || '/';
  if (path === '/') return 'home';

  // Handle route aliases and secondary pages before broad prefixes. A route that
  // is not the home route must never fall through to "home", which activates the
  // city overview and overlays the Atlas on ordinary application pages.
  if (path.startsWith('/dashboard') || path.startsWith('/notifications') || path.startsWith('/assistant')) {
    return 'dashboard';
  }
  if (path.startsWith('/nysor')) return 'nysor';
  if (path.startsWith('/academy') || path.startsWith('/mentorship')) return 'academy';
  if (path.startsWith('/gaming') || path.startsWith('/challenges') || path.startsWith('/leaderboards') || path.startsWith('/achievements')) {
    return 'gaming';
  }
  if (path.startsWith('/wallet') || path.startsWith('/credits') || path.startsWith('/commerce') ||
      path.startsWith('/cloud') || path.startsWith('/services') || path.startsWith('/orders')) {
    return 'wallet';
  }
  if (path.startsWith('/community') || path.startsWith('/network') || path.startsWith('/guilds') ||
      path.startsWith('/collaboration') ||
      path.startsWith('/opportunities') || path.startsWith('/talent')) {
    return 'community';
  }
  if (path.startsWith('/u/') || path.startsWith('/portfolio')) return 'community';
  if (path.startsWith('/profile')) return 'profile';
  if (path.startsWith('/projects')) return 'projects';
  if (path.startsWith('/organizations') || path.startsWith('/discover') || path.startsWith('/search') || path.startsWith('/repositories') ||
      path.startsWith('/about') || path.startsWith('/privacy') || path.startsWith('/terms') ||
      path.startsWith('/guidelines') || path.startsWith('/extensions')) {
    return 'discover';
  }
  if (path.startsWith('/settings') || path.startsWith('/ecosystem') || path.startsWith('/admin') ||
      path.startsWith('/login') || path.startsWith('/register') || path.startsWith('/verify-email') ||
      path.startsWith('/forgot-password') || path.startsWith('/reset-password') || path.startsWith('/contact')) {
    return 'settings';
  }

  // Unknown non-home routes should remain in a neutral app district, not activate
  // the city Atlas. Settings is the safest non-game fallback for future routes.
  return 'settings';
}

const TAB_ORBIT_OFFSETS: Record<string, { yaw: number; elev: number; dist: number }> = {
  overview: { yaw: 0.0, elev: 0.0, dist: 1.0 },
  tasks: { yaw: 0.28, elev: 0.8, dist: 0.96 },
  discussions: { yaw: -0.32, elev: 0.3, dist: 1.02 },
  github: { yaw: 0.56, elev: 0.5, dist: 0.98 },
  knowledge: { yaw: -0.52, elev: 1.1, dist: 1.04 },
  team: { yaw: 0.82, elev: 1.4, dist: 1.1 },
  roadmap: { yaw: -0.84, elev: 1.6, dist: 1.12 },
  activity: { yaw: 1.1, elev: 1.2, dist: 1.08 },
  settings: { yaw: -1.18, elev: 0.9, dist: 1.06 },
};

/**
 * Compute camera pose for a given district, view mode, and spatial composition state.
 * - explore:     Monument centered cleanly in open 3D space.
 * - destination: Monument framed symmetrically above the integrated spatial stage
 *                (no rigid half-screen horizontal shove).
 * - focused:     Calm elevated wide sanctuary backdrop behind the near-full-viewport
 *                work canvas so surrounding architecture stays present and tranquil.
 */
export function getCameraPoseForDistrict(
  id: WorldDistrictId,
  options: {
    isMobile?: boolean;
    viewMode?: WorldViewMode;
    workspaceMode?: WorkspaceCompositionMode;
    panelOpen?: boolean;
    activeTab?: string;
  } = {},
): WorldCameraPose {
  const isMobile = Boolean(options.isMobile);
  const viewMode = options.viewMode ?? 'district';
  const effectiveWorkspaceMode: WorkspaceCompositionMode =
    options.workspaceMode ??
    (viewMode === 'explore'
      ? 'explore'
      : options.panelOpen && id !== 'home'
        ? 'destination'
        : 'explore');

  if (viewMode === 'overview') {
    return isMobile ? OVERVIEW_CAMERA_MOBILE : OVERVIEW_CAMERA_DESKTOP;
  }

  const d = getDistrictById(id);
  const distScale = isMobile ? (id === 'home' ? 1.18 : 1.32) : 1.0;
  const heightBonus = isMobile ? (id === 'home' ? 8.5 : 1.9) : 0;

  // On mobile Atrium, center horizontally and shift target down so sculpture rises in upper half above headline
  const mobileHomeCenterX = isMobile && id === 'home' ? -d.lookOffset.x : 0;
  const mobileHomeShiftY = isMobile && id === 'home' ? -1.8 : 0;

  // Slight deterministic camera shift when switching project tabs within the persistent sanctuary
  const tabSpec = id === 'projects' && options.activeTab ? TAB_ORBIT_OFFSETS[options.activeTab] : undefined;
  const baseOx = d.cameraOffset.x * distScale;
  const baseOz = d.cameraOffset.z * distScale;
  const yaw = tabSpec?.yaw ?? 0;
  const rotOx = yaw !== 0 ? baseOx * Math.cos(yaw) - baseOz * Math.sin(yaw) : baseOx;
  const rotOz = yaw !== 0 ? baseOx * Math.sin(yaw) + baseOz * Math.cos(yaw) : baseOz;
  const distMult = tabSpec?.dist ?? 1.0;
  const elevBonus = tabSpec?.elev ?? 0;

  if (effectiveWorkspaceMode === 'destination' && id !== 'home') {
    // Frame each monument heroically in the open left 60% viewport beside the compact right spatial wing (desktop)
    // or in the upper aperture above the sheet (mobile).
    const destDist = isMobile ? 1.24 : 1.14;
    const destElev = isMobile ? 0.85 : 1.1;
    const destTargetYShift = isMobile ? -2.2 : -0.65;
    const camX = d.position.x + rotOx * distMult * destDist;
    const camY = d.position.y + d.cameraOffset.y * distScale + heightBonus + elevBonus + destElev;
    const camZ = d.position.z + rotOz * distMult * destDist;

    let rightShiftX = 0;
    let rightShiftZ = 0;
    if (!isMobile) {
      const fx = d.position.x - camX;
      const fz = d.position.z - camZ;
      const fLen = Math.hypot(fx, fz) || 1;
      // Horizontal right vector = normalize(forward x up) = (-fz/len, fx/len)
      const rx = -fz / fLen;
      const rz = fx / fLen;
      const shiftMag = Math.min(8.5, fLen * 0.24);
      rightShiftX = rx * shiftMag;
      rightShiftZ = rz * shiftMag;
    }

    return {
      position: {
        x: camX,
        y: camY,
        z: camZ,
      },
      target: {
        x: d.position.x + rightShiftX,
        y: d.position.y + d.lookOffset.y + destTargetYShift,
        z: d.position.z + d.lookOffset.z + rightShiftZ,
      },
    };
  }

  if (effectiveWorkspaceMode === 'focused' && id !== 'home') {
    // Serene wide perimeter perspective behind the full-viewport work surface
    const focusDist = isMobile ? 1.48 : 1.56;
    const focusElev = isMobile ? 3.2 : 4.6;
    return {
      position: {
        x: d.position.x + rotOx * distMult * focusDist,
        y: d.position.y + d.cameraOffset.y * distScale + heightBonus + elevBonus + focusElev,
        z: d.position.z + rotOz * distMult * focusDist,
      },
      target: {
        x: d.position.x,
        y: d.position.y + 1.4,
        z: d.position.z,
      },
    };
  }

  return {
    position: {
      x: d.position.x + rotOx * distMult,
      y: d.position.y + d.cameraOffset.y * distScale + heightBonus + elevBonus,
      z: d.position.z + rotOz * distMult,
    },
    target: {
      x: d.position.x + d.lookOffset.x + mobileHomeCenterX,
      y: d.position.y + d.lookOffset.y + mobileHomeShiftY,
      z: d.position.z + d.lookOffset.z,
    },
  };
}

/**
 * Deterministic mapping from real project state into 3D architectural geometry specs.
 * Never invents progress, milestones, or collaborators — returns neutral base geometry when empty.
 */
export function computeProjectArchitectureSpec(
  telemetry: ActiveProjectTelemetry | null | undefined,
): ProjectArchitectureSpec {
  if (!telemetry) {
    return {
      maturityTiers: 1,
      completionRatio: 0,
      hasTasks: false,
      progressColumnHeight: 0.25,
      milestoneArcs: 0,
      memberPylons: 0,
      focusPlaneAngle: 0,
      accentIntensity: 0.45,
    };
  }

  const maturityRaw = String(telemetry.maturityLevel || '').toLowerCase();
  const maturityTiers: 1 | 2 | 3 =
    maturityRaw === 'established' || maturityRaw === '3'
      ? 3
      : maturityRaw === 'active' || maturityRaw === '2'
        ? 2
        : 1;

  const total = Math.max(0, Math.floor(telemetry.tasksTotal || 0));
  const completed = Math.max(0, Math.min(total, Math.floor(telemetry.tasksCompleted || 0)));
  const hasTasks = total > 0;
  const completionRatio = hasTasks ? completed / total : 0;

  // Height strictly reflects real maturity base + real task completion fill
  const progressColumnHeight = 0.55 + (maturityTiers - 1) * 0.45 + completionRatio * 2.1;
  const milestoneArcs = Math.min(6, Math.max(0, Math.floor(telemetry.milestonesCount || 0)));
  const memberPylons = Math.min(12, Math.max(0, Math.floor(telemetry.membersCount || 0)));
  const focusPlaneAngle = TAB_ORBIT_OFFSETS[telemetry.activeTab]?.yaw ?? 0;
  const accentIntensity = Math.min(1, 0.42 + completionRatio * 0.4 + (maturityTiers - 1) * 0.09);

  return {
    maturityTiers,
    completionRatio,
    hasTasks,
    progressColumnHeight,
    milestoneArcs,
    memberPylons,
    focusPlaneAngle,
    accentIntensity,
  };
}

/** Deterministic spatial return-point stack helpers */
export function pushSpatialReturnPoint(
  stack: SpatialReturnPoint[],
  point: SpatialReturnPoint,
  maxItems = 8,
): SpatialReturnPoint[] {
  const cleanRoute = point.route.trim();
  if (!cleanRoute) return stack;
  if (stack.length > 0 && stack[stack.length - 1].route === cleanRoute) {
    return stack;
  }
  const next = [...stack, { ...point, route: cleanRoute }];
  return next.length > maxItems ? next.slice(next.length - maxItems) : next;
}

export function popSpatialReturnPoint(
  stack: SpatialReturnPoint[],
): { target: SpatialReturnPoint | null; rest: SpatialReturnPoint[] } {
  if (stack.length === 0) return { target: null, rest: [] };
  const target = stack[stack.length - 1];
  return { target, rest: stack.slice(0, -1) };
}

/** Cycle districts deterministically (used by Arrow keys, swipe, and dock buttons) */
export function getAdjacentDistrict(
  current: WorldDistrictId,
  direction: 1 | -1,
): WorldDistrict {
  const idx = WORLD_DISTRICTS.findIndex((d) => d.id === current);
  const safeIdx = idx === -1 ? 0 : idx;
  const nextIdx = (safeIdx + direction + WORLD_DISTRICTS.length) % WORLD_DISTRICTS.length;
  return WORLD_DISTRICTS[nextIdx];
}

/** Find district by single numeric hotkey ('1'..'9','0') */
export function getDistrictByHotkey(key: string): WorldDistrict | null {
  return WORLD_DISTRICTS.find((d) => d.hotkey === key) ?? null;
}

/** Deduplicated undirected edges connecting districts across the obsidian plateau */
export function getUniqueWorldEdges(): Array<{ from: WorldDistrict; to: WorldDistrict }> {
  const seen = new Set<string>();
  const edges: Array<{ from: WorldDistrict; to: WorldDistrict }> = [];

  for (const from of WORLD_DISTRICTS) {
    for (const targetId of from.connections) {
      const pairKey = [from.id, targetId].sort().join('::');
      if (seen.has(pairKey)) continue;
      const to = DISTRICT_MAP[targetId];
      if (!to) continue;
      seen.add(pairKey);
      edges.push({ from, to });
    }
  }
  return edges;
}

/** Compute slight midpoint elevation for subtle architectural causeways */
export function computeWorldPathWaypoints(from: Vec3, to: Vec3, segments = 8): Vec3[] {
  const pts: Vec3[] = [];
  const count = Math.max(2, segments);
  for (let i = 0; i <= count; i++) {
    const t = i / count;
    pts.push({
      x: from.x + (to.x - from.x) * t,
      y: 0.04,
      z: from.z + (to.z - from.z) * t,
    });
  }
  return pts;
}

/** Compute real-data project monolith positions ringing Discover */
export function computeProjectNodePositions(
  projects: WorldProjectNodeInput[],
  center: Vec3 = DISTRICT_MAP.discover.position,
): WorldProjectNodeLayout[] {
  const limited = projects.slice(0, 8);
  const count = limited.length;
  if (count === 0) return [];

  return limited.map((proj, idx) => {
    const angle = (idx / Math.max(count, 1)) * Math.PI * 2 - Math.PI / 4;
    const radius = 3.2 + (idx % 2) * 1.15;
    const maturityRaw = proj.maturityLevel;
    const maturityNum =
      typeof maturityRaw === 'number'
        ? maturityRaw
        : maturityRaw === 'established'
          ? 3
          : maturityRaw === 'active'
            ? 2
            : maturityRaw === 'idea'
              ? 1
              : Number(maturityRaw) || 1;
    const taskBoost = Math.min(1.0, Math.max(0, (proj.openTaskCount ?? 0) * 0.14));
    const height = 1.15 + Math.min(5, Math.max(1, maturityNum)) * 0.52 + taskBoost;
    return {
      slug: proj.slug,
      name: proj.name,
      position: {
        x: center.x + Math.cos(angle) * radius,
        y: 0,
        z: center.z + Math.sin(angle) * radius,
      },
      height,
      angle,
    };
  });
}

/** Compute real-data community contributor nodes around Community */
export function computeCommunityNodePositions(
  nodes: WorldCommunityNodeInput[],
  center: Vec3 = DISTRICT_MAP.community.position,
): WorldCommunityNodeLayout[] {
  const limited = nodes.slice(0, 8);
  const count = limited.length;
  if (count === 0) return [];

  return limited.map((node, idx) => {
    const angle = (idx / Math.max(count, 1)) * Math.PI * 2;
    const radius = 3.1 + (idx % 2) * 0.9;
    const y = 1.1 + (idx % 3) * 0.65;
    return {
      id: node.id,
      label: node.label,
      username: node.username,
      position: {
        x: center.x + Math.cos(angle) * radius,
        y,
        z: center.z + Math.sin(angle) * radius,
      },
    };
  });
}

/** Clamp free-roam XZ target so camera never drifts off the architectural plateau */
export function clampPanTarget(x: number, z: number, limit = WORLD_PAN_LIMIT): { x: number; z: number } {
  const safeLimit = Math.max(4, limit);
  return {
    x: Math.max(-safeLimit, Math.min(safeLimit, x)),
    z: Math.max(-safeLimit, Math.min(safeLimit, z)),
  };
}

/** Find the closest district to any world XZ point */
export function findNearestDistrict(x: number, z: number): WorldDistrict {
  let best = WORLD_DISTRICTS[0];
  let bestDistSq = Infinity;
  for (const d of WORLD_DISTRICTS) {
    const dx = d.position.x - x;
    const dz = d.position.z - z;
    const dSq = dx * dx + dz * dz;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      best = d;
    }
  }
  return best;
}

/** Format a district's coordinate signature cleanly for architectural HUD display */
export function formatDistrictCoords(district: WorldDistrict): string {
  const fmt = (n: number) => `${n >= 0 ? '+' : ''}${Math.round(n)}`;
  return `${fmt(district.position.x)}E / ${fmt(-district.position.z)}N`;
}

/**
 * Resolve destination URL dynamically from live user & project context so no
 * district ever navigates to a hardcoded demo slug or demo profile.
 */
export function resolveDistrictRoute(
  id: WorldDistrictId,
  context: {
    username?: string | null;
    recentProjectSlug?: string | null;
    firstProjectSlug?: string | null;
  } = {},
): string {
  if (id === 'projects') {
    const slug = context.recentProjectSlug || context.firstProjectSlug;
    return slug ? `/projects/${encodeURIComponent(slug)}` : '/discover';
  }
  if (id === 'profile') {
    return context.username ? `/u/${encodeURIComponent(context.username)}` : '/login';
  }
  return getDistrictById(id).route;
}

const VALID_DISTRICT_IDS = new Set<string>(WORLD_DISTRICTS.map((d) => d.id));

export function parseRecentWorldHistory(raw: string | null | undefined): WorldHistoryState {
  if (!raw) return { recentDistricts: [], recentProjects: [] };
  try {
    const parsed = JSON.parse(raw) as Partial<WorldHistoryState>;
    const recentDistricts = Array.isArray(parsed.recentDistricts)
      ? parsed.recentDistricts
          .filter((id): id is WorldDistrictId => typeof id === 'string' && VALID_DISTRICT_IDS.has(id))
          .slice(0, 5)
      : [];
    const recentProjects = Array.isArray(parsed.recentProjects)
      ? parsed.recentProjects
          .filter(
            (p): p is RecentProjectItem =>
              Boolean(p) &&
              typeof p.slug === 'string' &&
              p.slug.length > 0 &&
              typeof p.name === 'string' &&
              p.name.length > 0 &&
              typeof p.visitedAt === 'number' &&
              Number.isFinite(p.visitedAt),
          )
          .slice(0, 5)
      : [];
    return { recentDistricts, recentProjects };
  } catch {
    return { recentDistricts: [], recentProjects: [] };
  }
}

export function recordRecentDistrict(
  history: WorldHistoryState,
  id: WorldDistrictId,
  maxItems = 5,
): WorldHistoryState {
  if (id === 'home') return history;
  const next = [id, ...history.recentDistricts.filter((item) => item !== id)].slice(0, maxItems);
  return { ...history, recentDistricts: next };
}

export function recordRecentProject(
  history: WorldHistoryState,
  project: { slug: string; name: string },
  now = Date.now(),
  maxItems = 5,
): WorldHistoryState {
  const slug = project.slug.trim();
  const name = project.name.trim();
  if (!slug || !name) return history;
  const next: RecentProjectItem[] = [
    { slug, name, visitedAt: now },
    ...history.recentProjects.filter((item) => item.slug !== slug),
  ].slice(0, maxItems);
  return { ...history, recentProjects: next };
}

/**
 * Deterministic screen-space bounding-box resolver for 3D-projected district
 * labels so distant landmarks never overlap awkwardly on top of one another.
 */
export function resolveCollidingLabels(
  candidates: ProjectedLabelCandidate[],
  options: { padX?: number; padY?: number; viewportHeight?: number } = {},
): Record<WorldDistrictId, ResolvedLabelPlacement> {
  const padX = options.padX ?? 6;
  const padY = options.padY ?? 4;
  const maxY = (options.viewportHeight ?? 900) - 78;
  const minY = 66;

  const result = {} as Record<WorldDistrictId, ResolvedLabelPlacement>;
  const visible = candidates
    .filter((c) => c.visible)
    .sort((a, b) => b.priority - a.priority);

  const placed: Array<{ left: number; right: number; top: number; bottom: number }> = [];

  for (const c of candidates) {
    if (!c.visible) {
      result[c.id] = { id: c.id, x: c.x, y: c.y, visible: false, dimmed: false };
    }
  }

  for (const c of visible) {
    const halfW = c.width * 0.5 + padX;
    let y = c.y;
    let dimmed = false;

    const overlaps = (testY: number) => {
      const left = c.x - halfW;
      const right = c.x + halfW;
      const top = testY - c.height - padY;
      const bottom = testY + padY;
      return placed.some(
        (box) => left < box.right && right > box.left && top < box.bottom && bottom > box.top,
      );
    };

    if (overlaps(y)) {
      const step = c.height + 6;
      if (y - step >= minY && !overlaps(y - step)) {
        y -= step;
      } else if (y + step <= maxY && !overlaps(y + step)) {
        y += step;
      } else {
        dimmed = true;
      }
    }

    if (!dimmed) {
      placed.push({
        left: c.x - halfW,
        right: c.x + halfW,
        top: y - c.height - padY,
        bottom: y + padY,
      });
    }

    result[c.id] = { id: c.id, x: c.x, y, visible: true, dimmed };
  }

  return result;
}
