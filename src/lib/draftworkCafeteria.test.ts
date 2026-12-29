import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { MASTERPLAN_DISTRICTS } from './nocturneMasterplan.ts';
import {
  MEGABUILDING_SPECS,
  getMegabuildingSpec,
  locatePlayerInWorld,
} from './nocturneBuildingSpecs.ts';
import {
  DRAFTWORK_CAFETERIA_BOUNDS,
  DRAFTWORK_CAFETERIA_DISPLAY_NAME,
  DRAFTWORK_CAFETERIA_DISTRICT_ID,
  DRAFTWORK_CAFETERIA_ENTRANCE_LOCAL,
  DRAFTWORK_CAFETERIA_FURNITURE,
  DRAFTWORK_CAFETERIA_ID,
  DRAFTWORK_CAFETERIA_INTERACTABLES,
  DRAFTWORK_CAFETERIA_ROOM_SCOPE,
  DRAFTWORK_CAFETERIA_SPAWN_LOCAL,
  DRAFTWORK_CAFETERIA_TABLES,
  getCafeteriaInteractableSpec,
  getCafeteriaTableById,
  getDraftworkCafeteriaSpawnWorld,
  getDraftworkCafeteriaWorldCoords,
  isInsideDraftworkCafeteriaLocal,
  sortParticipantsByProximity,
} from './draftworkCafeteria.ts';
import {
  WORLD_SOCIAL_LOCATIONS,
  getSocialLocationById,
  validateWorldSocialLocationRegistry,
} from './worldSocialLocationRegistry.ts';
import {
  formatParticipantLocationLabel,
  resolveParticipantLocationTarget,
  resolvePhysicalWorldLocation,
} from './worldLocationIdentity.ts';
import type { RemoteParticipant } from './nocturneRealtime.ts';

function rectsOverlap(
  a: { x: number; z: number; w: number; d: number },
  b: { x: number; z: number; w: number; d: number },
  pad = 0,
): boolean {
  return (
    Math.abs(a.x - b.x) < (a.w + b.w) * 0.5 + pad &&
    Math.abs(a.z - b.z) < (a.d + b.d) * 0.5 + pad
  );
}

function makeParticipant(
  overrides: Partial<RemoteParticipant> & { userId: string },
): RemoteParticipant {
  return {
    username: overrides.userId,
    displayName: overrides.userId,
    avatarColorHex: 0x3b82f6,
    availability: 'available',
    visibility: 'everyone',
    statusMessage: '',
    districtId: 'commons',
    roomId: DRAFTWORK_CAFETERIA_ID,
    locationKind: 'atrium',
    buildingId: 'bldg-commons',
    roomScope: DRAFTWORK_CAFETERIA_ROOM_SCOPE,
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    inWorld: true,
    updatedAt: Date.now(),
    ...overrides,
  };
}

