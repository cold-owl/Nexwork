import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FrameTimeSampler,
  computeAdaptivePixelRatio,
  computeSnappedShadowCenter,
  resolveArchitecturalGlassTier,
  resolveArchitecturalPbrTextureSize,
  resolveRenderTierPath,
  resolveShadowExtentForTier,
  resolveShadowUpdateInterval,
  resolveWorldGraphicsPreset,
  shouldUpdateShadowMap,
} from './renderProfile.ts';
import {
  QUALITY_PROFILES,
  classifyGpuClass,
  selectInitialQualityProfile,
} from '../../../lib/nocturneMasterplan.ts';
import { NocturneWorldStreamer } from '../../../lib/worldStreaming.ts';
import { DETAIL_NORMAL_SHADER_CACHE_KEY } from '../nocturneMaterials.ts';

test('computeAdaptivePixelRatio forces 1.0 on software WebGL and clamps hardware DPR', () => {
  assert.equal(
    computeAdaptivePixelRatio({
      isSoftwareGl: true,
      maxPixelRatio: 2,
      resolutionScale: 1.25,
      devicePixelRatio: 3,
    }),
    1,
  );
  assert.equal(
    computeAdaptivePixelRatio({
      isSoftwareGl: false,
      maxPixelRatio: 1.5,
      resolutionScale: 1.0,
      devicePixelRatio: 3,
    }),
    1.5,
  );
  assert.equal(
    computeAdaptivePixelRatio({
      isSoftwareGl: false,
      maxPixelRatio: 2,
      resolutionScale: 0.2,
      devicePixelRatio: 1,
    }),
    0.5,
  );
  assert.equal(
    computeAdaptivePixelRatio({
      isSoftwareGl: false,
      maxPixelRatio: 2,
      resolutionScale: 1.5,
      devicePixelRatio: 2,
    }),
    2,
  );
});

test('resolveArchitecturalPbrTextureSize respects software GL and quality-tier memory budgets', () => {
  assert.equal(resolveArchitecturalPbrTextureSize({ qualityProfileId: 'ultra', isSoftwareGl: true }), 0);
  assert.equal(resolveArchitecturalPbrTextureSize({ qualityProfileId: 'high', isSoftwareGl: true }), 0);
  assert.equal(resolveArchitecturalPbrTextureSize({ qualityProfileId: 'mobile', isSoftwareGl: false }), 0);
  assert.equal(resolveArchitecturalPbrTextureSize({ qualityProfileId: 'performance', isSoftwareGl: false }), 128);
  assert.equal(resolveArchitecturalPbrTextureSize({ qualityProfileId: 'balanced', isSoftwareGl: false }), 128);
  assert.equal(resolveArchitecturalPbrTextureSize({ qualityProfileId: 'high', isSoftwareGl: false }), 256);
  assert.equal(resolveArchitecturalPbrTextureSize({ qualityProfileId: 'ultra', isSoftwareGl: false }), 256);
});

