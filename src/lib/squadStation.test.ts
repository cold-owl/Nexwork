import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  SQUAD_STATION_SPACES,
  buildGuildDetailRoute,
  buildGuildInvitePayload,
  buildProjectJoinPayload,
  buildProjectWorkspaceRoute,
  buildRoleApplyPayload,
  extractUniqueSkills,
  filterRecruitingProjects,
  filterSquadGuilds,
  filterSquadRoles,
  getSquadStationSpaceByRoomId,
  isSquadStationRoomId,
  isValidSlug,
  validateSquadStationConfig,
  type SquadGuildRecord,
  type SquadRoleRecord,
} from './squadStation.ts';
import type { ProjectSummary } from '../types/domain.ts';

function makeRole(overrides: Partial<SquadRoleRecord> = {}): SquadRoleRecord {
  return {
    id: 'role-1',
    projectSlug: 'kestrel-engine',
    projectName: 'Kestrel Engine',
    projectMaturity: 'active',
    creatorUsername: 'alex',
    title: 'WebGL Systems Engineer',
    roleCategory: 'engineering',
    collaborationType: 'open_source',
    responsibilities: 'Build streaming systems',
    requiredSkills: ['TypeScript', 'Three.js'],
    experienceLevel: 'intermediate',
    openingsCount: 2,
    filledCount: 0,
    compensationStatus: 'unpaid',
    expectedDuration: '6 weeks',
    status: 'open',
    applicationsCount: 1,
    ...overrides,
  };
}

