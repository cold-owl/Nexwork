import test from 'node:test';
import assert from 'node:assert/strict';
import { extractAvailableTechnologies, filterAndSortProjects, DEFAULT_PROJECT_FILTERS } from './filters';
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
    beginnersWelcome: true,
    collaboratorsSought: 3,
    repositoryUrl: null,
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
    openTaskCount: 1,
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
    requiredRoles: [],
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

test('sorts by newest and most contributors accurately', () => {
  const byNewest = filterAndSortProjects(sampleProjects, { ...DEFAULT_PROJECT_FILTERS, sortBy: 'newest' });
  assert.deepEqual(byNewest.map((p) => p.slug), ['beta', 'alpha']);

  const byContrib = filterAndSortProjects(sampleProjects, { ...DEFAULT_PROJECT_FILTERS, sortBy: 'contributors' });
  assert.deepEqual(byContrib.map((p) => p.slug), ['alpha', 'beta']);
});

test('extracts technology facets sorted by frequency across published projects', () => {
  const techs = extractAvailableTechnologies(sampleProjects);
  assert.equal(techs[0], 'Rust');
  assert.equal(techs.includes('Python'), false);
});
