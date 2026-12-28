import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AssetCacheManager,
  isResourceDisposed,
  safeDisposeResource,
  type OwnedAsset,
} from './assetLifecycle.ts';

function makeFakeAsset(
  id: string,
  bytes = 1024 * 1024,
): OwnedAsset & { getDisposeCalls: () => number } {
  let disposeCalls = 0;
  return {
    id,
    estimatedBytes: bytes,
    resourceCounts: { geometries: 4, materials: 2, textures: 3 },
    dispose: () => {
      disposeCalls += 1;
    },
    getDisposeCalls: () => disposeCalls,
  };
}

test('AssetCacheManager lazily constructs, caches revisits without rebuilding, and preserves zero dangling refs', () => {
  const attached: string[] = [];
  const detached: string[] = [];
  const evicted: string[] = [];
  const created: Record<string, ReturnType<typeof makeFakeAsset>> = {};
  let factoryCalls = 0;

  const cache = new AssetCacheManager<ReturnType<typeof makeFakeAsset>>(
    { maxCached: 2, maxBudgetBytes: 10 * 1024 * 1024 },
    {
      onAttach: (a) => attached.push(a.id),
      onDetach: (a) => detached.push(a.id),
      onEvict: (a) => evicted.push(a.id),
    },
  );

  const factory = (id: string) => () => {
    factoryCalls += 1;
    const asset = makeFakeAsset(id);
    created[id] = asset;
    return asset;
  };

  // Initial lazy build
  const r1 = cache.acquire('d:a', factory('d:a'));
  assert.equal(r1.hit, false);
  assert.equal(r1.rebuilt, false);
  assert.equal(factoryCalls, 1);
  assert.deepEqual(attached, ['d:a']);
  assert.equal(cache.getRefCount('d:a'), 1);

  // Release moves asset to warm LRU cache and detaches cleanly
  const rel1 = cache.release('d:a');
  assert.equal(rel1.detached, true);
  assert.deepEqual(rel1.evictedIds, []);
  assert.deepEqual(detached, ['d:a']);
  assert.equal(cache.getState('d:a'), 'cached');
  assert.equal(created['d:a'].getDisposeCalls(), 0);

  // Revisit hits cache with ZERO rebuild and re-attaches
  const r2 = cache.acquire('d:a', factory('d:a'));
  assert.equal(r2.hit, true);
  assert.equal(r2.rebuilt, false);
  assert.equal(factoryCalls, 1);
  assert.deepEqual(attached, ['d:a', 'd:a']);

  // Interrupted transition: releasing an unknown/unretained ID does not corrupt counts
  const bad = cache.release('d:unknown');
  assert.equal(bad.detached, false);
  assert.deepEqual(bad.evictedIds, []);
  assert.equal(cache.getStats().ignoredReleases, 1);

  // Extra release after already cached is safely ignored
  cache.release('d:a');
  cache.release('d:a');
  assert.equal(cache.getStats().ignoredReleases, 2);
  assert.equal(cache.getRefCount('d:a'), 0);
  assert.equal(cache.getState('d:a'), 'cached');
  assert.deepEqual(evicted, []);
});

test('AssetCacheManager never evicts active (refCount > 0) entries and evicts LRU entries over count or byte budget', () => {
  const created = new Map<string, ReturnType<typeof makeFakeAsset>>();
  const evicted: string[] = [];

  const cache = new AssetCacheManager<ReturnType<typeof makeFakeAsset>>(
    { maxCached: 1, maxBudgetBytes: 3 * 1024 * 1024 },
    { onEvict: (a) => evicted.push(a.id) },
  );

  const mk = (id: string, mb = 1) => () => {
    const a = makeFakeAsset(id, mb * 1024 * 1024);
    created.set(id, a);
    return a;
  };

  // Hold 'active' continuously with refCount 1
  cache.acquire('active', mk('active', 2));
  cache.acquire('room-1', mk('room-1', 1));
  cache.release('room-1'); // total = 3MB, cached = 1 (ok)

  // Acquire room-2 -> exceeds byte budget (4MB > 3MB) and eagerly evicts room-1 (LRU), NEVER 'active'
  cache.acquire('room-2', mk('room-2', 1));
  assert.equal(cache.getState('room-1'), 'disposed');
  assert.equal(created.get('room-1')?.getDisposeCalls(), 1);
  assert.equal(cache.getRefCount('active'), 1);
  assert.equal(cache.getState('active'), 'active');
  assert.equal(created.get('active')?.getDisposeCalls(), 0);
  const rel2 = cache.release('room-2');
  assert.equal(rel2.detached, true);
  assert.equal(cache.getState('room-2'), 'cached');

  // Re-acquiring evicted room-1 records rebuild and eagerly evicts cached room-2 (4MB > 3MB)
  const rebuilt = cache.acquire('room-1', mk('room-1', 1));
  assert.equal(rebuilt.hit, false);
  assert.equal(rebuilt.rebuilt, true);
  assert.equal(cache.getStats().rebuilds, 1);
  assert.equal(created.get('room-2')?.getDisposeCalls(), 1);
  assert.equal(cache.getState('room-2'), 'disposed');

  // Tightening budget immediately evicts a cached entry while sparing active entries
  cache.setBudget({ maxCached: 2, maxBudgetBytes: 5 * 1024 * 1024 });
  cache.acquire('room-3', mk('room-3', 0.5));
  cache.release('room-3');
  assert.equal(cache.getState('room-3'), 'cached');
  const dropped = cache.setBudget({ maxCached: 0, maxBudgetBytes: 1024 });
  assert.deepEqual(dropped, ['room-3']);
  assert.equal(created.get('room-3')?.getDisposeCalls(), 1);
  assert.equal(cache.getStats().activeCount, 2);
  assert.equal(cache.getStats().cachedCount, 0);

  // disposeAll is idempotent and releases everything exactly once
  const room1Instance = created.get('room-1')!;
  const activeInstance = created.get('active')!;
  cache.disposeAll();
  cache.disposeAll();
  assert.equal(room1Instance.getDisposeCalls(), 1);
  assert.equal(activeInstance.getDisposeCalls(), 1);
  assert.equal(cache.getStats().activeCount, 0);
  assert.equal(cache.getStats().cachedCount, 0);
  assert.equal(cache.getStats().liveGeometries, 0);
  assert.ok(evicted.includes('room-1'));
});

test('safeDisposeResource prevents double disposal across shared WeakSet callers', () => {
  let count = 0;
  const resource = {
    dispose: () => {
      count += 1;
    },
  };
  assert.equal(isResourceDisposed(resource), false);
  assert.equal(safeDisposeResource(resource), true);
  assert.equal(count, 1);
  assert.equal(isResourceDisposed(resource), true);
  assert.equal(safeDisposeResource(resource), false);
  assert.equal(count, 1);
  assert.equal(safeDisposeResource(null), false);
  assert.equal(safeDisposeResource(undefined), false);
});
