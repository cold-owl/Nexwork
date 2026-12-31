import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  createInitialPlayerState,
  PLAYER_PACE_SPEEDS_MPS,
  stepPlayerPhysics,
  type PhysicsWorld,
  VEHICLE_MAX_SPEED_MPS,
} from './nocturnePhysics';
import {
  createCameraViewAngles,
  stepCameraViewAngles,
} from './characterLocomotion';
import {
  createInitialThirdPersonCameraState,
  shortestAngleDeltaRad,
  stepThirdPersonCamera,
} from './thirdPersonCamera';

const REFRESH_RATES_HZ = [30, 60, 120, 165] as const;

function makeOpenWorld(): PhysicsWorld {
  return {
    groundY: 0,
    colliders: [],
    stairs: [],
    doors: [],
    elevators: [],
  };
}

function makeStairWorld(): PhysicsWorld {
  return {
    groundY: 0,
    colliders: [
      {
        id: 'l2-landing',
        minX: -4,
        maxX: 4,
        minY: 3.7,
        maxY: 4.0,
        minZ: 10,
        maxZ: 18,
        category: 'floor',
      },
    ],
    stairs: [
      {
        id: 'test-stair',
        minX: -2,
        maxX: 2,
        minZ: 2,
        maxZ: 10,
        startY: 0,
        endY: 4,
        axis: 'z',
      },
    ],
    doors: [],
    elevators: [],
  };
}

function makeWallWorld(): PhysicsWorld {
  return {
    groundY: 0,
    colliders: [
      {
        id: 'north-wall',
        minX: -12,
        maxX: 12,
        minY: 0,
        maxY: 6,
        minZ: 6,
        maxZ: 6.8,
        category: 'wall',
      },
    ],
    stairs: [],
    doors: [],
    elevators: [],
  };
}

