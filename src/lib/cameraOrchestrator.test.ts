import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  applyRenderedCameraPose,
  buildCameraModeConfig,
  commitDesiredPose,
  composeRenderedPose,
  createCameraOrchestratorState,
  resolveActiveCameraTransitionOwner,
  resolveCameraPoseForMode,
  resolveEffectiveFov,
  resolveFirstPersonEyePose,
  resolveResizeCameraPolicy,
  stepCameraOrchestrator,
  type ThreeCameraTarget,
} from './cameraOrchestrator';

function createMockCamera(aspect = 16 / 9): ThreeCameraTarget & {
  pos: [number, number, number];
  quat: [number, number, number, number];
  lookedAt: [number, number, number] | null;
  projUpdates: number;
} {
  const cam = {
    pos: [0, 0, 0] as [number, number, number],
    quat: [0, 0, 0, 1] as [number, number, number, number],
    lookedAt: null as [number, number, number] | null,
    projUpdates: 0,
    fov: 50,
    aspect,
    position: {
      set(x: number, y: number, z: number) {
        cam.pos = [x, y, z];
      },
    },
    quaternion: {
      set(x: number, y: number, z: number, w: number) {
        cam.quat = [x, y, z, w];
      },
    },
    lookAt(x: number, y: number, z: number) {
      cam.lookedAt = [x, y, z];
    },
    updateProjectionMatrix() {
      cam.projUpdates += 1;
    },
  };
  return cam;
}

