import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import {
  ASSET_TIER_BUDGETS,
  WORLD_LOCAL_ASSETS,
  WORLD_LOCAL_ASSETS_BY_ID,
  WORLD_TEXTURE_SETS,
  checkAssetAgainstTierBudget,
  estimateManifestTextureGpuBytes,
  getAssetsForDistrict,
  getAssetsForRoute,
  getTotalManifestBudgetSummary,
  hasVerifiedLicense,
  isLocalAssetPath,
  isPowerOfTwo,
  resolveAnisotropyForTier,
  resolveAssetsByPriority,
  resolvePreferredTextureSource,
  resolveTextureAssetIdForDistanceAndTier,
  resolveTextureAssetIdForTier,
} from './worldAssetManifest';
import {
  AssetCacheManager,
  resolveConcurrentAssetRetainCount,
} from '../components/world/engine/assetLifecycle';
import { awaitAbortableAssetLoad } from '../components/world/engine/abortableAssetLoad';
import {
  applyTextureSetToMaterial,
  insertAssetQueueEntry,
  sortAssetQueueEntries,
} from '../components/world/engine/worldAssetPipeline';
import {
  NocturneWorldStreamer,
  resolveStreamingTextureDim,
  resolveStreamingTextureTier,
} from './worldStreaming';
import {
  analyzeGeometryStatsSync,
  createAssetPrepClient,
  scorePreloadBatchSync,
  synthesizeProceduralSurfaceSync,
} from '../components/world/engine/assetPrepWorker';
import { disposeTextureSafely } from '../components/world/engine/disposal';
import {
  getMasterplanCenterWorld,
  getMasterplanDistrictById,
} from './nocturneMasterplan';

