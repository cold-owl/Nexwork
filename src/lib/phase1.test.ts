import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PROJECT_FILTERS,
  classifyProjectActivity,
  computeContributorDemand,
  countActiveProjectFilters,
  filterAndSortProjects,
  recommendProjectsForUser,
  scoreProjectSearchMatch,
} from './filters';
import { PROJECT_TEMPLATES, composeProjectDescription } from './projectTemplates';
import { evaluateProjectReadiness } from './readiness';
import type { ProjectSummary } from '../types/domain';

const NOW = Date.parse('2026-12-19T12:00:00Z');

const projects: ProjectSummary[] = [
  {
    id: 'p1',
    slug: 'kestrel',
    ownerId: 'u1',
    ownerName: 'Elena Vance',
    ownerUsername: 'elena',
    name: 'Kestrel Spatial Engine',
    shortDescription: 'Real-time terrain renderer built in Rust',
    category: 'Game development',
    projectType: 'existing_repo',
    maturityLevel: 'established',
    difficulty: 'intermediate',
    license: 'MIT',
    acceptingContributors: true,
    beginnersWelcome: false,
    collaboratorsSought: 5,
    repositoryUrl: 'https://github.com/example/kestrel',
    technologies: ['Rust', 'WebGPU'],
    requiredRoles: ['Graphics Engineer'],
    contributorCount: 3,
    openTaskCount: 3,
    bannerUrl: null,
    isDraft: false,
    isDemo: false,
    lastActivityAt: '2026-12-17T12:00:00Z',
    createdAt: '2026-06-01T12:00:00Z',
  },
  {
    id: 'p2',
    slug: 'rust-notes',
    ownerId: 'u2',
    ownerName: 'Tomas Lind',
    ownerUsername: 'tomas',
    name: 'Field Research Notebook',
    shortDescription: 'Offline notebook for field scientists exploring Rust tooling',
    category: 'Research',
    projectType: 'new_idea',
    maturityLevel: 'idea',
    difficulty: 'beginner',
    license: 'MIT',
    acceptingContributors: true,
    beginnersWelcome: true,
    collaboratorsSought: 4,
    repositoryUrl: null,
    technologies: ['TypeScript', 'SQLite'],
    requiredRoles: ['Designer', 'Researcher'],
    contributorCount: 1,
    openTaskCount: 1,
    bannerUrl: null,
    isDraft: false,
    isDemo: false,
    lastActivityAt: '2026-11-29T12:00:00Z',
    createdAt: '2026-11-25T12:00:00Z',
  },
  {
    id: 'p3',
    slug: 'dormant-hw',
    ownerId: 'u3',
    ownerName: 'Samira Patel',
    ownerUsername: 'samira',
    name: 'Analog Sensor Bus',
    shortDescription: 'Low-power sensor bus board',
    category: 'Hardware',
    projectType: 'experimental',
    maturityLevel: 'active',
    difficulty: 'advanced',
    license: 'Apache-2.0',
    acceptingContributors: false,
    beginnersWelcome: false,
    collaboratorsSought: 2,
    repositoryUrl: 'https://github.com/example/bus',
    technologies: ['KiCad', 'C++'],
    requiredRoles: ['Firmware Developer'],
    contributorCount: 2,
    openTaskCount: 0,
    bannerUrl: null,
    isDraft: false,
    isDemo: false,
    lastActivityAt: '2026-08-01T12:00:00Z',
    createdAt: '2026-01-10T12:00:00Z',
  },
];

test('classifyProjectActivity distinguishes recent, active, low, dormant, and invalid timestamps', () => {
  assert.equal(classifyProjectActivity('2026-12-17T12:00:00Z', NOW).status, 'recently_active');
  assert.equal(classifyProjectActivity('2026-11-29T12:00:00Z', NOW).status, 'active');
  assert.equal(classifyProjectActivity('2026-10-15T12:00:00Z', NOW).status, 'low');
  assert.equal(classifyProjectActivity('2026-08-01T12:00:00Z', NOW).status, 'dormant');
  assert.equal(classifyProjectActivity('not-a-date', NOW).daysSinceActivity, null);
});

test('computeContributorDemand reports open spots and paused recruitment honestly', () => {
  assert.deepEqual(computeContributorDemand(projects[0]), {
    openSpots: 2,
    seeking: true,
    label: '2 open spots',
  });
  assert.deepEqual(computeContributorDemand(projects[2]), {
    openSpots: 0,
    seeking: false,
    label: 'Not recruiting right now',
  });
});

