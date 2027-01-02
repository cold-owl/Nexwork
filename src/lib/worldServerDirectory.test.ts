import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_WORLD_SERVER_ID,
  EMPTY_SERVER_TTL_MS,
  MAX_WORLD_SERVER_PLAYERS,
  computeCapacityStatus,
  formatCapacityStatusLabel,
  isValidWorldServerId,
  nextPublicWorldServerIdentity,
  sanitizeWorldServerName,
  selectQuickJoinServer,
  shouldExpireEmptyWorldServer,
  worldServerDoName,
  type WorldServerSummary,
} from './worldServerDirectory.ts';

function makeServer(overrides: Partial<WorldServerSummary> & { serverId: string }): WorldServerSummary {
  return {
    name: overrides.serverId,
    isPrivate: false,
    ownerUserId: null,
    currentPlayers: 0,
    maxPlayers: MAX_WORLD_SERVER_PLAYERS,
    capacityStatus: 'available',
    acceptingPlayers: true,
    status: 'active',
    friendCount: 0,
    friendsPlaying: [],
    lastActiveAt: '2027-01-01T00:00:00.000Z',
    createdAt: '2027-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('worldServerDirectory pure helpers', () => {
  it('validates server IDs and namespaces Durable Object names', () => {
    assert.equal(isValidWorldServerId('world-01'), true);
    assert.equal(isValidWorldServerId('priv-abc12345'), true);
    assert.equal(isValidWorldServerId('a'), false);
    assert.equal(isValidWorldServerId('WORLD_01'), false);
    assert.equal(isValidWorldServerId('../escape'), false);
    assert.equal(worldServerDoName('world-01'), 'world:world-01');
  });

  it('sanitizes server names and strips control characters and angle brackets', () => {
    assert.equal(sanitizeWorldServerName('  <b>Night</b>\nHub  ', 'Fallback'), 'bNight/b Hub');
    assert.equal(sanitizeWorldServerName('   ', 'Fallback'), 'Fallback');
    assert.equal(sanitizeWorldServerName(null, 'Fallback'), 'Fallback');
    assert.equal(sanitizeWorldServerName('x'.repeat(80), 'Fallback').length, 48);
  });

  it('computes honest capacity statuses across 0..25 players and closed states', () => {
    assert.equal(computeCapacityStatus(0, 25), 'available');
    assert.equal(computeCapacityStatus(19, 25), 'available');
    assert.equal(computeCapacityStatus(20, 25), 'nearly_full');
    assert.equal(computeCapacityStatus(24, 25), 'nearly_full');
    assert.equal(computeCapacityStatus(25, 25), 'full');
    assert.equal(computeCapacityStatus(5, 25, false), 'closed');
    assert.equal(computeCapacityStatus(5, 25, true, 'draining'), 'closed');
    assert.equal(formatCapacityStatusLabel('nearly_full'), 'Nearly Full');
    assert.equal(formatCapacityStatusLabel('full'), 'Full');
  });

  it('selects Quick Join server deterministically: friends > healthy populated > empty > exclude full/private', () => {
    const empty = makeServer({ serverId: 'world-03', currentPlayers: 0 });
    const nearlyFull = makeServer({ serverId: 'world-04', currentPlayers: 23, capacityStatus: 'nearly_full' });
    const healthy = makeServer({ serverId: 'world-02', currentPlayers: 12 });
    const privateWithFriend = makeServer({ serverId: 'priv-01', isPrivate: true, currentPlayers: 2, friendCount: 1 });
    const fullWithFriend = makeServer({ serverId: 'world-05', currentPlayers: 25, friendCount: 2, capacityStatus: 'full' });
    const publicWithFriend = makeServer({ serverId: 'world-06', currentPlayers: 5, friendCount: 1 });

    // Friends on an accessible public server win
    assert.equal(
      selectQuickJoinServer([empty, nearlyFull, healthy, privateWithFriend, fullWithFriend, publicWithFriend])?.serverId,
      'world-06',
    );
    // Without friends, healthy populated beats empty and nearly full
    assert.equal(
      selectQuickJoinServer([empty, nearlyFull, healthy, privateWithFriend, fullWithFriend])?.serverId,
      'world-02',
    );
    // Excludes requested current server
    assert.equal(
      selectQuickJoinServer([empty, nearlyFull, healthy], 'world-02')?.serverId,
      'world-03',
    );
    // Returns null when every public server is full
    assert.equal(selectQuickJoinServer([fullWithFriend, privateWithFriend]), null);
  });

  it('picks sequential public server IDs and never expires default world-01', () => {
    const existing = new Set(['world-01', 'world-02']);
    assert.deepEqual(nextPublicWorldServerIdentity(existing), {
      serverId: 'world-03',
      name: 'Nocturne 03',
    });

    const baseMs = 1_000_000;
    // Default world-01 is kept warm even when idle beyond TTL
    assert.equal(
      shouldExpireEmptyWorldServer(
        { serverId: DEFAULT_WORLD_SERVER_ID, currentPlayers: 0, lastActiveAtMs: baseMs, status: 'active' },
        baseMs + EMPTY_SERVER_TTL_MS * 10,
      ),
      false,
    );
    // Extra non-empty server does not expire
    assert.equal(
      shouldExpireEmptyWorldServer(
        { serverId: 'world-02', currentPlayers: 1, lastActiveAtMs: baseMs, status: 'active' },
        baseMs + EMPTY_SERVER_TTL_MS * 10,
      ),
      false,
    );
    // Extra empty idle server expires once TTL elapses
    assert.equal(
      shouldExpireEmptyWorldServer(
        { serverId: 'world-02', currentPlayers: 0, lastActiveAtMs: baseMs, status: 'active' },
        baseMs + EMPTY_SERVER_TTL_MS,
      ),
      true,
    );
  });
});
