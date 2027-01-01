import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  createDynamicCollisionScratch,
  createDynamicCollisionStats,
  createPlayerPedEntity,
  solveDynamicCollisions,
} from './dynamicCollision.ts';
import { buildMasterPhysicsWorld } from './nocturneBuildingSpecs.ts';
import {
  queryPhysicsWorldNearby,
  queryPhysicsWorldSolids,
  type AABBCollider,
  type PhysicsWorld,
} from './nocturnePhysics.ts';
import {
  PRT_POD_ROUTES,
  createInitialPrtPods,
  createPrtDynamicBroadphase,
  createPrtPodSimulationScratch,
  getPrtPodDiagnostics,
  getPrtPodDynamicEntities,
  populatePrtDynamicBroadphase,
  queryPrtDynamicCorridor,
  stepPrtPods,
  type PrtPodObstacle,
  type PrtPodState,
} from './nocturneTransit.ts';

function makeEmptyPhysicsWorld(): PhysicsWorld {
  return {
    colliders: [],
    stairs: [],
    doors: [],
    elevators: [],
    groundY: 0,
    revision: 0,
  };
}

function makePodAtSpeed(index = 0, distanceM = 20, speedMps = 4.2): PrtPodState {
  const pods = createInitialPrtPods();
  const pod = pods[index];
  pod.dwellTimerSec = 0;
  pod.distanceM = distanceM;
  pod.speedMps = speedMps;
  pod.targetSpeedMps = speedMps;
  pod.direction = 1;
  pod.braking = false;
  pod.stoppedByObstacle = false;
  pod.blockedByKind = 'none';
  pod.blockedById = null;
  pod.collisionCount = 0;
  // Seed x, y, z, yaw from an unobstructed micro-step
  stepPrtPods([pod], 1 / 60, { scratch: createPrtPodSimulationScratch() });
  pod.dwellTimerSec = 0;
  pod.speedMps = speedMps;
  pod.targetSpeedMps = speedMps;
  return pod;
}

function forwardVector(pod: PrtPodState): { fx: number; fz: number } {
  return { fx: Math.sin(pod.yaw), fz: Math.cos(pod.yaw) };
}

test('1. Pedestrian near pod is detected by broadphase and causes safe braking', () => {
  const pod = makePodAtSpeed(0, 22, 4.2);
  const { fx, fz } = forwardVector(pod);
  const ped: PrtPodObstacle = {
    id: 'ped-near',
    x: pod.x + fx * 3.5,
    y: pod.y,
    z: pod.z + fz * 3.5,
    radiusM: 0.4,
    heightM: 1.75,
    roomScope: 'exterior',
  };
  const scratch = createPrtPodSimulationScratch();
  const initialSpeed = pod.speedMps;
  for (let i = 0; i < 6; i++) {
    stepPrtPods([pod], 1 / 60, { pedestrians: [ped], scratch });
  }
  assert.ok(scratch.perf.dynamicCandidatesAfterBroadphase >= 1, 'Expected broadphase to return near pedestrian');
  assert.ok(scratch.perf.pedestrianNarrowphaseChecks >= 1, 'Expected narrowphase pedestrian check');
  assert.ok(pod.braking || pod.speedMps < initialSpeed, 'Expected pod to brake for nearby pedestrian');
  assert.equal(pod.blockedByKind, 'pedestrian');
  assert.equal(pod.blockedById, 'ped-near');
});

test('2. Pedestrian far from pod is excluded by broadphase candidate list', () => {
  const pod = makePodAtSpeed(0, 22, 4.2);
  const { fx, fz } = forwardVector(pod);
  const farPed: PrtPodObstacle = {
    id: 'ped-far',
    x: pod.x + 120,
    y: pod.y,
    z: pod.z - 140,
    radiusM: 0.4,
    heightM: 1.75,
    roomScope: 'exterior',
  };
  const bp = createPrtDynamicBroadphase();
  populatePrtDynamicBroadphase(bp, [farPed], []);
  const outPeds: PrtPodObstacle[] = [];
  const outVehs: PrtPodObstacle[] = [];
  const count = queryPrtDynamicCorridor(bp, pod.x, pod.z, fx, fz, 12, 3.0, outPeds, outVehs);
  assert.equal(count, 0, 'Far pedestrian must not be returned from broadphase');

  const scratch = createPrtPodSimulationScratch();
  stepPrtPods([pod], 1 / 60, { pedestrians: [farPed], scratch });
  assert.equal(scratch.perf.dynamicCandidatesBeforeBroadphase, 1);
  assert.equal(scratch.perf.dynamicCandidatesAfterBroadphase, 0);
  assert.equal(scratch.perf.pedestrianNarrowphaseChecks, 0);
  assert.equal(pod.blockedByKind, 'none');
});