test('resolveWorldGraphicsPreset enables ACES filmic tone mapping and PBR reflections across tiers with soft shadows on capable hardware', () => {
  assert.deepEqual(
    resolveWorldGraphicsPreset({ qualityProfileId: 'ultra', isSoftwareGl: false }),
    {
      toneMapping: 'aces-filmic',
      toneMappingExposure: 1.08,
      shadowFilter: 'pcf-soft',
      environmentIntensity: 0.92,
      exposureScale: 1.03,
      environmentIntensityScale: 1.08,
      maxAnisotropyCap: 8,
    },
  );
  assert.deepEqual(
    resolveWorldGraphicsPreset({ qualityProfileId: 'high', isSoftwareGl: false }),
    {
      toneMapping: 'aces-filmic',
      toneMappingExposure: 1.06,
      shadowFilter: 'pcf-soft',
      environmentIntensity: 0.85,
      exposureScale: 1.01,
      environmentIntensityScale: 1.0,
      maxAnisotropyCap: 8,
    },
  );
  assert.equal(resolveWorldGraphicsPreset({ qualityProfileId: 'balanced', isSoftwareGl: false }).toneMapping, 'aces-filmic');
  assert.equal(resolveWorldGraphicsPreset({ qualityProfileId: 'performance', isSoftwareGl: false }).shadowFilter, 'pcf');
  assert.equal(resolveWorldGraphicsPreset({ qualityProfileId: 'mobile', isSoftwareGl: false }).environmentIntensity, 0.72);
  assert.equal(resolveWorldGraphicsPreset({ qualityProfileId: 'mobile', isSoftwareGl: false }).maxAnisotropyCap, 2);
  assert.equal(resolveWorldGraphicsPreset({ qualityProfileId: 'ultra', isSoftwareGl: true }).maxAnisotropyCap, 1);
  assert.deepEqual(
    resolveWorldGraphicsPreset({ qualityProfileId: 'ultra', isSoftwareGl: true }),
    {
      ...resolveWorldGraphicsPreset({ qualityProfileId: 'performance', isSoftwareGl: false }),
      maxAnisotropyCap: 1,
    },
  );
});

test('resolveRenderTierPath, resolveArchitecturalGlassTier, and resolveShadowExtentForTier isolate expensive features cleanly', () => {
  assert.equal(resolveRenderTierPath({ qualityProfileId: 'ultra', isSoftwareGl: true }), 'software');
  assert.equal(resolveRenderTierPath({ qualityProfileId: 'high', isSoftwareGl: false }), 'high');
  assert.equal(resolveRenderTierPath({ qualityProfileId: 'mobile', isSoftwareGl: false }), 'mobile');

  // Transmission pass strictly restricted to ultra; high/balanced use physical iridescent clearcoat
  assert.equal(resolveArchitecturalGlassTier({ qualityProfileId: 'ultra', isSoftwareGl: false }), 'ultra');
  assert.equal(resolveArchitecturalGlassTier({ qualityProfileId: 'high', isSoftwareGl: false }), 'physical');
  assert.equal(resolveArchitecturalGlassTier({ qualityProfileId: 'balanced', isSoftwareGl: false }), 'physical');
  assert.equal(resolveArchitecturalGlassTier({ qualityProfileId: 'performance', isSoftwareGl: false }), 'standard');
  assert.equal(resolveArchitecturalGlassTier({ qualityProfileId: 'mobile', isSoftwareGl: false }), 'standard');
  assert.equal(resolveArchitecturalGlassTier({ qualityProfileId: 'ultra', isSoftwareGl: true }), 'standard');

  assert.equal(resolveShadowExtentForTier({ qualityProfileId: 'ultra', isSoftwareGl: false }), 96);
  assert.equal(resolveShadowExtentForTier({ qualityProfileId: 'high', isSoftwareGl: false }), 84);
  assert.equal(resolveShadowExtentForTier({ qualityProfileId: 'balanced', isSoftwareGl: false }), 68);
  assert.equal(resolveShadowExtentForTier({ qualityProfileId: 'performance', isSoftwareGl: false }), 52);
  assert.equal(resolveShadowExtentForTier({ qualityProfileId: 'mobile', isSoftwareGl: false }), 0);
  assert.equal(resolveShadowExtentForTier({ qualityProfileId: 'ultra', isSoftwareGl: true }), 0);
});

test('computeSnappedShadowCenter quantizes directional shadow frustum to texel grid and avoids swimming', () => {
  const texel = (84 * 2) / 1024;
  const a = computeSnappedShadowCenter({ targetX: 120.02, targetZ: -210.02, shadowExtent: 84, shadowMapSize: 1024 });
  const b = computeSnappedShadowCenter({ targetX: 120.06, targetZ: -210.04, shadowExtent: 84, shadowMapSize: 1024 });
  assert.deepEqual(a, b);
  assert.ok(Math.abs(a.x / texel - Math.round(a.x / texel)) < 1e-6);
  assert.ok(Math.abs(a.z / texel - Math.round(a.z / texel)) < 1e-6);

  const far = computeSnappedShadowCenter({ targetX: 450, targetZ: -380, shadowExtent: 96, shadowMapSize: 2048 });
  assert.ok(Math.abs(far.x - 450) <= (96 * 2) / 2048);
  assert.ok(Math.abs(far.z - (-380)) <= (96 * 2) / 2048);
});

