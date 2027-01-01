import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  BAKED_GROUND_BOUNDS,
  BAKED_LIGHTING_TOD_CALIBRATION,
  BAKED_LIGHTMAP_ASSET_IDS,
  BAKED_LIGHTMAP_PATHS,
  distanceToSegment2D,
  resolveBakedLightmapTier,
  signedDistanceToObb2D,
  worldXzToGroundBakeUv,
} from './nocturneBakedLighting';
import { WORLD_LOCAL_ASSETS } from './worldAssetManifest';
import checksums from './worldAssetChecksums.json';
import { createHoverVehicle } from '../components/world/hoverVehicleMesh';

test('baked ground UV mapping is exact across center, bounds, and clamps outside extent', () => {
  assert.deepEqual(worldXzToGroundBakeUv(0, 0), [0.5, 0.5]);
  assert.deepEqual(
    worldXzToGroundBakeUv(BAKED_GROUND_BOUNDS.minX, BAKED_GROUND_BOUNDS.minZ),
    [0, 0],
  );
  assert.deepEqual(
    worldXzToGroundBakeUv(BAKED_GROUND_BOUNDS.maxX, BAKED_GROUND_BOUNDS.maxZ),
    [1, 1],
  );
  assert.deepEqual(worldXzToGroundBakeUv(-9999, 9999), [0, 1]);
  assert.deepEqual(worldXzToGroundBakeUv(9999, -9999), [1, 0]);
});

test('ToD baked lighting calibration preserves night darkness, deepens AO at night, and scales violet spill', () => {
  const { day, evening, night } = BAKED_LIGHTING_TOD_CALIBRATION;
  for (const [mode, cal] of Object.entries(BAKED_LIGHTING_TOD_CALIBRATION)) {
    assert.ok(cal.groundLightMapIntensity > 0 && cal.groundLightMapIntensity < 1, `${mode} ground GI bounded`);
    assert.ok(cal.facadeLightMapIntensity > 0 && cal.facadeLightMapIntensity < 1, `${mode} facade GI bounded`);
    assert.ok(cal.groundAoIntensity > 0.5 && cal.groundAoIntensity <= 1.0, `${mode} AO bounded`);
  }
  assert.ok(night.groundLightMapIntensity < day.groundLightMapIntensity, 'night GI stays darker than day');
  assert.ok(night.groundLightMapIntensity < evening.groundLightMapIntensity, 'night GI stays darker than evening');
  assert.ok(night.facadeLightMapIntensity < day.facadeLightMapIntensity, 'night facade GI darker than day');
  assert.ok(night.groundAoIntensity > day.groundAoIntensity, 'night contact AO is deeper than day');
  assert.ok(day.violetSpillWeight < evening.violetSpillWeight && evening.violetSpillWeight < night.violetSpillWeight);
});

test('resolveBakedLightmapTier maps profiles strictly to high, low, or procedural fallback', () => {
  const ultra = resolveBakedLightmapTier('ultra');
  const high = resolveBakedLightmapTier('high');
  const balanced = resolveBakedLightmapTier('balanced');
  const performance = resolveBakedLightmapTier('performance');
  const mobile = resolveBakedLightmapTier('mobile');

  assert.equal(ultra.resolutionTier, 'high');
  assert.equal(high.resolutionTier, 'high');
  assert.equal(high.groundLightmapAssetId, BAKED_LIGHTMAP_ASSET_IDS.groundLightmapHigh);
  assert.equal(high.useExternal, true);

  assert.equal(balanced.resolutionTier, 'low');
  assert.equal(performance.resolutionTier, 'low');
  assert.equal(performance.groundAoAssetId, BAKED_LIGHTMAP_ASSET_IDS.groundAoLow);
  assert.equal(performance.useExternal, true);

  assert.equal(mobile.resolutionTier, 'procedural');
  assert.equal(mobile.useExternal, false);
  assert.equal(mobile.groundLightmapAssetId, null);
});

test('SDF helpers match analytical distances for rotated OBBs and segments', () => {
  assert.equal(signedDistanceToObb2D(0, 0, 0, 0, 10, 5, 0), -5);
  assert.equal(signedDistanceToObb2D(13, 0, 0, 0, 10, 5, 0), 3);
  const rotated = signedDistanceToObb2D(0, 12, 0, 0, 10, 5, Math.PI / 2);
  assert.ok(Math.abs(rotated - 2) < 1e-6, `expected ~2, got ${rotated}`);
  assert.equal(distanceToSegment2D(5, 4, 0, 0, 10, 0), 4);
  assert.equal(distanceToSegment2D(-3, 4, 0, 0, 10, 0), 5);
});

