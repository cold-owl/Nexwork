import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAtlasToBuildingPath,
  buildReturnToAtlasPath,
  buildReturnToBuildingPath,
  buildRoomEntryPath,
  canTransitionAtlasState,
  clampAtlasOrbit,
  findAtlasBuildingById,
  getAtlasBuilding,
  getAtlasBuildings,
  getBuildingExteriorPose,
  getCityAtlasDefaultPose,
  isAtlasCameraOwned,
  isBuildingHudState,
  isCityOverviewState,
  resolveAtlasRoomForRoute,
  type AtlasCameraState,
} from './nocturneAtlas';
import { sampleSplinePolyline } from './nocturneChoreography';
import { MASTERPLAN_DISTRICTS } from './nocturneMasterplan';

test('exposes all 9 real districts with real floors, rooms, and zero orphan destinations', () => {
  const buildings = getAtlasBuildings();
  assert.equal(buildings.length, MASTERPLAN_DISTRICTS.length);
  assert.equal(buildings.length, 9);

  for (const b of buildings) {
    assert.ok(b.floors.length >= 2, `${b.districtId} must have real multi-floor metadata`);
    assert.ok(b.totalRooms >= 1, `${b.districtId} must expose at least one real room`);
    assert.ok(b.primaryFunction.trim().length > 0, `${b.districtId} must expose a purpose`);
    assert.ok(b.description.trim().length > 0, `${b.districtId} must expose a description`);
    assert.ok(
      b.floors.some((f) => f.rooms.some((r) => r.roomId === b.mainEntranceRoomId)),
      `${b.districtId} mainEntranceRoomId must resolve to an actual room`,
    );
    for (const f of b.floors) {
      assert.ok(Number.isFinite(f.elevationY));
      for (const r of f.rooms) {
        assert.ok(r.name.length > 0);
        assert.ok(r.route.startsWith('/'));
      }
    }
  }
});

test('enforces explicit state machine transitions and controller ownership flags', () => {
  assert.equal(canTransitionAtlasState('CITY_ATLAS', 'BUILDING_HOVER'), true);
  assert.equal(canTransitionAtlasState('CITY_ATLAS', 'BUILDING_APPROACH'), true);
  assert.equal(canTransitionAtlasState('BUILDING_APPROACH', 'BUILDING_OVERVIEW'), true);
  assert.equal(canTransitionAtlasState('BUILDING_OVERVIEW', 'FLOOR_SELECTION'), true);
  assert.equal(canTransitionAtlasState('FLOOR_SELECTION', 'ROOM_SELECTION'), true);
  assert.equal(canTransitionAtlasState('ROOM_SELECTION', 'ROOM_ENTRY'), true);
  assert.equal(canTransitionAtlasState('ROOM_ENTRY', 'FIRST_PERSON_INTERIOR'), true);
  assert.equal(canTransitionAtlasState('FIRST_PERSON_INTERIOR', 'RETURN_TO_BUILDING'), true);
  assert.equal(canTransitionAtlasState('FIRST_PERSON_INTERIOR', 'RETURN_TO_ATLAS'), true);
  assert.equal(canTransitionAtlasState('RETURN_TO_ATLAS', 'CITY_ATLAS'), true);

  // Invalid direct teleport from hover to floor selection without approaching
  assert.equal(canTransitionAtlasState('BUILDING_HOVER', 'FLOOR_SELECTION'), false);

  const states: AtlasCameraState[] = [
    'CITY_ATLAS',
    'BUILDING_HOVER',
    'BUILDING_SELECTED',
    'BUILDING_APPROACH',
    'BUILDING_OVERVIEW',
    'FLOOR_SELECTION',
    'ROOM_SELECTION',
    'ROOM_ENTRY',
    'FIRST_PERSON_INTERIOR',
    'RETURN_TO_BUILDING',
    'RETURN_TO_ATLAS',
  ];
  for (const s of states) {
    assert.equal(isAtlasCameraOwned(s), s !== 'FIRST_PERSON_INTERIOR');
  }
  assert.equal(isCityOverviewState('CITY_ATLAS'), true);
  assert.equal(isCityOverviewState('BUILDING_OVERVIEW'), false);
  assert.equal(isBuildingHudState('BUILDING_OVERVIEW'), true);
  assert.equal(isBuildingHudState('FLOOR_SELECTION'), true);
  assert.equal(isBuildingHudState('ROOM_SELECTION'), true);
  assert.equal(isBuildingHudState('CITY_ATLAS'), false);
});

