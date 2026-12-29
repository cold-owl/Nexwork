/**
 * Pure TypeScript helpers for context-aware social discovery inside
 * `NocturneCollaborationPanel`.
 *
 * Zero React / Three.js / DOM imports so privacy filtering, proximity grouping,
 * skill matching, relevant-project resolution, safe route building, and search
 * are deterministically unit-testable via `node --test`.
 */

import type { NearbyParticipantEntry } from './draftworkCafeteria.ts';
import type { PresenceAvailability, PresenceVisibility } from './nocturnePersonalization.ts';
import {
  extractProjectSlugFromScope,
  isPublicRoomScope,
  type RemoteParticipant,
} from './nocturneRealtime.ts';
import {
  formatParticipantLocationLabel,
  resolveParticipantLocationTarget,
  type ResolvedParticipantLocation,
} from './worldLocationIdentity.ts';

export type SocialDiscoveryFilter = 'all' | 'nearby' | 'same-room' | 'in-world';

export type ParticipantProfileStatus =
  | 'idle'
  | 'loading'
  | 'loaded'
  | 'private'
  | 'not-found'
  | 'error';

export interface DiscoveryProjectSummary {
  slug: string;
  name: string;
  category?: string;
  maturityLevel?: string;
}

export interface DiscoveryRoleSummary {
  projectSlug: string;
  projectName: string;
  role: string;
}

export interface ParticipantProfileSnapshot {
  username: string;
  displayName: string;
  bio: string;
  location: string;
  avatarUrl: string | null;
  availability: 'open' | 'selective' | 'busy' | null;
  skills: string[];
  interests: string[];
  portfolioPublic: boolean;
  portfolioStatus: 'public' | 'private' | 'unavailable';
  portfolioHeadline: string | null;
  portfolioSpecialties: string[];
  projects: DiscoveryProjectSummary[];
  roles: DiscoveryRoleSummary[];
}

export interface ParticipantProfileEntry {
  status: ParticipantProfileStatus;
  profile: ParticipantProfileSnapshot | null;
  error?: string;
  fetchedAtMs?: number;
}

export interface RelevantProjectLink {
  slug: string;
  name: string;
  route: string;
  source: 'active-room' | 'profile';
}

export interface DiscoveryCounts {
  all: number;
  nearby: number;
  sameRoom: number;
  inWorld: number;
}

export interface DiscoveryParticipantItem {
  participant: RemoteParticipant;
  isSelf: boolean;
  distanceM: number | null;
  isNearby: boolean;
  isSameRoom: boolean;
  locationLabel: string;
  locationTarget: ResolvedParticipantLocation;
  visibilityBadge: string | null;
  relevantProject: RelevantProjectLink | null;
  sharedSkills: string[];
  displaySkills: string[];
  profileEntry: ParticipantProfileEntry | null;
  canApproach: boolean;
  canJoin: boolean;
  canChat: boolean;
  canInvite: boolean;
}

const VALID_VISIBLE_PEER_STATES = new Set<PresenceVisibility>(['everyone', 'team']);
const SAFE_HANDLE_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const SAFE_SLUG_PATTERN = /^[a-z0-9][a-z0-9._-]{0,95}$/i;

export function buildProfileRoute(username: string | null | undefined): string | null {
  if (typeof username !== 'string') return null;
  const trimmed = username.trim();
  if (!SAFE_HANDLE_PATTERN.test(trimmed)) return null;
  return `/u/${encodeURIComponent(trimmed)}`;
}

export function buildPortfolioRoute(username: string | null | undefined): string | null {
  if (typeof username !== 'string') return null;
  const trimmed = username.trim();
  if (!SAFE_HANDLE_PATTERN.test(trimmed)) return null;
  return `/u/${encodeURIComponent(trimmed)}/portfolio`;
}

export function buildProjectRoute(slug: string | null | undefined): string | null {
  if (typeof slug !== 'string') return null;
  const trimmed = slug.trim();
  if (!SAFE_SLUG_PATTERN.test(trimmed)) return null;
  return `/projects/${encodeURIComponent(trimmed)}`;
}

export function formatPresenceVisibilityLabel(visibility: PresenceVisibility): string {
  switch (visibility) {
    case 'team':
      return 'Team only';
    case 'invisible':
      return 'Invisible';
    default:
      return 'Public';
  }
}

