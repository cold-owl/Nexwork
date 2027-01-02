import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MASTERPLAN_DISTRICTS,
  QUALITY_ORDER,
  QUALITY_PROFILES,
  getMasterplanCenterWorld,
} from './nocturneMasterplan.ts';
import { ASSET_TIER_BUDGETS } from './worldAssetManifest.ts';
import { NocturneWorldStreamer } from './worldStreaming.ts';
import { AssetCacheManager } from '../components/world/engine/assetLifecycle.ts';
import { createBoundedAsyncLimiter } from '../components/world/engine/worldAssetPipeline.ts';

const MB = 1024 * 1024;

test('explicit CPU, GPU, render-target, and concurrency budgets scale monotonically across all quality tiers', () => {
  for (let i = 0; i < QUALITY_ORDER.length; i++) {
    const id = QUALITY_ORDER[i];
    const p = QUALITY_PROFILES[id];
    const assetBudget = ASSET_TIER_BUDGETS[id];
    assert.ok(p.cpuMemoryBudgetMb > 0, `${id} missing cpuMemoryBudgetMb`);
    assert.ok(p.gpuMemoryBudgetMb > 0, `${id} missing gpuMemoryBudgetMb`);
    assert.ok(p.renderTargetBudgetMb > 0 && p.renderTargetBudgetMb < p.gpuMemoryBudgetMb, `${id} invalid renderTargetBudgetMb`);
    assert.ok(p.maxConcurrentLoads >= 1 && p.maxConcurrentDecodes >= 1, `${id} invalid concurrency caps`);
    assert.ok(assetBudget.maxCpuMemoryBytes > 0, `${id} missing asset maxCpuMemoryBytes`);
    assert.ok(assetBudget.maxConcurrentLoads >= 1 && assetBudget.maxConcurrentDecodes >= 1);

    if (i > 0) {
      const prev = QUALITY_PROFILES[QUALITY_ORDER[i - 1]];
      const prevAsset = ASSET_TIER_BUDGETS[QUALITY_ORDER[i - 1]];
      assert.ok(p.cpuMemoryBudgetMb >= prev.cpuMemoryBudgetMb);
      assert.ok(p.gpuMemoryBudgetMb >= prev.gpuMemoryBudgetMb);
      assert.ok(p.renderTargetBudgetMb >= prev.renderTargetBudgetMb);
      assert.ok(p.maxConcurrentLoads >= prev.maxConcurrentLoads);
      assert.ok(p.maxConcurrentDecodes >= prev.maxConcurrentDecodes);
      assert.ok(assetBudget.maxCpuMemoryBytes >= prevAsset.maxCpuMemoryBytes);
      assert.ok(assetBudget.maxGpuMemoryBytes >= prevAsset.maxGpuMemoryBytes);
    }
  }
});

test('streaming separates active, nearby, prefetched, and inactive cells with full CPU/GPU category breakdown', () => {
  const streamer = new NocturneWorldStreamer();
  const snap = streamer.update({
    cameraX: 0,
    cameraZ: 0,
    velocityX: 48,
    velocityZ: 0,
    targetDistrictId: 'central-nexus',
    profileId: 'balanced',
    tick: 1,
    externalMemory: {
      geometryBytes: 4 * MB,
      textureBytes: 8 * MB,
      materialBytes: 1 * MB,
      renderTargetBytes: 6 * MB,
      cachedAssetBytes: 2 * MB,
      cpuBytes: 10 * MB,
    },
  });

  assert.ok(snap.residency.activeCells > 0, 'Expected active cells near central-nexus');
  assert.ok(snap.residency.nearbyCells > 0, 'Expected nearby cells around central-nexus');
  assert.ok(snap.residency.prefetchedCells > 0, 'Expected prefetched cells ahead of movement vector');
  assert.ok(snap.residency.protectedCells >= snap.residency.activeCells);

  assert.ok(snap.memory.geometryMb >= 4);
  assert.ok(snap.memory.textureMb >= 8);
  assert.ok(snap.memory.materialMb >= 1);
  assert.equal(snap.memory.renderTargetMb, 6);
  assert.ok(snap.memory.cachedAssetsMb >= 2);
  assert.ok(snap.memory.estimatedCpuMb >= 10);
  assert.ok(snap.memory.estimatedGpuMb > snap.memory.renderTargetMb);
  assert.equal(snap.memory.cpuBudgetMb, QUALITY_PROFILES.balanced.cpuMemoryBudgetMb);
  assert.equal(snap.memory.gpuBudgetMb, QUALITY_PROFILES.balanced.gpuMemoryBudgetMb);
});

