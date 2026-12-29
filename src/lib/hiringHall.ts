/**
 * Hiring Hall — Pure TypeScript Specification & Helpers.
 *
 * Connects the existing Commons career rooms and Project District organization
 * halls directly to Draftwork's real backend APIs:
 * - `/api/opportunities`, `/api/opportunities/mine`, `/api/opportunities/applications/mine`
 * - `/api/opportunities/:id/apply`, `/api/opportunities/:id/status`, `/api/opportunities/:id/applications/:appId/review`
 * - `/api/talent/discover`, `/api/talent/preferences`
 * - `/api/organizations`, `/api/organizations/:slug`
 *
 * Zero new job, candidate, or organization entities. Zero React / Three.js / DOM imports.
 */

import { getEndpointRoomByRoomId } from './nocturneEndpointRegistry.ts';
import type { MasterplanDistrictId } from './nocturneMasterplan.ts';
import {
  canManageOrganization,
  type CompensationType,
  type OrganizationRole,
  type OrganizationType,
} from './v3OrgsOpportunities.ts';

export type HiringHallTab =
  | 'opportunities'
  | 'talent'
  | 'organizations'
  | 'post'
  | 'applications';

export interface HiringHallSpace {
  roomId: string;
  districtId: MasterplanDistrictId;
  label: string;
  purpose: string;
  /** Concrete route safe for navigation without dynamic parameters. */
  route: string;
  defaultTab: HiringHallTab;
}

/**
 * Existing Commons and Project District rooms that host Hiring Hall workflows.
 * Every room ID resolves directly inside `NOCTURNE_ENDPOINT_ROOMS`.
 */
export const HIRING_HALL_SPACES: readonly HiringHallSpace[] = Object.freeze([
  {
    roomId: 'cm-opportunities-board',
    districtId: 'commons',
    label: 'Opportunities Board',
    purpose: 'Browse transparent roles, compensation labels, and apply directly',
    route: '/opportunities',
    defaultTab: 'opportunities',
  },
  {
    roomId: 'cm-talent-gallery',
    districtId: 'commons',
    label: 'Talent Gallery',
    purpose: 'Opt-in developer discovery grounded in verified Draftwork work',
    route: '/talent',
    defaultTab: 'talent',
  },
  {
    roomId: 'pd-orgs-hall',
    districtId: 'project-district',
    label: 'Orgs Hall',
    purpose: 'Explore organizations, teams, linked projects, and open roles',
    route: '/organizations',
    defaultTab: 'organizations',
  },
  {
    roomId: 'pd-org-suite',
    districtId: 'project-district',
    label: 'Organization Suite',
    purpose: 'Review organization portfolio and post roles with proper permissions',
    route: '/organizations',
    defaultTab: 'organizations',
  },
]);

export const HIRING_HALL_ROOM_IDS: ReadonlySet<string> = new Set(
  HIRING_HALL_SPACES.map((s) => s.roomId),
);

export function isHiringHallRoomId(roomId: string | null | undefined): boolean {
  return typeof roomId === 'string' && HIRING_HALL_ROOM_IDS.has(roomId);
}

export function getHiringHallSpaceByRoomId(
  roomId: string | null | undefined,
): HiringHallSpace | undefined {
  if (!roomId) return undefined;
  return HIRING_HALL_SPACES.find((s) => s.roomId === roomId);
}

/** Exact API response shapes reused from Opportunities, Talent Hub, and Organizations pages. */
export interface HiringOpportunityRecord {
  id: string;
  organizationId?: string | null;
  projectSlug: string | null;
  title: string;
  roleTitle: string;
  compensationType: CompensationType;
  compensationSummary: string;
  description: string;
  requiredSkills: string[];
  eligibility?: string;
  availabilityExpectation?: string;
  deadlineDate: string | null;
  status: string;
  createdAt?: string;
}

export interface HiringTalentRecord {
  username: string;
  displayName: string;
  skills: string[];
  desiredRoles: string[];
  availability?: string;
  verifiedContributions: number;
  matchExplanation: string;
  score?: number;
}

export interface HiringOrganizationRecord {
  id: string;
  slug: string;
  name: string;
  orgType: OrganizationType;
  description: string;
  visibility: 'public' | 'private';
  onboardingGuide?: string;
  memberCount?: number;
  teamCount?: number;
}