test('all 6 baked lightmap PNGs exist in manifest, are linear, and match SHA-256 checksums', () => {
  const publicDir = path.resolve(process.cwd(), 'public');
  const expectedIds = Object.values(BAKED_LIGHTMAP_ASSET_IDS);
  const expectedPaths = new Set<string>(Object.values(BAKED_LIGHTMAP_PATHS));
  const manifestIds = new Set(WORLD_LOCAL_ASSETS.map((a) => a.id));

  for (const id of expectedIds) {
    assert.ok(manifestIds.has(id), `missing manifest asset ${id}`);
    const entry = WORLD_LOCAL_ASSETS.find((a) => a.id === id)!;
    assert.equal(entry.category, 'lightmap');
    assert.equal(entry.colorSpace, 'linear');
    assert.ok(expectedPaths.has(entry.localPath), `unexpected path ${entry.localPath}`);
    const diskPath = path.join(publicDir, entry.localPath.replace(/^\//, ''));
    assert.ok(fs.existsSync(diskPath), `missing baked file ${diskPath}`);
    const bytes = fs.readFileSync(diskPath);
    assert.ok(bytes.byteLength > 2048, `baked file unexpectedly tiny: ${diskPath}`);
    const digest = crypto.createHash('sha256').update(bytes).digest('hex');
    const recorded = (checksums as Record<string, { bytes: number; sha256: string }>)[entry.localPath];
    assert.ok(recorded, `missing checksum entry for ${entry.localPath}`);
    assert.equal(recorded.bytes, bytes.byteLength, `byte length mismatch for ${entry.localPath}`);
    assert.equal(digest, recorded.sha256, `checksum mismatch for ${entry.localPath}`);
  }
});

test('hover vehicle rig builds in headless Node, tracks custom appearance, damps drive state smoothly, and disposes cleanly', () => {
  const rig = createHoverVehicle();
  const initialDebug = rig.getDebugState();
  assert.equal(initialDebug.driveState, 'idle');

  rig.setAppearance({
    emissiveColorHex: 0xa78bfa,
    underglowColorHex: 0xfb7185,
  });
  const customDebug = rig.getDebugState();
  assert.equal(customDebug.primaryNeonHex, '#a78bfa');
  assert.equal(customDebug.underglowHex, '#fb7185');

  // Verify damped state progression without abrupt flicker jumps
  rig.update({ x: 0, y: 0, z: 0, yaw: 0, dtSec: 0.05, speedMps: 0, lateralSpeedMps: 0, boost: false, reducedMotion: false });
  assert.equal(rig.getDebugState().driveState, 'idle');

  rig.update({ x: 0, y: 0, z: 1, yaw: 0, dtSec: 0.05, speedMps: 18, lateralSpeedMps: 0, boost: false, reducedMotion: false });
  const afterStep1 = rig.getDebugState();
  assert.ok(afterStep1.smoothSpeed > 0 && afterStep1.smoothSpeed < 0.7, 'speed lighting damps smoothly rather than jumping');

  rig.update({ x: 0, y: 0, z: 3, yaw: 0, dtSec: 0.05, speedMps: 36, lateralSpeedMps: 0, boost: true, reducedMotion: false });
  const boostState = rig.getDebugState();
  assert.equal(boostState.driveState, 'boost');
  assert.ok(boostState.smoothBoost > 0 && boostState.smoothBoost < 0.8, 'boost glow damps smoothly');

  rig.update({ x: 0, y: 0, z: 2, yaw: 0, dtSec: 0.05, speedMps: 6, lateralSpeedMps: 0, boost: false, braking: true, reducedMotion: false });
  assert.equal(rig.getDebugState().driveState, 'decel');

  rig.update({ x: 0, y: 0, z: 1, yaw: 0, dtSec: 0.05, speedMps: -4, lateralSpeedMps: 0, boost: false, reversing: true, reducedMotion: false });
  assert.equal(rig.getDebugState().driveState, 'reverse');

  // Confirm all expected neon & repulsor sub-meshes exist without flat single circle disc regression
  const names = new Set<string>();
  rig.root.traverse((obj) => {
    if (obj.name) names.add(obj.name);
  });
  for (const required of [
    'vehicle-underglow',
    'vehicle-underglow-core',
    'vehicle-left-underbody-strip',
    'vehicle-right-underbody-strip',
    'vehicle-left-side-channel-upper',
    'vehicle-right-side-channel-upper',
    'vehicle-left-side-channel-lower',
    'vehicle-right-side-channel-lower',
    'vehicle-front-drl-halo',
    'vehicle-rear-lightbar-halo',
    'vehicle-left-thruster-halo',
    'vehicle-right-thruster-halo',
    'vehicle-left-energy-trail-outer',
    'vehicle-right-energy-trail-outer',
    'vehicle-cockpit-gauge-panel',
    'vehicle-cockpit-cowl-strip',
    'vehicle-left-front-repulsor-pool',
    'vehicle-right-rear-repulsor-pool',
  ]) {
    assert.ok(names.has(required), `missing upgraded hover-car mesh: ${required}`);
  }

  rig.dispose();
  assert.equal(rig.root.children.length, 0);
});
