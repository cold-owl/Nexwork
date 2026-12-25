/**
 * Connected 3D World Topology for Draftwork.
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
  | 'settings';

export type WorldViewMode = 'district' | 'overview' | 'explore';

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
  /** Accent hex color strictly within obsidian/gunmetal/silver/electric-blue palette */
  accentHex: number;
  /** Approximate vertical beacon/label anchor above ground */
  labelHeight: number;
  /** Radius of district ground plinth */
  plinthRadius: number;
  /** Connected sibling districts linked by physical causeways/bridges */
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
  position: { x: 0, y: 62, z: 74 },
  target: { x: 0, y: 0, z: 2 },
};

export const OVERVIEW_CAMERA_MOBILE: WorldCameraPose = {
  position: { x: 0, y: 80, z: 92 },
  target: { x: 0, y: 0, z: 2 },
};

/**
 * 10 distinct architectural districts positioned on a continuous obsidian
 * terrain plateau. Minimum pairwise center separation is >= 14.5m so no
 * landmark structures or plinths ever collide.
 */
export const WORLD_DISTRICTS: readonly WorldDistrict[] = [
  {
    id: 'home',
    index: '01',
    label: 'Central Hub',
    shortLabel: 'Hub',
    purpose: 'Home & orientation',
    subtitle: 'Overview nexus connecting every Draftwork workspace',
    route: '/',
    hotkey: '1',
    position: { x: 0, y: 0, z: 0 },
    cameraOffset: { x: 10.6, y: 5.9, z: 23.6 },
    lookOffset: { x: -3.8, y: 4.1, z: -1.0 },
    accentHex: 0x5f97ff,
    labelHeight: 11.4,
    plinthRadius: 6.4,
    connections: ['dashboard', 'discover', 'community', 'wallet', 'gaming', 'nysor'],
  },
  {
    id: 'dashboard',
    index: '02',
    label: 'Dashboard',
    shortLabel: 'Dashboard',
    purpose: 'Tasks & daily focus',
    subtitle: 'Active workspaces, tasks, invitations, and daily focus',
    route: '/dashboard',
    hotkey: '2',
    position: { x: 0, y: 0, z: -24 },
    cameraOffset: { x: 10.5, y: 6.8, z: 12.2 },
    lookOffset: { x: 0, y: 2.3, z: 0 },
    accentHex: 0x6ea0ff,
    labelHeight: 7.2,
    plinthRadius: 4.8,
    connections: ['home', 'discover', 'community'],
  },
  {
    id: 'discover',
    index: '03',
    label: 'Discover',
    shortLabel: 'Discover',
    purpose: 'Browse projects & ideas',
    subtitle: 'Explore live ideas, teams, and open-source systems',
    route: '/discover',
    hotkey: '3',
    position: { x: -22, y: 0, z: -15 },
    cameraOffset: { x: 11.2, y: 7.6, z: 13.8 },
    lookOffset: { x: 0, y: 2.1, z: 0 },
    accentHex: 0x76a9ff,
    labelHeight: 6.8,
    plinthRadius: 5.4,
    connections: ['home', 'dashboard', 'projects', 'settings'],
  },
  {
    id: 'projects',
    index: '04',
    label: 'Projects',
    shortLabel: 'Projects',
    purpose: 'Workspaces & repositories',
    subtitle: 'Repositories, tasks, milestones, and collaboration roles',
    route: '/discover',
    hotkey: '4',
    position: { x: -29, y: 0, z: 6 },
    cameraOffset: { x: 11.0, y: 6.5, z: 11.8 },
    lookOffset: { x: 0, y: 2.5, z: 0 },
    accentHex: 0x8bb8ff,
    labelHeight: 7.5,
    plinthRadius: 4.8,
    connections: ['discover', 'wallet', 'settings'],
  },
  {
    id: 'community',
    index: '05',
    label: 'Community',
    shortLabel: 'Community',
    purpose: 'Discussions & people',
    subtitle: 'Engineers, technical discussions, spaces, and collaborations',
    route: '/community',
    hotkey: '5',
    position: { x: 22, y: 0, z: -15 },
    cameraOffset: { x: -10.8, y: 7.2, z: 12.6 },
    lookOffset: { x: 0, y: 2.4, z: 0 },
    accentHex: 0x62a8d8,
    labelHeight: 7.4,
    plinthRadius: 5.0,
    connections: ['home', 'dashboard', 'profile'],
  },
  {
    id: 'profile',
    index: '06',
    label: 'Profile',
    shortLabel: 'Profile',
    purpose: 'Identity & verified work',
    subtitle: 'Personal portfolio, reputation, and contribution history',
    route: '/login',
    hotkey: '6',
    position: { x: 29, y: 0, z: 6 },
    cameraOffset: { x: -10.2, y: 6.2, z: 11.4 },
    lookOffset: { x: 0, y: 2.8, z: 0 },
    accentHex: 0x99b3d9,
    labelHeight: 8.1,
    plinthRadius: 4.5,
    connections: ['community', 'nysor'],
  },
  {
    id: 'wallet',
    index: '07',
    label: 'Wallet & Economy',
    shortLabel: 'Wallet',
    purpose: 'DP, reputation & orders',
    subtitle: 'Separate balances for DP, PR, Gaming XP, Nysor XP, and Commerce',
    route: '/wallet',
    hotkey: '7',
    position: { x: -18, y: 0, z: 21 },
    cameraOffset: { x: 10.6, y: 6.4, z: 12.4 },
    lookOffset: { x: 0, y: 2.4, z: 0 },
    accentHex: 0x62bc94,
    labelHeight: 7.4,
    plinthRadius: 5.0,
    connections: ['home', 'projects', 'gaming'],
  },
  {
    id: 'gaming',
    index: '08',
    label: 'Gaming Hub',
    shortLabel: 'Gaming',
    purpose: 'Missions & leaderboards',
    subtitle: 'Competitive missions, seasonal tracks, and team challenges',
    route: '/gaming',
    hotkey: '8',
    position: { x: 0, y: 0, z: 27 },
    cameraOffset: { x: 11.5, y: 7.2, z: 12.8 },
    lookOffset: { x: 0, y: 2.2, z: 0 },
    accentHex: 0x5f97ff,
    labelHeight: 7.0,
    plinthRadius: 5.4,
    connections: ['home', 'wallet', 'nysor'],
  },
  {
    id: 'nysor',
    index: '09',
    label: 'Nysor Lobby',
    shortLabel: 'Nysor',
    purpose: 'Ranked contributor track',
    subtitle: 'Five-tier progression ascending from Recruit to Steward',
    route: '/nysor',
    hotkey: '9',
    position: { x: 20, y: 0, z: 22 },
    cameraOffset: { x: -11.0, y: 7.6, z: 12.5 },
    lookOffset: { x: 0, y: 2.8, z: 0 },
    accentHex: 0x68c2d8,
    labelHeight: 8.6,
    plinthRadius: 5.2,
    connections: ['home', 'gaming', 'profile'],
  },
  {
    id: 'settings',
    index: '10',
    label: 'Settings',
    shortLabel: 'Settings',
    purpose: 'Display, privacy & account',
    subtitle: 'Adjust 3D quality, theme, motion comfort, security, and integrations',
    route: '/settings',
    hotkey: '0',
    position: { x: -34, y: 0, z: -26 },
    cameraOffset: { x: 9.8, y: 6.2, z: 10.6 },
    lookOffset: { x: 0, y: 2.1, z: 0 },
    accentHex: 0xaab4c4,
    labelHeight: 6.2,
    plinthRadius: 4.2,
    connections: ['discover', 'projects'],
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
  const path = (pathname || '/').toLowerCase().split('?')[0].split('#')[0];
  if (path === '/' || path === '') return 'home';
  if (path.startsWith('/dashboard') || path.startsWith('/notifications') || path.startsWith('/assistant')) {
    return 'dashboard';
  }
  if (path.startsWith('/discover') || path.startsWith('/search') || path.startsWith('/opportunities') || path.startsWith('/services') || path.startsWith('/extensions')) {
    return 'discover';
  }
  if (path.startsWith('/projects')) {
    return 'projects';
  }
  if (path.startsWith('/community') || path.startsWith('/network') || path.startsWith('/guilds') || path.startsWith('/organizations') || path.startsWith('/mentorship')) {
    return 'community';
  }
  if (path.startsWith('/u/') || path.startsWith('/profile') || path.startsWith('/talent') || path.startsWith('/achievements')) {
    return 'profile';
  }
  if (path.startsWith('/wallet') || path.startsWith('/credits') || path.startsWith('/commerce') || path.startsWith('/cloud')) {
    return 'wallet';
  }
  if (path.startsWith('/gaming') || path.startsWith('/challenges') || path.startsWith('/leaderboards')) {
    return 'gaming';
  }
  if (path.startsWith('/nysor')) {
    return 'nysor';
  }
  if (path.startsWith('/settings') || path.startsWith('/ecosystem') || path.startsWith('/admin') || path.startsWith('/login') || path.startsWith('/register')) {
    return 'settings';
  }
  return 'home';
}

/**
 * Compute camera pose for a given district or aerial overview.
 * Shifts framing slightly left on desktop when a right-side spatial panel is
 * open so the architectural monument remains clearly visible in open space.
 */
export function getCameraPoseForDistrict(
  id: WorldDistrictId,
  options: { isMobile?: boolean; viewMode?: WorldViewMode; panelOpen?: boolean } = {},
): WorldCameraPose {
  const isMobile = Boolean(options.isMobile);
  const viewMode = options.viewMode ?? 'district';
  const panelOpen = Boolean(options.panelOpen) && id !== 'home' && viewMode === 'district';

  if (viewMode === 'overview') {
    return isMobile ? OVERVIEW_CAMERA_MOBILE : OVERVIEW_CAMERA_DESKTOP;
  }

  const d = getDistrictById(id);
  const distScale = isMobile ? 1.38 : 1.0;
  const heightBonus = isMobile ? 1.9 : 0;

  // On mobile Hub, center horizontally and shift target down so monolith rises in upper half above headline
  const mobileHomeCenterX = isMobile && id === 'home' ? -d.lookOffset.x : 0;
  const mobileHomeShiftY = isMobile && id === 'home' ? -2.9 : 0;
  // Offset target horizontally away from the right-hand workspace drawer on desktop
  const panelTargetShiftX = !isMobile && panelOpen ? 3.8 : 0;
  const panelTargetShiftY = isMobile && panelOpen ? -1.4 : 0;

  return {
    position: {
      x: d.position.x + d.cameraOffset.x * distScale,
      y: d.position.y + d.cameraOffset.y * distScale + heightBonus,
      z: d.position.z + d.cameraOffset.z * distScale,
    },
    target: {
      x: d.position.x + d.lookOffset.x + mobileHomeCenterX + panelTargetShiftX,
      y: d.position.y + d.lookOffset.y + mobileHomeShiftY + panelTargetShiftY,
      z: d.position.z + d.lookOffset.z,
    },
  };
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

/** Compute real-data project monolith positions ringing the Exploration Field */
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
    const maturityNum = typeof proj.maturityLevel === 'number'
      ? proj.maturityLevel
      : Number(proj.maturityLevel) || 2;
    const height = 1.6 + Math.min(5, Math.max(1, maturityNum)) * 0.62;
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

/** Compute real-data community contributor nodes around The Network lattice */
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
