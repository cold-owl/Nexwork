import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_THIRD_PERSON_DISTANCE_M,
  MAX_THIRD_PERSON_DISTANCE_M,
  MIN_THIRD_PERSON_DISTANCE_M,
  THIRD_PERSON_CAMERA_PADDING_M,
  THIRD_PERSON_CAMERA_RADIUS_M,
  THIRD_PERSON_LOOK_HEIGHT_M,
  THIRD_PERSON_MIN_COLLISION_DISTANCE_M,
  THIRD_PERSON_MIN_HEIGHT_ABOVE_GROUND_M,
  THIRD_PERSON_SHOULDER_OFFSET_M,
  checkCameraVolumeClearance,
  clampThirdPersonBoomPitch,
  clampThirdPersonDistance,
  computeSafeThirdPersonDistance,
  createInitialThirdPersonCameraState,
  dampAngleRad,
  distancePointToAABB,
  intersectSegmentAABB,
  isPointInsideRawAABB,
  isWalkingCameraMode,
  playerPitchToBoomPitch,
  resolveThirdPersonCameraPose,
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

// Helper asserting final camera pose never penetrates ANY solid raw AABB (and keeps required radius when clearable)
function assertOutsideAllRawSolids(
  pos: { x: number; y: number; z: number },
  colliders: readonly AABBCollider[],
  label: string,
  minSurfaceClearanceM = 0,
) {
  for (const c of colliders) {
    if (c.category === 'curb' || c.category === 'railing') continue;
    assert.equal(
      isPointInsideRawAABB(pos, c),
      false,
      `${label}: final camera (${pos.x.toFixed(3)}, ${pos.y.toFixed(3)}, ${pos.z.toFixed(3)}) penetrated solid ${c.id}`,
    );
    const d = distancePointToAABB(pos, c);
    assert.ok(
      d >= minSurfaceClearanceM - 0.005,
      `${label}: final camera clearance ${d.toFixed(4)}m from ${c.id} < required ${minSurfaceClearanceM}m`,
    );
  }
}

test('minimum distance never overrides physical obstruction clearance', () => {
  // Wall face at z = -0.45m (only 0.10m of camera-radius-safe clearance behind z = 0!)
  const closeWall = makeWall('close', -4, 4, 0, 5, -0.7, -0.45);
  const origin = { x: 0, y: THIRD_PERSON_LOOK_HEIGHT_M, z: 0 };
  const ideal = { x: 0, y: THIRD_PERSON_LOOK_HEIGHT_M, z: -5 };

  // Even when caller asks for minDistanceM = 2.0, obstruction clearance wins unconditionally
  const col = computeSafeThirdPersonDistance(origin, ideal, [closeWall], { minDistanceM: 2.0 });
  assert.equal(col.hit, true);
  assert.equal(col.contracted, true);
  assert.ok(col.safeDistanceM <= col.hitDistanceM + 1e-6);
  assert.ok(col.safeDistanceM < 0.15, `expected contracted safe distance < 0.15m, got ${col.safeDistanceM}`);
  assert.ok(col.safeDistanceM < THIRD_PERSON_MIN_COLLISION_DISTANCE_M);

  // Verify final camera pose from both initial creation and stepped update
  const initState = createInitialThirdPersonCameraState(
    { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 },
    5.5,
    [closeWall],
  );
  assert.equal(initState.obstructed, true);
  assert.equal(initState.contracted, true);
  assertOutsideAllRawSolids(
    { x: initState.camX, y: initState.camY, z: initState.camZ },
    [closeWall],
    'close-wall init',
    THIRD_PERSON_CAMERA_RADIUS_M,
  );

  const stepped = stepThirdPersonCamera(
    initState,
    { playerX: 0, playerY: 0, playerZ: 0, playerYaw: 0, playerPitch: 0, configuredDistanceM: 5.5, reducedMotion: false },
    [closeWall],
    0.016,
  );
  assertOutsideAllRawSolids(
    { x: stepped.camX, y: stepped.camY, z: stepped.camZ },
    [closeWall],
    'close-wall step',
    THIRD_PERSON_CAMERA_RADIUS_M,
  );
});

