import test from 'node:test';
import assert from 'node:assert/strict';
import { getAtlasBuildings } from './nocturneAtlas';
import { MEGABUILDING_SPECS, type WallSegmentSpec } from './nocturneBuildingSpecs';
import { MASTERPLAN_DISTRICTS, getMasterplanCenterWorld, getMasterplanRoadSegments } from './nocturneMasterplan';
import {
  NOCTURNE_MINIMAP_SIZE,
  compassBearingToCardinal,
  computeMiniMapGuidance,
  computeWorldBearingDeg,
  createNocturneCityMiniMapLayout,
  createNocturneDistrictMiniMapLayout,
  createNocturneFloorMiniMapLayout,
  findCityRoadRoute,
  findFloorNavigationRoute,
  getBuildingEntranceWorld,
  headingYawToCompassBearingDeg,
  headingYawToSvgRotationDeg,
  projectNocturneCityPlayer,
  projectNocturneDistrictPlayer,
  projectNocturneFloorPlayer,
  projectNocturneFloorPlayerClamped,
  resolveMiniMapDimensions,
  resolveAutomaticMiniMapLevel,
} from './nocturneMiniMap';


test('automatic minimap level follows the real player context without manual tabs', () => {
  for (const district of MASTERPLAN_DISTRICTS) {
    const center = getMasterplanCenterWorld(district);
    assert.equal(
      resolveAutomaticMiniMapLevel({
        insideBuilding: false,
        districtId: district.id,
        playerX: center.x,
        playerZ: center.z,
      }),
      'district',
      `${district.id} should open its close-up when the player is in its parcel`,
    );

    assert.equal(
      resolveAutomaticMiniMapLevel({
        insideBuilding: true,
        districtId: district.id,
        playerX: 9000,
        playerZ: -9000,
      }),
      'floor',
      'interior context takes precedence over world coordinates',
    );

    assert.equal(
      resolveAutomaticMiniMapLevel({
        insideBuilding: false,
        districtId: district.id,
        playerX: center.x + district.widthM + 100,
        playerZ: center.z + district.depthM + 100,
      }),
      'city',
      'far-away roaming returns to the city overview',
    );
  }
});

test('automatic district zoom includes a small approach apron but does not stick outside the district', () => {
  const district = MASTERPLAN_DISTRICTS.find((entry) => entry.id === 'central-nexus')!;
  const center = getMasterplanCenterWorld(district);
  const edgeX = center.x + district.widthM * 0.5 + 20;

  assert.equal(
    resolveAutomaticMiniMapLevel({
      insideBuilding: false,
      districtId: district.id,
      playerX: edgeX,
      playerZ: center.z,
    }),
    'district',
    'the map should switch before the player reaches the building entrance',
  );
  assert.equal(
    resolveAutomaticMiniMapLevel({
      insideBuilding: false,
      districtId: district.id,
      playerX: edgeX + 20,
      playerZ: center.z,
    }),
    'city',
    'the map should return to city scale when the player leaves the approach apron',
  );
});

test('city minimap derives all nine canonical districts, real building footprints, plazas, parks, and transit', () => {
  const layout = createNocturneCityMiniMapLayout();
  assert.equal(layout.districts.length, 9);
  assert.equal(new Set(layout.districts.map((d) => d.id)).size, 9);
  assert.ok(layout.roads.length >= 8);
  assert.equal(layout.stations.length, 9);
  assert.equal(layout.podStops.length, 9);
  assert.equal(layout.transitLines.length, 2);
  assert.ok(layout.parks.length >= 4, 'real inner parks should be visible inside city bounds');

  for (const district of layout.districts) {
    assert.ok(district.width > 0 && district.height > 0);
    assert.ok(district.building.width > 0 && district.building.height > 0);
    assert.ok(district.building.atrium.width > 0 && district.building.atrium.height > 0);
    assert.equal(district.plazaPolygon.length, 4);
    assert.ok(district.center.x >= 0 && district.center.x <= layout.width);
    assert.ok(district.center.y >= 0 && district.center.y <= layout.height);
  }

  for (const road of layout.roads) {
    assert.ok(Number.isFinite(road.start.x) && Number.isFinite(road.start.y));
    assert.ok(Number.isFinite(road.end.x) && Number.isFinite(road.end.y));
    assert.ok(Number.isFinite(road.fullStart.x) && Number.isFinite(road.fullEnd.x));
  }
});

