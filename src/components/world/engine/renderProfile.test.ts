import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FrameTimeSampler, computeAdaptivePixelRatio } from './renderProfile.ts';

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

test('FrameTimeSampler clamps spikes and resets cleanly', () => {
  const sampler = new FrameTimeSampler();
  sampler.record(1000); // clamped to 250
  assert.ok(sampler.averageMs < 100);
  assert.equal(sampler.count, 1);
  sampler.reset();
  assert.equal(sampler.count, 0);
  assert.equal(sampler.averageMs, 16.6);
});
