import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeWalletPlaneMetrics,
  createFrameBudgetState,
  createSeededRng,
  detectQualityTier,
  getTierConfig,
  hashSeed,
  isSoftwareRendererString,
  parseSavedQualityPreference,
  resolveEffectiveTier,
  updateFrameBudget,
  type HardwareCapabilities,
} from './spatialEngine';

const DESKTOP_GPU: HardwareCapabilities = {
  webgl2Supported: true,
  webglSupported: true,
  webgpuSupported: true,
  isSoftwareGl: false,
  rendererName: 'ANGLE (Apple, Apple M3 Pro, OpenGL 4.1)',
  deviceMemoryGb: 16,
  hardwareConcurrency: 12,
  maxTextureSize: 16384,
  reducedMotion: false,
  saveData: false,
  coarsePointer: false,
};

test('detectQualityTier chooses full for capable desktop GPU hardware', () => {
  assert.equal(detectQualityTier(DESKTOP_GPU), 'full');
});

test('detectQualityTier chooses balanced for mid-range mobile and software WebGL', () => {
  assert.equal(
    detectQualityTier({
      ...DESKTOP_GPU,
      deviceMemoryGb: 4,
      hardwareConcurrency: 8,
      coarsePointer: true,
      maxTextureSize: 8192,
    }),
    'balanced',
  );
  assert.equal(
    detectQualityTier({
      ...DESKTOP_GPU,
      isSoftwareGl: true,
      rendererName: 'Google Inc. (Google) ANGLE SwiftShader',
    }),
    'balanced',
  );
  assert.equal(isSoftwareRendererString('llvmpipe (LLVM 15.0.7)'), true);
  assert.equal(isSoftwareRendererString('Adreno (TM) 740'), false);
});

test('detectQualityTier chooses lite when WebGL unavailable, saveData enabled, or very constrained memory/cores', () => {
  assert.equal(detectQualityTier({ ...DESKTOP_GPU, webgl2Supported: false, webglSupported: false }), 'lite');
  assert.equal(detectQualityTier({ ...DESKTOP_GPU, saveData: true }), 'lite');
  assert.equal(detectQualityTier({ ...DESKTOP_GPU, deviceMemoryGb: 2 }), 'lite');
  assert.equal(detectQualityTier({ ...DESKTOP_GPU, hardwareConcurrency: 2 }), 'lite');
  assert.equal(detectQualityTier({ ...DESKTOP_GPU, maxTextureSize: 2048 }), 'lite');
});

test('resolveEffectiveTier honors manual overrides, hard WebGL absence, and thermal step-down', () => {
  assert.equal(
    resolveEffectiveTier({ preference: 'auto', detectedTier: 'full', webglSupported: true, thermalStepDown: 0 }),
    'full',
  );
  assert.equal(
    resolveEffectiveTier({ preference: 'auto', detectedTier: 'full', webglSupported: true, thermalStepDown: 1 }),
    'balanced',
  );
  assert.equal(
    resolveEffectiveTier({ preference: 'auto', detectedTier: 'full', webglSupported: true, thermalStepDown: 2 }),
    'lite',
  );
  assert.equal(
    resolveEffectiveTier({ preference: 'full', detectedTier: 'lite', webglSupported: true, thermalStepDown: 0 }),
    'full',
  );
  assert.equal(
    resolveEffectiveTier({ preference: 'full', detectedTier: 'full', webglSupported: false, thermalStepDown: 0 }),
    'lite',
  );
  assert.equal(
    resolveEffectiveTier({ preference: 'lite', detectedTier: 'full', webglSupported: true, thermalStepDown: 0 }),
    'lite',
  );
});

test('getTierConfig disables shadows, antialias, and idle loops under software GL or reduced motion', () => {
  const full = getTierConfig('full');
  assert.equal(full.useWebGL, true);
  assert.equal(full.shadows, true);
  assert.equal(full.maxPixelRatio, 2);

  const sw = getTierConfig('full', { isSoftwareGl: true });
  assert.equal(sw.shadows, false);
  assert.equal(sw.antialias, false);
  assert.equal(sw.maxPixelRatio, 1);

  const rm = getTierConfig('full', { reducedMotion: true });
  assert.equal(rm.idleAnimation, false);
  assert.equal(rm.pointerParallax, false);

  const lite = getTierConfig('lite');
  assert.equal(lite.useWebGL, false);
  assert.equal(lite.particleFactor, 0);
});

test('updateFrameBudget ignores single spikes and steps down only after sustained slow frames', () => {
  let state = createFrameBudgetState();
  // One GC spike should never downgrade
  state = updateFrameBudget(state, 180, 22);
  assert.equal(state.stepDown, 0);

  // Sustained slow frames (~60ms vs 22ms budget) step down once
  for (let i = 0; i < 40; i++) {
    state = updateFrameBudget(state, 65, 22);
  }
  assert.equal(state.stepDown, 1);

  // Continued severe pressure steps down to lite (2)
  for (let i = 0; i < 50; i++) {
    state = updateFrameBudget(state, 75, 22);
  }
  assert.equal(state.stepDown, 2);

  // Background-tab outliers (>500ms) are ignored safely
  const before = state;
  assert.equal(updateFrameBudget(before, 2400, 22), before);
});

test('seeded RNG and wallet plane normalization are deterministic and clamped', () => {
  assert.equal(hashSeed('draftwork'), hashSeed('draftwork'));
  assert.notEqual(hashSeed('alice'), hashSeed('bob'));

  const a = createSeededRng('project-alpha');
  const b = createSeededRng('project-alpha');
  assert.equal(a(), b());
  assert.equal(a(), b());

  const planes = computeWalletPlaneMetrics({
    dpBalance: 1200,
    prScore: 420,
    gamingXp: 900,
    nysorXp: 0,
    commerceOrderCount: 2,
  });
  assert.ok(planes.dpRatio > planes.nysorRatio);
  assert.ok(planes.prRatio > 0.14 && planes.prRatio <= 1);
  assert.equal(planes.hasCommerce, true);
  assert.equal(parseSavedQualityPreference('balanced'), 'balanced');
  assert.equal(parseSavedQualityPreference('invalid'), 'auto');
});
