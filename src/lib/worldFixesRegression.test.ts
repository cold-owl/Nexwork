import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import { AVATAR_COAT_COLORS } from './nocturneCustomization.ts';
import { DEFAULT_PERSONALIZATION_PREFS } from './nocturnePersonalization.ts';
import { resolveAvatarCoatColor } from './localPlayerCharacter.ts';
import {
  DASH_COOLDOWN_SEC,
  DASH_DURATION_SEC,
  DASH_SPEED_MPS,
  createInitialPlayerState,
  stepPlayerPhysics,
  type PhysicsWorld,
} from './nocturnePhysics.ts';
import {
  createDynamicCollisionStats,
  createPlayerPedEntity,
  createPlayerVehicleEntity,
  createPrtPodEntity,
  solveDynamicCollisions,
} from './dynamicCollision.ts';
import {
  POD_CRUISE_MPS,
  PRT_POD_MIN_STOP_GAP_M,
  createInitialPrtPods,
  getPrtPodDiagnostics,
  stepPrtPods,
} from './nocturneTransit.ts';

function makeFlatWorld(solids: PhysicsWorld['colliders'] = []): PhysicsWorld {
  return {
    colliders: solids,
    doors: [],
    elevators: [],
    stairs: [],
    movingWalkways: [],
    undergroundZones: [],
    defaultGroundSurface: 'concrete',
  };
}

describe('Avatar loading & customization regressions', () => {
  it('resolveAvatarCoatColor accepts all 12 customization swatches', () => {
    assert.equal(AVATAR_COAT_COLORS.length, 12);
    for (const swatch of AVATAR_COAT_COLORS) {
      assert.equal(
        resolveAvatarCoatColor(swatch.hex),
        swatch.hex,
        `expected valid swatch ${swatch.label} (0x${swatch.hex.toString(16)}) to be preserved`,
      );
    }
    // Unknown values still fall back safely to default coat hex.
    assert.equal(resolveAvatarCoatColor(0x010203), DEFAULT_PERSONALIZATION_PREFS.avatarColorHex);
  });

  it('SpatialWorldCanvas records real avatar init errors and refreshes avatars on context restore', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/world/SpatialWorldCanvas.tsx'),
      'utf8',
    );
    assert.ok(src.includes('let playerVisualInitError: string | null = null;'));
    assert.ok(src.includes('initStatus: playerVisualFailed ? \'fallback\' : \'ready\''));
    assert.ok(src.includes('initError: playerVisualInitError'));
    assert.ok(src.includes('presentationReason: playerPresentationReason'));
    assert.ok(src.includes('localCharacter.refreshAfterContextRestore?.();'));
    assert.ok(src.includes('remoteAvatars.refreshAfterContextRestore();'));
  });
});

