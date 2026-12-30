import assert from 'node:assert/strict';
import test from 'node:test';
import type { PresencePositionUpdate, RemoteParticipant } from './nocturneRealtime';
import {
  REMOTE_AVATAR_STALE_TTL_MS,
  applyRemoteAvatarPosition,
  clearRemoteAvatarRegistry,
  createRemoteAvatarRegistry,
  isRenderableRemoteParticipant,
  pruneStaleRemoteAvatars,
  stepRemoteAvatars,
  syncRemoteParticipants,
} from './remoteAvatars';

function makeParticipant(overrides: Partial<RemoteParticipant> = {}): RemoteParticipant {
  return {
    userId: 'user-peer-1',
    username: 'alex',
    displayName: 'Alex Rivera',
    avatarColorHex: 0x3b82f6,
    availability: 'available',
    visibility: 'everyone',
    statusMessage: '',
    districtId: 'central-nexus',
    roomId: 'cn-arrival-atrium',
    roomScope: 'public:central-nexus',
    x: 10,
    y: 0,
    z: 20,
    yaw: 0,
    updatedAt: 100_000,
    ...overrides,
  };
}

test('spawns valid remote participants snapped to their position and excludes self user', () => {
  const reg = createRemoteAvatarRegistry();
  const selfId = 'user-self';
  const now = 100_000;

  const result = syncRemoteParticipants(
    reg,
    [
      makeParticipant({ userId: selfId, x: 50, z: 50, updatedAt: now }),
      makeParticipant({ userId: 'peer-a', x: 12, y: 0, z: -8, yaw: 1.2, updatedAt: now }),
    ],
    { selfUserId: selfId, nowMs: now },
  );

  assert.deepEqual(result.spawned, ['peer-a']);
  assert.equal(result.ignored, 1);
  assert.equal(reg.entries.size, 1);
  assert.equal(reg.entries.has(selfId), false);

  const peer = reg.entries.get('peer-a');
  assert.ok(peer);
  assert.equal(peer.x, 12);
  assert.equal(peer.z, -8);
  assert.equal(peer.yaw, 1.2);
});

test('filters participants by valid location, finite bounds, visibility, and freshness', () => {
  const now = 200_000;
  assert.equal(isRenderableRemoteParticipant(makeParticipant({ updatedAt: now }), 'self', now), true);
  assert.equal(
    isRenderableRemoteParticipant(makeParticipant({ visibility: 'team', updatedAt: now }), 'self', now),
    true,
  );
  assert.equal(
    isRenderableRemoteParticipant(makeParticipant({ visibility: 'invisible', updatedAt: now }), 'self', now),
    false,
  );
  assert.equal(
    isRenderableRemoteParticipant(
      makeParticipant({ districtId: 'nowhere' as RemoteParticipant['districtId'], updatedAt: now }),
      'self',
      now,
    ),
    false,
  );
  assert.equal(
    isRenderableRemoteParticipant(makeParticipant({ roomId: 'BAD ROOM ID!', updatedAt: now }), 'self', now),
    false,
  );
  assert.equal(
    isRenderableRemoteParticipant(makeParticipant({ x: Number.NaN, updatedAt: now }), 'self', now),
    false,
  );
  assert.equal(
    isRenderableRemoteParticipant(makeParticipant({ x: 99_999, updatedAt: now }), 'self', now),
    false,
  );
  assert.equal(
    isRenderableRemoteParticipant(
      makeParticipant({ updatedAt: now - REMOTE_AVATAR_STALE_TTL_MS - 1 }),
      'self',
      now,
    ),
    false,
  );
  assert.equal(
    isRenderableRemoteParticipant(makeParticipant({ userId: 'self', updatedAt: now }), 'self', now),
    false,
  );
});

