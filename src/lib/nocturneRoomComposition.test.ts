import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DISTRICT_ARCHITECTURAL_IDENTITIES,
  buildBuildingRoomCompositions,
} from './nocturneRoomComposition';
import { MEGABUILDING_SPECS } from './nocturneBuildingSpecs';
import {
  NOCTURNE_ENDPOINT_ROOMS,
  computeRoomBoundsInBuilding,
} from './nocturneEndpointRegistry';

test('Every floor has zero duplicate normalized slot keys across all 9 districts', () => {
  const seen = new Set<string>();
  for (const r of NOCTURNE_ENDPOINT_ROOMS) {
    const key = `${r.districtId}:L${r.floorIndex}:(${r.slot.col}/${r.slot.totalCols},${r.slot.row}/${r.slot.totalRows})`;
    assert.equal(seen.has(key), false, `Duplicate normalized slot detected: ${key} (${r.roomId})`);
    seen.add(key);
  }
});

test('computeRoomBoundsInBuilding respects normalized slot metadata regardless of declaration order', () => {
  const pd = MEGABUILDING_SPECS.find((b) => b.districtId === 'project-district')!;
  const l0 = NOCTURNE_ENDPOINT_ROOMS.filter(
    (r) => r.districtId === 'project-district' && r.floorIndex === 0,
  );
  const b0 = computeRoomBoundsInBuilding(l0[0], pd.widthM, pd.depthM, pd.atriumWidthM, pd.atriumDepthM, pd.wallThicknessM);
  const b1 = computeRoomBoundsInBuilding(l0[1], pd.widthM, pd.depthM, pd.atriumWidthM, pd.atriumDepthM, pd.wallThicknessM);
  const b2 = computeRoomBoundsInBuilding(l0[2], pd.widthM, pd.depthM, pd.atriumWidthM, pd.atriumDepthM, pd.wallThicknessM);
  // col 0 must lie strictly west (left) of col 1 on the North band
  assert.ok(b0.centerX < b1.centerX);
  assert.equal(b0.doorFacing, 'south');
  assert.equal(b1.doorFacing, 'south');
  assert.equal(b2.doorFacing, 'north');
});

test('Every one of the 9 districts defines a distinct architectural identity', () => {
  const ids = Object.keys(DISTRICT_ARCHITECTURAL_IDENTITIES);
  assert.equal(ids.length, 9);
  const bezels = new Set(Object.values(DISTRICT_ARCHITECTURAL_IDENTITIES).map((d) => d.bezelStyle));
  assert.equal(bezels.size, 9);
  const characters = new Set(Object.values(DISTRICT_ARCHITECTURAL_IDENTITIES).map((d) => d.architecturalCharacter));
  assert.equal(characters.size, 9);
});

test('All 79 registered rooms have rich architectural compositions, HUD mounts, clearances, and camera poses', () => {
  let totalRooms = 0;
  for (const spec of MEGABUILDING_SPECS) {
    const comps = buildBuildingRoomCompositions({
      districtId: spec.districtId,
      widthM: spec.widthM,
      depthM: spec.depthM,
      atriumWidthM: spec.atriumWidthM,
      atriumDepthM: spec.atriumDepthM,
      wallThicknessM: spec.wallThicknessM,
      floorHeightM: spec.floors[1]?.elevationY ?? 5.2,
      entranceSide: spec.entranceSide,
    });
    assert.ok(comps.length >= 3, `${spec.districtId} should have >= 3 rooms`);
    for (const c of comps) {
      totalRooms += 1;
      // No room should be an empty box with only 1 generic desk!
      assert.ok(
        c.furniture.length >= 2,
        `${c.roomId} must contain at least 2 coordinated furnishings (got ${c.furniture.length})`,
      );
      assert.ok(c.hudMount.widthM >= 3.5 && c.hudMount.heightM >= 2.0, `${c.roomId} invalid HUD size`);
      assert.equal(c.walkingClearance.entranceAxisClear, true, `${c.roomId} blocked entrance axis`);
      assert.ok(c.walkingClearance.minAisleWidthM >= 1.6, `${c.roomId} aisle too narrow`);
      assert.ok(Number.isFinite(c.cameraPose.camLocal.x) && Number.isFinite(c.cameraPose.camLocal.z));
      assert.ok(c.focalPoint.length > 10);
      if (c.roomId === 'pd-discovery-gallery') {
        assert.equal(c.hudMount.usesLivePortalFrame, true);
        assert.equal(c.hudMount.widthM, 6.6);
        assert.equal(c.hudMount.heightM, 3.2);
      } else {
        assert.equal(c.hudMount.usesLivePortalFrame, false);
      }
    }
  }
  assert.equal(totalRooms, NOCTURNE_ENDPOINT_ROOMS.length);
});
