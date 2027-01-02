import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DASH_DURATION_SEC,
  PLAYER_EYE_HEIGHT_M,
  PLAYER_HEIGHT_M,
  PLAYER_RADIUS_M,
  RUN_SPEED_MPS,
  VEHICLE_COLLISION_RADIUS_M,
  VEHICLE_COAST_DECEL_MPS2,
  VEHICLE_MAX_SPEED_MPS,
  WALK_SPEED_MPS,
  callElevatorToFloor,
  createInitialPlayerState,
  interpolatePlayerPhysicsState,
  stepPlayerPhysics,
  type PhysicsWorld,
} from './nocturnePhysics';
import {
  MEGABUILDING_SPECS,
  buildMasterPhysicsWorld,
  getMegabuildingSpec,
  getPlazaSpawnWorld,
  locatePlayerInWorld,
} from './nocturneBuildingSpecs';

function makeEmptyWorld(): PhysicsWorld {
  return { colliders: [], stairs: [], doors: [], elevators: [], groundY: 0 };
}

test('human capsule constants match Parts VII spec exactly', () => {
  assert.equal(PLAYER_HEIGHT_M, 1.72);
  assert.equal(PLAYER_EYE_HEIGHT_M, 1.64);
  assert.equal(PLAYER_RADIUS_M, 0.3);
  assert.equal(WALK_SPEED_MPS, 1.4);
  assert.equal(RUN_SPEED_MPS, 3.0);
});

test('Check 1 & 12: exact walk (1.4 m/s) and run (3.0 m/s) speeds hold across frames; wall blocks and slides', () => {
  const world = makeEmptyWorld();
  let p = createInitialPlayerState(0, 0, 0, 0); // yaw 0 faces +Z
  for (let i = 0; i < 60; i++) {
    p = stepPlayerPhysics(p, { moveX: 0, moveZ: 1, run: false }, world, 1 / 60);
  }
  assert.ok(Math.abs(p.z - WALK_SPEED_MPS) < 0.03, `walk distance expected ~1.4m, got ${p.z}`);
  assert.equal(p.grounded, true);

  let pr = createInitialPlayerState(0, 0, 0, 0);
  for (let i = 0; i < 60; i++) {
    pr = stepPlayerPhysics(pr, { moveX: 0, moveZ: 1, run: true }, world, 1 / 60);
  }
  assert.ok(Math.abs(pr.z - RUN_SPEED_MPS) < 0.03, `run distance expected ~3.0m, got ${pr.z}`);

  // Wall at z = 2.0 stops straight motion cleanly
  world.colliders.push({
    id: 'wall-z',
    category: 'wall',
    minX: -10,
    maxX: 10,
    minY: 0,
    maxY: 4,
    minZ: 2,
    maxZ: 3,
  });
  let pw = createInitialPlayerState(0, 0, 0, 0);
  for (let i = 0; i < 120; i++) {
    pw = stepPlayerPhysics(pw, { moveX: -0.5, moveZ: 1, run: true }, world, 1 / 60);
  }
  assert.ok(pw.z <= 2.0 - PLAYER_RADIUS_M + 0.01, `player phased into wall: z=${pw.z}`);
  assert.ok(pw.x > 0.5, `player should slide diagonally along wall: x=${pw.x}`);
});

test('Check 2: diagonal push into corner causes zero jitter or tunneling', () => {
  const world = makeEmptyWorld();
  world.colliders.push(
    { id: 'w1', category: 'wall', minX: -5, maxX: 5, minY: 0, maxY: 4, minZ: 2, maxZ: 3 },
    { id: 'w2', category: 'wall', minX: 2, maxX: 3, minY: 0, maxY: 4, minZ: -5, maxZ: 5 },
  );
  let p = createInitialPlayerState(0, 0, 0, 0);
  // Move diagonally toward (+X, +Z) corner using strafe left (-1) + forward (+1)
  for (let i = 0; i < 180; i++) {
    p = stepPlayerPhysics(p, { moveX: -1, moveZ: 1, run: true }, world, 1 / 60);
  }
  assert.ok(p.x <= 2 - PLAYER_RADIUS_M + 0.02, `corner tunnel X: ${p.x}`);
  assert.ok(p.z <= 2 - PLAYER_RADIUS_M + 0.02, `corner tunnel Z: ${p.z}`);
});

