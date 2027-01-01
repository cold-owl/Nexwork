/**
 * Draftwork World — Local-Only Asset Pipeline Runtime.
 *
 * Features:
 *  - Strictly local loading (`/assets/...` only; throws before any external HTTP/HTTPS fetch).
 *  - Full format support: glTF/GLB (with local Meshopt, Draco, & KTX2 decoders),
 *    KTX2/Basis Universal textures, optimized PNG/WebP/JPG raster textures, and local HDR env maps.
 *  - Texture resolution, mipmap, anisotropy, and color-space budgets per quality tier.
 *  - Reference-counted LRU caching & eviction backed by `AssetCacheManager`.
 *  - Measured GPU memory estimation (vertices + indices + mipmapped textures).
 *  - Route-based & district-based lazy preloading with in-flight deduplication.
 *  - Unconditional procedural fallback tracking on load error or constrained device tiers.
 *  - Deterministic resource disposal (WeakSet double-dispose guard via `disposal.ts`).
 *  - Live inspection snapshots (`getSnapshot()`) for the Settings Assets Inspector.
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { MasterplanDistrictId, QualityProfileId } from '../../../lib/nocturneMasterplan';
import {
  ASSET_TIER_BUDGETS,
  WORLD_LOCAL_ASSETS,
  WORLD_LOCAL_ASSETS_BY_ID,
  checkAssetAgainstTierBudget,
  getAssetsForDistrict,
  getAssetsForRoute,
  isLocalAssetPath,
  resolveAnisotropyForTier,
  type WorldAssetCategory,
  type WorldAssetColorSpace,
  type WorldAssetCompression,
  type WorldAssetFormat,
  type WorldLocalAssetSpec,
} from '../../../lib/worldAssetManifest';
import {
  AssetCacheManager,
  resolveConcurrentAssetRetainCount,
  type AssetCacheStats,
  type OwnedAsset,
} from './assetLifecycle';
import { disposeObject3D } from './disposal';
import { estimateGeometryBytes, estimateTextureBytes } from './renderProfile';

export const DRAFTWORK_ASSET_PIPELINE_EVENT = 'draftwork:asset-pipeline-update';

export type AssetRuntimeStatus =
  | 'unloaded'
  | 'loading'
  | 'loaded'
  | 'cached'
  | 'fallback'
  | 'missing'
  | 'disposed';

export interface AssetRuntimeRecordSnapshot {
  id: string;
  name: string;
  category: WorldAssetCategory;
  owner: string;
  format: WorldAssetFormat;
  compression: WorldAssetCompression;
  localPath: string;
  status: AssetRuntimeStatus;
  refCount: number;
  estimatedGpuBytes: number;
  measuredGpuBytes: number | null;
  proceduralFallback: string;
  fallbackReason: string | null;
  license: string;
  licenseVerified: boolean;
  evidencePath: string;
  author: string;
  source: string;
  sha256: string | null;
  loadTimeMs: number | null;
}

export interface WorldAssetPipelineSnapshot {
  profileId: QualityProfileId;
  maxGpuBudgetBytes: number;
  residentGpuBytes: number;
  utilizationPct: number;
  maxAnisotropy: number;
  allowMipmaps: boolean;
  decoders: {
    meshopt: 'bundled-ready';
    draco: 'local-ready' | 'uninitialized';
    ktx2: 'local-ready' | 'uninitialized';
  };
  counts: {
    total: number;
    loaded: number;
    cached: number;
    loading: number;
    fallback: number;
    missing: number;
    disposed: number;
    unloaded: number;
    verifiedLicenses: number;
  };
  cacheStats: AssetCacheStats;
  assets: AssetRuntimeRecordSnapshot[];
  updatedAt: number;
}

export interface LoadedAssetPayload {
  kind: 'model' | 'texture' | 'environment';
  object?: THREE.Group;
  texture?: THREE.Texture;
  envTarget?: THREE.WebGLRenderTarget;
}

interface OwnedWorldAsset extends OwnedAsset {
  readonly spec: WorldLocalAssetSpec;
  readonly payload: LoadedAssetPayload;
}

interface RuntimeEntryMeta {
  status: AssetRuntimeStatus;
  measuredGpuBytes: number | null;
  fallbackReason: string | null;
  loadTimeMs: number | null;
  retries: number;
}

export interface WorldAssetPipelineOptions {
  renderer: THREE.WebGLRenderer;
  maxAnisotropy: number;
  initialProfileId: QualityProfileId;
  /** Optional custom local decoder directories (always validated local-only). */
  dracoDecoderPath?: string;
  basisTranscoderPath?: string;
}

