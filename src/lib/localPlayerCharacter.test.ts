import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CHARACTER_DIMENSIONS,
  createInitialCharacterAnimState,
  resolveAvatarCoatColor,
  shadeHexColor,
  shouldShowLocalCharacter,
  stepCharacterAnimation,
} from './localPlayerCharacter.ts';
import {
  AVATAR_COAT_PALETTE,
  DEFAULT_PERSONALIZATION_PREFS,
} from './nocturnePersonalization.ts';
import { PLAYER_HEIGHT_M, PLAYER_RADIUS_M } from './nocturnePhysics.ts';

describe('Local player character animation & personalization', () => {
  it('matches the physics capsule human-scale dimensions', () => {
    assert.equal(CHARACTER_DIMENSIONS.totalHeightM, PLAYER_HEIGHT_M);
    assert.equal(CHARACTER_DIMENSIONS.radiusM, PLAYER_RADIUS_M);
    assert.ok(CHARACTER_DIMENSIONS.hipHeightM > 0 && CHARACTER_DIMENSIONS.hipHeightM < PLAYER_HEIGHT_M);
  });

  it('reuses avatar coat palette personalization and safely falls back on invalid values', () => {
    for (const hex of AVATAR_COAT_PALETTE) {
      assert.equal(resolveAvatarCoatColor(hex), hex);
    }
    assert.equal(resolveAvatarCoatColor(0xff0000), DEFAULT_PERSONALIZATION_PREFS.avatarColorHex);
    assert.equal(resolveAvatarCoatColor(-1), DEFAULT_PERSONALIZATION_PREFS.avatarColorHex);
    assert.equal(resolveAvatarCoatColor(Number.NaN), DEFAULT_PERSONALIZATION_PREFS.avatarColorHex);
    assert.equal(resolveAvatarCoatColor('blue'), DEFAULT_PERSONALIZATION_PREFS.avatarColorHex);

    const darker = shadeHexColor(0x80a0c0, 0.5);
    assert.equal(darker, 0x405060);
  });

  it('transitions smoothly between idle, walk, run, and air poses', () => {
    let state = createInitialCharacterAnimState();

    // Idle produces subtle breathing without limb stride swing
    const idleStep = stepCharacterAnimation(
      state,
      { speedMps: 0, isRunning: false, grounded: true },
      0.25,
    );
    state = idleStep.state;
    assert.equal(idleStep.pose.mode, 'idle');
    assert.equal(idleStep.pose.leftLegX, 0);
    assert.equal(idleStep.pose.rightLegX, 0);
    assert.ok(Math.abs(idleStep.pose.bodyBobY) > 0, 'idle breathing should move body slightly');

    // Walk ramps strideWeight up and swings legs & arms in opposition
    let walkMaxLeg = 0;
    for (let i = 0; i < 40; i += 1) {
      const res = stepCharacterAnimation(
        state,
        { speedMps: 2.0, isRunning: false, grounded: true },
        0.025,
      );
      state = res.state;
      assert.equal(res.pose.mode, 'walk');
      assert.ok(Math.abs(res.pose.leftLegX + res.pose.rightLegX) < 0.0001);
      assert.ok(Math.sign(res.pose.leftLegX) === -Math.sign(res.pose.leftArmX) || res.pose.leftLegX === 0);
      walkMaxLeg = Math.max(walkMaxLeg, Math.abs(res.pose.leftLegX));
    }
    assert.ok(walkMaxLeg > 0.2, `expected visible walk leg swing, got ${walkMaxLeg}`);
    const walkRunBlend = state.runBlend;

    // Run increases cadence, forward lean, coat flare, and stride amplitude
    let runMaxLeg = 0;
    let runMaxLean = 0;
    for (let i = 0; i < 40; i += 1) {
      const res = stepCharacterAnimation(
        state,
        { speedMps: 5.5, isRunning: true, grounded: true },
        0.025,
      );
      state = res.state;
      assert.equal(res.pose.mode, 'run');
      runMaxLeg = Math.max(runMaxLeg, Math.abs(res.pose.leftLegX));
      runMaxLean = Math.max(runMaxLean, res.pose.bodyLeanX);
    }
    assert.ok(state.runBlend > walkRunBlend);
    assert.ok(runMaxLeg > walkMaxLeg, 'running should have larger stride than walking');
    assert.ok(runMaxLean > 0.12, 'running should lean forward');

    // Air pose triggers tuck and compresses ground contact shadow
    const airStep = stepCharacterAnimation(
      state,
      { speedMps: 3.0, isRunning: true, grounded: false },
      0.016,
    );
    assert.equal(airStep.pose.mode, 'air');
    assert.ok(airStep.pose.shadowScale < 0.85);
  });

  it('respects reduced motion by suppressing oscillatory bob and limb swing', () => {
    const res = stepCharacterAnimation(
      createInitialCharacterAnimState(),
      { speedMps: 3.5, isRunning: true, grounded: true, reducedMotion: true },
      0.05,
    );
    assert.equal(res.pose.bodyBobY, 0);
    assert.equal(res.pose.leftLegX, 0);
    assert.equal(res.pose.rightLegX, 0);
    assert.equal(res.pose.leftArmX, 0);
    assert.equal(res.pose.rightArmX, 0);
    assert.ok(res.pose.bodyLeanX > 0);
  });

  it('hides the mesh in first-person eye view, transit rides, and sanctuary overview', () => {
    assert.equal(
      shouldShowLocalCharacter({
        isFirstPersonEyeCamera: true,
        cameraDistanceM: 0.1,
        activeTransitJourney: false,
        inSanctuaryOverview: false,
      }),
      false,
    );
    assert.equal(
      shouldShowLocalCharacter({
        isFirstPersonEyeCamera: false,
        cameraDistanceM: 0.4,
        activeTransitJourney: false,
        inSanctuaryOverview: false,
      }),
      false,
    );
    assert.equal(
      shouldShowLocalCharacter({
        isFirstPersonEyeCamera: false,
        cameraDistanceM: 25,
        activeTransitJourney: true,
        inSanctuaryOverview: false,
      }),
      false,
    );
    assert.equal(
      shouldShowLocalCharacter({
        isFirstPersonEyeCamera: false,
        cameraDistanceM: 25,
        activeTransitJourney: false,
        inSanctuaryOverview: true,
      }),
      false,
    );
    assert.equal(
      shouldShowLocalCharacter({
        isFirstPersonEyeCamera: false,
        cameraDistanceM: 48,
        activeTransitJourney: false,
        inSanctuaryOverview: false,
      }),
      true,
    );
  });

  it('wires local player character into SpatialWorldCanvas with disposal and zero external assets', () => {
    const canvasSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/world/SpatialWorldCanvas.tsx'),
      'utf8',
    );
    const meshSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/world/localPlayerCharacterMesh.ts'),
      'utf8',
    );
    assert.ok(canvasSrc.includes('createLocalPlayerCharacter('));
    assert.ok(canvasSrc.includes('localCharacter.setCoatColor('));
    assert.ok(canvasSrc.includes('localCharacter, ...palette.disposables'));
    assert.ok(meshSrc.includes('dispose()'));
    assert.equal(/\.(glb|gltf|fbx|obj|png|jpg)\b/i.test(meshSrc), false);
    assert.equal(/\b(SkinnedMesh|Skeleton|Bone)\b/.test(meshSrc), false);
  });
});
