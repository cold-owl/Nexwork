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
import type { StreamingSnapshot } from '../../../lib/worldStreaming';
import {
  ASSET_TIER_BUDGETS,
  WORLD_LOCAL_ASSETS,
  WORLD_LOCAL_ASSETS_BY_ID,
  WORLD_TEXTURE_SETS,
  checkAssetAgainstTierBudget,
  getAssetsForDistrict,
  getAssetsForRoute,
  isLocalAssetPath,
  resolveAnisotropyForTier,
  resolveAssetsByPriority,
  resolvePreferredTextureSource,
  resolveTextureAssetIdForDistanceAndTier,
  resolveTextureAssetIdForTier,
  type WorldAssetCategory,
  type WorldAssetColorSpace,
  type WorldAssetCompression,
  type WorldAssetFormat,
  type WorldLocalAssetSpec,
  type WorldTextureMapSlot,
  type WorldTextureSetBinding,
} from '../../../lib/worldAssetManifest';
import {
  AssetCacheManager,
  resolveConcurrentAssetRetainCount,
  type AssetCacheStats,
  type OwnedAsset,
} from './assetLifecycle';
import { createAssetPrepClient, type AssetPrepClient } from './assetPrepWorker';
import { awaitAbortableAssetLoad } from './abortableAssetLoad';
import { disposeObject3D, disposeTextureSafely } from './disposal';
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

export interface WorldAssetStreamingTelemetry {
  deduplicatedRequests: number;
  abortedRequests: number;
  timedOutRequests: number;
  queueDepth: number;
  inFlightCount: number;
  concurrencyPeak: number;
  maxConcurrency: number;
  decodeQueueDepth: number;
  activeDecodes: number;
  decodePeak: number;
  maxDecodeConcurrency: number;
  bitmapDecodes: number;
  fallbackDecodes: number;
  districtUnloads: number;
  workerTasksCompleted: number;
  workerAvailable: boolean;
  avgLoadMs: number;
}

export interface WorldAssetPipelineSnapshot {
  profileId: QualityProfileId;
  maxGpuBudgetBytes: number;
  residentGpuBytes: number;
  maxCpuBudgetBytes: number;
  residentCpuBytes: number;
  utilizationPct: number;
  cpuUtilizationPct: number;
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
  streamingTelemetry?: WorldAssetStreamingTelemetry;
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
    isSoftwareGl?: boolean;
  },
): void {
  const tier = ASSET_TIER_BUDGETS[opts.profileId];
  const isCompressed = (tex as THREE.CompressedTexture).isCompressedTexture === true;
  const hasMipChain = Array.isArray(tex.mipmaps) && tex.mipmaps.length > 1;
  // Never ask WebGL to generate mipmaps for compressed (e.g. KTX2) textures;
  // sampling a mipmapped filter without a complete mip chain makes the texture incomplete.
  const requestedMipmaps = opts.allowMipmapsOverride ?? tier.allowMipmaps;
  const useGenerateMipmaps = isCompressed ? false : requestedMipmaps;
  const useMipmapFilter = isCompressed ? hasMipChain : requestedMipmaps;
  const rawAnisotropy = resolveAnisotropyForTier(
    opts.profileId,
    opts.rendererMaxAnisotropy,
    opts.assetMaxAnisotropy,
  );
  const nextAnisotropy = opts.isSoftwareGl ? 1 : rawAnisotropy;
  const nextMinFilter = useMipmapFilter ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  const nextMagFilter = THREE.LinearFilter;
  const nextColorSpace =
    opts.colorSpace === 'srgb' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  const changed =
    tex.anisotropy !== nextAnisotropy ||
    tex.generateMipmaps !== useGenerateMipmaps ||
    tex.minFilter !== nextMinFilter ||
    tex.magFilter !== nextMagFilter ||
    tex.colorSpace !== nextColorSpace;
  if (!changed) return;
  tex.anisotropy = nextAnisotropy;
  tex.generateMipmaps = useGenerateMipmaps;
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
    tex === mat.clearcoatNormalMap ||
    tex === mat.lightMap
  ) {
    return 'linear';
  }
  return 'linear';
}

const ESTIMATED_MATERIAL_GPU_BYTES = 4096;
const ESTIMATED_MATERIAL_CPU_BYTES = 2048;

function measureObject3DGpuBytes(root: THREE.Object3D): {
  bytes: number;
  cpuBytes: number;
  materialBytes: number;
  geometries: number;
  materials: number;
  textures: number;
} {
  const seenGeo = new Set<THREE.BufferGeometry>();
  const seenMat = new Set<THREE.Material>();
  const seenTex = new Set<THREE.Texture>();
  let geoBytes = 0;
  let texBytes = 0;
  let matBytes = 0;

  root.traverse((obj) => {
    if ('geometry' in obj) {
      const geo = (obj as THREE.Mesh).geometry;
      if (geo && !seenGeo.has(geo)) {
        seenGeo.add(geo);
        geoBytes += estimateGeometryBytes(geo);
      }
    }
    if ('material' in obj) {
      const mat = (obj as THREE.Mesh).material;
      const list = Array.isArray(mat) ? mat : mat ? [mat] : [];
      for (const m of list) {
        if (!seenMat.has(m)) {
          seenMat.add(m);
          matBytes += ESTIMATED_MATERIAL_GPU_BYTES;
          for (const value of Object.values(m)) {
            if (value && typeof value === 'object' && (value as THREE.Texture).isTexture === true) {
              const t = value as THREE.Texture;
              if (!seenTex.has(t)) {
                seenTex.add(t);
                texBytes += estimateTextureBytes(t, 256, 256);
              }
            }
          }
        }
      }
    }
  });

  const bytes = geoBytes + texBytes + matBytes;
  // JS attribute copies + material metadata + un-closed image sources remain on CPU heap.
  const cpuBytes = geoBytes + seenMat.size * ESTIMATED_MATERIAL_CPU_BYTES + Math.round(texBytes * 0.25);

  return {
    bytes,
    cpuBytes,
    materialBytes: matBytes,
    geometries: seenGeo.size,
    materials: seenMat.size,
    textures: seenTex.size,
  };
}

export interface MaterialTextureBackup {
  map: THREE.Texture | null;
  normalMap: THREE.Texture | null;
  roughnessMap: THREE.Texture | null;
  metalnessMap: THREE.Texture | null;
  aoMap: THREE.Texture | null;
  emissiveMap: THREE.Texture | null;
  displacementMap: THREE.Texture | null;
  alphaMap: THREE.Texture | null;
  normalScaleX: number;
  normalScaleY: number;
  aoMapIntensity: number;
  displacementScale: number;
  emissiveIntensity: number;
  alphaTest: number;
}

export interface AppliedTextureSetHandle {
  restore: () => void;
  clonedTextures: THREE.Texture[];
  backup: MaterialTextureBackup;
  changed: boolean;
}

