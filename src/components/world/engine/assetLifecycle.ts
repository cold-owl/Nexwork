/**
 * NOCTURNE — Explicit Asset Ownership, Reference Counting & LRU Cache Manager.
 *
 * Pure TypeScript module (zero DOM / WebGL hard imports) so every lifecycle invariant
 * (cache hit without rebuild, LRU eviction, double-dispose prevention, safe release
 * of unreferenced assets, live budget tuning, and unmount teardown) is verified
 * deterministically via `node:test`.
 */

export type OwnedAssetState = 'active' | 'cached' | 'disposed';

export interface OwnedResourceCounts {
  geometries: number;
  materials: number;
  textures: number;
}

export interface OwnedAsset {
  readonly id: string;
  readonly estimatedBytes: number;
  readonly resourceCounts: OwnedResourceCounts;
  /** Releases GPU/CPU resources owned exclusively by this asset (must NOT dispose shared kit assets). */
  dispose: () => void;
}

/**
 * Each concurrent caller requesting retain=true owns one cache reference, even
 * when it joins a load first started by a non-retaining route/district preload.
 */
export function resolveConcurrentAssetRetainCount(
  initialRetain: boolean,
  concurrentRetains: number,
): number {
  const additional = Number.isFinite(concurrentRetains)
    ? Math.max(0, Math.floor(concurrentRetains))
    : 0;
  return (initialRetain ? 1 : 0) + additional;
}

export interface AssetCacheBudget {
  /** Maximum number of detached cached interiors retained in memory */
  maxCached: number;
  /** Soft byte budget across ALL resident (active + cached) owned assets */
  maxBudgetBytes: number;
  /** Optional minimum seq-ops age after detach before normal-pressure eviction (anti-thrash cooldown) */
  minCachedAgeOps?: number;
}

export interface AssetCacheStats {
  builds: number;
  rebuilds: number;
  cacheHits: number;
  evictions: number;
  doubleDisposePrevented: number;
  ignoredReleases: number;
  activeCount: number;
  cachedCount: number;
  disposedCount: number;
  totalEstimatedBytes: number;
  activeEstimatedBytes: number;
  cachedEstimatedBytes: number;
  liveGeometries: number;
  liveMaterials: number;
  liveTextures: number;
  activeIds: string[];
  cachedIds: string[];
  hitRatePct?: number;
  thrashPrevented?: number;
  skippedProtected?: number;
  predicateEvictions?: number;
}

interface CacheEntry<T extends OwnedAsset> {
  asset: T;
  refCount: number;
  state: OwnedAssetState;
  lastUsedSeq: number;
  detachedSeq: number;
  hits: number;
  disposed: boolean;
}

export interface AssetCacheCallbacks<T extends OwnedAsset> {
  onAttach?: (asset: T) => void;
  onDetach?: (asset: T) => void;
  onEvict?: (asset: T) => void;
}

/**
 * Manages explicit reference-counted ownership and LRU eviction of heavy
 * procedural scene bundles (such as multi-floor megabuilding interiors).
 *
 * Guarantees:
 * - Visiting a cached asset reattaches it without rebuilding.
 * - Releasing an unknown/unreferenced asset never corrupts counts.
 * - An active asset (refCount > 0) is never evicted.
 * - Every evicted or torn-down asset has `dispose()` invoked AT MOST ONCE.
 */
export class AssetCacheManager<T extends OwnedAsset> {
  private readonly entries = new Map<string, CacheEntry<T>>();
  private readonly cachedEvictionScratch: CacheEntry<T>[] = [];
  private readonly previouslyDisposed = new Set<string>();
  private readonly callbacks: AssetCacheCallbacks<T>;
  private budget: AssetCacheBudget;
  private seq = 0;

  private builds = 0;
  private rebuilds = 0;
  private cacheHits = 0;
  private evictions = 0;
  private doubleDisposePrevented = 0;
  private ignoredReleases = 0;
  private disposedCount = 0;
  private thrashPrevented = 0;
  private skippedProtected = 0;
  private predicateEvictions = 0;

