import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { sortParticipantsByProximity } from './draftworkCafeteria.ts';
import type { RemoteParticipant } from './nocturneRealtime.ts';
import {
  buildDiscoveryList,
  buildPortfolioRoute,
  buildProfileRoute,
  buildProjectRoute,
  extractRelevantSkills,
  formatAvailabilityLabel,
  formatDiscoveryLocationLabel,
  formatPresenceVisibilityLabel,
  formatProfileAvailabilityLabel,
  isParticipantVisibleInDiscovery,
  normalizeProfileSnapshot,
  resolveParticipantRelevantProject,
  type ParticipantProfileEntry,
  type ParticipantProfileSnapshot,
} from './socialDiscovery.ts';

function makeParticipant(overrides: Partial<RemoteParticipant> = {}): RemoteParticipant {
  return {
    userId: 'u-peer',
    username: 'peer_dev',
    displayName: 'Peer Dev',
    avatarColorHex: 0x3b82f6,
    availability: 'available',
    visibility: 'everyone',
    statusMessage: 'Exploring spatial UI',
    districtId: 'commons',
    roomId: 'commons:r:cafeteria',
    roomScope: 'public:commons',
    x: 10,
    y: 0,
    z: 8,
    yaw: 0,
    inWorld: true,
    updatedAt: Date.now(),
    ...overrides,
  };
}

function makeProfile(overrides: Partial<ParticipantProfileSnapshot> = {}): ParticipantProfileSnapshot {
  return {
    username: 'peer_dev',
    displayName: 'Peer Dev',
    bio: 'Builds realtime web worlds',
    location: 'Bengaluru',
    avatarUrl: null,
    availability: 'open',
    skills: ['TypeScript', 'Three.js', 'React'],
    interests: ['Graphics'],
    portfolioPublic: true,
    portfolioStatus: 'public',
    portfolioHeadline: 'Spatial Systems Engineer',
    portfolioSpecialties: ['WebGL', 'TypeScript'],
    projects: [{ slug: 'kestrel-engine', name: 'Kestrel Engine', category: 'Developer tools' }],
    roles: [{ projectSlug: 'kestrel-engine', projectName: 'Kestrel Engine', role: 'maintainer' }],
    ...overrides,
  };
}

describe('socialDiscovery route builders', () => {
  it('builds safe profile, portfolio, and project routes matching App.tsx', () => {
    assert.equal(buildProfileRoute('alice_dev'), '/u/alice_dev');
    assert.equal(buildPortfolioRoute('alice.dev-1'), '/u/alice.dev-1/portfolio');
    assert.equal(buildProjectRoute('kestrel-spatial-engine'), '/projects/kestrel-spatial-engine');
  });

  it('rejects empty, traversal, or script-like identifiers', () => {
    assert.equal(buildProfileRoute(''), null);
    assert.equal(buildProfileRoute('../admin'), null);
    assert.equal(buildPortfolioRoute('javascript:alert(1)'), null);
    assert.equal(buildProjectRoute('foo/bar'), null);
    assert.equal(buildProfileRoute(null), null);
  });
});