function makeGuild(overrides: Partial<SquadGuildRecord> = {}): SquadGuildRecord {
  return {
    id: 'guild-1',
    slug: 'spatial-builders',
    name: 'Spatial Builders',
    description: 'Graphics and real-time systems guild',
    rules: 'Be respectful',
    specializations: ['Three.js', 'Shaders'],
    skills: ['TypeScript', 'GLSL'],
    visibility: 'public',
    recruitmentStatus: 'open',
    ownerUserId: 'u1',
    ownerUsername: 'alex',
    memberCount: 12,
    squadCount: 3,
    reputationTotal: 400,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeProject(overrides: Partial<ProjectSummary> = {}): ProjectSummary {
  return {
    id: 'proj-1',
    slug: 'kestrel-engine',
    ownerId: 'u1',
    ownerName: 'Alex',
    ownerUsername: 'alex',
    name: 'Kestrel Engine',
    shortDescription: 'Realtime collaborative 3D workspace',
    category: 'developer_tools' as ProjectSummary['category'],
    projectType: 'open_source' as ProjectSummary['projectType'],
    maturityLevel: 'beta' as ProjectSummary['maturityLevel'],
    difficulty: 'intermediate' as ProjectSummary['difficulty'],
    license: 'MIT',
    acceptingContributors: true,
    beginnersWelcome: true,
    collaboratorsSought: 3,
    repositoryUrl: null,
    technologies: ['TypeScript', 'Three.js'],
    requiredRoles: ['Frontend Engineer'],
    contributorCount: 4,
    openTaskCount: 7,
    bannerUrl: null,
    isDraft: false,
    isDemo: false,
    lastActivityAt: '2026-01-02T00:00:00.000Z',
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('squadStation', () => {
  it('binds strictly to existing Project District and Commons rooms with concrete routes', () => {
    const result = validateSquadStationConfig();
    assert.equal(result.valid, true, result.errors.join('\n'));
    assert.deepEqual(result.errors, []);
    assert.equal(SQUAD_STATION_SPACES.length, 4);
    assert.equal(isSquadStationRoomId('cm-guilds-hall'), true);
    assert.equal(isSquadStationRoomId('cm-collab-studio'), true);
    assert.equal(isSquadStationRoomId('pd-discovery-gallery'), true);
    assert.equal(isSquadStationRoomId('pd-project-command'), true);
    assert.equal(isSquadStationRoomId('non-existent-room'), false);
    assert.equal(getSquadStationSpaceByRoomId('cm-guilds-hall')?.defaultTab, 'guilds');
    assert.equal(getSquadStationSpaceByRoomId('cm-collab-studio')?.defaultTab, 'roles');
  });

  it('builds safe concrete Draftwork workspace and guild routes', () => {
    assert.equal(isValidSlug('kestrel-engine'), true);
    assert.equal(isValidSlug('../evil'), false);
    assert.equal(buildProjectWorkspaceRoute('kestrel-engine'), '/projects/kestrel-engine');
    assert.equal(buildProjectWorkspaceRoute(''), null);
    assert.equal(buildProjectWorkspaceRoute('bad/slug'), null);
    assert.equal(buildGuildDetailRoute('spatial-builders'), '/guilds/spatial-builders');
    assert.equal(buildGuildDetailRoute('bad?slug'), null);
  });

  it('filters real collaboration roles, guilds, and recruiting projects accurately', () => {
    const roles = [
      makeRole({ id: 'r1', title: 'Rust Backend', requiredSkills: ['Rust', 'SQL'] }),
      makeRole({ id: 'r2', title: 'Three.js Engineer', requiredSkills: ['TypeScript', 'Three.js'] }),
    ];
    assert.deepEqual(
      filterSquadRoles(roles, { skill: 'rust' }).map((r) => r.id),
      ['r1'],
    );
    assert.deepEqual(
      filterSquadRoles(roles, { query: 'kestrel' }).map((r) => r.id),
      ['r1', 'r2'],
    );
    assert.deepEqual(extractUniqueSkills(roles, 3), ['Rust', 'SQL', 'Three.js']);

    const guilds = [
      makeGuild({ id: 'g1', name: 'Open Guild', recruitmentStatus: 'open', skills: ['Rust'] }),
      makeGuild({ id: 'g2', name: 'Closed Guild', recruitmentStatus: 'closed', skills: ['Go'] }),
    ];
    assert.deepEqual(
      filterSquadGuilds(guilds, { onlyOpen: true }).map((g) => g.id),
      ['g1'],
    );
    assert.deepEqual(
      filterSquadGuilds(guilds, { query: 'go' }).map((g) => g.id),
      ['g2'],
    );

    const projects = [
      makeProject({ id: 'p1', slug: 'open-proj', acceptingContributors: true }),
      makeProject({ id: 'p2', slug: 'closed-proj', acceptingContributors: false }),
      makeProject({ id: 'p3', slug: 'draft-proj', isDraft: true, acceptingContributors: true }),
    ];
    assert.deepEqual(
      filterRecruitingProjects(projects, { onlyAccepting: true }).map((p) => p.id),
      ['p1'],
    );
    assert.deepEqual(
      filterRecruitingProjects(projects, { onlyAccepting: false }).map((p) => p.id),
      ['p1', 'p2'],
    );
  });

  it('builds validated payloads for existing collaboration, project-join, and guild-invite APIs', () => {
    assert.equal(buildRoleApplyPayload({ coverNote: '   ' }), null);
    assert.deepEqual(
      buildRoleApplyPayload({
        coverNote: ' Excited to help with shaders ',
        githubUrl: 'https://github.com/example',
        portfolioUrl: '  ',
      }),
      { coverNote: 'Excited to help with shaders', githubUrl: 'https://github.com/example' },
    );

    assert.deepEqual(buildProjectJoinPayload(' Hi team ', ' TypeScript '), {
      message: 'Hi team',
      skills: 'TypeScript',
    });

    assert.equal(buildGuildInvitePayload('', 'member'), null);
    assert.equal(buildGuildInvitePayload('bad user!', 'member'), null);
    assert.deepEqual(buildGuildInvitePayload('@jordan_dev', 'officer'), {
      username: 'jordan_dev',
      role: 'officer',
    });
    assert.deepEqual(buildGuildInvitePayload('jordan', 'invalid-role'), {
      username: 'jordan',
      role: 'member',
    });
  });
});