test('thin walls never allow swept-volume tunneling regardless of thickness or follow distance', () => {
  const thinWall = makeWall('thin-paper', -4, 4, 0, 5, -1.22, -1.20); // 2 cm thick!
  const start = createInitialThirdPersonCameraState({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0 }, 8.0, []);
  for (const reducedMotion of [false, true]) {
    const next = stepThirdPersonCamera(
      start,
      { playerX: 0, playerY: 0, playerZ: 0, playerYaw: 0, playerPitch: 0, configuredDistanceM: 8.0, reducedMotion },
      [thinWall],
      0.016,
    );
    assert.equal(next.obstructed, true);
    assert.ok(next.camZ >= -1.20 + THIRD_PERSON_CAMERA_RADIUS_M - 0.005, `tunneled past thin wall: z=${next.camZ}`);
    assertOutsideAllRawSolids(
      { x: next.camX, y: next.camY, z: next.camZ },
      [thinWall],
      `thin-wall rm=${reducedMotion}`,
      THIRD_PERSON_CAMERA_RADIUS_M,
    );
  }
});

test('tight corners and narrow corridors contract shoulder offset and boom safely', () => {
  // Tight corner: back wall at z = -0.9, right wall at x = -0.55 (remember yaw=0 -> right is -X)
  const cornerWalls = [
    makeWall('corner-back', -4, 4, 0, 5, -1.3, -0.9),
    makeWall('corner-right', -0.95, -0.55, 0, 5, -3, 3),
  ];
  const cornerState = createInitialThirdPersonCameraState(
    { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 },
    5.0,
    cornerWalls,
  );
  assert.equal(cornerState.obstructed, true);
  assertOutsideAllRawSolids(
    { x: cornerState.camX, y: cornerState.camY, z: cornerState.camZ },
    cornerWalls,
    'tight corner',
    THIRD_PERSON_CAMERA_RADIUS_M,
  );
  assert.ok(
    Math.abs(cornerState.currentShoulderOffsetM ?? 0) <= THIRD_PERSON_SHOULDER_OFFSET_M,
    'shoulder offset contracts safely inside corner',
  );

  // Narrow corridor (1.0m total width: x in [-0.5, +0.5], player centered at x=0)
  const corridor = [
    makeWall('cor-l', -1.2, -0.5, 0, 4, -8, 8),
    makeWall('cor-r', 0.5, 1.2, 0, 4, -8, 8),
  ];
  let corState = createInitialThirdPersonCameraState({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0 }, 5.0, corridor);
  // Sweep full 360° yaw rotation inside narrow corridor — final camera must stay outside walls!
  for (let i = 0; i < 36; i++) {
    const yaw = (i / 36) * Math.PI * 2 - Math.PI;
    corState = stepThirdPersonCamera(
      corState,
      { playerX: 0, playerY: 0, playerZ: 0, playerYaw: yaw, playerPitch: 0, configuredDistanceM: 5.0, reducedMotion: false },
      corridor,
      0.033,
    );
    assertOutsideAllRawSolids(
      { x: corState.camX, y: corState.camY, z: corState.camZ },
      corridor,
      `narrow corridor yaw=${yaw.toFixed(2)}`,
      THIRD_PERSON_CAMERA_RADIUS_M,
    );
  }
});

