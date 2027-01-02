import * as THREE from 'three';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  VEHICLE_BOOST_SPEED_MPS,
  VEHICLE_COLLISION_RADIUS_M,
  VEHICLE_COLLISION_FRONT_OFFSET_M,
  VEHICLE_COLLISION_SAMPLE_OFFSETS_M,
  VEHICLE_MAX_SPEED_MPS,
  VEHICLE_MOVEMENT_CONFIG,
  VEHICLE_REVERSE_SPEED_MPS,
  createInitialPlayerState,
  stepPlayerPhysics,
  type PhysicsWorld,
} from './nocturnePhysics';
import {
  createInitialWorldTransformationState,
  requestWorldFormToggle,
  stepWorldTransformation,
} from './worldTransformation';
import {
  createPlayerPedEntity,
  createPlayerVehicleEntity,
  HOVER_VEHICLE_HALF_LENGTH_M,
  HOVER_VEHICLE_HALF_WIDTH_M,
  solveDynamicCollisions,
} from './dynamicCollision';
import { createHoverVehicle } from '../components/world/hoverVehicleMesh';

function makeOpenWorld(): PhysicsWorld {
  return {
    groundY: 0,
    colliders: [],
    stairs: [],
    doors: [],
    elevators: [],
  };
}

describe('Phase 3: Complete and visible futuristic hover vehicle system', () => {
  it('exposes authoritative 30 / 40 / 8 m/s vehicle targets in VEHICLE_MOVEMENT_CONFIG', () => {
    assert.equal(VEHICLE_MAX_SPEED_MPS, 30.0);
    assert.equal(VEHICLE_BOOST_SPEED_MPS, 40.0);
    assert.equal(VEHICLE_REVERSE_SPEED_MPS, 8.0);
    assert.equal(VEHICLE_MOVEMENT_CONFIG.maxSpeedMps, 30.0);
    assert.equal(VEHICLE_MOVEMENT_CONFIG.boostSpeedMps, 40.0);
    assert.equal(VEHICLE_MOVEMENT_CONFIG.reverseSpeedMps, 8.0);
  });

  it('reaches 30 m/s normal, 40 m/s boost, -8 m/s reverse, steers, brakes, collides, and blocks character abilities', () => {
    const world = makeOpenWorld();
    const dt = 1 / 60;

    // Normal max speed ~30 m/s
    let v = createInitialPlayerState(0, 0, 0, 0);
    for (let i = 0; i < 120; i++) {
      v = stepPlayerPhysics(
        v,
        {
          moveX: 0,
          moveZ: 1,
          run: false,
          vehicleMode: true,
          vehicleBoost: false,
          jumpPressed: i === 0, // must NOT jump in vehicle mode
          dashPressed: i === 1, // must NOT dash in vehicle mode
        },
        world,
        dt,
      );
      assert.equal(v.vy, 0, 'vehicle must ignore jump requests');
      assert.equal(v.dashRemainingSec, 0, 'vehicle must ignore character dash requests');
    }
    assert.ok(Math.abs(v.speedMps - VEHICLE_MAX_SPEED_MPS) < 0.5, `expected ~30 m/s, got ${v.speedMps}`);
    assert.ok(v.z > 0, 'positive throttle (W / joystick up) must move toward the vehicle nose (+Z)');

    let coast = { ...v };
    for (let i = 0; i < 60; i++) {
      coast = stepPlayerPhysics(coast, { moveX: 0, moveZ: 0, run: false, vehicleMode: true }, world, dt);
    }
    assert.ok(coast.speedMps < 23, "releasing W should drop speed below 23 m/s after one second");
    for (let i = 0; i < 180; i++) {
      coast = stepPlayerPhysics(coast, { moveX: 0, moveZ: 0, run: false, vehicleMode: true }, world, dt);
    }
    assert.ok(coast.speedMps < 0.15, "vehicle should coast to a stop without reverse throttle");

    // Boost max speed ~40 m/s
    for (let i = 0; i < 120; i++) {
      v = stepPlayerPhysics(
        v,
        { moveX: 0, moveZ: 1, run: true, vehicleMode: true, vehicleBoost: true },
        world,
        dt,
      );
    }
    assert.ok(Math.abs(v.speedMps - VEHICLE_BOOST_SPEED_MPS) < 0.5, `expected ~40 m/s, got ${v.speedMps}`);

    // Steering responsiveness at low speed & high speed
    let lowSteer = createInitialPlayerState(0, 0, 0, 0);
    for (let i = 0; i < 30; i++) {
      lowSteer = stepPlayerPhysics(
        lowSteer,
        { moveX: 1, moveZ: 0.4, run: false, vehicleMode: true },
        world,
        dt,
      );
    }
    assert.ok(Math.abs(lowSteer.yaw) > 0.35, `expected agile low-speed steering, got yaw=${lowSteer.yaw}`);

    let highSteer = createInitialPlayerState(0, 0, 0, 0);
    highSteer = { ...highSteer, vz: 36, speedMps: 36 };
    for (let i = 0; i < 30; i++) {
      highSteer = stepPlayerPhysics(
        highSteer,
        { moveX: 1, moveZ: 1, run: true, vehicleMode: true, vehicleBoost: true },
        world,
        dt,
      );
    }
    assert.ok(Math.abs(highSteer.yaw) > 0.4, `expected controlled high-speed steering, got yaw=${highSteer.yaw}`);

    // Screen-right is -X when facing +Z, so D/right produces negative yaw
    // (toward -X), while A/left produces positive yaw (toward +X).
    const steeringYaw = (moveX: number, moveZ: number) => {
      let state = createInitialPlayerState(0, 0, 0, 0);
      for (let i = 0; i < 24; i++) {
        state = stepPlayerPhysics(
          state,
          { moveX, moveZ, run: false, vehicleMode: true },
          world,
          dt,
        );
      }
      return state.yaw;
    };
    assert.ok(steeringYaw(1, 1) < 0, 'D must steer toward screen-right while driving forward');
    assert.ok(steeringYaw(-1, 1) > 0, 'A must steer toward screen-left while driving forward');
    assert.ok(steeringYaw(1, -1) < 0, 'D must still steer right while reversing');
    assert.ok(steeringYaw(-1, -1) > 0, 'A must still steer left while reversing');

    // Reverse max speed ~8 m/s
    let rev = createInitialPlayerState(0, 0, 0, 0);
    for (let i = 0; i < 90; i++) {
      rev = stepPlayerPhysics(
        rev,
        { moveX: 0, moveZ: -1, run: false, vehicleMode: true },
        world,
        dt,
      );
    }
    assert.ok(rev.z < -4, `expected reverse displacement, got z=${rev.z}`);
    assert.ok(Math.abs(rev.speedMps - VEHICLE_REVERSE_SPEED_MPS) < 0.5, `expected ~8 m/s reverse, got ${rev.speedMps}`);

    // Wall collision at 40 m/s boost must not tunnel through a thin wall
    const wallWorld = makeOpenWorld();
    wallWorld.colliders.push({
      id: 'boost-wall',
      category: 'wall',
      minX: -6,
      maxX: 6,
      minY: 0,
      maxY: 4,
      minZ: 12,
      maxZ: 12.2,
    });
    let hit = createInitialPlayerState(0, 0, 0, 0);
    for (let i = 0; i < 120; i++) {
      hit = stepPlayerPhysics(
        hit,
        { moveX: 0, moveZ: 1, run: true, vehicleMode: true, vehicleBoost: true },
        wallWorld,
        dt,
      );
    }
    assert.ok(
      hit.z <= 12 - VEHICLE_COLLISION_FRONT_OFFSET_M - VEHICLE_COLLISION_RADIUS_M + 0.03,
      `40 m/s boosted vehicle nose tunneled past wall: z=${hit.z}`,
    );
  });

  it('uses the rendered nose and side pods when resolving vehicle collisions', () => {
    const dt = 1 / 60;

    const noseWorld = makeOpenWorld();
    noseWorld.colliders.push({
      id: 'nose-wall',
      category: 'wall',
      minX: -3,
      maxX: 3,
      minY: 0,
      maxY: 3,
      minZ: 5,
      maxZ: 5.2,
    });
    let nose = createInitialPlayerState(0, 0, 0, 0);
    for (let i = 0; i < 80; i++) {
      nose = stepPlayerPhysics(nose, { moveX: 0, moveZ: 1, run: false, vehicleMode: true }, noseWorld, dt);
    }
    assert.ok(
      nose.z <= 5 - VEHICLE_COLLISION_FRONT_OFFSET_M - VEHICLE_COLLISION_RADIUS_M + 0.04,
      `vehicle nose crossed the wall: z=${nose.z}`,
    );

    const sideWorld = makeOpenWorld();
    sideWorld.colliders.push({
      id: 'side-pod-wall',
      category: 'wall',
      minX: 0.98,
      maxX: 1.2,
      minY: 0,
      maxY: 3,
      minZ: -1.4,
      maxZ: 1.4,
    });
    const side = stepPlayerPhysics(
      createInitialPlayerState(0, 0, 0, 0),
      { moveX: 0, moveZ: 0, run: false, vehicleMode: true },
      sideWorld,
      dt,
    );
    assert.ok(side.x < -0.04, `side pod must be kept clear of the obstacle, got x=${side.x}`);
  });

  it('dynamic vehicle-to-pedestrian contacts include the full rendered nose envelope', () => {
    const vehicle = createPlayerVehicleEntity({
      id: 'local-vehicle',
      source: 'local',
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
      roomScope: 'exterior',
      districtId: 'central-nexus',
    });
    const pedestrian = createPlayerPedEntity({
      id: 'remote-pedestrian',
      source: 'remote',
      x: 0,
      y: 0,
      z: 2.1,
      yaw: Math.PI,
      roomScope: 'exterior',
      districtId: 'central-nexus',
    });
    const result = solveDynamicCollisions([vehicle, pedestrian], vehicle.id);
    assert.ok(
      result.events.some((event) =>
        event.type === 'vehicle-pedestrian' &&
        event.entityAId === 'local-vehicle' &&
        event.entityBId === 'remote-pedestrian'
      ),
      'a pedestrian just beyond the old 1.68m OBB must still contact the rendered vehicle nose',
    );
    assert.ok(result.localDeltaZ < -0.01, 'the dynamic solver must separate the vehicle from the pedestrian');
  });

  it('builds a sculpted futuristic hover coupe with 4 repulsors, spoiler, lights, and visible first-person cockpit', () => {
    const rig = createHoverVehicle();
    try {
      const requiredParts = [
        'vehicle-main-hull',
        'vehicle-front-splitter',
        'vehicle-cockpit-canopy',
        'vehicle-canopy-spine',
        'vehicle-hood-ridge',
        'vehicle-front-lightbar',
        'vehicle-rear-lightbar',
        'vehicle-rear-spoiler',
        'vehicle-left-pontoon',
        'vehicle-right-pontoon',
        'vehicle-left-front-repulsor',
        'vehicle-right-front-repulsor',
        'vehicle-left-rear-repulsor',
        'vehicle-right-rear-repulsor',
        'vehicle-left-thruster-core',
        'vehicle-right-thruster-core',
        'vehicle-headlight-wash',
        'vehicle-underglow',
        'vehicle-fp-cockpit',
        'vehicle-cockpit-hood',
        'vehicle-cockpit-dash',
        'vehicle-cockpit-speed-bar',
        'vehicle-cockpit-left-pillar',
        'vehicle-cockpit-right-pillar',
      ];
      for (const name of requiredParts) {
        assert.ok(rig.root.getObjectByName(name), `missing vehicle part: ${name}`);
      }

      // The collision samples must cover the rendered hard-body envelope rather
      // than just the transform origin. Check the main keel, nose, side pods and
      // outer side channels at all four XZ bounding corners.
      rig.root.updateMatrixWorld(true);
      for (const name of [
        'vehicle-main-hull',
        'vehicle-lower-keel',
        'vehicle-front-splitter',
        'vehicle-left-pontoon',
        'vehicle-right-pontoon',
        'vehicle-left-side-channel-upper',
        'vehicle-right-side-channel-upper',
      ]) {
        const part = rig.root.getObjectByName(name);
        assert.ok(part, `missing collision-envelope part ${name}`);
        const bounds = new THREE.Box3().setFromObject(part!);
        for (const x of [bounds.min.x, bounds.max.x]) {
          for (const z of [bounds.min.z, bounds.max.z]) {
            const nearestSample = Math.min(
              ...VEHICLE_COLLISION_SAMPLE_OFFSETS_M.map((offset) => Math.hypot(x, z - offset)),
            );
            assert.ok(
              nearestSample <= VEHICLE_COLLISION_RADIUS_M + 0.025,
              `${name} extends outside the physical hovercraft hull at x=${x.toFixed(3)}, z=${z.toFixed(3)} (nearest sample ${nearestSample.toFixed(3)}m)`,
            );
          }
        }
      }

      // The dynamic vehicle-vs-vehicle / vehicle-vs-pedestrian OBB must cover
      // the same rendered chassis envelope as the static three-point world hull.
      for (const name of [
        'vehicle-main-hull',
        'vehicle-lower-keel',
        'vehicle-front-splitter',
        'vehicle-front-lightbar',
        'vehicle-left-pontoon',
        'vehicle-right-pontoon',
        'vehicle-left-side-channel-upper',
        'vehicle-right-side-channel-upper',
        'vehicle-left-stabilizer',
        'vehicle-right-stabilizer',
      ]) {
        const part = rig.root.getObjectByName(name);
        assert.ok(part, `missing dynamic collision envelope part ${name}`);
        const bounds = new THREE.Box3().setFromObject(part!);
        assert.ok(
          Math.max(Math.abs(bounds.min.x), Math.abs(bounds.max.x)) <= HOVER_VEHICLE_HALF_WIDTH_M + 0.025,
          `${name} exceeds dynamic vehicle half-width ${HOVER_VEHICLE_HALF_WIDTH_M}m`,
        );
        assert.ok(
          Math.max(Math.abs(bounds.min.z), Math.abs(bounds.max.z)) <= HOVER_VEHICLE_HALF_LENGTH_M + 0.025,
          `${name} exceeds dynamic vehicle half-length ${HOVER_VEHICLE_HALF_LENGTH_M}m`,
        );
      }

      // Third-person driving: exterior body + underglow visible, cockpit hidden.
      rig.setVisible(true);
      rig.setTransition(null, null);
      rig.setFirstPersonMode(false);
      rig.setBodyVisible(true);
      const tp = rig.getDebugState();
      assert.equal(tp.visible, true);
      assert.equal(tp.bodyVisible, true);
      assert.equal(tp.cockpitVisible, false);

      // First-person driving: cockpit hood/pillars/speed bar visible, exterior hidden so camera doesn't clip.
      rig.setFirstPersonMode(true);
      rig.setBodyVisible(false);
      const fp = rig.getDebugState();
      assert.equal(fp.visible, true);
      assert.equal(fp.bodyVisible, false);
      assert.equal(fp.cockpitVisible, true);

      // Speed bar scales with speed and flips to amber tint on boost.
      const speedBar = rig.root.getObjectByName('vehicle-cockpit-speed-bar') as unknown as {
        scale: { x: number };
        material: { color: { getHex(): number } };
      };
      rig.update({
        x: 0,
        y: 0,
        z: 0,
        yaw: 0,
        dtSec: 1 / 60,
        speedMps: 0,
        lateralSpeedMps: 0,
        boost: false,
        reducedMotion: false,
      });
      const idleScale = speedBar.scale.x;
      rig.update({
        x: 0,
        y: 0,
        z: 0,
        yaw: 0,
        dtSec: 1 / 60,
        speedMps: 38,
        lateralSpeedMps: 0,
        boost: true,
        reducedMotion: false,
      });
      assert.ok(speedBar.scale.x > idleScale + 0.5, 'cockpit speed bar must scale up with velocity');
      assert.equal(speedBar.material.color.getHex(), 0xffcf6a, 'cockpit speed bar must illuminate amber on boost');

      // Third-person speed treatment gently stretches the hull and adds a faint afterimage.
      rig.setFirstPersonMode(false);
      rig.setBodyVisible(true);
      const bodyPivot = rig.root.getObjectByName("hover-vehicle-body-pivot") as { scale: { z: number } };
      const nearAfterimage = rig.root.getObjectByName("vehicle-speed-afterimage-near") as { visible: boolean };
      const farAfterimage = rig.root.getObjectByName("vehicle-speed-afterimage-far") as { visible: boolean };
      rig.update({
        x: 0, y: 0, z: 0, yaw: 0, dtSec: 1 / 60,
        speedMps: 38, lateralSpeedMps: 0, boost: true, reducedMotion: false,
        speedEffectsEnabled: true,
      });
      assert.ok(bodyPivot.scale.z > 1.03, "high speed should apply a subtle longitudinal stretch");
      assert.equal(nearAfterimage.visible, true, "near afterimage should appear at speed");
      assert.equal(farAfterimage.visible, true, "far afterimage should appear at high speed");
      rig.update({
        x: 0, y: 0, z: 0, yaw: 0, dtSec: 1 / 60,
        speedMps: 38, lateralSpeedMps: 0, boost: true, reducedMotion: false,
        speedEffectsEnabled: false,
      });
      assert.equal(bodyPivot.scale.z, 1, "disabled speed effects must remove the hull stretch");
      assert.equal(nearAfterimage.visible, false, "disabled speed effects must hide the near afterimage");
      assert.equal(farAfterimage.visible, false, "disabled speed effects must hide the far afterimage");
      rig.update({
        x: 0, y: 0, z: 0, yaw: 0, dtSec: 1 / 60,
        speedMps: 38, lateralSpeedMps: 0, boost: true, reducedMotion: true,
        speedEffectsEnabled: true,
      });
      assert.equal(bodyPivot.scale.z, 1, "Reduced Motion must suppress the hull stretch");
      assert.equal(nearAfterimage.visible, false, "Reduced Motion must suppress speed afterimages");
    } finally {
      rig.dispose();
    }
  });

  it('survives 20 repeated transformations without stuck transitions or overlapping full bodies', () => {
    const rig = createHoverVehicle();
    try {
      let state = createInitialWorldTransformationState();
      for (let cycle = 0; cycle < 20; cycle++) {
        state = requestWorldFormToggle(state, false);
        assert.ok(state.transition);
        const dir = state.transition!.direction;
        let completed = false;
        for (let step = 0; step < 30; step++) {
          const next = stepWorldTransformation(state, 0.05);
          state = next.state;
          rig.setTransition(next.completed ? null : next.progress, next.completed ? null : dir);
          const dbg = rig.getDebugState();
          if (!next.completed) {
            const vehicleMix = dir === 'to-vehicle' ? next.progress : 1 - next.progress;
            const charVisible = (1 - vehicleMix) >= 0.5;
            if (next.progress !== 0.5) {
              assert.notEqual(
                charVisible,
                dbg.bodyVisible,
                `overlapping or missing bodies at cycle=${cycle} dir=${dir} p=${next.progress}`,
              );
            }
          } else {
            completed = true;
            break;
          }
        }
        assert.equal(completed, true, `cycle ${cycle} must complete cleanly`);
        assert.equal(state.transition, null);
        assert.equal(state.form, cycle % 2 === 0 ? 'vehicle' : 'character');
      }
    } finally {
      rig.dispose();
    }
  });

  it('wires arrival reset, instant boost visuals, and vehicle diagnostics in SpatialWorldCanvas', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/world/SpatialWorldCanvas.tsx'),
      'utf8',
    );
    assert.ok(src.includes('hoverVehicle.setTransition(null, null);'));
    assert.ok(src.includes('hoverVehicle.setFirstPersonMode(false);'));
    assert.ok(src.includes('hoverVehicle.setFirstPersonMode('));
    assert.ok(src.includes('vehicle: {'));
    assert.ok(src.includes('...hoverVehicle.getDebugState()'));
    assert.ok(src.includes('braking: vehicleAudioActive'));
    assert.ok(src.includes('reversing: vehicleAudioActive'));
    assert.ok(src.includes('interpolatePlayerPhysicsState(previousPlayerPhysicsState, playerState, fixedStep.alpha)'));
    assert.ok(src.includes('playerYaw: renderCameraYaw'));
  });
});
