import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  HIRING_HALL_SPACES,
  buildOpportunityApplyPayload,
  buildOpportunityCreatePayload,
  buildOrganizationRoute,
  buildPortfolioRoute,
  buildProfileRoute,
  buildProjectWorkspaceRoute,
  canPostForOrganizationRole,
  extractOpportunitySkills,
  filterOpportunities,
  filterOrganizations,
  filterTalent,
  getHiringHallSpaceByRoomId,
  isHiringHallRoomId,
  validateHiringHallConfig,
  type HiringOpportunityRecord,
  type HiringOrganizationRecord,
  type HiringTalentRecord,
} from './hiringHall.ts';
import { isSquadStationRoomId } from './squadStation.ts';

describe('hiringHall', () => {
  it('binds exclusively to real Nocturne rooms with concrete routes and zero overlap with Squad Station', () => {
    const check = validateHiringHallConfig();
    assert.equal(check.valid, true, check.errors.join('; '));
    assert.equal(HIRING_HALL_SPACES.length, 4);
    assert.equal(isHiringHallRoomId('cm-opportunities-board'), true);
    assert.equal(isHiringHallRoomId('cm-talent-gallery'), true);
    assert.equal(isHiringHallRoomId('pd-orgs-hall'), true);
    assert.equal(isHiringHallRoomId('pd-org-suite'), true);
    assert.equal(isHiringHallRoomId('cm-guilds-hall'), false);
    assert.equal(getHiringHallSpaceByRoomId('cm-talent-gallery')?.defaultTab, 'talent');
    for (const space of HIRING_HALL_SPACES) {
      assert.equal(
        isSquadStationRoomId(space.roomId),
        false,
        `Room ${space.roomId} must not collide with Squad Station`,
      );
    }
  });

  it('builds safe concrete routes for organizations, projects, profiles, and portfolios', () => {
    assert.equal(buildOrganizationRoute('kestrel-labs'), '/organizations/kestrel-labs');
    assert.equal(buildOrganizationRoute('../admin'), null);
    assert.equal(buildOrganizationRoute(''), null);
    assert.equal(buildProjectWorkspaceRoute('kestrel-spatial-engine'), '/projects/kestrel-spatial-engine');
    assert.equal(buildProjectWorkspaceRoute('bad/slug'), null);
    assert.equal(buildProfileRoute('@elena-vance'), '/u/elena-vance');
    assert.equal(buildPortfolioRoute('@elena-vance'), '/u/elena-vance/portfolio');
    assert.equal(buildProfileRoute('bad user'), null);
    assert.equal(buildPortfolioRoute(''), null);
  });

  it('filters opportunities, opted-in talent, and organizations and extracts top skills', () => {
    const opps: HiringOpportunityRecord[] = [
      {
        id: 'opp-1',
        title: 'WebGPU Graphics Engineer',
        roleTitle: 'Graphics Engineer',
        compensationType: 'paid',
        compensationSummary: '$140k-$170k',
        description: 'Build spatial terrain shaders.',
        requiredSkills: ['Rust', 'WebGPU', 'TypeScript'],
        projectSlug: 'kestrel-spatial-engine',
        status: 'published',
        deadlineDate: null,
      },
      {
        id: 'opp-2',
        title: 'Open Source Maintainer',
        roleTitle: 'Maintainer',
        compensationType: 'unpaid_open_source',
        compensationSummary: 'Community maintainer',
        description: 'Review PRs and docs.',
        requiredSkills: ['TypeScript', 'SQLite'],
        projectSlug: null,
        status: 'published',
        deadlineDate: null,
      },
    ];
    assert.deepEqual(extractOpportunitySkills(opps, 3), ['TypeScript', 'Rust', 'SQLite']);
    assert.equal(filterOpportunities(opps, { compensation: 'paid' }).length, 1);
    assert.equal(filterOpportunities(opps, { skill: 'sqlite' })[0]?.id, 'opp-2');
    assert.equal(filterOpportunities(opps, { query: 'kestrel' })[0]?.id, 'opp-1');

    const talent: HiringTalentRecord[] = [
      {
        username: 'elena-vance',
        displayName: 'Elena Vance',
        skills: ['Rust', 'WebGPU'],
        desiredRoles: ['Systems Engineer'],
        verifiedContributions: 12,
        matchExplanation: '12 verified contributions on Draftwork',
      },
      {
        username: 'jonas-beck',
        displayName: 'Jonas Beck',
        skills: ['SQLite', 'TypeScript'],
        desiredRoles: ['Backend Engineer'],
        verifiedContributions: 4,
        matchExplanation: '4 verified contributions on Draftwork',
      },
    ];
    assert.equal(filterTalent(talent, { skill: 'webgpu' })[0]?.username, 'elena-vance');
    assert.equal(filterTalent(talent, { query: 'backend' })[0]?.username, 'jonas-beck');

    const orgs: HiringOrganizationRecord[] = [
      {
        id: 'org-1',
        slug: 'kestrel-labs',
        name: 'Kestrel Labs',
        orgType: 'startup',
        description: 'Spatial engines and tooling.',
        visibility: 'public',
        memberCount: 4,
        teamCount: 2,
      },
      {
        id: 'org-2',
        slug: 'open-atlas',
        name: 'Open Atlas Collective',
        orgType: 'open_source',
        description: 'Open geospatial renderers.',
        visibility: 'public',
        memberCount: 9,
        teamCount: 3,
      },
    ];
    assert.equal(filterOrganizations(orgs, { orgType: 'startup' })[0]?.slug, 'kestrel-labs');
    assert.equal(filterOrganizations(orgs, { query: 'geospatial' })[0]?.slug, 'open-atlas');
  });

  it('mirrors backend permission and payload validation rules for posting and applying', () => {
    assert.equal(canPostForOrganizationRole('owner'), true);
    assert.equal(canPostForOrganizationRole('admin'), true);
    assert.equal(canPostForOrganizationRole('member'), false);
    assert.equal(canPostForOrganizationRole('observer'), false);
    assert.equal(canPostForOrganizationRole(null), false);

    assert.ok(
      buildOpportunityCreatePayload({
        title: 'Hi',
        roleTitle: 'Dev',
        compensationType: 'paid',
        description: 'Long enough description text here.',
      }).error,
    );
    assert.ok(
      buildOpportunityCreatePayload({
        title: 'Senior Rust Engineer',
        roleTitle: 'Systems Engineer',
        compensationType: 'paid',
        description: 'Too short',
      }).error,
    );
    const validOpp = buildOpportunityCreatePayload({
      title: 'Senior Rust Engineer',
      roleTitle: 'Systems Engineer',
      compensationType: 'paid',
      compensationSummary: '$150k/yr',
      description: 'Own the WebGPU terrain scheduler and performance budgets.',
      skillsRaw: 'Rust, WebGPU, , TypeScript',
      projectSlug: 'kestrel-spatial-engine',
      organizationId: 'org-1',
    });
    assert.equal(validOpp.error, null);
    assert.deepEqual(validOpp.payload?.requiredSkills, ['Rust', 'WebGPU', 'TypeScript']);
    assert.equal(validOpp.payload?.projectSlug, 'kestrel-spatial-engine');
    assert.equal(validOpp.payload?.organizationId, 'org-1');

    assert.ok(buildOpportunityApplyPayload('Too short').error);
    const validApply = buildOpportunityApplyPayload(
      'I built WebGPU compute pipelines and shipped them in production.',
      'https://draftwork.dev/u/elena-vance/portfolio',
    );
    assert.equal(validApply.error, null);
    assert.equal(validApply.payload?.evidenceSummary, 'https://draftwork.dev/u/elena-vance/portfolio');
  });
});