test('smoothly interpolates position and shortest-arc yaw on updates, and snaps teleports', () => {
  const reg = createRemoteAvatarRegistry();
  const t0 = 100_000;

  syncRemoteParticipants(
    reg,
    [makeParticipant({ userId: 'peer-move', x: 0, y: 0, z: 0, yaw: Math.PI - 0.1, updatedAt: t0 })],
    { selfUserId: 'self', nowMs: t0 },
  );

  // Small update crossing ±PI boundary
  const t1 = t0 + 250;
  syncRemoteParticipants(
    reg,
    [makeParticipant({ userId: 'peer-move', x: 1.0, y: 0, z: 0, yaw: -Math.PI + 0.1, updatedAt: t1 })],
    { selfUserId: 'self', nowMs: t1 },
  );

  const step1 = stepRemoteAvatars(reg, { x: 0, y: 0, z: 0 }, 0.05, { nowMs: t1 + 50 });
  const peer = reg.entries.get('peer-move')!;
  assert.ok(peer.x > 0 && peer.x < 1.0, 'position interpolates smoothly instead of snapping');
  assert.ok(Math.abs(peer.yaw) > 2.8, 'yaw rotates along shortest arc across ±PI');
  assert.equal(peer.lod, 'full');
  assert.ok(peer.lastPose && peer.lastPose.mode === 'run', 'derived speed triggers run animation');
  assert.equal(step1.needsRender, true);

  // Large teleport snaps immediately instead of sliding across buildings
  const t2 = t1 + 250;
  syncRemoteParticipants(
    reg,
    [makeParticipant({ userId: 'peer-move', x: 80, y: 0, z: 80, yaw: 0, updatedAt: t2 })],
    { selfUserId: 'self', nowMs: t2 },
  );
  assert.equal(peer.x, 80);
  assert.equal(peer.z, 80);

  // Reduced motion snaps position and rotation cleanly
  const t3 = t2 + 200;
  syncRemoteParticipants(
    reg,
    [makeParticipant({ userId: 'peer-move', x: 82, y: 0, z: 80, yaw: 1.0, updatedAt: t3 })],
    { selfUserId: 'self', nowMs: t3 },
  );
  stepRemoteAvatars(reg, { x: 80, y: 0, z: 80 }, 0.016, { nowMs: t3 + 16, reducedMotion: true });
  assert.equal(peer.x, 82);
  assert.equal(peer.yaw, 1.0);
});

test('removes avatars when participants leave, turn invisible, or go stale', () => {
  const reg = createRemoteAvatarRegistry();
  const t0 = 500_000;

  syncRemoteParticipants(
    reg,
    [
      makeParticipant({ userId: 'p1', updatedAt: t0 }),
      makeParticipant({ userId: 'p2', updatedAt: t0 }),
    ],
    { selfUserId: 'self', nowMs: t0 },
  );
  assert.equal(reg.entries.size, 2);

  // p2 leaves (omitted from update), p1 stays
  const leaveRes = syncRemoteParticipants(
    reg,
    [makeParticipant({ userId: 'p1', updatedAt: t0 + 1000 })],
    { selfUserId: 'self', nowMs: t0 + 1000 },
  );
  assert.deepEqual(leaveRes.removed, ['p2']);
  assert.equal(reg.entries.size, 1);

  // p1 becomes invisible -> removed immediately
  const invisRes = syncRemoteParticipants(
    reg,
    [makeParticipant({ userId: 'p1', visibility: 'invisible', updatedAt: t0 + 2000 })],
    { selfUserId: 'self', nowMs: t0 + 2000 },
  );
  assert.deepEqual(invisRes.removed, ['p1']);
  assert.equal(reg.entries.size, 0);

  // Stale participant pruned after TTL expires with no new updates
  syncRemoteParticipants(
    reg,
    [makeParticipant({ userId: 'p-stale', updatedAt: t0 })],
    { selfUserId: 'self', nowMs: t0 },
  );
  assert.equal(pruneStaleRemoteAvatars(reg, t0 + 10_000).length, 0);
  const pruned = pruneStaleRemoteAvatars(reg, t0 + REMOTE_AVATAR_STALE_TTL_MS + 500);
  assert.deepEqual(pruned, ['p-stale']);
  assert.equal(reg.entries.size, 0);
});