/** Rejects any external network URL before a loader ever executes a fetch. */
export function assertLocalAssetUrl(url: string): void {
  if (!isLocalAssetPath(url)) {
    throw new Error(`Blocked non-local asset URL: "${url}". Draftwork World permits strictly local /assets/* files.`);
  }
}

/** Enforce color-space, mipmap, and anisotropy policy on any Three.js texture. */
export function applyTextureBudget(
  tex: THREE.Texture,
  opts: {
    profileId: QualityProfileId;
    rendererMaxAnisotropy: number;
    colorSpace: WorldAssetColorSpace;
    assetMaxAnisotropy?: number;
    allowMipmapsOverride?: boolean;
  },
): void {
  const tier = ASSET_TIER_BUDGETS[opts.profileId];
  const useMipmaps = opts.allowMipmapsOverride ?? tier.allowMipmaps;
  const nextAnisotropy = resolveAnisotropyForTier(
    opts.profileId,
    opts.rendererMaxAnisotropy,
    opts.assetMaxAnisotropy,
  );
  const nextMinFilter = useMipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  const nextMagFilter = THREE.LinearFilter;
  const nextColorSpace =
    opts.colorSpace === 'srgb' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  const changed =
    tex.anisotropy !== nextAnisotropy ||
    tex.generateMipmaps !== useMipmaps ||
    tex.minFilter !== nextMinFilter ||
    tex.magFilter !== nextMagFilter ||
    tex.colorSpace !== nextColorSpace;
  if (!changed) return;
  tex.anisotropy = nextAnisotropy;
  tex.generateMipmaps = useMipmaps;
  tex.minFilter = nextMinFilter;
  tex.magFilter = nextMagFilter;
  tex.colorSpace = nextColorSpace;
  tex.needsUpdate = true;
}

/** Explicit PBR slot color-space classifier (sRGB only for color/emissive; linear for all data maps). */
export function classifyMaterialTextureColorSpace(
  material: THREE.Material,
  tex: THREE.Texture,
): WorldAssetColorSpace {
  const mat = material as THREE.MeshStandardMaterial & THREE.MeshPhysicalMaterial;
  if (tex === mat.map || tex === mat.emissiveMap) return 'srgb';
  if (
    tex === mat.normalMap ||
    tex === mat.roughnessMap ||
    tex === mat.metalnessMap ||
    tex === mat.aoMap ||
    tex === mat.bumpMap ||
    tex === mat.displacementMap ||
    tex === mat.alphaMap ||
    tex === mat.clearcoatRoughnessMap ||
    tex === mat.clearcoatNormalMap
  ) {
    return 'linear';
  }
  return 'linear';
}

function measureObject3DGpuBytes(root: THREE.Object3D): {
  bytes: number;
  geometries: number;
  materials: number;
  textures: number;
} {
  const seenGeo = new Set<THREE.BufferGeometry>();
  const seenMat = new Set<THREE.Material>();
  const seenTex = new Set<THREE.Texture>();
  let bytes = 0;

  root.traverse((obj) => {
    if ('geometry' in obj) {
      const geo = (obj as THREE.Mesh).geometry;
      if (geo && !seenGeo.has(geo)) {
        seenGeo.add(geo);
        bytes += estimateGeometryBytes(geo);
      }
    }
    if ('material' in obj) {
      const mat = (obj as THREE.Mesh).material;
      const list = Array.isArray(mat) ? mat : mat ? [mat] : [];
      for (const m of list) {
        if (!seenMat.has(m)) {
          seenMat.add(m);
          for (const value of Object.values(m)) {
            if (value && typeof value === 'object' && (value as THREE.Texture).isTexture === true) {
              const t = value as THREE.Texture;
              if (!seenTex.has(t)) {
                seenTex.add(t);
                bytes += estimateTextureBytes(t, 256, 256);
              }
            }
          }
        }
      }
    }
  });

  return {
    bytes,
    geometries: seenGeo.size,
    materials: seenMat.size,
    textures: seenTex.size,
  };
}

