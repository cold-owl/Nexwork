import type {
  DifficultyLevel,
  MaturityLevel,
  ProjectCategory,
  ProjectSummary,
  ProjectType,
  PublicUser,
} from '../types/domain.ts';

export type ProjectSortOption =
  | 'relevance'
  | 'activity'
  | 'newest'
  | 'updated'
  | 'contributors'
  | 'open_tasks'
  | 'seeking';

export type ProjectActivityStatus = 'recently_active' | 'active' | 'low' | 'dormant';

export interface ProjectActivityInfo {
  status: ProjectActivityStatus;
  label: string;
  explanation: string;
  daysSinceActivity: number | null;
}

export interface ContributorDemandInfo {
  openSpots: number;
  seeking: boolean;
  label: string;
}

export interface ProjectRecommendation {
  project: ProjectSummary;
  reasons: string[];
  matchCount: number;
}

export interface ProjectFilterCriteria {
  query: string;
  category: ProjectCategory | 'All';
  projectType: ProjectType | 'All';
  technology: string | 'All';
  role: string | 'All';
  difficulty: DifficultyLevel | 'All';
  maturity: MaturityLevel | 'All';
  activity: ProjectActivityStatus | 'All';
  needsContributorsOnly: boolean;
  beginnersWelcomeOnly: boolean;
  noRepoOnly: boolean;
  sortBy: ProjectSortOption;
}

export const DEFAULT_PROJECT_FILTERS: ProjectFilterCriteria = {
  query: '',
  category: 'All',
  projectType: 'All',
  technology: 'All',
  role: 'All',
  difficulty: 'All',
  maturity: 'All',
  activity: 'All',
  needsContributorsOnly: false,
  beginnersWelcomeOnly: false,
  noRepoOnly: false,
  sortBy: 'activity',
};

const MS_PER_DAY = 86_400_000;

/**
 * Classifies project activity strictly from lastActivityAt (never createdAt).
 */
export function classifyProjectActivity(
  lastActivityAt: string,
  nowMs = Date.now(),
): ProjectActivityInfo {
  const timestamp = Date.parse(lastActivityAt);
  if (Number.isNaN(timestamp)) {
    return {
      status: 'low',
      label: 'Activity unknown',
      explanation: 'No valid recent activity timestamp is recorded yet.',
      daysSinceActivity: null,
    };
  }
  const days = Math.max(0, Math.floor((nowMs - timestamp) / MS_PER_DAY));
  if (days <= 7) {
    return {
      status: 'recently_active',
      label: 'Recently active',
      explanation: 'Updated within the last 7 days.',
      daysSinceActivity: days,
    };
  }
  if (days <= 30) {
    return {
      status: 'active',
      label: 'Currently active',
      explanation: 'Updated within the last 30 days.',
      daysSinceActivity: days,
    };
  }
  if (days <= 90) {
    return {
      status: 'low',
      label: 'Low activity',
      explanation: 'Last updated 31–90 days ago.',
      daysSinceActivity: days,
    };
  }
  return {
    status: 'dormant',
    label: 'Potentially dormant',
    explanation: 'No recorded activity in more than 90 days.',
    daysSinceActivity: days,
  };
}

export function computeContributorDemand(project: ProjectSummary): ContributorDemandInfo {
  const openSpots = Math.max(0, project.collaboratorsSought - project.contributorCount);
  if (!project.acceptingContributors) {
    return {
      openSpots: 0,
      seeking: false,
      label: 'Not recruiting right now',
    };
  }
  if (openSpots > 0) {
    return {
      openSpots,
      seeking: true,
      label: `${openSpots} open ${openSpots === 1 ? 'spot' : 'spots'}`,
    };
  }
  if (project.requiredRoles.length > 0) {
    return {
      openSpots: 0,
      seeking: true,
      label: 'Open to contributors',
    };
  }
  return {
    openSpots: 0,
    seeking: true,
    label: 'Accepting contributors',
  };
}