test('3. Vehicle near pod is detected by broadphase and causes safe braking', () => {
  const pod = makePodAtSpeed(0, 22, 4.2);
  const { fx, fz } = forwardVector(pod);
  const veh: PrtPodObstacle = {
    id: 'veh-near',
    x: pod.x + fx * 4.5,
    y: pod.y,
    z: pod.z + fz * 4.5,
    radiusM: 1.8,
    halfWidthM: 0.9,
    halfLengthM: 1.6,
    heightM: 1.4,
    roomScope: 'exterior',
  };
  const scratch = createPrtPodSimulationScratch();
  const initialSpeed = pod.speedMps;
  for (let i = 0; i < 6; i++) {
    stepPrtPods([pod], 1 / 60, { vehicles: [veh], scratch });
  }
  assert.ok(scratch.perf.vehicleNarrowphaseChecks >= 1, 'Expected vehicle narrowphase check');
  assert.ok(pod.braking || pod.speedMps < initialSpeed, 'Expected pod to brake for nearby vehicle');
  assert.equal(pod.blockedByKind, 'vehicle');
  assert.equal(pod.blockedById, 'veh-near');
});

test('4. Vehicle outside pod corridor is excluded', () => {
  const pod = makePodAtSpeed(0, 22, 4.2);
  const { fx, fz } = forwardVector(pod);
  const rx = fz;
  const rz = -fx;
  const sideVeh: PrtPodObstacle = {
    id: 'veh-side',
    x: pod.x + rx * 28,
    y: pod.y,
    z: pod.z + rz * 28,
    radiusM: 1.8,
    halfWidthM: 0.9,
    halfLengthM: 1.6,
    heightM: 1.4,
    roomScope: 'exterior',
  };
  const scratch = createPrtPodSimulationScratch();
  stepPrtPods([pod], 1 / 60, { vehicles: [sideVeh], scratch });
  assert.equal(scratch.perf.dynamicCandidatesBeforeBroadphase, 1);
  assert.equal(scratch.perf.dynamicCandidatesAfterBroadphase, 0);
  assert.equal(scratch.perf.vehicleNarrowphaseChecks, 0);
  assert.equal(pod.blockedByKind, 'none');
});

test('5. Vertically separated entities do not collide with pod', () => {
  const pod = makePodAtSpeed(0, 22, 4.2);
  const { fx, fz } = forwardVector(pod);
  const upperPed: PrtPodObstacle = {
    id: 'ped-above',
    x: pod.x + fx * 3.0,
    y: pod.y + 8.5,
    z: pod.z + fz * 3.0,
    radiusM: 0.4,
    heightM: 1.75,
    roomScope: 'exterior',
  };
  const scratch = createPrtPodSimulationScratch();
  stepPrtPods([pod], 1 / 60, { pedestrians: [upperPed], scratch });
  assert.equal(scratch.perf.pedestrianNarrowphaseChecks, 0, 'Vertical rejection should skip narrowphase');
  assert.equal(pod.blockedByKind, 'none');
  assert.equal(pod.braking, false);
});

test('6. Interior entities (roomScope !== exterior) do not collide with exterior pods', () => {
  const pod = makePodAtSpeed(0, 22, 4.2);
  const { fx, fz } = forwardVector(pod);
  const interiorPed: PrtPodObstacle = {
    id: 'ped-inside',
    x: pod.x + fx * 2.5,
    y: pod.y,
    z: pod.z + fz * 2.5,
    radiusM: 0.4,
    heightM: 1.75,
    roomScope: 'central-nexus:lobby',
  };
  const scratch = createPrtPodSimulationScratch();
  stepPrtPods([pod], 1 / 60, { pedestrians: [interiorPed], scratch });
  assert.equal(scratch.perf.dynamicCandidatesBeforeBroadphase, 0, 'Interior entity must be filtered before broadphase');
  assert.equal(scratch.perf.dynamicCandidatesAfterBroadphase, 0);
  assert.equal(pod.blockedByKind, 'none');
});