test('city minimap keeps player marker visible within and beyond city bounds', () => {
  const layout = createNocturneCityMiniMapLayout();
  const center = layout.districts.find((d) => d.id === 'central-nexus')!.center;
  const inCity = projectNocturneCityPlayer(layout, layout.minX + 120, layout.minZ + 90);
  const farAway = projectNocturneCityPlayer(layout, -10000, 10000);

  assert.ok(inCity.x >= 0 && inCity.x <= layout.width);
  assert.ok(inCity.y >= 0 && inCity.y <= layout.height);
  assert.equal(inCity.atMapEdge, false);
  assert.ok(center.x >= 0 && center.x <= layout.width);
  assert.equal(farAway.atMapEdge, true);
  assert.ok(farAway.x >= 0 && farAway.x <= NOCTURNE_MINIMAP_SIZE.width);
  assert.ok(farAway.y >= 0 && farAway.y <= NOCTURNE_MINIMAP_SIZE.height);
});

test('heading yaw conversion matches Three.js forward = (sin yaw, cos yaw) on north-up SVG map', () => {
  // yaw 0° = +Z South → SVG arrow pointing UP must rotate 180° (down)
  assert.equal(headingYawToSvgRotationDeg(0), 180);
  assert.equal(headingYawToCompassBearingDeg(0), 180);
  assert.equal(compassBearingToCardinal(headingYawToCompassBearingDeg(0)), 'S');

  // yaw 90° = +X East → SVG 90° (right)
  assert.equal(headingYawToSvgRotationDeg(90), 90);
  assert.equal(compassBearingToCardinal(headingYawToCompassBearingDeg(90)), 'E');

  // yaw 180° = -Z North → SVG 0° (up)
  assert.equal(headingYawToSvgRotationDeg(180), 0);
  assert.equal(compassBearingToCardinal(headingYawToCompassBearingDeg(180)), 'N');

  // yaw 270° = -X West → SVG 270° (left)
  assert.equal(headingYawToSvgRotationDeg(270), 270);
  assert.equal(compassBearingToCardinal(headingYawToCompassBearingDeg(270)), 'W');

  assert.equal(computeWorldBearingDeg(0, 0, 0, -50), 0);
  assert.equal(computeWorldBearingDeg(0, 0, 50, 0), 90);
  assert.equal(computeWorldBearingDeg(0, 0, 0, 50), 180);
  assert.equal(computeWorldBearingDeg(0, 0, -50, 0), 270);
});

test('district close-up layout accurately derives real architectural components for all nine districts', () => {
  for (const district of MASTERPLAN_DISTRICTS) {
    const spec = MEGABUILDING_SPECS.find((s) => s.districtId === district.id)!;
    const layout = createNocturneDistrictMiniMapLayout(district.id);

    assert.equal(layout.districtId, district.id);
    assert.equal(layout.buildingName, spec.name);
    assert.equal(layout.entranceSide, spec.entranceSide);
    assert.equal(layout.floorsCount, spec.floors.length);
    assert.equal(layout.totalRooms, spec.rooms.length);
    assert.equal(layout.components.length, district.components.length);
    assert.equal(layout.plaza.apronPolygon.length, 4);
    assert.equal(layout.plaza.pools.length, 2);
    assert.equal(layout.plaza.lawns.length, 2);
    assert.ok(layout.roads.length >= 2, `${district.id} should show connected road approaches`);

    const entrancePlayer = projectNocturneDistrictPlayer(
      layout,
      layout.entranceWorld.x,
      layout.entranceWorld.z,
    );
    assert.equal(entrancePlayer.atMapEdge, false);
    assert.ok(Math.abs(entrancePlayer.x - layout.entrancePoint.x) < 0.05);
    assert.ok(Math.abs(entrancePlayer.y - layout.entrancePoint.y) < 0.05);

    const outOfFrame = projectNocturneDistrictPlayer(layout, 9999, -9999);
    assert.equal(outOfFrame.atMapEdge, true);

    if (district.id === 'commons') {
      assert.ok(layout.plaza.parkPolygon && layout.plaza.parkPolygon.length === 4, 'Commons must render Draftwork Park');
    }
  }
});

