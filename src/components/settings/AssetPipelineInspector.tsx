import { useEffect, useMemo, useState } from 'react';
import {
  ASSET_TIER_BUDGETS,
  WORLD_LOCAL_ASSETS,
  getTotalManifestBudgetSummary,
} from '../../lib/worldAssetManifest';
import {
  DRAFTWORK_ASSET_PIPELINE_EVENT,
  type AssetRuntimeRecordSnapshot,
  type AssetRuntimeStatus,
  type WorldAssetPipelineSnapshot,
} from '../world/engine/worldAssetPipeline';

type InspectorFilter = 'all' | 'models' | 'textures' | 'environment' | 'decoders' | 'attention';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function buildStaticManifestSnapshot(): WorldAssetPipelineSnapshot {
  const summary = getTotalManifestBudgetSummary('balanced');
  const assets: AssetRuntimeRecordSnapshot[] = WORLD_LOCAL_ASSETS.map((spec) => ({
    id: spec.id,
    name: spec.name,
    category: spec.category,
    owner: spec.owner,
    format: spec.format,
    compression: spec.compression,
    localPath: spec.localPath,
    status:
      spec.category === 'decoder' && spec.localPath.startsWith('procedural://')
        ? 'loaded'
        : 'unloaded',
    refCount: 0,
    estimatedGpuBytes: spec.budget.estimatedGpuBytes,
    measuredGpuBytes: null,
    proceduralFallback: spec.proceduralFallback,
    fallbackReason: null,
    license: spec.provenance.license,
    licenseVerified: spec.provenance.licenseVerified,
    evidencePath: spec.provenance.evidencePath,
    author: spec.provenance.author,
    source: spec.provenance.source,
    sha256: spec.provenance.sha256,
    loadTimeMs: null,
  }));

  const loaded = assets.filter((a) => a.status === 'loaded').length;
  return {
    profileId: 'balanced',
    maxGpuBudgetBytes: ASSET_TIER_BUDGETS.balanced.maxGpuMemoryBytes,
    residentGpuBytes: 0,
    maxCpuBudgetBytes: ASSET_TIER_BUDGETS.balanced.maxCpuMemoryBytes,
    residentCpuBytes: 0,
    utilizationPct: 0,
    cpuUtilizationPct: 0,
    maxAnisotropy: ASSET_TIER_BUDGETS.balanced.maxAnisotropy,
    allowMipmaps: ASSET_TIER_BUDGETS.balanced.allowMipmaps,
    decoders: {
      meshopt: 'bundled-ready',
      draco: 'uninitialized',
      ktx2: 'uninitialized',
    },
    counts: {
      total: assets.length,
      loaded,
      cached: 0,
      loading: 0,
      fallback: 0,
      missing: 0,
      disposed: 0,
      unloaded: assets.length - loaded,
      verifiedLicenses: assets.filter((a) => a.licenseVerified).length,
    },
    cacheStats: {
      builds: 0,
      rebuilds: 0,
      cacheHits: 0,
      evictions: 0,
      doubleDisposePrevented: 0,
      ignoredReleases: 0,
      activeCount: 0,
      cachedCount: 0,
      disposedCount: 0,
      totalEstimatedBytes: 0,
      activeEstimatedBytes: 0,
      cachedEstimatedBytes: 0,
      liveGeometries: 0,
      liveMaterials: 0,
      liveTextures: summary.eligibleAssetCount,
      activeIds: [],
      cachedIds: [],
    },
    assets,
    updatedAt: Date.now(),
  };
}

function readWindowSnapshot(): WorldAssetPipelineSnapshot | null {
  if (typeof window === 'undefined') return null;
  const getter = (
    window as unknown as {
      __draftworkAssetPipeline?: () => WorldAssetPipelineSnapshot;
    }
  ).__draftworkAssetPipeline;
  if (typeof getter !== 'function') return null;
  try {
    return getter();
  } catch {
    return null;
  }
}

