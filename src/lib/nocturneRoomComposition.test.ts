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
import {
  getBuildingEntranceCorridorBounds,
  intersectsLocalXZBounds,
} from './worldGeometryManifest';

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

test('all generated room pinboards are mounted flush to real walls and stay clear of entrance portals', () => {
  let boardCount = 0;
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
      doorWidthM: spec.doorWidthM,
    });
    const corridor = getBuildingEntranceCorridorBounds({
      widthM: spec.widthM,
      depthM: spec.depthM,
      atriumWidthM: spec.atriumWidthM,
      atriumDepthM: spec.atriumDepthM,
      doorWidthM: spec.doorWidthM,
      entranceSide: spec.entranceSide,
    });

    for (const comp of comps) {
      const board = comp.secondaryProps.find((prop) => prop.kind === 'wall-pinboard');
      if (!board) continue;
      boardCount += 1;
      const room = NOCTURNE_ENDPOINT_ROOMS.find((entry) => entry.roomId === comp.roomId)!;
      const bounds = computeRoomBoundsInBuilding(
        room,
        spec.widthM,
        spec.depthM,
        spec.atriumWidthM,
        spec.atriumDepthM,
        spec.wallThicknessM,
      );
      const wall = bounds.westWall;
      assert.ok(wall, `${comp.roomId} board has no physical wall anchor`);

      // The generated timber backplate is 0.08m deep; its rear face must sit
      // 12mm off the wall, not 0.6-2.0m inside the room.
      assert.ok(
        Math.abs((board.x - 0.04) - (wall!.innerFaceX + 0.012)) < 1e-6,
        `${comp.roomId} board rear face is not flush with its wall surface`,
      );
      assert.ok(
        board.z - board.w * 0.5 >= wall!.segmentMinZ + 0.4 - 1e-6 &&
        board.z + board.w * 0.5 <= wall!.segmentMaxZ - 0.4 + 1e-6,
        `${comp.roomId} board extends beyond its supporting wall segment`,
      );
      const boardFootprint = {
        minX: board.x - 0.07,
        maxX: board.x + 0.07,
        minZ: board.z - board.w * 0.5,
        maxZ: board.z + board.w * 0.5,
      };
      // The facade corridor is a ground-floor route; upper-floor boards can
      // occupy the same X/Z projection without obstructing the public door.
      if (room.floorIndex === 0) {
        assert.equal(
          intersectsLocalXZBounds(boardFootprint, corridor),
          false,
          `${comp.roomId} board overlaps the main entrance approach`,
        );
      }
      const roomWidth = bounds.maxX - bounds.minX;
      const roomDepth = bounds.maxZ - bounds.minZ;
      const roomCenterX = (bounds.minX + bounds.maxX) * 0.5;
      const northBand = bounds.doorFacing === 'south';
      const roomDoorWidth = Math.min(5.2, Math.max(3.4, roomWidth * 0.44));
      const roomDoorFrontZ = northBand ? bounds.maxZ - 0.25 : bounds.minZ + 0.25;
      const approachDepth = Math.min(5.0, Math.max(3.0, roomDepth * 0.38));
      const roomDoorApproach = {
        minX: roomCenterX - roomDoorWidth * 0.5 - 0.45,
        maxX: roomCenterX + roomDoorWidth * 0.5 + 0.45,
        minZ: northBand ? roomDoorFrontZ - approachDepth : roomDoorFrontZ - 0.3,
        maxZ: northBand ? roomDoorFrontZ + 0.3 : roomDoorFrontZ + approachDepth,
      };
      assert.equal(
        intersectsLocalXZBounds(boardFootprint, roomDoorApproach),
        false,
        `${comp.roomId} board blocks its own room doorway approach`,
      );
      assert.ok(board.y - board.h * 0.5 > comp.dimensions.floorY + 0.4);
      assert.ok(board.y + board.h * 0.5 < comp.ceilingDetails.elevationY - 0.3);
    }
  }
  assert.ok(boardCount > 40, `expected a real board in most rooms, got ${boardCount}`);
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
      doorWidthM: spec.doorWidthM,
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
