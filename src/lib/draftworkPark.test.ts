import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { MASTERPLAN_DISTRICTS } from './nocturneMasterplan.ts';
import {
  MEGABUILDING_SPECS,
  buildMasterPhysicsWorld,
  getMegabuildingSpec,
  locatePlayerInWorld,
} from './nocturneBuildingSpecs.ts';
import {
  DRAFTWORK_PARK_BENCHES,
  DRAFTWORK_PARK_BOUNDS_LOCAL,
  DRAFTWORK_PARK_DISPLAY_NAME,
  DRAFTWORK_PARK_DISTRICT_ID,
  DRAFTWORK_PARK_FURNITURE,
  DRAFTWORK_PARK_ID,
  DRAFTWORK_PARK_INTERACTABLES,
  DRAFTWORK_PARK_LANTERNS,
  DRAFTWORK_PARK_PLANTERS,
  DRAFTWORK_PARK_ROOM_SCOPE,
  DRAFTWORK_PARK_SPAWN_LOCAL,
  DRAFTWORK_PARK_TABLES,
  EXISTING_COMMONS_PLAZA_FEATURES,
  computeParkAmbientMotion,
  getDraftworkParkSpawnWorld,
  getDraftworkParkWorldCoords,
  getParkInteractableSpec,
  isInsideDraftworkParkLocal,
  parkPlazaLocalToWorld,
} from './draftworkPark.ts';
import {
  getSocialLocationById,
  validateWorldSocialLocationRegistry,
} from './worldSocialLocationRegistry.ts';
import {
  formatParticipantLocationLabel,
  resolveParticipantLocationTarget,
  resolvePhysicalWorldLocation,
} from './worldLocationIdentity.ts';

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