test('city atlas default overview frames high above the city and clamps orbit cleanly', () => {
  const desk = getCityAtlasDefaultPose({ isMobile: false });
  const mob = getCityAtlasDefaultPose({ isMobile: true });
  assert.ok(desk.position.y > 400);
  assert.ok(mob.position.y > desk.position.y);

  const clamped = clampAtlasOrbit({
    target: { x: 99999, y: -50, z: -99999 },
    radius: 5000,
    theta: 0.4,
    phi: 0.02,
  });
  assert.ok(clamped.radius <= 1480);
  assert.ok(clamped.phi >= 0.34);
  assert.ok(clamped.target.y >= 0);
  assert.ok(Math.abs(clamped.target.x) < 2000);
});

test('builds continuous descent, physical doorway entry, return-to-building, and return-to-atlas trajectories for all 9 districts', () => {
  const atlasPose = getCityAtlasDefaultPose();

  for (const d of MASTERPLAN_DISTRICTS) {
    const b = getAtlasBuilding(d.id);
    const exterior = getBuildingExteriorPose(d.id);
    assert.ok(Number.isFinite(exterior.position.x) && Number.isFinite(exterior.position.y));

    // Approach stays elevated well above ground throughout descent
    const approach = buildAtlasToBuildingPath(d.id, atlasPose.position, atlasPose.target);
    assert.equal(approach.targetStateAfter, 'BUILDING_OVERVIEW');
    for (let i = 0; i <= 10; i++) {
      const p = sampleSplinePolyline(approach.positions, i / 10);
      assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z));
      assert.ok(p.y > 10, `${d.id} approach dipped too low at t=${i / 10}: y=${p.y}`);
    }

    // Room entry reaches real interior room at valid human-scale floor elevation
    const entry = buildRoomEntryPath(d.id, b.mainEntranceRoomId, exterior.position, exterior.target);
    assert.equal(entry.targetStateAfter, 'FIRST_PERSON_INTERIOR');
    assert.ok(entry.arrivalPlayerState);
    assert.ok(entry.arrivalPlayerState.y >= 0);

    // Return to building & return to atlas stay continuous & finite
    const retBldg = buildReturnToBuildingPath(
      d.id,
      { x: entry.arrivalPlayerState.x, y: entry.arrivalPlayerState.y + 1.72, z: entry.arrivalPlayerState.z },
      b.worldCenter,
    );
    assert.equal(retBldg.targetStateAfter, 'BUILDING_OVERVIEW');

    const retAtlas = buildReturnToAtlasPath(d.id, exterior.position, exterior.target);
    assert.equal(retAtlas.targetStateAfter, 'CITY_ATLAS');
    const last = retAtlas.positions[retAtlas.positions.length - 1];
    assert.ok(last.y > 400);
  }
});

test('resolves deep links and gracefully rejects invalid building IDs', () => {
  assert.equal(findAtlasBuildingById('nonexistent-tower'), null);
  assert.equal(findAtlasBuildingById('exchange')?.districtId, 'exchange');
  assert.equal(findAtlasBuildingById('bldg-the-academy')?.districtId, 'the-academy');

  const wallet = resolveAtlasRoomForRoute('/wallet');
  assert.ok(wallet);
  assert.equal(wallet.building.districtId, 'exchange');

  const academyLabs = resolveAtlasRoomForRoute('/academy/labs');
  assert.ok(academyLabs);
  assert.equal(academyLabs.building.districtId, 'the-academy');
});
