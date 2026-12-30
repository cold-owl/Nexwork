import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DASH_COOLDOWN_SEC,
  DASH_DURATION_SEC,
  DASH_SPEED_MPS,
  PLAYER_MOVEMENT_CONFIG,
  PLAYER_PACE_SPEEDS_MPS,
  createInitialPlayerState,
  stepPlayerPhysics,
  type PhysicsWorld,
  type PlayerMovementPace,
} from './nocturnePhysics';
import {
  DEFAULT_CHARACTER_TURN_LAMBDA,
  DEFAULT_LOCOMOTION_ACCEL_MPS2,
  DEFAULT_LOCOMOTION_DECEL_MPS2,
} from './characterLocomotion';
import {
  WORLD_MOVEMENT_KEYS,
  createWorldInputState,
  getEffectiveMovementVector,
  pressWorldKey,
} from './worldInputState';
import {
  createInitialCharacterAnimState,
  stepCharacterAnimation,
} from './localPlayerCharacter';

function makeOpenWorld(): PhysicsWorld {
  return {
    groundY: 0,
    colliders: [],
    stairs: [],
    doors: [],
    elevators: [],
  };
}

describe('Phase 2: Responsive character movement, dash envelope, and Shift/Ctrl controls', () => {
  it('exposes the single authoritative movement and dash config matching Phase 2 targets', () => {
    assert.deepEqual(PLAYER_PACE_SPEEDS_MPS, {
      walk: 3.0,
      run: 5.5,
      sprint: 8.0,
      burst: 10.5,
    });
    assert.equal(DASH_SPEED_MPS, 14.0);
    assert.equal(DASH_DURATION_SEC, 0.32);
    assert.equal(DASH_COOLDOWN_SEC, 0.70);
    assert.equal(PLAYER_MOVEMENT_CONFIG.accelerationMps2, DEFAULT_LOCOMOTION_ACCEL_MPS2);
    assert.equal(PLAYER_MOVEMENT_CONFIG.decelerationMps2, DEFAULT_LOCOMOTION_DECEL_MPS2);
    assert.equal(PLAYER_MOVEMENT_CONFIG.turnLambda, DEFAULT_CHARACTER_TURN_LAMBDA);
    assert.ok(DEFAULT_LOCOMOTION_ACCEL_MPS2 >= 40);
    assert.ok(DEFAULT_LOCOMOTION_DECEL_MPS2 >= 50);
  });

  it('reaches measured steady-state displacement speeds within tolerance for walk/run/sprint/burst', () => {
    const cases: Array<{ pace: PlayerMovementPace; expectedMps: number }> = [
      { pace: 'walk', expectedMps: 3.0 },
      { pace: 'run', expectedMps: 5.5 },
      { pace: 'sprint', expectedMps: 8.0 },
      { pace: 'burst', expectedMps: 10.5 },
    ];
    for (const { pace, expectedMps } of cases) {
      const world = makeOpenWorld();
      const dt = 1 / 60;
      let p = createInitialPlayerState(0, 0, 0, 0);
      // Warm up for 0.5 s to reach steady state (at 42 m/s², burst hits 10.5 m/s in 0.25 s)
      for (let i = 0; i < 30; i++) {
        p = stepPlayerPhysics(
          p,
          { moveX: 0, moveZ: 1, run: pace !== 'walk', pace, useAcceleration: true },
          world,
          dt,
        );
      }
      const startZ = p.z;
      const measureSec = 1.0;
      for (let i = 0; i < 60; i++) {
        p = stepPlayerPhysics(
          p,
          { moveX: 0, moveZ: 1, run: pace !== 'walk', pace, useAcceleration: true },
          world,
          dt,
        );
      }
      const measuredSpeedMps = (p.z - startZ) / measureSec;
      assert.ok(
        Math.abs(measuredSpeedMps - expectedMps) <= 0.08,
        `pace=${pace} expected ~${expectedMps} m/s, measured ${measuredSpeedMps.toFixed(3)} m/s`,
      );
      // Braking stops crisply without skating
      for (let i = 0; i < 18; i++) {
        p = stepPlayerPhysics(
          p,
          { moveX: 0, moveZ: 0, run: false, pace: 'walk', useAcceleration: true },
          world,
          dt,
        );
      }
      assert.ok(p.speedMps < 0.05, `pace=${pace} should brake cleanly within 0.30s, got ${p.speedMps.toFixed(3)} m/s`);
    }
  });

  it('delivers the 14.0 m/s / 0.32s / 0.70s dash envelope without thin-wall tunneling across 30/60/120/144 FPS', () => {
    const hzList = [30, 60, 120, 144] as const;
    const distances = hzList.map((hz) => {
      const world = makeOpenWorld();
      const dt = 1 / hz;
      let p = createInitialPlayerState(0, 0, 0, 0);
      let peakSpeed = 0;
      let dashRejectedDuringCooldown = false;
      for (let i = 0; i < Math.round(hz * 0.8); i++) {
        const trigger = i === 0 || i === Math.round(hz * 0.45);
        const beforeRem = p.dashRemainingSec;
        p = stepPlayerPhysics(
          p,
          { moveX: 0, moveZ: 0, run: false, pace: 'run', useAcceleration: true, dashPressed: trigger },
          world,
          dt,
        );
        if (i === Math.round(hz * 0.45) && beforeRem <= 0 && p.dashRemainingSec <= 0) {
          dashRejectedDuringCooldown = true;
        }
        if (p.speedMps > peakSpeed) peakSpeed = p.speedMps;
      }
      assert.ok(Math.abs(peakSpeed - DASH_SPEED_MPS) < 0.15, `${hz}Hz peak dash speed=${peakSpeed}`);
      assert.equal(dashRejectedDuringCooldown, true, `${hz}Hz must reject dash during 0.70s cooldown`);
      return p.z;
    });
    const ref = distances[1]; // 60 Hz
    for (let i = 0; i < hzList.length; i++) {
      assert.ok(
        Math.abs(distances[i] - ref) < 0.25,
        `${hzList[i]}Hz dash distance=${distances[i].toFixed(3)} drifted from 60Hz ref=${ref.toFixed(3)}`,
      );
    }

    // Expected active dash displacement ≈ 14.0 * 0.32 = 4.48 m plus brief deceleration tail
    assert.ok(ref >= 4.4 && ref <= 7.0, `unexpected total dash+decel distance ${ref.toFixed(3)} m`);

    // Thin wall (0.10 m thick) must block a 14.0 m/s dash without tunneling
    const thinWallWorld = makeOpenWorld();
    thinWallWorld.colliders.push({
      id: 'thin-dash-wall',
      category: 'wall',
      minX: -4,
      maxX: 4,
      minY: 0,
      maxY: 3.5,
      minZ: 1.5,
      maxZ: 1.6,
    });
    let p = createInitialPlayerState(0, 0, 0, 0);
    for (let i = 0; i < 36; i++) {
      p = stepPlayerPhysics(
        p,
        { moveX: 0, moveZ: 1, run: true, pace: 'sprint', useAcceleration: true, dashPressed: i === 0 },
        thinWallWorld,
        1 / 60,
      );
    }
    assert.ok(p.z <= 1.21, `14 m/s dash tunneled past thin wall face: z=${p.z.toFixed(3)}`);
  });

  it('transitions animation smoothly across walk, run, sprint, and dash modes', () => {
    let anim = createInitialCharacterAnimState();
    const walkStep = stepCharacterAnimation(anim, { speedMps: 3.0, isRunning: false, isSprinting: false, grounded: true }, 1 / 60);
    assert.equal(walkStep.state.mode, 'walk');
    anim = walkStep.state;

    const runStep = stepCharacterAnimation(anim, { speedMps: 5.5, isRunning: true, isSprinting: false, grounded: true }, 1 / 60);
    assert.equal(runStep.state.mode, 'run');
    anim = runStep.state;

    const sprintStep = stepCharacterAnimation(anim, { speedMps: 8.0, isRunning: true, isSprinting: true, grounded: true }, 1 / 60);
    assert.equal(sprintStep.state.mode, 'sprint');
    anim = sprintStep.state;

    const dashStep = stepCharacterAnimation(anim, { speedMps: 14.0, isRunning: true, isSprinting: true, grounded: true, isDashing: true }, 1 / 60);
    assert.equal(dashStep.state.mode, 'dash');
    assert.ok(dashStep.pose.leftArmX < -0.5, 'dash pose must sweep arms rearward');
  });

  it('uses Shift for sprint, removes Control keys from movement, protects Ctrl combos, and emits explicit rejection notices', () => {
    assert.equal(WORLD_MOVEMENT_KEYS.has('ControlLeft'), false);
    assert.equal(WORLD_MOVEMENT_KEYS.has('ControlRight'), false);
    assert.equal(WORLD_MOVEMENT_KEYS.has('ShiftLeft'), true);
    assert.equal(WORLD_MOVEMENT_KEYS.has('ShiftRight'), true);

    const state = createWorldInputState();
    pressWorldKey(state, 'KeyW');
    pressWorldKey(state, 'ShiftRight');
    assert.equal(getEffectiveMovementVector(state).holdingSprint, true);
    assert.equal(pressWorldKey(state, 'ControlLeft'), false);
    assert.equal(pressWorldKey(state, 'ControlRight'), false);

    const canvasSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/world/SpatialWorldCanvas.tsx'),
      'utf8',
    );
    assert.ok(canvasSrc.includes('isShortcutTargetBlocked(e.target'));
    assert.ok(canvasSrc.includes('e.metaKey'));
    assert.ok(canvasSrc.includes('e.altKey'));
    assert.ok(canvasSrc.includes('e.ctrlKey'));
    assert.ok(canvasSrc.includes('e.defaultPrevented'));
    assert.ok(canvasSrc.includes("const pace = holdingSprint ? 'sprint' : 'run';"));
    assert.ok(canvasSrc.includes('Dash recharging ('));
    assert.ok(canvasSrc.includes('Exit vehicle form (V) to dash or jump.'));
    assert.ok(canvasSrc.includes('Switch to walking mode to dash or jump.'));
    assert.ok(canvasSrc.includes("getShortcutById('world.action.transform')"));
    assert.ok(canvasSrc.includes("if (transformShortcut?.codes?.includes(e.code)) {\n          if (e.repeat) return;"));
  });
});