describe('cameraOrchestrator — canonical pose model & mode preservation', () => {
  it('represents orbit, first-person, and third-person modes via discriminated config', () => {
    const orbit = buildCameraModeConfig('orbit', { defaultOrbitFov: 48 });
    assert.equal(orbit.mode, 'orbit');
    assert.equal(orbit.enableParallax, true);
    assert.equal(orbit.defaultFov, 48);

    const fp = buildCameraModeConfig('first-person', { eyeHeightM: 1.72 });
    assert.equal(fp.mode, 'first-person');
    assert.equal(fp.eyeHeightM, 1.72);

    const tp = buildCameraModeConfig('third-person', { thirdPersonDistanceM: 5.5 });
    assert.equal(tp.mode, 'third-person');
    assert.equal(tp.distanceM, 5.5);
  });

  it('keeps desired, interpolated, and rendered poses strictly separated when applying transient offsets', () => {
    const state = createCameraOrchestratorState('orbit', {
      position: { x: 10, y: 12, z: 20 },
      target: { x: 0, y: 2, z: 0 },
      fov: 46,
      source: 'orbit-state',
    });

    composeRenderedPose(state, {
      aspect: 16 / 9,
      idleParallaxEnabled: true,
      offsets: {
        arcOffsetY: 3.0,
        parallaxX: 1.0,
        parallaxY: 1.0,
        scrollOffset: 1.0,
        motionScale: 1.0,
      },
    });

    assert.deepEqual(state.desired.position, { x: 10, y: 12, z: 20 });
    assert.deepEqual(state.interpolated.position, { x: 10, y: 12, z: 20 });
    assert.equal(state.rendered.position.x, 10.65);
    assert.equal(state.rendered.position.y, 12 + 3.0 + 0.35 + 1.15);
    assert.equal(state.rendered.position.z, 20);
  });

  it('keeps third-person strictly on the trailing rig across route changes and never collapses to eye height', () => {
    const pose = resolveCameraPoseForMode({
      mode: 'third-person',
      player: { x: 10, y: 0, z: 20, yaw: 0, pitch: 0 },
      thirdPersonRig: { camX: 10, camY: 3.2, camZ: 15.2, focusX: 10, focusY: 1.5, focusZ: 21 },
      eyeHeightM: 1.68,
      defaultOrbitFov: 46,
      splitDesktop: false,
      insideDisplayRoom: true,
    });
    assert.equal(pose.source, 'third-person-rig');
    assert.deepEqual(pose.position, { x: 10, y: 3.2, z: 15.2 });
    assert.deepEqual(pose.target, { x: 10, y: 1.5, z: 21 });

    // Third-person ignores aerial parallax/scroll drift in composeRenderedPose
    const state = createCameraOrchestratorState('third-person', pose);
    composeRenderedPose(state, {
      aspect: 16 / 9,
      idleParallaxEnabled: true,
      offsets: { arcOffsetY: 4, parallaxX: 1, parallaxY: 1, scrollOffset: 1, motionScale: 1 },
    });
    assert.deepEqual(state.rendered.position, { x: 10, y: 3.2, z: 15.2 });
  });

  it('aligns first-person camera exactly with player eye height and rejects aerial parallax drift', () => {
    const pose = resolveFirstPersonEyePose({
      player: { x: 5, y: 5.4, z: -8, yaw: 0, pitch: 0 },
      eyeHeightM: 1.68,
      insideDisplayRoom: true,
      baseFov: 58,
    });
    assert.equal(pose.source, 'first-person-eye');
    assert.deepEqual(pose.position, { x: 5, y: 7.08, z: -8 });
    assert.equal(pose.target.z, 16);

    const state = createCameraOrchestratorState('first-person', pose);
    composeRenderedPose(state, {
      aspect: 16 / 9,
      idleParallaxEnabled: true,
      offsets: { arcOffsetY: 2.5, parallaxX: 1, parallaxY: 1, scrollOffset: 1, motionScale: 1 },
    });
    assert.deepEqual(state.rendered.position, { x: 5, y: 7.08, z: -8 });
  });

  it('enforces fov-only viewport resize policy across all modes and transitions', () => {
    assert.equal(
      resolveResizeCameraPolicy({
        mode: 'third-person',
        transitionOwner: 'none',
        inSanctuary: false,
        inAtlasOverview: false,
      }),
      'fov-only',
    );
    assert.equal(
      resolveResizeCameraPolicy({
        mode: 'first-person',
        transitionOwner: 'none',
        inSanctuary: false,
        inAtlasOverview: false,
      }),
      'fov-only',
    );
    assert.equal(
      resolveResizeCameraPolicy({
        mode: 'orbit',
        transitionOwner: 'preset-transition',
        inSanctuary: false,
        inAtlasOverview: false,
      }),
      'fov-only',
    );
    assert.ok(resolveEffectiveFov(58, 0.5) > 58);
    assert.equal(resolveEffectiveFov(58, 16 / 9), 58);
  });

  it('arbitrates transition ownership cleanly so competing paths never overwrite each other', () => {
    assert.equal(
      resolveActiveCameraTransitionOwner({
        hasTransitJourney: true,
        hasCinematicEntry: true,
        hasAtlasTrajectory: true,
        hasPresetTransition: true,
        hasChoreography: true,
      }),
      'transit',
    );
    assert.equal(
      resolveActiveCameraTransitionOwner({
        hasTransitJourney: false,
        hasCinematicEntry: true,
        hasAtlasTrajectory: true,
        hasPresetTransition: true,
        hasChoreography: true,
      }),
      'cinematic-entry',
    );
    assert.equal(
      resolveActiveCameraTransitionOwner({
        hasTransitJourney: false,
        hasCinematicEntry: false,
        hasAtlasTrajectory: true,
        hasPresetTransition: true,
        hasChoreography: true,
      }),
      'atlas-trajectory',
    );
    assert.equal(
      resolveActiveCameraTransitionOwner({
        hasTransitJourney: false,
        hasCinematicEntry: false,
        hasAtlasTrajectory: false,
        hasPresetTransition: true,
        hasChoreography: true,
      }),
      'preset-transition',
    );
    assert.equal(
      resolveActiveCameraTransitionOwner({
        hasTransitJourney: false,
        hasCinematicEntry: false,
        hasAtlasTrajectory: false,
        hasPresetTransition: false,
        hasChoreography: true,
      }),
      'choreography',
    );
    assert.equal(
      resolveActiveCameraTransitionOwner({
        hasTransitJourney: false,
        hasCinematicEntry: false,
        hasAtlasTrajectory: false,
        hasPresetTransition: false,
        hasChoreography: false,
      }),
      'none',
    );
  });

  it('preserves orbit damping, floor clamping, arched flights, and reduced-motion instant snaps', () => {
    const state = createCameraOrchestratorState('orbit', {
      position: { x: 0, y: 10, z: 0 },
      target: { x: 0, y: 0, z: 0 },
      fov: 46,
      source: 'orbit-state',
    });

    commitDesiredPose(
      state,
      { position: { x: 40, y: 10, z: 0 }, target: { x: 40, y: 0, z: 0 }, fov: 60, source: 'orbit-state' },
      { trackFlight: true },
    );
    const step = stepCameraOrchestrator(state, {
      dt: 0.1,
      reducedMotion: false,
      aspect: 16 / 9,
      dampingOwnsPosition: true,
      idleParallaxEnabled: false,
    });
    assert.equal(step.moving, true);
    assert.ok(step.arcOffsetY > 0);
    assert.ok(state.interpolated.position.x > 0 && state.interpolated.position.x < 40);

    // Reduced motion snaps instantaneously with zero arc
    const rmStep = stepCameraOrchestrator(state, {
      dt: 0.016,
      reducedMotion: true,
      aspect: 16 / 9,
      dampingOwnsPosition: true,
      idleParallaxEnabled: false,
    });
    assert.equal(rmStep.arcOffsetY, 0);
    assert.equal(state.interpolated.position.x, 40);
    assert.equal(state.rendered.fov, 60);

    // Orbit mode enforces floor clamp
    commitDesiredPose(state, { position: { x: 0, y: 0.5, z: 0 }, target: { x: 0, y: 0, z: 0 }, fov: 46, source: 'orbit-state' }, { snap: true });
    stepCameraOrchestrator(state, {
      dt: 0.016,
      reducedMotion: true,
      aspect: 16 / 9,
      dampingOwnsPosition: true,
      idleParallaxEnabled: false,
    });
    assert.equal(state.interpolated.position.y, 2.2);
  });

  it('commits camera transform & projection strictly through applyRenderedCameraPose', () => {
    const cam = createMockCamera(16 / 9);
    const updated = applyRenderedCameraPose(cam, {
      position: { x: 1, y: 2, z: 3 },
      target: { x: 4, y: 5, z: 6 },
      fov: 62,
      source: 'third-person-rig',
    });
    assert.equal(updated, true);
    assert.deepEqual(cam.pos, [1, 2, 3]);
    assert.deepEqual(cam.lookedAt, [4, 5, 6]);
    assert.equal(cam.fov, 62);
    assert.equal(cam.projUpdates, 1);

    // Quaternion override writes quaternion instead of lookAt
    applyRenderedCameraPose(
      cam,
      {
        position: { x: 2, y: 3, z: 4 },
        target: { x: 0, y: 0, z: 0 },
        fov: 62,
        quaternion: { x: 0.1, y: 0.2, z: 0.3, w: 0.9 },
        source: 'preset-transition',
      },
      { quaternionOverride: true },
    );
    assert.deepEqual(cam.quat, [0.1, 0.2, 0.3, 0.9]);
    assert.equal(cam.projUpdates, 1);
  });

  it('enforces single authoritative camera commit path in SpatialWorldCanvas.tsx', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/world/SpatialWorldCanvas.tsx'),
      'utf8',
    );
    assert.equal(/camera\.position\.(set|copy)\(/.test(src), false, 'No direct camera.position.set/copy allowed');
    assert.equal(/camera\.lookAt\(/.test(src), false, 'No direct camera.lookAt allowed');
    assert.equal(/camera\.fov\s*=/.test(src), false, 'No direct camera.fov assignment allowed');
    assert.equal(/camera\.updateProjectionMatrix\(/.test(src), false, 'No direct camera.updateProjectionMatrix allowed');
    assert.ok(src.includes('applyRenderedCameraPose('), 'Must commit through applyRenderedCameraPose');
    assert.ok(src.includes('resolveResizeCameraPolicy('), 'Resize must use canonical resize policy');
    assert.ok(src.includes('resolveActiveCameraTransitionOwner('), 'Must arbitrate single transition owner');
  });
});
