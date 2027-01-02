import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as THREE from 'three';
import {
  MAX_STEP_HEIGHT_M,
  createInitialPlayerState,
  stepPlayerPhysics,
  type PhysicsWorld,
  type PlayerInput,
} from './nocturnePhysics';
import {
  createInitialThirdPersonCameraState,
  resolveThirdPersonCameraPose,
  stepThirdPersonCamera,
} from './thirdPersonCamera';
import { MASTERPLAN_DISTRICTS, QUALITY_PROFILES, getMasterplanCenterWorld } from './nocturneMasterplan';
import { NocturneWorldStreamer } from './worldStreaming';
import { applyTextureBudget } from '../components/world/engine/worldAssetPipeline';

const ROOT = path.resolve(import.meta.dirname, '../..');

function read(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

test('Commons fountain ripples reuse canonical pool meshes without coplanar duplicates', () => {
  const source = read('src/components/world/nocturneMasterplanBuilder.ts');
  assert.match(source, /const rippleSouth = ripple;/);
  assert.match(source, /const rippleNorth = secondaryRipples\\[0\\] \\?\\? null;/);
  assert.doesNotMatch(source, /const rippleGeo = trackGeo\\(geos, new THREE\\.RingGeometry\\(0\\.9, 1\\.15, 24\\)\\)/);
  assert.match(source, /if \\(d\\.id !== 'commons'\\) \\{/);
});

test('numeric spatial-grid keys detect solid collisions accurately across negative and positive quadrants', () => {
  const world: PhysicsWorld = {
    groundY: 0,
    colliders: [
      { id: 'neg-wall', minX: -905, maxX: -900, minY: 0, maxY: 6, minZ: -910, maxZ: -890, category: 'wall' },
      { id: 'pos-wall', minX: 900, maxX: 905, minY: 0, maxY: 6, minZ: 890, maxZ: 910, category: 'wall' },
    ],
    orientedDecks: [],
    stairs: [],
    elevators: [],
    doors: [],
  };

  // Approach wall in negative quadrant (-X/-Z)
  let negState = createInitialPlayerState(-897, 0, -900, Math.PI * 0.5);
  const pushNeg: PlayerInput = {
    moveX: 0, moveZ: 1, run: true, worldHalfExtentM: 1500,
    referenceYaw: Math.PI * 0.5, controlScheme: 'camera-relative',
  };
  for (let i = 0; i < 60; i++) negState = stepPlayerPhysics(negState, pushNeg, world, 1 / 60);
  assert.ok(negState.x >= -900 + 0.35, `Expected negative-quadrant wall block, got x=${negState.x}`);

  // Approach wall in positive quadrant (+X/+Z)
  let posState = createInitialPlayerState(897, 0, 900, -Math.PI * 0.5);
  const pushPos: PlayerInput = {
    moveX: 0, moveZ: 1, run: true, worldHalfExtentM: 1500,
    referenceYaw: -Math.PI * 0.5, controlScheme: 'camera-relative',
  };
  for (let i = 0; i < 60; i++) posState = stepPlayerPhysics(posState, pushPos, world, 1 / 60);
  assert.ok(posState.x <= 900 - 0.35, `Expected positive-quadrant wall block, got x=${posState.x}`);

  // Third-person camera numeric grid finds negative-quadrant wall cleanly
  // Looking +X (yaw = -PI/2) puts boom behind player toward -X (into neg-wall at -900)
  const camPose = resolveThirdPersonCameraPose(
    { x: -898.5, y: 1.48, z: -900 },
    Math.PI * 0.5,
    -0.1,
    4.8,
    0,
    0,
    world.colliders,
  );
  assert.equal(camPose.obstructed, true, 'Camera must detect wall in negative quadrant');
  assert.ok(camPose.camX > -900, `Camera must stay outside negative-quadrant wall (got x=${camPose.camX})`);
});

test('high-speed vehicle and sprint ramp descent stay grounded without micro-bounce chatter', () => {
  // Downward ramp spanning z=0 (top y=4m) to z=14 (ground y=0m)
  const deck = {
    id: 'test-ramp',
    centerX: 0,
    centerZ: 7,
    rotY: 0,
    halfWidthM: 4,
    halfLengthM: 7,
    startY: 4,
    endY: 0,
  };
  const world: PhysicsWorld = {
    groundY: 0,
    colliders: [],
    orientedDecks: [deck],
    stairs: [],
    elevators: [],
    doors: [],
  };

  let vState = createInitialPlayerState(0, 4, 0.5, 0);
  vState.grounded = true;
  const vInput: PlayerInput = {
    moveX: 0, moveZ: 1, run: true, worldHalfExtentM: 100,
    referenceYaw: 0, controlScheme: 'camera-relative',
    vehicleMode: true,
  };
  let airborneFrames = 0;
  let movedPastRampMid = false;
  for (let i = 0; i < 60; i++) {
    vState = stepPlayerPhysics(vState, vInput, world, 1 / 60);
    if (vState.z > 7) movedPastRampMid = true;
    if (vState.z > 1 && vState.z < 13 && !vState.grounded) {
      airborneFrames += 1;
    }
  }
  assert.equal(movedPastRampMid, true, `Vehicle should descend past ramp midpoint (got z=${vState.z})`);
  assert.equal(airborneFrames, 0, `Expected smooth grounded ramp descent (got ${airborneFrames} airborne frames)`);
  assert.ok(MAX_STEP_HEIGHT_M * 0.45 > 0.08);
});

test('closed moving elevator cab contains player using current substep coordinates', () => {
  const world: PhysicsWorld = {
    groundY: 0,
    colliders: [],
    orientedDecks: [],
    stairs: [],
    elevators: [
      {
        id: 'el-1',
        label: 'Test Lift',
        districtId: 'central-nexus',
        minX: -2,
        maxX: 2,
        minZ: -2,
        maxZ: 2,
        doorSide: 'south',
        floors: [
          { index: 0, label: 'L1', elevationY: 0 },
          { index: 1, label: 'L2', elevationY: 6 },
        ],
        currentFloorIndex: 0,
        targetFloorIndex: 1,
        currentY: 0,
        doorProgress: 0.0, // closed
        moving: true,
        dwellTimerSec: 0,
      },
    ],
    doors: [],
  };

  let state = createInitialPlayerState(1.4, 0, 0, -Math.PI * 0.5);
  state.ridingElevatorId = 'el-1';
  const pushOut: PlayerInput = {
    moveX: 0, moveZ: 1, run: true, worldHalfExtentM: 100,
    referenceYaw: -Math.PI * 0.5, controlScheme: 'camera-relative',
  };
  for (let i = 0; i < 40; i++) {
    state = stepPlayerPhysics(state, pushOut, world, 1 / 60);
  }
  assert.ok(state.x <= 2 - 0.3, `Expected player contained inside closed elevator cab, got x=${state.x}`);
});

test('NocturneWorldStreamer applies hysteresis to district LOD bands to prevent boundary popping', () => {
  const streamer = new NocturneWorldStreamer();
  const profile = QUALITY_PROFILES.balanced;
  const nexus = MASTERPLAN_DISTRICTS[0];
  const center = getMasterplanCenterWorld(nexus);

  // Just inside immediateRadiusM -> immediate
  const snapInside = streamer.update({
    tick: 1,
    cameraX: center.x + profile.immediateRadiusM - 2,
    cameraZ: center.z,
    profileId: 'balanced',
  });
  assert.equal(snapInside.districtLods[nexus.id].band, 'immediate');

  // Step 8m past boundary (still within HYSTERESIS_M = 18m) -> must HOLD immediate
  const snapHold = streamer.update({
    tick: 2,
    cameraX: center.x + profile.immediateRadiusM + 8,
    cameraZ: center.z,
    profileId: 'balanced',
  });
  assert.equal(snapHold.districtLods[nexus.id].band, 'immediate');

  // Step past boundary + hysteresis pad -> transitions cleanly to high
  const snapDrop = streamer.update({
    tick: 3,
    cameraX: center.x + profile.immediateRadiusM + 26,
    cameraZ: center.z,
    profileId: 'balanced',
  });
  assert.equal(snapDrop.districtLods[nexus.id].band, 'high');
});

test('stepThirdPersonCamera reuseFullPose short-circuit preserves exact pose in open space', () => {
  const prev = createInitialThirdPersonCameraState(
    { x: 0, y: 0, z: 0, yaw: 0, pitch: -0.1 },
    4.8,
  );
  const next = stepThirdPersonCamera(
    prev,
    {
      playerX: 0,
      playerY: 0,
      playerZ: 0,
      playerYaw: 0,
      playerPitch: -0.1,
      configuredDistanceM: 4.8,
      reducedMotion: true,
    },
    [],
    1 / 60,
  );
  assert.equal(next.currentDistanceM, 4.8);
  assert.equal(next.obstructed, false);
});

test('applyTextureBudget is idempotent and does not bump texture version on unchanged settings', () => {
  const tex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
  const opts = {
    profileId: 'high' as const,
    rendererMaxAnisotropy: 8,
    colorSpace: 'srgb' as const,
  };
  applyTextureBudget(tex, opts);
  const versionAfterFirst = tex.version;
  applyTextureBudget(tex, opts);
  assert.equal(tex.version, versionAfterFirst, 'Repeated applyTextureBudget with identical settings must not trigger GPU re-upload');
  tex.dispose();
});

test('illustratedMaterials and nocturneMaterials enforce NoColorSpace, brushed roughness calibration, and GPU byte reporting', () => {
  const illustratedSrc = read('src/components/world/illustratedMaterials.ts');
  assert.match(illustratedSrc, /tex\.colorSpace\s*=\s*THREE\.NoColorSpace/);

  const nocturneSrc = read('src/components/world/nocturneMaterials.ts');
  assert.match(nocturneSrc, /estimateGpuMemoryBytes:\s*\(\)\s*=>\s*number/);
  assert.match(nocturneSrc, /withMetalPbr/);
  assert.match(nocturneSrc, /withStonePbr/);
  // Verify brushed metal roughness multiplier isn't accidentally mirror chrome (0.26 * 0.525 = 0.136)
  const metalRoughMatch = nocturneSrc.match(/architecturalMetalDetail = track\(new THREE\.MeshStandardMaterial\(\{[\s\S]*?roughness:\s*([0-9.]+)/);
  assert.ok(metalRoughMatch, 'architecturalMetalDetail roughness must be present');
  assert.ok(
    Number(metalRoughMatch[1]) * (134 / 255) >= 0.22,
    `architecturalMetalDetail effective roughness too chrome-like: ${Number(metalRoughMatch[1]) * (134 / 255)}`,
  );
});
