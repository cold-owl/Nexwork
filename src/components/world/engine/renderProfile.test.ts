import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FrameTimeSampler,
  computeAdaptivePixelRatio,
  resolveArchitecturalPbrTextureSize,
  resolveWorldGraphicsPreset,
} from './renderProfile.ts';
import {
  QUALITY_PROFILES,
  classifyGpuClass,
  selectInitialQualityProfile,
} from '../../../lib/nocturneMasterplan.ts';
import { NocturneWorldStreamer } from '../../../lib/worldStreaming.ts';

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
    },
  );
  assert.deepEqual(
    resolveWorldGraphicsPreset({ qualityProfileId: 'high', isSoftwareGl: false }),
    {
      toneMapping: 'aces-filmic',
      toneMappingExposure: 1.06,
      shadowFilter: 'pcf-soft',
      environmentIntensity: 0.85,
    },
  );
  assert.equal(resolveWorldGraphicsPreset({ qualityProfileId: 'balanced', isSoftwareGl: false }).toneMapping, 'aces-filmic');
  assert.equal(resolveWorldGraphicsPreset({ qualityProfileId: 'performance', isSoftwareGl: false }).shadowFilter, 'pcf');
  assert.equal(resolveWorldGraphicsPreset({ qualityProfileId: 'mobile', isSoftwareGl: false }).environmentIntensity, 0.72);
  assert.deepEqual(
    resolveWorldGraphicsPreset({ qualityProfileId: 'ultra', isSoftwareGl: true }),
    resolveWorldGraphicsPreset({ qualityProfileId: 'performance', isSoftwareGl: false }),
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