test('active transition target cells and ref-counted districts are protected under extreme memory pressure', () => {
  const streamer = new NocturneWorldStreamer();
  const academy = getMasterplanCenterWorld(
    MASTERPLAN_DISTRICTS.find((d) => d.id === 'the-academy')!,
  );
  const archive = getMasterplanCenterWorld(
    MASTERPLAN_DISTRICTS.find((d) => d.id === 'archive')!,
  );

  // Visit academy + archive so their cells become warm, then retain archive explicitly
  streamer.update({ cameraX: academy.x, cameraZ: academy.z, profileId: 'mobile', tick: 1 });
  streamer.retainAsset('district:archive:interior');
  streamer.update({ cameraX: archive.x, cameraZ: archive.z, profileId: 'mobile', tick: 2 });

  // Jump far away while targeting academy and holding a ref on archive, with extreme memory pressure
  const snap = streamer.update({
    cameraX: -2600,
    cameraZ: 2600,
    targetDistrictId: 'the-academy',
    profileId: 'mobile',
    tick: 10,
    externalMemory: {
      textureBytes: 80 * MB,
      renderTargetBytes: 14 * MB,
      cpuBytes: 80 * MB,
    },
  });

  // Protected target & referenced districts must NOT be evicted
  const evictedSet = new Set(snap.evictedThisTick);
  for (const cell of streamer.cells) {
    if (cell.districtIds.includes('the-academy') || cell.districtIds.includes('archive')) {
      assert.equal(
        evictedSet.has(cell.id),
        false,
        `Protected cell ${cell.id} (${cell.districtIds.join(',')}) was evicted`,
      );
      assert.notEqual(cell.state, 'disposed');
    }
  }
  assert.equal(snap.unloadDistrictIds.includes('the-academy'), false);
  assert.equal(snap.unloadDistrictIds.includes('archive'), false);
  assert.ok(snap.evictedThisTick.length > 0, 'Expected inactive cells to be evicted under pressure');
  assert.ok(snap.telemetry.landmarkTrims > 0 || snap.evictedThisTick.length > 0);
});

test('configured CPU and GPU budgets are enforced by trimming inactive and distant landmark cells while keeping district skyline', () => {
  const streamer = new NocturneWorldStreamer();
  // Warm up cells across multiple corners on mobile profile (96MB CPU / 96MB GPU)
  streamer.update({ cameraX: 0, cameraZ: 0, profileId: 'mobile', tick: 1 });
  streamer.update({ cameraX: 1200, cameraZ: -900, profileId: 'mobile', tick: 2 });
  const snap = streamer.update({
    cameraX: -1200,
    cameraZ: 900,
    profileId: 'mobile',
    tick: 12,
    externalMemory: {
      geometryBytes: 30 * MB,
      textureBytes: 25 * MB,
      renderTargetBytes: 10 * MB,
      cpuBytes: 60 * MB,
    },
  });

  // Every district LOD remains at least landmark so skyline never disappears
  for (const d of MASTERPLAN_DISTRICTS) {
    assert.ok(snap.districtLods[d.id].band !== 'unloaded', `District ${d.id} disappeared from skyline`);
  }
  assert.ok(snap.telemetry.totalEvictions > 0, 'Expected budget enforcement to evict inactive cells');
  assert.ok(
    snap.memory.estimatedGpuMb <= QUALITY_PROFILES.mobile.gpuMemoryBudgetMb,
    `GPU exceeded budget: ${snap.memory.estimatedGpuMb} > ${QUALITY_PROFILES.mobile.gpuMemoryBudgetMb}`,
  );
  assert.ok(
    snap.memory.estimatedCpuMb <= QUALITY_PROFILES.mobile.cpuMemoryBudgetMb,
    `CPU exceeded budget: ${snap.memory.estimatedCpuMb} > ${QUALITY_PROFILES.mobile.cpuMemoryBudgetMb}`,
  );
});

test('AssetCacheManager strictly enforces GPU and CPU byte budgets even within cooldown window and bounds disposed history', () => {
  const disposed: string[] = [];
  const cache = new AssetCacheManager({
    maxCached: 10,
    maxBudgetBytes: 500,
    maxCpuBudgetBytes: 300,
    minCachedAgeOps: 50,
  });

  const make = (id: string, gpuBytes: number, cpuBytes: number) => ({
    id,
    estimatedBytes: gpuBytes,
    gpuBytes,
    cpuBytes,
    resourceCounts: { geometries: 1, materials: 0, textures: 1 },
    dispose: () => disposed.push(id),
  });

  // Fill with 3 detached assets totaling 450 GPU / 360 CPU (over 300 CPU budget)
  cache.acquire('a', () => make('a', 150, 120));
  cache.release('a');
  cache.acquire('b', () => make('b', 150, 120));
  cache.release('b');
  cache.acquire('c', () => make('c', 150, 120));
  cache.release('c');

  const statsAfterCpu = cache.getStats();
  assert.ok((statsAfterCpu.totalCpuBytes ?? 0) <= 300, `CPU exceeded 300: ${statsAfterCpu.totalCpuBytes}`);
  assert.ok(disposed.includes('a'), 'Expected oldest entry a evicted for CPU budget');

  // Active asset refCount > 0 must remain protected even when byte budget exceeded
  cache.acquire('pinned', () => make('pinned', 400, 100));
  assert.equal(cache.has('pinned'), true);
  assert.equal(cache.getStats().totalEstimatedBytes <= 550, true);
  assert.equal(cache.has('b'), false);
  assert.equal(cache.has('c'), false);

  cache.disposeAll();
  assert.equal(cache.getStats().activeCount, 0);
  assert.equal(cache.getStats().cachedCount, 0);
});

