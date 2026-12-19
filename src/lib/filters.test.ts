import test from 'node:test';
import assert from 'node:assert/strict';
import {
  countActiveProjectFilters,
  extractAvailableRoles,
  extractAvailableTechnologies,
  filterAndSortProjects,
  DEFAULT_PROJECT_FILTERS,
} from './filters';
import type { ProjectSummary } from '../types/domain';

const sampleProjects: ProjectSummary[] = [
  {
    id: '1',
    slug: 'alpha',
    ownerId: 'u1',
    ownerName: 'Elena Vance',
    ownerUsername: 'elena-vance',
    name: 'Kestrel Engine',
    shortDescription: 'Rust terrain engine',
    category: 'Game development',
    projectType: 'existing_repo',
    maturityLevel: 'established',
    difficulty: 'intermediate',
    license: 'MIT',
    acceptingContributors: true,
    beginnersWelcome: false,
    collaboratorsSought: 3,
    repositoryUrl: 'https://github.com/example/kestrel',
    technologies: ['Rust', 'WebGPU'],
    requiredRoles: ['Graphics Engineer'],
    contributorCount: 4,
    openTaskCount: 2,
    bannerUrl: null,
    isDraft: false,
    isDemo: true,
    lastActivityAt: '2026-12-18T10:00:00Z',
    createdAt: '2026-09-01T10:00:00Z',
  },
  {
    id: '2',
    slug: 'beta',
    ownerId: 'u2',
    ownerName: 'Tomas Lind',
    ownerUsername: 'tomas-lind',
    name: 'Contour Atlas',
    shortDescription: 'Geophysical fluid visualizer',
    category: 'Research',
    projectType: 'new_idea',
    maturityLevel: 'idea',
    difficulty: 'beginner',
    license: 'MIT',
    acceptingContributors: true,
    beginnersWelcome: true,
    collaboratorsSought: 4,
    repositoryUrl: null,
    technologies: ['Three.js', 'Rust'],
    requiredRoles: ['Designer'],
    contributorCount: 1,
    openTaskCount: 5,
    bannerUrl: null,
    isDraft: false,
    isDemo: true,
    lastActivityAt: '2026-12-10T10:00:00Z',
    createdAt: '2026-12-01T10:00:00Z',
  },
  {
    id: '3',
    slug: 'draft-proj',
    ownerId: 'u2',
    ownerName: 'Tomas Lind',
    ownerUsername: 'tomas-lind',
    name: 'Hidden Draft',
    shortDescription: 'Should not appear in discovery',
    category: 'Research',
    projectType: 'new_idea',
    maturityLevel: 'idea',
    difficulty: 'beginner',
    license: 'MIT',
    acceptingContributors: false,
    beginnersWelcome: false,
    collaboratorsSought: 1,
    repositoryUrl: null,
    technologies: ['Python'],
    requiredRoles: ['Secret Role'],
    contributorCount: 1,
    openTaskCount: 0,
    bannerUrl: null,
    isDraft: true,
    isDemo: false,
    lastActivityAt: '2026-12-19T10:00:00Z',
    createdAt: '2026-12-19T10:00:00Z',
  },
];

test('filters out draft projects and sorts by activity by default', () => {
  const result = filterAndSortProjects(sampleProjects, DEFAULT_PROJECT_FILTERS);
  assert.deepEqual(result.map((p) => p.slug), ['alpha', 'beta']);
});

test('filters by category, technology, and search query', () => {
  const result = filterAndSortProjects(sampleProjects, {
    ...DEFAULT_PROJECT_FILTERS,
    category: 'Research',
    technology: 'Rust',
    query: 'fluid',
  });
  assert.deepEqual(result.map((p) => p.slug), ['beta']);
});

test('filters by role, beginnersWelcomeOnly, and noRepoOnly', () => {
  const byRole = filterAndSortProjects(sampleProjects, {
    ...DEFAULT_PROJECT_FILTERS,
    role: 'designer',
  });
  assert.deepEqual(byRole.map((p) => p.slug), ['beta']);

  const beginners = filterAndSortProjects(sampleProjects, {
    ...DEFAULT_PROJECT_FILTERS,
    beginnersWelcomeOnly: true,
  });
  assert.deepEqual(beginners.map((p) => p.slug), ['beta']);

  const ideasNoRepo = filterAndSortProjects(sampleProjects, {
    ...DEFAULT_PROJECT_FILTERS,
    noRepoOnly: true,
  });
  assert.deepEqual(ideasNoRepo.map((p) => p.slug), ['beta']);
});

test('sorts by newest, most contributors, and open tasks accurately', () => {
  const byNewest = filterAndSortProjects(sampleProjects, { ...DEFAULT_PROJECT_FILTERS, sortBy: 'newest' });
  assert.deepEqual(byNewest.map((p) => p.slug), ['beta', 'alpha']);

  const byContrib = filterAndSortProjects(sampleProjects, { ...DEFAULT_PROJECT_FILTERS, sortBy: 'contributors' });
  assert.deepEqual(byContrib.map((p) => p.slug), ['alpha', 'beta']);

  const byOpenTasks = filterAndSortProjects(sampleProjects, { ...DEFAULT_PROJECT_FILTERS, sortBy: 'open_tasks' });
  assert.deepEqual(byOpenTasks.map((p) => p.slug), ['beta', 'alpha']);
});

test('extracts technology and role facets sorted by frequency across published projects', () => {
  const techs = extractAvailableTechnologies(sampleProjects);
  assert.equal(techs[0], 'Rust');
  assert.equal(techs.includes('Python'), false);

  const roles = extractAvailableRoles(sampleProjects);
  assert.deepEqual(roles, ['Designer', 'Graphics Engineer']);
  assert.equal(roles.includes('Secret Role'), false);
});

test('counts active filters accurately', () => {
  assert.equal(countActiveProjectFilters(DEFAULT_PROJECT_FILTERS), 0);
  assert.equal(
    countActiveProjectFilters({
      ...DEFAULT_PROJECT_FILTERS,
      query: '  rust ',
      role: 'Designer',
      beginnersWelcomeOnly: true,
      noRepoOnly: true,
    }),
    4,
  );
});