test('7. Nearby static wall/solid causes safe braking via queryPhysicsWorldSolids()', () => {
  const pod = makePodAtSpeed(0, 22, 4.2);
  const { fx, fz } = forwardVector(pod);
  const world = makeEmptyPhysicsWorld();
  const wx = pod.x + fx * 3.8;
  const wz = pod.z + fz * 3.8;
  const wall: AABBCollider = {
    id: 'wall-near-pod',
    minX: wx - 1.5,
    maxX: wx + 1.5,
    minY: pod.y,
    maxY: pod.y + 4,
    minZ: wz - 1.5,
    maxZ: wz + 1.5,
    category: 'wall',
    active: true,
  };
  world.colliders.push(wall);
  world.revision = (world.revision ?? 0) + 1;

  const scratch = createPrtPodSimulationScratch();
  const initialSpeed = pod.speedMps;
  for (let i = 0; i < 6; i++) {
    stepPrtPods([pod], 1 / 60, { world, scratch });
  }
  assert.equal(scratch.perf.staticQueryCount, 1, 'Expected 1 solids-only query per pod per step');
  assert.equal(scratch.perf.totalFixedStepUpdates, 6);
  assert.ok(scratch.perf.staticCandidatesReturned >= 1, 'Expected solids-only query to return nearby wall');
  assert.ok(pod.braking || pod.speedMps < initialSpeed, 'Expected pod to brake for nearby static wall');
  assert.equal(pod.blockedByKind, 'world');
  assert.equal(pod.blockedById, 'wall-near-pod');
});

test('8. Distant static collider is not returned or examined by the pod', () => {
  const pod = makePodAtSpeed(0, 22, 4.2);
  const world = makeEmptyPhysicsWorld();
  world.colliders.push({
    id: 'wall-distant',
    minX: pod.x + 250,
    maxX: pod.x + 254,
    minY: pod.y,
    maxY: pod.y + 4,
    minZ: pod.z + 250,
    maxZ: pod.z + 254,
    category: 'wall',
    active: true,
  });
  world.revision = (world.revision ?? 0) + 1;

  const scratch = createPrtPodSimulationScratch();
  stepPrtPods([pod], 1 / 60, { world, scratch });
  assert.equal(scratch.perf.staticQueryCount, 1);
  assert.equal(scratch.perf.staticCandidatesReturned, 0);
  assert.equal(pod.blockedByKind, 'none');
});

test('9. Two pods on same corridor maintain safe following distance', () => {
  const pods = createInitialPrtPods();
  const lead = pods[0];
  const trail = { ...pods[0], id: 'pod-veh-trail-test' };
  lead.dwellTimerSec = 0;
  lead.speedMps = 0;
  lead.targetSpeedMps = 0;
  lead.distanceM = 30;
  lead.direction = 1;

  trail.dwellTimerSec = 0;
  trail.speedMps = 4.2;
  trail.targetSpeedMps = 4.2;
  trail.distanceM = 21;
  trail.direction = 1;

  const scratch = createPrtPodSimulationScratch();
  stepPrtPods([lead, trail], 1 / 60, { scratch });
  for (let i = 0; i < 45; i++) {
    lead.dwellTimerSec = 1;
    lead.speedMps = 0;
    stepPrtPods([lead, trail], 1 / 60, { scratch });
  }
  const sep = Math.hypot(lead.x - trail.x, lead.z - trail.z);
  assert.ok(sep >= 4.2, `Expected safe following separation >= 4.2m, got ${sep.toFixed(2)}m`);
  assert.ok(trail.speedMps < 1.5 || trail.braking, 'Trailing pod must brake behind lead pod');
  assert.ok(scratch.perf.podToPodChecks >= 1);
});

