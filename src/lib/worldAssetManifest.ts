/**
 * Draftwork World — Authoritative Local Asset Manifest, Budgets & Provenance.
 *
 * Pure module (zero Three.js or DOM imports) consumed by:
 *  - Runtime loader/cache/streaming engine (`worldAssetPipeline.ts`)
 *  - Settings Assets Inspector UI (`AssetPipelineInspector.tsx`)
 *  - Automated disk/format/checksum validator (`scripts/validate-world-assets.mjs`)
 *  - Unit test suite (`worldAssetPipeline.test.ts`)
 *
 * Strict guarantees:
 *  - Zero runtime third-party HTTP/HTTPS asset URLs.
 *  - Every file-backed asset carries honest provenance, verified license evidence path,
 *    exact SHA-256 checksum, resolution/byte budgets, and an explicit procedural fallback.
 *  - First-party generated assets NEVER claim CC0 or public-domain waivers without a
 *    repository-root LICENSE file (see `docs/ASSET_LICENSING_POLICY.md`).
 */

import type { MasterplanDistrictId, QualityProfileId } from './nocturneMasterplan';
import { BAKED_LIGHTMAP_ASSET_IDS, BAKED_LIGHTMAP_PATHS } from './nocturneBakedLighting';
import checksumsRaw from './worldAssetChecksums.json' with { type: 'json' };

export type WorldAssetCategory =
  | 'landmark'
  | 'prop'
  | 'texture'
  | 'lightmap'
  | 'environment'
  | 'decoder'
  | 'procedural';

export type WorldAssetFormat =
  | 'glb'
  | 'gltf'
  | 'ktx2'
  | 'png'
  | 'webp'
  | 'jpg'
  | 'hdr'
  | 'wasm'
  | 'js'
  | 'procedural';

export type WorldAssetCompression =
  | 'none'
  | 'meshopt'
  | 'draco'
  | 'basis-uastc'
  | 'basis-etc1s'
  | 'lossless-png'
  | 'rgbe-float';

export type WorldAssetColorSpace = 'srgb' | 'linear' | 'none';

export type WorldAssetSourceKind =
  | 'local-generated'
  | 'local-vendored-npm'
  | 'procedural-in-repo';

export interface AssetProvenance {
  author: string;
  generator: string;
  source: WorldAssetSourceKind;
  license: string;
  licenseVerified: boolean;
  /** Verified on-disk file documenting license terms (mandatory for every asset). */
  evidencePath: string;
  verifiedAt: string;
  /** Exact SHA-256 hex digest for file-backed assets (null for pure in-memory/bundled entries). */
  sha256: string | null;
}

export interface WorldAssetBudget {
  maxFileBytes: number;
  maxTextureDim?: number;
  textureWidth?: number;
  textureHeight?: number;
  mipmaps?: boolean;
  maxAnisotropy?: number;
  /** Estimated uncompressed resident GPU memory in bytes (vertices + indices + mipmapped textures). */
  estimatedGpuBytes: number;
}

export interface WorldAssetCompressedVariant {
  localPath: string;
  compression: 'basis-uastc' | 'basis-etc1s';
  maxFileBytes: number;
  sha256: string | null;
}

export interface WorldLocalAssetSpec {
  id: string;
  name: string;
  category: WorldAssetCategory;
  /** Clear ownership boundary for disposal, eviction, and auditing. */
  owner: 'shared-world' | 'engine' | MasterplanDistrictId;
  format: WorldAssetFormat;
  compression: WorldAssetCompression;
  colorSpace: WorldAssetColorSpace;
  /** Strictly local `/assets/...` path or `procedural://...` identifier. */
  localPath: string;
  /** Optional verified local KTX2/Basis Universal companion used when supported by the GPU. */
  compressedVariant?: WorldAssetCompressedVariant;
  /** Key identifying the unconditional procedural fallback used on error or constrained devices. */
  proceduralFallback: string;
  /** If true, asset is only fetched when its route/district is entered or preloaded. */
  lazy: boolean;
  /** Minimum quality profile that loads this external file before falling back to procedural. */
  minProfile: QualityProfileId;
  /** Route prefixes that trigger route-based preloading for this asset. */
  preloadRoutes: readonly string[];
  /** District IDs that retain or preload this asset. */
  districtIds: readonly MasterplanDistrictId[];
  budget: WorldAssetBudget;
  provenance: AssetProvenance;
  notes: string;
}

export type WorldTextureMapSlot = 'albedo' | 'normal' | 'orm' | 'height' | 'emissive' | 'alpha';

export interface WorldTextureSetBinding {
  id: string;
  family: string;
  label: string;
  /** Active material keys on `NocturneMaterialLibrary` that consume this texture set. */
  materialKeys: readonly string[];
  maps: Partial<Record<WorldTextureMapSlot, string>>;
  /** Optional 128x128 constrained-tier override asset IDs (selected on `balanced`). */
  lowVariants?: Partial<Record<WorldTextureMapSlot, string>>;
  /** World meters represented by one UV tile for consistent texel density. */
  uvMetersPerTile: number;
  repeat: readonly [number, number];
  normalScale?: readonly [number, number];
  aoMapIntensity?: number;
  displacementScale?: number;
  emissiveIntensity?: number;
  /** Hero material key(s) permitted to bind height as vertex displacementMap. */
  displacementMaterialKeys?: readonly string[];
  /** Optional override for alphaMap cutout threshold. */
  alphaTest?: number;
}

export interface AssetTierBudget {
  id: QualityProfileId;
  label: string;
  maxTextureDim: number;
  maxAnisotropy: number;
  allowMipmaps: boolean;
  allowHdrEnvironment: boolean;
  allowExternalModels: boolean;
  allowExternalTextures: boolean;
  maxResidentModels: number;
  maxResidentTextures: number;
  maxGpuMemoryBytes: number;
  maxCpuMemoryBytes: number;
  maxConcurrentLoads: number;
  maxConcurrentDecodes: number;
}

export const ASSET_TIER_BUDGETS: Record<QualityProfileId, AssetTierBudget> = {
  ultra: {
    id: 'ultra',
    label: 'Ultra',
    maxTextureDim: 1024,
    maxAnisotropy: 8,
    allowMipmaps: true,
    allowHdrEnvironment: true,
    allowExternalModels: true,
    allowExternalTextures: true,
    maxResidentModels: 12,
    maxResidentTextures: 64,
    maxGpuMemoryBytes: 32 * 1024 * 1024,
    maxCpuMemoryBytes: 48 * 1024 * 1024,
    maxConcurrentLoads: 6,
    maxConcurrentDecodes: 4,
  },
  high: {
    id: 'high',
    label: 'High',
    maxTextureDim: 512,
    maxAnisotropy: 8,
    allowMipmaps: true,
    allowHdrEnvironment: true,
    allowExternalModels: true,
    allowExternalTextures: true,
    maxResidentModels: 8,
    maxResidentTextures: 56,
    maxGpuMemoryBytes: 28 * 1024 * 1024,
    maxCpuMemoryBytes: 40 * 1024 * 1024,
    maxConcurrentLoads: 6,
    maxConcurrentDecodes: 3,
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced',
    maxTextureDim: 512,
    maxAnisotropy: 4,
    allowMipmaps: true,
    allowHdrEnvironment: true,
    allowExternalModels: true,
    allowExternalTextures: true,
    maxResidentModels: 6,
    maxResidentTextures: 24,
    maxGpuMemoryBytes: 16 * 1024 * 1024,
    maxCpuMemoryBytes: 24 * 1024 * 1024,
    maxConcurrentLoads: 4,
    maxConcurrentDecodes: 2,
  },
  performance: {
    id: 'performance',
    label: 'Performance',
    maxTextureDim: 256,
    maxAnisotropy: 2,
    allowMipmaps: true,
    allowHdrEnvironment: false,
    allowExternalModels: true,
    allowExternalTextures: true,
    maxResidentModels: 3,
    maxResidentTextures: 8,
    maxGpuMemoryBytes: 8 * 1024 * 1024,
    maxCpuMemoryBytes: 12 * 1024 * 1024,
    maxConcurrentLoads: 2,
    maxConcurrentDecodes: 2,
  },
  mobile: {
    id: 'mobile',
    label: 'Mobile',
    maxTextureDim: 256,
    maxAnisotropy: 1,
    allowMipmaps: false,
    allowHdrEnvironment: false,
    allowExternalModels: false,
    allowExternalTextures: false,
    maxResidentModels: 0,
    maxResidentTextures: 0,
    maxGpuMemoryBytes: 4 * 1024 * 1024,
    maxCpuMemoryBytes: 8 * 1024 * 1024,
    maxConcurrentLoads: 2,
    maxConcurrentDecodes: 1,
  },
};

const CHECKSUMS = checksumsRaw as Record<string, { bytes: number; sha256: string }>;

function checksumOf(localPath: string): string | null {
  return CHECKSUMS[localPath]?.sha256 ?? null;
}

const FIRST_PARTY_LICENSE =
  'First-party project asset (all rights reserved; see docs/ASSET_LICENSING_POLICY.md)';
const FIRST_PARTY_EVIDENCE = 'docs/ASSET_LICENSING_POLICY.md';
const VERIFIED_DATE = '2026-12-31';

function makePbrTexSpec(opts: {
  id: string;
  name: string;
  localPath: string;
  colorSpace: 'srgb' | 'linear';
  size: number;
  minProfile: QualityProfileId;
  maxFileBytes: number;
  proceduralFallback: string;
  notes: string;
  maxAnisotropy?: number;
}): WorldLocalAssetSpec {
  const ktxPath = opts.localPath.replace(/\.png$/, '.ktx2');
  const ktxInfo = CHECKSUMS[ktxPath];
  return {
    id: opts.id,
    name: opts.name,
    category: 'texture',
    owner: 'shared-world',
    format: 'png',
    compression: 'lossless-png',
    colorSpace: opts.colorSpace,
    localPath: opts.localPath,
    ...(ktxInfo
      ? {
          compressedVariant: {
            localPath: ktxPath,
            compression: opts.colorSpace === 'linear' ? 'basis-uastc' : 'basis-etc1s',
            maxFileBytes: Math.max(64 * 1024, ktxInfo.bytes * 2),
            sha256: ktxInfo.sha256,
          },
        }
      : {}),
    proceduralFallback: opts.proceduralFallback,
    lazy: true,
    minProfile: opts.minProfile,
    preloadRoutes: ['/'],
    districtIds: ['central-nexus'],
    budget: {
      maxFileBytes: opts.maxFileBytes,
      maxTextureDim: opts.size,
      textureWidth: opts.size,
      textureHeight: opts.size,
      mipmaps: true,
      maxAnisotropy: opts.maxAnisotropy ?? (opts.colorSpace === 'srgb' ? 8 : 4),
      estimatedGpuBytes: Math.ceil((opts.size * opts.size * 4 * 4) / 3),
    },
    provenance: {
      author: 'Draftwork World',
      generator: 'scripts/generate-world-assets.mjs',
      source: 'local-generated',
      license: FIRST_PARTY_LICENSE,
      licenseVerified: true,
      evidencePath: FIRST_PARTY_EVIDENCE,
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf(opts.localPath),
    },
    notes: opts.notes,
  };
}

/**
 * Single authoritative registry of every local binary model, architectural texture,
 * HDR environment map, and offline compression decoder bundled with Draftwork World.
 */