export interface TextureBindingDiagnostics {
  activeProfileId: QualityProfileId | null;
  activeSignature: string | null;
  inFlightProfileId: QualityProfileId | null;
  syncCount: number;
  skippedCount: number;
  deduplicatedCount: number;
  failedSyncCount: number;
  needsUpdateCount: number;
  bindingCount: number;
  lastSyncDurationMs: number;
  lastSyncError: string | null;
}

const TEXTURE_SLOTS: readonly WorldTextureMapSlot[] = [
  'albedo',
  'normal',
  'orm',
  'height',
  'emissive',
  'alpha',
];

/** Deterministic signature representing the exact texture assets eligible for a profile. */
export function computeEffectiveTextureSignature(profileId: QualityProfileId): string {
  const tier = ASSET_TIER_BUDGETS[profileId];
  if (!tier.allowExternalTextures) return `${profileId}:none`;
  const parts: string[] = [];
  for (const set of WORLD_TEXTURE_SETS) {
    for (const slot of TEXTURE_SLOTS) {
      const assetId = resolveTextureAssetIdForTier(set, slot, profileId);
      if (!assetId) continue;
      const spec = WORLD_LOCAL_ASSETS_BY_ID.get(assetId);
      if (!spec || !checkAssetAgainstTierBudget(spec, profileId).allowed) continue;
      parts.push(`${set.id}.${slot}=${assetId}`);
    }
  }
  return parts.length > 0 ? `ext:${parts.join('|')}` : `${profileId}:none`;
}

/**
 * Bind loaded manifest PBR texture maps onto a live Three.js material while
 * enforcing exact color spaces (`sRGB` for albedo/emissive, linear for
 * normal/ORM/height/alpha) and recording a lossless procedural rollback handle.
 */
export function applyTextureSetToMaterial(
  material: THREE.MeshStandardMaterial,
  materialKey: string,
  set: WorldTextureSetBinding,
  loadedMaps: Partial<Record<WorldTextureMapSlot, THREE.Texture>>,
  opts?: { existingBackup?: MaterialTextureBackup },
): AppliedTextureSetHandle {
  const backup: MaterialTextureBackup = opts?.existingBackup ?? {
    map: material.map,
    normalMap: material.normalMap,
    roughnessMap: material.roughnessMap,
    metalnessMap: material.metalnessMap,
    aoMap: material.aoMap,
    emissiveMap: material.emissiveMap,
    displacementMap: material.displacementMap,
    alphaMap: material.alphaMap,
    normalScaleX: material.normalScale.x,
    normalScaleY: material.normalScale.y,
    aoMapIntensity: material.aoMapIntensity,
    displacementScale: material.displacementScale,
    emissiveIntensity: material.emissiveIntensity,
    alphaTest: material.alphaTest,
  };

  const clonedTextures: THREE.Texture[] = [];
  const matchesTarget = (tex: THREE.Texture | null, src: THREE.Texture, targetCs: string) =>
    Boolean(
      tex &&
      tex.source === src.source &&
      tex.wrapS === THREE.RepeatWrapping &&
      tex.wrapT === THREE.RepeatWrapping &&
      Math.abs(tex.repeat.x - set.repeat[0]) <= 1e-4 &&
      Math.abs(tex.repeat.y - set.repeat[1]) <= 1e-4 &&
      tex.colorSpace === targetCs,
    );

  const prepare = (
    src: THREE.Texture,
    colorSpace: WorldAssetColorSpace,
    existing: THREE.Texture | null,
  ): THREE.Texture => {
    const targetCs = colorSpace === 'srgb' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    if (existing && existing !== backup.map && matchesTarget(existing, src, targetCs)) {
      if (existing !== src) clonedTextures.push(existing);
      return existing;
    }
    const needsClone =
      Math.abs(src.repeat.x - set.repeat[0]) > 1e-4 ||
      Math.abs(src.repeat.y - set.repeat[1]) > 1e-4;
    const tex = needsClone ? src.clone() : src;
    if (needsClone) clonedTextures.push(tex);
    const propsChanged =
      tex.wrapS !== THREE.RepeatWrapping ||
      tex.wrapT !== THREE.RepeatWrapping ||
      Math.abs(tex.repeat.x - set.repeat[0]) > 1e-4 ||
      Math.abs(tex.repeat.y - set.repeat[1]) > 1e-4 ||
      tex.colorSpace !== targetCs;
    if (propsChanged) {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(set.repeat[0], set.repeat[1]);
      tex.colorSpace = targetCs;
      tex.needsUpdate = true;
    }
    return tex;
  };

  let slotChanged = false;
  const assignSlot = <K extends 'map' | 'normalMap' | 'aoMap' | 'roughnessMap' | 'metalnessMap' | 'emissiveMap' | 'displacementMap' | 'alphaMap'>(
    prop: K,
    nextTex: THREE.Texture | null,
  ) => {
    if (material[prop] !== nextTex) {
      material[prop] = nextTex;
      slotChanged = true;
    }
  };

  const nextMap = loadedMaps.albedo ? prepare(loadedMaps.albedo, 'srgb', material.map) : backup.map;
  assignSlot('map', nextMap);

  if (loadedMaps.normal) {
    assignSlot('normalMap', prepare(loadedMaps.normal, 'linear', material.normalMap));
    if (set.normalScale) {
      material.normalScale.set(set.normalScale[0], set.normalScale[1]);
    }
  } else {
    assignSlot('normalMap', backup.normalMap);
    material.normalScale.set(backup.normalScaleX, backup.normalScaleY);
  }

  if (loadedMaps.orm) {
    const orm = prepare(loadedMaps.orm, 'linear', material.roughnessMap);
    assignSlot('aoMap', orm);
    assignSlot('roughnessMap', orm);
    assignSlot('metalnessMap', orm);
    if (typeof set.aoMapIntensity === 'number') {
      material.aoMapIntensity = set.aoMapIntensity;
    }
  } else {
    assignSlot('aoMap', backup.aoMap);
    assignSlot('roughnessMap', backup.roughnessMap);
    assignSlot('metalnessMap', backup.metalnessMap);
    material.aoMapIntensity = backup.aoMapIntensity;
  }

  if (loadedMaps.emissive) {
    assignSlot('emissiveMap', prepare(loadedMaps.emissive, 'srgb', material.emissiveMap));
    if (typeof set.emissiveIntensity === 'number') {
      material.emissiveIntensity = set.emissiveIntensity;
    }
  } else {
    assignSlot('emissiveMap', backup.emissiveMap);
    material.emissiveIntensity = backup.emissiveIntensity;
  }

  if (loadedMaps.height && set.displacementMaterialKeys?.includes(materialKey)) {
    assignSlot('displacementMap', prepare(loadedMaps.height, 'linear', material.displacementMap));
    if (typeof set.displacementScale === 'number') {
      material.displacementScale = set.displacementScale;
    }
  } else {
    assignSlot('displacementMap', backup.displacementMap);
    material.displacementScale = backup.displacementScale;
  }

  if (loadedMaps.alpha) {
    assignSlot('alphaMap', prepare(loadedMaps.alpha, 'linear', material.alphaMap));
    if (typeof set.alphaTest === 'number' && material.alphaTest !== set.alphaTest) {
      material.alphaTest = set.alphaTest;
      slotChanged = true;
    }
  } else {
    assignSlot('alphaMap', backup.alphaMap);
    if (material.alphaTest !== backup.alphaTest) {
      material.alphaTest = backup.alphaTest;
      slotChanged = true;
    }
  }

  if (slotChanged) {
    material.needsUpdate = true;
  }

  return {
    clonedTextures,
    backup,
    changed: slotChanged,
    restore: () => {
      const restoreChanged =
        material.map !== backup.map ||
        material.normalMap !== backup.normalMap ||
        material.roughnessMap !== backup.roughnessMap ||
        material.metalnessMap !== backup.metalnessMap ||
        material.aoMap !== backup.aoMap ||
        material.emissiveMap !== backup.emissiveMap ||
        material.displacementMap !== backup.displacementMap ||
        material.alphaMap !== backup.alphaMap ||
        material.alphaTest !== backup.alphaTest;
      material.map = backup.map;
      material.normalMap = backup.normalMap;
      material.roughnessMap = backup.roughnessMap;
      material.metalnessMap = backup.metalnessMap;
      material.aoMap = backup.aoMap;
      material.emissiveMap = backup.emissiveMap;
      material.displacementMap = backup.displacementMap;
      material.alphaMap = backup.alphaMap;
      material.normalScale.set(backup.normalScaleX, backup.normalScaleY);
      material.aoMapIntensity = backup.aoMapIntensity;
      material.displacementScale = backup.displacementScale;
      material.emissiveIntensity = backup.emissiveIntensity;
      material.alphaTest = backup.alphaTest;
      if (restoreChanged) {
        material.needsUpdate = true;
      }
      for (const c of clonedTextures) c.dispose();
    },
  };
}

