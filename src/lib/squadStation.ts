/**
 * Squad Station — Pure TypeScript Specification & Helpers.
 *
 * Connects the existing Project District collaboration spaces and Commons rooms
 * directly to Draftwork's real backend APIs:
 * - `/api/collaboration/roles` & `/api/collaboration/applications/*`
 * - `/api/guilds` & `/api/guilds/:slug/*` (guilds, squads, invitations)
 * - `/api/projects` & `/api/projects/:slug/join`
 *
 * Zero duplicate database, zero fake in-game teams, zero React / Three.js / DOM imports.
 */

import { getEndpointRoomByRoomId } from './nocturneEndpointRegistry.ts';
import type { MasterplanDistrictId } from './nocturneMasterplan.ts';
import type { ProjectSummary } from '../types/domain.ts';

export type SquadStationTab = 'roles' | 'guilds' | 'projects' | 'manage';

export interface SquadStationSpace {
  roomId: string;
  districtId: MasterplanDistrictId;
  label: string;
  purpose: string;
  route: string;
  defaultTab: SquadStationTab;
}

/**
 * Existing Project District and Commons rooms that host Squad Station workflows.
 * Every room ID resolves directly inside `NOCTURNE_ENDPOINT_ROOMS`.
 */
export const SQUAD_STATION_SPACES: readonly SquadStationSpace[] = Object.freeze([
  {
    roomId: 'cm-guilds-hall',
    districtId: 'commons',
    label: 'Guilds Hall',
    purpose: 'Browse guilds, squads, and team invitations',
    route: '/guilds',
    defaultTab: 'guilds',
  },
  {
    roomId: 'cm-collab-studio',
    districtId: 'commons',
    label: 'Collab Studio',
    purpose: 'Open roles, applications, and team matching',
    route: '/collaboration',
    defaultTab: 'roles',
  },
  {
    roomId: 'pd-discovery-gallery',
    districtId: 'project-district',
    label: 'Project Gallery',
    purpose: 'Discover active Draftwork projects seeking contributors',
    route: '/discover',
    defaultTab: 'projects',
  },
  {
    roomId: 'pd-project-command',
    districtId: 'project-district',
    label: 'Project Command',
    purpose: 'Manage team members, open roles, and applications',
    route: '/discover',
    defaultTab: 'manage',
  },
]);

export const SQUAD_STATION_ROOM_IDS: ReadonlySet<string> = new Set(
  SQUAD_STATION_SPACES.map((s) => s.roomId),
);

export function isSquadStationRoomId(roomId: string | null | undefined): boolean {
  return typeof roomId === 'string' && SQUAD_STATION_ROOM_IDS.has(roomId);
}

export function getSquadStationSpaceByRoomId(
  roomId: string | null | undefined,
): SquadStationSpace | undefined {
  if (!roomId) return undefined;
  return SQUAD_STATION_SPACES.find((s) => s.roomId === roomId);
}

/** Exact API response shapes reused from `CollaborationPage` and `GuildsPage`. */
export interface SquadRoleRecord {
  id: string;
  projectSlug: string;
  projectName: string;
  projectMaturity: string;
  creatorUsername: string;
  title: string;
  roleCategory: string;
  collaborationType: string;
  responsibilities: string;
  requiredSkills: string[];
  experienceLevel: string;
  openingsCount: number;
  filledCount: number;
  compensationStatus: string;
  expectedDuration: string;
  status: string;
  applicationsCount: number;
}

export interface SquadMyApplication {
  id: string;
  roleTitle: string;
  collaborationType: string;
  projectSlug: string;
  projectName: string;
  status: string;
  reviewerNote: string;
  createdAt: string;
}

export interface SquadIncomingApplication {
  id: string;
  roleTitle: string;
  projectSlug: string;
  projectName: string;
  applicantUsername: string;
  applicantDisplayName: string;
  coverNote: string;
  portfolioUrl: string | null;
  githubUrl: string | null;
  status: string;
  createdAt: string;
}

export interface SquadGuildRecord {
  id: string;
  slug: string;
  name: string;
  description: string;
  rules: string;
  specializations: string[];
  skills: string[];
  visibility: string;
  recruitmentStatus: string;
  ownerUserId: string;
  ownerUsername: string | null;
  memberCount: number;
  squadCount: number;
  reputationTotal: number;
  createdAt: string;
}

export interface SquadRow {
  id: string;
  slug: string;
  name: string;
  specialization: string;
  description: string;
  leaderUsername: string;
  memberCount: number;
  reputationTotal: number;
}

export interface SquadGuildDetailResponse {
  guild: SquadGuildRecord;
  viewerMembership: { role: string; status: string } | null;
  squads: SquadRow[];
}

const SAFE_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,120}$/i;

export function isValidSlug(slug: string | null | undefined): slug is string {
  return typeof slug === 'string' && SAFE_SLUG_PATTERN.test(slug.trim());
}

/** Build a concrete route straight into the real Draftwork project workspace. */
export function buildProjectWorkspaceRoute(projectSlug: string): string | null {
  if (!isValidSlug(projectSlug)) return null;
  return `/projects/${encodeURIComponent(projectSlug.trim())}`;
}

