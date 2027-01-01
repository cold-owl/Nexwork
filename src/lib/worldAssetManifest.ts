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
import checksumsRaw from './worldAssetChecksums.json' with { type: 'json' };

export type WorldAssetCategory =
  | 'landmark'
  | 'prop'
  | 'texture'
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
    maxResidentTextures: 16,
    maxGpuMemoryBytes: 32 * 1024 * 1024,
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
    maxResidentTextures: 12,
    maxGpuMemoryBytes: 24 * 1024 * 1024,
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
    maxResidentTextures: 8,
    maxGpuMemoryBytes: 16 * 1024 * 1024,
  },
  performance: {
    id: 'performance',
    label: 'Performance',
    maxTextureDim: 256,
    maxAnisotropy: 2,
    allowMipmaps: true,
    allowHdrEnvironment: false,
    allowExternalModels: true,
    allowExternalTextures: false,
    maxResidentModels: 3,
    maxResidentTextures: 4,
    maxGpuMemoryBytes: 8 * 1024 * 1024,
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
  },
};

const CHECKSUMS = checksumsRaw as Record<string, { bytes: number; sha256: string }>;

function checksumOf(localPath: string): string | null {
  return CHECKSUMS[localPath]?.sha256 ?? null;
}

const FIRST_PARTY_LICENSE =
  'First-party project asset (all rights reserved; see docs/ASSET_LICENSING_POLICY.md)';
const FIRST_PARTY_EVIDENCE = 'docs/ASSET_LICENSING_POLICY.md';
const VERIFIED_DATE = '2026-12-30';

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
];

export const WORLD_LOCAL_ASSETS_BY_ID: ReadonlyMap<string, WorldLocalAssetSpec> = new Map(
  WORLD_LOCAL_ASSETS.map((spec) => [spec.id, spec]),
);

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