export const WORLD_LOCAL_ASSETS: ReadonlyArray<WorldLocalAssetSpec> = [
  // ---- Main Landmarks (GLB 2.0) ----
  {
    id: 'model:landmark-nexus-waystone',
    name: 'Central Nexus Waystone Monument',
    category: 'landmark',
    owner: 'central-nexus',
    format: 'glb',
    compression: 'none',
    colorSpace: 'none',
    localPath: '/assets/models/nexus-waystone.glb',
    proceduralFallback: 'procedural:nexus-waystone-plinth',
    lazy: false,
    minProfile: 'performance',
    preloadRoutes: ['/', '/dashboard'],
    districtIds: ['central-nexus'],
    budget: {
      maxFileBytes: 128 * 1024,
      estimatedGpuBytes: 192 * 1024,
    },
    provenance: {
      author: 'Draftwork World',
      generator: 'scripts/generate-world-assets.mjs',
      source: 'local-generated',
      license: FIRST_PARTY_LICENSE,
      licenseVerified: true,
      evidencePath: FIRST_PARTY_EVIDENCE,
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf('/assets/models/nexus-waystone.glb'),
    },
    notes: 'Octagonal travertine & slate civic monument with bronze rings and beacon spire at Central Nexus plaza.',
  },
  {
    id: 'model:landmark-archive-monolith',
    name: 'Archive Knowledge Monolith',
    category: 'landmark',
    owner: 'archive',
    format: 'glb',
    compression: 'none',
    colorSpace: 'none',
    localPath: '/assets/models/archive-monolith.glb',
    proceduralFallback: 'procedural:archive-monolith-stele',
    lazy: true,
    minProfile: 'balanced',
    preloadRoutes: ['/library', '/archive', '/search'],
    districtIds: ['archive'],
    budget: {
      maxFileBytes: 96 * 1024,
      estimatedGpuBytes: 96 * 1024,
    },
    provenance: {
      author: 'Draftwork World',
      generator: 'scripts/generate-world-assets.mjs',
      source: 'local-generated',
      license: FIRST_PARTY_LICENSE,
      licenseVerified: true,
      evidencePath: FIRST_PARTY_EVIDENCE,
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf('/assets/models/archive-monolith.glb'),
    },
    notes: 'Walnut, limestone, and brass-framed archive stele with stepped crown.',
  },
  {
    id: 'model:landmark-observatory-orrery',
    name: 'Observatory Celestial Orrery',
    category: 'landmark',
    owner: 'observatory',
    format: 'glb',
    compression: 'none',
    colorSpace: 'none',
    localPath: '/assets/models/observatory-orrery.glb',
    proceduralFallback: 'procedural:observatory-orrery-armillary',
    lazy: true,
    minProfile: 'balanced',
    preloadRoutes: ['/analytics', '/observatory', '/insights'],
    districtIds: ['observatory'],
    budget: {
      maxFileBytes: 128 * 1024,
      estimatedGpuBytes: 180 * 1024,
    },
    provenance: {
      author: 'Draftwork World',
      generator: 'scripts/generate-world-assets.mjs',
      source: 'local-generated',
      license: FIRST_PARTY_LICENSE,
      licenseVerified: true,
      evidencePath: FIRST_PARTY_EVIDENCE,
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf('/assets/models/observatory-orrery.glb'),
    },
    notes: 'Three-ring brass and slate armillary instrument with glowing teal core.',
  },

  // ---- Reusable Room & Plaza Props (GLB 2.0) ----
  {
    id: 'model:prop-workstation-console',
    name: 'Workstation Terminal Desk',
    category: 'prop',
    owner: 'shared-world',
    format: 'glb',
    compression: 'none',
    colorSpace: 'none',
    localPath: '/assets/models/workstation-console.glb',
    proceduralFallback: 'procedural:room-desk-kit',
    lazy: true,
    minProfile: 'balanced',
    preloadRoutes: ['/projects', '/tasks', '/workspace'],
    districtIds: ['project-district', 'task-court', 'frontier'],
    budget: {
      maxFileBytes: 96 * 1024,
      estimatedGpuBytes: 96 * 1024,
    },
    provenance: {
      author: 'Draftwork World',
      generator: 'scripts/generate-world-assets.mjs',
      source: 'local-generated',
      license: FIRST_PARTY_LICENSE,
      licenseVerified: true,
      evidencePath: FIRST_PARTY_EVIDENCE,
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf('/assets/models/workstation-console.glb'),
    },
    notes: 'Human-scale warm oak and anodized slate desk with angled monitor and bronze rail.',
  },
  {
    id: 'model:prop-lounge-planter',
    name: 'Civic Ceramic Planter',
    category: 'prop',
    owner: 'shared-world',
    format: 'glb',
    compression: 'none',
    colorSpace: 'none',
    localPath: '/assets/models/lounge-planter.glb',
    proceduralFallback: 'procedural:room-planter-kit',
    lazy: true,
    minProfile: 'high',
    preloadRoutes: ['/community', '/commons', '/events'],
    districtIds: ['commons', 'the-academy', 'central-nexus'],
    budget: {
      maxFileBytes: 96 * 1024,
      estimatedGpuBytes: 112 * 1024,
    },
    provenance: {
      author: 'Draftwork World',
      generator: 'scripts/generate-world-assets.mjs',
      source: 'local-generated',
      license: FIRST_PARTY_LICENSE,
      licenseVerified: true,
      evidencePath: FIRST_PARTY_EVIDENCE,
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf('/assets/models/lounge-planter.glb'),
    },
    notes: 'Sculpted ceramic vessel with bronze collar and layered faceted foliage canopy.',
  },
  {
    id: 'model:prop-transit-kiosk',
    name: 'Transit Wayfinding Kiosk',
    category: 'prop',
    owner: 'shared-world',
    format: 'glb',
    compression: 'none',
    colorSpace: 'none',
    localPath: '/assets/models/transit-kiosk.glb',
    proceduralFallback: 'procedural:transit-station-sign',
    lazy: true,
    minProfile: 'balanced',
    preloadRoutes: ['/exchange', '/wallet', '/'],
    districtIds: ['central-nexus', 'exchange', 'project-district'],
    budget: {
      maxFileBytes: 96 * 1024,
      estimatedGpuBytes: 96 * 1024,
    },
    provenance: {
      author: 'Draftwork World',
      generator: 'scripts/generate-world-assets.mjs',
      source: 'local-generated',
      license: FIRST_PARTY_LICENSE,
      licenseVerified: true,
      evidencePath: FIRST_PARTY_EVIDENCE,
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf('/assets/models/transit-kiosk.glb'),
    },
    notes: 'Double-sided slate and brass wayfinding pylon with illuminated route strip.',
  },

  // ---- Seamless Architectural Textures (Power-of-2 PNG) ----
  {
    id: 'tex:stone-travertine',
    name: 'Coursed Travertine Stone (Albedo)',
    category: 'texture',
    owner: 'shared-world',
    format: 'png',
    compression: 'lossless-png',
    colorSpace: 'srgb',
    localPath: '/assets/textures/travertine-albedo.png',
    proceduralFallback: 'procedural:canvas-travertine',
    lazy: true,
    minProfile: 'balanced',
    preloadRoutes: ['/', '/community', '/academy'],
    districtIds: ['central-nexus', 'commons', 'the-academy'],
    budget: {
      maxFileBytes: 512 * 1024,
      maxTextureDim: 512,
      textureWidth: 512,
      textureHeight: 512,
      mipmaps: true,
      maxAnisotropy: 8,
      estimatedGpuBytes: Math.ceil((512 * 512 * 4 * 4) / 3),
    },
    provenance: {
      author: 'Draftwork World',
      generator: 'scripts/generate-world-assets.mjs',
      source: 'local-generated',
      license: FIRST_PARTY_LICENSE,
      licenseVerified: true,
      evidencePath: FIRST_PARTY_EVIDENCE,
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf('/assets/textures/travertine-albedo.png'),
    },
    notes: 'Seamless 512x512 sRGB warm travertine blockwork with subtle mineral pitting and veining.',
  },
  {
    id: 'tex:timber-warm-oak',
    name: 'Warm Architectural Oak (Albedo)',
    category: 'texture',
    owner: 'shared-world',
    format: 'png',
    compression: 'lossless-png',
    colorSpace: 'srgb',
    localPath: '/assets/textures/warm-oak-albedo.png',
    proceduralFallback: 'procedural:canvas-warm-timber',
    lazy: true,
    minProfile: 'balanced',
    preloadRoutes: ['/community', '/library', '/academy'],
    districtIds: ['commons', 'archive', 'the-academy'],
    budget: {
      maxFileBytes: 512 * 1024,
      maxTextureDim: 512,
      textureWidth: 512,
      textureHeight: 512,
      mipmaps: true,
      maxAnisotropy: 8,
      estimatedGpuBytes: Math.ceil((512 * 512 * 4 * 4) / 3),
    },
    provenance: {
      author: 'Draftwork World',
      generator: 'scripts/generate-world-assets.mjs',
      source: 'local-generated',
      license: FIRST_PARTY_LICENSE,
      licenseVerified: true,
      evidencePath: FIRST_PARTY_EVIDENCE,
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf('/assets/textures/warm-oak-albedo.png'),
    },
    notes: 'Seamless 512x512 sRGB horizontal oak plank grain for interior desks, walls, and baffles.',
  },
  {
    id: 'tex:concrete-architectural',
    name: 'Board-Formed Concrete (Albedo)',
    category: 'texture',
    owner: 'shared-world',
    format: 'png',
    compression: 'lossless-png',
    colorSpace: 'srgb',
    localPath: '/assets/textures/architectural-concrete-albedo.png',
    proceduralFallback: 'procedural:canvas-concrete',
    lazy: true,
    minProfile: 'balanced',
    preloadRoutes: ['/projects', '/tasks', '/frontier'],
    districtIds: ['project-district', 'task-court', 'frontier'],
    budget: {
      maxFileBytes: 256 * 1024,
      maxTextureDim: 256,
      textureWidth: 256,
      textureHeight: 256,
      mipmaps: true,
      maxAnisotropy: 4,
      estimatedGpuBytes: Math.ceil((256 * 256 * 4 * 4) / 3),
    },
    provenance: {
      author: 'Draftwork World',
      generator: 'scripts/generate-world-assets.mjs',
      source: 'local-generated',
      license: FIRST_PARTY_LICENSE,
      licenseVerified: true,
      evidencePath: FIRST_PARTY_EVIDENCE,
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf('/assets/textures/architectural-concrete-albedo.png'),
    },
    notes: 'Seamless 256x256 sRGB architectural concrete panels with subtle form-tie recesses.',
  },
  {
    id: 'tex:plaza-terrazzo',
    name: 'Civic Plaza Terrazzo Paving (Albedo)',
    category: 'texture',
    owner: 'central-nexus',
    format: 'png',
    compression: 'lossless-png',
    colorSpace: 'srgb',
    localPath: '/assets/textures/plaza-terrazzo-albedo.png',
    proceduralFallback: 'procedural:canvas-sidewalk-stone',
    lazy: true,
    minProfile: 'high',
    preloadRoutes: ['/', '/dashboard'],
    districtIds: ['central-nexus', 'exchange'],
    budget: {
      maxFileBytes: 512 * 1024,
      maxTextureDim: 512,
      textureWidth: 512,
      textureHeight: 512,
      mipmaps: true,
      maxAnisotropy: 8,
      estimatedGpuBytes: Math.ceil((512 * 512 * 4 * 4) / 3),
    },
    provenance: {
      author: 'Draftwork World',
      generator: 'scripts/generate-world-assets.mjs',
      source: 'local-generated',
      license: FIRST_PARTY_LICENSE,
      licenseVerified: true,
      evidencePath: FIRST_PARTY_EVIDENCE,
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf('/assets/textures/plaza-terrazzo-albedo.png'),
    },
    notes: 'Seamless 512x512 sRGB honed terrazzo courtyard paving tiles with warm mineral aggregate.',
  },
  {
    id: 'tex:stone-normal',
    name: 'Ashlar Stone Tangent Normal Map',
    category: 'texture',
    owner: 'shared-world',
    format: 'png',
    compression: 'lossless-png',
    colorSpace: 'linear',
    localPath: '/assets/textures/stone-normal.png',
    proceduralFallback: 'procedural:sobel-normal',
    lazy: true,
    minProfile: 'high',
    preloadRoutes: ['/', '/projects', '/archive'],
    districtIds: ['central-nexus', 'project-district', 'archive'],
    budget: {
      maxFileBytes: 256 * 1024,
      maxTextureDim: 256,
      textureWidth: 256,
      textureHeight: 256,
      mipmaps: true,
      maxAnisotropy: 4,
      estimatedGpuBytes: Math.ceil((256 * 256 * 4 * 4) / 3),
    },
    provenance: {
      author: 'Draftwork World',
      generator: 'scripts/generate-world-assets.mjs',
      source: 'local-generated',
      license: FIRST_PARTY_LICENSE,
      licenseVerified: true,
      evidencePath: FIRST_PARTY_EVIDENCE,
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf('/assets/textures/stone-normal.png'),
    },
    notes: 'Seamless 256x256 linear Sobel tangent-space normal map matching architectural stone courses.',
  },
  {
    id: 'tex:stone-travertine-orm',
    name: 'Coursed Travertine Packed ORM (R=AO G=Rough B=Metal)',
    category: 'texture',
    owner: 'shared-world',
    format: 'png',
    compression: 'lossless-png',
    colorSpace: 'linear',
    localPath: '/assets/textures/travertine-orm.png',
    proceduralFallback: 'procedural:canvas-stone-orm',
    lazy: true,
    minProfile: 'high',
    preloadRoutes: ['/', '/community', '/academy'],
    districtIds: ['central-nexus', 'commons', 'the-academy'],
    budget: {
      maxFileBytes: 256 * 1024,
      maxTextureDim: 256,
      textureWidth: 256,
      textureHeight: 256,
      mipmaps: true,
      maxAnisotropy: 4,
      estimatedGpuBytes: Math.ceil((256 * 256 * 4 * 4) / 3),
    },
    provenance: {
      author: 'Draftwork World',
      generator: 'scripts/generate-world-assets.mjs',
      source: 'local-generated',
      license: FIRST_PARTY_LICENSE,
      licenseVerified: true,
      evidencePath: FIRST_PARTY_EVIDENCE,
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf('/assets/textures/travertine-orm.png'),
    },
    notes: 'Seamless 256x256 linear glTF-packed ORM map for coursed travertine (R=AO, G=roughness, B=0 dielectric).',
  },
  {
    id: 'tex:concrete-architectural-orm',
    name: 'Board-Formed Concrete Packed ORM (R=AO G=Rough B=Metal)',
    category: 'texture',
    owner: 'shared-world',
    format: 'png',
    compression: 'lossless-png',
    colorSpace: 'linear',
    localPath: '/assets/textures/architectural-concrete-orm.png',
    proceduralFallback: 'procedural:canvas-stone-orm',
    lazy: true,
    minProfile: 'high',
    preloadRoutes: ['/projects', '/tasks', '/frontier'],
    districtIds: ['project-district', 'task-court', 'frontier'],
    budget: {
      maxFileBytes: 256 * 1024,
      maxTextureDim: 256,
      textureWidth: 256,
      textureHeight: 256,
      mipmaps: true,
      maxAnisotropy: 4,
      estimatedGpuBytes: Math.ceil((256 * 256 * 4 * 4) / 3),
    },
    provenance: {
      author: 'Draftwork World',
      generator: 'scripts/generate-world-assets.mjs',
      source: 'local-generated',
      license: FIRST_PARTY_LICENSE,
      licenseVerified: true,
      evidencePath: FIRST_PARTY_EVIDENCE,
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf('/assets/textures/architectural-concrete-orm.png'),
    },
    notes: 'Seamless 256x256 linear glTF-packed ORM map for architectural concrete with form-tie AO cavities.',
  },
  {
    id: 'tex:timber-warm-oak-normal',
    name: 'Warm Architectural Oak Tangent Normal Map',
    category: 'texture',
    owner: 'shared-world',
    format: 'png',
    compression: 'lossless-png',
    colorSpace: 'linear',
    localPath: '/assets/textures/warm-oak-normal.png',
    proceduralFallback: 'procedural:canvas-timber-normal',
    lazy: true,
    minProfile: 'high',
    preloadRoutes: ['/community', '/library', '/academy'],
    districtIds: ['commons', 'archive', 'the-academy'],
    budget: {
      maxFileBytes: 256 * 1024,
      maxTextureDim: 256,
      textureWidth: 256,
      textureHeight: 256,
      mipmaps: true,
      maxAnisotropy: 4,
      estimatedGpuBytes: Math.ceil((256 * 256 * 4 * 4) / 3),
    },
    provenance: {
      author: 'Draftwork World',
      generator: 'scripts/generate-world-assets.mjs',
      source: 'local-generated',
      license: FIRST_PARTY_LICENSE,
      licenseVerified: true,
      evidencePath: FIRST_PARTY_EVIDENCE,
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf('/assets/textures/warm-oak-normal.png'),
    },
    notes: 'Seamless 256x256 linear tangent-space wood-grain and plank seam normal map.',
  },
  {
    id: 'tex:timber-warm-oak-orm',
    name: 'Warm Architectural Oak Packed ORM (R=AO G=Rough B=Metal)',
    category: 'texture',
    owner: 'shared-world',
    format: 'png',
    compression: 'lossless-png',
    colorSpace: 'linear',
    localPath: '/assets/textures/warm-oak-orm.png',
    proceduralFallback: 'procedural:canvas-timber-orm',
    lazy: true,
    minProfile: 'high',
    preloadRoutes: ['/community', '/library', '/academy'],
    districtIds: ['commons', 'archive', 'the-academy'],
    budget: {
      maxFileBytes: 256 * 1024,
      maxTextureDim: 256,
      textureWidth: 256,
      textureHeight: 256,
      mipmaps: true,
      maxAnisotropy: 4,
      estimatedGpuBytes: Math.ceil((256 * 256 * 4 * 4) / 3),
    },
    provenance: {
      author: 'Draftwork World',
      generator: 'scripts/generate-world-assets.mjs',
      source: 'local-generated',
      license: FIRST_PARTY_LICENSE,
      licenseVerified: true,
      evidencePath: FIRST_PARTY_EVIDENCE,
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf('/assets/textures/warm-oak-orm.png'),
    },
    notes: 'Seamless 256x256 linear glTF-packed ORM map for satin architectural oak timber.',
  },
  {
    id: 'tex:metal-brushed-normal',
    name: 'Brushed Alloy Tangent Normal Map',
    category: 'texture',
    owner: 'shared-world',
    format: 'png',
    compression: 'lossless-png',
    colorSpace: 'linear',
    localPath: '/assets/textures/brushed-metal-normal.png',
    proceduralFallback: 'procedural:canvas-metal-normal',
    lazy: true,
    minProfile: 'high',
    preloadRoutes: ['/', '/projects', '/exchange'],
    districtIds: ['central-nexus', 'project-district', 'exchange'],
    budget: {
      maxFileBytes: 256 * 1024,
      maxTextureDim: 256,
      textureWidth: 256,
      textureHeight: 256,
      mipmaps: true,
      maxAnisotropy: 4,
      estimatedGpuBytes: Math.ceil((256 * 256 * 4 * 4) / 3),
    },
    provenance: {
      author: 'Draftwork World',
      generator: 'scripts/generate-world-assets.mjs',
      source: 'local-generated',
      license: FIRST_PARTY_LICENSE,
      licenseVerified: true,
      evidencePath: FIRST_PARTY_EVIDENCE,
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf('/assets/textures/brushed-metal-normal.png'),
    },
    notes: 'Seamless 256x256 linear horizontal brushed-alloy tangent-space normal map.',
  },
  {
    id: 'tex:metal-brushed-orm',
    name: 'Brushed Alloy Packed ORM (R=AO G=Rough B=Metal)',
    category: 'texture',
    owner: 'shared-world',
    format: 'png',
    compression: 'lossless-png',
    colorSpace: 'linear',
    localPath: '/assets/textures/brushed-metal-orm.png',
    proceduralFallback: 'procedural:canvas-metal-orm',
    lazy: true,
    minProfile: 'high',
    preloadRoutes: ['/', '/projects', '/exchange'],
    districtIds: ['central-nexus', 'project-district', 'exchange'],
    budget: {
      maxFileBytes: 256 * 1024,
      maxTextureDim: 256,
      textureWidth: 256,
      textureHeight: 256,
      mipmaps: true,
      maxAnisotropy: 4,
      estimatedGpuBytes: Math.ceil((256 * 256 * 4 * 4) / 3),
    },
    provenance: {
      author: 'Draftwork World',
      generator: 'scripts/generate-world-assets.mjs',
      source: 'local-generated',
      license: FIRST_PARTY_LICENSE,
      licenseVerified: true,
      evidencePath: FIRST_PARTY_EVIDENCE,
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf('/assets/textures/brushed-metal-orm.png'),
    },
    notes: 'Seamless 256x256 linear glTF-packed ORM map for brushed architectural steel/titanium.',
  },
  {
    id: 'tex:road-asphalt-albedo',
    name: 'Urban Asphalt Tarmac (Albedo)',
    category: 'texture',
    owner: 'shared-world',
    format: 'png',
    compression: 'lossless-png',
    colorSpace: 'srgb',
    localPath: '/assets/textures/asphalt-albedo.png',
    proceduralFallback: 'procedural:canvas-asphalt',
    lazy: true,
    minProfile: 'balanced',
    preloadRoutes: ['/', '/dashboard'],
    districtIds: ['central-nexus', 'exchange', 'frontier'],
    budget: {
      maxFileBytes: 256 * 1024,
      maxTextureDim: 256,
      textureWidth: 256,
      textureHeight: 256,
      mipmaps: true,
      maxAnisotropy: 8,
      estimatedGpuBytes: Math.ceil((256 * 256 * 4 * 4) / 3),
    },
    provenance: {
      author: 'Draftwork World',
      generator: 'scripts/generate-world-assets.mjs',
      source: 'local-generated',
      license: FIRST_PARTY_LICENSE,
      licenseVerified: true,
      evidencePath: FIRST_PARTY_EVIDENCE,
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf('/assets/textures/asphalt-albedo.png'),
    },
    notes: 'Seamless 256x256 sRGB fine aggregate tarmac with tire-track wear and hairline cracks.',
  },
  {
    id: 'tex:road-asphalt-normal',
    name: 'Urban Asphalt Tangent Normal Map',
    category: 'texture',
    owner: 'shared-world',
    format: 'png',
    compression: 'lossless-png',
    colorSpace: 'linear',
    localPath: '/assets/textures/asphalt-normal.png',
    proceduralFallback: 'procedural:canvas-asphalt-normal',
    lazy: true,
    minProfile: 'high',
    preloadRoutes: ['/', '/dashboard'],
    districtIds: ['central-nexus', 'exchange', 'frontier'],
    budget: {
      maxFileBytes: 256 * 1024,
      maxTextureDim: 256,
      textureWidth: 256,
      textureHeight: 256,
      mipmaps: true,
      maxAnisotropy: 8,
      estimatedGpuBytes: Math.ceil((256 * 256 * 4 * 4) / 3),
    },
    provenance: {
      author: 'Draftwork World',
      generator: 'scripts/generate-world-assets.mjs',
      source: 'local-generated',
      license: FIRST_PARTY_LICENSE,
      licenseVerified: true,
      evidencePath: FIRST_PARTY_EVIDENCE,
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf('/assets/textures/asphalt-normal.png'),
    },
    notes: 'Seamless 256x256 linear tangent-space aggregate tarmac normal map.',
  },
  {
    id: 'tex:road-asphalt-orm',
    name: 'Urban Asphalt Packed ORM (R=AO G=Rough B=Metal)',
    category: 'texture',
    owner: 'shared-world',
    format: 'png',
    compression: 'lossless-png',
    colorSpace: 'linear',
    localPath: '/assets/textures/asphalt-orm.png',
    proceduralFallback: 'procedural:canvas-asphalt-orm',
    lazy: true,
    minProfile: 'high',
    preloadRoutes: ['/', '/dashboard'],
    districtIds: ['central-nexus', 'exchange', 'frontier'],
    budget: {
      maxFileBytes: 256 * 1024,
      maxTextureDim: 256,
      textureWidth: 256,
      textureHeight: 256,
      mipmaps: true,
      maxAnisotropy: 8,
      estimatedGpuBytes: Math.ceil((256 * 256 * 4 * 4) / 3),
    },
    provenance: {
      author: 'Draftwork World',
      generator: 'scripts/generate-world-assets.mjs',
      source: 'local-generated',
      license: FIRST_PARTY_LICENSE,
      licenseVerified: true,
      evidencePath: FIRST_PARTY_EVIDENCE,
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf('/assets/textures/asphalt-orm.png'),
    },
    notes: 'Seamless 256x256 linear glTF-packed ORM map for matte tarmac with smooth tire-track variation.',
  },
  {
    id: 'tex:metal-perforated-alpha',
    name: 'Perforated Architectural Grille Alpha Mask',
    category: 'texture',
    owner: 'shared-world',
    format: 'png',
    compression: 'lossless-png',
    colorSpace: 'linear',
    localPath: '/assets/textures/perforated-grille-alpha.png',
    proceduralFallback: 'procedural:canvas-perforated-alpha',
    lazy: true,
    minProfile: 'high',
    preloadRoutes: ['/projects', '/frontier', '/exchange'],
    districtIds: ['project-district', 'frontier', 'exchange'],
    budget: {
      maxFileBytes: 64 * 1024,
      maxTextureDim: 256,
      textureWidth: 256,
      textureHeight: 256,
      mipmaps: true,
      maxAnisotropy: 4,
      estimatedGpuBytes: Math.ceil((256 * 256 * 4 * 4) / 3),
    },
    provenance: {
      author: 'Draftwork World',
      generator: 'scripts/generate-world-assets.mjs',
      source: 'local-generated',
      license: FIRST_PARTY_LICENSE,
      licenseVerified: true,
      evidencePath: FIRST_PARTY_EVIDENCE,
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf('/assets/textures/perforated-grille-alpha.png'),
    },
    notes: 'Seamless 256x256 linear staggered circular perforation alpha-cutout mask for metallic grilles and facades.',
  },

  // ---- Local Radiance RGBE HDR Environment ----
  {
    id: 'env:draftwork-twilight',
    name: 'Draftwork Architectural Skylight HDRI',
    category: 'environment',
    owner: 'shared-world',
    format: 'hdr',
    compression: 'rgbe-float',
    colorSpace: 'linear',
    localPath: '/assets/env/draftwork-twilight.hdr',
    proceduralFallback: 'procedural:three-room-environment',
    lazy: false,
    minProfile: 'balanced',
    preloadRoutes: ['/'],
    districtIds: ['central-nexus'],
    budget: {
      maxFileBytes: 128 * 1024,
      maxTextureDim: 128,
      textureWidth: 128,
      textureHeight: 64,
      mipmaps: false,
      estimatedGpuBytes: 128 * 64 * 8 + 256 * 256 * 6 * 4, // source RGBE/half + PMREM cube estimate
    },
    provenance: {
      author: 'Draftwork World',
      generator: 'scripts/generate-world-assets.mjs',
      source: 'local-generated',
      license: FIRST_PARTY_LICENSE,
      licenseVerified: true,
      evidencePath: FIRST_PARTY_EVIDENCE,
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf('/assets/env/draftwork-twilight.hdr'),
    },
    notes: 'Compact 128x64 Radiance RGBE equirectangular skylight environment compiled locally via PMREMGenerator.',
  },

  // ---- Local Offline Decoders (zero CDN fetches) ----
  {
    id: 'decoder:meshopt-bundled',
    name: 'Meshopt Geometry Decoder (bundled module)',
    category: 'decoder',
    owner: 'engine',
    format: 'js',
    compression: 'meshopt',
    colorSpace: 'none',
    localPath: 'procedural://three-meshopt-decoder-module',
    proceduralFallback: 'procedural:uncompressed-glb',
    lazy: false,
    minProfile: 'mobile',
    preloadRoutes: [],
    districtIds: [],
    budget: {
      maxFileBytes: 64 * 1024,
      estimatedGpuBytes: 0,
    },
    provenance: {
      author: 'Arseny Kapoulkine / Three.js authors',
      generator: 'three/examples/jsm/libs/meshopt_decoder.module.js',
      source: 'local-vendored-npm',
      license: 'MIT',
      licenseVerified: true,
      evidencePath: 'node_modules/three/LICENSE',
      verifiedAt: VERIFIED_DATE,
      sha256: null,
    },
    notes: 'Self-contained inline WASM Meshopt decoder statically imported from the local three npm package.',
  },
  {
    id: 'decoder:draco-wasm',
    name: 'Draco Geometry Decoder WASM',
    category: 'decoder',
    owner: 'engine',
    format: 'wasm',
    compression: 'draco',
    colorSpace: 'none',
    localPath: '/assets/decoders/draco/draco_decoder.wasm',
    proceduralFallback: 'procedural:uncompressed-glb',
    lazy: true,
    minProfile: 'mobile',
    preloadRoutes: [],
    districtIds: [],
    budget: {
      maxFileBytes: 512 * 1024,
      estimatedGpuBytes: 0,
    },
    provenance: {
      author: 'Google Draco / Three.js authors',
      generator: 'node_modules/three/examples/jsm/libs/draco/draco_decoder.wasm',
      source: 'local-vendored-npm',
      license: 'Apache-2.0',
      licenseVerified: true,
      evidencePath: 'node_modules/three/examples/jsm/libs/draco/README.md',
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf('/assets/decoders/draco/draco_decoder.wasm'),
    },
    notes: 'Local offline Draco WASM binary for DRACOLoader (zero external CDN requests).',
  },
  {
    id: 'decoder:draco-wrapper',
    name: 'Draco WASM JS Wrapper',
    category: 'decoder',
    owner: 'engine',
    format: 'js',
    compression: 'draco',
    colorSpace: 'none',
    localPath: '/assets/decoders/draco/draco_wasm_wrapper.js',
    proceduralFallback: 'procedural:uncompressed-glb',
    lazy: true,
    minProfile: 'mobile',
    preloadRoutes: [],
    districtIds: [],
    budget: {
      maxFileBytes: 128 * 1024,
      estimatedGpuBytes: 0,
    },
    provenance: {
      author: 'Google Draco / Three.js authors',
      generator: 'node_modules/three/examples/jsm/libs/draco/draco_wasm_wrapper.js',
      source: 'local-vendored-npm',
      license: 'Apache-2.0',
      licenseVerified: true,
      evidencePath: 'node_modules/three/examples/jsm/libs/draco/README.md',
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf('/assets/decoders/draco/draco_wasm_wrapper.js'),
    },
    notes: 'Local JS loader shim paired with draco_decoder.wasm.',
  },
  {
    id: 'decoder:basis-wasm',
    name: 'Basis Universal / KTX2 Transcoder WASM',
    category: 'decoder',
    owner: 'engine',
    format: 'wasm',
    compression: 'basis-uastc',
    colorSpace: 'none',
    localPath: '/assets/decoders/basis/basis_transcoder.wasm',
    proceduralFallback: 'procedural:png-texture-fallback',
    lazy: true,
    minProfile: 'mobile',
    preloadRoutes: [],
    districtIds: [],
    budget: {
      maxFileBytes: 768 * 1024,
      estimatedGpuBytes: 0,
    },
    provenance: {
      author: 'Binomial LLC / Three.js authors',
      generator: 'node_modules/three/examples/jsm/libs/basis/basis_transcoder.wasm',
      source: 'local-vendored-npm',
      license: 'Apache-2.0',
      licenseVerified: true,
      evidencePath: 'node_modules/three/examples/jsm/libs/basis/README.md',
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf('/assets/decoders/basis/basis_transcoder.wasm'),
    },
    notes: 'Local offline Basis Universal transcoder enabling KTX2 compressed textures without CDN calls.',
  },
  {
    id: 'decoder:basis-wrapper',
    name: 'Basis Universal / KTX2 JS Wrapper',
    category: 'decoder',
    owner: 'engine',
    format: 'js',
    compression: 'basis-uastc',
    colorSpace: 'none',
    localPath: '/assets/decoders/basis/basis_transcoder.js',
    proceduralFallback: 'procedural:png-texture-fallback',
    lazy: true,
    minProfile: 'mobile',
    preloadRoutes: [],
    districtIds: [],
    budget: {
      maxFileBytes: 128 * 1024,
      estimatedGpuBytes: 0,
    },
    provenance: {
      author: 'Binomial LLC / Three.js authors',
      generator: 'node_modules/three/examples/jsm/libs/basis/basis_transcoder.js',
      source: 'local-vendored-npm',
      license: 'Apache-2.0',
      licenseVerified: true,
      evidencePath: 'node_modules/three/examples/jsm/libs/basis/README.md',
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf('/assets/decoders/basis/basis_transcoder.js'),
    },
    notes: 'Local JS loader shim paired with basis_transcoder.wasm.',
  },
  // ---- 14-Family Seamless PBR Texture Sets (256x256 base + 128x128 constrained variants) ----
  makePbrTexSpec({
    id: 'tex:structural-concrete-height',
    name: 'Structural Concrete Height / Displacement Map',
    localPath: '/assets/textures/structural-concrete-height.png',
    colorSpace: 'linear',
    size: 256,
    minProfile: 'high',
    maxFileBytes: 128 * 1024,
    proceduralFallback: 'procedural:stone-height',
    notes: 'Board-formed tie-rod & seam heightfield bound to hero architecturalStoneDetail displacementMap.',
  }),
  makePbrTexSpec({
    id: 'tex:brushed-aluminium-albedo',
    name: 'Brushed Aluminium Albedo',
    localPath: '/assets/textures/brushed-aluminium-albedo.png',
    colorSpace: 'srgb',
    size: 256,
    minProfile: 'balanced',
    maxFileBytes: 128 * 1024,
    proceduralFallback: 'procedural:brushed-aluminium',
    notes: 'Seamless directional anodized aluminium base color paired with brushed-metal normal & packed ORM.',
  }),
  // 1. Titanium
  makePbrTexSpec({
    id: 'tex:titanium-albedo',
    name: 'Aerospace Titanium Albedo',
    localPath: '/assets/textures/titanium-albedo.png',
    colorSpace: 'srgb',
    size: 256,
    minProfile: 'high',
    maxFileBytes: 128 * 1024,
    proceduralFallback: 'procedural:titanium',
    notes: 'Seamless unlit cool-silver machined titanium grain with subtle panel seams.',
  }),
  makePbrTexSpec({
    id: 'tex:titanium-normal',
    name: 'Aerospace Titanium Normal Map',
    localPath: '/assets/textures/titanium-normal.png',
    colorSpace: 'linear',
    size: 256,
    minProfile: 'high',
    maxFileBytes: 256 * 1024,
    proceduralFallback: 'procedural:metal-normal',
    notes: 'Tangent-space micro-machined brushing & recessed seam bevels (linear).',
  }),
  makePbrTexSpec({
    id: 'tex:titanium-orm',
    name: 'Aerospace Titanium Packed ORM',
    localPath: '/assets/textures/titanium-orm.png',
    colorSpace: 'linear',
    size: 256,
    minProfile: 'high',
    maxFileBytes: 128 * 1024,
    proceduralFallback: 'procedural:metal-orm',
    notes: 'Packed glTF ORM (R=AO, G=Roughness, B=Metalness) for titanium.',
  }),
  // 3. Gunmetal
  makePbrTexSpec({
    id: 'tex:gunmetal-albedo',
    name: 'Forged Gunmetal Albedo',
    localPath: '/assets/textures/gunmetal-albedo.png',
    colorSpace: 'srgb',
    size: 256,
    minProfile: 'high',
    maxFileBytes: 128 * 1024,
    proceduralFallback: 'procedural:gunmetal',
    notes: 'Seamless forged slate-steel micro-grain with recessed plate seams.',
  }),
  makePbrTexSpec({
    id: 'tex:gunmetal-normal',
    name: 'Forged Gunmetal Normal Map',
    localPath: '/assets/textures/gunmetal-normal.png',
    colorSpace: 'linear',
    size: 256,
    minProfile: 'high',
    maxFileBytes: 256 * 1024,
    proceduralFallback: 'procedural:metal-normal',
    notes: 'Tangent-space chamfered plate relief & micro-pitting (linear).',
  }),
  makePbrTexSpec({
    id: 'tex:gunmetal-orm',
    name: 'Forged Gunmetal Packed ORM',
    localPath: '/assets/textures/gunmetal-orm.png',
    colorSpace: 'linear',
    size: 256,
    minProfile: 'high',
    maxFileBytes: 128 * 1024,
    proceduralFallback: 'procedural:metal-orm',
    notes: 'Packed glTF ORM (R=AO, G=Roughness, B=Metalness) for gunmetal.',
  }),
  // 4. Carbon composite
  makePbrTexSpec({
    id: 'tex:carbon-composite-albedo',
    name: 'Carbon Composite 2x2 Twill Albedo',
    localPath: '/assets/textures/carbon-composite-albedo.png',
    colorSpace: 'srgb',
    size: 256,
    minProfile: 'high',
    maxFileBytes: 128 * 1024,
    proceduralFallback: 'procedural:carbon-composite',
    notes: 'Seamless 2x2 diagonal carbon twill weave base color.',
  }),
  makePbrTexSpec({
    id: 'tex:carbon-composite-normal',
    name: 'Carbon Composite Normal Map',
    localPath: '/assets/textures/carbon-composite-normal.png',
    colorSpace: 'linear',
    size: 256,
    minProfile: 'high',
    maxFileBytes: 128 * 1024,
    proceduralFallback: 'procedural:carbon-normal',
    notes: 'Tangent-space alternating woven tow curvature relief (linear).',
  }),
  makePbrTexSpec({
    id: 'tex:carbon-composite-orm',
    name: 'Carbon Composite Packed ORM',
    localPath: '/assets/textures/carbon-composite-orm.png',
    colorSpace: 'linear',
    size: 256,
    minProfile: 'high',
    maxFileBytes: 128 * 1024,
    proceduralFallback: 'procedural:carbon-orm',
    notes: 'Packed glTF ORM (R=AO, G=Roughness, B=Metalness) for carbon composite.',
  }),
  // 6. Ceramic cladding
  makePbrTexSpec({
    id: 'tex:ceramic-cladding-albedo',
    name: 'Ceramic Rainscreen Cladding Albedo',
    localPath: '/assets/textures/ceramic-cladding-albedo.png',
    colorSpace: 'srgb',
    size: 256,
    minProfile: 'high',
    maxFileBytes: 128 * 1024,
    proceduralFallback: 'procedural:ceramic-cladding',
    notes: 'Seamless staggered porcelain rainscreen panels with clean mortar seams.',
  }),
  makePbrTexSpec({
    id: 'tex:ceramic-cladding-normal',
    name: 'Ceramic Rainscreen Normal Map',
    localPath: '/assets/textures/ceramic-cladding-normal.png',
    colorSpace: 'linear',
    size: 256,
    minProfile: 'high',
    maxFileBytes: 128 * 1024,
    proceduralFallback: 'procedural:ceramic-normal',
    notes: 'Tangent-space chamfered ceramic panel bevels & glaze undulation (linear).',
  }),
  makePbrTexSpec({
    id: 'tex:ceramic-cladding-orm',
    name: 'Ceramic Rainscreen Packed ORM',
    localPath: '/assets/textures/ceramic-cladding-orm.png',
    colorSpace: 'linear',
    size: 256,
    minProfile: 'high',
    maxFileBytes: 128 * 1024,
    proceduralFallback: 'procedural:ceramic-orm',
    notes: 'Packed glTF ORM (R=AO, G=Roughness, B=Metalness=0) for dielectric ceramic.',
  }),
  // 7. Futuristic architectural panels
  makePbrTexSpec({
    id: 'tex:architectural-panel-albedo',
    name: 'Futuristic Architectural Panel Albedo',
    localPath: '/assets/textures/architectural-panel-albedo.png',
    colorSpace: 'srgb',
    size: 256,
    minProfile: 'balanced',
    maxFileBytes: 128 * 1024,
    proceduralFallback: 'procedural:architectural-panel',
    notes: 'Seamless modular facade cassette with technical service channels.',
  }),
  makePbrTexSpec({
    id: 'tex:architectural-panel-normal',
    name: 'Futuristic Architectural Panel Normal Map',
    localPath: '/assets/textures/architectural-panel-normal.png',
    colorSpace: 'linear',
    size: 256,
    minProfile: 'balanced',
    maxFileBytes: 256 * 1024,
    proceduralFallback: 'procedural:architectural-panel-normal',
    notes: 'Tangent-space cassette bevels, fastener dimples & horizontal louver relief (linear).',
  }),
  makePbrTexSpec({
    id: 'tex:architectural-panel-orm',
    name: 'Futuristic Architectural Panel Packed ORM',
    localPath: '/assets/textures/architectural-panel-orm.png',
    colorSpace: 'linear',
    size: 256,
    minProfile: 'balanced',
    maxFileBytes: 128 * 1024,
    proceduralFallback: 'procedural:architectural-panel-orm',
    notes: 'Packed glTF ORM (R=AO, G=Roughness, B=Metalness) for facade panels.',
  }),
  makePbrTexSpec({
    id: 'tex:architectural-panel-emissive',
    name: 'Futuristic Architectural Panel Emissive Mask',
    localPath: '/assets/textures/architectural-panel-emissive.png',
    colorSpace: 'srgb',
    size: 256,
    minProfile: 'balanced',
    maxFileBytes: 64 * 1024,
    proceduralFallback: 'procedural:architectural-panel-emissive',
    notes: 'Restrained cool-cyan architectural seam pin-lights (sRGB).',
  }),
  // 8. Smart glass
  makePbrTexSpec({
    id: 'tex:smart-glass-albedo',
    name: 'Electrochromic Smart Glass Albedo',
    localPath: '/assets/textures/smart-glass-albedo.png',
    colorSpace: 'srgb',
    size: 256,
    minProfile: 'high',
    maxFileBytes: 128 * 1024,
    proceduralFallback: 'procedural:smart-glass',
    notes: 'Seamless tinted electrochromic glazing grid with mullions.',
  }),
  makePbrTexSpec({
    id: 'tex:smart-glass-normal',
    name: 'Electrochromic Smart Glass Normal Map',
    localPath: '/assets/textures/smart-glass-normal.png',
    colorSpace: 'linear',
    size: 256,
    minProfile: 'high',
    maxFileBytes: 128 * 1024,
    proceduralFallback: 'procedural:smart-glass-normal',
    notes: 'Tangent-space gasket channels & flush mullion frames (linear).',
  }),
  makePbrTexSpec({
    id: 'tex:smart-glass-orm',
    name: 'Electrochromic Smart Glass Packed ORM',
    localPath: '/assets/textures/smart-glass-orm.png',
    colorSpace: 'linear',
    size: 256,
    minProfile: 'high',
    maxFileBytes: 128 * 1024,
    proceduralFallback: 'procedural:smart-glass-orm',
    notes: 'Packed glTF ORM differentiating low-roughness glass from metallic mullions.',
  }),
  makePbrTexSpec({
    id: 'tex:smart-glass-emissive',
    name: 'Electrochromic Smart Glass Emissive',
    localPath: '/assets/textures/smart-glass-emissive.png',
    colorSpace: 'srgb',
    size: 256,
    minProfile: 'high',
    maxFileBytes: 64 * 1024,
    proceduralFallback: 'procedural:smart-glass-emissive',
    notes: 'Subtle etched horizon-band smart-glass conductive traces (sRGB).',
  }),
  // 9. Reflective glass
  makePbrTexSpec({
    id: 'tex:reflective-glass-albedo',
    name: 'Reflective Curtain-Wall Glass Albedo',
    localPath: '/assets/textures/reflective-glass-albedo.png',
    colorSpace: 'srgb',
    size: 256,
    minProfile: 'high',
    maxFileBytes: 128 * 1024,
    proceduralFallback: 'procedural:reflective-glass',
    notes: 'Low-iron mirrored curtain-wall panes with subtle optical tint variation.',
  }),
  makePbrTexSpec({
    id: 'tex:reflective-glass-normal',
    name: 'Reflective Curtain-Wall Glass Normal Map',
    localPath: '/assets/textures/reflective-glass-normal.png',
    colorSpace: 'linear',
    size: 256,
    minProfile: 'high',
    maxFileBytes: 128 * 1024,
    proceduralFallback: 'procedural:reflective-glass-normal',
    notes: 'Tangent-space silicone-glazed pane bevels & thermal micro-wave (linear).',
  }),
  makePbrTexSpec({
    id: 'tex:reflective-glass-orm',
    name: 'Reflective Curtain-Wall Glass Packed ORM',
    localPath: '/assets/textures/reflective-glass-orm.png',
    colorSpace: 'linear',
    size: 256,
    minProfile: 'high',
    maxFileBytes: 128 * 1024,
    proceduralFallback: 'procedural:reflective-glass-orm',
    notes: 'Packed glTF ORM for low-roughness low-E coated glazing.',
  }),
  // 10. Industrial flooring
  makePbrTexSpec({
    id: 'tex:industrial-flooring-albedo',
    name: 'Industrial Elastomer Flooring Albedo',
    localPath: '/assets/textures/industrial-flooring-albedo.png',
    colorSpace: 'srgb',
    size: 256,
    minProfile: 'high',
    maxFileBytes: 128 * 1024,
    proceduralFallback: 'procedural:industrial-flooring',
    notes: 'Seamless interlocking anti-slip elastomer floor tiles.',
  }),
  makePbrTexSpec({
    id: 'tex:industrial-flooring-normal',
    name: 'Industrial Elastomer Flooring Normal Map',
    localPath: '/assets/textures/industrial-flooring-normal.png',
    colorSpace: 'linear',
    size: 256,
    minProfile: 'high',
    maxFileBytes: 256 * 1024,
    proceduralFallback: 'procedural:industrial-flooring-normal',
    notes: 'Tangent-space tactile anti-slip stud relief & expansion joints (linear).',
  }),
  makePbrTexSpec({
    id: 'tex:industrial-flooring-orm',
    name: 'Industrial Elastomer Flooring Packed ORM',
    localPath: '/assets/textures/industrial-flooring-orm.png',
    colorSpace: 'linear',
    size: 256,
    minProfile: 'high',
    maxFileBytes: 128 * 1024,
    proceduralFallback: 'procedural:industrial-flooring-orm',
    notes: 'Packed glTF ORM (R=AO, G=Roughness, B=Metalness=0) for rubber flooring.',
  }),
  // 12. Water
  makePbrTexSpec({
    id: 'tex:water-albedo',
    name: 'Architectural Water Albedo',
    localPath: '/assets/textures/water-albedo.png',
    colorSpace: 'srgb',
    size: 256,
    minProfile: 'balanced',
    maxFileBytes: 128 * 1024,
    proceduralFallback: 'procedural:water-surface',
    notes: 'Seamless unlit deep-teal water absorption micro-pattern.',
  }),
  makePbrTexSpec({
    id: 'tex:water-normal',
    name: 'Architectural Water Normal Map',
    localPath: '/assets/textures/water-normal.png',
    colorSpace: 'linear',
    size: 256,
    minProfile: 'balanced',
    maxFileBytes: 320 * 1024,
    proceduralFallback: 'procedural:water-normal',
    notes: 'Periodic scrolling capillary wave tangent-space normal map (linear).',
  }),
  makePbrTexSpec({
    id: 'tex:water-orm',
    name: 'Architectural Water Packed ORM',
    localPath: '/assets/textures/water-orm.png',
    colorSpace: 'linear',
    size: 256,
    minProfile: 'balanced',
    maxFileBytes: 128 * 1024,
    proceduralFallback: 'procedural:water-orm',
    notes: 'Packed glTF ORM for low-roughness water surface.',
  }),
  // 13. Vegetation
  makePbrTexSpec({
    id: 'tex:vegetation-albedo',
    name: 'Botanical Turf & Canopy Albedo',
    localPath: '/assets/textures/vegetation-albedo.png',
    colorSpace: 'srgb',
    size: 256,
    minProfile: 'high',
    maxFileBytes: 192 * 1024,
    proceduralFallback: 'procedural:vegetation',
    notes: 'Seamless organic botanical turf & blade-cluster modulation.',
  }),
  makePbrTexSpec({
    id: 'tex:vegetation-normal',
    name: 'Botanical Turf & Canopy Normal Map',
    localPath: '/assets/textures/vegetation-normal.png',
    colorSpace: 'linear',
    size: 256,
    minProfile: 'high',
    maxFileBytes: 384 * 1024,
    proceduralFallback: 'procedural:vegetation-normal',
    notes: 'Tangent-space multi-scale blade-tuft relief (linear).',
  }),
  makePbrTexSpec({
    id: 'tex:vegetation-orm',
    name: 'Botanical Turf & Canopy Packed ORM',
    localPath: '/assets/textures/vegetation-orm.png',
    colorSpace: 'linear',
    size: 256,
    minProfile: 'high',
    maxFileBytes: 192 * 1024,
    proceduralFallback: 'procedural:vegetation-orm',
    notes: 'Packed glTF ORM (R=AO, G=Roughness, B=Metalness=0) for matte foliage.',
  }),
  // ---- Constrained-hardware 128x128 lower-resolution variants ----
  makePbrTexSpec({
    id: 'tex:stone-travertine-low',
    name: 'Architectural Travertine Albedo (128px)',
    localPath: '/assets/textures/travertine-albedo-low.png',
    colorSpace: 'srgb',
    size: 128,
    minProfile: 'performance',
    maxFileBytes: 64 * 1024,
    proceduralFallback: 'procedural:travertine',
    notes: 'Constrained-tier 128x128 box-filtered variant of travertine albedo.',
  }),
  makePbrTexSpec({
    id: 'tex:timber-warm-oak-low',
    name: 'Interior Warm Oak Albedo (128px)',
    localPath: '/assets/textures/warm-oak-albedo-low.png',
    colorSpace: 'srgb',
    size: 128,
    minProfile: 'performance',
    maxFileBytes: 64 * 1024,
    proceduralFallback: 'procedural:warm-oak',
    notes: 'Constrained-tier 128x128 box-filtered variant of warm oak albedo.',
  }),
  makePbrTexSpec({
    id: 'tex:concrete-architectural-low',
    name: 'Structural Concrete Albedo (128px)',
    localPath: '/assets/textures/architectural-concrete-albedo-low.png',
    colorSpace: 'srgb',
    size: 128,
    minProfile: 'performance',
    maxFileBytes: 64 * 1024,
    proceduralFallback: 'procedural:concrete',
    notes: 'Constrained-tier 128x128 box-filtered variant of structural concrete albedo.',
  }),
  makePbrTexSpec({
    id: 'tex:architectural-panel-albedo-low',
    name: 'Futuristic Architectural Panel Albedo (128px)',
    localPath: '/assets/textures/architectural-panel-albedo-low.png',
    colorSpace: 'srgb',
    size: 128,
    minProfile: 'performance',
    maxFileBytes: 64 * 1024,
    proceduralFallback: 'procedural:architectural-panel',
    notes: 'Constrained-tier 128x128 box-filtered variant of architectural panel albedo.',
  }),
  makePbrTexSpec({
    id: 'tex:road-asphalt-albedo-low',
    name: 'Road Asphalt Albedo (128px)',
    localPath: '/assets/textures/asphalt-albedo-low.png',
    colorSpace: 'srgb',
    size: 128,
    minProfile: 'performance',
    maxFileBytes: 64 * 1024,
    proceduralFallback: 'procedural:asphalt',
    notes: 'Constrained-tier 128x128 box-filtered variant of road asphalt albedo.',
  }),
  makePbrTexSpec({
    id: 'tex:water-normal-low',
    name: 'Architectural Water Normal Map (128px)',
    localPath: '/assets/textures/water-normal-low.png',
    colorSpace: 'linear',
    size: 128,
    minProfile: 'performance',
    maxFileBytes: 96 * 1024,
    proceduralFallback: 'procedural:water-normal',
    notes: 'Constrained-tier 128x128 renormalized tangent-space water normal map.',
  }),
  // ---- Baked Static City Lighting & Contact AO Atlases (linear NoColorSpace) ----
  {
    id: BAKED_LIGHTMAP_ASSET_IDS.groundLightmapHigh,
    name: 'Nocturne City Ground Baked Lightmap (512px)',
    category: 'lightmap',
    owner: 'shared-world',
    format: 'png',
    compression: 'lossless-png',
    colorSpace: 'linear',
    localPath: BAKED_LIGHTMAP_PATHS.groundLightmapHigh,
    proceduralFallback: 'procedural:dynamic-hemi-gi',
    lazy: false,
    minProfile: 'high',
    preloadRoutes: ['/'],
    districtIds: ['central-nexus'],
    budget: {
      maxFileBytes: 256 * 1024,
      maxTextureDim: 512,
      textureWidth: 512,
      textureHeight: 512,
      mipmaps: true,
      maxAnisotropy: 4,
      estimatedGpuBytes: Math.ceil((512 * 512 * 4 * 4) / 3),
    },
    provenance: {
      author: 'Draftwork World',
      generator: 'scripts/bake-world-lighting.mjs',
      source: 'local-generated',
      license: FIRST_PARTY_LICENSE,
      licenseVerified: true,
      evidencePath: FIRST_PARTY_EVIDENCE,
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf(BAKED_LIGHTMAP_PATHS.groundLightmapHigh),
    },
    notes: 'World-space linear baked diffuse irradiance covering [-2200, +2200] m (sky GI + bounce + restrained violet landmark spill).',
  },
  {
    id: BAKED_LIGHTMAP_ASSET_IDS.groundLightmapLow,
    name: 'Nocturne City Ground Baked Lightmap (256px)',
    category: 'lightmap',
    owner: 'shared-world',
    format: 'png',
    compression: 'lossless-png',
    colorSpace: 'linear',
    localPath: BAKED_LIGHTMAP_PATHS.groundLightmapLow,
    proceduralFallback: 'procedural:dynamic-hemi-gi',
    lazy: false,
    minProfile: 'performance',
    preloadRoutes: ['/'],
    districtIds: ['central-nexus'],
    budget: {
      maxFileBytes: 128 * 1024,
      maxTextureDim: 256,
      textureWidth: 256,
      textureHeight: 256,
      mipmaps: true,
      maxAnisotropy: 2,
      estimatedGpuBytes: Math.ceil((256 * 256 * 4 * 4) / 3),
    },
    provenance: {
      author: 'Draftwork World',
      generator: 'scripts/bake-world-lighting.mjs',
      source: 'local-generated',
      license: FIRST_PARTY_LICENSE,
      licenseVerified: true,
      evidencePath: FIRST_PARTY_EVIDENCE,
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf(BAKED_LIGHTMAP_PATHS.groundLightmapLow),
    },
    notes: 'Constrained-tier 256x256 linear world-space baked diffuse irradiance atlas for balanced & performance tiers.',
  },
  {
    id: BAKED_LIGHTMAP_ASSET_IDS.groundAoHigh,
    name: 'Nocturne City Ground Baked AO (512px)',
    category: 'lightmap',
    owner: 'shared-world',
    format: 'png',
    compression: 'lossless-png',
    colorSpace: 'linear',
    localPath: BAKED_LIGHTMAP_PATHS.groundAoHigh,
    proceduralFallback: 'procedural:contact-ao-aprons',
    lazy: false,
    minProfile: 'high',
    preloadRoutes: ['/'],
    districtIds: ['central-nexus'],
    budget: {
      maxFileBytes: 256 * 1024,
      maxTextureDim: 512,
      textureWidth: 512,
      textureHeight: 512,
      mipmaps: true,
      maxAnisotropy: 4,
      estimatedGpuBytes: Math.ceil((512 * 512 * 4 * 4) / 3),
    },
    provenance: {
      author: 'Draftwork World',
      generator: 'scripts/bake-world-lighting.mjs',
      source: 'local-generated',
      license: FIRST_PARTY_LICENSE,
      licenseVerified: true,
      evidencePath: FIRST_PARTY_EVIDENCE,
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf(BAKED_LIGHTMAP_PATHS.groundAoHigh),
    },
    notes: 'World-space linear baked ambient occlusion covering 9 megabuildings, 309 urban blocks, 12 arcologies, 2 transit viaducts & 6 bridges.',
  },
  {
    id: BAKED_LIGHTMAP_ASSET_IDS.groundAoLow,
    name: 'Nocturne City Ground Baked AO (256px)',
    category: 'lightmap',
    owner: 'shared-world',
    format: 'png',
    compression: 'lossless-png',
    colorSpace: 'linear',
    localPath: BAKED_LIGHTMAP_PATHS.groundAoLow,
    proceduralFallback: 'procedural:contact-ao-aprons',
    lazy: false,
    minProfile: 'performance',
    preloadRoutes: ['/'],
    districtIds: ['central-nexus'],
    budget: {
      maxFileBytes: 128 * 1024,
      maxTextureDim: 256,
      textureWidth: 256,
      textureHeight: 256,
      mipmaps: true,
      maxAnisotropy: 2,
      estimatedGpuBytes: Math.ceil((256 * 256 * 4 * 4) / 3),
    },
    provenance: {
      author: 'Draftwork World',
      generator: 'scripts/bake-world-lighting.mjs',
      source: 'local-generated',
      license: FIRST_PARTY_LICENSE,
      licenseVerified: true,
      evidencePath: FIRST_PARTY_EVIDENCE,
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf(BAKED_LIGHTMAP_PATHS.groundAoLow),
    },
    notes: 'Constrained-tier 256x256 linear world-space baked ambient occlusion atlas for balanced & performance tiers.',
  },
  {
    id: BAKED_LIGHTMAP_ASSET_IDS.facadeLightmapHigh,
    name: 'Architectural Facade Canyon Baked Lightmap (256px)',
    category: 'lightmap',
    owner: 'shared-world',
    format: 'png',
    compression: 'lossless-png',
    colorSpace: 'linear',
    localPath: BAKED_LIGHTMAP_PATHS.facadeLightmapHigh,
    proceduralFallback: 'procedural:dynamic-hemi-gi',
    lazy: false,
    minProfile: 'high',
    preloadRoutes: ['/'],
    districtIds: ['central-nexus'],
    budget: {
      maxFileBytes: 128 * 1024,
      maxTextureDim: 256,
      textureWidth: 256,
      textureHeight: 256,
      mipmaps: true,
      maxAnisotropy: 2,
      estimatedGpuBytes: Math.ceil((256 * 256 * 4 * 4) / 3),
    },
    provenance: {
      author: 'Draftwork World',
      generator: 'scripts/bake-world-lighting.mjs',
      source: 'local-generated',
      license: FIRST_PARTY_LICENSE,
      licenseVerified: true,
      evidencePath: FIRST_PARTY_EVIDENCE,
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf(BAKED_LIGHTMAP_PATHS.facadeLightmapHigh),
    },
    notes: 'Vertical canyon sky-view GI, ground-contact darkening, corner self-occlusion & restrained street neon bounce on uv1 channel 1.',
  },
  {
    id: BAKED_LIGHTMAP_ASSET_IDS.facadeLightmapLow,
    name: 'Architectural Facade Canyon Baked Lightmap (128px)',
    category: 'lightmap',
    owner: 'shared-world',
    format: 'png',
    compression: 'lossless-png',
    colorSpace: 'linear',
    localPath: BAKED_LIGHTMAP_PATHS.facadeLightmapLow,
    proceduralFallback: 'procedural:dynamic-hemi-gi',
    lazy: false,
    minProfile: 'performance',
    preloadRoutes: ['/'],
    districtIds: ['central-nexus'],
    budget: {
      maxFileBytes: 64 * 1024,
      maxTextureDim: 128,
      textureWidth: 128,
      textureHeight: 128,
      mipmaps: true,
      maxAnisotropy: 2,
      estimatedGpuBytes: Math.ceil((128 * 128 * 4 * 4) / 3),
    },
    provenance: {
      author: 'Draftwork World',
      generator: 'scripts/bake-world-lighting.mjs',
      source: 'local-generated',
      license: FIRST_PARTY_LICENSE,
      licenseVerified: true,
      evidencePath: FIRST_PARTY_EVIDENCE,
      verifiedAt: VERIFIED_DATE,
      sha256: checksumOf(BAKED_LIGHTMAP_PATHS.facadeLightmapLow),
    },
    notes: 'Constrained-tier 128x128 vertical canyon baked lightmap atlas for balanced & performance tiers.',
  },
];