test('interior floor minimap accurately derives every building and every floor across MEGABUILDING_SPECS and getAtlasBuildings()', () => {
  const atlasBuildings = getAtlasBuildings();
  assert.equal(atlasBuildings.length, 9);
  assert.equal(MEGABUILDING_SPECS.length, 9);

  for (const building of atlasBuildings) {
    const spec = MEGABUILDING_SPECS.find((s) => s.districtId === building.districtId)!;
    assert.ok(spec, `Missing spec for ${building.districtId}`);

    for (const floor of building.floors) {
      const layout = createNocturneFloorMiniMapLayout(building, floor.index);
      assert.ok(layout, `Missing layout for ${building.districtId} floor ${floor.index}`);
      assert.equal(layout.floorIndex, floor.index);
      assert.equal(layout.floorLabel, floor.label);
      assert.equal(layout.rooms.length, floor.rooms.length);
      assert.ok(layout.buildingBounds.width > 0 && layout.buildingBounds.height > 0);
      assert.ok(layout.walls.length > 0, `${building.districtId} L${floor.index + 1} should have real walls`);
      assert.ok(layout.stairs.length >= 1, `${building.districtId} L${floor.index + 1} should show connected stairs`);
      assert.ok(layout.elevator.width > 0 && layout.elevator.height > 0);
      assert.equal(layout.atriumBounds.isOpenVoid, floor.index > 0);

      for (const room of layout.rooms) {
        assert.ok(room.width >= 0 && room.height >= 0);
        assert.ok(Number.isFinite(room.x) && Number.isFinite(room.y));
        assert.ok(room.roomId.length > 0);
      }

      const centerPlayer = projectNocturneFloorPlayer(layout, 0, 0);
      assert.equal(centerPlayer.x, layout.width * 0.5);
      assert.equal(centerPlayer.y, layout.height * 0.5);

      const farClamp = projectNocturneFloorPlayerClamped(layout, 5000, -5000);
      assert.equal(farClamp.atMapEdge, true);
    }

    // Invalid floor falls back cleanly to ground floor
    assert.equal(createNocturneFloorMiniMapLayout(building, 999)?.floorIndex, building.floors[0].index);
  }
});

test('city Dijkstra road routing connects all nine districts and detects disconnected graphs honestly', () => {
  const allIds = MASTERPLAN_DISTRICTS.map((d) => d.id);
  for (const from of allIds) {
    for (const to of allIds) {
      const route = findCityRoadRoute(from, to);
      assert.equal(route.reachable, true, `Expected road route from ${from} to ${to}`);
      assert.equal(route.districtIds[0], from);
      assert.equal(route.districtIds[route.districtIds.length - 1], to);
      if (from === to) {
        assert.equal(route.segments.length, 0);
      } else {
        assert.ok(route.segments.length >= 1 && route.totalDistanceM > 0);
      }
    }
  }

  // Block every road connected to observatory → must return reachable: false (no fabricated route!)
  const obsRoads = new Set(
    getMasterplanRoadSegments()
      .filter((s) => s.from === 'observatory' || s.to === 'observatory')
      .map((s) => s.id),
  );
  const unreachable = findCityRoadRoute('central-nexus', 'observatory', { blockedEdgeIds: obsRoads });
  assert.equal(unreachable.reachable, false);
  assert.equal(unreachable.segments.length, 0);

  const guidance = computeMiniMapGuidance({
    playerDistrictId: 'central-nexus',
    playerInsideBuilding: false,
    playerFloorIndex: 0,
    playerX: 0,
    playerZ: -64,
    destination: {
      kind: 'district',
      districtId: 'observatory',
      label: 'Observatory',
    },
    blockedRoadEdgeIds: obsRoads,
  });
  assert.equal(guidance.status, 'unreachable');
  assert.equal(guidance.cityPointsWorld.length, 0);
  assert.match(guidance.detail, /no road link/i);
});

