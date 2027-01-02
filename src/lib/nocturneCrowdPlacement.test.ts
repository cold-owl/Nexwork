import test from 'node:test';
import assert from 'node:assert/strict';
import { MEGABUILDING_SPECS } from './nocturneBuildingSpecs';
import { getMasterplanRoadSegments } from './nocturneMasterplan';
import { DRAFTWORK_PARK_LANTERNS } from './draftworkPark';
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
    // The walkers must not overlap the bollards that flank the promenade.
    const bollardCenter = Math.min(...[-1, 1].map((side) =>
      Math.abs(laneX - side * CIVIC_PLAZA_LAYOUT.pathBollards.offsetX),
    ));
    const pedestrianRadiusM = 0.2;
    const bollardRadiusM = CIVIC_PLAZA_LAYOUT.pathBollards.radiusM;
    assert.ok(
      bollardCenter > pedestrianRadiusM + bollardRadiusM + 0.1,
      'pedestrian lane must clear the complete bollard footprint with a visible margin',
    );

    const nearestBench = benches.reduce((nearest, bench) =>
      Math.abs(bench.plazaX - laneX) < Math.abs(nearest.plazaX - laneX) ? bench : nearest,
    );
    const benchEdge = Math.abs(nearestBench.plazaX) - nearestBench.w / 2;
    assert.ok(benchEdge - Math.abs(laneX) > 0.6, 'lane must retain body clearance from benches');
    assert.ok(
      Math.abs(nearestBench.plazaX) + nearestBench.w / 2 < Math.min(...pools.map((pool) => Math.abs(pool.plazaX) - pool.curbW / 2)) - 0.2,
      'promenade benches must not intrude into reflecting-pool curbs',
    );
  }

  // Commons has additional Park lanterns between the pedestrian lane and benches.
  // Keep the moving crowd body clear of their actual rendered footprint as well.
  const pedestrianRadiusM = 0.2;
  for (const laneX of pedestrianLanes.laneX) {
    for (const lantern of DRAFTWORK_PARK_LANTERNS) {
      if (lantern.plazaZ < pedestrianLanes.startZ || lantern.plazaZ > pedestrianLanes.endZ) continue;
      const centerGap = Math.abs(laneX - lantern.plazaX);
      const lanternHalfWidth = lantern.w * 0.5;
      assert.ok(
        centerGap - lanternHalfWidth - pedestrianRadiusM > 0.1,
        `Commons crowd lane at ${laneX} overlaps ${lantern.id}`,
      );
    }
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

test('inter-district roads clear entrance aprons without deleting short connections', () => {
  const segments = getMasterplanRoadSegments();
  assert.ok(segments.length >= 9);
  for (const segment of segments) {
    const from = MEGABUILDING_SPECS.find((building) => building.districtId === segment.from)!;
    const to = MEGABUILDING_SPECS.find((building) => building.districtId === segment.to)!;
    const trimStart = getCivicPlazaRoadSetback(from, segment.end.x, segment.end.z, segment.widthM * 0.5 + 4.2);
    const trimEnd = getCivicPlazaRoadSetback(to, segment.start.x, segment.start.z, segment.widthM * 0.5 + 4.2);
    const centrelineTrimStart = getCivicPlazaRoadSetback(from, segment.end.x, segment.end.z);
    const centrelineTrimEnd = getCivicPlazaRoadSetback(to, segment.start.x, segment.start.z);
    assert.ok(trimStart >= centrelineTrimStart, `${segment.id} must clear its full corridor at the origin`);
    assert.ok(trimEnd >= centrelineTrimEnd, `${segment.id} must clear its full corridor at the destination`);
    const length = Math.hypot(segment.end.x - segment.start.x, segment.end.z - segment.start.z);
    assert.ok(length - trimStart - trimEnd >= 24, `${segment.id} must retain a visible road span`);
  }
});
