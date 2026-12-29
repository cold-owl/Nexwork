import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_THIRD_PERSON_DISTANCE_M,
  MAX_THIRD_PERSON_DISTANCE_M,
  MIN_THIRD_PERSON_DISTANCE_M,
  THIRD_PERSON_CAMERA_PADDING_M,
  THIRD_PERSON_LOOK_HEIGHT_M,
  THIRD_PERSON_MIN_HEIGHT_ABOVE_GROUND_M,
  clampThirdPersonBoomPitch,
  clampThirdPersonDistance,
  computeSafeThirdPersonDistance,
  createInitialThirdPersonCameraState,
  dampAngleRad,
  intersectSegmentAABB,
  isWalkingCameraMode,
  playerPitchToBoomPitch,
  stepThirdPersonCamera,
} from './thirdPersonCamera';
import type { AABBCollider, DoorState } from './nocturnePhysics';

function makeWall(id: string, minX: number, maxX: number, minY: number, maxY: number, minZ: number, maxZ: number, doorId?: string): AABBCollider {
  return { id, category: doorId ? 'door' : 'wall', minX, maxX, minY, maxY, minZ, maxZ, doorId };
}

test('distance and pitch clamping reject out-of-range and invalid inputs', () => {
  assert.equal(clampThirdPersonDistance(undefined), DEFAULT_THIRD_PERSON_DISTANCE_M);
  assert.equal(clampThirdPersonDistance(Number.NaN), DEFAULT_THIRD_PERSON_DISTANCE_M);
  assert.equal(clampThirdPersonDistance(0.5), MIN_THIRD_PERSON_DISTANCE_M);
  assert.equal(clampThirdPersonDistance(42), MAX_THIRD_PERSON_DISTANCE_M);
  assert.equal(clampThirdPersonDistance(6.456), 6.46);

  assert.ok(clampThirdPersonBoomPitch(-5) > -1);
  assert.ok(clampThirdPersonBoomPitch(5) < Math.PI / 2);
  assert.ok(playerPitchToBoomPitch(0) > 0, 'neutral look gives slight elevated over-shoulder tilt');
  assert.ok(playerPitchToBoomPitch(0.4) < playerPitchToBoomPitch(0), 'looking up drops boom pitch');
  assert.ok(playerPitchToBoomPitch(-0.4) > playerPitchToBoomPitch(0), 'looking down raises boom pitch');

  assert.equal(isWalkingCameraMode('first-person'), true);
  assert.equal(isWalkingCameraMode('third-person'), true);
  assert.equal(isWalkingCameraMode('orbit'), false);
});

test('smooth follow and shortest-arc yaw rotation across ±PI boundary', () => {
  let state = createInitialThirdPersonCameraState(
    { x: 0, y: 0, z: 0, yaw: Math.PI - 0.1, pitch: 0 },
    5.0,
  );

  // Move player forward & wrap yaw slightly across +PI -> -PI
  const targetYaw = -Math.PI + 0.1;
  state = stepThirdPersonCamera(
    state,
    {
      playerX: 4,
      playerY: 0,
      playerZ: 0,
      playerYaw: targetYaw,
      playerPitch: 0,
      configuredDistanceM: 5.0,
      reducedMotion: false,
    },
    [],
    0.05,
  );

  assert.ok(state.focusX > 0 && state.focusX < 4, 'follow smoothly interpolates toward player');
  assert.equal(state.settled, false);
  // Shortest arc from +PI - 0.1 to -PI + 0.1 is +0.2 rad (passes through PI, NOT 0!)
  assert.ok(Math.abs(state.yaw) > 2.8, `expected shortest arc near ±PI, got ${state.yaw}`);

  // Stepping several frames converges smoothly
  for (let i = 0; i < 40; i++) {
    state = stepThirdPersonCamera(
      state,
      {
        playerX: 4,
        playerY: 0,
        playerZ: 0,
        playerYaw: targetYaw,
        playerPitch: 0,
        configuredDistanceM: 5.0,
        reducedMotion: false,
      },
      [],
      0.05,
    );
  }
  assert.ok(Math.abs(state.focusX - 4) < 0.05);
  assert.equal(state.settled, true);

  const damped = dampAngleRad(Math.PI - 0.05, -Math.PI + 0.05, 10, 0.016);
  assert.ok(Math.abs(damped) > 3.0);
});

test('AABB collision avoidance keeps camera outside walls and respects open doors', () => {
  const origin = { x: 0, y: THIRD_PERSON_LOOK_HEIGHT_M, z: 0 };
  const target = { x: 0, y: THIRD_PERSON_LOOK_HEIGHT_M, z: -6 };
  const wall = makeWall('w1', -5, 5, 0, 6, -3.0, -2.5);

  const hitT = intersectSegmentAABB(origin, target, wall, THIRD_PERSON_CAMERA_PADDING_M);
  assert.ok(hitT !== null && hitT > 0 && hitT < 1);
  // Wall front face is at z = -2.5; expanded by 0.35 -> stops at z = -2.15
  const stopZ = origin.z + (target.z - origin.z) * hitT;
  assert.ok(Math.abs(stopZ - (-2.5 + THIRD_PERSON_CAMERA_PADDING_M)) < 0.01);

  const blocked = computeSafeThirdPersonDistance(origin, target, [wall]);
  assert.equal(blocked.hit, true);
  assert.equal(blocked.hitColliderId, 'w1');
  assert.ok(blocked.safeDistanceM < 2.5);

  // Open door lets camera pass through cleanly
  const doorCollider = makeWall('d1', -2, 2, 0, 3, -2.2, -2.0, 'door:main');
  const closedMap = new Map<string, DoorState>([
    ['door:main', { id: 'door:main', centerX: 0, centerY: 0, centerZ: -2.1, slideAxis: 'x', widthM: 4, heightM: 3, autoOpenRadiusM: 4, openProgress: 0.1, manualOpen: false, collider: doorCollider }],
  ]);
  const openMap = new Map<string, DoorState>([
    ['door:main', { id: 'door:main', centerX: 0, centerY: 0, centerZ: -2.1, slideAxis: 'x', widthM: 4, heightM: 3, autoOpenRadiusM: 4, openProgress: 0.95, manualOpen: true, collider: doorCollider }],
  ]);
  assert.equal(computeSafeThirdPersonDistance(origin, target, [doorCollider], { doorMap: closedMap }).hit, true);
  assert.equal(computeSafeThirdPersonDistance(origin, target, [doorCollider], { doorMap: openMap }).hit, false);
});