/**
 * Authoritative runtime material-binding registry connecting all 14 required
 * PBR material families (plus heritage specialty maps) to `NocturneMaterialLibrary`.
 * Every `tex:*` entry in `WORLD_LOCAL_ASSETS` MUST be referenced here.
 */
export const WORLD_TEXTURE_SETS: ReadonlyArray<WorldTextureSetBinding> = [
  {
    id: 'set:titanium',
    family: 'titanium',
    label: 'Titanium',
    materialKeys: ['titanium', 'polishedMetalTrim'],
    maps: {
      albedo: 'tex:titanium-albedo',
      normal: 'tex:titanium-normal',
      orm: 'tex:titanium-orm',
    },
    uvMetersPerTile: 3,
    repeat: [2, 2],
    normalScale: [0.22, 0.22],
    aoMapIntensity: 0.34,
  },
  {
    id: 'set:brushed-aluminium',
    family: 'brushed-aluminium',
    label: 'Brushed Aluminium',
    materialKeys: ['anodizedAluminium', 'satinAluminium', 'brushedSteel'],
    maps: {
      albedo: 'tex:brushed-aluminium-albedo',
      normal: 'tex:metal-brushed-normal',
      orm: 'tex:metal-brushed-orm',
    },
    uvMetersPerTile: 3,
    repeat: [2, 2],
    normalScale: [0.2, 0.2],
    aoMapIntensity: 0.32,
  },
  {
    id: 'set:gunmetal',
    family: 'gunmetal',
    label: 'Gunmetal',
    materialKeys: ['gunmetal', 'darkBronzeFin'],
    maps: {
      albedo: 'tex:gunmetal-albedo',
      normal: 'tex:gunmetal-normal',
      orm: 'tex:gunmetal-orm',
    },
    uvMetersPerTile: 3,
    repeat: [2, 2],
    normalScale: [0.26, 0.26],
    aoMapIntensity: 0.36,
  },
  {
    id: 'set:carbon-composite',
    family: 'carbon-composite',
    label: 'Carbon Composite',
    materialKeys: ['carbonComposite'],
    maps: {
      albedo: 'tex:carbon-composite-albedo',
      normal: 'tex:carbon-composite-normal',
      orm: 'tex:carbon-composite-orm',
    },
    uvMetersPerTile: 1.5,
    repeat: [3, 3],
    normalScale: [0.36, 0.36],
    aoMapIntensity: 0.38,
  },
  {
    id: 'set:structural-concrete',
    family: 'structural-concrete',
    label: 'Structural Concrete',
    materialKeys: ['texturedConcrete', 'basalt', 'highDensityStructural', 'sculptedStone', 'architecturalStoneDetail'],
    maps: {
      albedo: 'tex:concrete-architectural',
      normal: 'tex:stone-normal',
      orm: 'tex:concrete-architectural-orm',
      height: 'tex:structural-concrete-height',
    },
    lowVariants: {
      albedo: 'tex:concrete-architectural-low',
    },
    uvMetersPerTile: 4,
    repeat: [2, 2],
    normalScale: [0.32, 0.32],
    aoMapIntensity: 0.38,
    displacementScale: 0.035,
    displacementMaterialKeys: ['architecturalStoneDetail'],
  },
  {
    id: 'set:ceramic-cladding',
    family: 'ceramic-cladding',
    label: 'Ceramic Cladding',
    materialKeys: ['ceramicPanel'],
    maps: {
      albedo: 'tex:ceramic-cladding-albedo',
      normal: 'tex:ceramic-cladding-normal',
      orm: 'tex:ceramic-cladding-orm',
    },
    uvMetersPerTile: 3,
    repeat: [2, 2],
    normalScale: [0.24, 0.24],
    aoMapIntensity: 0.32,
  },
  {
    id: 'set:architectural-panel',
    family: 'architectural-panel',
    label: 'Futuristic Architectural Panels',
    materialKeys: ['facadePanel', 'compositePanel', 'cityTowerFacade', 'arcologyCladding'],
    maps: {
      albedo: 'tex:architectural-panel-albedo',
      normal: 'tex:architectural-panel-normal',
      orm: 'tex:architectural-panel-orm',
      emissive: 'tex:architectural-panel-emissive',
    },
    lowVariants: {
      albedo: 'tex:architectural-panel-albedo-low',
    },
    uvMetersPerTile: 6,
    repeat: [2, 2],
    normalScale: [0.3, 0.3],
    aoMapIntensity: 0.36,
    emissiveIntensity: 0.28,
  },
  {
    id: 'set:smart-glass',
    family: 'smart-glass',
    label: 'Smart Glass',
    materialKeys: ['smartGlass', 'illuminatedGlass'],
    maps: {
      albedo: 'tex:smart-glass-albedo',
      normal: 'tex:smart-glass-normal',
      orm: 'tex:smart-glass-orm',
      emissive: 'tex:smart-glass-emissive',
    },
    uvMetersPerTile: 4,
    repeat: [2, 2],
    normalScale: [0.14, 0.14],
    aoMapIntensity: 0.22,
    emissiveIntensity: 0.32,
  },
  {
    id: 'set:reflective-glass',
    family: 'reflective-glass',
    label: 'Reflective Glass',
    materialKeys: ['reflectiveGlass', 'clearGlass', 'layeredGlassFacade'],
    maps: {
      albedo: 'tex:reflective-glass-albedo',
      normal: 'tex:reflective-glass-normal',
      orm: 'tex:reflective-glass-orm',
    },
    uvMetersPerTile: 4,
    repeat: [2, 2],
    normalScale: [0.1, 0.1],
    aoMapIntensity: 0.18,
  },
  {
    id: 'set:industrial-flooring',
    family: 'industrial-flooring',
    label: 'Industrial Flooring',
    materialKeys: ['rubberFloor', 'paintedIndustrial'],
    maps: {
      albedo: 'tex:industrial-flooring-albedo',
      normal: 'tex:industrial-flooring-normal',
      orm: 'tex:industrial-flooring-orm',
    },
    uvMetersPerTile: 2.5,
    repeat: [3, 3],
    normalScale: [0.32, 0.32],
    aoMapIntensity: 0.34,
  },
  {
    id: 'set:roads-pavement',
    family: 'roads-pavement',
    label: 'Roads and Pavement',
    materialKeys: ['roadAsphalt', 'sidewalkStone'],
    maps: {
      albedo: 'tex:road-asphalt-albedo',
      normal: 'tex:road-asphalt-normal',
      orm: 'tex:road-asphalt-orm',
    },
    lowVariants: {
      albedo: 'tex:road-asphalt-albedo-low',
    },
    uvMetersPerTile: 6,
    repeat: [4, 4],
    normalScale: [0.34, 0.34],
    aoMapIntensity: 0.34,
  },
  {
    id: 'set:water',
    family: 'water',
    label: 'Water',
    materialKeys: ['waterSurface'],
    maps: {
      albedo: 'tex:water-albedo',
      normal: 'tex:water-normal',
      orm: 'tex:water-orm',
    },
    lowVariants: {
      normal: 'tex:water-normal-low',
    },
    uvMetersPerTile: 6,
    repeat: [3, 3],
    normalScale: [0.32, 0.32],
    aoMapIntensity: 0.15,
  },
  {
    id: 'set:vegetation',
    family: 'vegetation',
    label: 'Vegetation',
    materialKeys: ['parkTurf', 'foliageCanopy', 'treeBark'],
    maps: {
      albedo: 'tex:vegetation-albedo',
      normal: 'tex:vegetation-normal',
      orm: 'tex:vegetation-orm',
    },
    uvMetersPerTile: 4,
    repeat: [3, 3],
    normalScale: [0.28, 0.28],
    aoMapIntensity: 0.3,
  },
  {
    id: 'set:interior-architectural',
    family: 'interior-architectural',
    label: 'Interior Architectural Materials',
    materialKeys: ['warmTimber', 'darkHardwood', 'ceilingAcoustic', 'upholsteryFabric'],
    maps: {
      albedo: 'tex:timber-warm-oak',
      normal: 'tex:timber-warm-oak-normal',
      orm: 'tex:timber-warm-oak-orm',
    },
    lowVariants: {
      albedo: 'tex:timber-warm-oak-low',
    },
    uvMetersPerTile: 2.5,
    repeat: [2, 2],
    normalScale: [0.28, 0.28],
    aoMapIntensity: 0.28,
  },
  // Heritage / specialty bindings so every generated PNG is actively consumed
  {
    id: 'set:stone-travertine',
    family: 'travertine-stone',
    label: 'Architectural Travertine',
    materialKeys: ['travertine', 'limestone'],
    maps: {
      albedo: 'tex:stone-travertine',
      normal: 'tex:stone-normal',
      orm: 'tex:stone-travertine-orm',
    },
    lowVariants: {
      albedo: 'tex:stone-travertine-low',
    },
    uvMetersPerTile: 4,
    repeat: [2, 2],
    normalScale: [0.26, 0.26],
    aoMapIntensity: 0.3,
  },
  {
    id: 'set:plaza-terrazzo',
    family: 'plaza-terrazzo',
    label: 'Plaza & Interior Terrazzo',
    materialKeys: ['interiorFlooring'],
    maps: {
      albedo: 'tex:plaza-terrazzo',
    },
    uvMetersPerTile: 3,
    repeat: [2, 2],
  },
  {
    id: 'set:perforated-metal',
    family: 'perforated-metal',
    label: 'Perforated Acoustic Grille',
    materialKeys: ['perforatedMetal'],
    maps: {
      alpha: 'tex:metal-perforated-alpha',
    },
    uvMetersPerTile: 1,
    repeat: [4, 4],
    alphaTest: 0.45,
  },
];