describe('movement and camera determinism (30 / 60 / 120 / 165 Hz)', () => {
  it('decouples third-person mouse orbit from stationary player heading', () => {
    const world = makeOpenWorld();
    let player = createInitialPlayerState(0, 0, 0, 0.35);
    const initialYaw = player.yaw;
    let cameraView = createCameraViewAngles(player.yaw, 0);
    let rig = createInitialThirdPersonCameraState(
      { ...player, yaw: cameraView.azimuthRad, pitch: cameraView.elevationRad },
      4.8,
      world.colliders,
    );

    // Orbit 135 degrees horizontally and tilt vertically while stationary
    for (let i = 0; i < 60; i++) {
      cameraView = stepCameraViewAngles(cameraView, 0.039, 0.008);
      player = stepPlayerPhysics(
        player,
        {
          moveX: 0,
          moveZ: 0,
          run: false,
          pace: 'walk',
          referenceYaw: cameraView.azimuthRad,
          controlScheme: 'camera-relative',
          useAcceleration: true,
        },
        world,
        1 / 60,
      );
      rig = stepThirdPersonCamera(
        rig,
        {
          playerX: player.x,
          playerY: player.y,
          playerZ: player.z,
          playerYaw: cameraView.azimuthRad,
          playerPitch: cameraView.elevationRad,
          configuredDistanceM: 4.8,
          reducedMotion: false,
        },
        world.colliders,
        1 / 60,
      );
      assert.equal(player.yaw, initialYaw, 'orbiting stationary player must never mutate player.yaw');
    }

    assert.ok(
      Math.abs(shortestAngleDeltaRad(initialYaw, rig.yaw)) > 1.5,
      'third-person camera boom must have orbited around the stationary player',
    );
  });

  it('verifies SpatialWorldCanvas keeps cameraView independent from playerState.yaw in third-person and syncs on spawns', () => {
    const filePath = path.resolve(process.cwd(), 'src/components/world/SpatialWorldCanvas.tsx');
    const src = fs.readFileSync(filePath, 'utf8');

    // Both pointer-lock and drag look must gate playerState.yaw mutation strictly to first-person
    const yawAssignMatches = src.match(/playerState\.yaw\s*=\s*cameraView\.azimuthRad/g) ?? [];
    assert.equal(yawAssignMatches.length, 3, 'playerState.yaw = cameraView.azimuthRad should only appear in FP look (2) and TP->FP mode switch (1)');

    const fpGestureGuardCount = (src.match(/if \(pointerCameraMode === 'first-person'\) \{\s*playerState\.yaw = cameraView\.azimuthRad;/g) ?? []).length;
    assert.equal(
      fpGestureGuardCount,
      2,
      'both pointer-lock and pointer-drag look handlers must use the captured gesture mode before mutating playerState.yaw',
    );
    assert.ok(src.includes('pointerGestureCameraMode = settingsRef.current.cameraMode;'));
    assert.ok(src.includes('resolveWorldPointerGestureMode({'));
    assert.ok(src.includes('if (ownedGesture) pointerGestureCameraMode = null;'));

    // Every post-init createInitialPlayerState assignment inside arrival/spawn handlers must sync cameraView
    const syncDeclIdx = src.indexOf('const syncCameraViewToPlayer = () =>');
    assert.ok(syncDeclIdx > 0, 'expected syncCameraViewToPlayer declaration');
    const postInitSrc = src.slice(syncDeclIdx);
    const spawnCalls = postInitSrc.match(/playerState = createInitialPlayerState\([^\n]+\);/g) ?? [];
    assert.ok(spawnCalls.length >= 10, 'expected post-init arrival/spawn handlers');
    let searchFrom = 0;
    for (const match of spawnCalls) {
      const idx = postInitSrc.indexOf(match, searchFrom);
      assert.ok(idx >= 0);
      searchFrom = idx + match.length;
      const windowAfter = postInitSrc.slice(idx, idx + 480);
      assert.ok(
        windowAfter.includes('syncCameraViewToPlayer()'),
        `Missing syncCameraViewToPlayer() after: ${match}`,
      );
    }

    // Arrow keys must prevent page scrolling and KeyE must ignore OS key repeats
    assert.ok(src.includes("e.code === 'ArrowUp'"), 'onKeyDown must preventDefault ArrowUp');
    assert.ok(src.includes('if (e.repeat) return;'), 'KeyE must be edge-triggered and ignore repeats');
  });

  it('produces consistent diagonal acceleration and braking across 30, 60, 120, and 165 Hz', () => {
    const results = REFRESH_RATES_HZ.map((hz) => {
      const world = makeOpenWorld();
      const dt = 1 / hz;
      let p = createInitialPlayerState(0, 0, 0, 0);

      // Accelerate diagonally for 1.0 s
      for (let i = 0; i < hz; i++) {
        p = stepPlayerPhysics(
          p,
          {
            moveX: 1,
            moveZ: 1,
            run: true,
            pace: 'run',
            referenceYaw: 0,
            controlScheme: 'camera-relative',
            useAcceleration: true,
          },
          world,
          dt,
        );
      }
      const peakDist = Math.hypot(p.x, p.z);
      const peakSpeed = Math.hypot(p.vx, p.vz);

      // Brake to rest for 0.5 s
      const halfSteps = Math.round(hz * 0.5);
      for (let i = 0; i < halfSteps; i++) {
        p = stepPlayerPhysics(
          p,
          {
            moveX: 0,
            moveZ: 0,
            run: false,
            pace: 'walk',
            referenceYaw: 0,
            controlScheme: 'camera-relative',
            useAcceleration: true,
          },
          world,
          dt,
        );
      }
      return { hz, peakDist, peakSpeed, finalDist: Math.hypot(p.x, p.z), finalSpeed: Math.hypot(p.vx, p.vz) };
    });

    const base = results[1]; // 60 Hz reference
    for (const r of results) {
      assert.ok(Math.abs(r.peakDist - base.peakDist) < 0.08, `${r.hz}Hz peakDist drift: ${r.peakDist} vs ${base.peakDist}`);
      assert.ok(Math.abs(r.peakSpeed - base.peakSpeed) < 0.05, `${r.hz}Hz peakSpeed drift: ${r.peakSpeed} vs ${base.peakSpeed}`);
      assert.ok(Math.abs(r.finalDist - base.finalDist) < 0.08, `${r.hz}Hz finalDist drift: ${r.finalDist} vs ${base.finalDist}`);
      assert.ok(r.finalSpeed < 0.05, `${r.hz}Hz should brake cleanly to rest, got ${r.finalSpeed}`);
      assert.ok(r.peakSpeed <= PLAYER_PACE_SPEEDS_MPS.run + 0.05, `${r.hz}Hz diagonal speed must stay normalized <= run pace`);
    }
  });

  it('produces consistent jump apex, landing, and dash distance across 30, 60, 120, and 165 Hz', () => {
    const jumpResults = REFRESH_RATES_HZ.map((hz) => {
      const world = makeOpenWorld();
      const dt = 1 / hz;
      let p = createInitialPlayerState(0, 0, 0, 0);
      let maxY = 0;
      let airFrames = 0;
      for (let i = 0; i < hz * 2; i++) {
        p = stepPlayerPhysics(
          p,
          {
            moveX: 0,
            moveZ: 0,
            run: false,
            pace: 'walk',
            useAcceleration: true,
            jumpPressed: i === 0,
          },
          world,
          dt,
        );
        if (p.y > maxY) maxY = p.y;
        if (!p.grounded) airFrames++;
        else if (i > 2 && maxY > 0.2) break;
      }
      return { hz, maxY, airTime: airFrames * dt };
    });

    const baseJump = jumpResults[1];
    for (const r of jumpResults) {
      assert.ok(Math.abs(r.maxY - baseJump.maxY) < 0.04, `${r.hz}Hz jump apex drift: ${r.maxY} vs ${baseJump.maxY}`);
      assert.ok(Math.abs(r.airTime - baseJump.airTime) < 0.05, `${r.hz}Hz airTime drift: ${r.airTime} vs ${baseJump.airTime}`);
    }

    const dashResults = REFRESH_RATES_HZ.map((hz) => {
      const world = makeOpenWorld();
      const dt = 1 / hz;
      let p = createInitialPlayerState(0, 0, 0, 0);
      for (let i = 0; i < Math.round(hz * 0.6); i++) {
        p = stepPlayerPhysics(
          p,
          {
            moveX: 0,
            moveZ: 0,
            run: false,
            pace: 'walk',
            useAcceleration: true,
            dashPressed: i === 0,
          },
          world,
          dt,
        );
      }
      return { hz, z: p.z, cooldown: p.dashCooldownRemainingSec };
    });

    const baseDash = dashResults[1];
    for (const r of dashResults) {
      assert.ok(Math.abs(r.z - baseDash.z) < 0.12, `${r.hz}Hz dash distance drift: ${r.z} vs ${baseDash.z}`);
      assert.ok(Math.abs(r.cooldown - baseDash.cooldown) < 0.05, `${r.hz}Hz dash cooldown drift`);
    }
  });

  it('produces consistent vehicle steering, acceleration, braking, and coasting across 30, 60, 120, and 165 Hz', () => {
    const results = REFRESH_RATES_HZ.map((hz) => {
      const world = makeOpenWorld();
      const dt = 1 / hz;
      let p = createInitialPlayerState(0, 0, 0, 0);

      // Accelerate + steer right for 1.0 s
      for (let i = 0; i < hz; i++) {
        p = stepPlayerPhysics(
          p,
          {
            moveX: 0.7,
            moveZ: 1,
            run: false,
            vehicleMode: true,
            vehicleBoost: false,
            useAcceleration: false, // Even if caller omits useAcceleration, vehicle must enforce physics
          },
          world,
          dt,
        );
      }
      const midYaw = p.yaw;
      const midSpeed = Math.hypot(p.vx, p.vz);

      // Coast with no throttle for 0.6 s
      for (let i = 0; i < Math.round(hz * 0.6); i++) {
        p = stepPlayerPhysics(
          p,
          {
            moveX: 0,
            moveZ: 0,
            run: false,
            vehicleMode: true,
            vehicleBoost: false,
            useAcceleration: false,
          },
          world,
          dt,
        );
      }
      return { hz, midYaw, midSpeed, coastSpeed: Math.hypot(p.vx, p.vz), x: p.x, z: p.z };
    });

    const base = results[1];
    for (const r of results) {
      assert.ok(r.midSpeed > 3 && r.midSpeed <= VEHICLE_MAX_SPEED_MPS + 0.05, `${r.hz}Hz vehicle speed must stay physical`);
      assert.ok(r.coastSpeed < r.midSpeed, `${r.hz}Hz vehicle must decelerate while coasting`);
      assert.ok(Math.abs(r.midYaw - base.midYaw) < 0.04, `${r.hz}Hz vehicle yaw drift: ${r.midYaw} vs ${base.midYaw}`);
      assert.ok(Math.abs(r.midSpeed - base.midSpeed) < 0.15, `${r.hz}Hz vehicle midSpeed drift: ${r.midSpeed} vs ${base.midSpeed}`);
      assert.ok(Math.abs(r.coastSpeed - base.coastSpeed) < 0.2, `${r.hz}Hz vehicle coastSpeed drift: ${r.coastSpeed} vs ${base.coastSpeed}`);
      assert.ok(Math.abs(r.x - base.x) < 0.25 && Math.abs(r.z - base.z) < 0.25, `${r.hz}Hz vehicle position drift`);
    }
  });

  it('climbs and descends stairs reliably across 30, 60, 120, and 165 Hz', () => {
    const results = REFRESH_RATES_HZ.map((hz) => {
      const world = makeStairWorld();
      const dt = 1 / hz;
      let p = createInitialPlayerState(0, 0, 1, 0);

      // Walk straight up the stairs
      for (let i = 0; i < hz * 3; i++) {
        p = stepPlayerPhysics(
          p,
          { moveX: 0, moveZ: 1, run: true, pace: 'run', useAcceleration: true },
          world,
          dt,
        );
      }
      const topY = p.y;
      assert.ok(p.grounded, `${hz}Hz player must stay grounded at top of stairs`);

      // Turn around and walk down the stairs
      for (let i = 0; i < hz * 3; i++) {
        p = stepPlayerPhysics(
          p,
          { moveX: 0, moveZ: -1, run: true, pace: 'run', useAcceleration: true },
          world,
          dt,
        );
      }
      return { hz, topY, bottomY: p.y, groundedBottom: p.grounded };
    });

    for (const r of results) {
      assert.ok(Math.abs(r.topY - 4) < 0.05, `${r.hz}Hz should climb cleanly to L2 (y=4), got ${r.topY}`);
      assert.ok(Math.abs(r.bottomY - 0) < 0.05, `${r.hz}Hz should descend cleanly to y=0, got ${r.bottomY}`);
      assert.equal(r.groundedBottom, true);
    }
  });

  it('maintains consistent third-person damping and wall obstruction clearance across 30, 60, 120, and 165 Hz', () => {
    const world = makeWallWorld();
    const results = REFRESH_RATES_HZ.map((hz) => {
      const dt = 1 / hz;
      let rig = createInitialThirdPersonCameraState(
        { x: 0, y: 0, z: 3, yaw: Math.PI, pitch: 0 },
        5.0,
        world.colliders,
      );
      // Orbit 90 degrees so boom sweeps cleanly toward wall at z=6
      for (let i = 0; i < Math.round(hz * 0.25); i++) {
        rig = stepThirdPersonCamera(
          rig,
          {
            playerX: 0,
            playerY: 0,
            playerZ: 5,
            playerYaw: Math.PI,
            playerPitch: 0,
            configuredDistanceM: 5.0,
            reducedMotion: false,
          },
          world.colliders,
          dt,
        );
        // Camera must NEVER penetrate the north wall at z = 6
        assert.ok(rig.camZ < 6.0, `${hz}Hz camera penetrated north wall at z=${rig.camZ}`);
      }
      return { hz, yaw: rig.yaw, dist: rig.currentDistanceM, camZ: rig.camZ };
    });

    const base = results[1];
    for (const r of results) {
      assert.ok(Math.abs(r.yaw - base.yaw) < 0.02, `${r.hz}Hz camera yaw damping drift`);
      assert.ok(Math.abs(r.dist - base.dist) < 0.08, `${r.hz}Hz camera obstruction dist drift`);
    }
  });

  it('wires Walk streets and Exit walk to district/overview viewMode and walking/orbit cameraMode', () => {
    const landingSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/LandingPage.tsx'), 'utf8');
    const walkIdx = landingSrc.indexOf('Walk streets');
    assert.ok(walkIdx > -1, 'Expected Walk streets button in LandingPage.tsx');
    const walkBlock = landingSrc.slice(Math.max(0, walkIdx - 1100), walkIdx);
    assert.ok(
      walkBlock.includes('travelToPhysicalDestination('),
      'Walk streets must delegate to authoritative travelToPhysicalDestination',
    );
    assert.ok(
      walkBlock.includes("mode: 'plaza'") && walkBlock.includes('syncRoute: false'),
      'Walk streets must travel to central-nexus plaza without overwriting the route',
    );
    assert.ok(walkBlock.includes('isWalkingCameraMode('), 'Walk streets must ensure a walking cameraMode');

    const worldCtxSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/app/WorldContext.tsx'), 'utf8');
    assert.ok(
      worldCtxSrc.includes("setWorkspaceModeState('explore')") &&
        worldCtxSrc.includes("targetKey === '/' ? 'overview' : 'district'") &&
        worldCtxSrc.includes('intentAlreadySet: true'),
      'WorldContext.travelToPhysicalDestination must set explore/district and intentAlreadySet: true so home route is not clobbered back to overview',
    );

    const hudSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/world/IllustratedSpatialHud.tsx'),
      'utf8',
    );
    const hudWalkIdx = hudSrc.indexOf('const walkCity =');
    assert.ok(hudWalkIdx > -1);
    const hudWalkEnd = hudSrc.indexOf('const handleSelectAnchor', hudWalkIdx);
    const hudWalkBlock = hudSrc.slice(hudWalkIdx, hudWalkEnd > hudWalkIdx ? hudWalkEnd : undefined);
    assert.ok(
      hudWalkBlock.indexOf("setWorkspaceMode('explore')") < hudWalkBlock.indexOf("setViewMode('district')"),
      "walkCity must call setWorkspaceMode('explore') before setViewMode('district')",
    );
    assert.ok(
      hudWalkBlock.includes('intentAlreadySet: true') && hudWalkBlock.includes('forceWalk: true'),
      'walkCity must preserve WorldContext travel intent and force a synchronous first-person transition',
    );

    const overlaySrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/world/SpatialWorldOverlay.tsx'),
      'utf8',
    );
    const exitIdx = overlaySrc.indexOf('Exit walk');
    assert.ok(exitIdx > -1);
    const exitBlock = overlaySrc.slice(Math.max(0, exitIdx - 700), exitIdx);
    assert.ok(exitBlock.includes("setViewMode('overview')"), 'Exit walk must reset viewMode to overview');
    assert.ok(
      exitBlock.includes("cameraMode: 'orbit'"),
      'Exit walk must reset cameraMode to orbit',
    );
  });
});