test('applies performance budget caps and simplified LOD for distant characters', () => {
  const reg = createRemoteAvatarRegistry();
  const now = 300_000;

  const peers: RemoteParticipant[] = [];
  for (let i = 0; i < 6; i++) {
    peers.push(
      makeParticipant({
        userId: `peer-${i}`,
        x: i * 18, // 0, 18, 36, 54, 72, 90 m
        y: 0,
        z: 0,
        updatedAt: now,
      }),
    );
  }
  syncRemoteParticipants(reg, peers, { selfUserId: 'self', nowMs: now });

  const stats = stepRemoteAvatars(
    reg,
    { x: 0, y: 0, z: 0 },
    0.05,
    {
      nowMs: now + 50,
      budget: {
        maxVisible: 4,
        maxFullDetail: 2,
        simplifiedDistanceM: 30,
        maxDistanceM: 100,
      },
    },
  );

  assert.equal(stats.totalCount, 6);
  assert.equal(stats.visibleCount, 4);
  assert.equal(stats.fullDetailCount, 2);
  assert.equal(stats.simplifiedCount, 2);
  assert.equal(stats.culledCount, 2);
  assert.equal(reg.entries.get('peer-0')!.lod, 'full');
  assert.equal(reg.entries.get('peer-1')!.lod, 'full');
  assert.equal(reg.entries.get('peer-2')!.lod, 'simplified');
  assert.equal(reg.entries.get('peer-3')!.lod, 'simplified');
  assert.equal(reg.entries.get('peer-4')!.lod, 'culled');
  assert.equal(reg.entries.get('peer-5')!.lod, 'culled');
  assert.equal(reg.entries.get('peer-2')!.lastPose, null, 'distant proxy skips full pose math');

  const cleared = clearRemoteAvatarRegistry(reg);
  assert.equal(cleared.length, 6);
  assert.equal(reg.entries.size, 0);
});


test('large crowds select the nearest visible budget without requiring a full sort', () => {
  const reg = createRemoteAvatarRegistry();
  const now = 400_000;
  const peers: RemoteParticipant[] = [];

  // A coprime stride intentionally scrambles the insertion order.
  for (let i = 0; i < 128; i++) {
    peers.push(makeParticipant({
      userId: `crowd-${i}`,
      x: (i * 37) % 128,
      y: 0,
      z: 0,
      updatedAt: now,
    }));
  }
  syncRemoteParticipants(reg, peers, { selfUserId: 'self', nowMs: now });

  const stats = stepRemoteAvatars(
    reg,
    { x: 0, y: 0, z: 0 },
    0.05,
    {
      nowMs: now + 50,
      reducedMotion: true,
      budget: {
        maxVisible: 24,
        maxFullDetail: 12,
        simplifiedDistanceM: 500,
        maxDistanceM: 1_000,
      },
    },
  );

  const expectedNearest = peers
    .slice()
    .sort((a, b) => a.x - b.x)
    .slice(0, 24)
    .map((peer) => peer.userId);
  const actualVisible = [...reg.entries.values()]
    .filter((entry) => entry.lod !== 'culled')
    .sort((a, b) => a.x - b.x)
    .map((entry) => entry.userId);

  assert.deepEqual(actualVisible, expectedNearest);
  assert.equal(stats.visibleCount, 24);
  assert.equal(stats.fullDetailCount, 12);
  assert.equal(stats.simplifiedCount, 12);
  assert.equal(stats.culledCount, 104);
});