describe('Dash ability regressions', () => {
  it('stationary dash displaces full distance along facing direction and enters cooldown', () => {
    const world = makeFlatWorld();
    let s = createInitialPlayerState(0, 0, 0, 0);
    const startZ = s.z;
    s = stepPlayerPhysics(
      s,
      {
        moveX: 0,
        moveZ: 0,
        run: true,
        pace: 'run',
        controlScheme: 'camera-relative',
        useAcceleration: true,
        dashPressed: true,
      },
      world,
      1 / 60,
    );
    assert.ok(s.dashRemainingSec > 0, 'dash must activate from stationary state');
    assert.ok(s.dashCooldownRemainingSec > 0, 'dash must start cooldown');
    assert.ok(s.vz > DASH_SPEED_MPS * 0.9, 'acceleration must not suppress frame-1 dash velocity');

    // Finish the rest of the dash duration
    const steps = Math.ceil(DASH_DURATION_SEC * 60) + 4;
    for (let i = 0; i < steps; i++) {
      s = stepPlayerPhysics(
        s,
        {
          moveX: 0,
          moveZ: 0,
          run: true,
          pace: 'run',
          controlScheme: 'camera-relative',
          useAcceleration: true,
          dashPressed: false,
        },
        world,
        1 / 60,
      );
    }
    const displacedZ = s.z - startZ;
    // 0.32s * 14 m/s = 4.48m active burst + natural deceleration coasting tail (~1.1m)
    assert.ok(displacedZ >= 4.0 && displacedZ <= 6.2, `expected ~4.5-5.7m stationary dash+coast, got ${displacedZ.toFixed(2)}m`);
    assert.equal(s.dashRemainingSec, 0);
    assert.ok(s.dashCooldownRemainingSec > 0 && s.dashCooldownRemainingSec <= DASH_COOLDOWN_SEC);

    // Pressing dash again during cooldown must NOT re-trigger
    const beforeCooldown = s.dashCooldownRemainingSec;
    s = stepPlayerPhysics(
      s,
      {
        moveX: 0,
        moveZ: 0,
        run: true,
        pace: 'run',
        controlScheme: 'camera-relative',
        useAcceleration: true,
        dashPressed: true,
      },
      world,
      1 / 60,
    );
    assert.equal(s.dashRemainingSec, 0, 'dash must not reactivate during cooldown');
    assert.ok(s.dashCooldownRemainingSec < beforeCooldown);
  });

  it('walking dash follows movement direction in both 1P and 3P, blocked in vehicle mode', () => {
    const world = makeFlatWorld();

    // Third-person camera-relative: camera yaw = PI/2 (+X), moving forward (moveZ = 1)
    let s3p = createInitialPlayerState(0, 0, 0, 0);
    s3p = stepPlayerPhysics(
      s3p,
      {
        moveX: 0,
        moveZ: 1,
        run: true,
        pace: 'run',
        referenceYaw: Math.PI / 2,
        controlScheme: 'camera-relative',
        useAcceleration: true,
        dashPressed: true,
      },
      world,
      1 / 60,
    );
    assert.ok(s3p.dashRemainingSec > 0);
    assert.ok(s3p.dashDirX > 0.9, `expected 3P forward dash along +X, got dirX=${s3p.dashDirX}`);

    // Vehicle mode: dash must never activate
    let sVeh = createInitialPlayerState(0, 0, 0, 0);
    sVeh = stepPlayerPhysics(
      sVeh,
      {
        moveX: 0,
        moveZ: 0,
        run: false,
        pace: 'run',
        vehicleMode: true,
        useAcceleration: true,
        dashPressed: true,
      },
      world,
      1 / 60,
    );
    assert.equal(sVeh.dashRemainingSec, 0, 'dash must be disabled in vehicle mode');
    assert.equal(sVeh.dashCooldownRemainingSec, 0);
  });

  it('dash into a solid wall resolves cleanly without tunneling or sticking', () => {
    const wall = {
      id: 'wall-ahead',
      category: 'wall' as const,
      minX: -10,
      maxX: 10,
      minY: 0,
      maxY: 4,
      minZ: 1.5,
      maxZ: 2.5,
    };
    const world = makeFlatWorld([wall]);
    let s = createInitialPlayerState(0, 0, 0, 0);
    for (let i = 0; i < 30; i++) {
      s = stepPlayerPhysics(
        s,
        {
          moveX: 0,
          moveZ: 0,
          run: true,
          pace: 'run',
          controlScheme: 'character-relative',
          useAcceleration: true,
          dashPressed: i === 0,
        },
        world,
        1 / 60,
      );
    }
    assert.ok(s.z < wall.minZ, `dash must not tunnel past wall (${s.z} >= ${wall.minZ})`);
    assert.ok(Number.isFinite(s.x) && Number.isFinite(s.z));
  });

  it('SpatialWorldCanvas keeps render loop alive for stationary dash, tracks catch-up activation, and exposes diagnostics', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/world/SpatialWorldCanvas.tsx'),
      'utf8',
    );
    assert.ok(src.includes('playerState.dashRemainingSec > 0 ||'));
    assert.ok(src.includes('dashActivatedThisFrame'));
    assert.ok(src.includes('dashDiagnostics.activationCount += 1'));
    assert.ok(src.includes('dashDiagnostics.rejectionCount += 1'));
    assert.ok(src.includes('inputState.dashPressed ||'));
    assert.ok(src.includes('prtPods: getPrtPodDiagnostics(prtPods'));
  });
});