test('Check 3 & 4: closed door blocks movement; open door permits clean passage', () => {
  const world = makeEmptyWorld();
  const doorCol = {
    id: 'door-col',
    category: 'door' as const,
    doorId: 'd1',
    minX: -2,
    maxX: 2,
    minY: 0,
    maxY: 3,
    minZ: 5,
    maxZ: 5.5,
  };
  world.colliders.push(doorCol);
  world.doors.push({
    id: 'd1',
    centerX: 0,
    centerY: 0,
    centerZ: 5.25,
    slideAxis: 'x',
    widthM: 4,
    heightM: 3,
    autoOpenRadiusM: 0, // disable auto-open for explicit closed check
    openProgress: 0,
    manualOpen: false,
    collider: doorCol,
  });

  // Closed door blocks
  let pClosed = createInitialPlayerState(0, 0, 3.5, 0);
  for (let i = 0; i < 90; i++) {
    pClosed = stepPlayerPhysics(pClosed, { moveX: 0, moveZ: 1, run: true }, world, 1 / 60);
  }
  assert.ok(pClosed.z <= 5 - PLAYER_RADIUS_M + 0.02, `closed door allowed passage: z=${pClosed.z}`);

  // Open door permits clean passage
  world.doors[0].manualOpen = true;
  for (let i = 0; i < 120; i++) {
    pClosed = stepPlayerPhysics(pClosed, { moveX: 0, moveZ: 1, run: true }, world, 1 / 60);
  }
  assert.ok(pClosed.z > 6.5, `open door failed to allow passage: z=${pClosed.z}`);
});

test('Check 5, 6 & 7: stairs climb smoothly to L2 balcony; balcony railing blocks falling off', () => {
  const world = makeEmptyWorld();
  // L2 balcony slab at y = 5.0
  world.colliders.push({
    id: 'slab-l2',
    category: 'floor',
    minX: -6,
    maxX: 6,
    minY: 4.5,
    maxY: 5.0,
    minZ: 10,
    maxZ: 20,
  });
  // Railing on far edge of balcony
  world.colliders.push({
    id: 'rail-south',
    category: 'railing',
    minX: -6,
    maxX: 6,
    minY: 5.0,
    maxY: 6.1,
    minZ: 19.7,
    maxZ: 20.0,
  });
  // Staircase from z=0 (y=0) to z=10 (y=5.0)
  world.stairs.push({
    id: 'stair-up',
    minX: -2,
    maxX: 2,
    minZ: 0,
    maxZ: 10,
    axis: 'z',
    startY: 0,
    endY: 5.0,
  });

  let p = createInitialPlayerState(0, 0, -0.5, 0);
  // Walk up staircase onto balcony and push into far railing
  for (let i = 0; i < 600; i++) {
    p = stepPlayerPhysics(p, { moveX: 0, moveZ: 1, run: true }, world, 1 / 60);
  }
  assert.ok(Math.abs(p.y - 5.0) < 0.05, `expected landing on L2 at y=5.0, got ${p.y}`);
  assert.equal(p.grounded, true);
  assert.ok(p.z <= 19.7 - PLAYER_RADIUS_M + 0.02, `railing allowed falling off edge: z=${p.z}`);
});

test('Check 8 & 9: furniture blocks player; low ceiling prevents upward clipping', () => {
  const world = makeEmptyWorld();
  world.colliders.push(
    { id: 'desk', category: 'furniture', minX: -1, maxX: 1, minY: 0, maxY: 0.85, minZ: 2, maxZ: 3 },
    { id: 'low-ceil', category: 'ceiling', minX: -5, maxX: 5, minY: 2.0, maxY: 2.4, minZ: -5, maxZ: 5 },
  );
  let p = createInitialPlayerState(0, 0, 0, 0);
  for (let i = 0; i < 90; i++) {
    p = stepPlayerPhysics(p, { moveX: 0, moveZ: 1, run: false }, world, 1 / 60);
  }
  assert.ok(p.z <= 2.0 - PLAYER_RADIUS_M + 0.02, `furniture allowed pass-through: z=${p.z}`);

  // Ceiling clamps player dropped slightly above maxFeetY = 2.0 - 1.72 = 0.28
  let pCeil = createInitialPlayerState(0, 0.5, -2, 0);
  pCeil.vy = 2.0;
  pCeil = stepPlayerPhysics(pCeil, { moveX: 0, moveZ: 0, run: false }, world, 1 / 60);
  assert.ok(pCeil.y <= 2.0 - PLAYER_HEIGHT_M + 0.01, `player clipped into ceiling: y=${pCeil.y}`);
});