export function formatAvailabilityLabel(availability: PresenceAvailability): string {
  switch (availability) {
    case 'available':
      return 'Available';
    case 'focusing':
      return 'Focusing';
    case 'busy':
      return 'Busy';
    case 'away':
      return 'Away';
  }
}

export function formatProfileAvailabilityLabel(
  availability: 'open' | 'selective' | 'busy' | null | undefined,
): string | null {
  if (!availability) return null;
  switch (availability) {
    case 'open':
      return 'Open to collaborate';
    case 'selective':
      return 'Selective';
    case 'busy':
      return 'Busy';
  }
}

/**
 * Defense-in-depth visibility filter for the People discovery panel.
 * Self is always shown in the list; other participants must explicitly share
 * `everyone` or `team` presence visibility.
 */
export function isParticipantVisibleInDiscovery(
  participant: RemoteParticipant,
  selfUserId: string | null,
): boolean {
  if (selfUserId !== null && participant.userId === selfUserId) return true;
  if (participant.visibility === 'invisible') return false;
  return VALID_VISIBLE_PEER_STATES.has(participant.visibility);
}

/**
 * Format a participant's World location without leaking unauthorized private
 * project names/slugs. If a participant is in a non-public project room that
 * the viewer is not currently inside and does not see in their public profile,
 * return a privacy-safe label.
 */
export function formatDiscoveryLocationLabel(
  participant: RemoteParticipant,
  currentRoomScope: string,
  profile: ParticipantProfileSnapshot | null,
): string {
  if (isPublicRoomScope(participant.roomScope) || participant.roomScope === currentRoomScope) {
    return formatParticipantLocationLabel(participant);
  }
  const slug = extractProjectSlugFromScope(participant.roomScope);
  if (slug && profile) {
    const publicMatch =
      profile.projects.some((p) => p.slug === slug) ||
      profile.roles.some((r) => r.projectSlug === slug);
    if (publicMatch) {
      return formatParticipantLocationLabel(participant);
    }
  }
  return 'Private project room';
}

/**
 * Extract unique, trimmed skills from fetched public profile & portfolio data,
 * ranking skills shared with the signed-in viewer first.
 * Never fabricates placeholder skills.
 */
export function extractRelevantSkills(
  profile: ParticipantProfileSnapshot | null,
  viewerSkills: readonly string[] = [],
  limit = 6,
): { skills: string[]; sharedSkills: string[] } {
  if (!profile) return { skills: [], sharedSkills: [] };

  const viewerSet = new Set(
    viewerSkills
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.length > 0),
  );

  const seen = new Set<string>();
  const allSkills: string[] = [];
  for (const raw of [...profile.skills, ...profile.portfolioSpecialties]) {
    if (typeof raw !== 'string') continue;
    const cleaned = raw.trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    allSkills.push(cleaned);
  }

  const sharedSkills: string[] = [];
  const otherSkills: string[] = [];
  for (const skill of allSkills) {
    if (viewerSet.has(skill.toLowerCase())) {
      sharedSkills.push(skill);
    } else {
      otherSkills.push(skill);
    }
  }

  return {
    skills: [...sharedSkills, ...otherSkills].slice(0, Math.max(0, limit)),
    sharedSkills,
  };
}

/**
 * Resolve the single most relevant **public or viewer-accessible** project
 * for a participant. Never exposes unverified private project room slugs.
 */
export function resolveParticipantRelevantProject(
  participant: RemoteParticipant,
  profile: ParticipantProfileSnapshot | null,
  currentRoomScope: string,
): RelevantProjectLink | null {
  const roomProjectSlug = extractProjectSlugFromScope(participant.roomScope);
  const viewerInSameProject =
    Boolean(roomProjectSlug) && participant.roomScope === currentRoomScope;

  if (roomProjectSlug) {
    const profileProj = profile?.projects.find((p) => p.slug === roomProjectSlug);
    const profileRole = profile?.roles.find((r) => r.projectSlug === roomProjectSlug);
    if (profileProj || profileRole || viewerInSameProject) {
      const route = buildProjectRoute(roomProjectSlug);
      if (route) {
        return {
          slug: roomProjectSlug,
          name: profileProj?.name ?? profileRole?.projectName ?? roomProjectSlug,
          route,
          source: 'active-room',
        };
      }
    }
  }

  const firstProject = profile?.projects[0];
  if (firstProject) {
    const route = buildProjectRoute(firstProject.slug);
    if (route) {
      return {
        slug: firstProject.slug,
        name: firstProject.name,
        route,
        source: 'profile',
      };
    }
  }

  const firstRole = profile?.roles[0];
  if (firstRole) {
    const route = buildProjectRoute(firstRole.projectSlug);
    if (route) {
      return {
        slug: firstRole.projectSlug,
        name: firstRole.projectName,
        route,
        source: 'profile',
      };
    }
  }

  return null;
}

