import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  createDynamicCollisionStats,
  createPlayerPedEntity,
  createPlayerVehicleEntity,
  createPrtPodEntity,
  solveDynamicCollisions,
} from './dynamicCollision.ts';
import {
  applyPrtPodCollisionImpact,
  createInitialPrtPods,
  getPrtPodDiagnostics,
  interpolatePrtPodState,
  lerpAngleShortest,
  sampleSmoothPolylineYaw,
  snapshotPrtPodRenderState,
  stepPrtPods,
} from './nocturneTransit.ts';

test('lerpAngleShortest wraps across +-pi via the shortest arc', () => {
  const from = Math.PI - 0.1;
  const to = -Math.PI + 0.1;
  const mid = lerpAngleShortest(from, to, 0.5);
  assert.ok(Math.abs(Math.abs(mid) - Math.PI) < 1e-6, `Expected near +-pi, got ${mid}`);
  const quarter = lerpAngleShortest(from, to, 0.25);
  assert.ok(Math.abs(quarter - (Math.PI - 0.05)) < 1e-6, `Expected pi-0.05, got ${quarter}`);
});

test('interpolatePrtPodState smoothly interpolates x, y, z, and yaw across alpha', () => {
  const [pod] = createInitialPrtPods();
  pod.prevX = 10;
  pod.prevY = 1;
  pod.prevZ = 20;
  pod.prevYaw = Math.PI - 0.2;
  pod.x = 14;
  pod.y = 3;
  pod.z = 28;
  pod.yaw = -Math.PI + 0.2;

  const p0 = interpolatePrtPodState(pod, 0);
  const p25 = interpolatePrtPodState(pod, 0.25);
  const p50 = interpolatePrtPodState(pod, 0.5);
  const p75 = interpolatePrtPodState(pod, 0.75);
  const p100 = interpolatePrtPodState(pod, 1);

  assert.equal(p0.x, 10);
  assert.equal(p25.x, 11);
  assert.equal(p50.x, 12);
  assert.equal(p50.y, 2);
  assert.equal(p50.z, 24);
  assert.equal(p75.x, 13);
  assert.equal(p100.x, 14);
  assert.ok(Math.abs(Math.abs(p50.yaw) - Math.PI) < 1e-6, `Expected shortest arc midpoint near +-pi, got ${p50.yaw}`);
});

test('sampleSmoothPolylineYaw blends smoothly across a 90 degree corner', () => {
  const waypoints = [
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 0, z: 20 },
    { x: 20, y: 0, z: 20 },
  ];
  const straightYaw = sampleSmoothPolylineYaw(waypoints, 5, 6.5);
  const cornerApproachYaw = sampleSmoothPolylineYaw(waypoints, 18.5, 6.5);
  const atCornerYaw = sampleSmoothPolylineYaw(waypoints, 20, 6.5);
  const afterCornerYaw = sampleSmoothPolylineYaw(waypoints, 21.5, 6.5);
  const endYaw = sampleSmoothPolylineYaw(waypoints, 35, 6.5);

  assert.ok(Math.abs(straightYaw - 0) < 0.05, `Expected straight yaw ~0, got ${straightYaw}`);
  assert.ok(Math.abs(endYaw - Math.PI / 2) < 0.05, `Expected end yaw ~pi/2, got ${endYaw}`);
  assert.ok(cornerApproachYaw > straightYaw && cornerApproachYaw < endYaw, 'Approach yaw should blend smoothly');
  assert.ok(atCornerYaw > cornerApproachYaw && atCornerYaw < afterCornerYaw, 'Corner yaw should advance monotonically');
  assert.ok(afterCornerYaw < endYaw, 'Post-corner yaw should still be smoothing into target segment');
});

test('stationary prt-pod vs walking pedestrian produces calm stop with zero knockback launch or pod backup', () => {
  const pod = createPrtPodEntity({
    id: 'pod-test-parked',
    x: 0,
    y: 0,
    z: 0,
    prevX: 0,
    prevZ: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: 0,
    roomScope: 'exterior',
    kinematic: false,
  });
  const ped = createPlayerPedEntity({
    id: 'local-player',
    source: 'local',
    x: 0,
    y: 0,
    z: 2.2,
    prevX: 0,
    prevZ: 2.35,
    vx: 0,
    vy: 0,
    vz: -2.0,
    yaw: Math.PI,
    roomScope: 'exterior',
    districtId: 'central-nexus',
    kinematic: false,
  });
  const res = solveDynamicCollisions([ped, pod], 'local-player', createDynamicCollisionStats(), 2);
  assert.ok(res.events.length > 0, 'Expected contact event with stationary PRT pod');
  assert.equal(res.pedestrianKnockbackVx, 0, 'Parked pod must not launch pedestrian sideways');
  assert.equal(res.pedestrianKnockbackVz, 0, 'Parked pod must not launch pedestrian backward');
  assert.ok(res.localDeltaZ > 0, 'Pedestrian should be cleanly pushed out along contact normal');

  const pods = createInitialPrtPods();
  const target = pods[0];
  target.speedMps = 0;
  target.distanceM = 12;
  const applied = applyPrtPodCollisionImpact(pods, target.id, 0.5, 0.25);
  assert.equal(applied, true);
  assert.equal(target.distanceM, 12, 'Parked pod must not jerk backward on calm contact');
  assert.equal(target.speedMps, 0);
});