test('Check 10: narrow corridor slides cleanly without getting stuck', () => {
  const world = makeEmptyWorld();
  // Corridor width 1.6 m (plenty for 0.6 m diameter player)
  world.colliders.push(
    { id: 'cor-l', category: 'wall', minX: -2, maxX: -0.8, minY: 0, maxY: 4, minZ: 0, maxZ: 12 },
    { id: 'cor-r', category: 'wall', minX: 0.8, maxX: 2, minY: 0, maxY: 4, minZ: 0, maxZ: 12 },
  );
  let p = createInitialPlayerState(0.2, 0, -1, 0);
  for (let i = 0; i < 360; i++) {
    p = stepPlayerPhysics(p, { moveX: -0.25, moveZ: 1, run: true }, world, 1 / 60);
  }
  assert.ok(p.z > 12, `player stuck in narrow corridor: z=${p.z}`);
});

test('Check 11: riding real elevator transitions floors physically without teleporting', () => {
  const world = makeEmptyWorld();
  world.elevators.push({
    id: 'el-1',
    label: 'Test Lift',
    districtId: 'central-nexus',
    minX: -2,
    maxX: 2,
    minZ: -2,
    maxZ: 2,
    doorSide: 'west',
    floors: [
      { index: 0, label: 'Ground', elevationY: 0 },
      { index: 1, label: 'Level 2', elevationY: 5.4 },
    ],
    currentY: 0,
    currentFloorIndex: 0,
    targetFloorIndex: 0,
    moving: false,
    doorProgress: 1,
    dwellTimerSec: 0,
  });

  let p = createInitialPlayerState(0, 0, 0, 0);
  // Step once to attach player to elevator floor
  p = stepPlayerPhysics(p, { moveX: 0, moveZ: 0, run: false }, world, 1 / 60);
  assert.equal(p.ridingElevatorId, 'el-1');

  // Request Level 2
  callElevatorToFloor(world.elevators[0], 1);
  // After 0.1s doors are closing, elevator hasn't teleported
  p = stepPlayerPhysics(p, { moveX: 0, moveZ: 0, run: false }, world, 0.1);
  assert.ok(p.y < 1.0, `elevator teleported instead of moving smoothly: y=${p.y}`);

  // Run simulation until arrival (~3.5 s total)
  for (let i = 0; i < 240; i++) {
    p = stepPlayerPhysics(p, { moveX: 0, moveZ: 0, run: false }, world, 1 / 60);
  }
  assert.ok(Math.abs(p.y - 5.4) < 0.05, `expected player on Level 2 at y=5.4, got ${p.y}`);
  assert.equal(world.elevators[0].moving, false);
  assert.equal(world.elevators[0].currentFloorIndex, 1);
});

test('grounded jump is one-shot, obeys gravity, and cannot be repeated in mid-air', () => {
  const world = makeEmptyWorld();
  const grounded = createInitialPlayerState(0, 0, 0, 0);
  const jumped = stepPlayerPhysics(
    grounded,
    { moveX: 0, moveZ: 0, run: false, jumpPressed: true },
    world,
    1 / 60,
  );
  assert.ok(jumped.y > grounded.y, `jump should raise the player, got y=${jumped.y}`);
  assert.ok(jumped.vy > 0, `jump should begin with upward velocity, got vy=${jumped.vy}`);
  assert.equal(jumped.grounded, false);

  const repeated = stepPlayerPhysics(
    jumped,
    { moveX: 0, moveZ: 0, run: false, jumpPressed: true },
    world,
    1 / 60,
  );
  const ordinary = stepPlayerPhysics(
    jumped,
    { moveX: 0, moveZ: 0, run: false, jumpPressed: false },
    world,
    1 / 60,
  );
  assert.ok(
    Math.abs(repeated.vy - ordinary.vy) < 1e-8,
    'a second jump request while airborne must not add another impulse',
  );
});

