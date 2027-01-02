import test from 'node:test';
import assert from 'node:assert/strict';
import { getAtlasBuildings } from './nocturneAtlas';
import {
  NOCTURNE_MINIMAP_SIZE,
  createNocturneCityMiniMapLayout,
  createNocturneFloorMiniMapLayout,
  projectNocturneCityPlayer,
  projectNocturneFloorPlayer,
} from './nocturneMiniMap';

test('city minimap derives all nine canonical districts and connected road segments', () => {
  const layout = createNocturneCityMiniMapLayout();
  assert.equal(layout.districts.length, 9);
  assert.ok(layout.roads.length >= 8);
  assert.equal(new Set(layout.districts.map((district) => district.id)).size, 9);

  for (const district of layout.districts) {
    assert.ok(district.width > 0 && district.height > 0);
    assert.ok(district.center.x >= 0 && district.center.x <= layout.width);
    assert.ok(district.center.y >= 0 && district.center.y <= layout.height);
  }

  for (const road of layout.roads) {
    assert.ok(Number.isFinite(road.start.x) && Number.isFinite(road.start.y));
    assert.ok(Number.isFinite(road.end.x) && Number.isFinite(road.end.y));
  }
});

test('city minimap keeps player marker visible when the player is within or beyond the city bounds', () => {
  const layout = createNocturneCityMiniMapLayout();
  const center = layout.districts.find((district) => district.id === 'central-nexus')!.center;
  const inCity = projectNocturneCityPlayer(layout, layout.minX + 120, layout.minZ + 90);
  const farAway = projectNocturneCityPlayer(layout, -10000, 10000);

  assert.ok(inCity.x >= 0 && inCity.x <= layout.width);
  assert.ok(inCity.y >= 0 && inCity.y <= layout.height);
  assert.ok(center.x >= 0 && center.x <= layout.width);
  assert.equal(farAway.atMapEdge, true);
  assert.ok(farAway.x >= 0 && farAway.x <= NOCTURNE_MINIMAP_SIZE.width);
  assert.ok(farAway.y >= 0 && farAway.y <= NOCTURNE_MINIMAP_SIZE.height);
});

test('interior minimap renders the selected floor and maps the building-local player position', () => {
  const building = getAtlasBuildings()[0];
  const floor = building.floors[0];
  const layout = createNocturneFloorMiniMapLayout(building, floor.index);
  assert.ok(layout);
  assert.equal(layout.floorLabel, floor.label);
  assert.equal(layout.rooms.length, floor.rooms.length);
  assert.ok(layout.buildingBounds.width > 0 && layout.buildingBounds.height > 0);

  for (const room of layout.rooms) {
    assert.ok(room.width >= 0 && room.height >= 0);
    assert.ok(Number.isFinite(room.x) && Number.isFinite(room.y));
  }

  const player = projectNocturneFloorPlayer(layout, 0, 0);
  assert.equal(player.x, layout.width / 2);
  assert.equal(player.y, layout.height / 2);
  assert.equal(createNocturneFloorMiniMapLayout(building, 999)?.floorLabel, building.floors[0].label);
});