test('asymmetric obstruction recovery pulls in immediately and eases out gradually', () => {
  const wall = makeWall('behind', -5, 5, 0, 8, -2.6, -2.2);
  let state = createInitialThirdPersonCameraState(
    { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 },
    6.0,
    [],
  );
  assert.equal(state.obstructed, false);
  assert.equal(state.currentDistanceM, 6.0);

  // Wall suddenly appears behind the player: pull in immediately on first frame
  state = stepThirdPersonCamera(
    state,
    {
      playerX: 0,
      playerY: 0,
      playerZ: 0,
      playerYaw: 0,
      playerPitch: 0,
      configuredDistanceM: 6.0,
      reducedMotion: false,
    },
    [wall],
    0.016,
  );
  assert.equal(state.obstructed, true);
  assert.ok(state.currentDistanceM <= state.safeDistanceM + 0.001, 'camera must not clip behind wall');
  assert.ok(state.camZ > -2.2, 'camera stays strictly in front of wall face');
  const pulledDist = state.currentDistanceM;

  // Wall disappears: camera recovers gradually (does NOT teleport back to 6.0 in 16ms)
  const recoveredOneFrame = stepThirdPersonCamera(
    state,
    {
      playerX: 0,
      playerY: 0,
      playerZ: 0,
      playerYaw: 0,
      playerPitch: 0,
      configuredDistanceM: 6.0,
      reducedMotion: false,
    },
    [],
    0.016,
  );
  assert.equal(recoveredOneFrame.obstructed, false);
  assert.ok(recoveredOneFrame.currentDistanceM > pulledDist, 'begins easing back out');
  assert.ok(recoveredOneFrame.currentDistanceM < 5.0, 'recovery is gradual rather than instant snap');

  // After ~2s unobstructed, camera converges back to configured distance without overshoot
  let settled = recoveredOneFrame;
  for (let i = 0; i < 40; i++) {
    settled = stepThirdPersonCamera(
      settled,
      {
        playerX: 0,
        playerY: 0,
        playerZ: 0,
        playerYaw: 0,
        playerPitch: 0,
        configuredDistanceM: 6.0,
        reducedMotion: false,
      },
      [],
      0.05,
    );
  }
  assert.ok(Math.abs(settled.currentDistanceM - 6.0) < 0.02);
  assert.ok(settled.currentDistanceM <= 6.0 + 1e-6);
});

test('reduced motion snaps instantly without lag while preserving wall collision and floor clearance', () => {
  const wall = makeWall('w_rm', -5, 5, 0, 8, -2.5, -2.1);
  const start = createInitialThirdPersonCameraState(
    { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 },
    5.5,
    [],
  );

  const snapped = stepThirdPersonCamera(
    start,
    {
      playerX: 12,
      playerY: 0,
      playerZ: 0,
      playerYaw: Math.PI * 0.5,
      playerPitch: 0.9, // looking way up -> boom tries to dip low
      configuredDistanceM: 5.5,
      reducedMotion: true,
    },
    [],
    0.016,
  );
  assert.equal(snapped.focusX, 12);
  assert.equal(snapped.yaw, Math.PI * 0.5);
  assert.equal(snapped.currentDistanceM, 5.5);
  assert.ok(snapped.camY >= THIRD_PERSON_MIN_HEIGHT_ABOVE_GROUND_M, 'camera stays above ground plane');

  // Reduced motion still enforces wall collision safety immediately
  const rmBlocked = stepThirdPersonCamera(
    start,
    {
      playerX: 0,
      playerY: 0,
      playerZ: 0,
      playerYaw: 0,
      playerPitch: 0,
      configuredDistanceM: 5.5,
      reducedMotion: true,
    },
    [wall],
    0.016,
  );
  assert.equal(rmBlocked.obstructed, true);
  assert.ok(rmBlocked.camZ > -2.1);
});

test('low curbs and railings do not cause jerky boom snaps', () => {
  const origin = { x: 0, y: THIRD_PERSON_LOOK_HEIGHT_M, z: 0 };
  const target = { x: 0, y: THIRD_PERSON_LOOK_HEIGHT_M, z: -5 };
  const curb: AABBCollider = { id: 'c1', category: 'curb', minX: -5, maxX: 5, minY: 0, maxY: 2.0, minZ: -2.0, maxZ: -1.6 };
  const rail: AABBCollider = { id: 'r1', category: 'railing', minX: -5, maxX: 5, minY: 0, maxY: 2.0, minZ: -2.0, maxZ: -1.6 };
  assert.equal(computeSafeThirdPersonDistance(origin, target, [curb, rail]).hit, false);
});