  constructor(budget: AssetCacheBudget, callbacks: AssetCacheCallbacks<T> = {}) {
    this.budget = {
      maxCached: Math.max(0, Math.floor(budget.maxCached)),
      maxBudgetBytes: Math.max(0, Math.floor(budget.maxBudgetBytes)),
      minCachedAgeOps: Math.max(0, Math.floor(budget.minCachedAgeOps ?? 0)),
    };
    this.callbacks = callbacks;
  }

  private safeDispose(entry: CacheEntry<T>): void {
    if (entry.disposed) {
      this.doubleDisposePrevented += 1;
      return;
    }
    entry.disposed = true;
    entry.state = 'disposed';
    entry.refCount = 0;
    this.disposedCount += 1;
    this.previouslyDisposed.add(entry.asset.id);
    try {
      entry.asset.dispose();
    } finally {
      this.entries.delete(entry.asset.id);
    }
  }

  setBudget(next: AssetCacheBudget): string[] {
    this.budget = {
      maxCached: Math.max(0, Math.floor(next.maxCached)),
      maxBudgetBytes: Math.max(0, Math.floor(next.maxBudgetBytes)),
      minCachedAgeOps: Math.max(0, Math.floor(next.minCachedAgeOps ?? this.budget.minCachedAgeOps ?? 0)),
    };
    return this.evictIfOverBudget();
  }

  getBudget(): AssetCacheBudget {
    return { ...this.budget };
  }

  has(id: string): boolean {
    const entry = this.entries.get(id);
    return Boolean(entry && !entry.disposed);
  }

  get(id: string): T | null {
    const entry = this.entries.get(id);
    if (!entry || entry.disposed) return null;
    return entry.asset;
  }

  getRefCount(id: string): number {
    const entry = this.entries.get(id);
    return entry && !entry.disposed ? entry.refCount : 0;
  }

  getState(id: string): OwnedAssetState | 'unloaded' {
    const entry = this.entries.get(id);
    if (!entry) {
      return this.previouslyDisposed.has(id) ? 'disposed' : 'unloaded';
    }
    return entry.state;
  }

  acquire(id: string, factory: () => T): { asset: T; hit: boolean; rebuilt: boolean } {
    this.seq += 1;
    const existing = this.entries.get(id);
    if (existing && !existing.disposed) {
      const wasCached = existing.refCount === 0;
      existing.refCount += 1;
      existing.lastUsedSeq = this.seq;
      existing.hits += 1;
      existing.state = 'active';
      this.cacheHits += 1;
      if (wasCached) {
        this.callbacks.onAttach?.(existing.asset);
      }
      return { asset: existing.asset, hit: true, rebuilt: false };
    }

    const rebuilt = this.previouslyDisposed.has(id);
    const asset = factory();
    const entry: CacheEntry<T> = {
      asset,
      refCount: 1,
      state: 'active',
      lastUsedSeq: this.seq,
      detachedSeq: 0,
      hits: 0,
      disposed: false,
    };
    this.entries.set(id, entry);
    this.builds += 1;
    if (rebuilt) this.rebuilds += 1;
    this.callbacks.onAttach?.(asset);
    this.evictIfOverBudget();
    return { asset, hit: false, rebuilt };
  }

  /** Refresh recency & hit count for a warm entry without altering its refCount. */
  touch(id: string): boolean {
    const entry = this.entries.get(id);
    if (!entry || entry.disposed) return false;
    this.seq += 1;
    entry.lastUsedSeq = this.seq;
    entry.hits += 1;
    return true;
  }

  /**
   * Release one reference to `id`. When `refCount` reaches 0 the asset is
   * detached and moved to the warm LRU cache; excess cached entries are evicted.
   */
  release(id: string): { detached: boolean; evictedIds: string[] } {
    const entry = this.entries.get(id);
    if (!entry || entry.disposed || entry.refCount <= 0) {
      this.ignoredReleases += 1;
      return { detached: false, evictedIds: [] };
    }

    entry.refCount -= 1;
    if (entry.refCount > 0) {
      return { detached: false, evictedIds: [] };
    }

    this.seq += 1;
    entry.lastUsedSeq = this.seq;
    entry.detachedSeq = this.seq;
    entry.state = 'cached';
    this.callbacks.onDetach?.(entry.asset);
    const evictedIds = this.evictIfOverBudget();
    return { detached: true, evictedIds };
  }

