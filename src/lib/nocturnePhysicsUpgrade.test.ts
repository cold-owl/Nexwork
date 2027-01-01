import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_SLOPE_RAD,
  PLAYER_HEIGHT_M,
  PLAYER_RADIUS_M,
  SURFACE_PHYSICS_TABLE,
  TERMINAL_VELOCITY_MPS,
  VEHICLE_COLLISION_RADIUS_M,
  createInitialPlayerState,
  getSurfacePhysics,
  inferSurfaceType,
  interpolatePlayerPhysicsState,
  pushCapsuleOutOfCapsule3D,
  pushCircleOutOfAABBXZ,
  pushCircleOutOfConvexPolygonXZ,
  pushCircleOutOfCylinderXZ,
  pushCircleOutOfOBBXZ,
  stepPlayerPhysics,
  type PhysicsSurfaceType,
  type PhysicsWorld,
} from './nocturnePhysics';
import { buildMasterPhysicsWorld } from './nocturneBuildingSpecs';

function emptyWorld(overrides?: Partial<PhysicsWorld>): PhysicsWorld {
  return {
    colliders: [],
    stairs: [],
    doors: [],
    elevators: [],
    groundY: 0,
    ...overrides,
  };
}

describe('NOCTURNE Physics Upgrade: surfaces, colliders, slopes, wall sliding & stability', () => {
  it('defines complete physical properties and footstep classes for all 9 surface types', () => {
    const expected: PhysicsSurfaceType[] = [
      'futuristic-floor',
      'concrete',
      'metal-walkway',
      'glass',
      'wet',
      'grass',
      'stair',
      'ramp',
      'asphalt',
    ];
    for (const key of expected) {
      const props = getSurfacePhysics(key);
      assert.equal(props.surface, key);
      assert.ok(props.friction > 0 && props.friction <= 1.5);
      assert.ok(props.accelScale > 0 && props.accelScale <= 1.5);
      assert.ok(props.decelScale > 0 && props.decelScale <= 1.5);
      assert.ok(props.resistance >= 0 && props.resistance < 0.35);
      assert.ok(props.vehicleTraction > 0 && props.vehicleTraction <= 1.5);
      assert.ok(SURFACE_PHYSICS_TABLE[key] === props);
    }

    assert.equal(inferSurfaceType('park_lawn_01', 'floor'), 'grass');
    assert.equal(inferSurfaceType('reflecting_pool', 'water'), 'wet');
    assert.equal(inferSurfaceType('skybridge_deck', 'floor'), 'metal-walkway');
    assert.equal(inferSurfaceType('atrium_glass_floor', 'floor'), 'glass');
    assert.equal(inferSurfaceType('main_avenue_road', 'floor'), 'asphalt');
    assert.equal(inferSurfaceType('plaza_slab_north', 'floor'), 'concrete');
    assert.equal(inferSurfaceType('nexus_stair_1', 'floor'), 'stair');
    assert.equal(inferSurfaceType('entry_ramp_a', 'floor'), 'ramp');
    assert.equal(inferSurfaceType('hub_tile_0', 'floor'), 'futuristic-floor');
  });

  it('produces longer braking distances on wet/glass and gentle resistance on grass', () => {
    const runBrakingTest = (surface: PhysicsSurfaceType) => {
      const world = emptyWorld({ defaultGroundSurface: surface });
      let p = createInitialPlayerState(0, 0, 0, 0);
      // Accelerate to sprint
      for (let i = 0; i < 60; i++) {
        p = stepPlayerPhysics(
          p,
          { moveX: 0, moveZ: 1, run: true, pace: 'sprint', useAcceleration: true },
          world,
          1 / 60,
        );
      }
      const peakSpeed = p.speedMps;
      const brakeStartZ = p.z;
      for (let i = 0; i < 60; i++) {
        p = stepPlayerPhysics(
          p,
          { moveX: 0, moveZ: 0, run: false, pace: 'sprint', useAcceleration: true },
          world,
          1 / 60,
        );
      }
      return { peakSpeed, brakeDist: p.z - brakeStartZ, surface: p.groundSurface };
    };

    const concrete = runBrakingTest('concrete');
    const glass = runBrakingTest('glass');
    const wet = runBrakingTest('wet');
    const grass = runBrakingTest('grass');

    assert.equal(concrete.surface, 'concrete');
    assert.equal(wet.surface, 'wet');
    assert.ok(glass.brakeDist > concrete.brakeDist, `glass (${glass.brakeDist.toFixed(3)}) must brake longer than concrete (${concrete.brakeDist.toFixed(3)})`);
    assert.ok(wet.brakeDist > glass.brakeDist, `wet (${wet.brakeDist.toFixed(3)}) must brake longer than glass (${glass.brakeDist.toFixed(3)})`);
    assert.ok(grass.peakSpeed < concrete.peakSpeed - 0.5, `grass (${grass.peakSpeed.toFixed(2)}) must add steady-state resistance vs concrete (${concrete.peakSpeed.toFixed(2)})`);
  });

  it('scales vehicle acceleration and braking traction by surface', () => {
    const measureVehicleRun = (surface: PhysicsSurfaceType) => {
      const world = emptyWorld({ defaultGroundSurface: surface });
      let v = createInitialPlayerState(0, 0, 0, 0);
      for (let i = 0; i < 36; i++) {
        v = stepPlayerPhysics(v, { moveX: 0, moveZ: 1, run: false, vehicleMode: true, useAcceleration: true }, world, 1 / 60);
      }
      return v.speedMps;
    };
    const asphalt = measureVehicleRun('asphalt');
    const wet = measureVehicleRun('wet');
    assert.ok(asphalt > wet + 2.0, `asphalt (${asphalt.toFixed(2)}) should out-accelerate wet (${wet.toFixed(2)})`);
  });

  it('outputs unit contact normals across AABB, Cylinder, OBB, Capsule3D, and ConvexPolygon2D solvers', () => {
    const aabbRes = pushCircleOutOfAABBXZ(0, 0.85, 0.3, { minX: -2, maxX: 2, minZ: 1, maxZ: 2 });
    assert.equal(aabbRes.hit, true);
    assert.ok(Math.abs(Math.hypot(aabbRes.nx, aabbRes.nz) - 1) < 1e-6);
    assert.ok(aabbRes.nz < -0.99);
    assert.ok(aabbRes.z <= 0.7 + 1e-6);

    const cylRes = pushCircleOutOfCylinderXZ(1.2, 0, 0.3, { x: 0, z: 0, radius: 1.0 });
    assert.equal(cylRes.hit, true);
    assert.ok(Math.abs(Math.hypot(cylRes.nx, cylRes.nz) - 1) < 1e-6);
    assert.ok(cylRes.nx > 0.99);
    assert.ok(Math.abs(cylRes.x - 1.3) < 1e-6);

    const obbRes = pushCircleOutOfOBBXZ(0.4, 0.4, 0.3, {
      centerX: 0,
      centerZ: 0,
      rotY: Math.PI / 4,
      halfWidthM: 1.5,
      halfDepthM: 0.4,
    });
    assert.equal(obbRes.hit, true);
    assert.ok(Math.abs(Math.hypot(obbRes.nx, obbRes.nz) - 1) < 1e-6);

    const capRes = pushCapsuleOutOfCapsule3D(0, 0, 0.4, PLAYER_RADIUS_M, PLAYER_HEIGHT_M, {
      ax: -2,
      ay: 0.9,
      az: 0,
      bx: 2,
      by: 0.9,
      bz: 0,
      radius: 0.25,
    });
    assert.equal(capRes.hit, true);
    assert.ok(Math.abs(Math.hypot(capRes.nx, capRes.nz) - 1) < 1e-6);
    assert.ok(capRes.z >= 0.55 - 1e-5);

    // Overhead capsule safely above player head must NOT hit
    const capOverhead = pushCapsuleOutOfCapsule3D(0, 0, 0, PLAYER_RADIUS_M, PLAYER_HEIGHT_M, {
      ax: -2,
      ay: 3.0,
      az: 0,
      bx: 2,
      by: 3.0,
      bz: 0,
      radius: 0.2,
    });
    assert.equal(capOverhead.hit, false);

    // Test both CCW and CW convex hexagons
    const hexCCW = Array.from({ length: 6 }, (_, i) => ({
      x: Math.cos((i * Math.PI) / 3) * 1.2,
      z: Math.sin((i * Math.PI) / 3) * 1.2,
    }));
    const hexCW = [...hexCCW].reverse();
    const resCCW = pushCircleOutOfConvexPolygonXZ(1.25, 0, 0.3, { vertices: hexCCW });
    const resCW = pushCircleOutOfConvexPolygonXZ(1.25, 0, 0.3, { vertices: hexCW });
    assert.equal(resCCW.hit, true);
    assert.equal(resCW.hit, true);
    assert.ok(Math.abs(Math.hypot(resCCW.nx, resCCW.nz) - 1) < 1e-6);
    assert.ok(Math.abs(resCCW.x - resCW.x) < 1e-6 && Math.abs(resCCW.z - resCW.z) < 1e-6);
  });

  it('blocks player on extended shapes and evaluates non-solid TriggerVolumes cleanly', () => {
    const world = emptyWorld({
      cylinders: [{ id: 'pillar-cyl', category: 'pillar', x: 0, z: 2.5, radius: 0.6, minY: 0, maxY: 4 }],
      orientedBoxes: [{ id: 'angled-wall', category: 'wall', centerX: 5, centerZ: 3, rotY: Math.PI / 4, halfWidthM: 2, halfDepthM: 0.3, minY: 0, maxY: 3 }],
      capsules: [{ id: 'guardrail-cap', category: 'railing', ax: -6, ay: 0.9, az: 2.5, bx: -3, by: 0.9, bz: 2.5, radius: 0.2 }],
      convexVolumes: [{
        id: 'hex-kiosk',
        category: 'furniture',
        vertices: [
          { x: 9, z: 2 },
          { x: 10.5, z: 2 },
          { x: 11, z: 3.2 },
          { x: 10, z: 4.2 },
          { x: 8.5, z: 3.2 },
        ],
        minY: 0,
        maxY: 2.5,
      }],
      triggers: [
        { id: 'portal-zone', minX: -1.5, maxX: 1.5, minY: 0, maxY: 3, minZ: 0.6, maxZ: 2.0, kind: 'portal' },
      ],
    });

    let p = createInitialPlayerState(0, 0, 0, 0);
    let sawPortal = false;
    for (let i = 0; i < 120; i++) {
      p = stepPlayerPhysics(p, { moveX: 0, moveZ: 1, run: true, pace: 'run', useAcceleration: true }, world, 1 / 60);
      if (p.activeTriggerIds?.includes('portal-zone')) sawPortal = true;
    }
    assert.equal(sawPortal, true, 'non-solid trigger volume must fire when entered');
    assert.ok(p.z <= 2.5 - 0.6 - PLAYER_RADIUS_M + 0.02, `cylinder pillar failed to block player: z=${p.z}`);
    assert.ok(p.lastContactNormalZ !== undefined && p.lastContactNormalZ < -0.5);

    // Check horizontal capsule rail blocks player without passing through
    let pCap = createInitialPlayerState(-4.5, 0, 0, 0);
    for (let i = 0; i < 90; i++) {
      pCap = stepPlayerPhysics(pCap, { moveX: 0, moveZ: 1, run: true, pace: 'run', useAcceleration: true }, world, 1 / 60);
    }
    assert.ok(pCap.z <= 2.5 - 0.2 - PLAYER_RADIUS_M + 0.03, `capsule rail failed to block: z=${pCap.z}`);

    // Check rotated 45° OBB deflects player laterally along the wall instead of penetrating straight through (5, 3)
    let pObb = createInitialPlayerState(5, 0, 0, 0);
    let minClearanceAtWall = Infinity;
    for (let i = 0; i < 90; i++) {
      pObb = stepPlayerPhysics(pObb, { moveX: 0, moveZ: 1, run: true, pace: 'run', useAcceleration: true }, world, 1 / 60);
      if (Math.abs(pObb.z - 3.0) < 0.25) {
        minClearanceAtWall = Math.min(minClearanceAtWall, Math.abs(pObb.x - 5.0));
      }
    }
    assert.ok(minClearanceAtWall > 0.3 || pObb.z < 3.0, `rotated OBB allowed straight penetration at (5,3): x=${pObb.x}, z=${pObb.z}`);

    // Check convex polygon kiosk blocks player
    let pHex = createInitialPlayerState(9.75, 0, 0, 0);
    for (let i = 0; i < 90; i++) {
      pHex = stepPlayerPhysics(pHex, { moveX: 0, moveZ: 1, run: true, pace: 'run', useAcceleration: true }, world, 1 / 60);
    }
    assert.ok(pHex.z <= 2.0 - PLAYER_RADIUS_M + 0.03, `convex kiosk failed to block player: z=${pHex.z}`);
  });

  it('enforces MAX_SLOPE_RAD on decks and simplified triangles; holds stationary on gentle slopes', () => {
    const world = emptyWorld({
      orientedDecks: [
        // Gentle ramp: rise 2m over 10m = 11.3 deg (< 36 deg)
        { id: 'gentle_ramp', centerX: 0, centerZ: 5, rotY: 0, halfWidthM: 3, halfLengthM: 5, startY: 0, endY: 2.0, surface: 'ramp' },
        // Steep impassable ramp: rise 10m over 8m = 51.3 deg (> 36 deg)
        { id: 'steep_ramp', centerX: 12, centerZ: 4, rotY: 0, halfWidthM: 3, halfLengthM: 4, startY: 0, endY: 10.0, surface: 'ramp' },
      ],
      triangles: [
        // Walkable triangle slope (rise 1m over 6m = 9.5 deg)
        {
          id: 'tri_walkable',
          a: { x: -12, y: 0, z: 0 },
          b: { x: -6, y: 0, z: 0 },
          c: { x: -9, y: 1.0, z: 6 },
          surface: 'concrete',
        },
        // Steep impassable triangle (rise 8m over 4m = 63 deg)
        {
          id: 'tri_steep',
          a: { x: -22, y: 0, z: 0 },
          b: { x: -16, y: 0, z: 0 },
          c: { x: -19, y: 8.0, z: 4 },
          surface: 'concrete',
        },
      ],
    });

    // Walk up gentle ramp and stop halfway
    let pGentle = createInitialPlayerState(0, 0, -0.5, 0);
    for (let i = 0; i < 65; i++) {
      pGentle = stepPlayerPhysics(pGentle, { moveX: 0, moveZ: 1, run: true, pace: 'run', useAcceleration: true }, world, 1 / 60);
    }
    assert.ok(pGentle.y > 0.6 && pGentle.y < 1.9, `expected partway up gentle ramp, got y=${pGentle.y}`);
    assert.ok(pGentle.groundNormalY !== undefined && pGentle.groundNormalY >= Math.cos(MAX_SLOPE_RAD));
    const heldZ = pGentle.z;
    const heldY = pGentle.y;
    for (let i = 0; i < 60; i++) {
      pGentle = stepPlayerPhysics(pGentle, { moveX: 0, moveZ: 0, run: false, pace: 'run', useAcceleration: true }, world, 1 / 60);
    }
    assert.ok(Math.abs(pGentle.y - heldY) < 0.08 && Math.abs(pGentle.z - heldZ) < 0.35, 'gentle slope must not slide stationary player down');

    // Steep deck > MAX_SLOPE_RAD must NOT lift player up
    let pSteep = createInitialPlayerState(12, 0, -0.5, 0);
    for (let i = 0; i < 90; i++) {
      pSteep = stepPlayerPhysics(pSteep, { moveX: 0, moveZ: 1, run: true, pace: 'run', useAcceleration: true }, world, 1 / 60);
    }
    assert.equal(pSteep.y, 0, `steep deck > MAX_SLOPE_RAD must be rejected, got y=${pSteep.y}`);

    // Walkable triangle supports player; steep triangle is rejected
    let pTri = createInitialPlayerState(-9, 0, 0.5, 0);
    for (let i = 0; i < 40; i++) {
      pTri = stepPlayerPhysics(pTri, { moveX: 0, moveZ: 1, run: false, pace: 'walk', useAcceleration: true }, world, 1 / 60);
    }
    assert.ok(pTri.y > 0.25, `walkable triangle should support player, got y=${pTri.y}`);

    let pTriSteep = createInitialPlayerState(-19, 0, 0.5, 0);
    for (let i = 0; i < 30; i++) {
      pTriSteep = stepPlayerPhysics(pTriSteep, { moveX: 0, moveZ: 1, run: false, pace: 'walk', useAcceleration: true }, world, 1 / 60);
    }
    assert.equal(pTriSteep.y, 0, `steep triangle > MAX_SLOPE_RAD must be rejected, got y=${pTriSteep.y}`);
  });

  it('preserves tangential speed when wall-sliding and stabilizes overlapping multi-collider corners', () => {
    const world = emptyWorld({
      colliders: [
        { id: 'slide-wall', category: 'wall', minX: -20, maxX: 20, minY: 0, maxY: 4, minZ: 1.5, maxZ: 2.0 },
      ],
    });
    let p = createInitialPlayerState(0, 0, 1.0, 0);
    // Push 45-degree diagonal toward wall (+Z) and left (-X => moveX: -1 gives +X world dir)
    for (let i = 0; i < 120; i++) {
      p = stepPlayerPhysics(p, { moveX: -1, moveZ: 1, run: true, pace: 'run', useAcceleration: true }, world, 1 / 60);
    }
    assert.ok(p.z <= 1.5 - PLAYER_RADIUS_M + 0.015, `wall slide penetrated wall: z=${p.z}`);
    // Expected tangential component at 45° of 5.5 m/s is ~3.89 m/s
    assert.ok(p.speedMps > 3.2, `wall slide should retain tangential velocity, got ${p.speedMps.toFixed(2)} m/s`);

    // Overlapping cluster / acute wedge
    const wedgeWorld = emptyWorld({
      colliders: [
        { id: 'w-a', category: 'wall', minX: -5, maxX: 5, minY: 0, maxY: 4, minZ: 2.0, maxZ: 2.5 },
        { id: 'w-b', category: 'wall', minX: 2.0, maxX: 2.5, minY: 0, maxY: 4, minZ: -5, maxZ: 5 },
        { id: 'w-overlap', category: 'pillar', minX: 1.7, maxX: 2.4, minY: 0, maxY: 4, minZ: 1.7, maxZ: 2.4 },
      ],
    });
    let pw = createInitialPlayerState(0.5, 0, 0.5, 0);
    for (let i = 0; i < 180; i++) {
      pw = stepPlayerPhysics(pw, { moveX: -1, moveZ: 1, run: true, pace: 'sprint', useAcceleration: true }, wedgeWorld, 1 / 60);
    }
    assert.ok(Number.isFinite(pw.x) && Number.isFinite(pw.z));
    assert.ok(pw.x <= 2.0 - PLAYER_RADIUS_M + 0.03);
    assert.ok(pw.z <= 2.0 - PLAYER_RADIUS_M + 0.03);
  });

  it('preserves airborne momentum during jumps and detects elevated ledge drops', () => {
    const world = emptyWorld({
      colliders: [
        { id: 'ledge', category: 'floor', minX: -5, maxX: 5, minY: 2.5, maxY: 3.0, minZ: -5, maxZ: 2.0 },
      ],
    });
    // Jump while sprinting forward, then release input mid-air
    let p = createInitialPlayerState(0, 0, 0, 0);
    for (let i = 0; i < 30; i++) {
      p = stepPlayerPhysics(p, { moveX: 0, moveZ: 1, run: true, pace: 'sprint', useAcceleration: true }, world, 1 / 60);
    }
    p = stepPlayerPhysics(p, { moveX: 0, moveZ: 0, run: false, pace: 'sprint', useAcceleration: true, jumpPressed: true }, world, 1 / 60);
    assert.equal(p.grounded, false);
    const launchSpeed = Math.hypot(p.vx, p.vz);
    for (let i = 0; i < 20; i++) {
      p = stepPlayerPhysics(p, { moveX: 0, moveZ: 0, run: false, pace: 'sprint', useAcceleration: true }, world, 1 / 60);
    }
    const midAirSpeed = Math.hypot(p.vx, p.vz);
    assert.ok(midAirSpeed > launchSpeed * 0.75, `airborne momentum dropped too fast: ${midAirSpeed.toFixed(2)} vs ${launchSpeed.toFixed(2)}`);

    // Walk off elevated ledge edge -> transitions to airborne falling
    let pLedge = createInitialPlayerState(0, 3.0, 1.5, 0);
    for (let i = 0; i < 30; i++) {
      pLedge = stepPlayerPhysics(pLedge, { moveX: 0, moveZ: 1, run: true, pace: 'run', useAcceleration: true }, world, 1 / 60);
    }
    assert.equal(pLedge.grounded, false);
    assert.ok(pLedge.y < 3.0 && pLedge.vy < 0, `expected drop off ledge, y=${pLedge.y}, vy=${pLedge.vy}`);
  });

  it('maintains deterministic simulation across 30, 60, 120, and 144 FPS and blocks 40 m/s tunneling', () => {
    const hzList = [30, 60, 120, 144] as const;
    const runScenario = (hz: number) => {
      const world = emptyWorld({
        orientedDecks: [
          { id: 'bridge', centerX: 0, centerZ: 12, rotY: 0, halfWidthM: 3, halfLengthM: 6, startY: 0, endY: 2.0, surface: 'metal-walkway' },
        ],
      });
      const dt = 1 / hz;
      let p = createInitialPlayerState(0, 0, 0, 0);
      const totalSteps = Math.round(hz * 2.0);
      for (let i = 0; i < totalSteps; i++) {
        p = stepPlayerPhysics(
          p,
          { moveX: 0, moveZ: 1, run: true, pace: 'sprint', useAcceleration: true, jumpPressed: i === Math.round(hz * 0.3) },
          world,
          dt,
        );
      }
      return p;
    };

    const ref = runScenario(60);
    for (const hz of hzList) {
      const cur = runScenario(hz);
      assert.ok(Math.abs(cur.z - ref.z) < 0.35, `${hz}Hz z=${cur.z.toFixed(3)} drifted from 60Hz z=${ref.z.toFixed(3)}`);
      assert.ok(Math.abs(cur.y - ref.y) < 0.25, `${hz}Hz y=${cur.y.toFixed(3)} drifted from 60Hz y=${ref.y.toFixed(3)}`);
    }

    // Thin 0.05m wall vs 40 m/s boosted vehicle across all 4 frame rates
    for (const hz of hzList) {
      const world = emptyWorld({
        colliders: [
          { id: 'paper-wall', category: 'wall', minX: -10, maxX: 10, minY: 0, maxY: 4, minZ: 10.0, maxZ: 10.05 },
        ],
      });
      let v = createInitialPlayerState(0, 0, 0, 0);
      for (let i = 0; i < Math.round(hz * 2.0); i++) {
        v = stepPlayerPhysics(
          v,
          { moveX: 0, moveZ: 1, run: false, vehicleMode: true, vehicleBoost: true, useAcceleration: true },
          world,
          1 / hz,
        );
      }
      assert.ok(
        v.z <= 10.0 - VEHICLE_COLLISION_RADIUS_M + 0.04,
        `${hz}Hz boosted vehicle tunneled thin 0.05m wall: z=${v.z.toFixed(3)}`,
      );
    }
  });

  it('recovers from NaN/Infinity inputs, clamps terminal velocity & large dt, and snaps teleports', () => {
    const world = emptyWorld();
    const corrupt = createInitialPlayerState(NaN, Infinity, -Infinity, NaN);
    corrupt.vx = NaN;
    corrupt.vy = -500;
    corrupt.vz = Infinity;

    const recovered = stepPlayerPhysics(
      corrupt,
      { moveX: 0, moveZ: 0, run: false, useAcceleration: true },
      world,
      10.0, // extreme delta spike
    );
    assert.ok(Number.isFinite(recovered.x) && Number.isFinite(recovered.y) && Number.isFinite(recovered.z));
    assert.ok(Number.isFinite(recovered.vx) && Number.isFinite(recovered.vy) && Number.isFinite(recovered.vz));
    assert.ok(recovered.vy >= TERMINAL_VELOCITY_MPS);

    // High-altitude fall caps at TERMINAL_VELOCITY_MPS and lands safely
    let falling = createInitialPlayerState(0, 400, 0, 0);
    falling.grounded = false;
    for (let i = 0; i < 60 * 16; i++) {
      falling = stepPlayerPhysics(falling, { moveX: 0, moveZ: 0, run: false, useAcceleration: true }, world, 1 / 60);
      if (falling.grounded) break;
      assert.ok(falling.vy >= TERMINAL_VELOCITY_MPS - 1e-6);
    }
    assert.equal(falling.grounded, true);
    assert.equal(falling.y, 0);

    // Teleport/respawn snap check
    const from = createInitialPlayerState(0, 0, 0, 0);
    const respawn = createInitialPlayerState(250, 0, -180, Math.PI);
    const snapped = interpolatePlayerPhysicsState(from, respawn, 0.25);
    assert.equal(snapped, respawn);
  });

  it('preserves all real NOCTURNE masterplan decks and stairs under MAX_SLOPE_RAD enforcement', () => {
    const { physicsWorld } = buildMasterPhysicsWorld();
    for (const deck of physicsWorld.orientedDecks ?? []) {
      const slope = Math.atan2(Math.abs(deck.endY - deck.startY), Math.max(0.001, deck.halfLengthM * 2));
      assert.ok(
        slope <= MAX_SLOPE_RAD,
        `masterplan deck ${deck.id} slope ${(slope * 180 / Math.PI).toFixed(1)}° exceeds MAX_SLOPE_RAD`,
      );
    }
    assert.ok((physicsWorld.stairs?.length ?? 0) > 0);
    assert.ok(physicsWorld.colliders.length > 200);
  });
});