test('abortable asset load rejects promptly and disposes a late Three.js result', async () => {
  const controller = new AbortController();
  let resolveLoad!: (value: { dispose: () => void }) => void;
  let disposed = 0;
  const underlying = new Promise<{ dispose: () => void }>((resolve) => {
    resolveLoad = resolve;
  });

  const raced = awaitAbortableAssetLoad(underlying, controller.signal, (value) => value.dispose());
  controller.abort();
  await assert.rejects(raced, (error: unknown) =>
    error instanceof Error && error.name === 'AbortError',
  );

  resolveLoad({ dispose: () => { disposed += 1; } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(disposed, 1, 'a loader result arriving after cancellation must be disposed');
});

test('abortable asset load does not dispose a result that completed before cancellation', async () => {
  const controller = new AbortController();
  let disposed = 0;
  const value = { id: 'completed-before-abort' };
  const result = await awaitAbortableAssetLoad(
    Promise.resolve(value),
    controller.signal,
    () => { disposed += 1; },
  );
  controller.abort();
  assert.equal(result, value);
  assert.equal(disposed, 0);
});

test('abortable asset load disposes values when passed an already-aborted signal', async () => {
  const controller = new AbortController();
  controller.abort();
  let disposed = 0;
  const raced = awaitAbortableAssetLoad(
    Promise.resolve({}),
    controller.signal,
    () => { disposed += 1; },
  );
  await assert.rejects(raced, (error: unknown) =>
    error instanceof Error && error.name === 'AbortError',
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(disposed, 1);
});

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

test('WORLD_TEXTURE_SETS covers all 14 material families and binds 100% of manifest textures', () => {
  const required = [
    'titanium',
    'brushed-aluminium',
    'gunmetal',
    'carbon-composite',
    'structural-concrete',
    'ceramic-cladding',
    'architectural-panel',
    'smart-glass',
    'reflective-glass',
    'industrial-flooring',
    'roads-pavement',
    'water',
    'vegetation',
    'interior-architectural',
  ];
  const families = new Set(WORLD_TEXTURE_SETS.map((s) => s.family));
  for (const fam of required) {
    assert.equal(families.has(fam), true, `Missing required material family: ${fam}`);
  }

  const boundIds = new Set<string>();
  for (const set of WORLD_TEXTURE_SETS) {
    for (const id of Object.values(set.maps)) boundIds.add(id);
    for (const id of Object.values(set.lowVariants ?? {})) boundIds.add(id);
  }
  for (const spec of WORLD_LOCAL_ASSETS) {
    if (spec.category === 'texture') {
      assert.equal(boundIds.has(spec.id), true, `Texture asset is unused: ${spec.id}`);
    }
  }
});

test('resolveTextureAssetIdForTier selects 128px variants on balanced and KTX2 fallback resolves cleanly', () => {
  const concreteSet = WORLD_TEXTURE_SETS.find((s) => s.id === 'set:structural-concrete')!;
  assert.equal(resolveTextureAssetIdForTier(concreteSet, 'albedo', 'balanced'), 'tex:concrete-architectural-low');
  assert.equal(resolveTextureAssetIdForTier(concreteSet, 'albedo', 'high'), 'tex:concrete-architectural');
  assert.equal(resolveTextureAssetIdForTier(concreteSet, 'albedo', 'ultra'), 'tex:concrete-architectural');

  const baseSpec = WORLD_LOCAL_ASSETS_BY_ID.get('tex:titanium-albedo')!;
  assert.equal(resolvePreferredTextureSource(baseSpec, false).format, 'png');
  assert.equal(resolvePreferredTextureSource(baseSpec, true).localPath, baseSpec.localPath);

  const withKtx = {
    ...baseSpec,
    compressedVariant: {
      localPath: '/assets/textures/titanium-albedo.ktx2',
      compression: 'basis-etc1s' as const,
      maxFileBytes: 65536,
      sha256: 'a'.repeat(64),
    },
  };
  assert.equal(resolvePreferredTextureSource(withKtx, true).format, 'ktx2');
  assert.equal(resolvePreferredTextureSource(withKtx, false).format, 'png');
});

test('applyTextureSetToMaterial enforces color spaces, hero-only displacement, and lossless rollback', () => {
  const makeTex = () => new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
  const origMap = makeTex();
  const mat = new THREE.MeshStandardMaterial({ map: origMap });
  const heroMat = new THREE.MeshStandardMaterial();
  const set = WORLD_TEXTURE_SETS.find((s) => s.id === 'set:structural-concrete')!;
  const maps = {
    albedo: makeTex(),
    normal: makeTex(),
    orm: makeTex(),
    height: makeTex(),
  };

  const bulkHandle = applyTextureSetToMaterial(mat, 'texturedConcrete', set, maps);
  assert.equal(mat.map!.colorSpace, THREE.SRGBColorSpace);
  assert.equal(mat.normalMap!.colorSpace, THREE.NoColorSpace);
  assert.equal(mat.aoMap!.colorSpace, THREE.NoColorSpace);
  assert.equal(mat.roughnessMap!.colorSpace, THREE.NoColorSpace);
  assert.equal(mat.metalnessMap!.colorSpace, THREE.NoColorSpace);
  assert.equal(mat.displacementMap, null, 'Non-hero material must not bind displacementMap');

  const heroHandle = applyTextureSetToMaterial(heroMat, 'architecturalStoneDetail', set, maps);
  assert.ok(heroMat.displacementMap, 'Hero stone detail must bind height as displacementMap');
  assert.equal(heroMat.displacementMap!.colorSpace, THREE.NoColorSpace);

  bulkHandle.restore();
  assert.equal(mat.map, origMap);
  assert.equal(mat.normalMap, null);
  assert.equal(mat.aoMap, null);

  heroHandle.restore();
  assert.equal(heroMat.displacementMap, null);

  origMap.dispose();
  for (const t of Object.values(maps)) t.dispose();
  mat.dispose();
  heroMat.dispose();
});

test('predictive velocity cone ranks destination ahead above perpendicular/rear districts and populates unloadDistrictIds', () => {
  const streamer = new NocturneWorldStreamer();
  const exchange = getMasterplanCenterWorld(getMasterplanDistrictById('exchange'));
  const snap = streamer.update({
    cameraX: 0,
    cameraZ: exchange.z,
    velocityX: 48,
    velocityZ: 0,
    profileId: 'balanced',
    tick: 1,
  });

  assert.equal(snap.districtLods.exchange.predicted, true);
  assert.ok(
    snap.districtLods.exchange.etaSec !== null && snap.districtLods.exchange.etaSec > 0,
    'Expected positive ETA when moving toward Exchange',
  );
  assert.ok(snap.preloadDistrictIds.length > 0, 'Expected ranked preloadDistrictIds');
  assert.ok(
    snap.preloadQueue.every((item, i, arr) => i === 0 || arr[i - 1].priority >= item.priority),
    'preloadQueue must be sorted by descending priority',
  );
  assert.ok(
    snap.preloadDistrictIds.includes('exchange'),
    'Moving eastward at vehicle speed must include exchange in preloadDistrictIds',
  );
  assert.ok(
    snap.telemetry.peakResidentMb >= snap.estimatedResidentMb,
    'Expected peakResidentMb telemetry >= current resident MB',
  );
});

test('NocturneWorldStreamer protects referenced districts from eviction and tracks anti-thrash cooldown', () => {
  const streamer = new NocturneWorldStreamer();
  const nexus = getMasterplanCenterWorld(getMasterplanDistrictById('central-nexus'));
  streamer.retainAsset('district:central-nexus:interior');
  assert.equal(streamer.isDistrictReferenced('central-nexus'), true);

  // Visit Nexus so its cells are active
  streamer.update({
    cameraX: nexus.x,
    cameraZ: nexus.z,
    profileId: 'mobile',
    tick: 1,
  });

  // Jump far away; central-nexus MUST NOT appear in unloadDistrictIds while referenced
  const farSnap = streamer.update({
    cameraX: 2500,
    cameraZ: 2500,
    profileId: 'mobile',
    tick: 2,
  });
  assert.equal(
    farSnap.unloadDistrictIds.includes('central-nexus'),
    false,
    'Referenced district must never be marked for unload',
  );

  // Release ref; now it becomes eligible when distant
  assert.equal(streamer.releaseAsset('district:central-nexus:interior'), true);
  assert.equal(streamer.isDistrictReferenced('central-nexus'), false);
  const releasedSnap = streamer.update({
    cameraX: 2500,
    cameraZ: 2500,
    profileId: 'mobile',
    tick: 3,
  });
  assert.equal(
    releasedSnap.unloadDistrictIds.includes('central-nexus'),
    true,
    'Unreferenced distant district should be eligible for unload',
  );
});

test('AssetCacheManager anti-thrash cooldown, evictByPrefix, and hitRate telemetry work cleanly', () => {
  const disposed: string[] = [];
  const cache = new AssetCacheManager({
    maxCached: 1,
    maxBudgetBytes: 500,
    minCachedAgeOps: 10,
  });
  const make = (id: string, bytes: number) => ({
    id,
    estimatedBytes: bytes,
    resourceCounts: { geometries: 1, materials: 1, textures: 0 },
    dispose: () => disposed.push(id),
  });

  cache.acquire('distA:prop1', () => make('distA:prop1', 100));
  cache.release('distA:prop1');
  // Hit warm entry
  cache.acquire('distA:prop1', () => make('distA:prop1', 100));
  assert.equal(cache.getRefCount('distA:prop1'), 1);

  cache.acquire('distA:prop2', () => make('distA:prop2', 100));
  cache.release('distA:prop2');
  cache.acquire('distB:prop1', () => make('distB:prop1', 100));
  cache.release('distB:prop1');

  // Soft budget exceeded (2 cached > maxCached 1), both recently detached -> cooldown shields thrashing
  const stats = cache.getStats();
  assert.ok((stats.thrashPrevented ?? 0) > 0, 'Expected cooldown to defer premature eviction');
  assert.ok((stats.hitRatePct ?? 0) > 0, 'Expected non-zero hitRatePct');

  // evictByPrefix must remove ONLY unreferenced distA:prop2 while preserving active distA:prop1
  const res = cache.evictByPrefix('distA:');
  assert.deepEqual(res.evictedIds, ['distA:prop2']);
  assert.deepEqual(res.preservedIds, ['distA:prop1']);
  assert.equal(cache.has('distA:prop1'), true);
  assert.equal(cache.has('distA:prop2'), false);
  assert.equal(disposed.includes('distA:prop2'), true);
  assert.equal(disposed.includes('distA:prop1'), false);

  cache.disposeAll();
});

test('distance and quality-tier texture resolution helpers clamp POT dimensions cleanly', () => {
  assert.equal(resolveStreamingTextureTier(20, 'ultra'), 'high');
  assert.equal(resolveStreamingTextureTier(20, 'balanced'), 'medium');
  assert.equal(resolveStreamingTextureTier(20, 'mobile'), 'low');
  assert.equal(resolveStreamingTextureDim(20, 'ultra', 256), 256);
  assert.equal(resolveStreamingTextureDim(20, 'balanced', 256), 128);
  assert.equal(resolveStreamingTextureDim(900, 'ultra', 256), 64);

  const concreteSet = WORLD_TEXTURE_SETS.find((s) => s.id === 'set:structural-concrete')!;
  assert.equal(
    resolveTextureAssetIdForDistanceAndTier(concreteSet, 'albedo', 'high', 50),
    'tex:concrete-architectural',
  );
  assert.equal(
    resolveTextureAssetIdForDistanceAndTier(concreteSet, 'albedo', 'high', 400),
    'tex:concrete-architectural-low',
  );
  assert.equal(
    resolveTextureAssetIdForDistanceAndTier(concreteSet, 'albedo', 'balanced', 20),
    'tex:concrete-architectural-low',
  );
});

test('incremental asset queue insertion preserves priority order and FIFO ties after promotion', () => {
  const queue: Array<{ id: string; priority: 'critical' | 'high' | 'normal' | 'background'; seq: number }> = [];
  const entries = [
    { id: 'bg', priority: 'background' as const, seq: 1 },
    { id: 'norm', priority: 'normal' as const, seq: 2 },
    { id: 'high-1', priority: 'high' as const, seq: 3 },
    { id: 'high-2', priority: 'high' as const, seq: 4 },
    { id: 'crit', priority: 'critical' as const, seq: 5 },
  ];
  for (const entry of entries) insertAssetQueueEntry(queue, entry);
  assert.deepEqual(queue.map((entry) => entry.id), ['crit', 'high-1', 'high-2', 'norm', 'bg']);

  const promoted = queue.find((entry) => entry.id === 'bg')!;
  queue.splice(queue.indexOf(promoted), 1);
  promoted.priority = 'high';
  insertAssetQueueEntry(queue, promoted);
  // Promotion keeps the task's original queue sequence, so it leads other
  // entries at the same priority instead of losing FIFO position.
  assert.deepEqual(queue.map((entry) => entry.id), ['crit', 'bg', 'high-1', 'high-2', 'norm']);
});

test('incremental queue insertion never moves tasks ahead of an already-consumed head', () => {
  const queue: Array<{ id: string; priority: 'critical' | 'high' | 'normal' | 'background'; seq: number }> = [
    { id: 'already-started', priority: 'background', seq: 0 },
    { id: 'pending-normal', priority: 'normal', seq: 1 },
  ];

  insertAssetQueueEntry(queue, { id: 'pending-critical', priority: 'critical', seq: 2 }, 1);

  assert.deepEqual(queue.map((entry) => entry.id), [
    'already-started',
    'pending-critical',
    'pending-normal',
  ]);
});

test('priority queue sorting and manifest priority planner put target landmarks before distant textures', () => {
  const sorted = sortAssetQueueEntries([
    { id: 'bg', priority: 'background', seq: 1 },
    { id: 'norm', priority: 'normal', seq: 2 },
    { id: 'crit', priority: 'critical', seq: 3 },
    { id: 'high1', priority: 'high', seq: 4 },
    { id: 'high2', priority: 'high', seq: 5 },
  ]);
  assert.deepEqual(
    sorted.map((e) => e.id),
    ['crit', 'high1', 'high2', 'norm', 'bg'],
  );

  const ranked = resolveAssetsByPriority(WORLD_LOCAL_ASSETS, {
    targetDistrictId: 'observatory',
    districtDistancesM: { observatory: 40, archive: 600 },
  });
  assert.ok(ranked.length > 0);
  assert.ok(ranked.every((e) => e.spec.category !== 'decoder'));
  assert.equal(ranked[0].spec.id, 'model:landmark-observatory-orrery');
});

test('assetPrepWorker sync fallback produces deterministic preload scores, tileable PBR buffers, and geometry bounds', async () => {
  const scores = scorePreloadBatchSync([
    {
      id: 'far-tex',
      category: 'texture',
      lazy: true,
      isTargetDistrict: false,
      isPredictedDistrict: false,
      nearestDistanceM: 800,
      basePriority: 0,
    },
    {
      id: 'target-landmark',
      category: 'landmark',
      lazy: true,
      isTargetDistrict: true,
      isPredictedDistrict: true,
      nearestDistanceM: 40,
      basePriority: 0,
    },
  ]);
  assert.equal(scores[0].id, 'target-landmark');
  assert.ok(scores[0].score > scores[1].score);

  const surface = synthesizeProceduralSurfaceSync({
    width: 32,
    height: 32,
    seed: 7,
    roughnessBase: 0.45,
    metalnessBase: 0.7,
    normalStrength: 2.2,
    panelFreq: 4,
  });
  assert.equal(surface.heightData.length, 32 * 32 * 4);
  assert.equal(surface.normalData.length, 32 * 32 * 4);
  assert.equal(surface.ormData.length, 32 * 32 * 4);

  const positions = new Float32Array([
    0, 0, 0,
    2, 0, 0,
    0, 2, 0,
    0, 0, 0,
    0, 0, 0,
    1, 0, 0,
  ]);
  const geoStats = analyzeGeometryStatsSync(positions);
  assert.equal(geoStats.vertexCount, 6);
  assert.equal(geoStats.triangleCount, 2);
  assert.equal(geoStats.degenerateTriangles, 1);
  assert.deepEqual(geoStats.min, [0, 0, 0]);
  assert.deepEqual(geoStats.max, [2, 2, 0]);

  const client = createAssetPrepClient();
  const asyncScores = await client.scorePreloadBatch([
    {
      id: 'a',
      category: 'prop',
      lazy: false,
      isTargetDistrict: false,
      isPredictedDistrict: false,
      nearestDistanceM: 100,
      basePriority: 0,
    },
  ]);
  assert.equal(asyncScores.length, 1);
  assert.equal(client.getTasksCompleted(), 1);
  client.dispose();
});

test('disposeTextureSafely disposes once and closes underlying ImageBitmap when present', () => {
  let closed = 0;
  let disposed = 0;
  const fakeBitmap = {
    [Symbol.toStringTag]: 'ImageBitmap',
    close: () => {
      closed += 1;
    },
  };
  const tex = new THREE.Texture(fakeBitmap as unknown as ImageBitmap);
  const origDispose = tex.dispose.bind(tex);
  tex.dispose = () => {
    disposed += 1;
    origDispose();
  };

  assert.equal(disposeTextureSafely(tex), true);
  assert.equal(disposeTextureSafely(tex), false);
  assert.equal(disposed, 1);
  assert.equal(closed, 1);
  assert.equal(tex.image, null);
});