test('door frames and closed doors never clip jambs, header, or closed leaf', () => {
  const doorCollider = makeWall('door-leaf', -0.6, 0.6, 0, 2.2, -1.65, -1.55, 'door:hall');
  const frame: AABBCollider[] = [
    makeWall('jamb-l', -1.4, -0.6, 0, 3.2, -1.8, -1.4),
    makeWall('jamb-r', 0.6, 1.4, 0, 3.2, -1.8, -1.4),
    makeWall('header', -1.4, 1.4, 2.2, 3.2, -1.8, -1.4),
    doorCollider,
  ];
  const closedDoors = new Map<string, DoorState>([
    ['door:hall', { id: 'door:hall', centerX: 0, centerY: 0, centerZ: -1.6, slideAxis: 'x', widthM: 1.2, heightM: 2.2, autoOpenRadiusM: 3, openProgress: 0.0, manualOpen: false, collider: doorCollider }],
  ]);
  const openDoors = new Map<string, DoorState>([
    ['door:hall', { id: 'door:hall', centerX: 0, centerY: 0, centerZ: -1.6, slideAxis: 'x', widthM: 1.2, heightM: 2.2, autoOpenRadiusM: 3, openProgress: 1.0, manualOpen: true, collider: doorCollider }],
  ]);

  const closedPose = createInitialThirdPersonCameraState(
    { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 },
    4.8,
    frame,
    { doorMap: closedDoors },
  );
  assert.equal(closedPose.obstructed, true);
  assert.ok(closedPose.camZ > -1.55 + THIRD_PERSON_CAMERA_RADIUS_M - 0.01);
  assertOutsideAllRawSolids({ x: closedPose.camX, y: closedPose.camY, z: closedPose.camZ }, frame, 'closed door', THIRD_PERSON_CAMERA_RADIUS_M);

  // Even when door opens, player slightly off-center must not clip jamb or header
  const openSolid = frame.filter((c) => c.id !== 'door-leaf');
  const openPose = createInitialThirdPersonCameraState(
    { x: -0.35, y: 0, z: 0, yaw: 0, pitch: -0.45 }, // looking down raises boom toward header
    4.8,
    frame,
    { doorMap: openDoors },
  );
  assertOutsideAllRawSolids({ x: openPose.camX, y: openPose.camY, z: openPose.camZ }, openSolid, 'open door frame', THIRD_PERSON_CAMERA_RADIUS_M);
});

test('low ceilings and vertical floor clamping never penetrate overhead geometry', () => {
  // Floor at y <= 0, ceiling at y = 2.15m (usable camera Y <= 1.80m)
  const room: AABBCollider[] = [
    { id: 'floor', category: 'floor', minX: -6, maxX: 6, minY: -0.4, maxY: 0, minZ: -6, maxZ: 6 },
    { id: 'ceiling', category: 'ceiling', minX: -6, maxX: 6, minY: 2.15, maxY: 2.55, minZ: -6, maxZ: 6 },
  ];

  // Looking strongly down pushes boom upward into the low ceiling
  const lookDown = createInitialThirdPersonCameraState(
    { x: 0, y: 0, z: 0, yaw: 0, pitch: -0.8 },
    5.0,
    room,
  );
  assert.equal(lookDown.obstructed, true);
  assertOutsideAllRawSolids({ x: lookDown.camX, y: lookDown.camY, z: lookDown.camZ }, room, 'low ceiling look down', THIRD_PERSON_CAMERA_RADIUS_M);

  // Looking strongly up drops boom below minY — vertical floor clamp revalidates against overhead overhang
  const overhang: AABBCollider[] = [
    { id: 'floor', category: 'floor', minX: -6, maxX: 6, minY: -0.4, maxY: 0, minZ: -6, maxZ: 6 },
    { id: 'overhang', category: 'ceiling', minX: -6, maxX: 6, minY: 1.75, maxY: 2.2, minZ: -6, maxZ: 6 },
  ];
  const crawlspace = createInitialThirdPersonCameraState(
    { x: 0, y: 0, z: 0, yaw: 0, pitch: 0.6 },
    5.0,
    overhang,
  );
  assertOutsideAllRawSolids({ x: crawlspace.camX, y: crawlspace.camY, z: crawlspace.camZ }, overhang, 'crawlspace fallback', THIRD_PERSON_CAMERA_RADIUS_M);
});