/**
 * Normalize real `/api/users/:username` and optional `/api/portfolio/:username`
 * responses into a privacy-safe snapshot.
 */
export function normalizeProfileSnapshot(
  userPayload: unknown,
  portfolioPayload: { ok: true; data: unknown } | { ok: false; status: number } | null,
): ParticipantProfileSnapshot | null {
  if (!userPayload || typeof userPayload !== 'object') return null;
  const root = userPayload as {
    user?: Record<string, unknown>;
    projects?: unknown;
    roles?: unknown;
  };
  const userObj = root.user;
  if (!userObj || typeof userObj.username !== 'string' || typeof userObj.displayName !== 'string') {
    return null;
  }

  const rawSkills = Array.isArray(userObj.skills) ? userObj.skills : [];
  const rawInterests = Array.isArray(userObj.interests) ? userObj.interests : [];
  const skills = rawSkills.filter((s): s is string => typeof s === 'string' && s.trim().length > 0);
  const interests = rawInterests.filter((s): s is string => typeof s === 'string' && s.trim().length > 0);

  const projects: DiscoveryProjectSummary[] = Array.isArray(root.projects)
    ? root.projects
        .map((p): DiscoveryProjectSummary | null => {
          if (!p || typeof p !== 'object') return null;
          const rec = p as Record<string, unknown>;
          if (typeof rec.slug !== 'string' || typeof rec.name !== 'string') return null;
          return {
            slug: rec.slug,
            name: rec.name,
            category: typeof rec.category === 'string' ? rec.category : undefined,
            maturityLevel: typeof rec.maturityLevel === 'string' ? rec.maturityLevel : undefined,
          };
        })
        .filter((p): p is DiscoveryProjectSummary => p !== null)
    : [];

  const roles: DiscoveryRoleSummary[] = Array.isArray(root.roles)
    ? root.roles
        .map((r): DiscoveryRoleSummary | null => {
          if (!r || typeof r !== 'object') return null;
          const rec = r as Record<string, unknown>;
          if (typeof rec.projectSlug !== 'string' || typeof rec.projectName !== 'string') return null;
          return {
            projectSlug: rec.projectSlug,
            projectName: rec.projectName,
            role: typeof rec.role === 'string' ? rec.role : 'contributor',
          };
        })
        .filter((r): r is DiscoveryRoleSummary => r !== null)
    : [];

  let portfolioPublic = false;
  let portfolioStatus: 'public' | 'private' | 'unavailable' = 'unavailable';
  let portfolioHeadline: string | null = null;
  let portfolioSpecialties: string[] = [];

  if (portfolioPayload?.ok) {
    const pData = portfolioPayload.data as {
      private?: boolean;
      portfolio?: {
        isPublic?: boolean;
        headline?: string;
        specialties?: unknown;
      };
    };
    if (pData && pData.private === true) {
      portfolioStatus = 'private';
    } else if (pData && pData.portfolio && pData.portfolio.isPublic !== false) {
      portfolioPublic = true;
      portfolioStatus = 'public';
      portfolioHeadline =
        typeof pData.portfolio.headline === 'string' && pData.portfolio.headline.trim().length > 0
          ? pData.portfolio.headline.trim()
          : null;
      portfolioSpecialties = Array.isArray(pData.portfolio.specialties)
        ? pData.portfolio.specialties.filter(
            (s): s is string => typeof s === 'string' && s.trim().length > 0,
          )
        : [];
    } else {
      portfolioStatus = 'private';
    }
  } else if (portfolioPayload && portfolioPayload.status === 403) {
    portfolioStatus = 'private';
  }

  const avail = userObj.availability;
  const availability: 'open' | 'selective' | 'busy' | null =
    avail === 'open' || avail === 'selective' || avail === 'busy' ? avail : null;

  return {
    username: userObj.username,
    displayName: userObj.displayName,
    bio: typeof userObj.bio === 'string' ? userObj.bio : '',
    location: typeof userObj.location === 'string' ? userObj.location : '',
    avatarUrl: typeof userObj.avatarUrl === 'string' ? userObj.avatarUrl : null,
    availability,
    skills,
    interests,
    portfolioPublic,
    portfolioStatus,
    portfolioHeadline,
    portfolioSpecialties,
    projects,
    roles,
  };
}

