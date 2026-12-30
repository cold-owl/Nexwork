import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  COMMUNITY_THEATRE_ROOM_ID,
  COMMUNITY_THEATRE_ROUTE,
  COMMUNITY_THEATRE_SPAWN_LOCAL,
  COMMUNITY_THEATRE_STAGE,
  buildTheatreAttendeeSummary,
  filterTheatreEvents,
  formatEventSchedule,
  getCommunityTheatreSpawnWorld,
  isSafeMeetingUrl,
  resolveEventProjectRoute,
  selectTheatreAnnouncements,
  sortTheatreEvents,
  validateCommunityTheatreConfig,
  type TheatreEventRecord,
} from './communityTheatre.ts';
import type { CommunityPost, ProjectSummary } from '../types/domain.ts';
import type { RemoteParticipant } from './nocturneRealtime.ts';
import { buildMasterPhysicsWorld, getMegabuildingSpec } from './nocturneBuildingSpecs.ts';
import { RENDER_PHYSICS_ASSET_MANIFEST } from './worldGeometryManifest.ts';

const baseEvent = (over: Partial<TheatreEventRecord> = {}): TheatreEventRecord => ({
  id: 'ev-1',
  slug: 'ev-1',
  title: 'Architecture Review',
  description: 'Reviewing rendering pipelines.',
  eventType: 'workshop',
  hostUserId: 'u-1',
  spaceId: null,
  channelId: null,
  projectId: null,
  tags: ['WebGPU', 'Architecture'],
  startsAt: '2026-12-30T18:00:00.000Z',
  endsAt: '2026-12-30T19:00:00.000Z',
  timezone: 'UTC',
  meetingUrl: 'https://example.org/meet',
  maxAttendees: 50,
  status: 'scheduled',
  createdAt: '2026-12-29T10:00:00.000Z',
  host: { id: 'u-1', username: 'elena-vance', displayName: 'Elena Vance' },
  attendeeCount: 12,
  myRegistration: null,
  ...over,
});