test('dash is a short impulse and the swept collision solver still blocks walls', () => {
  const world = makeEmptyWorld();
  let p = createInitialPlayerState(0, 0, 0, 0);
  p = stepPlayerPhysics(
    p,
    { moveX: 0, moveZ: 1, run: false, dashPressed: true, useAcceleration: true },
    world,
    1 / 60,
  );
  assert.ok(p.speedMps > RUN_SPEED_MPS, `dash should exceed run speed, got ${p.speedMps}`);
  assert.ok(p.dashRemainingSec > 0 && p.dashRemainingSec < DASH_DURATION_SEC);

  const blockedWorld = makeEmptyWorld();
  blockedWorld.colliders.push({
    id: 'dash-wall',
    category: 'wall',
    minX: -5,
    maxX: 5,
    minY: 0,
    maxY: 4,
    minZ: 1,
    maxZ: 2,
  });
  let blocked = createInitialPlayerState(0, 0, 0, 0);
  for (let i = 0; i < 24; i++) {
    blocked = stepPlayerPhysics(
      blocked,
      { moveX: 0, moveZ: 1, run: false, dashPressed: i === 0, useAcceleration: true },
      blockedWorld,
      1 / 60,
    );
  }
  assert.ok(
    blocked.z <= 1 - PLAYER_RADIUS_M + 0.02,
    `dash must not phase through the wall: z=${blocked.z}`,
  );
});

test('vehicle coasts down to a full stop when throttle is released', () => {
  const world = makeEmptyWorld();
  assert.equal(VEHICLE_COAST_DECEL_MPS2, 8.0);
  let vehicle = createInitialPlayerState(0, 0, 0, 0);
  for (let i = 0; i < 120; i++) {
    vehicle = stepPlayerPhysics(vehicle, { moveX: 0, moveZ: 1, run: false, vehicleMode: true, useAcceleration: true }, world, 1 / 60);
  }
  assert.ok(vehicle.speedMps > VEHICLE_MAX_SPEED_MPS - 0.5);
  for (let i = 0; i < 60; i++) {
    vehicle = stepPlayerPhysics(vehicle, { moveX: 0, moveZ: 0, run: false, vehicleMode: true, useAcceleration: true }, world, 1 / 60);
  }
  assert.ok(vehicle.speedMps < 23, "releasing W must noticeably reduce speed after one second");
  assert.ok(vehicle.speedMps > 20, "coasting should remain gradual, not instantly stop");
  for (let i = 0; i < 180; i++) {
    vehicle = stepPlayerPhysics(vehicle, { moveX: 0, moveZ: 0, run: false, vehicleMode: true, useAcceleration: true }, world, 1 / 60);
  }
  assert.ok(vehicle.speedMps < 0.15, "vehicle must stop without holding S");
});

test('vehicle render interpolation smooths fixed-step states and snaps teleports', () => {
  const previous = createInitialPlayerState(0, 0, 0, Math.PI - 0.1);
  const current = {
    ...previous, x: 0.1, z: 0.2, vx: 6, vz: 12, yaw: -Math.PI + 0.1, speedMps: Math.hypot(6, 12),
  };
  const halfway = interpolatePlayerPhysicsState(previous, current, 0.5);
  assert.ok(Math.abs(halfway.x - 0.05) < 1e-9);
  assert.ok(Math.abs(halfway.z - 0.1) < 1e-9);
  assert.ok(Math.abs(Math.abs(halfway.yaw) - Math.PI) < 1e-6, "yaw must interpolate across PI by the shortest arc");
  assert.ok(Math.abs(halfway.speedMps - Math.hypot(3, 6)) < 1e-9);
  const teleported = { ...current, x: 80, z: -120 };
  assert.equal(interpolatePlayerPhysicsState(current, teleported, 0.25), teleported);
});

