import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ASSET_TIER_BUDGETS,
  WORLD_LOCAL_ASSETS,
  WORLD_LOCAL_ASSETS_BY_ID,
  checkAssetAgainstTierBudget,
  estimateManifestTextureGpuBytes,
  getAssetsForDistrict,
  getAssetsForRoute,
  getTotalManifestBudgetSummary,
  hasVerifiedLicense,
  isLocalAssetPath,
  isPowerOfTwo,
  resolveAnisotropyForTier,
} from './worldAssetManifest';
import {
  AssetCacheManager,
  resolveConcurrentAssetRetainCount,
} from '../components/world/engine/assetLifecycle';

test('WORLD_LOCAL_ASSETS has unique IDs, ownership, local paths, verified licenses, and fallbacks', () => {
  assert.ok(WORLD_LOCAL_ASSETS.length >= 12);
  assert.equal(WORLD_LOCAL_ASSETS_BY_ID.size, WORLD_LOCAL_ASSETS.length);

  for (const spec of WORLD_LOCAL_ASSETS) {
    assert.ok(spec.id.includes(':'), `Expected namespaced ID, got ${spec.id}`);
    assert.ok(spec.owner.length > 0);
    assert.ok(isLocalAssetPath(spec.localPath), `Non-local path rejected: ${spec.localPath}`);
    assert.ok(spec.proceduralFallback.startsWith('procedural:'), `Missing procedural fallback on ${spec.id}`);
    const lic = hasVerifiedLicense(spec.provenance);
    assert.equal(lic.ok, true, `${spec.id}: ${lic.reason}`);
    assert.ok(fs.existsSync(path.resolve(spec.provenance.evidencePath)), `Missing evidence file ${spec.provenance.evidencePath}`);

    if (!spec.localPath.startsWith('procedural://')) {
      const diskPath = path.resolve('public', spec.localPath.replace(/^\//, ''));
      assert.ok(fs.existsSync(diskPath), `Missing local asset file: ${spec.localPath}`);
      assert.ok(spec.provenance.sha256 && spec.provenance.sha256.length === 64, `Invalid sha256 on ${spec.id}`);
    }
    if (spec.budget.textureWidth && spec.budget.textureHeight) {
      assert.ok(isPowerOfTwo(spec.budget.textureWidth), `Non-POT width on ${spec.id}`);
      assert.ok(isPowerOfTwo(spec.budget.textureHeight), `Non-POT height on ${spec.id}`);
    }
  }
});

test('isLocalAssetPath rejects external URLs and path traversal', () => {
  assert.equal(isLocalAssetPath('/assets/models/nexus-waystone.glb'), true);
  assert.equal(isLocalAssetPath('procedural://three-meshopt-decoder-module'), true);
  assert.equal(isLocalAssetPath('https://cdn.example.com/model.glb'), false);
  assert.equal(isLocalAssetPath('http://example.com/tex.png'), false);
  assert.equal(isLocalAssetPath('//cdn.example.com/tex.png'), false);
  assert.equal(isLocalAssetPath('/assets/../secret.env'), false);
  assert.equal(isLocalAssetPath(''), false);
});

test('hasVerifiedLicense blocks unsubstantiated CC0/public-domain claims on generated assets', () => {
  const bad = hasVerifiedLicense({
    author: 'Draftwork',
    generator: 'gen',
    source: 'local-generated',
    license: 'CC0 Public Domain',
    licenseVerified: true,
    evidencePath: 'docs/ASSET_LICENSING_POLICY.md',
    verifiedAt: '2026-12-30',
    sha256: null,
  });
  assert.equal(bad.ok, false);
});

test('quality tier budgets gate external models/textures/HDR and clamp anisotropy properly', () => {
  const waystone = WORLD_LOCAL_ASSETS_BY_ID.get('model:landmark-nexus-waystone')!;
  const hdrEnv = WORLD_LOCAL_ASSETS_BY_ID.get('env:draftwork-twilight')!;
  const travertine = WORLD_LOCAL_ASSETS_BY_ID.get('tex:stone-travertine')!;

  assert.equal(checkAssetAgainstTierBudget(waystone, 'high').allowed, true);
  assert.equal(checkAssetAgainstTierBudget(waystone, 'mobile').allowed, false);
  assert.equal(checkAssetAgainstTierBudget(hdrEnv, 'balanced').allowed, true);
  assert.equal(checkAssetAgainstTierBudget(hdrEnv, 'performance').allowed, false);
  assert.equal(checkAssetAgainstTierBudget(travertine, 'balanced').allowed, true);
  assert.equal(checkAssetAgainstTierBudget(travertine, 'performance').allowed, false);

  assert.equal(resolveAnisotropyForTier('ultra', 16, 8), 8);
  assert.equal(resolveAnisotropyForTier('balanced', 16, 8), 4);
  assert.equal(resolveAnisotropyForTier('balanced', 2, 8), 2);
  assert.equal(resolveAnisotropyForTier('mobile', 16, 8), 1);

  for (const tierId of Object.keys(ASSET_TIER_BUDGETS) as Array<keyof typeof ASSET_TIER_BUDGETS>) {
    const summary = getTotalManifestBudgetSummary(tierId);
    assert.equal(summary.withinBudget, true, `Tier ${tierId} exceeded GPU memory budget`);
  }
});

test('estimateManifestTextureGpuBytes accounts for mipmaps and compression ratios', () => {
  const rgbaNoMip = estimateManifestTextureGpuBytes({ width: 512, height: 512, mipmaps: false, compression: 'lossless-png' });
  const rgbaMip = estimateManifestTextureGpuBytes({ width: 512, height: 512, mipmaps: true, compression: 'lossless-png' });
  const uastcMip = estimateManifestTextureGpuBytes({ width: 512, height: 512, mipmaps: true, compression: 'basis-uastc' });
  const etc1sMip = estimateManifestTextureGpuBytes({ width: 512, height: 512, mipmaps: true, compression: 'basis-etc1s' });

  assert.equal(rgbaNoMip, 512 * 512 * 4);
  assert.ok(rgbaMip > rgbaNoMip);
  assert.ok(uastcMip < rgbaMip);
  assert.ok(etc1sMip < uastcMip);
});

test('route and district preload planners return strictly relevant non-decoder assets', () => {
  const archiveRoute = getAssetsForRoute('/library', 'archive');
  assert.ok(archiveRoute.some((a) => a.id === 'model:landmark-archive-monolith'));
  assert.ok(archiveRoute.every((a) => a.category !== 'decoder'));

  const obsDistrict = getAssetsForDistrict('observatory');
  assert.ok(obsDistrict.some((a) => a.id === 'model:landmark-observatory-orrery'));
  assert.ok(obsDistrict.every((a) => a.category !== 'decoder'));
});

test('concurrent preload and scene-mount requests preserve every retain reference', () => {
  assert.equal(resolveConcurrentAssetRetainCount(false, 0), 0);
  assert.equal(resolveConcurrentAssetRetainCount(false, 1), 1);
  assert.equal(resolveConcurrentAssetRetainCount(false, 2), 2);
  assert.equal(resolveConcurrentAssetRetainCount(true, 1), 2);
  assert.equal(resolveConcurrentAssetRetainCount(true, Number.NaN), 1);

  const cache = new AssetCacheManager({ maxCached: 2, maxBudgetBytes: 512 });
  const makeAsset = () => ({
    id: 'district-model',
    estimatedBytes: 128,
    resourceCounts: { geometries: 1, materials: 1, textures: 0 },
    dispose: () => {},
  });
  const retainCount = resolveConcurrentAssetRetainCount(false, 2);
  for (let i = 0; i < Math.max(1, retainCount); i++) {
    cache.acquire('district-model', makeAsset);
  }
  assert.equal(cache.getRefCount('district-model'), 2);
  assert.equal(cache.release('district-model').detached, false);
  assert.equal(cache.getRefCount('district-model'), 1);
  assert.equal(cache.release('district-model').detached, true);
  cache.disposeAll();
});

test('live World mounts district GLB assets only for the active plaza and keeps the procedural fallback', () => {
  const worldCanvas = fs.readFileSync(
    path.resolve('src/components/world/SpatialWorldCanvas.tsx'),
    'utf8',
  );
  for (const id of [
    'model:prop-workstation-console',
    'model:landmark-archive-monolith',
    'model:landmark-observatory-orrery',
    'model:prop-lounge-planter',
  ]) {
    assert.ok(worldCanvas.includes(id), `World renderer does not mount ${id}`);
  }
  assert.ok(worldCanvas.includes('updateActiveDistrictAsset(preloadDistrictTarget)'));
  assert.ok(worldCanvas.includes('surfaceY: 0.15'));
  assert.ok(worldCanvas.includes('assetPipeline.loadAsset(mount.assetId, { retain: true })'));
  assert.ok(worldCanvas.includes('districtAssetRequestEpoch'));
  assert.ok(worldCanvas.includes('attemptedDistrictAssetKey'));
  assert.ok(worldCanvas.includes('${nextKey}:${currentQualityProfile}'));
  assert.ok(worldCanvas.includes('const requestProfile = currentQualityProfile;'));
});

test('AssetCacheManager enforces GPU byte budget LRU eviction and single-dispose guarantee', () => {
  const disposed: string[] = [];
  const cache = new AssetCacheManager({ maxCached: 2, maxBudgetBytes: 300 });
  const make = (id: string, bytes: number) => ({
    id,
    estimatedBytes: bytes,
    resourceCounts: { geometries: 1, materials: 1, textures: 0 },
    dispose: () => disposed.push(id),
  });

  cache.acquire('a', () => make('a', 150));
  cache.release('a');
  cache.acquire('b', () => make('b', 150));
  cache.release('b');
  // Adding 'c' exceeds byte budget -> evicts LRU 'a' cleanly
  cache.acquire('c', () => make('c', 150));
  assert.deepEqual(disposed, ['a']);
  assert.equal(cache.has('a'), false);
  assert.equal(cache.has('b'), true);
  assert.equal(cache.has('c'), true);
  cache.disposeAll();
  assert.equal(disposed.length, 3);
});