export const WORLD_LOCAL_ASSETS_BY_ID: ReadonlyMap<string, WorldLocalAssetSpec> = new Map(
  WORLD_LOCAL_ASSETS.map((spec) => [spec.id, spec]),
);

/** Resolve the manifest texture ID for a given slot and active quality profile (uses 128px variants on `balanced` and `performance`). */
export function resolveTextureAssetIdForTier(
  set: WorldTextureSetBinding,
  slot: WorldTextureMapSlot,
  profileId: QualityProfileId,
): string | null {
  if ((profileId === 'balanced' || profileId === 'performance') && set.lowVariants?.[slot]) {
    return set.lowVariants[slot]!;
  }
  return set.maps[slot] ?? null;
}

/** Prefer a verified local KTX2 companion when supported by the GPU; otherwise return the local PNG fallback. */
export function resolvePreferredTextureSource(
  spec: WorldLocalAssetSpec,
  ktx2Supported: boolean,
): { localPath: string; format: WorldAssetFormat; compression: WorldAssetCompression; isCompressedFallbackFree: boolean } {
  if (
    ktx2Supported &&
    spec.compressedVariant &&
    isLocalAssetPath(spec.compressedVariant.localPath) &&
    spec.compressedVariant.sha256
  ) {
    return {
      localPath: spec.compressedVariant.localPath,
      format: 'ktx2',
      compression: spec.compressedVariant.compression,
      isCompressedFallbackFree: false,
    };
  }
  return {
    localPath: spec.localPath,
    format: spec.format,
    compression: spec.compression,
    isCompressedFallbackFree: true,
  };
}