export interface HiringOrganizationDetail {
  organization: HiringOrganizationRecord;
  viewerRole: 'owner' | 'admin' | 'manager' | 'member' | 'observer' | null;
  members: Array<{ userId: string; username: string; displayName: string; role: string }>;
  teams: Array<{ id: string; name: string; description: string }>;
  projects?: Array<{
    slug: string;
    name: string;
    shortDescription: string;
    maturity: string;
    openTasksCount: number;
    contributorsCount: number;
  }>;
  analytics?: {
    memberCount: number;
    teamCount: number;
    projectCount: number;
    openTasks: number;
    publishedOpportunities: number;
  };
}

export interface HiringMyApplicationRecord {
  id: string;
  opportunityId: string;
  opportunityTitle: string;
  roleTitle: string;
  compensationType: CompensationType;
  compensationSummary: string;
  projectSlug: string | null;
  opportunityStatus: string;
  coverNote: string;
  status: string;
  reviewerFeedback: string;
  updatedAt: string;
}

export interface HiringManagedOpportunityRecord extends HiringOpportunityRecord {
  applicantCount: number;
  applications: Array<{
    id: string;
    applicantUsername: string;
    applicantDisplayName: string;
    coverNote: string;
    status: string;
  }>;
}

const SAFE_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,120}$/i;
const SAFE_USERNAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

export function buildOrganizationRoute(slug: string | null | undefined): string | null {
  if (typeof slug !== 'string') return null;
  const trimmed = slug.trim();
  if (!SAFE_SLUG_RE.test(trimmed)) return null;
  return `/organizations/${encodeURIComponent(trimmed)}`;
}

export function buildProjectWorkspaceRoute(slug: string | null | undefined): string | null {
  if (typeof slug !== 'string') return null;
  const trimmed = slug.trim();
  if (!SAFE_SLUG_RE.test(trimmed)) return null;
  return `/projects/${encodeURIComponent(trimmed)}`;
}

export function buildProfileRoute(username: string | null | undefined): string | null {
  if (typeof username !== 'string') return null;
  const trimmed = username.trim().replace(/^@/, '');
  if (!SAFE_USERNAME_RE.test(trimmed)) return null;
  return `/u/${encodeURIComponent(trimmed)}`;
}

export function buildPortfolioRoute(username: string | null | undefined): string | null {
  const profile = buildProfileRoute(username);
  return profile ? `${profile}/portfolio` : null;
}

export function canPostForOrganizationRole(
  role: string | null | undefined,
): boolean {
  if (role === 'owner' || role === 'admin' || role === 'member') {
    return canManageOrganization(role as OrganizationRole);
  }
  return false;
}

export function filterOpportunities(
  opportunities: readonly HiringOpportunityRecord[],
  opts: { query?: string; compensation?: string; skill?: string },
): HiringOpportunityRecord[] {
  const q = (opts.query ?? '').trim().toLowerCase();
  const comp = (opts.compensation ?? 'all').trim();
  const sk = (opts.skill ?? '').trim().toLowerCase();
  return opportunities.filter((opp) => {
    if (comp !== 'all' && opp.compensationType !== comp) return false;
    if (sk && !opp.requiredSkills.some((s) => s.toLowerCase().includes(sk))) return false;
    if (!q) return true;
    return (
      opp.title.toLowerCase().includes(q) ||
      opp.roleTitle.toLowerCase().includes(q) ||
      opp.description.toLowerCase().includes(q) ||
      opp.compensationSummary.toLowerCase().includes(q) ||
      (opp.projectSlug ?? '').toLowerCase().includes(q) ||
      opp.requiredSkills.some((s) => s.toLowerCase().includes(q))
    );
  });
}

export function filterTalent(
  developers: readonly HiringTalentRecord[],
  opts: { query?: string; skill?: string },
): HiringTalentRecord[] {
  const q = (opts.query ?? '').trim().toLowerCase();
  const sk = (opts.skill ?? '').trim().toLowerCase();
  return developers.filter((dev) => {
    if (sk && !dev.skills.some((s) => s.toLowerCase().includes(sk))) return false;
    if (!q) return true;
    return (
      dev.displayName.toLowerCase().includes(q) ||
      dev.username.toLowerCase().includes(q) ||
      dev.skills.some((s) => s.toLowerCase().includes(q)) ||
      dev.desiredRoles.some((r) => r.toLowerCase().includes(q)) ||
      dev.matchExplanation.toLowerCase().includes(q)
    );
  });
}