  /** Force-evict a single unreferenced cached asset (e.g., during context pressure). */
  evict(id: string): boolean {
    const entry = this.entries.get(id);
    if (!entry || entry.disposed) return false;
    if (entry.refCount > 0) {
      this.skippedProtected += 1;
      return false;
    }
    this.callbacks.onEvict?.(entry.asset);
    this.evictions += 1;
    this.safeDispose(entry);
    return true;
  }

  /**
   * Evict all unreferenced (`refCount === 0`) cached entries matching a predicate.
   * Referenced entries are strictly preserved and counted in `preservedIds`.
   */
  evictPredicate(predicate: (asset: T) => boolean): { evictedIds: string[]; preservedIds: string[] } {
    const evictedIds: string[] = [];
    const preservedIds: string[] = [];
    const targets: CacheEntry<T>[] = [];
    for (const entry of this.entries.values()) {
      if (entry.disposed) continue;
      if (!predicate(entry.asset)) continue;
      if (entry.refCount > 0) {
        preservedIds.push(entry.asset.id);
        this.skippedProtected += 1;
        continue;
      }
      targets.push(entry);
    }
    for (const entry of targets) {
      evictedIds.push(entry.asset.id);
      this.callbacks.onEvict?.(entry.asset);
      this.evictions += 1;
      this.predicateEvictions += 1;
      this.safeDispose(entry);
    }
    return { evictedIds, preservedIds };
  }

  /**
   * Evict all unreferenced (`refCount === 0`) cached entries whose ID starts with `prefix`.
   */
  evictByPrefix(prefix: string): { evictedIds: string[]; preservedIds: string[] } {
    return this.evictPredicate((asset) => asset.id.startsWith(prefix));
  }

  /**
   * Evict least-recently-used unreferenced (`refCount === 0`) entries until both
   * `maxCached` and `maxBudgetBytes` are respected. Active entries are never evicted.
   * When `minCachedAgeOps > 0`, recently detached entries are shielded under soft
   * pressure to prevent cache thrashing near budget boundaries.
   */
  evictIfOverBudget(): string[] {
    const cached = this.cachedEvictionScratch;
    cached.length = 0;

    let totalBytes = 0;
    for (const entry of this.entries.values()) {
      if (entry.disposed) continue;
      totalBytes += entry.asset.estimatedBytes;
      if (entry.refCount === 0) cached.push(entry);
    }

    let cachedCount = cached.length;
    if (cachedCount <= this.budget.maxCached && totalBytes <= this.budget.maxBudgetBytes) {
      cached.length = 0;
      return [];
    }

    const evictedIds: string[] = [];
    const minAge = this.budget.minCachedAgeOps ?? 0;
    const hardBytePressure = this.budget.maxBudgetBytes > 0 && totalBytes > this.budget.maxBudgetBytes * 1.25;
    try {
      // Score by LRU order with gentle protection for frequently hit warm assets
      cached.sort((a, b) => {
        if (a.lastUsedSeq !== b.lastUsedSeq) return a.lastUsedSeq - b.lastUsedSeq;
        return a.hits - b.hits;
      });

      const deferred: CacheEntry<T>[] = [];
      for (const candidate of cached) {
        const overCount = cachedCount > this.budget.maxCached;
        const overBytes = totalBytes > this.budget.maxBudgetBytes;
        if (!overCount && !overBytes) break;
        const ageOps = this.seq - candidate.detachedSeq;
        if (minAge > 0 && !hardBytePressure && candidate.detachedSeq > 0 && ageOps < minAge) {
          deferred.push(candidate);
          this.thrashPrevented += 1;
          continue;
        }
        totalBytes -= candidate.asset.estimatedBytes;
        cachedCount -= 1;
        evictedIds.push(candidate.asset.id);
        this.callbacks.onEvict?.(candidate.asset);
        this.evictions += 1;
        this.safeDispose(candidate);
      }

      // If still strictly over hard maxCached count or byte budget after respecting cooldown,
      // fall back to evicting the oldest deferred entries so budgets can never leak unbounded.
      if (hardBytePressure || totalBytes > this.budget.maxBudgetBytes * 1.25) {
        for (const candidate of deferred) {
          if (cachedCount <= this.budget.maxCached && totalBytes <= this.budget.maxBudgetBytes) break;
          totalBytes -= candidate.asset.estimatedBytes;
          cachedCount -= 1;
          evictedIds.push(candidate.asset.id);
          this.callbacks.onEvict?.(candidate.asset);
          this.evictions += 1;
          this.safeDispose(candidate);
        }
      }
    } finally {
      cached.length = 0;
    }

    return evictedIds;
  }

