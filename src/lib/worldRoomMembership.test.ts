import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  DEFAULT_WORLD_ROOM_SCOPE,
  computeMembershipAfterJoinError,
  createDefaultRoomMembership,
  hasRoomMembershipChanged,
  resolveSocialRoomScopeForLocation,
  resolveWorldRoomMembershipTarget,
} from './worldRoomMembership.ts';
import {
  parseAndValidateClientMessage,
  type RemoteParticipant,
} from './nocturneRealtime.ts';
import { isRenderableRemoteParticipant } from './remoteAvatars.ts';

describe('worldRoomMembership', () => {
  it('maps physical social locations to their associated public room scopes', () => {
    assert.equal(
      resolveSocialRoomScopeForLocation({
        districtId: 'commons',
        locationId: 'plaza:commons',
      }),
      'public:commons',
    );
    assert.equal(
      resolveSocialRoomScopeForLocation({
        districtId: 'commons',
        locationId: 'commons:r:atrium',
      }),
      'public:commons',
    );
    assert.equal(
      resolveSocialRoomScopeForLocation({
        districtId: 'central-nexus',
        locationId: 'transit:st-central-nexus:platform',
      }),
      'public:central-nexus',
    );
    // Registered non-social workroom inside Archive resolves to Archive public room
    assert.equal(
      resolveSocialRoomScopeForLocation({
        districtId: 'archive',
        locationId: 'archive:r:repositories',
      }),
      'public:archive',
    );
  });

  it('keeps users in the same social location on the same room scope regardless of app route', () => {
    const userA = resolveWorldRoomMembershipTarget({
      physicalLocation: {
        districtId: 'commons',
        roomId: 'plaza:commons',
        locationKind: 'plaza',
      },
      projectSlug: null,
    });
    const userB = resolveWorldRoomMembershipTarget({
      physicalLocation: {
        districtId: 'commons',
        roomId: 'commons:r:atrium',
        locationKind: 'atrium',
        buildingId: 'bldg-commons',
      },
      projectSlug: null,
    });
    assert.equal(userA.roomScope, 'public:commons');
    assert.equal(userB.roomScope, 'public:commons');
    assert.equal(userA.isProjectScoped, false);
    assert.equal(userB.isProjectScoped, false);
    // Moving from plaza into atrium updates physical room metadata cleanly
    assert.equal(hasRoomMembershipChanged(userA, userB), true);
  });

  it('switches room scope cleanly when moving between buildings across districts', () => {
    const inCommons = resolveWorldRoomMembershipTarget({
      physicalLocation: {
        districtId: 'commons',
        roomId: 'commons:r:atrium',
        locationKind: 'atrium',
        buildingId: 'bldg-commons',
      },
      projectSlug: null,
    });
    const inArchive = resolveWorldRoomMembershipTarget({
      physicalLocation: {
        districtId: 'archive',
        roomId: 'archive:r:atrium',
        locationKind: 'atrium',
        buildingId: 'bldg-archive',
      },
      projectSlug: null,
    });
    assert.equal(inCommons.roomScope, 'public:commons');
    assert.equal(inArchive.roomScope, 'public:archive');
    assert.equal(hasRoomMembershipChanged(inCommons, inArchive), true);
    assert.equal(hasRoomMembershipChanged(inArchive, { ...inArchive }), false);
  });

  it('preserves project-room membership across World movement and returns to physical scope on exit', () => {
    const enteredProject = resolveWorldRoomMembershipTarget({
      physicalLocation: {
        districtId: 'archive',
        roomId: 'plaza:archive',
        locationKind: 'plaza',
      },
      projectSlug: 'kestrel-spatial-engine',
    });
    assert.equal(enteredProject.roomScope, 'project:kestrel-spatial-engine');
    assert.equal(enteredProject.isProjectScoped, true);
    assert.equal(enteredProject.districtId, 'archive');
    assert.equal(enteredProject.roomId, 'plaza:archive');

    // Moving to Observatory while project workspace stays open keeps project scope
    const movedWhileInProject = resolveWorldRoomMembershipTarget({
      physicalLocation: {
        districtId: 'observatory',
        roomId: 'plaza:observatory',
        locationKind: 'plaza',
      },
      projectSlug: 'kestrel-spatial-engine',
    });
    assert.equal(movedWhileInProject.roomScope, 'project:kestrel-spatial-engine');
    assert.equal(movedWhileInProject.isProjectScoped, true);
    assert.equal(movedWhileInProject.districtId, 'observatory');
    assert.equal(hasRoomMembershipChanged(enteredProject, movedWhileInProject), true);

    // Exiting the project workspace restores the user's current physical location scope
    const leftProject = resolveWorldRoomMembershipTarget({
      physicalLocation: {
        districtId: 'observatory',
        roomId: 'plaza:observatory',
        locationKind: 'plaza',
      },
      projectSlug: null,
    });
    assert.equal(leftProject.roomScope, 'public:observatory');
    assert.equal(leftProject.isProjectScoped, false);
  });

  it('ignores invalid project slugs and falls back to physical World location scope', () => {
    const target = resolveWorldRoomMembershipTarget({
      physicalLocation: {
        districtId: 'frontier',
        roomId: 'plaza:frontier',
        locationKind: 'plaza',
      },
      projectSlug: 'bad slug!',
    });
    assert.equal(target.roomScope, 'public:frontier');
    assert.equal(target.isProjectScoped, false);

    const fallback = resolveWorldRoomMembershipTarget({
      physicalLocation: null,
      projectSlug: null,
    });
    assert.equal(fallback.roomScope, DEFAULT_WORLD_ROOM_SCOPE);
  });

  it('reconciles rejected room:join and confirmed project-room evictions safely', () => {
    const confirmed = createDefaultRoomMembership();
    const deniedProject = resolveWorldRoomMembershipTarget({
      physicalLocation: null,
      projectSlug: 'secret-lab',
    });

    const reverted = computeMembershipAfterJoinError(confirmed, deniedProject, 'project:secret-lab');
    assert.equal(reverted.reverted, true);
    assert.equal(reverted.pendingProjectEviction, false);
    assert.equal(reverted.nextActive.roomScope, DEFAULT_WORLD_ROOM_SCOPE);

    const evicted = computeMembershipAfterJoinError(deniedProject, deniedProject, 'project:secret-lab');
    assert.equal(evicted.reverted, false);
    assert.equal(evicted.pendingProjectEviction, true);
  });

  it('validates world:leave frames and hides left-World participants from 3D avatar rendering', () => {
    const parsed = parseAndValidateClientMessage(JSON.stringify({ type: 'world:leave' }));
    assert.deepEqual(parsed, { ok: true, message: { type: 'world:leave' } });

    const nowMs = Date.now();
    const peer: RemoteParticipant = {
      userId: 'u2',
      username: 'maya',
      displayName: 'Maya',
      avatarColorHex: 0x38bdf8,
      availability: 'available',
      visibility: 'everyone',
      statusMessage: '',
      districtId: 'commons',
      roomId: 'plaza:commons',
      roomScope: 'public:commons',
      x: 10,
      y: 0,
      z: 20,
      yaw: 0,
      inWorld: true,
      updatedAt: nowMs,
    };
    assert.equal(isRenderableRemoteParticipant(peer, 'u1', nowMs), true);
    assert.equal(isRenderableRemoteParticipant({ ...peer, inWorld: false }, 'u1', nowMs), false);
  });

  it('decouples AppLayout from route-derived public room scopes', () => {
    const appLayout = fs.readFileSync('src/components/layout/AppLayout.tsx', 'utf8');
    assert.equal(
      appLayout.includes('`public:${spatialLocation.roomId}`'),
      false,
      'AppLayout must not derive public room scopes from application routes',
    );
    assert.equal(
      appLayout.includes('setActiveProjectScope('),
      true,
      'AppLayout must sync only active project workspace scope to RealtimeContext',
    );
  });
});