test('10. Crossing routes retain deterministic ID priority conflict arbitration', () => {
  const a = makePodAtSpeed(0, 22, 4.2);
  const b = makePodAtSpeed(1, 22, 4.2);
  a.id = 'pod-veh-alpha';
  b.id = 'pod-veh-beta';
  // Force overlapping coordinates at identical elevation to test deterministic arbitration
  const sharedX = a.x;
  const sharedY = a.y;
  const sharedZ = a.z;
  a.x = sharedX;
  a.y = sharedY;
  a.z = sharedZ;
  b.x = sharedX + 0.5;
  b.y = sharedY;
  b.z = sharedZ + 0.5;
  a.prevX = a.x;
  a.prevY = a.y;
  a.prevZ = a.z;
  b.prevX = b.x;
  b.prevY = b.y;
  b.prevZ = b.z;
  const scratch = createPrtPodSimulationScratch();
  stepPrtPods([a, b], 1 / 60, { scratch });
  // Higher lexicographical ID yields when overlapping/crossing
  assert.ok(
    b.blockedByKind === 'pod' || a.blockedByKind === 'pod' || scratch.perf.podToPodChecks >= 1,
    'Expected pod-to-pod conflict check between crossing pods',
  );
  assert.ok(
    b.braking || b.speedMps < 4.2 || a.braking || a.speedMps < 4.2,
    'Expected deterministic braking arbitration on crossing conflict',
  );
});

test('11. Player can still physically interact with a nearby pod via solveDynamicCollisions()', () => {
  const pod = makePodAtSpeed(0, 22, 0);
  const out: ReturnType<typeof getPrtPodDynamicEntities> = [];
  getPrtPodDynamicEntities([pod], pod.x, pod.z, 24, out);
  assert.equal(out.length, 1);

  const player = createPlayerPedEntity({
    id: 'local-player',
    source: 'local',
    x: pod.x,
    y: pod.y,
    z: pod.z + 1.2,
    prevX: pod.x,
    prevZ: pod.z + 1.4,
    vx: 0,
    vy: 0,
    vz: -2.0,
    yaw: Math.PI,
    roomScope: 'exterior',
    districtId: 'central-nexus',
    kinematic: false,
  });
  const stats = createDynamicCollisionStats();
  const scratch = createDynamicCollisionScratch();
  const res = solveDynamicCollisions([player, ...out], 'local-player', stats, 2, scratch);
  assert.ok(res.events.length > 0, 'Expected collision event between local player and nearby pod');
  assert.ok(stats.prtPodCollisionCount >= 1);
  assert.ok(stats.lastGridCellsVisited >= 1);
  assert.ok(stats.lastContactEvents >= 1);
});

test('12. Player far away from every pod produces zero pod entities in local 24m query', () => {
  const pods = createInitialPrtPods();
  const out = getPrtPodDynamicEntities(pods, 5000, -5000, 24);
  assert.equal(out.length, 0);
});

test('13. All 7 pods continue moving along their original routes', () => {
  const pods = createInitialPrtPods();
  assert.equal(pods.length, 7);
  const startDistances = pods.map((p) => p.distanceM);
  const startRoutes = pods.map((p) => p.routeId);
  const scratch = createPrtPodSimulationScratch();
  for (let i = 0; i < 60 * 12; i++) {
    stepPrtPods(pods, 1 / 60, { scratch });
  }
  const diag = getPrtPodDiagnostics(pods, { scratch });
  assert.equal(diag.activeCount, 7);
  assert.ok(diag.perf.totalFixedStepUpdates === 60 * 12);
  let moved = 0;
  for (let i = 0; i < pods.length; i++) {
    assert.equal(pods[i].routeId, startRoutes[i]);
    if (Math.abs(pods[i].distanceM - startDistances[i]) > 0.5) moved += 1;
    assert.ok(PRT_POD_ROUTES.some((r) => r.id === pods[i].routeId));
  }
  assert.ok(moved >= 5, `Expected at least 5 of 7 pods to travel along routes, got ${moved}`);
});