  /** Safe teardown of every resident asset (active or cached). Idempotent. */
  disposeAll(): void {
    const all = Array.from(this.entries.values());
    for (const entry of all) {
      if (entry.refCount > 0) {
        this.callbacks.onDetach?.(entry.asset);
      }
      this.callbacks.onEvict?.(entry.asset);
      this.safeDispose(entry);
    }
    this.entries.clear();
  }

  /** Explicit double-dispose guard helper for external callers sharing a disposable. */
  recordExternalDoubleDisposeGuard(): void {
    this.doubleDisposePrevented += 1;
  }

  getStats(): AssetCacheStats {
    let activeCount = 0;
    let cachedCount = 0;
    let activeEstimatedBytes = 0;
    let cachedEstimatedBytes = 0;
    let liveGeometries = 0;
    let liveMaterials = 0;
    let liveTextures = 0;
    const activeIds: string[] = [];
    const cachedIds: string[] = [];

    for (const entry of this.entries.values()) {
      if (entry.disposed) continue;
      liveGeometries += entry.asset.resourceCounts.geometries;
      liveMaterials += entry.asset.resourceCounts.materials;
      liveTextures += entry.asset.resourceCounts.textures;
      if (entry.refCount > 0) {
        activeCount += 1;
        activeEstimatedBytes += entry.asset.estimatedBytes;
        activeIds.push(entry.asset.id);
      } else {
        cachedCount += 1;
        cachedEstimatedBytes += entry.asset.estimatedBytes;
        cachedIds.push(entry.asset.id);
      }
    }

    const totalLookups = this.builds + this.cacheHits;
    const hitRatePct =
      totalLookups > 0 ? Math.round((this.cacheHits / totalLookups) * 1000) / 10 : 0;

    return {
      builds: this.builds,
      rebuilds: this.rebuilds,
      cacheHits: this.cacheHits,
      evictions: this.evictions,
      doubleDisposePrevented: this.doubleDisposePrevented,
      ignoredReleases: this.ignoredReleases,
      activeCount,
      cachedCount,
      disposedCount: this.disposedCount,
      totalEstimatedBytes: activeEstimatedBytes + cachedEstimatedBytes,
      activeEstimatedBytes,
      cachedEstimatedBytes,
      liveGeometries,
      liveMaterials,
      liveTextures,
      activeIds,
      cachedIds,
      hitRatePct,
      thrashPrevented: this.thrashPrevented,
      skippedProtected: this.skippedProtected,
      predicateEvictions: this.predicateEvictions,
    };
  }
}

/**
 * Lightweight shared WeakSet guard preventing duplicate `dispose()` invocations
 * on any Three.js BufferGeometry, Material, Texture, or custom disposable wrapper.
 */
const disposedRegistry = new WeakSet<{ dispose: () => void }>();

export function safeDisposeResource(resource: { dispose: () => void } | null | undefined): boolean {
  if (!resource || typeof resource.dispose !== 'function') return false;
  if (disposedRegistry.has(resource)) return false;
  disposedRegistry.add(resource);
  resource.dispose();
  return true;
}

export function isResourceDisposed(resource: { dispose: () => void } | null | undefined): boolean {
  if (!resource) return false;
  return disposedRegistry.has(resource);
}