/** Build a concrete route straight into the real Draftwork guild page. */
export function buildGuildDetailRoute(guildSlug: string): string | null {
  if (!isValidSlug(guildSlug)) return null;
  return `/guilds/${encodeURIComponent(guildSlug.trim())}`;
}

export function filterSquadRoles(
  roles: readonly SquadRoleRecord[],
  opts: { query?: string; skill?: string },
): SquadRoleRecord[] {
  const q = (opts.query ?? '').trim().toLowerCase();
  const sk = (opts.skill ?? '').trim().toLowerCase();
  return roles.filter((r) => {
    if (sk && !r.requiredSkills.some((s) => s.toLowerCase().includes(sk))) {
      return false;
    }
    if (!q) return true;
    return (
      r.title.toLowerCase().includes(q) ||
      r.projectName.toLowerCase().includes(q) ||
      r.projectSlug.toLowerCase().includes(q) ||
      r.collaborationType.toLowerCase().includes(q) ||
      r.roleCategory.toLowerCase().includes(q) ||
      r.requiredSkills.some((s) => s.toLowerCase().includes(q))
    );
  });
}

export function filterSquadGuilds(
  guilds: readonly SquadGuildRecord[],
  opts: { query?: string; onlyOpen?: boolean },
): SquadGuildRecord[] {
  const q = (opts.query ?? '').trim().toLowerCase();
  return guilds.filter((g) => {
    if (opts.onlyOpen && g.recruitmentStatus !== 'open') return false;
    if (!q) return true;
    return (
      g.name.toLowerCase().includes(q) ||
      g.description.toLowerCase().includes(q) ||
      g.specializations.some((s) => s.toLowerCase().includes(q)) ||
      g.skills.some((s) => s.toLowerCase().includes(q))
    );
  });
}

export function filterRecruitingProjects(
  projects: readonly ProjectSummary[],
  opts: { query?: string; onlyAccepting?: boolean },
): ProjectSummary[] {
  const q = (opts.query ?? '').trim().toLowerCase();
  return projects.filter((p) => {
    if (p.isDraft || p.archivedAt) return false;
    if (opts.onlyAccepting && !p.acceptingContributors) return false;
    if (!q) return true;
    return (
      p.name.toLowerCase().includes(q) ||
      p.shortDescription.toLowerCase().includes(q) ||
      p.technologies.some((t) => t.toLowerCase().includes(q)) ||
      p.requiredRoles.some((r) => r.toLowerCase().includes(q)) ||
      p.ownerUsername.toLowerCase().includes(q)
    );
  });
}

export function buildRoleApplyPayload(input: {
  coverNote: string;
  githubUrl?: string;
  portfolioUrl?: string;
}): { coverNote: string; githubUrl?: string; portfolioUrl?: string } | null {
  const coverNote = input.coverNote.trim();
  if (!coverNote) return null;
  const payload: { coverNote: string; githubUrl?: string; portfolioUrl?: string } = { coverNote };
  const gh = (input.githubUrl ?? '').trim();
  const pf = (input.portfolioUrl ?? '').trim();
  if (gh) payload.githubUrl = gh;
  if (pf) payload.portfolioUrl = pf;
  return payload;
}

export function buildProjectJoinPayload(
  message?: string,
  skills?: string,
): { message?: string; skills?: string } {
  const m = (message ?? '').trim();
  const s = (skills ?? '').trim();
  return {
    ...(m ? { message: m } : {}),
    ...(s ? { skills: s } : {}),
  };
}

export function buildGuildInvitePayload(
  username: string,
  role: string,
): { username: string; role: string } | null {
  const cleanUser = username.trim().replace(/^@/, '');
  if (!cleanUser || !/^[a-z0-9._-]{2,64}$/i.test(cleanUser)) return null;
  const allowedRoles = new Set(['member', 'scout', 'officer', 'leader']);
  const normalizedRole = allowedRoles.has(role) ? role : 'member';
  return { username: cleanUser, role: normalizedRole };
}

export function extractUniqueSkills(roles: readonly SquadRoleRecord[], limit = 12): string[] {
  const counts = new Map<string, number>();
  for (const role of roles) {
    for (const raw of role.requiredSkills) {
      const s = raw.trim();
      if (!s) continue;
      counts.set(s, (counts.get(s) ?? 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([skill]) => skill);
}

export function validateSquadStationConfig(): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const space of SQUAD_STATION_SPACES) {
    if (seen.has(space.roomId)) {
      errors.push(`Duplicate Squad Station roomId: ${space.roomId}`);
    }
    seen.add(space.roomId);
    const room = getEndpointRoomByRoomId(space.roomId);
    if (!room) {
      errors.push(`Room ${space.roomId} does not exist in NOCTURNE_ENDPOINT_ROOMS`);
    } else if (room.districtId !== space.districtId) {
      errors.push(
        `Room ${space.roomId} district mismatch: expected ${space.districtId}, found ${room.districtId}`,
      );
    }
    if (!space.route.startsWith('/') || space.route.includes(':')) {
      errors.push(`Squad Station route for ${space.roomId} must be concrete: ${space.route}`);
    }
  }
  return { valid: errors.length === 0, errors };
}
