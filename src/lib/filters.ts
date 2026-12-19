import type { DifficultyLevel, MaturityLevel, ProjectCategory, ProjectSummary } from '../types/domain.ts';

export type ProjectSortOption = 'newest' | 'activity' | 'updated' | 'contributors' | 'open_tasks';

export interface ProjectFilterCriteria {
  query: string;
  category: ProjectCategory | 'All';
  technology: string | 'All';
  role: string | 'All';
  difficulty: DifficultyLevel | 'All';
  maturity: MaturityLevel | 'All';
  needsContributorsOnly: boolean;
  beginnersWelcomeOnly: boolean;
  noRepoOnly: boolean;
  sortBy: ProjectSortOption;
}

export const DEFAULT_PROJECT_FILTERS: ProjectFilterCriteria = {
  query: '',
  category: 'All',
  technology: 'All',
  role: 'All',
  difficulty: 'All',
  maturity: 'All',
  needsContributorsOnly: false,
  beginnersWelcomeOnly: false,
  noRepoOnly: false,
  sortBy: 'activity',
};

export function filterAndSortProjects(
  projects: readonly ProjectSummary[],
  criteria: ProjectFilterCriteria,
): ProjectSummary[] {
  const normalizedQuery = criteria.query.trim().toLowerCase();
  const normalizedTech = criteria.technology.trim().toLowerCase();
  const normalizedRole = criteria.role.trim().toLowerCase();

  const filtered = projects.filter((project) => {
    if (project.isDraft) return false;
    if (criteria.category !== 'All' && project.category !== criteria.category) return false;
    if (criteria.difficulty !== 'All' && project.difficulty !== criteria.difficulty) return false;
    if (criteria.maturity !== 'All' && project.maturityLevel !== criteria.maturity) return false;
    if (criteria.needsContributorsOnly && !project.acceptingContributors) return false;
    if (criteria.beginnersWelcomeOnly && !project.beginnersWelcome) return false;
    if (criteria.noRepoOnly && Boolean(project.repositoryUrl)) return false;

    if (criteria.technology !== 'All') {
      const hasTech = project.technologies.some(
        (tech) => tech.toLowerCase() === normalizedTech,
      );
      if (!hasTech) return false;
    }

    if (criteria.role !== 'All') {
      const hasRole = project.requiredRoles.some(
        (role) => role.toLowerCase() === normalizedRole,
      );
      if (!hasRole) return false;
    }

    if (normalizedQuery) {
      const haystack = [
        project.name,
        project.shortDescription,
        project.category,
        project.ownerName,
        project.ownerUsername,
        ...project.technologies,
        ...project.requiredRoles,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(normalizedQuery)) return false;
    }

    return true;
  });

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    switch (criteria.sortBy) {
      case 'newest':
        return Date.parse(b.createdAt) - Date.parse(a.createdAt);
      case 'contributors':
        return b.contributorCount - a.contributorCount || Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt);
      case 'open_tasks':
        return b.openTaskCount - a.openTaskCount || Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt);
      case 'updated':
      case 'activity':
      default:
        return Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt);
    }
  });

  return sorted;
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
  if (criteria.technology !== 'All') count += 1;
  if (criteria.role !== 'All') count += 1;
  if (criteria.difficulty !== 'All') count += 1;
  if (criteria.maturity !== 'All') count += 1;
  if (criteria.needsContributorsOnly) count += 1;
  if (criteria.beginnersWelcomeOnly) count += 1;
  if (criteria.noRepoOnly) count += 1;
  return count;
}