describe('socialDiscovery privacy and visibility', () => {
  it('hides invisible peers from discovery while allowing self', () => {
    const invisiblePeer = makeParticipant({ userId: 'u-hidden', visibility: 'invisible' });
    const teamPeer = makeParticipant({ userId: 'u-team', visibility: 'team' });
    const publicPeer = makeParticipant({ userId: 'u-pub', visibility: 'everyone' });

    assert.equal(isParticipantVisibleInDiscovery(invisiblePeer, 'u-self'), false);
    assert.equal(isParticipantVisibleInDiscovery(invisiblePeer, 'u-hidden'), true);
    assert.equal(isParticipantVisibleInDiscovery(teamPeer, 'u-self'), true);
    assert.equal(isParticipantVisibleInDiscovery(publicPeer, 'u-self'), true);
  });

  it('masks unauthorized private project room slugs and reveals authorized ones', () => {
    const privatePeer = makeParticipant({
      roomScope: 'project:secret-roadmap',
      roomId: 'cn-arrival-atrium',
      districtId: 'project-district',
    });

    assert.equal(
      formatDiscoveryLocationLabel(privatePeer, 'public:commons', null),
      'Private project room',
    );
    assert.equal(
      resolveParticipantRelevantProject(privatePeer, null, 'public:commons'),
      null,
    );

    // Same project room: allowed to show room location & active project link
    const sameRoomProject = resolveParticipantRelevantProject(
      privatePeer,
      null,
      'project:secret-roadmap',
    );
    assert.ok(sameRoomProject);
    assert.equal(sameRoomProject.slug, 'secret-roadmap');
    assert.equal(sameRoomProject.source, 'active-room');
    assert.equal(sameRoomProject.route, '/projects/secret-roadmap');

    // Public profile lists the project: allowed to display & link
    const profileWithProject = makeProfile({
      projects: [{ slug: 'secret-roadmap', name: 'Public Roadmap' }],
    });
    const publicMatch = resolveParticipantRelevantProject(
      privatePeer,
      profileWithProject,
      'public:commons',
    );
    assert.ok(publicMatch);
    assert.equal(publicMatch.name, 'Public Roadmap');
    assert.notEqual(
      formatDiscoveryLocationLabel(privatePeer, 'public:commons', profileWithProject),
      'Private project room',
    );
  });

  it('respects private portfolios during normalization', () => {
    const normalized = normalizeProfileSnapshot(
      {
        user: {
          username: 'maya',
          displayName: 'Maya',
          bio: 'Backend architect',
          location: 'Berlin',
          avatarUrl: null,
          availability: 'selective',
          skills: ['Go', 'Postgres'],
          interests: [],
        },
        projects: [{ slug: 'ledger-core', name: 'Ledger Core' }],
        roles: [],
      },
      { ok: false, status: 403 },
    );

    assert.ok(normalized);
    assert.equal(normalized.portfolioPublic, false);
    assert.equal(normalized.portfolioStatus, 'private');
    assert.deepEqual(normalized.skills, ['Go', 'Postgres']);
    assert.equal(normalized.availability, 'selective');
  });

  it('handles private:true portfolio payload defensively', () => {
    const normalized = normalizeProfileSnapshot(
      {
        user: {
          username: 'maya',
          displayName: 'Maya',
          bio: '',
          location: '',
          availability: 'busy',
          skills: ['Rust'],
          interests: [],
        },
        projects: [],
        roles: [],
      },
      { ok: true, data: { private: true } },
    );

    assert.ok(normalized);
    assert.equal(normalized.portfolioPublic, false);
    assert.equal(normalized.portfolioStatus, 'private');
  });
});

describe('socialDiscovery skills and formatting', () => {
  it('deduplicates skills and ranks viewer-shared skills first', () => {
    const profile = makeProfile({
      skills: ['Rust', 'TypeScript', 'Three.js', 'typescript'],
      portfolioSpecialties: ['WebGL', 'three.js'],
    });
    const res = extractRelevantSkills(profile, ['Three.js', 'webgl'], 5);
    assert.deepEqual(res.sharedSkills, ['Three.js', 'WebGL']);
    assert.deepEqual(res.skills, ['Three.js', 'WebGL', 'Rust', 'TypeScript']);
  });

  it('formats presence and availability labels cleanly', () => {
    assert.equal(formatPresenceVisibilityLabel('everyone'), 'Public');
    assert.equal(formatPresenceVisibilityLabel('team'), 'Team only');
    assert.equal(formatPresenceVisibilityLabel('invisible'), 'Invisible');
    assert.equal(formatAvailabilityLabel('focusing'), 'Focusing');
    assert.equal(formatProfileAvailabilityLabel('open'), 'Open to collaborate');
    assert.equal(formatProfileAvailabilityLabel(null), null);
  });
});