describe('draftworkPark', () => {
  it('reuses the existing Commons district and plaza:commons identity without adding a new district', () => {
    assert.equal(MASTERPLAN_DISTRICTS.length, 9);
    assert.equal(MEGABUILDING_SPECS.length, 9);
    assert.equal(DRAFTWORK_PARK_ID, 'plaza:commons');
    assert.equal(DRAFTWORK_PARK_DISTRICT_ID, 'commons');
    assert.equal(DRAFTWORK_PARK_ROOM_SCOPE, 'public:commons');
    assert.equal(DRAFTWORK_PARK_BENCHES.length, 6);
    assert.equal(DRAFTWORK_PARK_TABLES.length, 2);
    assert.equal(DRAFTWORK_PARK_PLANTERS.length, 4);
    assert.equal(DRAFTWORK_PARK_LANTERNS.length, 6);
  });

  it('places all benches, tables, planters, lanterns, and wayfinder clear of reflecting pools and existing plaza features', () => {
    for (let i = 0; i < DRAFTWORK_PARK_FURNITURE.length; i++) {
      const f = DRAFTWORK_PARK_FURNITURE[i];
      const fRect = { x: f.plazaX, z: f.plazaZ, w: f.w, d: f.d };
      assert.ok(
        f.plazaX - f.w * 0.5 >= DRAFTWORK_PARK_BOUNDS_LOCAL.minX &&
          f.plazaX + f.w * 0.5 <= DRAFTWORK_PARK_BOUNDS_LOCAL.maxX &&
          f.plazaZ - f.d * 0.5 >= DRAFTWORK_PARK_BOUNDS_LOCAL.minZ &&
          f.plazaZ + f.d * 0.5 <= DRAFTWORK_PARK_BOUNDS_LOCAL.maxZ,
        `park fixture ${f.id} escapes park bounds`,
      );

      for (const pool of EXISTING_COMMONS_PLAZA_FEATURES.pools) {
        assert.equal(
          rectsOverlap(fRect, pool, 0.25),
          false,
          `park fixture ${f.id} overlaps reflecting pool ${pool.id}`,
        );
      }

      for (const planter of EXISTING_COMMONS_PLAZA_FEATURES.planters) {
        assert.equal(
          rectsOverlap(fRect, planter, 0.2),
          false,
          `park fixture ${f.id} overlaps existing planter`,
        );
      }

      for (const bench of EXISTING_COMMONS_PLAZA_FEATURES.existingBenches) {
        assert.equal(
          rectsOverlap(fRect, bench, 0.2),
          false,
          `park fixture ${f.id} overlaps existing plaza bench`,
        );
      }

      for (let j = i + 1; j < DRAFTWORK_PARK_FURNITURE.length; j++) {
        const g = DRAFTWORK_PARK_FURNITURE[j];
        assert.equal(
          rectsOverlap(fRect, { x: g.plazaX, z: g.plazaZ, w: g.w, d: g.d }, 0.1),
          false,
          `park fixtures ${f.id} and ${g.id} overlap`,
        );
      }
    }
  });

  it('keeps park spawn and interactable gather poses grounded, inside bounds, and clear of colliders', () => {
    assert.equal(DRAFTWORK_PARK_SPAWN_LOCAL.y, 0);
    assert.equal(
      isInsideDraftworkParkLocal(DRAFTWORK_PARK_SPAWN_LOCAL.plazaX, DRAFTWORK_PARK_SPAWN_LOCAL.plazaZ),
      true,
    );
    assert.equal(DRAFTWORK_PARK_SPAWN_LOCAL.yaw, -Math.PI * 0.5);

    for (const f of DRAFTWORK_PARK_FURNITURE) {
      assert.equal(
        rectsOverlap(
          { x: DRAFTWORK_PARK_SPAWN_LOCAL.plazaX, z: DRAFTWORK_PARK_SPAWN_LOCAL.plazaZ, w: 1.0, d: 1.0 },
          { x: f.plazaX, z: f.plazaZ, w: f.w, d: f.d },
          0.3,
        ),
        false,
        `spawn collides with ${f.id}`,
      );
    }

    assert.equal(DRAFTWORK_PARK_INTERACTABLES.length, 5);
    assert.equal(getParkInteractableSpec('commons:park:int:cafeteria-link')?.role, 'cafeteria-link');
    assert.equal(getParkInteractableSpec('commons:park:int:wayfinder')?.role, 'wayfinder');

    const facingFixtures: Record<string, string> = {
      'commons:park:int:pool-deck': 'commons:park:bench-pool-sw',
      'commons:park:int:north-grove': 'commons:park:table-north',
      'commons:park:int:south-grove': 'commons:park:table-south',
    };
    for (const pint of DRAFTWORK_PARK_INTERACTABLES) {
      if (!pint.gatherPoseLocal) continue;
      assert.equal(
        isInsideDraftworkParkLocal(pint.gatherPoseLocal.plazaX, pint.gatherPoseLocal.plazaZ),
        true,
        `gather pose for ${pint.id} is outside park bounds`,
      );
      const facingFixtureId = facingFixtures[pint.id];
      const fixture = DRAFTWORK_PARK_FURNITURE.find((item) => item.id === facingFixtureId);
      assert.ok(fixture, `missing facing fixture for ${pint.id}`);
      if (fixture) {
        // Plaza +Z maps to world +X, and plaza +X maps to world -Z.
        const desiredWorldX = fixture.plazaZ - pint.gatherPoseLocal.plazaZ;
        const desiredWorldZ = pint.gatherPoseLocal.plazaX - fixture.plazaX;
        const desiredLength = Math.hypot(desiredWorldX, desiredWorldZ);
        const forwardX = Math.sin(pint.gatherPoseLocal.yaw);
        const forwardZ = Math.cos(pint.gatherPoseLocal.yaw);
        const facingDot =
          (forwardX * desiredWorldX + forwardZ * desiredWorldZ) / Math.max(1e-6, desiredLength);
        assert.ok(
          facingDot > 0.99,
          `gather pose for ${pint.id} does not face ${facingFixtureId}`,
        );
      }
      for (const f of DRAFTWORK_PARK_FURNITURE) {
        assert.equal(
          rectsOverlap(
            { x: pint.gatherPoseLocal.plazaX, z: pint.gatherPoseLocal.plazaZ, w: 0.7, d: 0.7 },
            { x: f.plazaX, z: f.plazaZ, w: f.w, d: f.d },
            0.1,
          ),
          false,
          `gather pose for ${pint.id} overlaps ${f.id}`,
        );
      }
    }
  });

  it('registers Draftwork Park colliders and interactables in buildMasterPhysicsWorld', () => {
    const commons = getMegabuildingSpec('commons');
    assert.ok(commons);
    const { physicsWorld, interactables } = buildMasterPhysicsWorld();

    for (const f of DRAFTWORK_PARK_FURNITURE) {
      const col = physicsWorld.colliders.find((c) => c.id === f.id);
      assert.ok(col, `missing collider for ${f.id}`);
      const expected = parkPlazaLocalToWorld(commons.worldCenterX, commons.worldCenterZ, f.plazaX, f.plazaZ, f.baseY);
      assert.ok(Math.abs((col.minX + col.maxX) * 0.5 - expected.x) < 0.01);
      assert.ok(Math.abs((col.minZ + col.maxZ) * 0.5 - expected.z) < 0.01);
    }

    for (const pint of DRAFTWORK_PARK_INTERACTABLES) {
      const found = interactables.find((i) => i.id === pint.id);
      assert.ok(found, `missing interactable for ${pint.id}`);
      assert.equal(found.kind, 'social');
      assert.equal(found.districtId, 'commons');
    }
  });

  it('connects Draftwork Park to the social location registry and canonical location labels', () => {
    const commons = getMegabuildingSpec('commons');
    assert.ok(commons);
    const coords = getDraftworkParkWorldCoords(commons.worldCenterX, commons.worldCenterZ);
    const spawn = getDraftworkParkSpawnWorld(commons.worldCenterX, commons.worldCenterZ);

    const located = locatePlayerInWorld(spawn.x, spawn.y, spawn.z);
    assert.equal(located.districtId, 'commons');
    assert.equal(located.insideBuilding, false);
    assert.equal(located.nearPlaza, true);

    const resolved = resolvePhysicalWorldLocation({
      districtId: located.districtId,
      insideBuilding: located.insideBuilding,
      nearPlaza: located.nearPlaza,
      playerY: spawn.y,
    });
    assert.equal(resolved.locationId, DRAFTWORK_PARK_ID);
    assert.equal(resolved.locationKind, 'plaza');

    const label = formatParticipantLocationLabel({
      districtId: 'commons',
      roomId: DRAFTWORK_PARK_ID,
      locationKind: 'plaza',
    });
    assert.equal(label, 'Draftwork Park · Commons');

    const target = resolveParticipantLocationTarget({
      districtId: 'commons',
      roomId: DRAFTWORK_PARK_ID,
      locationKind: 'plaza',
    });
    assert.equal(target.ok, true);
    if (target.ok) {
      assert.equal(target.label, 'Draftwork Park · Commons');
      assert.equal(target.districtId, 'commons');
    }

    const socialLoc = getSocialLocationById(DRAFTWORK_PARK_ID);
    assert.ok(socialLoc);
    assert.equal(socialLoc.displayName, DRAFTWORK_PARK_DISPLAY_NAME);
    assert.equal(socialLoc.roomScope, DRAFTWORK_PARK_ROOM_SCOPE);
    assert.equal(socialLoc.interactionType, 'social');
    assert.equal(socialLoc.visibility, 'public');
    assert.equal(socialLoc.coordinates.x, coords.x);
    assert.equal(socialLoc.coordinates.z, coords.z);
    assert.equal(socialLoc.spawn.position.x, spawn.x);
    assert.equal(socialLoc.spawn.position.z, spawn.z);

    const validation = validateWorldSocialLocationRegistry();
    assert.equal(validation.valid, true, validation.errors.join('\n'));
  });

  it('computes bounded harmonic atmospheric animations and pauses cleanly at motionScale=0', () => {
    const paused = computeParkAmbientMotion(4.2, 0);
    assert.equal(paused.canopySwayX, 0);
    assert.equal(paused.canopySwayZ, 0);
    assert.equal(paused.canopyRotZ, 0);

    const t1 = computeParkAmbientMotion(1.0, 1);
    const t2 = computeParkAmbientMotion(2.5, 1);
    assert.notEqual(t1.poolRippleSouthScale, t2.poolRippleSouthScale);
    assert.notEqual(t1.lanternPulse, t2.lanternPulse);
    assert.ok(t1.poolRippleSouthScale >= 0.65 && t1.poolRippleSouthScale <= 3.2);
    assert.ok(t1.poolRippleNorthScale >= 0.65 && t1.poolRippleNorthScale <= 3.2);
    assert.ok(t1.lanternPulse >= 0.65 && t1.lanternPulse <= 1.05);
    assert.ok(Math.abs(t1.canopySwayX) <= 0.2);
  });
});