test('DETAIL_NORMAL_SHADER_CACHE_KEY exports a single shared program key', () => {
  assert.equal(typeof DETAIL_NORMAL_SHADER_CACHE_KEY, 'string');
  assert.ok(DETAIL_NORMAL_SHADER_CACHE_KEY.length > 0);
});

test('resolveShadowUpdateInterval and shouldUpdateShadowMap throttle redraws and skip static frames', () => {
  assert.equal(resolveShadowUpdateInterval('ultra'), 1);
  assert.equal(resolveShadowUpdateInterval('high'), 2);
  assert.equal(resolveShadowUpdateInterval('balanced'), 3);
  assert.equal(resolveShadowUpdateInterval('performance'), 4);
  assert.equal(resolveShadowUpdateInterval('mobile'), 0);
  assert.equal(resolveShadowUpdateInterval('software'), 0);

  // Disabled shadows never redraw
  assert.equal(
    shouldUpdateShadowMap({
      shadowsEnabled: false,
      tierPath: 'high',
      force: true,
      hasDynamicShadowMotion: true,
      framesSinceLastUpdate: 99,
    }),
    false,
  );
  // Forced refresh always updates immediately
  assert.equal(
    shouldUpdateShadowMap({
      shadowsEnabled: true,
      tierPath: 'balanced',
      force: true,
      hasDynamicShadowMotion: false,
      framesSinceLastUpdate: 0,
    }),
    true,
  );
  // Idle scene skips shadow redraw
  assert.equal(
    shouldUpdateShadowMap({
      shadowsEnabled: true,
      tierPath: 'ultra',
      force: false,
      hasDynamicShadowMotion: false,
      framesSinceLastUpdate: 10,
    }),
    false,
  );
  // High tier redraws every 2 frames when moving
  assert.equal(
    shouldUpdateShadowMap({
      shadowsEnabled: true,
      tierPath: 'high',
      force: false,
      hasDynamicShadowMotion: true,
      framesSinceLastUpdate: 1,
    }),
    false,
  );
  assert.equal(
    shouldUpdateShadowMap({
      shadowsEnabled: true,
      tierPath: 'high',
      force: false,
      hasDynamicShadowMotion: true,
      framesSinceLastUpdate: 2,
    }),
    true,
  );
});

test('FrameTimeSampler clamps spikes and resets cleanly', () => {
  const sampler = new FrameTimeSampler();
  sampler.record(1000); // clamped to 250
  assert.ok(sampler.averageMs < 100);
  assert.equal(sampler.count, 1);
  sampler.reset();
  assert.equal(sampler.count, 0);
  assert.equal(sampler.averageMs, 16.6);
});