test('multi-token relevance search ranks exact tech/name hits above description-only hits', () => {
  assert.ok(scoreProjectSearchMatch(projects[0], 'rust') > scoreProjectSearchMatch(projects[1], 'rust'));
  assert.equal(scoreProjectSearchMatch(projects[0], 'rust kicad'), 0);

  const ranked = filterAndSortProjects(
    projects,
    { ...DEFAULT_PROJECT_FILTERS, query: 'rust', sortBy: 'relevance' },
    NOW,
  );
  assert.deepEqual(ranked.map((p) => p.slug), ['kestrel', 'rust-notes']);
});

test('filters combine projectType and activity and seeking sort prioritizes unfilled spots', () => {
  const ideas = filterAndSortProjects(
    projects,
    { ...DEFAULT_PROJECT_FILTERS, projectType: 'new_idea', activity: 'active' },
    NOW,
  );
  assert.deepEqual(ideas.map((p) => p.slug), ['rust-notes']);

  const seeking = filterAndSortProjects(
    projects,
    { ...DEFAULT_PROJECT_FILTERS, sortBy: 'seeking' },
    NOW,
  );
  assert.deepEqual(seeking.map((p) => p.slug), ['rust-notes', 'kestrel', 'dormant-hw']);

  assert.equal(
    countActiveProjectFilters({
      ...DEFAULT_PROJECT_FILTERS,
      projectType: 'research',
      activity: 'recently_active',
    }),
    2,
  );
});

test('recommendProjectsForUser matches declared skills/interests and excludes owned projects', () => {
  const recs = recommendProjectsForUser(
    projects,
    { id: 'u1', skills: ['SQLite', 'Designer'], interests: ['Research'] },
    3,
    NOW,
  );
  assert.equal(recs.length, 1);
  assert.equal(recs[0].project.slug, 'rust-notes');
  assert.ok(recs[0].reasons.some((r) => r.includes('SQLite')));
  assert.ok(recs[0].reasons.some((r) => r.includes('Designer')));
});

test('project templates include 10 structured domain options and compose description safely', () => {
  assert.equal(PROJECT_TEMPLATES.length, 10);
  for (const tpl of PROJECT_TEMPLATES) {
    assert.ok(tpl.label.length > 0);
    assert.ok(tpl.technologies.length > 0);
    assert.ok(tpl.requiredRoles.length > 0);
    assert.ok(tpl.goals.length >= 2);
    assert.ok(tpl.initialTaskTitle.length >= 3);
    assert.ok(tpl.initialMilestoneTitle.length >= 3);
  }

  const composed = composeProjectDescription({
    problemStatement: 'Manual benchmarking is slow.',
    proposedSolution: 'Automate benchmark runs in CLI.',
    additionalContext: 'Starting from scratch.',
  });
  assert.match(composed, /^Problem\nManual benchmarking is slow\./);
  assert.match(composed, /Proposed solution\nAutomate benchmark runs in CLI\./);
  assert.match(composed, /Context\nStarting from scratch\./);
});

test('evaluateProjectReadiness treats repository as optional for Level 1 ideas', () => {
  const idea = evaluateProjectReadiness({
    name: 'Open Wind Lab',
    shortDescription: 'Low-cost wind tunnel data acquisition kit',
    fullDescription: 'Problem\nLab kits are expensive.\n\nProposed solution\nBuild open sensors and capture scripts.',
    technologies: ['Python', 'ESP32'],
    requiredRoles: ['Firmware Engineer'],
    goals: ['Draft BOM'],
    gettingStarted: 'Read the spec in Discussions first.',
    contributionGuidelines: '',
    codeOfConduct: '',
    hasRepository: false,
    hasInitialTask: true,
    hasInitialMilestone: true,
    maturityLevel: 'idea',
  });
  assert.equal(idea.recommendedPassed, idea.recommendedTotal);
  const repoCheck = idea.items.find((i) => i.id === 'repository');
  assert.equal(repoCheck?.optional, true);

  const activeNoRepo = evaluateProjectReadiness({
    name: 'Open Wind Lab',
    shortDescription: 'Low-cost wind tunnel data acquisition kit',
    fullDescription: 'Problem\nLab kits are expensive.\n\nProposed solution\nBuild open sensors and capture scripts.',
    technologies: ['Python'],
    requiredRoles: [],
    goals: [],
    gettingStarted: '',
    contributionGuidelines: '',
    codeOfConduct: '',
    hasRepository: false,
    hasInitialTask: false,
    hasInitialMilestone: false,
    maturityLevel: 'active',
  });
  assert.ok(activeNoRepo.recommendedPassed < activeNoRepo.recommendedTotal);
  assert.equal(activeNoRepo.items.find((i) => i.id === 'repository')?.optional, false);
});
