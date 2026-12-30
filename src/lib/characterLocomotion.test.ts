import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_CAMERA_ELEVATION_RAD,
  MIN_CAMERA_ELEVATION_RAD,
  computeHorizontalForward,
  computeHorizontalRight,
  createCameraViewAngles,
  normalizeMovementInput,
  resolveMovementBasisYaw,
  resolveWorldMovementVector,
  stepCameraViewAngles,
  stepVelocityWithAcceleration,
  updateCharacterHeading,
} from './characterLocomotion';
import {
  PLAYER_PACE_SPEEDS_MPS,
  PLAYER_RADIUS_M,
  createInitialPlayerState,
  stepPlayerPhysics,
  type PhysicsWorld,
} from './nocturnePhysics';

function makeEmptyWorld(): PhysicsWorld {
  return { colliders: [], stairs: [], doors: [], elevators: [], groundY: 0 };
}

describe('characterLocomotion — explicit Y-up coordinate conventions & vector decoupling', () => {
  it('enforces right-handed Y-up forward/right vectors across cardinal and diagonal angles', () => {
    const f0 = computeHorizontalForward(0);
    const r0 = computeHorizontalRight(0);
    assert.ok(Math.abs(f0.x) < 1e-9 && Math.abs(f0.z - 1) < 1e-9, 'yaw=0 faces +Z');
    assert.ok(Math.abs(r0.x + 1) < 1e-9 && Math.abs(r0.z) < 1e-9, 'yaw=0 right is -X');

    const angles = [0, Math.PI / 4, Math.PI / 2, (3 * Math.PI) / 4, Math.PI, -Math.PI / 2, -Math.PI / 4];
    for (const yaw of angles) {
      const f = computeHorizontalForward(yaw);
      const r = computeHorizontalRight(yaw);
      const dot = f.x * r.x + f.z * r.z;
      assert.ok(Math.abs(Math.hypot(f.x, f.z) - 1) < 1e-9, `forward must be unit length at yaw=${yaw}`);
      assert.ok(Math.abs(Math.hypot(r.x, r.z) - 1) < 1e-9, `right must be unit length at yaw=${yaw}`);
      assert.ok(Math.abs(dot) < 1e-9, `forward and right must be orthogonal at yaw=${yaw}`);
    }

    const fHalfPi = computeHorizontalForward(Math.PI / 2);
    assert.ok(Math.abs(fHalfPi.x - 1) < 1e-9 && Math.abs(fHalfPi.z) < 1e-9, 'yaw=+PI/2 faces +X');
  });

  it('normalizes diagonal input and preserves walk, run, sprint, and burst speed envelopes at every angle', () => {
    const diag = normalizeMovementInput({ moveX: 1, moveZ: 1 });
    assert.ok(Math.abs(diag.magnitude - 1) < 1e-9);
    assert.ok(Math.abs(Math.hypot(diag.x, diag.z) - 1) < 1e-9);

    const analog = normalizeMovementInput({ moveX: 0.3, moveZ: 0.4 });
    assert.ok(Math.abs(analog.magnitude - 0.5) < 1e-9);

    const cameraAngles = [0, 0.7, Math.PI / 2, Math.PI, -Math.PI / 2, -2.1];
    for (const pace of ['walk', 'run', 'sprint', 'burst'] as const) {
      const limit = PLAYER_PACE_SPEEDS_MPS[pace];
      for (const camYaw of cameraAngles) {
        for (const inp of [
          { moveX: 1, moveZ: 1 },
          { moveX: -1, moveZ: 1 },
          { moveX: 1, moveZ: -1 },
          { moveX: -1, moveZ: -1 },
        ]) {
          const mv = resolveWorldMovementVector(inp, camYaw, limit);
          assert.ok(
            Math.abs(mv.speedMps - limit) < 1e-6,
            `diagonal ${pace} speed exceeded envelope at yaw=${camYaw}: ${mv.speedMps} vs ${limit}`,
          );
          assert.ok(Math.abs(Math.hypot(mv.x, mv.z) - limit) < 1e-6);
        }
      }
    }
  });

  it('keeps camera-relative movement direction aligned with camera azimuth at every angle', () => {
    const world = makeEmptyWorld();
    for (const camYaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2, Math.PI / 3]) {
      // Character starts facing yaw = 0 while camera orbits to camYaw
      let p = createInitialPlayerState(0, 0, 0, 0);
      for (let i = 0; i < 60; i++) {
        p = stepPlayerPhysics(
          p,
          {
            moveX: 0,
            moveZ: 1, // forward relative to camera!
            run: false,
            pace: 'run',
            referenceYaw: camYaw,
            controlScheme: 'camera-relative',
            useAcceleration: true,
          },
          world,
          1 / 60,
        );
      }
      const expectedFwd = computeHorizontalForward(camYaw);
      const dispLen = Math.hypot(p.x, p.z);
      assert.ok(dispLen > 2.5, `expected substantial travel at camYaw=${camYaw}`);
      const dirDot = (p.x / dispLen) * expectedFwd.x + (p.z / dispLen) * expectedFwd.z;
      assert.ok(
        dirDot > 0.999,
        `movement direction diverged from camera azimuth ${camYaw}: dot=${dirDot}`,
      );
    }
  });

  it('keeps camera orbit and character heading completely independent while stationary', () => {
    const world = makeEmptyWorld();
    let p = createInitialPlayerState(5, 0, -3, 0.42);
    let view = createCameraViewAngles(0.42, 0.1);

    // Orbit camera around 360° while elevating up and down
    for (let i = 0; i < 120; i++) {
      view = stepCameraViewAngles(view, 0.08, 0.03 * Math.sin(i * 0.1));
      assert.ok(view.elevationRad >= MIN_CAMERA_ELEVATION_RAD && view.elevationRad <= MAX_CAMERA_ELEVATION_RAD);
      p = stepPlayerPhysics(
        p,
        {
          moveX: 0,
          moveZ: 0,
          run: false,
          pace: 'walk',
          referenceYaw: view.azimuthRad,
          controlScheme: 'camera-relative',
          useAcceleration: true,
        },
        world,
        1 / 60,
      );
    }

    assert.equal(p.x, 5, 'orbiting while stationary must not translate X');
    assert.equal(p.z, -3, 'orbiting while stationary must not translate Z');
    assert.equal(p.yaw, 0.42, 'orbiting camera must not mutate character heading');
    assert.equal(resolveMovementBasisYaw('camera-relative', p.yaw, view.azimuthRad), view.azimuthRad);
    assert.equal(resolveMovementBasisYaw('character-relative', p.yaw, view.azimuthRad), p.yaw);

    // First-person (character-relative) heading tracks camera azimuth explicitly
    const fpHeading = updateCharacterHeading(0.42, { dirX: 0, dirZ: 0, speedMps: 0 }, 'character-relative', 1.8, 1 / 60);
    assert.ok(Math.abs(fpHeading - 1.8) < 1e-9);
  });

  it('smoothly aligns character heading to movement direction in camera-relative mode', () => {
    const world = makeEmptyWorld();
    let p = createInitialPlayerState(0, 0, 0, 0);
    // Camera looks toward +X (PI/2); pressing W moves +X and character rotates smoothly from 0 -> +PI/2
    const first = stepPlayerPhysics(
      p,
      {
        moveX: 0,
        moveZ: 1,
        run: false,
        pace: 'walk',
        referenceYaw: Math.PI / 2,
        controlScheme: 'camera-relative',
        useAcceleration: true,
      },
      world,
      1 / 60,
    );
    assert.ok(first.yaw > 0 && first.yaw < Math.PI / 2, 'character heading rotates smoothly (no snap)');

    p = first;
    for (let i = 0; i < 60; i++) {
      p = stepPlayerPhysics(
        p,
        {
          moveX: 0,
          moveZ: 1,
          run: false,
          pace: 'walk',
          referenceYaw: Math.PI / 2,
          controlScheme: 'camera-relative',
          useAcceleration: true,
        },
        world,
        1 / 60,
      );
    }
    assert.ok(Math.abs(p.yaw - Math.PI / 2) < 0.02, `expected heading converged near +PI/2, got ${p.yaw}`);
  });

  it('applies controlled acceleration and deceleration without tunneling through thin walls', () => {
    const v1 = stepVelocityWithAcceleration(0, 0, 0, 7.5, 0.05);
    assert.ok(v1.speedMps > 0 && v1.speedMps < 7.5, 'ramps gradually instead of teleporting to burst speed');

    const vStop = stepVelocityWithAcceleration(0, 7.5, 0, 0, 0.05);
    assert.ok(vStop.speedMps > 0 && vStop.speedMps < 7.5, 'decelerates smoothly to rest');

    // Thin wall (5 cm thick) at z = 2.0 while accelerating straight into it at burst speed (7.5 m/s)
    const world = makeEmptyWorld();
    world.colliders.push({
      id: 'thin-burst-wall',
      category: 'wall',
      minX: -5,
      maxX: 5,
      minY: 0,
      maxY: 4,
      minZ: 2.0,
      maxZ: 2.05,
    });
    let p = createInitialPlayerState(0, 0, 0, 0);
    for (let i = 0; i < 90; i++) {
      p = stepPlayerPhysics(
        p,
        {
          moveX: 0,
          moveZ: 1,
          run: true,
          pace: 'burst',
          referenceYaw: 0,
          controlScheme: 'camera-relative',
          useAcceleration: true,
        },
        world,
        1 / 60,
      );
      assert.ok(p.z <= 2.0 - PLAYER_RADIUS_M + 0.005, `tunneled into thin wall at frame ${i}: z=${p.z}`);
    }

    // Releasing input decelerates smoothly to 0 without bouncing away
    for (let i = 0; i < 40; i++) {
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
        1 / 60,
      );
    }
    assert.ok(p.speedMps < 0.01);
  });

  it('produces deterministic movement across 30 FPS, 60 FPS, and 120 FPS frame rates', () => {
    const runSim = (fps: number) => {
      const world = makeEmptyWorld();
      let p = createInitialPlayerState(0, 0, 0, 0);
      const dt = 1 / fps;
      // Accelerate diagonally for 0.8s, then decelerate to stop for 0.4s
      const accelFrames = Math.round(0.8 * fps);
      const decelFrames = Math.round(0.4 * fps);
      for (let i = 0; i < accelFrames; i++) {
        p = stepPlayerPhysics(
          p,
          {
            moveX: 1,
            moveZ: 1,
            run: true,
            pace: 'sprint',
            referenceYaw: 0.65,
            controlScheme: 'camera-relative',
            useAcceleration: true,
          },
          world,
          dt,
        );
      }
      for (let i = 0; i < decelFrames; i++) {
        p = stepPlayerPhysics(
          p,
          {
            moveX: 0,
            moveZ: 0,
            run: false,
            pace: 'walk',
            referenceYaw: 0.65,
            controlScheme: 'camera-relative',
            useAcceleration: true,
          },
          world,
          dt,
        );
      }
      return p;
    };

    const p30 = runSim(30);
    const p60 = runSim(60);
    const p120 = runSim(120);

    assert.ok(Math.abs(p30.x - p60.x) < 0.02, `30 vs 60 FPS X drift: ${p30.x} vs ${p60.x}`);
    assert.ok(Math.abs(p30.z - p60.z) < 0.02, `30 vs 60 FPS Z drift: ${p30.z} vs ${p60.z}`);
    assert.ok(Math.abs(p60.x - p120.x) < 0.02, `60 vs 120 FPS X drift: ${p60.x} vs ${p120.x}`);
    assert.ok(Math.abs(p60.z - p120.z) < 0.02, `60 vs 120 FPS Z drift: ${p60.z} vs ${p120.z}`);
    assert.ok(Math.abs(p30.yaw - p120.yaw) < 0.03, `30 vs 120 FPS heading drift: ${p30.yaw} vs ${p120.yaw}`);
    assert.ok(p60.speedMps < 0.02 && p120.speedMps < 0.02, 'decelerates cleanly to rest');
  });
});
