import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_RECENT_ROOMS,
  computeObservatorySummary,
  getAllEndpointRoomCount,
  getMaturityLabel,
  getMaturityProgressPercent,
  getSiblingRoomsInBuilding,
  normalizeMaturityBucket,
  parseRecentRoomIds,
  recordRecentRoomId,
  resolveAdjacentSiblingRoom,
  resolveEscapeAction,
  resolveRecentRooms,
} from './nocturneRoomUx';
import type { ProjectSummary } from '../types/domain';

test('recent room persistence sanitizes invalid/duplicate IDs and caps at MAX_RECENT_ROOMS', () => {
  assert.deepEqual(parseRecentRoomIds(null), []);
  assert.deepEqual(parseRecentRoomIds('{bad-json'), []);
  assert.deepEqual(parseRecentRoomIds(JSON.stringify(['nonexistent-room', 42])), []);

  const valid = [
    'tc-backlog-territory',
    'tc-backlog-territory',
    'ex-dp-ledger',
    'ob-horizon-overview',
    'ar-repo-stacks',
    'ac-entrance',
    'fr-arena-hub',
    'fr-leaderboards-hall',
    'cn-arrival-atrium',
  ];
  const parsed = parseRecentRoomIds(JSON.stringify(valid));
  assert.equal(parsed.length, MAX_RECENT_ROOMS);
  assert.equal(parsed[0], 'tc-backlog-territory');
  assert.equal(new Set(parsed).size, parsed.length);

  const promoted = recordRecentRoomId(parsed, 'ex-dp-ledger');
  assert.equal(promoted[0], 'ex-dp-ledger');
  assert.equal(promoted.length, MAX_RECENT_ROOMS);
  assert.equal(recordRecentRoomId(parsed, 'does-not-exist').length, parsed.length);

  const resolved = resolveRecentRooms(promoted);
  assert.equal(resolved.length, promoted.length);
  assert.equal(resolved[0]?.roomId, 'ex-dp-ledger');
});

test('sibling room stepping cycles cleanly within the same megabuilding', () => {
  const siblings = getSiblingRoomsInBuilding('tc-backlog-territory');
  assert.ok(siblings.length >= 4);
  for (const s of siblings) {
    assert.equal(s.districtId, 'task-court');
  }

  const first = siblings[0]!;
  const last = siblings[siblings.length - 1]!;
  assert.equal(resolveAdjacentSiblingRoom(first.roomId, -1)?.roomId, last.roomId);
  assert.equal(resolveAdjacentSiblingRoom(last.roomId, 1)?.roomId, first.roomId);
  assert.equal(resolveAdjacentSiblingRoom(first.roomId, 1)?.roomId, siblings[1]?.roomId);
  assert.equal(resolveAdjacentSiblingRoom('invalid-room-id', 1), null);
});

test('layered Escape action follows overlay -> split -> world -> home overview priority', () => {
  assert.equal(
    resolveEscapeAction({
      overlayOpen: true,
      workspaceVisible: true,
      workspaceMode: 'focused',
      homeRoam: true,
      isHomeRoute: true,
    }),
    'close-overlay',
  );
  assert.equal(
    resolveEscapeAction({
      overlayOpen: false,
      workspaceVisible: true,
      workspaceMode: 'focused',
      homeRoam: false,
      isHomeRoute: false,
    }),
    'to-split',
  );
  assert.equal(
    resolveEscapeAction({
      overlayOpen: false,
      workspaceVisible: true,
      workspaceMode: 'destination',
      homeRoam: false,
      isHomeRoute: false,
    }),
    'to-world',
  );
  assert.equal(
    resolveEscapeAction({
      overlayOpen: false,
      workspaceVisible: false,
      workspaceMode: 'explore',
      homeRoam: true,
      isHomeRoute: true,
    }),
    'to-home-overview',
  );
  assert.equal(
    resolveEscapeAction({
      overlayOpen: false,
      workspaceVisible: false,
      workspaceMode: 'explore',
      homeRoam: false,
      isHomeRoute: false,
    }),
    'none',
  );
});

test('computeObservatorySummary aggregates real projects accurately without fabricating velocity', () => {
  const sample = [
    {
      id: 'p1',
      title: 'Alpha',
      slug: 'alpha',
      maturityLevel: 'idea',
      openTaskCount: 5,
      contributorCount: 2,
      category: 'Tooling',
    },
    {
      id: 'p2',
      title: 'Beta',
      slug: 'beta',
      maturityLevel: 'active',
      openTaskCount: 12,
      contributorCount: 4,
      category: 'Tooling',
    },
    {
      id: 'p3',
      title: 'Gamma',
      slug: 'gamma',
      maturityLevel: 'established',
      openTaskCount: 3,
      contributorCount: 6,
      category: 'Design',
    },
    {
      id: 'p4',
      title: 'Delta',
      slug: 'delta',
      maturityLevel: 'unknown-stage',
      openTaskCount: -5,
      contributorCount: Number.NaN,
      category: '',
    },
  ] as unknown as ProjectSummary[];

  const summary = computeObservatorySummary(sample);
  assert.equal(summary.totalProjects, 4);
  assert.equal(summary.totalOpenTasks, 20);
  assert.equal(summary.totalContributors, 12);
  assert.deepEqual(summary.maturity, { idea: 1, active: 1, established: 1, other: 1 });
  assert.equal(summary.historicalVelocityAvailable, false);
  assert.equal(summary.categories[0]?.category, 'Tooling');
  assert.equal(summary.categories[0]?.openTasks, 17);
  assert.equal(summary.categories[0]?.projectCount, 2);

  assert.equal(normalizeMaturityBucket('production'), 'established');
  assert.equal(getMaturityLabel('active'), 'Active');
  assert.ok(getMaturityProgressPercent('established') > getMaturityProgressPercent('active'));
  assert.ok(getAllEndpointRoomCount() >= 79);
});