test('applies compact position deltas without allowing stale full snapshots to rewind avatars', () => {
  const reg = createRemoteAvatarRegistry();
  const initialAt = 500_000;
  const initial = makeParticipant({
    userId: 'delta-peer',
    x: 0,
    y: 0,
    z: 0,
    updatedAt: initialAt,
  });

  syncRemoteParticipants(reg, [initial], { selfUserId: 'self', nowMs: initialAt });
  const update: PresencePositionUpdate = {
    type: 'presence:position',
    userId: 'delta-peer',
    districtId: 'observatory',
    roomId: 'plaza:observatory',
    locationKind: 'plaza',
    buildingId: null,
    stationId: null,
    x: 1.5,
    y: 0,
    z: -2,
    yaw: 0.8,
    updatedAt: initialAt + 75,
  };

  assert.equal(
    applyRemoteAvatarPosition(reg, update, { nowMs: initialAt + 75 }),
    true,
  );
  const state = reg.entries.get('delta-peer')!;
  assert.equal(state.targetX, 1.5);
  assert.equal(state.targetZ, -2);
  assert.equal(state.targetYaw, 0.8);
  assert.equal(state.districtId, 'observatory');
  assert.equal(state.roomId, 'plaza:observatory');
  assert.equal(state.isMoving, true);
  assert.equal(state.sourceUpdatedAtMs, initialAt + 75);

  // A delayed profile/snapshot packet may still carry the old pose; it must not
  // roll the target back after a newer compact movement packet was applied.
  syncRemoteParticipants(
    reg,
    [{
      ...initial,
      username: 'renamed-peer',
      displayName: 'Renamed Peer',
      availability: 'busy',
      visibility: 'team',
      roomScope: 'project:older-scope',
      districtId: 'archive',
      roomId: 'plaza:archive',
      x: -12,
      z: 9,
      updatedAt: initialAt + 30,
    }],
    { selfUserId: 'self', nowMs: initialAt + 100 },
  );

  // Identity and privacy metadata still reconcile even though the snapshot's
  // pose is older than the compact delta.
  assert.equal(state.username, 'renamed-peer');
  assert.equal(state.displayName, 'Renamed Peer');
  assert.equal(state.availability, 'busy');
  assert.equal(state.visibility, 'team');
  assert.equal(state.roomScope, initial.roomScope);

  assert.equal(state.targetX, 1.5);
  assert.equal(state.targetZ, -2);
  assert.equal(state.districtId, 'observatory');
  assert.equal(state.roomId, 'plaza:observatory');
  assert.equal(state.sourceUpdatedAtMs, initialAt + 75);
  assert.equal(state.metadataUpdatedAtMs, initialAt + 30);

  // An even older full snapshot must not overwrite metadata from the latest
  // full snapshot merely because it arrived later over the network.
  syncRemoteParticipants(
    reg,
    [{
      ...initial,
      username: 'out-of-order-peer',
      displayName: 'Out of Order',
      availability: 'available',
      visibility: 'everyone',
      updatedAt: initialAt + 20,
    }],
    { selfUserId: 'self', nowMs: initialAt + 110 },
  );
  assert.equal(state.username, 'renamed-peer');
  assert.equal(state.displayName, 'Renamed Peer');
  assert.equal(state.availability, 'busy');
  assert.equal(state.visibility, 'team');
  assert.equal(state.targetX, 1.5);
  assert.equal(state.sourceUpdatedAtMs, initialAt + 75);
});

test('predicts motion between compact packets, converges cleanly when idle, and rejects stale deltas', () => {
  const reg = createRemoteAvatarRegistry();
  const t0 = 600_000;
  syncRemoteParticipants(reg, [makeParticipant({ userId: 'pred-peer', x: 0, y: 0, z: 0, updatedAt: t0 })], {
    selfUserId: 'self',
    nowMs: t0,
  });

  // Moving east at 4 m/s (0.4m per 100ms)
  const accepted = applyRemoteAvatarPosition(
    reg,
    {
      type: 'presence:position',
      userId: 'pred-peer',
      districtId: 'central-nexus',
      roomId: 'cn-arrival-atrium',
      locationKind: 'atrium',
      buildingId: null,
      stationId: null,
      x: 0.4,
      y: 0,
      z: 0,
      yaw: 0,
      updatedAt: t0 + 100,
    },
    { nowMs: t0 + 100 },
  );
  assert.equal(accepted, true);
  const state = reg.entries.get('pred-peer')!;
  assert.ok(state.velX > 3.5 && state.velX <= 4.1);

  // Stale/out-of-order delta is rejected without disturbing velocity or target
  assert.equal(
    applyRemoteAvatarPosition(
      reg,
      {
        type: 'presence:position',
        userId: 'pred-peer',
        districtId: 'central-nexus',
        roomId: 'cn-arrival-atrium',
        locationKind: 'atrium',
        buildingId: null,
        stationId: null,
        x: 0.1,
        y: 0,
        z: 0,
        yaw: 0,
        updatedAt: t0 + 50,
      },
      { nowMs: t0 + 120 },
    ),
    false,
  );
  assert.equal(state.targetX, 0.4);

  // During the hold window, avatar predicts forward past 0.4 slightly toward 0.4 + v*dt
  for (let i = 1; i <= 3; i += 1) {
    stepRemoteAvatars(reg, { x: 0, y: 0, z: 0 }, 0.05, { nowMs: t0 + 100 + i * 50 });
  }
  assert.ok(state.x > 0.35 && state.x <= 1.4, 'prediction remains bounded');

  // After updates pause past the hold/idle window, avatar settles back precisely to authoritative targetX
  for (let i = 1; i <= 20; i += 1) {
    stepRemoteAvatars(reg, { x: 0, y: 0, z: 0 }, 0.05, { nowMs: t0 + 400 + i * 50 });
  }
  assert.equal(state.x, 0.4);
  assert.equal(state.velX, 0);
  assert.equal(state.isMoving, false);
});