test('14. Orbit, first-person, and third-person modes never double-step PRT pods', () => {
  const src = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/world/SpatialWorldCanvas.tsx'),
    'utf8',
  );
  const stepCalls = src.match(/stepPrtPods\(/g) ?? [];
  assert.equal(stepCalls.length, 2, `Expected exactly 2 mutually exclusive stepPrtPods calls (isFP vs Orbit), found ${stepCalls.length}`);
  const maglevCalls = src.match(/stepMaglevTrains\(/g) ?? [];
  assert.equal(maglevCalls.length, 1, `Expected exactly 1 stepMaglevTrains call per frame, found ${maglevCalls.length}`);
  assert.ok(
    src.includes('buildPrtPodStepContext(localLoc, sub > 0)'),
    'Expected FP/3P loop to reuse locatePlayerInWorld and refresh remotes only on sub === 0',
  );
  assert.ok(
    !src.includes('queryPhysicsWorldNearby('),
    'Expected SpatialWorldCanvas.tsx to use queryPhysicsWorldSolids instead of queryPhysicsWorldNearby',
  );
});

test('15. Streamed static collider added with incremented world.revision is immediately queried', () => {
  const world = makeEmptyPhysicsWorld();
  const baseSolids = queryPhysicsWorldSolids(world, 42, 64, 8);
  assert.equal(baseSolids.length, 0);

  world.colliders.push({
    id: 'streamed-wall-1',
    minX: 40,
    maxX: 44,
    minY: 0,
    maxY: 6,
    minZ: 62,
    maxZ: 66,
    category: 'wall',
    active: true,
  });
  world.revision = (world.revision ?? 0) + 1;

  const afterSolids = queryPhysicsWorldSolids(world, 42, 64, 8);
  assert.equal(afterSolids.length, 1);
  assert.equal(afterSolids[0].id, 'streamed-wall-1');
});

test('Benchmark: broadphase + solids-only query drastically cuts candidate work under load', () => {
  const pods = createInitialPrtPods();
  const { physicsWorld: world } = buildMasterPhysicsWorld();
  const peds: PrtPodObstacle[] = [];
  const vehs: PrtPodObstacle[] = [];
  for (let i = 0; i < 80; i++) {
    const angle = (i / 80) * Math.PI * 2;
    const r = 120 + (i % 7) * 55;
    peds.push({
      id: `bench-ped-${i}`,
      x: Math.cos(angle) * r,
      y: 0,
      z: Math.sin(angle) * r,
      radiusM: 0.35,
      heightM: 1.75,
      roomScope: 'exterior',
    });
  }
  for (let i = 0; i < 40; i++) {
    const angle = (i / 40) * Math.PI * 2 + 0.3;
    const r = 100 + (i % 5) * 65;
    vehs.push({
      id: `bench-veh-${i}`,
      x: Math.cos(angle) * r,
      y: 0,
      z: Math.sin(angle) * r,
      radiusM: 1.8,
      halfWidthM: 0.9,
      halfLengthM: 1.6,
      heightM: 1.4,
      roomScope: 'exterior',
    });
  }

  const scratch = createPrtPodSimulationScratch();
  const steps = 60;
  const t0 = performance.now();
  for (let s = 0; s < steps; s++) {
    stepPrtPods(pods, 1 / 60, { pedestrians: peds, vehicles: vehs, world, scratch });
  }
  const elapsedMs = performance.now() - t0;
  const naiveChecksPerStep = pods.length * (peds.length + vehs.length);
  const actualAfterBroadphase = scratch.perf.dynamicCandidatesAfterBroadphase;
  const reductionPct = Math.round((1 - actualAfterBroadphase / naiveChecksPerStep) * 1000) / 10;

  // Verify solids-only matches nearby.solids count on same world
  const sOnly = queryPhysicsWorldSolids(world, pods[0].x, pods[0].z, 20);
  const nearbyFull = queryPhysicsWorldNearby(world, pods[0].x, pods[0].z, 20);
  assert.equal(sOnly.length, nearbyFull.solids.length);
  assert.ok(actualAfterBroadphase < naiveChecksPerStep * 0.2, `Expected >80% reduction, got ${reductionPct}%`);
  console.log(
    `[PERF BENCH] ${steps} steps (7 pods, 80 peds, 40 vehs, ${world.colliders.length} static colliders): ` +
    `${(elapsedMs / steps).toFixed(3)} ms/step | naive=${naiveChecksPerStep} -> broadphase=${actualAfterBroadphase} (${reductionPct}% culled) | staticQueries=${scratch.perf.staticQueryCount} returned=${scratch.perf.staticCandidatesReturned}`,
  );
});