test('overlapping colliders produce deterministic collision results regardless of array order', () => {
  const overlapA = makeWall('box-a', -3, 3, 0, 5, -2.0, -1.5);
  const overlapB = makeWall('box-b', -3, 3, 0, 5, -2.0, -1.5); // exact tie
  const overlapC = makeWall('box-c', -3, 3, 0, 5, -2.4, -1.2); // closer outer layer

  const r1 = resolveThirdPersonCameraPose({ x: 0, y: THIRD_PERSON_LOOK_HEIGHT_M, z: 0 }, 0, 0.15, 5.0, THIRD_PERSON_SHOULDER_OFFSET_M, 0, [overlapA, overlapB, overlapC]);
  const r2 = resolveThirdPersonCameraPose({ x: 0, y: THIRD_PERSON_LOOK_HEIGHT_M, z: 0 }, 0, 0.15, 5.0, THIRD_PERSON_SHOULDER_OFFSET_M, 0, [overlapC, overlapB, overlapA]);
  assert.equal(r1.hitColliderId, r2.hitColliderId);
  assert.equal(r1.safeDistanceM, r2.safeDistanceM);
  assert.equal(r1.camX, r2.camX);
  assert.equal(r1.camY, r2.camY);
  assert.equal(r1.camZ, r2.camZ);

  // Tie-break between exact coincident boxes picks lexicographically smaller ID
  const tie1 = computeSafeThirdPersonDistance({ x: 0, y: 1.5, z: 0 }, { x: 0, y: 1.5, z: -4 }, [overlapB, overlapA]);
  const tie2 = computeSafeThirdPersonDistance({ x: 0, y: 1.5, z: 0 }, { x: 0, y: 1.5, z: -4 }, [overlapA, overlapB]);
  assert.equal(tie1.hitColliderId, 'box-a');
  assert.equal(tie2.hitColliderId, 'box-a');
});

test('hysteresis prevents repeated camera popping around obstruction boundaries', () => {
  const pillar = makeWall('pillar', -0.9, -0.1, 0, 4, -2.1, -1.6);
  let state = createInitialThirdPersonCameraState({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0 }, 5.0, []);
  const deltas: number[] = [];

  // Alternate 12 frames grazing the pillar edge and stepping slightly clear
  for (let i = 0; i < 12; i++) {
    const blocked = i % 2 === 0;
    const prevDist = state.currentDistanceM;
    state = stepThirdPersonCamera(
      state,
      { playerX: 0, playerY: 0, playerZ: 0, playerYaw: 0, playerPitch: 0, configuredDistanceM: 5.0, reducedMotion: false },
      blocked ? [pillar] : [],
      0.016,
    );
    if (blocked) {
      assertOutsideAllRawSolids({ x: state.camX, y: state.camY, z: state.camZ }, [pillar], `osc frame ${i}`, THIRD_PERSON_CAMERA_RADIUS_M);
    } else {
      // Expansion step during recovery hold must be small and damped — never popping wildly outward
      deltas.push(state.currentDistanceM - prevDist);
    }
  }
  const maxExpansionPop = Math.max(...deltas);
  assert.ok(maxExpansionPop < 0.12, `expected gentle damped recovery (< 0.12m/frame), got ${maxExpansionPop.toFixed(4)}m`);
  assert.ok(Math.max(...deltas) > 0, 'still smoothly begins recovering when clear');
});

test('checkCameraVolumeClearance returns promptly for empty, non-solid, and far-away colliders', () => {
  const t0 = performance.now();
  const empty = checkCameraVolumeClearance({ x: 0, y: 1.5, z: 0 }, []);
  assert.equal(empty.clear, true);
  assert.equal(empty.surfaceDistanceM, Infinity);
  assert.equal(empty.colliderId, null);

  const nonSolidOnly: AABBCollider[] = [
    { id: 'curb-only', category: 'curb', minX: -2, maxX: 2, minY: 0, maxY: 0.2, minZ: -2, maxZ: 2 },
  ];
  const nonSolidRes = checkCameraVolumeClearance({ x: 0, y: 1.5, z: 0 }, nonSolidOnly);
  assert.equal(nonSolidRes.clear, true);
  assert.equal(nonSolidRes.colliderId, null);

  const farWall: AABBCollider[] = [makeWall('far-wall', 900, 902, 0, 4, 900, 902)];
  const farRes = checkCameraVolumeClearance({ x: 0, y: 1.5, z: 0 }, farWall);
  assert.equal(farRes.clear, true);
  assert.equal(farRes.colliderId, 'far-wall');
  assert.ok(Math.abs(farRes.surfaceDistanceM - Math.hypot(900, 900)) < 1e-6);

  const elapsedMs = performance.now() - t0;
  assert.ok(elapsedMs < 200, `expected bounded clearance queries under 200ms, took ${elapsedMs.toFixed(1)}ms`);
});

