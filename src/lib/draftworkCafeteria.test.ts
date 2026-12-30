import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  MASTERPLAN_DISTRICTS,
} from './nocturneMasterplan.ts';
import {
  MEGABUILDING_SPECS,
  buildMasterPhysicsWorld,
  getMegabuildingSpec,
  locatePlayerInWorld,
} from './nocturneBuildingSpecs.ts';
import { PLAYER_RADIUS_M } from './nocturnePhysics.ts';
import {
  DRAFTWORK_CAFETERIA_BOUNDS,
  DRAFTWORK_CAFETERIA_CENTER_LOCAL,
  DRAFTWORK_CAFETERIA_DISPLAY_NAME,
  DRAFTWORK_CAFETERIA_DISTRICT_ID,
  DRAFTWORK_CAFETERIA_ENTRANCE_LOCAL,
  DRAFTWORK_CAFETERIA_FURNITURE,
  DRAFTWORK_CAFETERIA_ID,
  DRAFTWORK_CAFETERIA_INTERACTABLES,
  DRAFTWORK_CAFETERIA_ROOM_SCOPE,
  DRAFTWORK_CAFETERIA_SPAWN_LOCAL,
  DRAFTWORK_CAFETERIA_TABLES,
  cafeteriaLocalToWorld,
  computeYawTowardTarget,
  getCafeteriaInteractableSpec,
  getCafeteriaTableById,
  getDraftworkCafeteriaSpawnWorld,
  getDraftworkCafeteriaTableGatherPoseWorld,
  getDraftworkCafeteriaWorldCoords,
  isInsideDraftworkCafeteriaLocal,
  sortParticipantsByProximity,
  yawToForwardXZ,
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

  it('keeps the espresso action truthful until an ordering workflow exists', () => {
    const espresso = getCafeteriaInteractableSpec('commons:cafeteria:int:espresso');
    assert.ok(espresso);
    assert.equal(espresso.actionLabel, 'Chat at espresso bar');
    assert.doesNotMatch(espresso.actionLabel, /\\b(order|buy|purchase|checkout)\\b/i);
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

  it('uses canonical Y-up yaw-to-forward semantics and faces every gathering, entrance, and spawn pose toward its target', () => {
    // Canonical right-handed Y-up convention: 0 = +Z (South), +PI/2 = +X (East), PI = -Z (North), -PI/2 = -X (West)
    const south = yawToForwardXZ(0);
    assert.ok(Math.abs(south.x) < 1e-6 && Math.abs(south.z - 1) < 1e-6);
    const east = yawToForwardXZ(Math.PI * 0.5);
    assert.ok(Math.abs(east.x - 1) < 1e-6 && Math.abs(east.z) < 1e-6);
    const north = yawToForwardXZ(Math.PI);
    assert.ok(Math.abs(north.x) < 1e-6 && Math.abs(north.z + 1) < 1e-6);
    const west = yawToForwardXZ(-Math.PI * 0.5);
    assert.ok(Math.abs(west.x + 1) < 1e-6 && Math.abs(west.z) < 1e-6);

    // Every table gathering pose faces its own table center directly (dot > 0.999)
    for (const tableSpec of DRAFTWORK_CAFETERIA_TABLES) {
      const gp = tableSpec.gatherPoseLocal;
      const toTableX = tableSpec.table.x - gp.x;
      const toTableZ = tableSpec.table.z - gp.z;
      const dist = Math.hypot(toTableX, toTableZ);
      assert.ok(dist > 0.5, `${tableSpec.id} gather pose is too close to table center`);

      const fwd = yawToForwardXZ(gp.yaw);
      const dot = (fwd.x * toTableX + fwd.z * toTableZ) / dist;
      assert.ok(
        dot > 0.999,
        `${tableSpec.id} gather pose yaw=${gp.yaw} does not face table center (dot=${dot.toFixed(4)})`,
      );
      assert.ok(
        Math.abs(gp.yaw - computeYawTowardTarget(gp.x, gp.z, tableSpec.table.x, tableSpec.table.z)) < 1e-6,
      );
    }

    // Entrance and spawn both face West (-X) toward the cafeteria interior center
    for (const [label, pose] of [
      ['entrance', DRAFTWORK_CAFETERIA_ENTRANCE_LOCAL],
      ['spawn', DRAFTWORK_CAFETERIA_SPAWN_LOCAL],
    ] as const) {
      const fwd = yawToForwardXZ(pose.yaw);
      const dx = DRAFTWORK_CAFETERIA_CENTER_LOCAL.x - pose.x;
      const dz = DRAFTWORK_CAFETERIA_CENTER_LOCAL.z - pose.z;
      const dot = (fwd.x * dx + fwd.z * dz) / Math.hypot(dx, dz);
      assert.ok(dot > 0.95, `${label} pose does not face cafeteria interior (dot=${dot.toFixed(4)})`);
    }
  });

  it('guarantees zero furniture overlap, clean seat separation, capsule clearance, and consistent world transforms', () => {
    const commons = getMegabuildingSpec('commons');
    const { physicsWorld } = buildMasterPhysicsWorld();

    // No two cafeteria fixtures overlap each other
    for (let i = 0; i < DRAFTWORK_CAFETERIA_FURNITURE.length; i++) {
      for (let j = i + 1; j < DRAFTWORK_CAFETERIA_FURNITURE.length; j++) {
        assert.equal(
          rectsOverlap(DRAFTWORK_CAFETERIA_FURNITURE[i], DRAFTWORK_CAFETERIA_FURNITURE[j], 0.05),
          false,
          `fixtures ${DRAFTWORK_CAFETERIA_FURNITURE[i].id} and ${DRAFTWORK_CAFETERIA_FURNITURE[j].id} overlap`,
        );
      }
    }

    // Every table's seats are separated from the table and from each other
    for (const tableSpec of DRAFTWORK_CAFETERIA_TABLES) {
      for (const seat of tableSpec.seats) {
        assert.equal(
          rectsOverlap(tableSpec.table, seat, 0.05),
          false,
          `seat ${seat.id} overlaps table ${tableSpec.id}`,
        );
      }
      for (let i = 0; i < tableSpec.seats.length; i++) {
        for (let j = i + 1; j < tableSpec.seats.length; j++) {
          assert.equal(
            rectsOverlap(tableSpec.seats[i], tableSpec.seats[j], 0.2),
            false,
            `seats ${tableSpec.seats[i].id} and ${tableSpec.seats[j].id} lack separation`,
          );
        }
      }

      // Gathering pose never intersects any furniture collider at PLAYER_RADIUS_M
      const gp = tableSpec.gatherPoseLocal;
      assert.ok(gp.x - PLAYER_RADIUS_M >= DRAFTWORK_CAFETERIA_BOUNDS.minX - 1e-6);
      assert.ok(gp.x + PLAYER_RADIUS_M <= DRAFTWORK_CAFETERIA_BOUNDS.maxX + 1e-6);
      assert.ok(gp.z - PLAYER_RADIUS_M >= DRAFTWORK_CAFETERIA_BOUNDS.minZ - 1e-6);
      assert.ok(gp.z + PLAYER_RADIUS_M <= DRAFTWORK_CAFETERIA_BOUNDS.maxZ + 1e-6);

      const gWorld = getDraftworkCafeteriaTableGatherPoseWorld(
        tableSpec,
        commons.worldCenterX,
        commons.worldCenterZ,
      );
      const viaHelper = cafeteriaLocalToWorld(commons.worldCenterX, commons.worldCenterZ, gp);
      assert.equal(gWorld.x, viaHelper.x);
      assert.equal(gWorld.y, viaHelper.y);
      assert.equal(gWorld.z, viaHelper.z);
      assert.equal(gWorld.yaw, gp.yaw);

      // Verify transformed world gather pose stays clear of every physics collider
      for (const col of physicsWorld.colliders) {
        if (col.category === 'floor' || col.category === 'ceiling') continue;
        if (col.maxY <= 0.2 || col.minY >= 1.65) continue;
        const cx = Math.max(col.minX, Math.min(gWorld.x, col.maxX));
        const cz = Math.max(col.minZ, Math.min(gWorld.z, col.maxZ));
        assert.ok(
          Math.hypot(gWorld.x - cx, gWorld.z - cz) >= PLAYER_RADIUS_M,
          `gather pose for ${tableSpec.id} intersects collider ${col.id}`,
        );
      }

      // Verify table physics collider matches transformed local coordinates
      const tCol = physicsWorld.colliders.find((c) => c.id === tableSpec.table.id);
      assert.ok(tCol, `missing physics collider for ${tableSpec.table.id}`);
      const tWorld = cafeteriaLocalToWorld(commons.worldCenterX, commons.worldCenterZ, {
        x: tableSpec.table.x,
        y: 0,
        z: tableSpec.table.z,
      });
      assert.ok(Math.abs((tCol.minX + tCol.maxX) * 0.5 - tWorld.x) < 1e-6);
      assert.ok(Math.abs((tCol.minZ + tCol.maxZ) * 0.5 - tWorld.z) < 1e-6);
    }
  });
});