describe('draftworkCafeteria', () => {
  it('reuses the existing Commons district without adding any new district', () => {
    assert.equal(MASTERPLAN_DISTRICTS.length, 9);
    assert.equal(MEGABUILDING_SPECS.length, 9);
    assert.equal(DRAFTWORK_CAFETERIA_DISTRICT_ID, 'commons');
    assert.equal(DRAFTWORK_CAFETERIA_ROOM_SCOPE, 'public:commons');

    const commons = getMegabuildingSpec('commons');
    assert.ok(commons);
    const room = commons.rooms.find((r) => r.id === DRAFTWORK_CAFETERIA_ID);
    assert.ok(room, 'expected commons:r:cafeteria room inside Commons Civic House');
    assert.equal(room.name, DRAFTWORK_CAFETERIA_DISPLAY_NAME);
  });

  it('fits cleanly inside the Commons Gathering Hall without colliding with stairs, benches, elevator, planters, or perimeter rooms', () => {
    const commons = getMegabuildingSpec('commons');
    assert.ok(commons);

    assert.ok(DRAFTWORK_CAFETERIA_BOUNDS.minX >= -commons.atriumWidthM * 0.5);
    assert.ok(DRAFTWORK_CAFETERIA_BOUNDS.maxX <= commons.atriumWidthM * 0.5);
    assert.ok(DRAFTWORK_CAFETERIA_BOUNDS.minZ >= -commons.atriumDepthM * 0.5);
    assert.ok(DRAFTWORK_CAFETERIA_BOUNDS.maxZ <= commons.atriumDepthM * 0.5);

    const cafeteriaIds = new Set(DRAFTWORK_CAFETERIA_FURNITURE.map((f) => f.id));
    const existingFurniture = commons.furniture.filter(
      (f) => f.floorIndex === 0 && !cafeteriaIds.has(f.id),
    );
    const existingStairs = commons.stairs.filter((s) => s.fromFloor === 0);
    const perimeterRoomsFloor0 = commons.rooms.filter(
      (r) =>
        r.floorIndex === 0 &&
        r.id !== DRAFTWORK_CAFETERIA_ID &&
        !r.id.endsWith(':r:atrium'),
    );

    for (const fixture of DRAFTWORK_CAFETERIA_FURNITURE) {
      assert.ok(
        fixture.x - fixture.w * 0.5 >= DRAFTWORK_CAFETERIA_BOUNDS.minX &&
          fixture.x + fixture.w * 0.5 <= DRAFTWORK_CAFETERIA_BOUNDS.maxX &&
          fixture.z - fixture.d * 0.5 >= DRAFTWORK_CAFETERIA_BOUNDS.minZ &&
          fixture.z + fixture.d * 0.5 <= DRAFTWORK_CAFETERIA_BOUNDS.maxZ,
        `fixture ${fixture.id} escapes cafeteria bounds`,
      );

      for (const other of existingFurniture) {
        assert.equal(
          rectsOverlap(fixture, other, 0.1),
          false,
          `fixture ${fixture.id} overlaps existing furniture ${other.id}`,
        );
      }

      for (const stair of existingStairs) {
        assert.equal(
          rectsOverlap(
            fixture,
            {
              x: (stair.minX + stair.maxX) * 0.5,
              z: (stair.minZ + stair.maxZ) * 0.5,
              w: stair.maxX - stair.minX,
              d: stair.maxZ - stair.minZ,
            },
            0.2,
          ),
          false,
          `fixture ${fixture.id} overlaps stair ${stair.id}`,
        );
      }

      for (const pRoom of perimeterRoomsFloor0) {
        assert.equal(
          rectsOverlap(
            fixture,
            {
              x: (pRoom.minX + pRoom.maxX) * 0.5,
              z: (pRoom.minZ + pRoom.maxZ) * 0.5,
              w: pRoom.maxX - pRoom.minX,
              d: pRoom.maxZ - pRoom.minZ,
            },
            0.2,
          ),
          false,
          `fixture ${fixture.id} overlaps perimeter room ${pRoom.id}`,
        );
      }
    }

    // Elevator shaft clearance
    const elevatorShaft = { x: 21.4, z: 0, w: 4.4, d: 4.4 };
    assert.equal(
      rectsOverlap(
        {
          x: (DRAFTWORK_CAFETERIA_BOUNDS.minX + DRAFTWORK_CAFETERIA_BOUNDS.maxX) * 0.5,
          z: (DRAFTWORK_CAFETERIA_BOUNDS.minZ + DRAFTWORK_CAFETERIA_BOUNDS.maxZ) * 0.5,
          w: DRAFTWORK_CAFETERIA_BOUNDS.maxX - DRAFTWORK_CAFETERIA_BOUNDS.minX,
          d: DRAFTWORK_CAFETERIA_BOUNDS.maxZ - DRAFTWORK_CAFETERIA_BOUNDS.minZ,
        },
        elevatorShaft,
        1.0,
      ),
      false,
    );
  });

  it('places entrance and spawn inside cafeteria bounds clear of all furniture colliders', () => {
    for (const [name, pose] of [
      ['entrance', DRAFTWORK_CAFETERIA_ENTRANCE_LOCAL],
      ['spawn', DRAFTWORK_CAFETERIA_SPAWN_LOCAL],
    ] as const) {
      assert.equal(pose.y, 0, `${name} must be grounded on floor 0`);
      assert.equal(
        isInsideDraftworkCafeteriaLocal(pose.x, pose.y, pose.z),
        true,
        `${name} must lie inside cafeteria bounds`,
      );
      for (const f of DRAFTWORK_CAFETERIA_FURNITURE) {
        assert.equal(
          rectsOverlap({ x: pose.x, z: pose.z, w: 0.7, d: 0.7 }, f, 0.15),
          false,
          `${name} collides with ${f.id}`,
        );
      }
    }

    for (const table of DRAFTWORK_CAFETERIA_TABLES) {
      assert.equal(
        isInsideDraftworkCafeteriaLocal(
          table.gatherPoseLocal.x,
          table.gatherPoseLocal.y,
          table.gatherPoseLocal.z,
        ),
        true,
      );
      assert.equal(getCafeteriaTableById(table.id)?.id, table.id);
      assert.equal(getCafeteriaInteractableSpec(table.interactableId)?.role, 'table');
    }
    assert.equal(DRAFTWORK_CAFETERIA_INTERACTABLES.length, 6);
  });

  it('resolves world coordinates, location identity, and social registry membership canonically', () => {
    const commons = getMegabuildingSpec('commons');
    assert.ok(commons);

    const spawnWorld = getDraftworkCafeteriaSpawnWorld(commons.worldCenterX, commons.worldCenterZ);
    const centerWorld = getDraftworkCafeteriaWorldCoords(commons.worldCenterX, commons.worldCenterZ);
    assert.equal(spawnWorld.y, 0);
    assert.equal(centerWorld.y, 0);

    const located = locatePlayerInWorld(spawnWorld.x, spawnWorld.y, spawnWorld.z);
    assert.equal(located.districtId, 'commons');
    assert.equal(located.insideBuilding, true);
    assert.equal(located.roomId, DRAFTWORK_CAFETERIA_ID);

    const resolved = resolvePhysicalWorldLocation({
      districtId: located.districtId,
      insideBuilding: located.insideBuilding,
      roomId: located.roomId,
      buildingId: located.buildingId,
      floorIndex: located.floorIndex,
      playerY: spawnWorld.y,
    });
    assert.equal(resolved.locationId, DRAFTWORK_CAFETERIA_ID);
    assert.equal(resolved.districtId, 'commons');
    assert.equal(resolved.buildingId, 'bldg-commons');
    assert.equal(resolved.locationKind, 'atrium');

    const label = formatParticipantLocationLabel({
      districtId: 'commons',
      roomId: DRAFTWORK_CAFETERIA_ID,
      locationKind: 'atrium',
      buildingId: 'bldg-commons',
    });
    assert.equal(label, 'Draftwork Cafeteria · Commons Hall');

    const target = resolveParticipantLocationTarget({
      districtId: 'commons',
      roomId: DRAFTWORK_CAFETERIA_ID,
      locationKind: 'atrium',
      buildingId: 'bldg-commons',
    });
    assert.equal(target.ok, true);
    if (target.ok) {
      assert.equal(target.locationId, DRAFTWORK_CAFETERIA_ID);
      assert.equal(target.districtId, 'commons');
      assert.equal(target.label, 'Draftwork Cafeteria · Commons Hall');
    }

    const socialLoc = getSocialLocationById(DRAFTWORK_CAFETERIA_ID);
    assert.ok(socialLoc, 'expected Draftwork Cafeteria in WORLD_SOCIAL_LOCATIONS');
    assert.equal(socialLoc.roomScope, DRAFTWORK_CAFETERIA_ROOM_SCOPE);
    assert.equal(socialLoc.interactionType, 'social');
    assert.equal(socialLoc.visibility, 'public');
    assert.equal(socialLoc.coordinates.x, centerWorld.x);
    assert.equal(socialLoc.coordinates.z, centerWorld.z);
    assert.equal(socialLoc.spawn.position.x, spawnWorld.x);
    assert.equal(socialLoc.spawn.position.z, spawnWorld.z);
    assert.equal(socialLoc.spawn.yawRad, spawnWorld.yaw);

    assert.ok(WORLD_SOCIAL_LOCATIONS.some((l) => l.id === DRAFTWORK_CAFETERIA_ID));
    const validation = validateWorldSocialLocationRegistry();
    assert.equal(validation.valid, true, validation.errors.join('\n'));
  });

  it('sorts nearby participants by proximity and excludes self and away-from-World peers', () => {
    const selfPos = { x: -308, y: 0, z: 317 };
    const peers: RemoteParticipant[] = [
      makeParticipant({ userId: 'self', displayName: 'Me', x: -308, y: 0, z: 317 }),
      makeParticipant({ userId: 'far-same', displayName: 'Far Same', x: -240, y: 0, z: 317 }),
      makeParticipant({ userId: 'near-2', displayName: 'Near Two', x: -318, y: 0, z: 317 }),
      makeParticipant({ userId: 'near-1', displayName: 'Near One', x: -311, y: 0, z: 317 }),
      makeParticipant({
        userId: 'other-room',
        displayName: 'Other Room',
        roomScope: 'public:the-academy',
        x: -309,
        y: 0,
        z: 317,
      }),
      makeParticipant({
        userId: 'left-world',
        displayName: 'Left World',
        inWorld: false,
        x: -308.5,
        y: 0,
        z: 317,
      }),
    ];

    const sorted = sortParticipantsByProximity(
      peers,
      'self',
      selfPos,
      DRAFTWORK_CAFETERIA_ROOM_SCOPE,
      28,
    );

    assert.deepEqual(
      sorted.map((s) => s.participant.userId),
      ['near-1', 'near-2', 'far-same', 'other-room', 'left-world', 'self'],
    );
    assert.equal(sorted[0].isNearby, true);
    assert.equal(sorted[0].distanceM, 3);
    assert.equal(sorted[1].isNearby, true);
    assert.equal(sorted[1].distanceM, 10);
    assert.equal(sorted[2].isNearby, false);
    assert.equal(sorted[3].isNearby, false);
    assert.equal(sorted[4].isNearby, false);
    assert.equal(sorted[4].distanceM, null);
    assert.equal(sorted[5].isNearby, false);
  });
});
