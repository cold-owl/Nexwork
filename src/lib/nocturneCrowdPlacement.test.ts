import test from 'node:test';
import assert from 'node:assert/strict';
import { MEGABUILDING_SPECS } from './nocturneBuildingSpecs';
import {
  CIVIC_PLAZA_LAYOUT,
  civicPlazaLocalToWorld,
  getCivicPlazaRoadSetback,
} from './worldGeometryManifest';

test('decorative pedestrians stay on protected walk lanes outside promenade and reflecting pools', () => {
  const { pedestrianLanes, promenade, pools, benches, apron } = CIVIC_PLAZA_LAYOUT;
  assert.equal(pedestrianLanes.laneX.length, 2);
  assert.ok(pedestrianLanes.startZ >= apron.centerZ - apron.depthM / 2);
  assert.ok(pedestrianLanes.endZ <= apron.centerZ + apron.depthM / 2);

  for (const laneX of pedestrianLanes.laneX) {
    assert.ok(Math.abs(laneX) > promenade.w / 2 + 0.5, 'lane must sit outside the central promenade');
    const nearestPool = pools.reduce((nearest, pool) =>
      Math.abs(pool.plazaX) < Math.abs(nearest.plazaX) ? pool : nearest,
    );
    assert.ok(
      Math.abs(laneX) < Math.abs(nearestPool.plazaX) - nearestPool.curbW / 2 - 0.5,
      'lane must remain outside the reflecting-pool curb',
    );
    const nearestBench = benches.reduce((nearest, bench) =>
      Math.abs(bench.plazaX - laneX) < Math.abs(nearest.plazaX - laneX) ? bench : nearest,
    );
    const benchEdge = Math.abs(nearestBench.plazaX) - nearestBench.w / 2;
    assert.ok(benchEdge - Math.abs(laneX) > 0.6, 'lane must retain body clearance from benches');
  }

  for (const building of MEGABUILDING_SPECS) {
    for (const laneX of pedestrianLanes.laneX) {
      const start = civicPlazaLocalToWorld(building, laneX, pedestrianLanes.startZ);
      const end = civicPlazaLocalToWorld(building, laneX, pedestrianLanes.endZ);
      assert.ok(Number.isFinite(start.x + start.z + end.x + end.z));
      assert.ok(Math.hypot(end.x - start.x, end.z - start.z) > 20);
    }
  }
});

test('inter-district roads start beyond the full entrance apron and fountain footprint', () => {
  for (const building of MEGABUILDING_SPECS) {
    const setback = getCivicPlazaRoadSetback(building);
    const apronFarEdge = Math.max(building.widthM, building.depthM) / 2 + CIVIC_PLAZA_LAYOUT.apron.depthM;
    assert.ok(setback >= apronFarEdge + 12);
  }
});