export interface TextureBindingController {
  syncForProfile: (profileId: QualityProfileId) => Promise<void>;
  getDiagnostics: () => TextureBindingDiagnostics;
  dispose: () => void;
}

export type AssetLoadPriority = 'critical' | 'high' | 'normal' | 'background';

export interface AssetLoadOptions {
  retain?: boolean;
  priority?: AssetLoadPriority;
  distanceM?: number;
}

export interface WorldAssetPipeline {
  setProfile: (profileId: QualityProfileId) => void;
  getProfile: () => QualityProfileId;
  loadAsset: (
    id: string,
    opts?: AssetLoadOptions,
  ) => Promise<{ ok: true; payload: LoadedAssetPayload; spec: WorldLocalAssetSpec } | { ok: false; fallbackKey: string; reason: string; spec: WorldLocalAssetSpec | null }>;
  releaseAsset: (id: string) => void;
  bindTextureSets: (
    materialLibrary: Record<string, unknown>,
    opts?: { onApplied?: () => void },
  ) => TextureBindingController;
  preloadForRoute: (pathname: string, districtId?: MasterplanDistrictId | null) => Promise<void>;
  preloadForDistrict: (districtId: MasterplanDistrictId, opts?: { priority?: AssetLoadPriority; distanceM?: number }) => Promise<void>;
  preloadPredictive: (snapshot: StreamingSnapshot) => Promise<void>;
  unloadDistrict: (districtId: MasterplanDistrictId) => { evictedIds: string[]; preservedReferencedIds: string[] };
  resolveTextureAssetForDistance: (
    set: WorldTextureSetBinding,
    slot: WorldTextureMapSlot,
    distanceM: number,
  ) => string | null;
  getSnapshot: () => WorldAssetPipelineSnapshot;
  dispose: () => void;
}

const MAX_RETRIES = 2;
const LOAD_TIMEOUT_MS = 12000;

const PRIORITY_RANK: Record<AssetLoadPriority, number> = {
  critical: 0,
  high: 1,
  normal: 2,
  background: 3,
};

/**
 * Pure bounded async semaphore used to cap simultaneous CPU/GPU asset decodes
 * (ImageBitmap, GLTF parse, PMREM bake) so burst loads never stall frames.
 */
export interface BoundedAsyncLimiter {
  run: <T>(fn: () => Promise<T>, signal?: AbortSignal) => Promise<T>;
  getStats: () => { active: number; queued: number; peak: number; maxConcurrency: number };
  cancelAll: () => void;
}

export function createBoundedAsyncLimiter(getMaxConcurrency: () => number): BoundedAsyncLimiter {
  let active = 0;
  let peak = 0;
  const waiters: Array<{ grant: () => void; reject: (err: Error) => void }> = [];

  const maxNow = () => Math.max(1, Math.floor(getMaxConcurrency()));

  const pump = () => {
    while (active < maxNow() && waiters.length > 0) {
      const next = waiters.shift()!;
      active += 1;
      if (active > peak) peak = active;
      next.grant();
    }
  };

  const acquire = (signal?: AbortSignal): Promise<void> => {
    if (signal?.aborted) {
      return Promise.reject(new DOMException('Decode aborted', 'AbortError'));
    }
    if (active < maxNow()) {
      active += 1;
      if (active > peak) peak = active;
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      const entry = {
        grant: () => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        },
        reject: (err: Error) => {
          signal?.removeEventListener('abort', onAbort);
          reject(err);
        },
      };
      const onAbort = () => {
        const idx = waiters.indexOf(entry);
        if (idx >= 0) waiters.splice(idx, 1);
        reject(new DOMException('Decode aborted', 'AbortError'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      waiters.push(entry);
    });
  };

  return {
    run: async <T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> => {
      await acquire(signal);
      try {
        return await fn();
      } finally {
        active = Math.max(0, active - 1);
        pump();
      }
    },
    getStats: () => ({
      active,
      queued: waiters.length,
      peak,
      maxConcurrency: maxNow(),
    }),
    cancelAll: () => {
      const pending = waiters.splice(0, waiters.length);
      for (const w of pending) {
        w.reject(new DOMException('Decode limiter disposed', 'AbortError'));
      }
    },
  };
}

/**
 * Pure helper exposed for unit tests: orders queued tasks by priority rank
 * (critical before high before normal before background) and FIFO seq tiebreak.
 */
function compareAssetQueueEntries(
  a: { priority: AssetLoadPriority; seq: number },
  b: { priority: AssetLoadPriority; seq: number },
): number {
  const priorityDelta = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
  return priorityDelta !== 0 ? priorityDelta : a.seq - b.seq;
}

/** Keep a live queue ordered without re-sorting every time a concurrency slot opens. */
export function insertAssetQueueEntry<T extends { priority: AssetLoadPriority; seq: number }>(
  entries: T[],
  entry: T,
  startIndex = 0,
): void {
  let low = Math.max(0, Math.min(startIndex, entries.length));
  let high = entries.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (compareAssetQueueEntries(entry, entries[mid]) < 0) high = mid;
    else low = mid + 1;
  }
  entries.splice(low, 0, entry);
}

