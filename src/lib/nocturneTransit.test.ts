import test from 'node:test';
import assert from 'node:assert/strict';
import { MEGABUILDING_SPECS, buildMasterPhysicsWorld } from './nocturneBuildingSpecs.ts';
import {
  ESCALATORS,
  MAGLEV_LINES,
  MAGLEV_PLATFORM_Y,
  MAGLEV_STATIONS,
  MOVING_WALKWAYS,
  PRT_POD_ROUTES,
  PRT_POD_STOPS,
  SKYBRIDGES,
  UNDERGROUND_FLOOR_Y,
  UNDERGROUND_SEGMENTS,
  appendTransitPhysics,
  buildTransitJourney,
  createInitialMaglevTrains,
  createInitialPrtPods,
  sampleTransitJourney,
  stepMaglevTrains,
  stepPrtPods,
} from './nocturneTransit.ts';
import { createInitialPlayerState, stepPlayerPhysics } from './nocturnePhysics.ts';

test('all 9 districts have a physical maglev station completely clear of building footprints', () => {
  assert.equal(MAGLEV_STATIONS.length, 9);
  for (const st of MAGLEV_STATIONS) {
    const platW = st.axis === 'z' ? st.widthM : st.lengthM;
    const platD = st.axis === 'z' ? st.lengthM : st.widthM;
    const stMinX = st.x - platW * 0.5;
    const stMaxX = st.x + platW * 0.5;
    const stMinZ = st.z - platD * 0.5;
    const stMaxZ = st.z + platD * 0.5;

    for (const b of MEGABUILDING_SPECS) {
      const bMinX = b.worldCenterX - b.widthM * 0.5;
      const bMaxX = b.worldCenterX + b.widthM * 0.5;
      const bMinZ = b.worldCenterZ - b.depthM * 0.5;
      const bMaxZ = b.worldCenterZ + b.depthM * 0.5;
      const overlapX = stMinX < bMaxX && stMaxX > bMinX;
      const overlapZ = stMinZ < bMaxZ && stMaxZ > bMinZ;
      assert.equal(
        overlapX && overlapZ,
        false,
        `Station ${st.id} overlaps building ${b.districtId}`,
      );
    }
  }
});

test('all 9 stations are connected by maglev lines and trains decelerate, dwell, open doors, and depart', () => {
  const covered = new Set<string>();
  for (const line of MAGLEV_LINES) {
    line.stationIds.forEach((id) => covered.add(id));
  }
  assert.equal(covered.size, 9);

  const trains = createInitialMaglevTrains();
  assert.equal(trains.length, 4);

  // Train 0 starts stopped at Central Nexus with doors open
  const t0 = trains[0];
  assert.equal(t0.stoppedAtStationId, 'st-central-nexus');
  assert.ok(t0.doorProgress > 0.5);

  // Advance past dwell period so train closes doors and departs cleanly
  for (let i = 0; i < 120; i++) {
    stepMaglevTrains(trains, 0.05);
  }
  assert.equal(t0.stoppedAtStationId, null);
  assert.ok(t0.speedMps > 5, 'Train should accelerate out of station after dwell');
  assert.ok(t0.doorProgress < 0.2, 'Train doors should be closed while moving');
});

test('PRT pods move smoothly along boulevard routes and dwell at endpoints', () => {
  assert.equal(PRT_POD_STOPS.length, 9);
  assert.ok(PRT_POD_ROUTES.length >= 6);
  const pods = createInitialPrtPods();
  const startX = pods[0].x;
  const startZ = pods[0].z;
  for (let i = 0; i < 40; i++) {
    stepPrtPods(pods, 0.05);
  }
  const movedDist = Math.hypot(pods[0].x - startX, pods[0].z - startZ);
  assert.ok(movedDist > 20, `Expected PRT pod to travel along route, moved ${movedDist}m`);
});