describe('communityTheatre', () => {
  it('binds cleanly to cm-events-pavilion with non-overlapping stage and valid spawn pose', () => {
    const check = validateCommunityTheatreConfig();
    assert.equal(check.valid, true, check.errors.join('; '));
    const spawn = getCommunityTheatreSpawnWorld(-320, 310);
    assert.equal(spawn.x, -320 + COMMUNITY_THEATRE_SPAWN_LOCAL.x);
    assert.equal(spawn.z, 310 + COMMUNITY_THEATRE_SPAWN_LOCAL.z);
    assert.ok(COMMUNITY_THEATRE_STAGE.z - COMMUNITY_THEATRE_STAGE.d * 0.5 > 31.24);
  });

  it('binds the visible speaker podium to the real Browse Events action and matching collider', () => {
    const commons = getMegabuildingSpec('commons');
    const theatreComposition = commons.compositions.find((composition) => composition.roomId === COMMUNITY_THEATRE_ROOM_ID);
    assert.ok(theatreComposition, 'expected a generated auditorium room composition');
    assert.equal(theatreComposition.primaryWorkstation.id, `${COMMUNITY_THEATRE_ROOM_ID}:ws`);
    assert.equal(theatreComposition.primaryWorkstation.kind, 'podium');
    assert.equal(theatreComposition.primaryWorkstation.baseY, COMMUNITY_THEATRE_STAGE.h);

    const podiumMapping = RENDER_PHYSICS_ASSET_MANIFEST.find((asset) => asset.assetKey === 'theatre-podium');
    assert.ok(podiumMapping);
    assert.equal(podiumMapping.colliderIdPattern, `${COMMUNITY_THEATRE_ROOM_ID}:ws`);
    assert.equal(podiumMapping.colliderCategory, 'furniture');

    const { physicsWorld, interactables } = buildMasterPhysicsWorld();
    const podiumCollider = physicsWorld.colliders.find((collider) => collider.id === `${COMMUNITY_THEATRE_ROOM_ID}:ws`);
    assert.ok(podiumCollider, 'speaker podium must block movement at its raised stage position');
    assert.equal(podiumCollider.minY, COMMUNITY_THEATRE_STAGE.h);

    const podiumAction = interactables.find((item) => item.id === `${COMMUNITY_THEATRE_ROOM_ID}:int:ws`);
    assert.ok(podiumAction, 'visible podium must resolve to a registered interaction');
    assert.equal(podiumAction.actionLabel, 'Browse events');
    assert.equal(podiumAction.route, COMMUNITY_THEATRE_ROUTE);
  });

  it('sorts live events before scheduled and filters cancelled items out', () => {
    const events = [
      baseEvent({ id: 'past', status: 'completed', startsAt: '2026-12-01T10:00:00.000Z' }),
      baseEvent({ id: 'cancelled', status: 'cancelled' }),
      baseEvent({ id: 'sched', status: 'scheduled', startsAt: '2026-12-31T10:00:00.000Z' }),
      baseEvent({ id: 'live', status: 'live', startsAt: '2026-12-29T17:00:00.000Z' }),
    ];
    assert.deepEqual(
      sortTheatreEvents(events).map((e) => e.id),
      ['live', 'sched', 'past'],
    );
    assert.equal(filterTheatreEvents(events, { status: 'live' })[0]?.id, 'live');
    assert.equal(filterTheatreEvents(events, { query: 'elena' }).length, 3);
  });

  it('validates meeting URLs and formats schedules safely', () => {
    assert.equal(isSafeMeetingUrl('https://meet.example.org/room'), true);
    assert.equal(isSafeMeetingUrl('http://localhost:3000/call'), true);
    assert.equal(isSafeMeetingUrl('javascript:alert(1)'), false);
    assert.equal(isSafeMeetingUrl(''), false);
    assert.equal(isSafeMeetingUrl(null), false);
    const label = formatEventSchedule('2026-12-30T18:00:00.000Z', '2026-12-30T19:00:00.000Z', 'UTC');
    assert.ok(label.includes('Dec 30') && label.includes('UTC'));
  });

  it('resolves project links, prioritizes announcements, and separates RSVP vs live presence', () => {
    const projects = [
      { id: 'p-1', slug: 'kestrel-spatial-engine', name: 'Kestrel Spatial Engine' },
    ] as ProjectSummary[];
    const link = resolveEventProjectRoute({ projectId: 'p-1' }, projects);
    assert.equal(link?.route, '/projects/kestrel-spatial-engine');
    assert.equal(resolveEventProjectRoute({ projectId: 'missing' }, projects), null);

    const posts = [
      { id: '1', category: 'general', createdAt: '2026-12-29T12:00:00.000Z' },
      { id: '2', category: 'announcements', createdAt: '2026-12-28T12:00:00.000Z' },
      { id: '3', category: 'show_and_tell', createdAt: '2026-12-29T11:00:00.000Z' },
    ] as CommunityPost[];
    assert.deepEqual(
      selectTheatreAnnouncements(posts).map((p) => p.id),
      ['2', '3', '1'],
    );

    const peers = [
      { userId: 'u-1', districtId: 'commons', roomId: COMMUNITY_THEATRE_ROOM_ID },
      { userId: 'u-2', districtId: 'commons', roomId: 'commons:r:cafeteria' },
      { userId: 'u-3', districtId: 'central-nexus', roomId: 'cn-home' },
    ] as RemoteParticipant[];
    const summary = buildTheatreAttendeeSummary(baseEvent({ attendeeCount: 12, maxAttendees: 50 }), peers);
    assert.equal(summary.rsvpCount, 12);
    assert.equal(summary.capacityRemaining, 38);
    assert.equal(summary.liveInTheatre.length, 1);
    assert.equal(summary.liveInCommons.length, 2);
    assert.equal(summary.rosterSupported, false);
  });
});