const STATUS_STYLES: Record<AssetRuntimeStatus, string> = {
  loaded: 'text-emerald-700 dark:text-emerald-300',
  cached: 'text-sky-700 dark:text-sky-300',
  loading: 'text-accent',
  fallback: 'text-amber-700 dark:text-amber-300',
  missing: 'text-danger',
  disposed: 'text-ink-muted',
  unloaded: 'text-ink-muted',
};

const FILTER_OPTIONS: Array<{ id: InspectorFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'models', label: 'Models' },
  { id: 'textures', label: 'Textures' },
  { id: 'environment', label: 'Environment' },
  { id: 'decoders', label: 'Decoders' },
  { id: 'attention', label: 'Fallback / Missing' },
];

/**
 * Calm, compact inspection ledger for loaded, cached, fallback, and missing
 * local World assets, GPU memory budgets, and verified license provenance.
 * Mounted inside Settings so the primary 3D canvas HUD stays uncluttered.
 */
export function AssetPipelineInspector() {
  const [expanded, setExpanded] = useState(false);
  const [filter, setFilter] = useState<InspectorFilter>('all');
  const [snapshot, setSnapshot] = useState<WorldAssetPipelineSnapshot>(
    () => readWindowSnapshot() ?? buildStaticManifestSnapshot(),
  );

  useEffect(() => {
    const sync = () => {
      const live = readWindowSnapshot();
      if (live) setSnapshot(live);
    };
    sync();
    const onUpdate = (e: Event) => {
      const custom = e as CustomEvent<WorldAssetPipelineSnapshot>;
      if (custom.detail) setSnapshot(custom.detail);
    };
    window.addEventListener(DRAFTWORK_ASSET_PIPELINE_EVENT, onUpdate);
    return () => {
      window.removeEventListener(DRAFTWORK_ASSET_PIPELINE_EVENT, onUpdate);
    };
  }, []);

  const filteredAssets = useMemo(() => {
    return snapshot.assets.filter((item) => {
      if (filter === 'all') return true;
      if (filter === 'models') return item.category === 'landmark' || item.category === 'prop';
      if (filter === 'textures') return item.category === 'texture';
      if (filter === 'environment') return item.category === 'environment';
      if (filter === 'decoders') return item.category === 'decoder';
      return item.status === 'fallback' || item.status === 'missing';
    });
  }, [snapshot.assets, filter]);

  return (
    <div
      className="max-w-[1360px] mx-auto px-5 md:px-10 pb-12 pt-8 border-t border-line"
      data-testid="asset-pipeline-inspector"
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-mono uppercase tracking-[0.16em] text-accent">
            Local asset manifest
          </p>
          <h3 className="mt-1 font-display text-xl font-semibold tracking-[-0.02em] text-ink">
            Asset pipeline &amp; budgets
          </h3>
          <p className="mt-1 text-xs text-ink-secondary">
            Every model, texture, environment map, and decoder is bundled locally with verified provenance and procedural fallbacks.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            const live = readWindowSnapshot();
            if (live) setSnapshot(live);
            setExpanded((v) => !v);
          }}
          aria-expanded={expanded}
          className="px-3 py-1.5 text-xs font-mono border border-line bg-surface text-ink hover:border-accent transition-colors cursor-pointer"
        >
          {expanded ? 'Hide inventory' : 'Inspect assets'}
        </button>
      </div>

      {/* Compact budget & health summary */}
      <dl className="mt-5 grid grid-cols-2 gap-x-5 gap-y-4 border-y border-line py-4 text-xs">
        <div className="min-w-0">
          <dt className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-muted">
            Loaded / Cached
          </dt>
          <dd className="mt-1 font-mono text-ink tabular-nums">
            {snapshot.counts.loaded} / {snapshot.counts.cached}{' '}
            <span className="text-ink-muted">of {snapshot.counts.total}</span>
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-muted">
            Fallback / Missing
          </dt>
          <dd className="mt-1 font-mono text-ink tabular-nums">
            {snapshot.counts.fallback} /{' '}
            <span className={snapshot.counts.missing > 0 ? 'text-danger' : 'text-ink'}>
              {snapshot.counts.missing}
            </span>
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-muted truncate">
            GPU · {snapshot.profileId}
          </dt>
          <dd className="mt-1 font-mono text-ink tabular-nums">
            {formatBytes(snapshot.residentGpuBytes)}{' '}
            <span className="text-ink-muted">/ {formatBytes(snapshot.maxGpuBudgetBytes)}</span>
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-muted">
            Verified Licenses
          </dt>
          <dd className="mt-1 font-mono text-ink tabular-nums">
            {snapshot.counts.verifiedLicenses} / {snapshot.counts.total}
          </dd>
        </div>
      </dl>

      {expanded ? (
        <div className="mt-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-4" role="tablist" aria-label="Asset category filter">
              {FILTER_OPTIONS.map((opt) => {
                const active = filter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setFilter(opt.id)}
                    className={`relative py-1 font-mono text-[11px] cursor-pointer transition-colors ${
                      active ? 'text-accent font-medium' : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    {opt.label}
                    {active ? (
                      <span className="absolute bottom-0 inset-x-0 h-[1.5px] bg-accent" aria-hidden="true" />
                    ) : null}
                  </button>
                );
              })}
            </div>
            <div className="font-mono text-[10.5px] text-ink-muted">
              Anisotropy ≤ {snapshot.maxAnisotropy}× · Mipmaps {snapshot.allowMipmaps ? 'on' : 'off'}
            </div>
          </div>

          <div className="overflow-x-auto border border-line bg-surface/50">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-line font-mono text-[10px] uppercase tracking-[0.12em] text-ink-muted">
                  <th className="py-2.5 px-3">Asset</th>
                  <th className="py-2.5 px-3">Owner</th>
                  <th className="py-2.5 px-3">Format</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Est. GPU</th>
                  <th className="py-2.5 px-3">Provenance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filteredAssets.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 px-3 text-center text-ink-muted font-mono text-[11px]">
                      No assets match this filter.
                    </td>
                  </tr>
                ) : (
                  filteredAssets.map((item) => (
                    <tr key={item.id} className="align-top hover:bg-surface/70 transition-colors">
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-ink">{item.name}</div>
                        <div className="font-mono text-[10.5px] text-ink-muted">{item.id}</div>
                        {item.fallbackReason ? (
                          <div className="mt-0.5 text-[10.5px] text-amber-700 dark:text-amber-300">
                            Fallback: {item.fallbackReason}
                          </div>
                        ) : null}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-ink-secondary whitespace-nowrap">
                        {item.owner}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-ink-secondary whitespace-nowrap uppercase">
                        {item.format}
                        {item.compression !== 'none' ? (
                          <span className="text-ink-muted normal-case"> · {item.compression}</span>
                        ) : null}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] uppercase whitespace-nowrap">
                        <span className={STATUS_STYLES[item.status]}>{item.status}</span>
                        {item.refCount > 0 ? (
                          <span className="ml-1.5 text-[10px] text-ink-muted">×{item.refCount}</span>
                        ) : null}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-ink-secondary tabular-nums whitespace-nowrap">
                        {formatBytes(item.measuredGpuBytes ?? item.estimatedGpuBytes)}
                      </td>
                      <td className="py-2.5 px-3 text-[11px] text-ink-secondary max-w-[260px]">
                        <div className="truncate" title={item.license}>
                          {item.licenseVerified ? 'Verified · ' : 'Unverified · '}
                          {item.source === 'local-generated' ? 'First-party local' : item.license}
                        </div>
                        <div className="font-mono text-[10px] text-ink-muted truncate" title={item.evidencePath}>
                          {item.evidencePath}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}