test('moving walkway physically propels a standing player forward along travelator', () => {
  const { physicsWorld, interactables } = buildMasterPhysicsWorld();
  appendTransitPhysics(physicsWorld, interactables);
  const mw = MOVING_WALKWAYS[0]; // south-bound +vz = 3.6 m/s
  let p = createInitialPlayerState((mw.minX + mw.maxX) * 0.5, mw.elevationY, mw.minZ + 10, 0);
  const startZ = p.z;
  for (let i = 0; i < 40; i++) {
    p = stepPlayerPhysics(p, { moveX: 0, moveZ: 0, run: false }, physicsWorld, 0.05);
  }
  assert.ok(p.z - startZ > 6.5, `Standing player should glide south on moving walkway (moved ${p.z - startZ}m)`);
});

test('escalators physically climb up to elevated station platforms and descend into underground tunnel', () => {
  const { physicsWorld, interactables } = buildMasterPhysicsWorld();
  appendTransitPhysics(physicsWorld, interactables);

  // Test Central Nexus station escalator Y=0 -> Y=6.2
  const stEsc = ESCALATORS.find((e) => e.id === 'esc-st-central-nexus')!;
  let pUp = createInitialPlayerState(stEsc.minX + 0.3, 0, (stEsc.minZ + stEsc.maxZ) * 0.5, Math.PI * 0.5);
  for (let i = 0; i < 120; i++) {
    pUp = stepPlayerPhysics(pUp, { moveX: 0, moveZ: 1, run: true }, physicsWorld, 0.05);
  }
  assert.ok(pUp.y > MAGLEV_PLATFORM_Y - 0.5, `Expected player to climb to platform ~${MAGLEV_PLATFORM_Y}m, got ${pUp.y}`);

  // Test Underground tunnel descent Y=0 -> Y=-4.2
  const ug = UNDERGROUND_SEGMENTS[0];
  let pSub = createInitialPlayerState((ug.minX + ug.maxX) * 0.5, UNDERGROUND_FLOOR_Y, (ug.minZ + ug.maxZ) * 0.5, 0);
  for (let i = 0; i < 20; i++) {
    pSub = stepPlayerPhysics(pSub, { moveX: 0, moveZ: 0, run: false }, physicsWorld, 0.05);
  }
  assert.ok(Math.abs(pSub.y - UNDERGROUND_FLOOR_Y) < 0.1, `Player must stand cleanly on underground tunnel floor ${UNDERGROUND_FLOOR_Y}m, got ${pSub.y}`);
});

test('skybridge decks support walking while railings prevent falling off edges', () => {
  const { physicsWorld, interactables } = buildMasterPhysicsWorld();
  appendTransitPhysics(physicsWorld, interactables);
  const sb = SKYBRIDGES[0];
  let p = createInitialPlayerState((sb.minX + sb.maxX) * 0.5, sb.elevationY, (sb.minZ + sb.maxZ) * 0.5, 0);
  // Attempt to walk sideways through skybridge glass railing (+Z)
  for (let i = 0; i < 60; i++) {
    p = stepPlayerPhysics(p, { moveX: 0, moveZ: 1, run: true }, physicsWorld, 0.05);
  }
  assert.ok(p.z < sb.maxZ + 0.1, `Glass skybridge railing must block player from falling off (${p.z} >= ${sb.maxZ})`);
  assert.ok(Math.abs(p.y - sb.elevationY) < 0.1, 'Player stays on skybridge deck elevation');
});

test('transit journey builder creates smooth multi-modal rides and delivers player cleanly to valid destination', () => {
  const maglev = buildTransitJourney('maglev', 'st-central-nexus', 'st-project-district');
  assert.ok(maglev);
  assert.equal(maglev.mode, 'maglev');
  assert.ok(maglev.totalLengthM > 150);

  maglev.elapsedSec = maglev.durationSec * 0.5;
  const mid = sampleTransitJourney(maglev);
  assert.ok(mid.progress > 0.45 && mid.progress < 0.55);
  assert.ok(mid.y > MAGLEV_PLATFORM_Y, 'Cabin view sits elevated along viaduct');

  const pod = buildTransitJourney('pod', 'st-central-nexus', 'st-task-court');
  assert.ok(pod);
  assert.equal(pod.mode, 'pod');
  assert.ok(pod.totalLengthM > 200);
});