export interface BuildDiscoveryListOptions {
  selfUserId: string | null;
  currentRoomScope: string;
  worldEligible: boolean;
  realtimeConnected: boolean;
  filter: SocialDiscoveryFilter;
  query: string;
  viewerSkills?: readonly string[];
  profilesByUsername?: Record<string, ParticipantProfileEntry | undefined>;
}

export interface BuildDiscoveryListResult {
  items: DiscoveryParticipantItem[];
  counts: DiscoveryCounts;
  totalVisibleOthers: number;
}

export function buildDiscoveryList(
  sortedEntries: readonly NearbyParticipantEntry[],
  options: BuildDiscoveryListOptions,
): BuildDiscoveryListResult {
  const {
    selfUserId,
    currentRoomScope,
    worldEligible,
    realtimeConnected,
    filter,
    query,
    viewerSkills = [],
    profilesByUsername = {},
  } = options;

  const visibleItems: DiscoveryParticipantItem[] = [];
  let nearbyCount = 0;
  let sameRoomCount = 0;
  let inWorldCount = 0;
  let totalVisibleOthers = 0;

  for (const entry of sortedEntries) {
    const p = entry.participant;
    if (!isParticipantVisibleInDiscovery(p, selfUserId)) continue;

    const isSelf = selfUserId !== null && p.userId === selfUserId;
    const isSameRoom = p.roomScope === currentRoomScope;
    const isInWorld = p.inWorld !== false;
    const profileEntry = profilesByUsername[p.username.toLowerCase()] ?? null;
    const profile = profileEntry?.status === 'loaded' ? profileEntry.profile : null;
    const locationTarget = resolveParticipantLocationTarget(p);
    const locationLabel = formatDiscoveryLocationLabel(p, currentRoomScope, profile);
    const { skills: displaySkills, sharedSkills } = extractRelevantSkills(profile, viewerSkills, 6);
    const relevantProject = resolveParticipantRelevantProject(p, profile, currentRoomScope);
    const visibilityBadge =
      p.visibility === 'team' ? 'Team only' : p.visibility === 'invisible' ? 'Invisible' : null;

    const isPublicOrSameRoom =
      isPublicRoomScope(p.roomScope) || p.roomScope === currentRoomScope;
    const canApproach =
      worldEligible && !isSelf && isInWorld && isSameRoom;
    const canJoin =
      !isSelf &&
      locationTarget.ok &&
      isPublicOrSameRoom &&
      (worldEligible || locationTarget.route !== null);
    const canChat = !isSelf && isSameRoom;
    const canInvite = !isSelf && realtimeConnected;

    if (!isSelf) {
      totalVisibleOthers += 1;
      if (entry.isNearby) nearbyCount += 1;
      if (isSameRoom) sameRoomCount += 1;
      if (isInWorld) inWorldCount += 1;
    }

    visibleItems.push({
      participant: p,
      isSelf,
      distanceM: entry.distanceM,
      isNearby: entry.isNearby,
      isSameRoom,
      locationLabel,
      locationTarget,
      visibilityBadge,
      relevantProject,
      sharedSkills,
      displaySkills,
      profileEntry,
      canApproach,
      canJoin,
      canChat,
      canInvite,
    });
  }

  const normalizedQuery = query.trim().toLowerCase();
  const filtered = visibleItems.filter((item) => {
    if (filter === 'nearby' && !item.isNearby) return false;
    if (filter === 'same-room' && !item.isSameRoom) return false;
    if (filter === 'in-world' && item.participant.inWorld === false) return false;

    if (normalizedQuery.length === 0) return true;
    const haystackParts: string[] = [
      item.participant.displayName,
      item.participant.username,
      item.locationLabel,
      item.participant.availability,
      item.participant.statusMessage,
      ...item.displaySkills,
    ];
    if (item.relevantProject) haystackParts.push(item.relevantProject.name);
    if (item.profileEntry?.profile?.portfolioHeadline) {
      haystackParts.push(item.profileEntry.profile.portfolioHeadline);
    }
    return haystackParts.some((part) => part.toLowerCase().includes(normalizedQuery));
  });

  return {
    items: filtered,
    counts: {
      all: visibleItems.length,
      nearby: nearbyCount,
      sameRoom: sameRoomCount,
      inWorld: inWorldCount,
    },
    totalVisibleOthers,
  };
}