function tokenizeQuery(query: string): string[] {
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

/**
 * Scores a project against search tokens using weighted exact/substring matches.
 * Returns 0 if any required token is missing across searchable fields.
 */
export function scoreProjectSearchMatch(project: ProjectSummary, rawQuery: string): number {
  const tokens = tokenizeQuery(rawQuery);
  if (tokens.length === 0) return 1;

  const nameLower = project.name.toLowerCase();
  const shortLower = project.shortDescription.toLowerCase();
  const categoryLower = project.category.toLowerCase();
  const ownerLower = `${project.ownerName} ${project.ownerUsername}`.toLowerCase();
  const techLower = project.technologies.map((t) => t.toLowerCase());
  const roleLower = project.requiredRoles.map((r) => r.toLowerCase());
  const metaLower = `${project.projectType.replace('_', ' ')} ${project.maturityLevel} ${project.difficulty}`.toLowerCase();

  let score = 0;
  for (const token of tokens) {
    let tokenScore = 0;
    if (nameLower === token) tokenScore += 18;
    else if (nameLower.includes(token)) tokenScore += 10;

    if (techLower.some((t) => t === token)) tokenScore += 9;
    else if (techLower.some((t) => t.includes(token))) tokenScore += 6;

    if (roleLower.some((r) => r === token)) tokenScore += 8;
    else if (roleLower.some((r) => r.includes(token))) tokenScore += 5;

    if (categoryLower.includes(token)) tokenScore += 5;
    if (shortLower.includes(token)) tokenScore += 4;
    if (ownerLower.includes(token)) tokenScore += 3;
    if (metaLower.includes(token)) tokenScore += 2;

    if (tokenScore === 0) {
      return 0;
    }
    score += tokenScore;
  }

  return score;
}

function normalizeToken(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * Matches projects against a user's declared skills and interests.
 * Explanations state exact matched terms and do not claim objective skill evaluation.
 */
export function recommendProjectsForUser(
  projects: readonly ProjectSummary[],
  user: Pick<PublicUser, 'id' | 'skills' | 'interests'> | null,
  limit = 3,
  nowMs = Date.now(),
): ProjectRecommendation[] {
  if (!user) return [];
  const skills = user.skills.map(normalizeToken).filter(Boolean);
  const interests = user.interests.map(normalizeToken).filter(Boolean);
  if (skills.length === 0 && interests.length === 0) return [];

  const recs: ProjectRecommendation[] = [];

  for (const project of projects) {
    if (project.isDraft || project.archivedAt || project.ownerId === user.id) continue;

    const matchedSkills: string[] = [];
    const matchedRoles: string[] = [];
    const matchedInterests: string[] = [];

    for (const tech of project.technologies) {
      const techNorm = normalizeToken(tech);
      if (skills.some((s) => techNorm === s || techNorm.includes(s) || s.includes(techNorm))) {
        matchedSkills.push(tech);
      }
    }

    for (const role of project.requiredRoles) {
      const roleNorm = normalizeToken(role);
      if (skills.some((s) => roleNorm.includes(s) || s.includes(roleNorm))) {
        matchedRoles.push(role);
      }
    }

    const interestHaystack = `${project.category} ${project.shortDescription} ${project.name}`.toLowerCase();
    for (const interest of user.interests) {
      const norm = normalizeToken(interest);
      if (norm.length >= 2 && interestHaystack.includes(norm)) {
        matchedInterests.push(interest.trim());
      }
    }

    const totalMatches = matchedSkills.length * 2 + matchedRoles.length * 2 + matchedInterests.length;
    if (totalMatches === 0) continue;

    const reasons: string[] = [];
    if (matchedSkills.length > 0) {
      reasons.push(`Matches skills: ${matchedSkills.slice(0, 3).join(', ')}`);
    }
    if (matchedRoles.length > 0) {
      reasons.push(`Role fit: ${matchedRoles.slice(0, 2).join(', ')}`);
    }
    if (matchedInterests.length > 0) {
      reasons.push(`Interest: ${matchedInterests.slice(0, 2).join(', ')}`);
    }
    if (project.acceptingContributors && reasons.length < 3) {
      reasons.push('Accepting contributors');
    }

    const activityBoost = classifyProjectActivity(project.lastActivityAt, nowMs).status === 'recently_active' ? 1 : 0;
    const seekingBoost = project.acceptingContributors ? 1 : 0;

    recs.push({
      project,
      reasons,
      matchCount: totalMatches + activityBoost + seekingBoost,
    });
  }

  return recs
    .sort(
      (a, b) =>
        b.matchCount - a.matchCount ||
        Date.parse(b.project.lastActivityAt) - Date.parse(a.project.lastActivityAt),
    )
    .slice(0, limit);
}

export function filterAndSortProjects(
  projects: readonly ProjectSummary[],
  criteria: ProjectFilterCriteria,
  nowMs = Date.now(),
): ProjectSummary[] {
  const normalizedTech = criteria.technology.trim().toLowerCase();
  const normalizedRole = criteria.role.trim().toLowerCase();
  const hasQuery = criteria.query.trim().length > 0;

  const scored: Array<{ project: ProjectSummary; score: number }> = [];

  for (const project of projects) {
    if (project.isDraft) continue;
    if (criteria.category !== 'All' && project.category !== criteria.category) continue;
    if (criteria.projectType !== 'All' && project.projectType !== criteria.projectType) continue;
    if (criteria.difficulty !== 'All' && project.difficulty !== criteria.difficulty) continue;
    if (criteria.maturity !== 'All' && project.maturityLevel !== criteria.maturity) continue;
    if (criteria.needsContributorsOnly && !project.acceptingContributors) continue;
    if (criteria.beginnersWelcomeOnly && !project.beginnersWelcome) continue;
    if (criteria.noRepoOnly && Boolean(project.repositoryUrl)) continue;

    if (criteria.activity !== 'All') {
      const activity = classifyProjectActivity(project.lastActivityAt, nowMs);
      if (activity.status !== criteria.activity) continue;
    }

    if (criteria.technology !== 'All') {
      const hasTech = project.technologies.some(
        (tech) => tech.toLowerCase() === normalizedTech,
      );
      if (!hasTech) continue;
    }

    if (criteria.role !== 'All') {
      const hasRole = project.requiredRoles.some(
        (role) => role.toLowerCase() === normalizedRole,
      );
      if (!hasRole) continue;
    }

    const score = hasQuery ? scoreProjectSearchMatch(project, criteria.query) : 1;
    if (score === 0) continue;

    scored.push({ project, score });
  }

  scored.sort((a, b) => {
    switch (criteria.sortBy) {
      case 'relevance':
        if (hasQuery && b.score !== a.score) return b.score - a.score;
        return Date.parse(b.project.lastActivityAt) - Date.parse(a.project.lastActivityAt);
      case 'newest':
        return Date.parse(b.project.createdAt) - Date.parse(a.project.createdAt);
      case 'contributors':
        return (
          b.project.contributorCount - a.project.contributorCount ||
          Date.parse(b.project.lastActivityAt) - Date.parse(a.project.lastActivityAt)
        );
      case 'open_tasks':
        return (
          b.project.openTaskCount - a.project.openTaskCount ||
          Date.parse(b.project.lastActivityAt) - Date.parse(a.project.lastActivityAt)
        );
      case 'seeking': {
        const demandA = computeContributorDemand(a.project);
        const demandB = computeContributorDemand(b.project);
        if (demandA.seeking !== demandB.seeking) return demandB.seeking ? 1 : -1;
        if (demandB.openSpots !== demandA.openSpots) return demandB.openSpots - demandA.openSpots;
        if (b.project.openTaskCount !== a.project.openTaskCount) {
          return b.project.openTaskCount - a.project.openTaskCount;
        }
        return Date.parse(b.project.lastActivityAt) - Date.parse(a.project.lastActivityAt);
      }
      case 'updated':
      case 'activity':
      default:
        return Date.parse(b.project.lastActivityAt) - Date.parse(a.project.lastActivityAt);
    }
  });

  return scored.map((entry) => entry.project);
}

export function extractAvailableTechnologies(projects: readonly ProjectSummary[]): string[] {
  const counts = new Map<string, number>();
  for (const project of projects) {
    if (project.isDraft) continue;
    for (const tech of project.technologies) {
      counts.set(tech, (counts.get(tech) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name]) => name);
}

export function extractAvailableRoles(projects: readonly ProjectSummary[]): string[] {
  const counts = new Map<string, number>();
  for (const project of projects) {
    if (project.isDraft) continue;
    for (const role of project.requiredRoles) {
      counts.set(role, (counts.get(role) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name]) => name);
}

export function countActiveProjectFilters(criteria: ProjectFilterCriteria): number {
  let count = 0;
  if (criteria.query.trim() !== '') count += 1;
  if (criteria.category !== 'All') count += 1;
  if (criteria.projectType !== 'All') count += 1;
  if (criteria.technology !== 'All') count += 1;
  if (criteria.role !== 'All') count += 1;
  if (criteria.difficulty !== 'All') count += 1;
  if (criteria.maturity !== 'All') count += 1;
  if (criteria.activity !== 'All') count += 1;
  if (criteria.needsContributorsOnly) count += 1;
  if (criteria.beginnersWelcomeOnly) count += 1;
  if (criteria.noRepoOnly) count += 1;
  return count;
}