describe('buildDiscoveryList proximity, filters, search, and action gating', () => {
  it('filters invisible peers, computes counts, supports nearby/same-room/search filters, and gates actions', () => {
    const self = makeParticipant({
      userId: 'u-self',
      username: 'self_dev',
      displayName: 'Self Dev',
      x: 0,
      y: 0,
      z: 0,
    });
    const nearby = makeParticipant({
      userId: 'u-near',
      username: 'near_dev',
      displayName: 'Near Dev',
      x: 8,
      y: 0,
      z: 6,
      roomScope: 'public:commons',
      visibility: 'everyone',
    });
    const teamOtherRoom = makeParticipant({
      userId: 'u-team',
      username: 'team_dev',
      displayName: 'Team Dev',
      x: 40,
      y: 0,
      z: 0,
      districtId: 'central-nexus',
      roomId: 'cn-arrival-atrium',
      roomScope: 'public:central-nexus',
      visibility: 'team',
    });
    const privateOtherRoom = makeParticipant({
      userId: 'u-priv',
      username: 'priv_dev',
      displayName: 'Private Room Dev',
      x: 5,
      y: 0,
      z: 0,
      districtId: 'project-district',
      roomId: 'cn-arrival-atrium',
      roomScope: 'project:classified-ops',
      visibility: 'everyone',
      inWorld: true,
    });
    const invisible = makeParticipant({
      userId: 'u-invis',
      username: 'ghost',
      displayName: 'Ghost',
      visibility: 'invisible',
    });

    const sorted = sortParticipantsByProximity(
      [self, nearby, teamOtherRoom, privateOtherRoom, invisible],
      'u-self',
      { x: 0, y: 0, z: 0 },
      'public:commons',
    );

    const profilesByUsername: Record<string, ParticipantProfileEntry> = {
      near_dev: {
        status: 'loaded',
        profile: makeProfile({
          username: 'near_dev',
          displayName: 'Near Dev',
          skills: ['Three.js', 'WebGPU'],
          projects: [{ slug: 'world-kit', name: 'World Kit' }],
        }),
      },
    };

    const allResult = buildDiscoveryList(sorted, {
      selfUserId: 'u-self',
      currentRoomScope: 'public:commons',
      worldEligible: true,
      realtimeConnected: true,
      filter: 'all',
      query: '',
      viewerSkills: ['WebGPU'],
      profilesByUsername,
    });

    assert.equal(allResult.counts.all, 4); // invisible excluded
    assert.equal(allResult.totalVisibleOthers, 3);
    assert.equal(allResult.counts.nearby, 1);
    assert.equal(allResult.counts.sameRoom, 1);

    const nearItem = allResult.items.find((i) => i.participant.userId === 'u-near');
    assert.ok(nearItem);
    assert.equal(nearItem.isNearby, true);
    assert.equal(nearItem.canApproach, true);
    assert.equal(nearItem.canChat, true);
    assert.equal(nearItem.canInvite, true);
    assert.deepEqual(nearItem.sharedSkills, ['WebGPU']);
    assert.equal(nearItem.relevantProject?.slug, 'world-kit');

    const teamItem = allResult.items.find((i) => i.participant.userId === 'u-team');
    assert.ok(teamItem);
    assert.equal(teamItem.visibilityBadge, 'Team only');
    assert.equal(teamItem.canJoin, true);
    assert.equal(teamItem.canApproach, false);

    const privItem = allResult.items.find((i) => i.participant.userId === 'u-priv');
    assert.ok(privItem);
    assert.equal(privItem.locationLabel, 'Private project room');
    assert.equal(privItem.canJoin, false);
    assert.equal(privItem.relevantProject, null);

    // Nearby filter returns only nearby participants
    const nearbyOnly = buildDiscoveryList(sorted, {
      selfUserId: 'u-self',
      currentRoomScope: 'public:commons',
      worldEligible: true,
      realtimeConnected: true,
      filter: 'nearby',
      query: '',
      profilesByUsername,
    });
    assert.deepEqual(
      nearbyOnly.items.map((i) => i.participant.userId),
      ['u-near'],
    );

    // Search matches fetched skills & project name
    const skillSearch = buildDiscoveryList(sorted, {
      selfUserId: 'u-self',
      currentRoomScope: 'public:commons',
      worldEligible: true,
      realtimeConnected: true,
      filter: 'all',
      query: 'webgpu',
      profilesByUsername,
    });
    assert.deepEqual(
      skillSearch.items.map((i) => i.participant.userId),
      ['u-near'],
    );

    const offlineInvite = buildDiscoveryList(sorted, {
      selfUserId: 'u-self',
      currentRoomScope: 'public:commons',
      worldEligible: true,
      realtimeConnected: false,
      filter: 'all',
      query: '',
      profilesByUsername,
    });
    assert.equal(offlineInvite.items.find((i) => i.participant.userId === 'u-near')?.canInvite, false);
  });
});