const PROFILE_RANK: Record<QualityProfileId, number> = {
  mobile: 0,
  performance: 1,
  balanced: 2,
  high: 3,
  ultra: 4,
};

/** Strictly permits local `/assets/...` paths or `procedural://...` keys; blocks external URLs and traversal. */
export function isLocalAssetPath(localPath: string): boolean {
  if (!localPath || typeof localPath !== 'string') return false;
  if (/^(https?:)?\/\//i.test(localPath)) return false;
  if (localPath.includes('..') || localPath.includes('\\')) return false;
  if (localPath.startsWith('procedural://')) return true;
  return localPath.startsWith('/assets/');
}

/** Assert verified license metadata; rejects unsubstantiated CC0/public-domain claims. */
export function hasVerifiedLicense(provenance: AssetProvenance): { ok: boolean; reason?: string } {
  if (!provenance.licenseVerified || !provenance.license.trim()) {
    return { ok: false, reason: 'Missing or unverified license field' };
  }
  if (!provenance.evidencePath.trim()) {
    return { ok: false, reason: 'Missing license evidencePath' };
  }
  if (/cc0|public[- ]domain/i.test(provenance.license) && provenance.source === 'local-generated') {
    return { ok: false, reason: 'First-party generated assets cannot claim CC0/public-domain without a root LICENSE file' };
  }
  return { ok: true };
}

/** Power-of-2 check for GPU texture dimensions. */
export function isPowerOfTwo(n: number): boolean {
  return Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0;
}

/** Estimate GPU memory bytes for a texture, respecting mipmaps and block compression. */
export function estimateManifestTextureGpuBytes(opts: {
  width: number;
  height: number;
  mipmaps: boolean;
  compression: WorldAssetCompression;
}): number {
  const w = Math.max(1, opts.width);
  const h = Math.max(1, opts.height);
  const baseBytes =
    opts.compression === 'basis-etc1s'
      ? Math.ceil((w * h) / 2) // ~4 bpp
      : opts.compression === 'basis-uastc'
        ? w * h // ~8 bpp
        : w * h * 4; // RGBA8 32 bpp
  return opts.mipmaps ? Math.ceil((baseBytes * 4) / 3) : baseBytes;
}

/** Check whether a manifest asset is eligible to load under the active quality profile budget. */
export function checkAssetAgainstTierBudget(
  spec: WorldLocalAssetSpec,
  profileId: QualityProfileId,
): { allowed: boolean; reason: string | null } {
  const tier = ASSET_TIER_BUDGETS[profileId];
  if (PROFILE_RANK[profileId] < PROFILE_RANK[spec.minProfile]) {
    return { allowed: false, reason: `Requires ${spec.minProfile} profile or higher (active: ${profileId})` };
  }
  if ((spec.category === 'landmark' || spec.category === 'prop') && !tier.allowExternalModels) {
    return { allowed: false, reason: `External models disabled on ${profileId} tier` };
  }
  if (spec.category === 'texture' && !tier.allowExternalTextures) {
    return { allowed: false, reason: `External textures disabled on ${profileId} tier` };
  }
  if (spec.category === 'environment' && !tier.allowHdrEnvironment) {
    return { allowed: false, reason: `HDR environment disabled on ${profileId} tier` };
  }
  if (spec.budget.maxTextureDim && spec.budget.maxTextureDim > tier.maxTextureDim) {
    return {
      allowed: false,
      reason: `Texture ${spec.budget.maxTextureDim}px exceeds ${profileId} tier max (${tier.maxTextureDim}px)`,
    };
  }
  return { allowed: true, reason: null };
}

/** Compute route-based lazy preload set (never fetches decoders unless needed). */
export function getAssetsForRoute(
  pathname: string,
  districtId?: MasterplanDistrictId | null,
): WorldLocalAssetSpec[] {
  const cleanPath = pathname.split('?')[0] || '/';
  const out: WorldLocalAssetSpec[] = [];
  for (const spec of WORLD_LOCAL_ASSETS) {
    if (spec.category === 'decoder') continue;
    const matchesRoute = spec.preloadRoutes.some((prefix) =>
      prefix === '/' ? cleanPath === '/' : cleanPath === prefix || cleanPath.startsWith(`${prefix}/`),
    );
    const matchesDistrict = Boolean(districtId && spec.districtIds.includes(districtId));
    if (matchesRoute || matchesDistrict || !spec.lazy) {
      out.push(spec);
    }
  }
  return out;
}

/** Compute district-specific asset preload set. */
export function getAssetsForDistrict(districtId: MasterplanDistrictId): WorldLocalAssetSpec[] {
  return WORLD_LOCAL_ASSETS.filter(
    (spec) => spec.category !== 'decoder' && spec.districtIds.includes(districtId),
  );
}

/** Summarize total eligible GPU & disk footprint for a given quality profile. */
export function getTotalManifestBudgetSummary(profileId: QualityProfileId): {
  profileId: QualityProfileId;
  budgetBytes: number;
  eligibleAssetCount: number;
  eligibleGpuBytes: number;
  eligibleFileBytes: number;
  withinBudget: boolean;
} {
  const tier = ASSET_TIER_BUDGETS[profileId];
  let eligibleAssetCount = 0;
  let eligibleGpuBytes = 0;
  let eligibleFileBytes = 0;
  for (const spec of WORLD_LOCAL_ASSETS) {
    if (spec.category === 'decoder') continue;
    if (!checkAssetAgainstTierBudget(spec, profileId).allowed) continue;
    eligibleAssetCount += 1;
    eligibleGpuBytes += spec.budget.estimatedGpuBytes;
    eligibleFileBytes += CHECKSUMS[spec.localPath]?.bytes ?? spec.budget.maxFileBytes;
  }
  return {
    profileId,
    budgetBytes: tier.maxGpuMemoryBytes,
    eligibleAssetCount,
    eligibleGpuBytes,
    eligibleFileBytes,
    withinBudget: eligibleGpuBytes <= tier.maxGpuMemoryBytes,
  };
}

/** Clamp texture anisotropy to both the active quality tier cap and GPU hardware limit. */
export function resolveAnisotropyForTier(
  profileId: QualityProfileId,
  rendererMaxAnisotropy: number,
  assetMaxAnisotropy?: number,
): number {
  const tierCap = ASSET_TIER_BUDGETS[profileId].maxAnisotropy;
  const hwCap = Math.max(1, Math.floor(rendererMaxAnisotropy || 1));
  const assetCap = assetMaxAnisotropy ? Math.max(1, assetMaxAnisotropy) : tierCap;
  return Math.max(1, Math.min(tierCap, hwCap, assetCap));
}

/**
 * Select the manifest texture ID for a given slot, quality tier, and camera distance.
 * Uses 128px `lowVariants` on constrained tiers (`balanced`, `performance`, `mobile`)
 * OR when the sampled surface is beyond `highDistanceThresholdM` (default 220m).
 */
export function resolveTextureAssetIdForDistanceAndTier(
  set: WorldTextureSetBinding,
  slot: WorldTextureMapSlot,
  profileId: QualityProfileId,
  distanceM: number,
  highDistanceThresholdM = 220,
): string | null {
  const useLow =
    profileId === 'balanced' ||
    profileId === 'performance' ||
    profileId === 'mobile' ||
    (Number.isFinite(distanceM) && distanceM >= highDistanceThresholdM);
  if (useLow && set.lowVariants?.[slot]) {
    return set.lowVariants[slot]!;
  }
  return set.maps[slot] ?? null;
}

export interface AssetPriorityContext {
  targetDistrictId?: MasterplanDistrictId | null;
  districtDistancesM?: Partial<Record<MasterplanDistrictId, number>>;
  predictedDistrictIds?: ReadonlySet<MasterplanDistrictId>;
}

/**
 * Rank non-decoder manifest assets deterministically so landmarks & interactables
 * in the target/immediate district always stream before distant textures or props.
 */
export function resolveAssetsByPriority(
  assets: readonly WorldLocalAssetSpec[],
  ctx: AssetPriorityContext = {},
): Array<{ spec: WorldLocalAssetSpec; score: number }> {
  const out: Array<{ spec: WorldLocalAssetSpec; score: number }> = [];
  for (const spec of assets) {
    if (spec.category === 'decoder') continue;
    let score = 0;
    if (spec.category === 'landmark') score += 260;
    else if (spec.category === 'prop') score += 180;
    else if (spec.category === 'environment') score += 140;
    else if (spec.category === 'texture') score += 100;

    if (!spec.lazy) score += 120;
    if (ctx.targetDistrictId && spec.districtIds.includes(ctx.targetDistrictId)) {
      score += 500;
    }
    if (ctx.predictedDistrictIds) {
      for (const dId of spec.districtIds) {
        if (ctx.predictedDistrictIds.has(dId)) {
          score += 220;
          break;
        }
      }
    }
    if (ctx.districtDistancesM) {
      let bestDist = Infinity;
      for (const dId of spec.districtIds) {
        const d = ctx.districtDistancesM[dId];
        if (typeof d === 'number' && Number.isFinite(d) && d < bestDist) bestDist = d;
      }
      if (Number.isFinite(bestDist)) {
        score += Math.max(0, Math.round(400 - bestDist * 0.45));
      }
    }
    out.push({ spec, score });
  }
  out.sort((a, b) => b.score - a.score || a.spec.id.localeCompare(b.spec.id));
  return out;
}