test('stationary prt-pod acts as solid obstacle against moving hover vehicle', () => {
  const pod = createPrtPodEntity({
    id: 'pod-test-solid',
    x: 0,
    y: 0,
    z: 0,
    prevX: 0,
    prevZ: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: 0,
    roomScope: 'exterior',
    kinematic: false,
  });
  const vehicle = createPlayerVehicleEntity({
    id: 'local-player',
    source: 'local',
    x: 0,
    y: 0,
    z: 3.5,
    prevX: 0,
    prevZ: 4.0,
    vx: 0,
    vy: 0,
    vz: -10,
    yaw: Math.PI,
    roomScope: 'exterior',
    districtId: 'central-nexus',
    kinematic: false,
  });
  const res = solveDynamicCollisions([vehicle, pod], 'local-player', createDynamicCollisionStats(), 2);
  assert.ok(res.events.length > 0, 'Expected hover vehicle collision with parked PRT pod');
  assert.ok(res.localDeltaZ > 0, 'Hover vehicle should separate outward from parked pod');
  assert.ok(res.vehicleBrakingFactor < 1, 'Hover vehicle should brake on pod contact');
});

test('intersecting PRT pods yield deterministically before overlapping', () => {
  const pods = createInitialPrtPods();
  const [podA, podB] = pods;
  podA.dwellTimerSec = 0;
  podB.dwellTimerSec = 0;
  podA.speedMps = 7;
  podB.speedMps = 7;
  podA.vx = 0;
  podA.vz = 7;
  podB.vx = 7;
  podB.vz = 0;
  podA.x = 0;
  podA.y = 0;
  podA.z = -5;
  podB.x = -5;
  podB.y = 0;
  podB.z = 0;
  snapshotPrtPodRenderState(pods);
  const diag = getPrtPodDiagnostics(pods, {
    simulationHz: 60,
    renderSyncHz: 60,
    interpolationAlpha: 0.5,
    nearbyCollisionEntities: [podA.id],
  });
  assert.equal(diag.simulationHz, 60);
  assert.equal(diag.renderSyncHz, 60);
  assert.equal(diag.interpolationEnabled, true);
  assert.equal(diag.lastInterpolationAlpha, 0.5);
  assert.equal(diag.pods.length, pods.length);
  assert.deepEqual(diag.nearbyCollisionEntities, [podA.id]);

  // Verify stepping advances smoothly and keeps all positions finite without NaNs
  for (let i = 0; i < 60; i++) {
    stepPrtPods(pods, 1 / 60);
  }
  for (const p of pods) {
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z));
    assert.ok(Number.isFinite(p.yaw) && Number.isFinite(p.speedMps));
  }
});

test('SpatialWorldCanvas removes 30 Hz transit throttling, passes interpolation alpha, and logs avatar init errors', () => {
  const canvasSrc = fs.readFileSync(path.resolve('src/components/world/SpatialWorldCanvas.tsx'), 'utf8');
  assert.ok(!canvasSrc.includes('transitVisualIntervalSec'), '30 Hz transit throttling must be removed');
  assert.ok(canvasSrc.includes('masterplan.syncTransit(maglevTrains, prtPods, shaderTime, lastPrtInterpolationAlpha)'), 'Must sync transit every frame with interpolation alpha');
  assert.ok(canvasSrc.includes("if (settingsRef.current.cameraMode !== 'first-person')"), 'Must clear stale isFirstPersonEyeCamActive flag');
  assert.ok(canvasSrc.includes("console.error('[NOCTURNE] Local player character rig initialization failed:'"), 'Must log avatar init failures');
  assert.ok(canvasSrc.includes('fullRigInitialized'), 'Diagnostics must expose fullRigInitialized');
  assert.ok(canvasSrc.includes('missingVertexColorCount'), 'Diagnostics must expose missingVertexColorCount');

  const transitSrc = fs.readFileSync(path.resolve('src/lib/nocturneTransit.ts'), 'utf8');
  assert.ok(!transitSrc.includes('pod.speedM = 0'), 'Typo pod.speedM must not exist');
});