test('floor A* routing navigates open passages and refuses fabricated paths through sealed walls', () => {
  const cn = MEGABUILDING_SPECS.find((s) => s.districtId === 'central-nexus')!;
  const openRoute = findFloorNavigationRoute('central-nexus', 0, 0, -32, 0, 0);
  assert.equal(openRoute.reachable, true);
  assert.ok(openRoute.pointsLocal.length >= 2 && openRoute.distanceM > 0);

  // Seal a synthetic vertical + horizontal box around local target (36, 0)
  const sealWalls: WallSegmentSpec[] = [
    { id: 'seal:n', x: 36, y: 2.5, z: -6, w: 12, h: 5, d: 1.5, kind: 'partition' },
    { id: 'seal:s', x: 36, y: 2.5, z: 6, w: 12, h: 5, d: 1.5, kind: 'partition' },
    { id: 'seal:w', x: 30, y: 2.5, z: 0, w: 1.5, h: 5, d: 12, kind: 'partition' },
    { id: 'seal:e', x: 42, y: 2.5, z: 0, w: 1.5, h: 5, d: 12, kind: 'partition' },
  ];
  const blocked = findFloorNavigationRoute('central-nexus', 0, 0, -10, 36, 0, {
    extraWalls: sealWalls,
  });
  assert.equal(blocked.reachable, false);
  assert.equal(blocked.pointsLocal.length, 0);

  // Cross-floor guidance routes to elevator or stairs, not straight through slabs
  const l2Room = cn.rooms.find((r) => r.floorIndex === 1)!;
  const crossFloor = computeMiniMapGuidance({
    playerDistrictId: 'central-nexus',
    playerBuildingId: 'central-nexus',
    playerInsideBuilding: true,
    playerFloorIndex: 0,
    playerLocationId: cn.rooms[0].id,
    playerX: cn.worldCenterX,
    playerZ: cn.worldCenterZ - 16,
    destination: {
      kind: 'room',
      districtId: 'central-nexus',
      roomId: l2Room.id,
      label: l2Room.name,
      floorIndex: 1,
      localX: (l2Room.minX + l2Room.maxX) * 0.5,
      localZ: (l2Room.minZ + l2Room.maxZ) * 0.5,
    },
  });
  assert.equal(crossFloor.status, 'cross-floor');
  assert.ok(crossFloor.targetIndicator === 'stair' || crossFloor.targetIndicator === 'elevator');
  assert.match(crossFloor.headline, /up to/i);

  // Cross-building guidance from L2 tells player to go down to L1 first
  const exSpec = MEGABUILDING_SPECS.find((s) => s.districtId === 'exchange')!;
  const crossBuildingUpstairs = computeMiniMapGuidance({
    playerDistrictId: 'central-nexus',
    playerBuildingId: 'central-nexus',
    playerInsideBuilding: true,
    playerFloorIndex: 1,
    playerLocationId: l2Room.id,
    playerX: cn.worldCenterX + 18,
    playerZ: cn.worldCenterZ + 18,
    destination: {
      kind: 'district',
      districtId: 'exchange',
      label: 'Exchange',
      worldX: exSpec.worldCenterX,
      worldZ: exSpec.worldCenterZ,
    },
  });
  assert.equal(crossBuildingUpstairs.status, 'cross-building');
  assert.match(crossBuildingUpstairs.headline, /L1/i);
  assert.ok(crossBuildingUpstairs.cityPointsWorld.length >= 2);

  // Exact canonical locationId triggers arrival; display-name mismatch does NOT
  const arrived = computeMiniMapGuidance({
    playerDistrictId: 'central-nexus',
    playerInsideBuilding: true,
    playerFloorIndex: 1,
    playerLocationId: l2Room.id,
    playerX: cn.worldCenterX,
    playerZ: cn.worldCenterZ,
    destination: {
      kind: 'room',
      districtId: 'central-nexus',
      roomId: l2Room.id,
      label: 'Renamed Display Label',
      floorIndex: 1,
    },
  });
  assert.equal(arrived.status, 'arrived');
});

test('responsive minimap dimensions stay compact on mobile and expand cleanly on desktop', () => {
  const mobileCompact = resolveMiniMapDimensions(390, 844, false);
  const mobileExpanded = resolveMiniMapDimensions(390, 844, true);
  const desktopCompact = resolveMiniMapDimensions(1440, 900, false);
  const desktopExpanded = resolveMiniMapDimensions(1440, 900, true);

  assert.equal(mobileCompact.isCompact, true);
  assert.ok(mobileCompact.panelWidthPx <= 160);
  assert.ok(mobileExpanded.panelWidthPx <= 300);
  assert.equal(desktopCompact.isCompact, false);
  assert.ok(desktopCompact.panelWidthPx <= 184);
  assert.ok(desktopExpanded.panelWidthPx > desktopCompact.panelWidthPx);
  assert.ok(mobileCompact.maxSvgHeightPx <= 128);
  assert.ok(getBuildingEntranceWorld('central-nexus').z < 0, 'Central Nexus door faces north (-Z)');
});