test('classifyGpuClass and selectInitialQualityProfile adapt by hardware capabilities, not viewport size', () => {
  assert.equal(classifyGpuClass('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))', true), 'software');
  assert.equal(classifyGpuClass('Intel(R) UHD Graphics 620', false), 'integrated-low');
  assert.equal(classifyGpuClass('Apple M3 Pro', false), 'integrated-modern');
  assert.equal(classifyGpuClass('Mali-G78 MP14', false), 'mobile-gpu');
  assert.equal(classifyGpuClass('NVIDIA GeForce RTX 4080', false), 'discrete');

  // Software GL always stays on performance profile regardless of memory/cores
  assert.equal(
    selectInitialQualityProfile({
      rendererName: 'SwiftShader',
      isSoftwareGl: true,
      webgl2Supported: true,
      deviceMemoryGb: 32,
      hardwareConcurrency: 16,
      maxTextureSize: 16384,
      saveData: false,
      reducedMotion: false,
    }),
    'performance',
  );

  // Low-end integrated GPU gets performance even with high desktop RAM/cores
  assert.equal(
    selectInitialQualityProfile({
      rendererName: 'Intel(R) UHD Graphics 620',
      isSoftwareGl: false,
      webgl2Supported: true,
      deviceMemoryGb: 16,
      hardwareConcurrency: 8,
      maxTextureSize: 8192,
      saveData: false,
      reducedMotion: false,
    }),
    'performance',
  );

  // Data-saver mode forces mobile budget profile
  assert.equal(
    selectInitialQualityProfile({
      rendererName: 'NVIDIA GeForce RTX 4080',
      isSoftwareGl: false,
      webgl2Supported: true,
      deviceMemoryGb: 32,
      hardwareConcurrency: 16,
      maxTextureSize: 16384,
      saveData: true,
      reducedMotion: false,
    }),
    'mobile',
  );

  // Flagship mobile GPU with 8GB RAM gets performance; constrained 4GB mobile GPU gets mobile
  assert.equal(
    selectInitialQualityProfile({
      rendererName: 'Adreno (TM) 740',
      isSoftwareGl: false,
      webgl2Supported: true,
      deviceMemoryGb: 8,
      hardwareConcurrency: 8,
      maxTextureSize: 8192,
      saveData: false,
      reducedMotion: false,
    }),
    'performance',
  );
  assert.equal(
    selectInitialQualityProfile({
      rendererName: 'Mali-G78 MP14',
      isSoftwareGl: false,
      webgl2Supported: true,
      deviceMemoryGb: 4,
      hardwareConcurrency: 8,
      maxTextureSize: 4096,
      saveData: false,
      reducedMotion: false,
    }),
    'mobile',
  );

  // Modern Apple Silicon integrated GPU gets balanced or high (not low-end performance)
  assert.equal(
    selectInitialQualityProfile({
      rendererName: 'Apple M2 Max',
      isSoftwareGl: false,
      webgl2Supported: true,
      deviceMemoryGb: 16,
      hardwareConcurrency: 12,
      maxTextureSize: 16384,
      saveData: false,
      reducedMotion: false,
    }),
    'high',
  );

  // Discrete RTX desktop with 16GB+ RAM, 8+ cores, 16k texture limit unlocks ultra
  assert.equal(
    selectInitialQualityProfile({
      rendererName: 'NVIDIA GeForce RTX 4080',
      isSoftwareGl: false,
      webgl2Supported: true,
      deviceMemoryGb: 32,
      hardwareConcurrency: 16,
      maxTextureSize: 16384,
      saveData: false,
      reducedMotion: false,
    }),
    'ultra',
  );

  // Streaming budgets scale monotonically across profiles
  assert.ok(QUALITY_PROFILES.ultra.maxResidentInteriors > QUALITY_PROFILES.balanced.maxResidentInteriors);
  assert.ok(QUALITY_PROFILES.balanced.maxResidentInteriors > QUALITY_PROFILES.performance.maxResidentInteriors);
  assert.equal(QUALITY_PROFILES.balanced.enableShadows, false);
  assert.equal(QUALITY_PROFILES.performance.enableShadows, false);
  assert.equal(QUALITY_PROFILES.mobile.enableShadows, false);
});

test('NocturneWorldStreamer.releaseAsset safely ignores unknown or unretained keys', () => {
  const streamer = new NocturneWorldStreamer();
  assert.equal(streamer.releaseAsset('district:missing:interior'), false);
  assert.equal(streamer.getAssetRefCount('district:missing:interior'), 0);

  streamer.retainAsset('district:central-nexus:interior');
  assert.equal(streamer.getAssetRefCount('district:central-nexus:interior'), 1);
  assert.equal(streamer.releaseAsset('district:central-nexus:interior'), true);
  assert.equal(streamer.getAssetRefCount('district:central-nexus:interior'), 0);
  assert.equal(streamer.releaseAsset('district:central-nexus:interior'), false);
});