test('hover vehicle has a distinct speed envelope, reverse, steering and wider collision footprint', () => {
  const world = makeEmptyWorld();
  let vehicle = createInitialPlayerState(0, 0, 0, 0);
  for (let i = 0; i < 90; i++) {
    vehicle = stepPlayerPhysics(
      vehicle,
      { moveX: 0, moveZ: 1, run: false, vehicleMode: true, useAcceleration: true },
      world,
      1 / 60,
    );
  }
  assert.ok(vehicle.speedMps > VEHICLE_MAX_SPEED_MPS - 0.5);
  assert.ok(vehicle.speedMps < VEHICLE_MAX_SPEED_MPS + 0.5);

  let reverse = createInitialPlayerState(0, 0, 0, 0);
  for (let i = 0; i < 60; i++) {
    reverse = stepPlayerPhysics(
      reverse,
      { moveX: 0, moveZ: -1, run: false, vehicleMode: true, useAcceleration: true },
      world,
      1 / 60,
    );
  }
  assert.ok(reverse.z < -1, `reverse throttle should move behind the player, z=${reverse.z}`);

  const collisionWorld = makeEmptyWorld();
  collisionWorld.colliders.push({
    id: 'vehicle-wall',
    category: 'wall',
    minX: -5,
    maxX: 5,
    minY: 0,
    maxY: 4,
    minZ: 5,
    maxZ: 6,
  });
  let blocked = createInitialPlayerState(0, 0, 0, 0);
  for (let i = 0; i < 120; i++) {
    blocked = stepPlayerPhysics(
      blocked,
      { moveX: 0, moveZ: 1, run: false, vehicleMode: true, useAcceleration: true },
      collisionWorld,
      1 / 60,
    );
  }
  assert.ok(
    blocked.z <= 5 - VEHICLE_COLLISION_RADIUS_M + 0.02,
    `vehicle radius must be respected by wall collision, z=${blocked.z}`,
  );

  const abilitiesDisabled = stepPlayerPhysics(
    createInitialPlayerState(0, 0, 0, 0),
    { moveX: 0, moveZ: 0, run: false, vehicleMode: true, jumpPressed: true, dashPressed: true },
    world,
    1 / 60,
  );
  assert.equal(abilitiesDisabled.dashRemainingSec, 0);
  assert.equal(abilitiesDisabled.y, 0);
});

test('all 9 real enclosed megabuildings let a human physically walk from plaza through auto-opening portal into atrium', () => {
  assert.equal(MEGABUILDING_SPECS.length, 9);
  const { physicsWorld, interactables } = buildMasterPhysicsWorld();
  assert.ok(physicsWorld.colliders.length > 200);
  assert.equal(
    physicsWorld.doors.filter((door) => door.id.endsWith(':door:main')).length,
    9,
    'Each building must retain its main portal door',
  );
  assert.equal(
    physicsWorld.doors.length,
    9 + MEGABUILDING_SPECS.reduce((sum, building) => sum + building.floors.length, 0),
    'Door registry must include one safe landing gate per elevator floor',
  );
  assert.equal(physicsWorld.elevators.length, 9);
  const expectedStairFlights = MEGABUILDING_SPECS.reduce(
    (sum, spec) => sum + Math.max(0, spec.floors.length - 1),
    0,
  );
  assert.equal(physicsWorld.stairs.length, expectedStairFlights);
  assert.ok(interactables.length >= 9 * 4);

  for (const b of MEGABUILDING_SPECS) {
    const spawn = getPlazaSpawnWorld(b.districtId);
    const locOutside = locatePlayerInWorld(spawn.x, spawn.y, spawn.z);
    assert.equal(locOutside.insideBuilding, false, `${b.districtId} spawn should start outside on plaza`);

    // Walk forward at run speed straight through the monumental portal door into the atrium
    let p = createInitialPlayerState(spawn.x, spawn.y, spawn.z, spawn.yaw);
    for (let i = 0; i < 16 * 60; i++) {
      p = stepPlayerPhysics(p, { moveX: 0, moveZ: 1, run: true }, physicsWorld, 1 / 60);
    }

    const locInside = locatePlayerInWorld(p.x, p.y, p.z);
    assert.equal(
      locInside.insideBuilding,
      true,
      `${b.districtId} failed to physically walk from plaza into building atrium (ended at x=${p.x.toFixed(1)}, z=${p.z.toFixed(1)})`,
    );
    assert.equal(locInside.districtId, b.districtId);
  }

  // Verify Central Nexus spec has distinct multi-floor rooms & railings
  const cn = getMegabuildingSpec('central-nexus');
  assert.ok(cn.floors.length >= 3);
  assert.ok(cn.rooms.length >= 5);
  assert.ok(cn.walls.some((w) => w.kind === 'railing'));
  assert.ok(cn.walls.some((w) => w.kind === 'partition'));
  assert.ok(cn.furniture.length >= 8);
});