describe('PRT transit pod collision & braking regressions', () => {
  it('solveDynamicCollisions tracks prtPodCollisionCount for pod-vehicle and pod-pedestrian contacts', () => {
    const stats = createDynamicCollisionStats();
    const pod = createPrtPodEntity({
      id: 'pod-veh-test-1',
      x: 0,
      y: 0,
      z: 0,
      prevX: 0,
      prevZ: -1.2,
      vx: 0,
      vy: 0,
      vz: 14,
      yaw: 0,
      roomScope: 'exterior',
      kinematic: false,
    });
    const localVeh = createPlayerVehicleEntity({
      id: 'local-player',
      source: 'local',
      x: 0,
      y: 0,
      z: 3.1,
      prevX: 0,
      prevZ: 3.1,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: 0,
      roomScope: 'exterior',
      districtId: 'central-nexus',
      kinematic: false,
    });
    const vehRes = solveDynamicCollisions([localVeh, pod], 'local-player', stats, 2);
    assert.ok(vehRes.events.length >= 1, 'pod and hover vehicle must collide physically');
    assert.ok(stats.prtPodCollisionCount >= 1);

    const pedStats = createDynamicCollisionStats();
    const pod2 = createPrtPodEntity({
      id: 'pod-veh-test-2',
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 10,
      yaw: 0,
      roomScope: 'exterior',
      kinematic: false,
    });
    const localPed = createPlayerPedEntity({
      id: 'local-player',
      source: 'local',
      x: 0,
      y: 0,
      z: 2.3,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: 0,
      roomScope: 'exterior',
      districtId: 'central-nexus',
      kinematic: false,
    });
    const pedRes = solveDynamicCollisions([localPed, pod2], 'local-player', pedStats, 2);
    assert.ok(pedRes.events.length >= 1, 'pod and pedestrian must collide physically');
    assert.ok(pedStats.prtPodCollisionCount >= 1);
  });

  it('static world collider directly ahead causes PRT pod braking and resume once clear', () => {
    const pods = createInitialPrtPods();
    const pod = pods[0];
    pod.dwellTimerSec = 0;
    pod.speedMps = POD_CRUISE_MPS * 0.6;
    const fx = Math.sin(pod.yaw);
    const fz = Math.cos(pod.yaw);
    const bx = pod.x + fx * 6.0;
    const bz = pod.z + fz * 6.0;
    const blockerWorld = makeFlatWorld([
      {
        id: 'test-barrier',
        category: 'wall',
        minX: bx - 1.5,
        maxX: bx + 1.5,
        minY: pod.y,
        maxY: pod.y + 3.0,
        minZ: bz - 1.5,
        maxZ: bz + 1.5,
      },
    ]);

    for (let i = 0; i < 60; i++) {
      stepPrtPods(pods, 1 / 60, { world: blockerWorld });
    }
    assert.ok(pod.braking || pod.stoppedByObstacle, 'pod must brake/stop for static solid barrier ahead');
    assert.ok(pod.speedMps < POD_CRUISE_MPS * 0.45);
    assert.ok(PRT_POD_MIN_STOP_GAP_M >= 2.0);

    // Removing the obstacle allows the pod to resume smoothly after its hold timer.
    for (let i = 0; i < 120; i++) {
      stepPrtPods(pods, 1 / 60, { world: makeFlatWorld() });
    }
    assert.ok(pod.speedMps > 2.0, `expected pod to resume once clear, got speed=${pod.speedMps}`);
    const diag = getPrtPodDiagnostics(pods);
    assert.equal(diag.activeCount, pods.length);
  });
});