/**
 * Pure helper exposed for tests: orders queued tasks by priority rank
 * (critical before high before normal before background) and FIFO seq tiebreak.
 */
export function sortAssetQueueEntries<T extends { priority: AssetLoadPriority; seq: number }>(
  entries: T[],
): T[] {
  return entries.sort(compareAssetQueueEntries);
}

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

  type LoadResult =
    | { ok: true; payload: LoadedAssetPayload; spec: WorldLocalAssetSpec }
    | { ok: false; fallbackKey: string; reason: string; spec: WorldLocalAssetSpec | null };

  const inFlight = new Map<string, Promise<LoadResult>>();
  const inFlightRetainCounts = new Map<string, number>();
  const activeControllers = new Map<string, AbortController>();

  // Priority-ordered concurrency-limited loading queue
  interface QueuedLoadTask {
    id: string;
    spec: WorldLocalAssetSpec;
    retain: boolean;
    priority: AssetLoadPriority;
    seq: number;
    start: () => void;
    cancel: (reason?: string) => void;
  }
  const loadQueue: QueuedLoadTask[] = [];
  // Consume from a head cursor instead of Array.shift(), which moves every
  // remaining task on each opened concurrency slot.
  let queueHead = 0;
  const queuedById = new Map<string, QueuedLoadTask>();
  let queueSeq = 0;
  let activeSlotCount = 0;
  let concurrencyPeak = 0;

  // Measurable streaming & decoding telemetry
  let deduplicatedRequests = 0;
  let abortedRequests = 0;
  let timedOutRequests = 0;
  let bitmapDecodes = 0;
  let fallbackDecodes = 0;
  let districtUnloads = 0;
  let loadSamplesCount = 0;
  let loadSamplesTotalMs = 0;

  const getMaxConcurrency = () => ASSET_TIER_BUDGETS[profileId].maxConcurrentLoads;
  const decodeLimiter = createBoundedAsyncLimiter(() => ASSET_TIER_BUDGETS[profileId].maxConcurrentDecodes);

  const cancelQueuedWhere = (predicate: (task: QueuedLoadTask) => boolean, reason: string): number => {
    let cancelled = 0;
    for (let i = loadQueue.length - 1; i >= queueHead; i--) {
      const task = loadQueue[i];
      if (!predicate(task)) continue;
      loadQueue.splice(i, 1);
      queuedById.delete(task.id);
      inFlight.delete(task.id);
      inFlightRetainCounts.delete(task.id);
      task.cancel(reason);
      cancelled += 1;
    }
    return cancelled;
  };

  const pumpQueue = () => {
    while (!disposed && activeSlotCount < getMaxConcurrency() && queueHead < loadQueue.length) {
      const next = loadQueue[queueHead++];
      queuedById.delete(next.id);
      activeSlotCount += 1;
      if (activeSlotCount > concurrencyPeak) concurrencyPeak = activeSlotCount;
      next.start();
    }

    // Bound retained consumed entries without shifting the live queue on every pop.
    if (queueHead >= 128 && queueHead * 2 >= loadQueue.length) {
      loadQueue.splice(0, queueHead);
      queueHead = 0;
    }
  };

  const releaseSlot = () => {
    activeSlotCount = Math.max(0, activeSlotCount - 1);
    pumpQueue();
  };

  // Lazy Web Worker client for off-thread preload scoring & CPU asset preprocessing
  let prepClient: AssetPrepClient | null = null;
  const ensurePrepClient = (): AssetPrepClient => {
    if (!prepClient) prepClient = createAssetPrepClient();
    return prepClient;
  };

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
      maxCpuBudgetBytes: ASSET_TIER_BUDGETS[profileId].maxCpuMemoryBytes,
      // Brief cooldown shields recently detached interiors/textures from boundary thrashing
      minCachedAgeOps: 2,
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

  const loadRasterTextureNonBlocking = async (
    url: string,
    signal: AbortSignal,
  ): Promise<THREE.Texture> => {
    assertLocalAssetUrl(url);
    const canBitmapDecode =
      typeof fetch === 'function' &&
      typeof createImageBitmap === 'function' &&
      typeof window !== 'undefined';

    if (canBitmapDecode) {
      try {
        const response = await fetch(url, { signal });
        if (!response.ok) {
          throw new Error(`HTTP ${response.status} loading local texture ${url}`);
        }
        const blob = await response.blob();
        if (signal.aborted) {
          throw new DOMException('Texture load aborted', 'AbortError');
        }
        const bitmap = await decodeLimiter.run(
          () =>
            createImageBitmap(blob, {
              imageOrientation: 'flipY',
              premultiplyAlpha: 'none',
              colorSpaceConversion: 'none',
            }),
          signal,
        );
        if (signal.aborted) {
          bitmap.close();
          throw new DOMException('Texture load aborted', 'AbortError');
        }
        const tex = new THREE.Texture(bitmap);
        // imageOrientation:'flipY' already matched WebGL UV origin off-thread.
        tex.flipY = false;
        tex.needsUpdate = true;
        bitmapDecodes += 1;
        return tex;
      } catch (err) {
        if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
          throw err;
        }
        if (err instanceof Error && /HTTP 404/i.test(err.message)) {
          throw err;
        }
        // Seamless fallback to standard TextureLoader if ImageBitmap decoding fails
      }
    }

    fallbackDecodes += 1;
    return awaitAbortableAssetLoad(
      ensureTextureLoader().loadAsync(url),
      signal,
      disposeTextureSafely,
    );
  };

  const loadFromDisk = async (
    spec: WorldLocalAssetSpec,
    signal: AbortSignal,
  ): Promise<OwnedWorldAsset> => {
    assertLocalAssetUrl(spec.localPath);
    const tier = ASSET_TIER_BUDGETS[profileId];

    if (spec.category === 'landmark' || spec.category === 'prop') {
      const loader = ensureGltfLoader();
      const gltf = await awaitAbortableAssetLoad(
        loader.loadAsync(spec.localPath),
        signal,
        (lateGltf) => disposeObject3D(lateGltf.scene, { disposeMaterials: true, disposeTextures: true }),
      );
      if (signal.aborted) {
        disposeObject3D(gltf.scene, { disposeMaterials: true, disposeTextures: true });
        throw new DOMException('Model load aborted', 'AbortError');
      }
      const root = gltf.scene;
      root.name = spec.id;
      const trackedTextures: Array<{ tex: THREE.Texture; colorSpace: WorldAssetColorSpace }> = [];
      const seenTex = new Set<THREE.Texture>();
      root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          const geoUv = obj.geometry?.getAttribute('uv');
          if (geoUv && !obj.geometry.getAttribute('uv1')) {
            obj.geometry.setAttribute('uv1', geoUv.clone());
          }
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
      const gpuBytes = Math.max(stats.bytes, 1024);
      return {
        id: spec.id,
        spec,
        estimatedBytes: gpuBytes,
        gpuBytes,
        cpuBytes: Math.max(stats.cpuBytes, 512),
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

    if (spec.category === 'texture' || spec.category === 'lightmap') {
      let tex: THREE.Texture;
      if (spec.format === 'ktx2' || spec.compressedVariant) {
        ensureGltfLoader();
      }
      const preferred = resolvePreferredTextureSource(spec, Boolean(ktx2Loader));
      if (preferred.format === 'ktx2' && ktx2Loader) {
        try {
          assertLocalAssetUrl(preferred.localPath);
          tex = await decodeLimiter.run(
            () =>
              awaitAbortableAssetLoad(
                ktx2Loader!.loadAsync(preferred.localPath),
                signal,
                disposeTextureSafely,
              ),
            signal,
          );
        } catch (error) {
          if (signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
            throw error;
          }
          tex = await loadRasterTextureNonBlocking(spec.localPath, signal);
        }
      } else if (spec.format === 'ktx2') {
        throw new Error('KTX2 transcoder unavailable on this device');
      } else {
        tex = await loadRasterTextureNonBlocking(spec.localPath, signal);
      }
      if (signal.aborted) {
        disposeTextureSafely(tex);
        throw new DOMException('Texture load aborted', 'AbortError');
      }
      const wrapMode = spec.category === 'lightmap' ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
      tex.wrapS = wrapMode;
      tex.wrapT = wrapMode;
      if (spec.category === 'lightmap') {
        tex.channel = 1;
      }
      const effectiveColorSpace: WorldAssetColorSpace =
        spec.category === 'lightmap' ? 'linear' : spec.colorSpace;
      applyTextureBudget(tex, {
        profileId,
        rendererMaxAnisotropy: maxAnisotropy,
        colorSpace: effectiveColorSpace,
        assetMaxAnisotropy: spec.budget.maxAnisotropy,
        allowMipmapsOverride: spec.budget.mipmaps ?? tier.allowMipmaps,
      });
      warmTextureEntries.set(spec.id, [
        {
          tex,
          colorSpace: effectiveColorSpace,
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
        gpuBytes: estBytes,
        cpuBytes: Math.round(estBytes * 0.5),
        resourceCounts: { geometries: 0, materials: 0, textures: 1 },
        payload: { kind: 'texture', texture: tex },
        dispose: () => {
          disposeTextureSafely(tex);
        },
      };
    }

    if (spec.category === 'environment') {
      const hdrTex = await awaitAbortableAssetLoad(
        ensureHdrLoader().loadAsync(spec.localPath),
        signal,
        disposeTextureSafely,
      );
      if (signal.aborted) {
        disposeTextureSafely(hdrTex);
        throw new DOMException('Environment load aborted', 'AbortError');
      }
      const envTarget = await decodeLimiter.run(async () => {
        const pmrem = new THREE.PMREMGenerator(renderer);
        try {
          return pmrem.fromEquirectangular(hdrTex);
        } finally {
          hdrTex.dispose();
          pmrem.dispose();
        }
      }, signal);
      const pmremBytes = Math.max(
        spec.budget.estimatedGpuBytes,
        (envTarget.width ?? 256) * (envTarget.height ?? 256) * 8,
      );
      return {
        id: spec.id,
        spec,
        estimatedBytes: pmremBytes,
        gpuBytes: pmremBytes,
        cpuBytes: Math.round(spec.budget.maxFileBytes * 1.25),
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
    const priority: AssetLoadPriority = opts?.priority ?? (retain ? 'high' : 'normal');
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
      } else {
        cache.touch(id);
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

    // Deduplicate concurrent requests without losing ownership claims, and promote
    // queue priority if a higher-priority caller (e.g. active mount) joins a preload.
    const pending = inFlight.get(id);
    if (pending) {
      deduplicatedRequests += 1;
      if (retain) {
        inFlightRetainCounts.set(id, (inFlightRetainCounts.get(id) ?? 0) + 1);
      }
      const queued = queuedById.get(id);
      if (queued) {
        if (retain) queued.retain = true;
        if (PRIORITY_RANK[priority] < PRIORITY_RANK[queued.priority]) {
          const queuedIndex = loadQueue.indexOf(queued, queueHead);
          if (queuedIndex >= 0) loadQueue.splice(queuedIndex, 1);
          queued.priority = priority;
          if (queuedIndex >= 0) insertAssetQueueEntry(loadQueue, queued, queueHead);
        }
      }
      return pending;
    }

    let resolveTask!: (res: LoadResult) => void;
    const task = new Promise<LoadResult>((resolve) => {
      resolveTask = resolve;
    });
    inFlight.set(id, task);

    const runQueuedLoad = async () => {
      if (disposed) {
        inFlight.delete(id);
        inFlightRetainCounts.delete(id);
        releaseSlot();
        resolveTask({
          ok: false,
          fallbackKey: spec.proceduralFallback,
          reason: 'Pipeline disposed before load started',
          spec,
        });
        return;
      }

      const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const abortController = new AbortController();
      activeControllers.set(id, abortController);
      let timedOut = false;
      const timeoutHandle = setTimeout(() => {
        timedOut = true;
        timedOutRequests += 1;
        abortController.abort();
      }, LOAD_TIMEOUT_MS);

      meta.status = 'loading';
      meta.fallbackReason = null;
      emitSnapshot();

      try {
        const owned = await loadFromDisk(spec, abortController.signal);
        if (disposed || abortController.signal.aborted) {
          owned.dispose();
          if (abortController.signal.aborted && !timedOut) abortedRequests += 1;
          meta.status = 'fallback';
          meta.fallbackReason = timedOut ? 'Asset load timed out' : 'Load aborted';
          emitSnapshot();
          resolveTask({
            ok: false,
            fallbackKey: spec.proceduralFallback,
            reason: meta.fallbackReason,
            spec,
          });
          return;
        }
        const retainCount = resolveConcurrentAssetRetainCount(
          retain,
          inFlightRetainCounts.get(id) ?? 0,
        );
        const acquireCount = Math.max(1, retainCount);
        for (let i = 0; i < acquireCount; i++) {
          cache.acquire(id, () => owned);
        }
        if (retainCount === 0) cache.release(id);

        const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startMs;
        loadSamplesCount += 1;
        loadSamplesTotalMs += elapsed;
        meta.status = retainCount > 0 ? 'loaded' : 'cached';
        meta.measuredGpuBytes = owned.estimatedBytes;
        meta.loadTimeMs = Math.round(elapsed * 10) / 10;
        meta.fallbackReason = null;
        emitSnapshot();
        resolveTask({ ok: true, payload: owned.payload, spec });
      } catch (err) {
        const isAbort =
          abortController.signal.aborted ||
          (err instanceof Error && err.name === 'AbortError');
        if (isAbort && !timedOut) {
          abortedRequests += 1;
        }
        if (!isAbort) {
          meta.retries += 1;
        }
        const message = timedOut
          ? `Asset load timed out after ${LOAD_TIMEOUT_MS}ms`
          : err instanceof Error
            ? err.message
            : String(err);
        const isMissing = /404|not found|failed to fetch/i.test(message);
        meta.status = isMissing ? 'missing' : 'fallback';
        meta.fallbackReason = message;
        emitSnapshot();
        resolveTask({
          ok: false,
          fallbackKey: spec.proceduralFallback,
          reason: message,
          spec,
        });
      } finally {
        clearTimeout(timeoutHandle);
        activeControllers.delete(id);
        inFlight.delete(id);
        inFlightRetainCounts.delete(id);
        releaseSlot();
      }
    };

    const queuedEntry: QueuedLoadTask = {
      id,
      spec,
      retain,
      priority,
      seq: ++queueSeq,
      start: () => {
        void runQueuedLoad();
      },
      cancel: (reason?: string) => {
        abortedRequests += 1;
        if (meta.status === 'loading') meta.status = 'fallback';
        resolveTask({
          ok: false,
          fallbackKey: spec.proceduralFallback,
          reason: reason ?? 'Pipeline disposed while queued',
          spec,
        });
      },
    };
    insertAssetQueueEntry(loadQueue, queuedEntry, queueHead);
    queuedById.set(id, queuedEntry);
    pumpQueue();

    return task;
  };

  const releaseAsset = (id: string) => {
    const result = cache.release(id);
    if (result.detached || result.evictedIds.length > 0) {
      emitSnapshot();
    }
  };

  const unloadDistrict: WorldAssetPipeline['unloadDistrict'] = (districtId) => {
    // Only evict unreferenced assets owned exclusively by this district.
    // Shared-world, engine, and refCount > 0 assets are strictly preserved.
    const { evictedIds, preservedIds } = cache.evictPredicate((asset) => {
      if (asset.spec.owner !== districtId) return false;
      return true;
    });
    if (evictedIds.length > 0) {
      districtUnloads += evictedIds.length;
      emitSnapshot();
    }
    return { evictedIds, preservedReferencedIds: preservedIds };
  };

  const preloadWithPriority = async (
    specs: readonly WorldLocalAssetSpec[],
    priority: AssetLoadPriority,
    ctx?: {
      targetDistrictId?: MasterplanDistrictId | null;
      predictedDistrictIds?: ReadonlySet<MasterplanDistrictId>;
      districtDistancesM?: Partial<Record<MasterplanDistrictId, number>>;
    },
  ) => {
    if (disposed || specs.length === 0) return;
    const filtered = specs.filter((s) => s.category !== 'decoder' && !cache.has(s.id));
    if (filtered.length === 0) return;

    // Score preload batch using off-thread Web Worker (or exact sync fallback)
    const workerScores = await ensurePrepClient().scorePreloadBatch(
      filtered.map((s) => {
        let nearest = Infinity;
        if (ctx?.districtDistancesM) {
          for (const dId of s.districtIds) {
            const d = ctx.districtDistancesM[dId];
            if (typeof d === 'number' && Number.isFinite(d) && d < nearest) nearest = d;
          }
        }
        return {
          id: s.id,
          category: s.category,
          lazy: s.lazy,
          isTargetDistrict: Boolean(ctx?.targetDistrictId && s.districtIds.includes(ctx.targetDistrictId)),
          isPredictedDistrict: Boolean(
            ctx?.predictedDistrictIds && s.districtIds.some((d) => ctx.predictedDistrictIds!.has(d)),
          ),
          nearestDistanceM: nearest,
          basePriority: 0,
        };
      }),
    );

    if (disposed) return;
    const orderedIds = workerScores.map((w) => w.id);
    const byId = new Map(filtered.map((s) => [s.id, s]));
    // The worker normally returns a complete permutation. Validate it without
    // doing duplicate fallback ranking on every successful preload batch.
    const hasCompleteWorkerOrder =
      orderedIds.length === filtered.length &&
      new Set(orderedIds).size === filtered.length &&
      orderedIds.every((id) => byId.has(id));
    const finalOrder = hasCompleteWorkerOrder
      ? orderedIds
      : resolveAssetsByPriority(filtered, ctx).map((entry) => entry.spec.id);

    await Promise.allSettled(
      finalOrder.map((assetId, idx) => {
        const spec = byId.get(assetId);
        if (!spec || cache.has(spec.id)) return Promise.resolve();
        const itemPriority: AssetLoadPriority =
          priority === 'critical'
            ? idx < 2
              ? 'critical'
              : 'high'
            : idx < 3
              ? priority
              : 'background';
        return loadAsset(spec.id, { retain: false, priority: itemPriority });
      }),
    );
  };

  const preloadForRoute = async (pathname: string, districtId?: MasterplanDistrictId | null) => {
    if (disposed) return;
    const targets = getAssetsForRoute(pathname, districtId);
    await preloadWithPriority(targets, 'normal', { targetDistrictId: districtId ?? null });
  };

  const preloadForDistrict: WorldAssetPipeline['preloadForDistrict'] = async (districtId, opts) => {
    if (disposed) return;
    const targets = getAssetsForDistrict(districtId);
    await preloadWithPriority(targets, opts?.priority ?? 'high', {
      targetDistrictId: districtId,
      districtDistancesM: typeof opts?.distanceM === 'number' ? { [districtId]: opts.distanceM } : undefined,
    });
  };

  const preloadPredictive: WorldAssetPipeline['preloadPredictive'] = async (snapshot) => {
    if (disposed) return;
    const predictedSet = new Set<MasterplanDistrictId>();
    const distances: Partial<Record<MasterplanDistrictId, number>> = {};
    const collected = new Map<string, WorldLocalAssetSpec>();

    for (const [dId, entry] of Object.entries(snapshot.districtLods) as Array<
      [MasterplanDistrictId, StreamingSnapshot['districtLods'][MasterplanDistrictId]]
    >) {
      distances[dId] = entry.distanceM;
      if (entry.predicted) predictedSet.add(dId);
    }

    // Limit predictive fan-out to top 3 likely destinations so bandwidth stays focused
    const topTargets = snapshot.preloadQueue.slice(0, 3);
    for (const item of topTargets) {
      for (const spec of getAssetsForDistrict(item.districtId)) {
        collected.set(spec.id, spec);
      }
    }

    if (collected.size > 0) {
      const targetId = topTargets[0]?.districtId ?? null;
      await preloadWithPriority(Array.from(collected.values()), 'high', {
        targetDistrictId: targetId,
        predictedDistrictIds: predictedSet,
        districtDistancesM: distances,
      });
    }

    // Cancel stale queued speculative preloads and reclaim unreferenced distant district assets
    if (snapshot.unloadDistrictIds.length > 0) {
      const unloadSet = new Set(snapshot.unloadDistrictIds);
      cancelQueuedWhere(
        (task) => !task.retain && unloadSet.has(task.spec.owner as MasterplanDistrictId),
        'District unloaded before preload started',
      );
      for (const distantId of snapshot.unloadDistrictIds) {
        unloadDistrict(distantId);
      }
    }
  };

  const resolveTextureAssetForDistance: WorldAssetPipeline['resolveTextureAssetForDistance'] = (
    set,
    slot,
    distanceM,
  ) => resolveTextureAssetIdForDistanceAndTier(set, slot, profileId, distanceM);

  const setProfile = (next: QualityProfileId) => {
    if (next === profileId) return;
    profileId = next;
    const tier = ASSET_TIER_BUDGETS[profileId];

    // Cancel queued non-retained loads that are no longer allowed under the new tier budget.
    cancelQueuedWhere(
      (task) => !task.retain && !checkAssetAgainstTierBudget(task.spec, profileId).allowed,
      `Cancelled after downgrade to ${profileId}`,
    );

    // Release cached unreferenced assets excluded by the new tier before tightening budgets.
    cache.evictPredicate((asset) => !checkAssetAgainstTierBudget(asset.spec, profileId).allowed);

    cache.setBudget({
      maxCached: tier.maxResidentModels + tier.maxResidentTextures,
      maxBudgetBytes: tier.maxGpuMemoryBytes,
      maxCpuBudgetBytes: tier.maxCpuMemoryBytes,
      minCachedAgeOps: 2,
    });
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
    pumpQueue();
    emitSnapshot();
  };

  const getSnapshot = (): WorldAssetPipelineSnapshot => {
    const tier = ASSET_TIER_BUDGETS[profileId];
    const cacheStats = cache.getStats();
    const decodeStats = decodeLimiter.getStats();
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
    const maxCpuBudgetBytes = tier.maxCpuMemoryBytes;
    const residentGpuBytes = cacheStats.totalGpuBytes ?? cacheStats.totalEstimatedBytes;
    const residentCpuBytes = cacheStats.totalCpuBytes ?? Math.round(cacheStats.totalEstimatedBytes * 0.5);
    const utilizationPct =
      maxGpuBudgetBytes > 0
        ? Math.min(100, Math.round((residentGpuBytes / maxGpuBudgetBytes) * 1000) / 10)
        : 0;
    const cpuUtilizationPct =
      maxCpuBudgetBytes > 0
        ? Math.min(100, Math.round((residentCpuBytes / maxCpuBudgetBytes) * 1000) / 10)
        : 0;

    return {
      profileId,
      maxGpuBudgetBytes,
      residentGpuBytes,
      maxCpuBudgetBytes,
      residentCpuBytes,
      utilizationPct,
      cpuUtilizationPct,
      maxAnisotropy: resolveAnisotropyForTier(profileId, maxAnisotropy),
      allowMipmaps: tier.allowMipmaps,
      decoders: {
        meshopt: 'bundled-ready',
        draco: dracoLoader ? 'local-ready' : 'uninitialized',
        ktx2: ktx2Loader ? 'local-ready' : 'uninitialized',
      },
      counts,
      cacheStats,
      streamingTelemetry: {
        deduplicatedRequests,
        abortedRequests,
        timedOutRequests,
        queueDepth: loadQueue.length - queueHead,
        inFlightCount: activeSlotCount,
        concurrencyPeak,
        maxConcurrency: getMaxConcurrency(),
        decodeQueueDepth: decodeStats.queued,
        activeDecodes: decodeStats.active,
        decodePeak: decodeStats.peak,
        maxDecodeConcurrency: decodeStats.maxConcurrency,
        bitmapDecodes,
        fallbackDecodes,
        districtUnloads,
        workerTasksCompleted: prepClient ? prepClient.getTasksCompleted() : 0,
        workerAvailable: prepClient ? prepClient.workerAvailable : false,
        avgLoadMs:
          loadSamplesCount > 0 ? Math.round((loadSamplesTotalMs / loadSamplesCount) * 10) / 10 : 0,
      },
      assets,
      updatedAt: Date.now(),
    };
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    decodeLimiter.cancelAll();
    for (const ctrl of activeControllers.values()) {
      ctrl.abort();
    }
    activeControllers.clear();
    const pendingQueued = loadQueue.slice(queueHead);
    loadQueue.length = 0;
    queueHead = 0;
    queuedById.clear();
    for (const task of pendingQueued) {
      task.cancel();
    }
    inFlight.clear();
    inFlightRetainCounts.clear();
    warmTextureEntries.clear();
    prepClient?.dispose();
    prepClient = null;
    cache.disposeAll();
    dracoLoader?.dispose();
    ktx2Loader?.dispose();
    dracoLoader = null;
    ktx2Loader = null;
    gltfLoader = null;
    textureLoader = null;
    hdrLoader = null;
  };

  const bindTextureSets: WorldAssetPipeline['bindTextureSets'] = (materialLibrary, opts) => {
    let bindingDisposed = false;
    let epoch = 0;
    let activeProfileId: QualityProfileId | null = null;
    let activeSignature: string | null = null;
    let inFlightProfileId: QualityProfileId | null = null;
    let inFlightSignature: string | null = null;
    let inFlightPromise: Promise<void> | null = null;
    let syncCount = 0;
    let skippedCount = 0;
    let deduplicatedCount = 0;
    let failedSyncCount = 0;
    let needsUpdateCount = 0;
    let lastSyncDurationMs = 0;
    let lastSyncError: string | null = null;

    let retainedIds = new Set<string>();
    const appliedByKey = new Map<string, AppliedTextureSetHandle>();
    const originalBackups = new Map<string, MaterialTextureBackup>();

    const clearApplied = () => {
      for (const handle of appliedByKey.values()) {
        handle.restore();
        needsUpdateCount += 1;
      }
      appliedByKey.clear();
      originalBackups.clear();
      for (const id of retainedIds) {
        releaseAsset(id);
      }
      retainedIds.clear();
      activeSignature = null;
      activeProfileId = null;
    };

    const syncForProfile = async (nextProfile: QualityProfileId) => {
      if (disposed || bindingDisposed) return;
      const nextSignature = computeEffectiveTextureSignature(nextProfile);

      // Skip immediately when effective texture bindings are already applied.
      if (activeSignature !== null && activeSignature === nextSignature) {
        skippedCount += 1;
        activeProfileId = nextProfile;
        return;
      }

      // Deduplicate concurrent requests for the exact same effective texture signature.
      if (inFlightPromise && inFlightSignature === nextSignature) {
        deduplicatedCount += 1;
        return inFlightPromise;
      }

      const myEpoch = ++epoch;
      const syncStartMs = performance.now();
      inFlightProfileId = nextProfile;
      inFlightSignature = nextSignature;
      syncCount += 1;

      const run = (async () => {
        const tier = ASSET_TIER_BUDGETS[nextProfile];

        if (!tier.allowExternalTextures) {
          if (disposed || bindingDisposed || myEpoch !== epoch) return;
          if (appliedByKey.size > 0 || retainedIds.size > 0) {
            clearApplied();
            opts?.onApplied?.();
          }
          activeProfileId = nextProfile;
          activeSignature = nextSignature;
          lastSyncDurationMs = Math.round((performance.now() - syncStartMs) * 10) / 10;
          lastSyncError = null;
          return;
        }

        const nextRetainedList: string[] = [];
        const loadedBySet = new Map<string, Partial<Record<WorldTextureMapSlot, THREE.Texture>>>();
        const tasks: Promise<void>[] = [];
        let attemptedCount = 0;
        let succeededCount = 0;
        let firstFailure: string | null = null;

        for (const set of WORLD_TEXTURE_SETS) {
          const mapRecord: Partial<Record<WorldTextureMapSlot, THREE.Texture>> = {};
          loadedBySet.set(set.id, mapRecord);
          for (const slot of TEXTURE_SLOTS) {
            const assetId = resolveTextureAssetIdForTier(set, slot, nextProfile);
            if (!assetId) continue;
            const spec = WORLD_LOCAL_ASSETS_BY_ID.get(assetId);
            if (!spec || !checkAssetAgainstTierBudget(spec, nextProfile).allowed) continue;
            attemptedCount += 1;
            tasks.push(
              loadAsset(assetId, { retain: true }).then(
                (res) => {
                  if (res.ok && res.payload.texture) {
                    if (disposed || bindingDisposed || myEpoch !== epoch) {
                      releaseAsset(assetId);
                      return;
                    }
                    succeededCount += 1;
                    nextRetainedList.push(assetId);
                    mapRecord[slot] = res.payload.texture;
                  } else if (!res.ok && !firstFailure) {
                    firstFailure = res.reason || `Failed to load ${assetId}`;
                  }
                },
                (err: unknown) => {
                  if (!firstFailure) {
                    firstFailure = err instanceof Error ? err.message : `Failed to load ${assetId}`;
                  }
                },
              ),
            );
          }
        }

        await Promise.allSettled(tasks);
        if (disposed || bindingDisposed || myEpoch !== epoch) {
          for (const id of nextRetainedList) releaseAsset(id);
          return;
        }

        // Preserve currently applied valid textures if every replacement failed.
        if (attemptedCount > 0 && succeededCount === 0) {
          for (const id of nextRetainedList) releaseAsset(id);
          failedSyncCount += 1;
          lastSyncError = firstFailure ?? 'All replacement textures failed to load';
          lastSyncDurationMs = Math.round((performance.now() - syncStartMs) * 10) / 10;
          return;
        }

        // Atomic swap: mutate materials synchronously while preserving original procedural backups,
        // and only release superseded clones/asset refs AFTER new textures are live.
        const previousHandles = new Map(appliedByKey);
        const previousRetained = retainedIds;
        const nextRetainedSet = new Set(nextRetainedList);
        const nextApplied = new Map<string, AppliedTextureSetHandle>();
        const retiredClones: THREE.Texture[] = [];
        let changedMaterials = 0;

        for (const set of WORLD_TEXTURE_SETS) {
          const maps = loadedBySet.get(set.id);
          if (!maps || Object.keys(maps).length === 0) continue;
          for (const key of set.materialKeys) {
            const candidate = materialLibrary[key];
            if (!(candidate instanceof THREE.MeshStandardMaterial)) continue;
            const prevHandle = previousHandles.get(key);
            const existingBackup = originalBackups.get(key) ?? prevHandle?.backup;
            const handle = applyTextureSetToMaterial(candidate, key, set, maps, {
              existingBackup,
            });
            originalBackups.set(key, handle.backup);
            nextApplied.set(key, handle);
            if (handle.changed) changedMaterials += 1;
            if (prevHandle) {
              for (const oldClone of prevHandle.clonedTextures) {
                retiredClones.push(oldClone);
              }
              previousHandles.delete(key);
            }
          }
        }

        // Any material that had an external texture set previously but is no longer eligible
        // restores cleanly to its original procedural backup after all new sets are applied.
        for (const staleHandle of previousHandles.values()) {
          staleHandle.restore();
          changedMaterials += 1;
        }

        // Dispose retired clone objects ONLY if they are not still reused by the swapped handles.
        const activeClones = new Set<THREE.Texture>();
        for (const h of nextApplied.values()) {
          for (const c of h.clonedTextures) activeClones.add(c);
        }
        for (const oldClone of retiredClones) {
          if (!activeClones.has(oldClone)) {
            oldClone.dispose();
          }
        }

        appliedByKey.clear();
        for (const [k, v] of nextApplied) appliedByKey.set(k, v);
        retainedIds = nextRetainedSet;

        // Release old retained asset refs AFTER new refs are live.
        for (const oldId of previousRetained) {
          releaseAsset(oldId);
        }

        needsUpdateCount += changedMaterials;
        activeProfileId = nextProfile;
        activeSignature = nextSignature;
        lastSyncError = firstFailure;
        lastSyncDurationMs = Math.round((performance.now() - syncStartMs) * 10) / 10;
        if (changedMaterials > 0) {
          opts?.onApplied?.();
        }
      })();

      inFlightPromise = run;
      try {
        await run;
      } finally {
        if (inFlightPromise === run) {
          inFlightPromise = null;
          inFlightProfileId = null;
          inFlightSignature = null;
        }
      }
    };

    const getDiagnostics = (): TextureBindingDiagnostics => ({
      activeProfileId,
      activeSignature,
      inFlightProfileId,
      syncCount,
      skippedCount,
      deduplicatedCount,
      failedSyncCount,
      needsUpdateCount,
      bindingCount: appliedByKey.size,
      lastSyncDurationMs,
      lastSyncError,
    });

    return {
      syncForProfile,
      getDiagnostics,
      dispose: () => {
        if (bindingDisposed) return;
        bindingDisposed = true;
        epoch += 1;
        inFlightPromise = null;
        inFlightProfileId = null;
        inFlightSignature = null;
        clearApplied();
      },
    };
  };

  return {
    setProfile,
    getProfile: () => profileId,
    loadAsset,
    releaseAsset,
    bindTextureSets,
    preloadForRoute,
    preloadForDistrict,
    preloadPredictive,
    unloadDistrict,
    resolveTextureAssetForDistance,
    getSnapshot,
    dispose,
  };
}