export function filterOrganizations(
  orgs: readonly HiringOrganizationRecord[],
  opts: { query?: string; orgType?: string },
): HiringOrganizationRecord[] {
  const q = (opts.query ?? '').trim().toLowerCase();
  const kind = (opts.orgType ?? 'all').trim();
  return orgs.filter((org) => {
    if (kind !== 'all' && org.orgType !== kind) return false;
    if (!q) return true;
    return (
      org.name.toLowerCase().includes(q) ||
      org.slug.toLowerCase().includes(q) ||
      org.description.toLowerCase().includes(q) ||
      org.orgType.toLowerCase().includes(q)
    );
  });
}

export function extractOpportunitySkills(
  opportunities: readonly HiringOpportunityRecord[],
  limit = 10,
): string[] {
  const counts = new Map<string, number>();
  for (const opp of opportunities) {
    for (const raw of opp.requiredSkills) {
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

export interface OpportunityCreateInput {
  title: string;
  roleTitle: string;
  compensationType: CompensationType;
  compensationSummary?: string;
  description: string;
  skillsRaw?: string;
  projectSlug?: string;
  organizationId?: string;
  status?: 'draft' | 'published';
}

export interface OpportunityCreatePayload {
  title: string;
  roleTitle: string;
  compensationType: CompensationType;
  compensationSummary: string;
  description: string;
  requiredSkills: string[];
  projectSlug: string | null;
  organizationId: string | null;
  status: 'draft' | 'published';
}

const VALID_COMPENSATION_TYPES: ReadonlySet<string> = new Set([
  'paid',
  'stipend',
  'equity',
  'unpaid_open_source',
  'academic_credit',
]);

/** Validates and normalizes a `POST /api/opportunities` payload matching server Zod rules. */
export function buildOpportunityCreatePayload(
  input: OpportunityCreateInput,
): { payload: OpportunityCreatePayload | null; error: string | null } {
  const title = input.title.trim();
  const roleTitle = input.roleTitle.trim();
  const description = input.description.trim();
  if (title.length < 3) {
    return { payload: null, error: 'Title must be at least 3 characters.' };
  }
  if (title.length > 120) {
    return { payload: null, error: 'Title must be 120 characters or fewer.' };
  }
  if (roleTitle.length < 2) {
    return { payload: null, error: 'Role title must be at least 2 characters.' };
  }
  if (roleTitle.length > 80) {
    return { payload: null, error: 'Role title must be 80 characters or fewer.' };
  }
  if (!VALID_COMPENSATION_TYPES.has(input.compensationType)) {
    return { payload: null, error: 'Select a valid compensation type.' };
  }
  if (description.length < 15) {
    return { payload: null, error: 'Description must be at least 15 characters.' };
  }
  if (description.length > 3000) {
    return { payload: null, error: 'Description must be 3000 characters or fewer.' };
  }
  const requiredSkills = (input.skillsRaw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length >= 1 && s.length <= 32)
    .slice(0, 12);
  const projectSlug = (input.projectSlug ?? '').trim() || null;
  const organizationId = (input.organizationId ?? '').trim() || null;
  return {
    payload: {
      title,
      roleTitle,
      compensationType: input.compensationType,
      compensationSummary: (input.compensationSummary ?? '').trim().slice(0, 160),
      description,
      requiredSkills,
      projectSlug,
      organizationId,
      status: input.status === 'draft' ? 'draft' : 'published',
    },
    error: null,
  };
}

/** Validates a `POST /api/opportunities/:id/apply` payload matching server rules. */
export function buildOpportunityApplyPayload(
  coverNote: string,
  evidenceSummary?: string,
): { payload: { coverNote: string; evidenceSummary?: string } | null; error: string | null } {
  const cleanNote = coverNote.trim();
  if (cleanNote.length < 10) {
    return { payload: null, error: 'Provide a short cover note (at least 10 characters).' };
  }
  const cleanEvidence = (evidenceSummary ?? '').trim().slice(0, 600);
  return {
    payload: {
      coverNote: cleanNote,
      ...(cleanEvidence ? { evidenceSummary: cleanEvidence } : {}),
    },
    error: null,
  };
}

export function validateHiringHallConfig(): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const space of HIRING_HALL_SPACES) {
    if (seen.has(space.roomId)) {
      errors.push(`Duplicate Hiring Hall roomId: ${space.roomId}`);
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
      errors.push(`Hiring Hall route for ${space.roomId} must be concrete: ${space.route}`);
    }
  }
  return { valid: errors.length === 0, errors };
}