test('createBoundedAsyncLimiter caps concurrent decodes and supports cancellation of queued tasks', async () => {
  let maxAllowed = 2;
  const limiter = createBoundedAsyncLimiter(() => maxAllowed);
  let running = 0;
  let peakRunning = 0;
  const releases: Array<() => void> = [];

  const makeTask = (signal?: AbortSignal) =>
    limiter.run(
      () =>
        new Promise<string>((resolve) => {
          running += 1;
          if (running > peakRunning) peakRunning = running;
          releases.push(() => {
            running -= 1;
            resolve('ok');
          });
        }),
      signal,
    );

  const abortCtrl = new AbortController();
  const t1 = makeTask();
  const t2 = makeTask();
  const t3 = makeTask(abortCtrl.signal);
  const t4 = makeTask();

  await new Promise((r) => setImmediate(r));
  assert.equal(peakRunning, 2);
  assert.equal(limiter.getStats().queued, 2);

  // Aborting a queued decode removes it immediately without consuming a decode slot
  abortCtrl.abort();
  await assert.rejects(t3, (err: unknown) => err instanceof Error && err.name === 'AbortError');
  assert.equal(limiter.getStats().queued, 1);

  while (releases.length > 0) {
    releases.shift()!();
    await new Promise((r) => setImmediate(r));
  }
  const results = await Promise.all([t1, t2, t4]);
  assert.deepEqual(results, ['ok', 'ok', 'ok']);
  assert.equal(peakRunning, 2);
  assert.equal(limiter.getStats().active, 0);
  assert.equal(limiter.getStats().queued, 0);
});

test('repeated district navigation and room entry cycles produce zero unbounded memory or ref growth', () => {
  const streamer = new NocturneWorldStreamer();
  const cache = new AssetCacheManager({
    maxCached: QUALITY_PROFILES.balanced.maxResidentInteriors,
    maxBudgetBytes: QUALITY_PROFILES.balanced.interiorCacheBudgetMb * MB,
    minCachedAgeOps: 2,
  });
  const disposedCountById = new Map<string, number>();

  let tick = 0;
  let earlyPeakMb = 0;
  let latePeakMb = 0;
  let earlyCacheBytes = 0;
  let lateCacheBytes = 0;

  // 4 full tours across all 9 districts (36 transitions)
  for (let tour = 0; tour < 4; tour++) {
    for (const d of MASTERPLAN_DISTRICTS) {
      tick += 1;
      const center = getMasterplanCenterWorld(d);
      const interiorId = `district:${d.id}:interior`;
      streamer.retainAsset(interiorId);
      cache.acquire(interiorId, () => ({
        id: interiorId,
        estimatedBytes: 18 * MB,
        cpuBytes: 10 * MB,
        resourceCounts: { geometries: 40, materials: 12, textures: 8 },
        dispose: () => {
          disposedCountById.set(interiorId, (disposedCountById.get(interiorId) ?? 0) + 1);
          streamer.markAssetDisposed(interiorId);
        },
      }));

      const snap = streamer.update({
        cameraX: center.x,
        cameraZ: center.z,
        targetDistrictId: d.id,
        profileId: 'balanced',
        tick,
        externalMemory: {
          geometryBytes: cache.getStats().activeEstimatedBytes,
          cachedAssetBytes: cache.getStats().cachedEstimatedBytes,
          cpuBytes: cache.getStats().totalCpuBytes ?? 0,
        },
      });

      // Exit room cleanly
      cache.release(interiorId);
      streamer.releaseAsset(interiorId);

      const cacheBytes = cache.getStats().totalEstimatedBytes;
      if (tour === 1) {
        if (snap.memory.estimatedGpuMb > earlyPeakMb) earlyPeakMb = snap.memory.estimatedGpuMb;
        if (cacheBytes > earlyCacheBytes) earlyCacheBytes = cacheBytes;
      } else if (tour === 3) {
        if (snap.memory.estimatedGpuMb > latePeakMb) latePeakMb = snap.memory.estimatedGpuMb;
        if (cacheBytes > lateCacheBytes) lateCacheBytes = cacheBytes;
      }
    }
  }

  assert.ok(
    latePeakMb <= earlyPeakMb + 5,
    `GPU memory drifted across repeated tours: early=${earlyPeakMb}MB late=${latePeakMb}MB`,
  );
  assert.ok(
    lateCacheBytes <= QUALITY_PROFILES.balanced.interiorCacheBudgetMb * MB,
    `Interior cache exceeded budget: ${lateCacheBytes} > ${QUALITY_PROFILES.balanced.interiorCacheBudgetMb * MB}`,
  );
  assert.ok(lateCacheBytes <= earlyCacheBytes, 'Expected steady cache bytes across repeated tours');
  assert.equal(cache.getStats().doubleDisposePrevented, 0);
  cache.disposeAll();
  assert.equal(cache.getStats().activeCount, 0);
  assert.equal(cache.getStats().cachedCount, 0);
});