export interface WorldAssetPipeline {
  setProfile: (profileId: QualityProfileId) => void;
  getProfile: () => QualityProfileId;
  loadAsset: (
    id: string,
    opts?: { retain?: boolean },
  ) => Promise<{ ok: true; payload: LoadedAssetPayload; spec: WorldLocalAssetSpec } | { ok: false; fallbackKey: string; reason: string; spec: WorldLocalAssetSpec | null }>;
  releaseAsset: (id: string) => void;
  preloadForRoute: (pathname: string, districtId?: MasterplanDistrictId | null) => Promise<void>;
  preloadForDistrict: (districtId: MasterplanDistrictId) => Promise<void>;
  getSnapshot: () => WorldAssetPipelineSnapshot;
  dispose: () => void;
}

const MAX_RETRIES = 2;

export function createWorldAssetPipeline(
  options: WorldAssetPipelineOptions,
): WorldAssetPipeline {
  const { renderer, maxAnisotropy } = options;
  const dracoDecoderPath = options.dracoDecoderPath ?? '/assets/decoders/draco/';
  const basisTranscoderPath = options.basisTranscoderPath ?? '/assets/decoders/basis/';
  assertLocalAssetUrl(dracoDecoderPath);
  assertLocalAssetUrl(basisTranscoderPath);

  let profileId: QualityProfileId = options.initialProfileId;
  let disposed = false;

  const metaById = new Map<string, RuntimeEntryMeta>();
  for (const spec of WORLD_LOCAL_ASSETS) {
    metaById.set(spec.id, {
      status: spec.category === 'decoder' && spec.localPath.startsWith('procedural://') ? 'loaded' : 'unloaded',
      measuredGpuBytes: null,
      fallbackReason: null,
      loadTimeMs: null,
      retries: 0,
    });
  }

  const inFlight = new Map<string, Promise<
    | { ok: true; payload: LoadedAssetPayload; spec: WorldLocalAssetSpec }
    | { ok: false; fallbackKey: string; reason: string; spec: WorldLocalAssetSpec | null }
  >>();
  const inFlightRetainCounts = new Map<string, number>();

  // Lazy local-only loaders
  let gltfLoader: GLTFLoader | null = null;
  let dracoLoader: DRACOLoader | null = null;
  let ktx2Loader: KTX2Loader | null = null;
  let textureLoader: THREE.TextureLoader | null = null;
  let hdrLoader: HDRLoader | null = null;

  const emitSnapshot = () => {
    if (typeof window === 'undefined' || disposed) return;
    window.dispatchEvent(
      new CustomEvent<WorldAssetPipelineSnapshot>(DRAFTWORK_ASSET_PIPELINE_EVENT, {
        detail: getSnapshot(),
      }),
    );
  };

  const warmTextureEntries = new Map<string, Array<{ tex: THREE.Texture; colorSpace: WorldAssetColorSpace; assetMaxAnisotropy?: number; allowMipmapsOverride?: boolean }>>();

  const cache = new AssetCacheManager<OwnedWorldAsset>(
    {
      maxCached:
        ASSET_TIER_BUDGETS[profileId].maxResidentModels +
        ASSET_TIER_BUDGETS[profileId].maxResidentTextures,
      maxBudgetBytes: ASSET_TIER_BUDGETS[profileId].maxGpuMemoryBytes,
    },
    {
      onDetach: (asset) => {
        const meta = metaById.get(asset.id);
        if (meta && meta.status === 'loaded') {
          meta.status = 'cached';
        }
      },
      onEvict: (asset) => {
        warmTextureEntries.delete(asset.id);
        const meta = metaById.get(asset.id);
        if (meta) {
          meta.status = 'disposed';
          meta.measuredGpuBytes = null;
        }
      },
    },
  );

  const ensureGltfLoader = (): GLTFLoader => {
    if (gltfLoader) return gltfLoader;
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    // Attach local offline Draco decoder (zero CDN fetch)
    dracoLoader = new DRACOLoader();
    dracoLoader.setDecoderPath(dracoDecoderPath);
    loader.setDRACOLoader(dracoLoader);
    // Attach local offline Basis/KTX2 transcoder (zero CDN fetch)
    try {
      ktx2Loader = new KTX2Loader();
      ktx2Loader.setTranscoderPath(basisTranscoderPath);
      ktx2Loader.detectSupport(renderer);
      loader.setKTX2Loader(ktx2Loader);
    } catch {
      // KTX2 transcoder optional on constrained software contexts; procedural fallbacks remain intact
      ktx2Loader?.dispose();
      ktx2Loader = null;
    }
    gltfLoader = loader;
    return loader;
  };

  const ensureTextureLoader = (): THREE.TextureLoader => {
    if (!textureLoader) textureLoader = new THREE.TextureLoader();
    return textureLoader;
  };

  const ensureHdrLoader = (): HDRLoader => {
    if (!hdrLoader) hdrLoader = new HDRLoader();
    return hdrLoader;
  };

  const loadFromDisk = async (spec: WorldLocalAssetSpec): Promise<OwnedWorldAsset> => {
    assertLocalAssetUrl(spec.localPath);
    const tier = ASSET_TIER_BUDGETS[profileId];

    if (spec.category === 'landmark' || spec.category === 'prop') {
      const loader = ensureGltfLoader();
      const gltf = await loader.loadAsync(spec.localPath);
      const root = gltf.scene;
      root.name = spec.id;
      // Apply tier anisotropy/mipmap budget to every embedded PBR texture slot
      const trackedTextures: Array<{ tex: THREE.Texture; colorSpace: WorldAssetColorSpace }> = [];
      const seenTex = new Set<THREE.Texture>();
      root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            for (const val of Object.values(m)) {
              if (val instanceof THREE.Texture && !seenTex.has(val)) {
                seenTex.add(val);
                const cs = classifyMaterialTextureColorSpace(m, val);
                applyTextureBudget(val, {
                  profileId,
                  rendererMaxAnisotropy: maxAnisotropy,
                  colorSpace: cs,
                });
                trackedTextures.push({ tex: val, colorSpace: cs });
              }
            }
          }
        }
      });
      if (trackedTextures.length > 0) {
        warmTextureEntries.set(spec.id, trackedTextures);
      }
      const stats = measureObject3DGpuBytes(root);
      return {
        id: spec.id,
        spec,
        estimatedBytes: Math.max(stats.bytes, 1024),
        resourceCounts: {
          geometries: stats.geometries,
          materials: stats.materials,
          textures: stats.textures,
        },
        payload: { kind: 'model', object: root },
        dispose: () => {
          disposeObject3D(root, { disposeMaterials: true, disposeTextures: true });
        },
      };
    }

    if (spec.category === 'texture') {
      let tex: THREE.Texture;
      if (spec.format === 'ktx2') {
        ensureGltfLoader();
        if (!ktx2Loader) {
          throw new Error('KTX2 transcoder unavailable on this device');
        }
        tex = await ktx2Loader.loadAsync(spec.localPath);
      } else {
        tex = await ensureTextureLoader().loadAsync(spec.localPath);
      }
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      applyTextureBudget(tex, {
        profileId,
        rendererMaxAnisotropy: maxAnisotropy,
        colorSpace: spec.colorSpace,
        assetMaxAnisotropy: spec.budget.maxAnisotropy,
        allowMipmapsOverride: spec.budget.mipmaps ?? tier.allowMipmaps,
      });
      warmTextureEntries.set(spec.id, [
        {
          tex,
          colorSpace: spec.colorSpace,
          assetMaxAnisotropy: spec.budget.maxAnisotropy,
          allowMipmapsOverride: spec.budget.mipmaps ?? tier.allowMipmaps,
        },
      ]);
      const estBytes = estimateTextureBytes(
        tex,
        spec.budget.textureWidth ?? 256,
        spec.budget.textureHeight ?? 256,
      );
      return {
        id: spec.id,
        spec,
        estimatedBytes: estBytes,
        resourceCounts: { geometries: 0, materials: 0, textures: 1 },
        payload: { kind: 'texture', texture: tex },
        dispose: () => {
          tex.dispose();
        },
      };
    }

    if (spec.category === 'environment') {
      const hdrTex = await ensureHdrLoader().loadAsync(spec.localPath);
      const pmrem = new THREE.PMREMGenerator(renderer);
      let envTarget: THREE.WebGLRenderTarget;
      try {
        envTarget = pmrem.fromEquirectangular(hdrTex);
      } finally {
        hdrTex.dispose();
        pmrem.dispose();
      }
      return {
        id: spec.id,
        spec,
        estimatedBytes: spec.budget.estimatedGpuBytes,
        resourceCounts: { geometries: 0, materials: 0, textures: 1 },
        payload: { kind: 'environment', envTarget },
        dispose: () => {
          envTarget.dispose();
        },
      };
    }

    throw new Error(`Unsupported loadable asset category: ${spec.category}`);
  };

  const loadAsset: WorldAssetPipeline['loadAsset'] = async (id, opts) => {
    const retain = opts?.retain ?? true;
    if (disposed) {
      return {
        ok: false,
        fallbackKey: 'procedural:disposed',
        reason: 'Asset pipeline disposed',
        spec: WORLD_LOCAL_ASSETS_BY_ID.get(id) ?? null,
      };
    }

    const spec = WORLD_LOCAL_ASSETS_BY_ID.get(id);
    if (!spec) {
      return {
        ok: false,
        fallbackKey: 'procedural:unknown-asset',
        reason: `Asset ID "${id}" is not registered in worldAssetManifest`,
        spec: null,
      };
    }

    const meta = metaById.get(id)!;

    // Cache hit (reuses GPU resources without re-fetching)
    const existing = cache.get(id);
    if (existing) {
      if (retain) {
        cache.acquire(id, () => existing);
        meta.status = 'loaded';
      }
      return { ok: true, payload: existing.payload, spec };
    }

    // Tier budget gate — seamlessly fall back to procedural when device budget excludes asset
    const gate = checkAssetAgainstTierBudget(spec, profileId);
    if (!gate.allowed) {
      meta.status = 'fallback';
      meta.fallbackReason = gate.reason;
      emitSnapshot();
      return {
        ok: false,
        fallbackKey: spec.proceduralFallback,
        reason: gate.reason ?? 'Excluded by active tier budget',
        spec,
      };
    }

    // Retry exhaustion guard
    if (meta.retries >= MAX_RETRIES && meta.status === 'missing') {
      return {
        ok: false,
        fallbackKey: spec.proceduralFallback,
        reason: meta.fallbackReason ?? 'Missing after max retries',
        spec,
      };
    }

    // Deduplicate concurrent requests without losing ownership claims. A route
    // preload often starts with retain:false; a scene mount joining that request
    // with retain:true must still receive its own cache reference.
    const pending = inFlight.get(id);
    if (pending) {
      if (retain) {
        inFlightRetainCounts.set(id, (inFlightRetainCounts.get(id) ?? 0) + 1);
      }
      return pending;
    }

    const task = (async () => {
      const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      meta.status = 'loading';
      meta.fallbackReason = null;
      emitSnapshot();
      try {
        const owned = await loadFromDisk(spec);
        if (disposed) {
          owned.dispose();
          return {
            ok: false as const,
            fallbackKey: spec.proceduralFallback,
            reason: 'Pipeline disposed during load',
            spec,
          };
        }
        const retainCount = resolveConcurrentAssetRetainCount(
          retain,
          inFlightRetainCounts.get(id) ?? 0,
        );
        // Acquire once for every caller that asked to retain. With no retainers,
        // acquire+release once so the freshly loaded asset enters the warm LRU.
        const acquireCount = Math.max(1, retainCount);
        for (let i = 0; i < acquireCount; i++) {
          cache.acquire(id, () => owned);
        }
        if (retainCount === 0) cache.release(id);

        const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startMs;
        meta.status = retainCount > 0 ? 'loaded' : 'cached';
        meta.measuredGpuBytes = owned.estimatedBytes;
        meta.loadTimeMs = Math.round(elapsed * 10) / 10;
        meta.fallbackReason = null;
        emitSnapshot();
        return { ok: true as const, payload: owned.payload, spec };
      } catch (err) {
        meta.retries += 1;
        const message = err instanceof Error ? err.message : String(err);
        const isMissing = /404|not found|failed to fetch/i.test(message);
        meta.status = isMissing ? 'missing' : 'fallback';
        meta.fallbackReason = message;
        emitSnapshot();
        return {
          ok: false as const,
          fallbackKey: spec.proceduralFallback,
          reason: message,
          spec,
        };
      } finally {
        inFlight.delete(id);
        inFlightRetainCounts.delete(id);
      }
    })();

    inFlight.set(id, task);
    return task;
  };

  const releaseAsset = (id: string) => {
    const result = cache.release(id);
    if (result.detached || result.evictedIds.length > 0) {
      emitSnapshot();
    }
  };

  const preloadForRoute = async (pathname: string, districtId?: MasterplanDistrictId | null) => {
    if (disposed) return;
    const targets = getAssetsForRoute(pathname, districtId);
    // Preload gently with retain:false so evicted/unused route assets stay LRU-reclaimable
    await Promise.allSettled(
      targets.map((spec) => {
        if (cache.has(spec.id)) return Promise.resolve();
        return loadAsset(spec.id, { retain: false });
      }),
    );
  };

  const preloadForDistrict = async (districtId: MasterplanDistrictId) => {
    if (disposed) return;
    const targets = getAssetsForDistrict(districtId);
    await Promise.allSettled(
      targets.map((spec) => {
        if (cache.has(spec.id)) return Promise.resolve();
        return loadAsset(spec.id, { retain: false });
      }),
    );
  };

  const setProfile = (next: QualityProfileId) => {
    if (next === profileId) return;
    profileId = next;
    const tier = ASSET_TIER_BUDGETS[profileId];
    cache.setBudget({
      maxCached: tier.maxResidentModels + tier.maxResidentTextures,
      maxBudgetBytes: tier.maxGpuMemoryBytes,
    });
    // Live-update anisotropy & mipmap policy across all warm cached textures (idempotent)
    for (const entries of warmTextureEntries.values()) {
      for (const entry of entries) {
        applyTextureBudget(entry.tex, {
          profileId,
          rendererMaxAnisotropy: maxAnisotropy,
          colorSpace: entry.colorSpace,
          assetMaxAnisotropy: entry.assetMaxAnisotropy,
          allowMipmapsOverride: entry.allowMipmapsOverride,
        });
      }
    }
    emitSnapshot();
  };

  const getSnapshot = (): WorldAssetPipelineSnapshot => {
    const tier = ASSET_TIER_BUDGETS[profileId];
    const cacheStats = cache.getStats();
    const counts = {
      total: WORLD_LOCAL_ASSETS.length,
      loaded: 0,
      cached: 0,
      loading: 0,
      fallback: 0,
      missing: 0,
      disposed: 0,
      unloaded: 0,
      verifiedLicenses: 0,
    };

    const assets: AssetRuntimeRecordSnapshot[] = WORLD_LOCAL_ASSETS.map((spec) => {
      const meta = metaById.get(spec.id)!;
      if (spec.provenance.licenseVerified) counts.verifiedLicenses += 1;
      counts[meta.status] += 1;
      return {
        id: spec.id,
        name: spec.name,
        category: spec.category,
        owner: spec.owner,
        format: spec.format,
        compression: spec.compression,
        localPath: spec.localPath,
        status: meta.status,
        refCount: cache.getRefCount(spec.id),
        estimatedGpuBytes: spec.budget.estimatedGpuBytes,
        measuredGpuBytes: meta.measuredGpuBytes,
        proceduralFallback: spec.proceduralFallback,
        fallbackReason: meta.fallbackReason,
        license: spec.provenance.license,
        licenseVerified: spec.provenance.licenseVerified,
        evidencePath: spec.provenance.evidencePath,
        author: spec.provenance.author,
        source: spec.provenance.source,
        sha256: spec.provenance.sha256,
        loadTimeMs: meta.loadTimeMs,
      };
    });

    const maxGpuBudgetBytes = tier.maxGpuMemoryBytes;
    const residentGpuBytes = cacheStats.totalEstimatedBytes;
    const utilizationPct =
      maxGpuBudgetBytes > 0
        ? Math.min(100, Math.round((residentGpuBytes / maxGpuBudgetBytes) * 1000) / 10)
        : 0;

    return {
      profileId,
      maxGpuBudgetBytes,
      residentGpuBytes,
      utilizationPct,
      maxAnisotropy: resolveAnisotropyForTier(profileId, maxAnisotropy),
      allowMipmaps: tier.allowMipmaps,
      decoders: {
        meshopt: 'bundled-ready',
        draco: dracoLoader ? 'local-ready' : 'uninitialized',
        ktx2: ktx2Loader ? 'local-ready' : 'uninitialized',
      },
      counts,
      cacheStats,
      assets,
      updatedAt: Date.now(),
    };
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    inFlight.clear();
    inFlightRetainCounts.clear();
    warmTextureEntries.clear();
    cache.disposeAll();
    dracoLoader?.dispose();
    ktx2Loader?.dispose();
    dracoLoader = null;
    ktx2Loader = null;
    gltfLoader = null;
    textureLoader = null;
    hdrLoader = null;
  };

  return {
    setProfile,
    getProfile: () => profileId,
    loadAsset,
    releaseAsset,
    preloadForRoute,
    preloadForDistrict,
    getSnapshot,
    dispose,
  };
}
