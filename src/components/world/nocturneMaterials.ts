import * as THREE from 'three';
import {
  ALL_MASTERPLAN_DISTRICT_IDS,
  DISTRICT_ART_DIRECTION,
  NOCTURNE_LIGHTING_PRESETS,
  type NocturneTimeOfDay,
} from '../../lib/nocturneArtDirection';
import type { MasterplanDistrictId } from '../../lib/nocturneMasterplan';
import {
  BAKED_GROUND_BOUNDS,
  BAKED_LIGHTING_TOD_CALIBRATION,
} from '../../lib/nocturneBakedLighting';
import type { ArchitecturalGlassTier } from './engine/renderProfile';

/**
 * AUTHORITATIVE NOCTURNE MEGACITY PBR MATERIAL LIBRARY.
 *
 * Single canonical physically based `MeshStandardMaterial` & `MeshPhysicalMaterial`
 * pipeline across the entire 6,000 × 6,000 m NOCTURNE metropolis:
 *  - Reference-counted shared texture registry (`PbrResourceRegistry`) — disposes
 *    shared textures strictly when refCount reaches 0.
 *  - glTF 2.0 packed ORM textures (R = AO, G = Roughness, B = Metalness, linear
 *    `THREE.NoColorSpace`) cutting linear map VRAM usage by up to 3×.
 *  - Material-specific seamless sets: stone/concrete, brushed metals, skyscrapers
 *    (curtain-wall mullions + glazing ORM & recessed normal), timber, asphalt tarmac,
 *    organic park turf, ridged tree bark, perforated cutout grilles (`alphaMap`),
 *    rippled water, and clearcoated glazing/coated metals.
 *  - Height/bump relief, hero close-up `displacementMap`, and high-frequency
 *    micro-detail normal maps (`attachDetailNormalMap` via `onBeforeCompile`).
 *  - UV channel helper (`ensurePbrUvChannelsAndTangents`) for Three.js r187+.
 *
 * Zero external downloads — 100% first-party procedural Canvas2D & linear DataTexture maps.
 */

export interface MaterialFactoryStats {
  uniqueTextures: number;
  activeTextureRefs: number;
  packedOrmTextures: number;
  detailNormalMaterials: number;
  estimatedGpuMemoryBytes: number;
  totalCatalogMaterials: number;
  glassTier: ArchitecturalGlassTier;
  tierAnisotropy: number;
  waterDualNormal: boolean;
  sharedDetailShaderKey: string;
}

/**
 * Authoritative physical UV scaling table (meters per texture tile).
 * Ensures metals, panels, ceramics, weaves, glazing, paving, and asphalt keep
 * consistent human-scale texture density across all 9 districts and 79 interiors.
 */
export const ARCHITECTURAL_UV_SCALE_TABLE = {
  brushedTitanium: { metersPerTile: 3.0, repeatX: 2, repeatY: 2 },
  machinedSteel: { metersPerTile: 2.5, repeatX: 2, repeatY: 2 },
  carbonComposite: { metersPerTile: 1.2, repeatX: 3, repeatY: 3 },
  ceramicPanel: { metersPerTile: 3.6, repeatX: 2, repeatY: 2 },
  compositeCladding: { metersPerTile: 4.8, repeatX: 2, repeatY: 2 },
  facadePanel: { metersPerTile: 6.0, repeatX: 2, repeatY: 2 },
  mattePolymer: { metersPerTile: 1.8, repeatX: 2, repeatY: 2 },
  highDensityStructural: { metersPerTile: 4.5, repeatX: 2, repeatY: 2 },
  rubberFloor: { metersPerTile: 2.0, repeatX: 4, repeatY: 4 },
  interiorFlooring: { metersPerTile: 3.2, repeatX: 4, repeatY: 4 },
  ceilingAcoustic: { metersPerTile: 3.0, repeatX: 3, repeatY: 3 },
  upholsteryFabric: { metersPerTile: 0.9, repeatX: 3, repeatY: 3 },
  paintedIndustrial: { metersPerTile: 2.2, repeatX: 2, repeatY: 2 },
  smartGlass: { metersPerTile: 4.0, repeatX: 2, repeatY: 2 },
  illuminatedGlass: { metersPerTile: 5.0, repeatX: 2, repeatY: 3 },
  roadAsphalt: { metersPerTile: 8.0, repeatX: 6, repeatY: 2 },
  pavingStone: { metersPerTile: 4.0, repeatX: 2, repeatY: 2 },
} as const;

/**
 * Lightweight reference-counted texture registry so shared PBR textures are
 * reused across materials and disposed strictly when their refCount reaches 0.
 */
export class PbrResourceRegistry {
  private readonly entries = new Map<string, { resource: { dispose: () => void }; refCount: number }>();

  acquire<T extends { dispose: () => void }>(key: string, factory: () => T): T {
    const existing = this.entries.get(key);
    if (existing) {
      existing.refCount += 1;
      return existing.resource as T;
    }
    const resource = factory();
    this.entries.set(key, { resource, refCount: 1 });
    return resource;
  }

  release(key: string): boolean {
    const entry = this.entries.get(key);
    if (!entry) return false;
    entry.refCount -= 1;
    if (entry.refCount <= 0) {
      this.entries.delete(key);
      entry.resource.dispose();
      return true;
    }
    return false;
  }

  getRefCount(key: string): number {
    return this.entries.get(key)?.refCount ?? 0;
  }

  getUniqueCount(): number {
    return this.entries.size;
  }

  getTotalRefs(): number {
    let total = 0;
    for (const entry of this.entries.values()) total += entry.refCount;
    return total;
  }

  disposeAll(): void {
    for (const entry of this.entries.values()) {
      entry.resource.dispose();
    }
    this.entries.clear();
  }

  /** Clear tracked entries when an outer owner has already disposed them safely. */
  clearWithoutDispose(): void {
    this.entries.clear();
  }
}

/**
 * Ensure geometries bound to PBR materials carry compatible UV channels (`uv1` / `uv2`
 * mirrored from `uv` when missing) and optionally compute vertex tangents when indexed.
 * Note: Three.js r187 defaults `texture.channel = 0` (`uv`), so standard packed ORM
 * `aoMap` reads `uv` directly; mirroring `uv1` ensures glTF-style tools also work cleanly.
 */
export function ensurePbrUvChannelsAndTangents(
  geometry: THREE.BufferGeometry,
  options: { computeTangents?: boolean } = {},
): THREE.BufferGeometry {
  const uv = geometry.getAttribute('uv');
  if (uv) {
    if (!geometry.getAttribute('uv1')) geometry.setAttribute('uv1', uv.clone());
    if (!geometry.getAttribute('uv2')) geometry.setAttribute('uv2', uv.clone());
  }
  if (
    options.computeTangents &&
    geometry.index &&
    geometry.getAttribute('position') &&
    geometry.getAttribute('normal') &&
    uv &&
    !geometry.getAttribute('tangent')
  ) {
    try {
      geometry.computeTangents();
    } catch {
      // Safe fallback: tangent-space normal maps still use screen-space derivatives in Three.js.
    }
  }
  return geometry;
}

export const DETAIL_NORMAL_SHADER_CACHE_KEY = 'nocturne-detail-normal-v2';

/**
 * Attach a tiling high-frequency micro-detail normal map onto a `MeshStandardMaterial`
 * or `MeshPhysicalMaterial` with a tangent-space normalMap already bound.
 *
 * Uses a single shared `customProgramCacheKey` across every scale/strength pair so
 * Three.js compiles ONE shared PBR shader program instead of one per material, and
 * smoothly attenuates micro-normal strength with camera distance to eliminate far-field aliasing.
 */
export function attachDetailNormalMap(
  material: THREE.MeshStandardMaterial,
  detailNormalMap: THREE.Texture,
  detailScale = 6.0,
  detailStrength = 0.22,
): void {
  detailNormalMap.colorSpace = THREE.NoColorSpace;
  material.userData.detailNormal = {
    scale: detailScale,
    strength: detailStrength,
    texture: detailNormalMap,
    sharedShaderKey: DETAIL_NORMAL_SHADER_CACHE_KEY,
  };
  material.customProgramCacheKey = () => DETAIL_NORMAL_SHADER_CACHE_KEY;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uDetailNormalMap = { value: detailNormalMap };
    shader.uniforms.uDetailNormalScale = { value: detailScale };
    shader.uniforms.uDetailNormalStrength = { value: detailStrength };
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
uniform sampler2D uDetailNormalMap;
uniform float uDetailNormalScale;
uniform float uDetailNormalStrength;`,
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      'normal = normalize( tbn * mapN );',
      `#ifdef USE_NORMALMAP_TANGENTSPACE
\tfloat detailDistM = length( vViewPosition );
\tfloat detailFade = smoothstep( 58.0, 14.0, detailDistM );
\tif ( detailFade > 0.01 ) {
\t\tvec3 detailMapN = texture2D( uDetailNormalMap, vNormalMapUv * uDetailNormalScale ).xyz * 2.0 - 1.0;
\t\tmapN.xy += detailMapN.xy * ( uDetailNormalStrength * detailFade );
\t}
#endif
\tnormal = normalize( tbn * mapN );`,
    );
  };
  material.needsUpdate = true;
}

export const GROUND_BAKED_SHADER_CACHE_KEY = 'nocturne-ground-baked-v1';

export interface BakedLightmapPayload {
  groundLightMap?: THREE.Texture | null;
  groundAoMap?: THREE.Texture | null;
  facadeLightMap?: THREE.Texture | null;
  tier: 'high' | 'low' | 'procedural';
}

export interface BakedLightingDiagnostics {
  activeTier: 'high' | 'low' | 'procedural';
  groundLightMapActive: boolean;
  groundAoMapActive: boolean;
  facadeLightMapActive: boolean;
  groundLightMapIntensity: number;
  groundAoIntensity: number;
  facadeLightMapIntensity: number;
  timeOfDay: NocturneTimeOfDay;
  facadeMaterialCount: number;
  worldSpaceGroundMaterialCount: number;
  groundShaderKey: string;
}

/**
 * Shared 1×1 linear neutral fallback textures so shaders never sample null/black
 * prior to async lightmap loading or on the procedural mobile fallback tier.
 */
function createNeutralBakedFallbackTexture(
  r: number,
  g: number,
  b: number,
): THREE.DataTexture {
  const data = new Uint8Array([r, g, b, 255]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

export interface NocturneMaterialLibrary {
  // Shared legacy ramp token retained for compatibility + subtle architectural edge highlights
  toonGradient: THREE.DataTexture;
  inkOutlineMat: THREE.MeshBasicMaterial;
  inkLineMat: THREE.LineBasicMaterial;
  inkLineSoftMat: THREE.LineBasicMaterial;
  // Architectural Composite, Titanium & Graphite Cladding
  limestone: THREE.MeshStandardMaterial;
  travertine: THREE.MeshStandardMaterial;
  basalt: THREE.MeshStandardMaterial;
  /** High-detail PBR door/threshold stone & metal maps. */
  architecturalStoneDetail: THREE.MeshStandardMaterial;
  architecturalMetalDetail: THREE.MeshStandardMaterial;
  polishedConcrete: THREE.MeshStandardMaterial;
  texturedConcrete: THREE.MeshStandardMaterial;
  sculptedStone: THREE.MeshStandardMaterial;
  // Aerospace Metals & Architectural Alloy Trims
  brushedSteel: THREE.MeshStandardMaterial;
  machinedSteel: THREE.MeshStandardMaterial;
  titanium: THREE.MeshStandardMaterial;
  gunmetal: THREE.MeshStandardMaterial;
  anodizedAluminium: THREE.MeshPhysicalMaterial;
  polishedMetalTrim: THREE.MeshPhysicalMaterial;
  carbonComposite: THREE.MeshPhysicalMaterial;
  bronze: THREE.MeshStandardMaterial;
  // Engineered Architectural Surfaces
  ceramicPanel: THREE.MeshPhysicalMaterial;
  facadePanel: THREE.MeshStandardMaterial;
  mattePolymer: THREE.MeshStandardMaterial;
  highDensityStructural: THREE.MeshStandardMaterial;
  // Reflective Clearcoated Architectural Glazing
  clearGlass: THREE.MeshPhysicalMaterial;
  smokedGlass: THREE.MeshPhysicalMaterial;
  frostedGlass: THREE.MeshPhysicalMaterial;
  reflectiveGlass: THREE.MeshPhysicalMaterial;
  smartGlass: THREE.MeshPhysicalMaterial;
  illuminatedGlass: THREE.MeshPhysicalMaterial;
  layeredGlassFacade: THREE.MeshPhysicalMaterial;
  // Biophilic & Environmental
  warmTimber: THREE.MeshStandardMaterial;
  darkHardwood: THREE.MeshStandardMaterial;
  foliageCanopy: THREE.MeshStandardMaterial;
  treeBark: THREE.MeshStandardMaterial;
  waterSurface: THREE.MeshPhysicalMaterial;
  // Engineered panels, roads, interiors & industrial components
  ribbedPanel: THREE.MeshStandardMaterial;
  perforatedMetal: THREE.MeshStandardMaterial;
  roadAsphalt: THREE.MeshStandardMaterial;
  sidewalkStone: THREE.MeshStandardMaterial;
  terrainGround: THREE.MeshStandardMaterial;
  parkTurf: THREE.MeshStandardMaterial;
  rubberFloor: THREE.MeshStandardMaterial;
  interiorFlooring: THREE.MeshStandardMaterial;
  ceilingAcoustic: THREE.MeshStandardMaterial;
  upholsteryFabric: THREE.MeshPhysicalMaterial;
  paintedIndustrial: THREE.MeshPhysicalMaterial;
  buildingAoMat: THREE.MeshBasicMaterial;
  horizonRidge: THREE.MeshStandardMaterial;
  // Architectural linear LED & skylight fixtures
  lightPrimaryWarm: THREE.MeshStandardMaterial;
  lightPrimaryWhite: THREE.MeshStandardMaterial;
  lightSecondarySilver: THREE.MeshStandardMaterial;
  lightSkylight: THREE.MeshStandardMaterial;
  lightAccentViolet: THREE.MeshStandardMaterial;
  lightFunctionalPath: THREE.MeshStandardMaterial;
  // Megastructure Specialties
  satinAluminium: THREE.MeshStandardMaterial;
  compositePanel: THREE.MeshStandardMaterial;
  structuralGlass: THREE.MeshPhysicalMaterial;
  darkBronzeFin: THREE.MeshStandardMaterial;
  interiorDisplayBacking: THREE.MeshStandardMaterial;
  interiorCoveWash: THREE.MeshStandardMaterial;
  // Primary purple/ultraviolet cyberpunk neon & restrained secondary accents
  neonCyan: THREE.MeshStandardMaterial;
  neonBlue: THREE.MeshStandardMaterial;
  neonAmber: THREE.MeshStandardMaterial;
  neonUltraviolet: THREE.MeshStandardMaterial;
  neonLavender: THREE.MeshStandardMaterial;
  // Pooled per-district identity materials (shared across shells, crowns, roofs & interiors)
  districtAccents: Record<MasterplanDistrictId, THREE.MeshStandardMaterial>;
  districtRoofs: Record<MasterplanDistrictId, THREE.MeshStandardMaterial>;
  districtCladding: Record<MasterplanDistrictId, THREE.MeshStandardMaterial>;
  districtFacades: Record<MasterplanDistrictId, THREE.MeshStandardMaterial>;
  districtUpholstery: Record<MasterplanDistrictId, THREE.MeshPhysicalMaterial>;
  // Outer city rings & living world
  cityTowerFacade: THREE.MeshStandardMaterial;
  arcologyCladding: THREE.MeshStandardMaterial;
  distantMonolith: THREE.MeshStandardMaterial;
  transitPodBody: THREE.MeshStandardMaterial;
  ambientCitizen: THREE.MeshStandardMaterial;
  fountainRipple: THREE.MeshStandardMaterial;
  // Segmented Obsidian Mirrorfield architectural foundation materials
  obsidianMatte: THREE.MeshStandardMaterial;
  obsidianSatinReflective: THREE.MeshPhysicalMaterial;
  obsidianEdgeTrim: THREE.MeshStandardMaterial;
  obsidianGlassInset: THREE.MeshPhysicalMaterial;
  obsidianSubBase: THREE.MeshStandardMaterial;
  obsidianInlayCyan: THREE.MeshStandardMaterial;
  obsidianInlayWarm: THREE.MeshStandardMaterial;
  obsidianInlayViolet: THREE.MeshStandardMaterial;
  // Dynamic Day / Evening / Night PBR calibration (zero rebuilds)
  applyTimeOfDay: (mode: NocturneTimeOfDay) => void;
  applyBakedLightmaps: (maps: BakedLightmapPayload) => void;
  getBakedLightingDiagnostics: () => BakedLightingDiagnostics;
  animateWater?: (timeSec: number) => void;
  estimateGpuMemoryBytes: () => number;
  getMaterialFactoryStats: () => MaterialFactoryStats;
  refreshTexturesAfterContextRestore: () => void;
  dispose: () => void;
}

function makeRng(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 4-stop stepped cel-shading ramp giving crisp sunlit / midtone / shadow bands */
function createToonGradient(stops: readonly [number, number, number, number]): THREE.DataTexture {
  const data = new Uint8Array([
    stops[0], stops[0], stops[0], 255,
    stops[1], stops[1], stops[1], 255,
    stops[2], stops[2], stops[2], 255,
    stops[3], stops[3], stops[3], 255,
  ]);
  const tex = new THREE.DataTexture(data, 4, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Precision machined architectural panel / cladding / acoustic slat Canvas2D texture */
function createIllustratedBlockTexture(options: {
  seed: number;
  baseHex: string;
  altHex: string;
  inkHex: string;
  rows: number;
  cols: number;
  repeatX: number;
  repeatY: number;
  verticalRibs?: boolean;
  hatchCount?: number;
  anisotropy: number;
  disposables: Array<{ dispose: () => void }>;
}): THREE.CanvasTexture {
  const size = 256;
  const rng = makeRng(options.seed);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = options.baseHex;
  ctx.fillRect(0, 0, size, size);

  const cellW = size / options.cols;
  const cellH = size / options.rows;
  for (let row = 0; row < options.rows; row++) {
    for (let col = 0; col < options.cols; col++) {
      const stagger = row % 2 === 1 && !options.verticalRibs ? cellW * 0.5 : 0;
      const x = (col * cellW + stagger) % size;
      const y = row * cellH;
      if (rng() > 0.38) {
        ctx.globalAlpha = 0.25 + rng() * 0.24;
        ctx.fillStyle = options.altHex;
        ctx.fillRect(x, y, cellW, cellH);
        if (x + cellW > size) ctx.fillRect(0, y, x + cellW - size, cellH);
        ctx.globalAlpha = 1;
      }
      // Subtle top bevel gleam for manufactured architectural precision
      ctx.fillStyle = 'rgba(220, 238, 255, 0.06)';
      ctx.fillRect(x, y, cellW, 2);
    }
  }

  // Fine directional brushed-alloy / micro-aggregate grain (zero wobble/paper tooth)
  for (let i = 0; i < 640; i++) {
    const px = rng() * size;
    const py = rng() * size;
    const len = options.verticalRibs ? 1 : 4 + rng() * 14;
    ctx.fillStyle = rng() > 0.5 ? 'rgba(225,240,255,0.06)' : 'rgba(8,14,24,0.08)';
    ctx.fillRect(px, py, options.verticalRibs ? 1 : len, options.verticalRibs ? 8 + rng() * 18 : 1);
  }

  // Crisp laser-straight expansion joints / vertical mullions
  ctx.strokeStyle = options.inkHex;
  ctx.globalAlpha = 0.36;
  ctx.lineWidth = options.verticalRibs ? 2 : 1.5;
  if (options.verticalRibs) {
    for (let x = 0; x < size; x += 16) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, size);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(220, 240, 255, 0.14)';
      ctx.beginPath();
      ctx.moveTo(x + 2, 0);
      ctx.lineTo(x + 2, size);
      ctx.stroke();
      ctx.strokeStyle = options.inkHex;
    }
  } else {
    for (let row = 0; row <= options.rows; row++) {
      const y = row * cellH;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
    }
    for (let row = 0; row < options.rows; row++) {
      const stagger = row % 2 === 1 ? cellW * 0.5 : 0;
      for (let col = 0; col < options.cols; col++) {
        const x = (col * cellW + stagger) % size;
        ctx.beginPath();
        ctx.moveTo(x, row * cellH);
        ctx.lineTo(x, (row + 1) * cellH);
        ctx.stroke();
      }
    }
  }
  ctx.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(options.repeatX, options.repeatY);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, options.anisotropy);
  tex.needsUpdate = true;
  options.disposables.push(tex);
  return tex;
}

/**
 * Deep graphite/basalt engineered megacity basin terrain texture with crisp
 * large-scale structural expansion seams and subtle wet metallic sheen shifts.
 */
function createIllustratedGroundWashTexture(options: {
  seed: number;
  anisotropy: number;
  disposables: Array<{ dispose: () => void }>;
}): THREE.CanvasTexture {
  const size = 512;
  const rng = makeRng(options.seed);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Strictly neutral graphite/slate-grey megacity ground plate (zero blue/violet albedo bias)
  ctx.fillStyle = '#6f6f6f';
  ctx.fillRect(0, 0, size, size);

  const washColors = ['#787878', '#636363', '#737373', '#5c5c5c', '#7e7e7e'];
  for (let i = 0; i < 36; i++) {
    const cx = rng() * size;
    const cy = rng() * size;
    const radius = 48 + rng() * 96;
    const hex = washColors[Math.floor(rng() * washColors.length)];
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const px = cx + ox;
        const py = cy + oy;
        if (px + radius < 0 || px - radius > size || py + radius < 0 || py - radius > size) continue;
        const grad = ctx.createRadialGradient(px, py, radius * 0.1, px, py, radius);
        grad.addColorStop(0, hex);
        grad.addColorStop(1, 'rgba(111,111,111,0)');
        ctx.globalAlpha = 0.26 + rng() * 0.18;
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(px, py, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.globalAlpha = 1;

  // Fine mineral grain / engineered concrete aggregate
  for (let i = 0; i < 1600; i++) {
    const px = rng() * size;
    const py = rng() * size;
    const s = 1 + rng() * 1.4;
    ctx.fillStyle = rng() > 0.5 ? 'rgba(232,232,232,0.06)' : 'rgba(26,26,26,0.09)';
    ctx.fillRect(px, py, s, s);
  }

  // Subtle urban paving joint rhythm (no distracting high-contrast aliasing lines from aerial views)
  ctx.strokeStyle = 'rgba(212,212,212,0.08)';
  ctx.lineWidth = 1.5;
  for (let g = 0; g < 4; g++) {
    const pos = (g / 4) * size;
    ctx.beginPath();
    ctx.moveTo(0, pos);
    ctx.lineTo(size, pos);
    ctx.moveTo(pos, 0);
    ctx.lineTo(pos, size);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(136,136,136,0.05)';
  ctx.fillRect(16, 16, 96, 96);
  ctx.fillRect(272, 272, 96, 96);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 16);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, Math.max(1, options.anisotropy));
  tex.needsUpdate = true;
  options.disposables.push(tex);
  return tex;
}

/**
 * Dedicated linear matte roughness map for the continuous base ground so subtle
 * mineral/stone patches catch grazing light realistically without mirroring violet sky glare.
 */
function createTerrainRoughnessTexture(options: {
  seed: number;
  anisotropy: number;
  disposables: Array<{ dispose: () => void }>;
}): THREE.CanvasTexture {
  const size = 256;
  const rng = makeRng(options.seed);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Matte stone baseline ~0.91 roughness (232 / 255)
  ctx.fillStyle = 'rgb(232,232,232)';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 48; i++) {
    const cx = rng() * size;
    const cy = rng() * size;
    const radius = 20 + rng() * 52;
    const v = 216 + Math.floor(rng() * 32); // 0.85 .. 0.97 roughness
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const px = cx + ox;
        const py = cy + oy;
        if (px + radius < 0 || px - radius > size || py + radius < 0 || py - radius > size) continue;
        const grad = ctx.createRadialGradient(px, py, radius * 0.1, px, py, radius);
        grad.addColorStop(0, `rgba(${v},${v},${v},0.45)`);
        grad.addColorStop(1, `rgba(${v},${v},${v},0)`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(px, py, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Fine mineral micro-roughness speckle
  for (let i = 0; i < 900; i++) {
    const v = 212 + Math.floor(rng() * 38);
    ctx.fillStyle = `rgba(${v},${v},${v},0.35)`;
    ctx.fillRect(rng() * size, rng() * size, 1.5, 1.5);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 16);
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = Math.min(8, Math.max(1, options.anisotropy));
  tex.needsUpdate = true;
  options.disposables.push(tex);
  return tex;
}

/** High-tech glass curtain-wall skyscraper facade with metallic spandrels, roughness variance & interior lighting */
function createIllustratedCityFacade(
  seed: number,
  anisotropy: number,
  disposables: Array<{ dispose: () => void }>,
  paletteTone: 'warm' | 'cool',
): { map: THREE.CanvasTexture; emissiveMap: THREE.CanvasTexture; ormMap: THREE.CanvasTexture; normalMap: THREE.DataTexture; roughnessMap: THREE.CanvasTexture } {
  const w = 256;
  const h = 512;
  const rng = makeRng(seed);

  const aCanvas = document.createElement('canvas');
  aCanvas.width = w;
  aCanvas.height = h;
  const aCtx = aCanvas.getContext('2d')!;

  const eCanvas = document.createElement('canvas');
  eCanvas.width = w;
  eCanvas.height = h;
  const eCtx = eCanvas.getContext('2d')!;

  const ormCanvas = document.createElement('canvas');
  ormCanvas.width = w;
  ormCanvas.height = h;
  const ormCtx = ormCanvas.getContext('2d')!;
  const hCanvas = document.createElement('canvas');
  hCanvas.width = w;
  hCanvas.height = h;
  const hCtx = hCanvas.getContext('2d')!;

  // Matte dark architectural spandrels: warm charcoal-stone (warm) or deep slate-graphite (cool)
  aCtx.fillStyle = paletteTone === 'warm' ? '#524c46' : '#323740';
  aCtx.fillRect(0, 0, w, h);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, w, h);
  // Packed ORM base: R=AO (234), G=Roughness (226 -> ~0.89 matte architectural cladding), B=Metalness (0 -> dielectric)
  ormCtx.fillStyle = 'rgb(234,226,0)';
  ormCtx.fillRect(0, 0, w, h);
  // Height base: raised mullions/spandrels (210), recessed glass (112)
  hCtx.fillStyle = 'rgb(210,210,210)';
  hCtx.fillRect(0, 0, w, h);

  const cols = 12;
  const rows = 36;
  const cw = w / cols;
  const ch = h / rows;

  for (let r = 0; r < rows; r++) {
    const isMechFloor = r % 9 === 0;
    const isAccentBand = r === 18 || r === 34;
    if (isMechFloor) {
      aCtx.fillStyle = paletteTone === 'warm' ? '#3a3530' : '#262b33';
      aCtx.fillRect(0, r * ch, w, ch * 0.72);
      aCtx.fillStyle = 'rgba(12, 14, 18, 0.48)';
      for (let ly = 2; ly < ch * 0.68; ly += 3) {
        aCtx.fillRect(0, r * ch + ly, w, 1.2);
      }
      // Mechanical louver band: matte anodized dark graphite slats (G=0.85, B=0.14)
      ormCtx.fillStyle = 'rgb(186,216,36)';
      ormCtx.fillRect(0, r * ch, w, ch * 0.72);
      hCtx.fillStyle = 'rgb(142,142,142)';
      hCtx.fillRect(0, r * ch, w, ch * 0.72);
      continue;
    }
    if (isAccentBand) {
      const bandColor = paletteTone === 'warm' ? '#a855f7' : '#7c3aed';
      eCtx.fillStyle = bandColor;
      eCtx.globalAlpha = 0.44;
      eCtx.fillRect(0, r * ch + ch * 0.74, w, 1.8);
      eCtx.globalAlpha = 1;
    }

    const floorOccupancy = isAccentBand ? 0.34 : 0.08 + rng() * 0.21;
    const isWarmFloor = rng() < 0.36;
    for (let c = 0; c < cols; c++) {
      const px = c * cw + 1.5;
      const py = r * ch + 1.8;
      const pw = cw - 3.0;
      const ph = ch - 3.4;

      // Anti-glare smoked recessed glazing: R=AO (212), G=subdued satin-matte (144 -> ~0.56), B=dielectric (12 -> ~0.05)
      ormCtx.fillStyle = 'rgb(212,144,12)';
      ormCtx.fillRect(px, py, pw, ph);
      hCtx.fillStyle = 'rgb(110,110,110)';
      hCtx.fillRect(px, py, pw, ph);

      const isLit = rng() < floorOccupancy;
      if (isLit) {
        const pick = rng();
        const litTop = pick < 0.32
          ? '#a855f7'
          : pick < 0.48
            ? '#7c3aed'
            : isWarmFloor || pick < 0.74
              ? '#d4a276'
              : '#6d84ad';
        const litBot = pick < 0.32
          ? '#6d28d9'
          : pick < 0.48
            ? '#3b155f'
            : isWarmFloor || pick < 0.74
              ? '#8c6042'
              : '#3d4c73';
        const litIntensity = 0.20 + rng() * 0.34;
        aCtx.fillStyle = paletteTone === 'warm' ? '#24202e' : '#1b1d2b';
        aCtx.fillRect(px, py, pw, ph);

        const roomGrad = eCtx.createLinearGradient(px, py, px, py + ph);
        roomGrad.addColorStop(0, litTop);
        roomGrad.addColorStop(0.6, litTop);
        roomGrad.addColorStop(1, litBot);
        eCtx.fillStyle = roomGrad;
        eCtx.globalAlpha = litIntensity;
        eCtx.fillRect(px + 0.5, py + 0.8, pw - 1, ph - 1.5);
        eCtx.globalAlpha = 1;
      } else {
        const glassGrad = aCtx.createLinearGradient(px, py, px, py + ph);
        if (paletteTone === 'warm') {
          // Dark smoked anti-glare glass contrasting matte charcoal-stone spandrels
          glassGrad.addColorStop(0, '#2a333c');
          glassGrad.addColorStop(0.5, '#1b2229');
          glassGrad.addColorStop(1, '#12161c');
        } else {
          // Deep smoked slate glazing contrasting matte graphite spandrels
          glassGrad.addColorStop(0, '#26303c');
          glassGrad.addColorStop(0.5, '#182029');
          glassGrad.addColorStop(1, '#10151c');
        }
        aCtx.fillStyle = glassGrad;
        aCtx.fillRect(px, py, pw, ph);
      }

      aCtx.fillStyle = paletteTone === 'warm' ? 'rgba(180, 172, 160, 0.08)' : 'rgba(160, 172, 186, 0.08)';
      aCtx.fillRect(px, py, pw, 1);
    }
  }

  // Matte brushed vertical trim fins (desaturated muted bronze on warm facades, matte gunmetal on cool)
  aCtx.fillStyle = paletteTone === 'warm' ? 'rgba(116, 102, 86, 0.72)' : 'rgba(84, 90, 99, 0.66)';
  ormCtx.fillStyle = 'rgb(242,190,78)';
  hCtx.fillStyle = 'rgb(248,248,248)';
  for (let c = 0; c <= cols; c += 3) {
    aCtx.fillRect(c * cw - 0.8, 0, 1.6, h);
    ormCtx.fillRect(c * cw - 0.8, 0, 1.6, h);
    hCtx.fillRect(c * cw - 0.8, 0, 1.6, h);
  }

  // Generate facade tangent-space normal map from recessed curtain-wall height buffer
  const hPixels = hCtx.getImageData(0, 0, w, h).data;
  const normalData = new Uint8Array(w * h * 4);
  const strength = 2.6;
  const sampleH = (x: number, y: number) => {
    const wx = ((x % w) + w) % w;
    const wy = ((y % h) + h) % h;
    return hPixels[(wy * w + wx) * 4] / 255;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (sampleH(x + 1, y) - sampleH(x - 1, y)) * strength;
      const dy = (sampleH(x, y + 1) - sampleH(x, y - 1)) * strength;
      const inv = 1 / Math.hypot(dx, dy, 1);
      const i = (y * w + x) * 4;
      normalData[i] = Math.round((-dx * inv * 0.5 + 0.5) * 255);
      normalData[i + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
      normalData[i + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      normalData[i + 3] = 255;
    }
  }

  const map = new THREE.CanvasTexture(aCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = Math.min(8, anisotropy);
  map.needsUpdate = true;

  const emissiveMap = new THREE.CanvasTexture(eCanvas);
  emissiveMap.wrapS = THREE.RepeatWrapping;
  emissiveMap.wrapT = THREE.RepeatWrapping;
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.anisotropy = Math.min(8, anisotropy);
  emissiveMap.needsUpdate = true;

  const ormMap = new THREE.CanvasTexture(ormCanvas);
  ormMap.wrapS = THREE.RepeatWrapping;
  ormMap.wrapT = THREE.RepeatWrapping;
  ormMap.colorSpace = THREE.NoColorSpace;
  ormMap.anisotropy = Math.min(8, anisotropy);
  ormMap.generateMipmaps = true;
  ormMap.minFilter = THREE.LinearMipmapLinearFilter;
  ormMap.magFilter = THREE.LinearFilter;
  ormMap.needsUpdate = true;

  const normalMap = new THREE.DataTexture(normalData, w, h, THREE.RGBAFormat);
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.colorSpace = THREE.NoColorSpace;
  normalMap.anisotropy = Math.min(8, anisotropy);
  normalMap.generateMipmaps = true;
  normalMap.minFilter = THREE.LinearMipmapLinearFilter;
  normalMap.magFilter = THREE.LinearFilter;
  normalMap.needsUpdate = true;

  disposables.push(map, emissiveMap, ormMap, normalMap);
  return { map, emissiveMap, ormMap, normalMap, roughnessMap: ormMap };
}

/** Deep sapphire reflective architectural urban water texture */
function createIllustratedWaterTexture(
  anisotropy: number,
  disposables: Array<{ dispose: () => void }>,
): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rng = makeRng(6123);

  const waterGrad = ctx.createLinearGradient(0, 0, size, size);
  waterGrad.addColorStop(0, '#0f3d61');
  waterGrad.addColorStop(0.5, '#155078');
  waterGrad.addColorStop(1, '#0b2d4a');
  ctx.fillStyle = waterGrad;
  ctx.fillRect(0, 0, size, size);

  // Delicate specular wave caustic bands
  for (let i = 0; i < 24; i++) {
    const cx = rng() * size;
    const cy = rng() * size;
    const r = 14 + rng() * 32;
    const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, r);
    g.addColorStop(0, 'rgba(90, 185, 225, 0.24)');
    g.addColorStop(1, 'rgba(15, 61, 97, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.strokeStyle = 'rgba(195, 232, 255, 0.22)';
  ctx.lineWidth = 1.4;
  ctx.lineCap = 'round';
  for (let i = 0; i < 48; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const len = 18 + rng() * 36;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + len * 0.5, y - 2, x + len, y);
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(32, 92, 118, 0.24)';
  ctx.lineWidth = 1.4;
  for (let i = 0; i < 24; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const len = 14 + rng() * 24;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + len * 0.5, y + 3, x + len, y);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.anisotropy = Math.min(8, Math.max(1, anisotropy));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  disposables.push(tex);
  return tex;
}

/** Seamless multi-harmonic water ripple normal map for crisp moving sky/sun/city reflections */
function createWaterNormalMap(
  anisotropy: number,
  disposables: Array<{ dispose: () => void }>,
): THREE.DataTexture {
  const size = 128;
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = (y / size) * Math.PI * 2;
    for (let x = 0; x < size; x++) {
      const u = (x / size) * Math.PI * 2;
      height[y * size + x] =
        Math.sin(u * 2 + v * 1) * 0.28 +
        Math.sin(u * 3 - v * 2 + 1.1) * 0.19 +
        Math.cos(u * 5 + v * 4 + 2.4) * 0.11 +
        Math.sin(u * 7 - v * 6 + 0.7) * 0.06;
    }
  }
  const data = new Uint8Array(size * size * 4);
  const strength = 2.6;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const l = height[y * size + ((x - 1 + size) % size)];
      const r = height[y * size + ((x + 1) % size)];
      const d = height[((y - 1 + size) % size) * size + x];
      const u = height[((y + 1) % size) * size + x];
      let nx = -(r - l) * strength;
      let ny = -(u - d) * strength;
      let nz = 1;
      const inv = 1 / Math.hypot(nx, ny, nz);
      const i = (y * size + x) * 4;
      data[i] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      data[i + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      data[i + 2] = Math.round((nz * inv * 0.5 + 0.5) * 255);
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = Math.min(8, Math.max(1, anisotropy));
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  disposables.push(tex);
  return tex;
}

/** Shared soft baked contact-AO apron texture for grounding buildings without shadow-map cost */
function createBuildingAoTexture(disposables: Array<{ dispose: () => void }>): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  // Draw soft concentric rounded-rect shadow falloff mimicking warm-ink bounce occlusion
  const layers: Array<{ pad: number; radius: number; alpha: number }> = [
    { pad: 2, radius: 22, alpha: 0.08 },
    { pad: 10, radius: 18, alpha: 0.14 },
    { pad: 18, radius: 14, alpha: 0.22 },
    { pad: 26, radius: 10, alpha: 0.34 },
  ];
  for (const l of layers) {
    const x = l.pad;
    const y = l.pad;
    const w = size - l.pad * 2;
    const h = size - l.pad * 2;
    const r = l.radius;
    ctx.fillStyle = `rgba(34, 28, 51, ${l.alpha})`;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  disposables.push(tex);
  return tex;
}


/**
 * Small, tileable tangent-space relief normal. This remains available on the toon
 * fallback path without allocating the larger PBR albedo/roughness/metalness/AO set.
 */
function createArchitecturalReliefNormalMap(options: {
  seed: number;
  metal: boolean;
  textureSize: number;
  anisotropy: number;
  disposables: Array<{ dispose: () => void }>;
}): THREE.DataTexture {
  const size = Math.max(64, Math.min(512, Math.floor(options.textureSize)));
  const noiseSize = 32;
  const rng = makeRng(options.seed);
  const grid = new Float32Array(noiseSize * noiseSize);
  for (let i = 0; i < grid.length; i++) grid[i] = rng() - 0.5;

  const sampleNoise = (x: number, y: number): number => {
    const gx = (x / size) * noiseSize;
    const gy = (y / size) * noiseSize;
    const x0 = Math.floor(gx) % noiseSize;
    const y0 = Math.floor(gy) % noiseSize;
    const x1 = (x0 + 1) % noiseSize;
    const y1 = (y0 + 1) % noiseSize;
    const fx = gx - Math.floor(gx);
    const fy = gy - Math.floor(gy);
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const a = grid[y0 * noiseSize + x0] * (1 - sx) + grid[y0 * noiseSize + x1] * sx;
    const b = grid[y1 * noiseSize + x0] * (1 - sx) + grid[y1 * noiseSize + x1] * sx;
    return a * (1 - sy) + b * sy;
  };

  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const grain = options.metal
        ? Math.sin((x / size) * Math.PI * 2 * 44) * 0.018
        : Math.sin((y / size) * Math.PI * 2 * 8) * 0.012;
      const tileX = x % 64;
      const tileY = y % 64;
      const joint = !options.metal &&
        (tileX < 2 || tileX >= 62 || tileY < 2 || tileY >= 62);
      height[y * size + x] =
        0.5 +
        sampleNoise(x, y) * (options.metal ? 0.05 : 0.085) +
        grain +
        (joint ? -0.12 : 0);
    }
  }

  const normalData = new Uint8Array(size * size * 4);
  const strength = options.metal ? 4.2 : 3.4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const left = height[y * size + ((x - 1 + size) % size)];
      const right = height[y * size + ((x + 1) % size)];
      const down = height[((y - 1 + size) % size) * size + x];
      const up = height[((y + 1) % size) * size + x];
      let nx = -(right - left) * strength;
      let ny = -(up - down) * strength;
      let nz = 1;
      const invLength = 1 / Math.hypot(nx, ny, nz);
      nx *= invLength;
      ny *= invLength;
      nz *= invLength;
      const i = (y * size + x) * 4;
      normalData[i] = Math.round((nx * 0.5 + 0.5) * 255);
      normalData[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normalData[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normalData[i + 3] = 255;
    }
  }

  const normalMap = new THREE.DataTexture(normalData, size, size, THREE.RGBAFormat);
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.repeat.set(2, 2);
  normalMap.colorSpace = THREE.NoColorSpace;
  normalMap.anisotropy = Math.min(8, Math.max(1, options.anisotropy));
  normalMap.generateMipmaps = true;
  normalMap.minFilter = THREE.LinearMipmapLinearFilter;
  normalMap.magFilter = THREE.LinearFilter;
  normalMap.needsUpdate = true;
  options.disposables.push(normalMap);
  return normalMap;
}

interface ArchitecturalPbrMapSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.DataTexture;
  bumpMap: THREE.DataTexture | null;
  /** glTF 2.0 packed ORM texture: R = AO, G = Roughness, B = Metalness (linear NoColorSpace). */
  ormMap: THREE.DataTexture;
  /** Aliases referencing the shared packed ORM texture (1/3 the GPU VRAM of 3 separate maps). */
  roughnessMap: THREE.DataTexture;
  metalnessMap: THREE.DataTexture;
  aoMap: THREE.DataTexture;
}

interface SurfacePbrMapSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.DataTexture;
  ormMap: THREE.DataTexture;
}

function makePeriodicNoiseGrid(rng: () => number, noiseSize = 32): Float32Array {
  const grid = new Float32Array(noiseSize * noiseSize);
  for (let i = 0; i < grid.length; i++) grid[i] = rng() - 0.5;
  return grid;
}

function samplePeriodicNoise(grid: Float32Array, noiseSize: number, u: number, v: number): number {
  const gx = (((u % 1) + 1) % 1) * noiseSize;
  const gy = (((v % 1) + 1) % 1) * noiseSize;
  const x0 = Math.floor(gx) % noiseSize;
  const y0 = Math.floor(gy) % noiseSize;
  const x1 = (x0 + 1) % noiseSize;
  const y1 = (y0 + 1) % noiseSize;
  const fx = gx - Math.floor(gx);
  const fy = gy - Math.floor(gy);
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = grid[y0 * noiseSize + x0] * (1 - sx) + grid[y0 * noiseSize + x1] * sx;
  const b = grid[y1 * noiseSize + x0] * (1 - sx) + grid[y1 * noiseSize + x1] * sx;
  return a * (1 - sy) + b * sy;
}

function createLinearDataTexture(
  data: Uint8Array,
  size: number,
  anisotropy: number,
  repeatX = 2,
  repeatY = 2,
): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = Math.min(8, Math.max(1, anisotropy));
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function buildNormalAndBumpFromHeight(
  height: Float32Array,
  size: number,
  strength: number,
  anisotropy: number,
  repeatX = 2,
  repeatY = 2,
  includeHeightMap = false,
): { normalMap: THREE.DataTexture; bumpMap: THREE.DataTexture | null } {
  const normalData = new Uint8Array(size * size * 4);
  const bumpData = includeHeightMap ? new Uint8Array(size * size * 4) : null;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idxH = y * size + x;
      const left = height[y * size + ((x - 1 + size) % size)];
      const right = height[y * size + ((x + 1) % size)];
      const down = height[((y - 1 + size) % size) * size + x];
      const up = height[((y + 1) % size) * size + x];
      let nx = -(right - left) * strength;
      let ny = -(up - down) * strength;
      let nz = 1;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;
      const i = idxH * 4;
      normalData[i] = Math.round((nx * 0.5 + 0.5) * 255);
      normalData[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normalData[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normalData[i + 3] = 255;

      if (bumpData) {
        const hByte = Math.max(0, Math.min(255, Math.round(height[idxH] * 255)));
        bumpData[i] = hByte;
        bumpData[i + 1] = hByte;
        bumpData[i + 2] = hByte;
        bumpData[i + 3] = 255;
      }
    }
  }
  return {
    normalMap: createLinearDataTexture(normalData, size, anisotropy, repeatX, repeatY),
    bumpMap: bumpData ? createLinearDataTexture(bumpData, size, anisotropy, repeatX, repeatY) : null,
  };
}

/** Compact tileable packed-ORM surface maps shared across architectural stone & brushed metal. */
function createArchitecturalPbrMaps(options: {
  seed: number;
  metal: boolean;
  anisotropy: number;
  textureSize: number;
  disposables: Array<{ dispose: () => void }>;
}): ArchitecturalPbrMapSet {
  const size = Math.max(64, Math.min(512, Math.floor(options.textureSize)));
  const rng = makeRng(options.seed);
  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const albedoCtx = albedoCanvas.getContext('2d');
  if (!albedoCtx) {
    throw new Error('Unable to create architectural PBR albedo canvas');
  }
  const albedo = albedoCtx.createImageData(size, size);
  const ormData = new Uint8Array(size * size * 4);
  const height = new Float32Array(size * size);
  const base = options.metal ? [144, 158, 178] : [202, 192, 174];
  const colorNoise = makePeriodicNoiseGrid(rng, 32);
  const roughNoise = makePeriodicNoiseGrid(rng, 32);
  const metalNoise = makePeriodicNoiseGrid(rng, 32);
  const aoNoise = makePeriodicNoiseGrid(rng, 16);

  const scratchSeeds = Array.from({ length: 14 }, () => ({
    x: rng(),
    y: rng(),
    len: 0.08 + rng() * 0.22,
    amp: (rng() - 0.5) * 2,
  }));

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const i = (y * size + x) * 4;
      const brushedGrain = options.metal
        ? Math.sin(u * Math.PI * 2 * 44) * 0.032 +
          Math.sin(v * Math.PI * 2 * 16 + u * Math.PI * 2 * 2) * 0.014 +
          samplePeriodicNoise(colorNoise, 32, u * 0.5, v * 4.0) * 0.055
        : Math.sin(v * Math.PI * 2 * 8) * 0.018;
      // Subtle directional micro-scratches & CNC machining marks on metal
      let scratch = 0;
      if (options.metal) {
        for (let s = 0; s < scratchSeeds.length; s++) {
          const sc = scratchSeeds[s];
          const dv = Math.abs((((v - sc.y + 0.5) % 1) + 1) % 1 - 0.5);
          const du = Math.abs((((u - sc.x + 0.5) % 1) + 1) % 1 - 0.5);
          if (dv < 0.0045 && du < sc.len) {
            scratch += (1 - du / sc.len) * sc.amp * 0.28;
          }
        }
      }
      // Faint smudge/handling roughness patch (realistic light fingerprint modulation on alloy)
      const smudge = options.metal
        ? Math.max(0, samplePeriodicNoise(aoNoise, 16, u * 1.5 + 0.2, v * 1.5 - 0.1) - 0.08) * 34
        : 0;

      const micro = samplePeriodicNoise(colorNoise, 32, u, v) * (options.metal ? 22 : 34);
      const tileX = x % 64;
      const tileY = y % 64;
      const joint = !options.metal && (tileX < 2 || tileX >= 62 || tileY < 2 || tileY >= 62);
      const metalSeam = options.metal && (tileX < 1 || tileY < 1);
      const tone = joint ? -28 : metalSeam ? -18 : micro + brushedGrain * 255 + scratch * 48;
      albedo.data[i] = Math.max(0, Math.min(255, base[0] + tone));
      albedo.data[i + 1] = Math.max(0, Math.min(255, base[1] + tone));
      albedo.data[i + 2] = Math.max(0, Math.min(255, base[2] + tone));
      albedo.data[i + 3] = 255;

      const roughSample = samplePeriodicNoise(roughNoise, 32, u, v);
      const metalSample = samplePeriodicNoise(metalNoise, 32, u, v);
      const aoSample = samplePeriodicNoise(aoNoise, 16, u, v);
      // Packed glTF ORM layout: R = AO, G = Roughness, B = Metalness
      // Matte stone centered at 228/255 (~0.894); brushed matte metal centered at 184/255 (~0.72).
      const aoVal = joint ? 160 : metalSeam ? 196 : 246 + Math.round(aoSample * 18);
      const roughVal = options.metal
        ? 184 + Math.round(roughSample * 30 + smudge * 0.45 - scratch * 12)
        : joint
          ? 246
          : 228 + Math.round(roughSample * 18);
      const metalVal = options.metal ? (metalSeam ? 172 : 212 + Math.round(metalSample * 18)) : 0;
      ormData[i] = Math.max(0, Math.min(255, aoVal));
      ormData[i + 1] = Math.max(0, Math.min(255, roughVal));
      ormData[i + 2] = Math.max(0, Math.min(255, metalVal));
      ormData[i + 3] = 255;

      height[y * size + x] = Math.max(
        0,
        Math.min(
          1,
          0.56 +
            samplePeriodicNoise(colorNoise, 32, u, v) * (options.metal ? 0.08 : 0.14) +
            brushedGrain * 0.55 +
            scratch * 0.4 +
            (joint ? -0.34 : metalSeam ? -0.18 : 0),
        ),
      );
    }
  }

  albedoCtx.putImageData(albedo, 0, 0);
  const map = new THREE.CanvasTexture(albedoCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 2);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = Math.min(8, Math.max(1, options.anisotropy));
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;

  const ormMap = createLinearDataTexture(ormData, size, options.anisotropy, 2, 2);
  const { normalMap, bumpMap } = buildNormalAndBumpFromHeight(
    height,
    size,
    options.metal ? 4.2 : 3.6,
    options.anisotropy,
    2,
    2,
    !options.metal, // Only hero stone consumes height/displacement map; metal uses normalMap only
  );
  options.disposables.push(map, ormMap, normalMap);
  if (bumpMap) options.disposables.push(bumpMap);

  return {
    map,
    normalMap,
    bumpMap,
    ormMap,
    roughnessMap: ormMap,
    metalnessMap: ormMap,
    aoMap: ormMap,
  };
}

/**
 * Material-specific seamless packed-ORM PBR map sets so asphalt, timber, turf,
 * and tree bark each carry authentic surface micro-structure (never borrowing stone blocks).
 */
function createSurfacePbrMaps(
  kind: 'timber' | 'asphalt' | 'turf' | 'bark',
  options: {
    seed: number;
    anisotropy: number;
    textureSize: number;
    repeatX: number;
    repeatY: number;
    disposables: Array<{ dispose: () => void }>;
  },
): SurfacePbrMapSet {
  const size = Math.max(64, Math.min(256, Math.floor(options.textureSize)));
  const rng = makeRng(options.seed);
  const nA = makePeriodicNoiseGrid(rng, 32);
  const nB = makePeriodicNoiseGrid(rng, 16);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const ormData = new Uint8Array(size * size * 4);
  const height = new Float32Array(size * size);

  const clampB = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const i = (y * size + x) * 4;
      const f1 = samplePeriodicNoise(nA, 32, u, v);
      const f2 = samplePeriodicNoise(nB, 16, u, v);

      if (kind === 'timber') {
        const planks = 6;
        const py = (y % (size / planks)) / (size / planks);
        const seam = py < 0.04 || ((x + Math.floor(v * planks) * 89) % 128) < 2;
        const ring = Math.sin((py * 12 + Math.sin(u * Math.PI * 4) * 0.75) * Math.PI);
        const fiber = samplePeriodicNoise(nA, 32, u * 0.5, v * 4);
        const baseR = seam ? 64 : 158 + ring * 14 + fiber * 22 + f2 * 16;
        const baseG = seam ? 42 : 114 + ring * 10 + fiber * 16 + f2 * 12;
        const baseB = seam ? 28 : 78 + ring * 6 + fiber * 11 + f2 * 8;
        img.data[i] = clampB(baseR);
        img.data[i + 1] = clampB(baseG);
        img.data[i + 2] = clampB(baseB);
        height[y * size + x] = seam ? 0.14 : 0.62 + ring * 0.1 + fiber * 0.08;
        ormData[i] = clampB(seam ? 148 : 244 + fiber * 16); // R: AO
        ormData[i + 1] = clampB(seam ? 226 : 158 + ring * 20 + f1 * 26); // G: satin wood
        ormData[i + 2] = 0; // B: dielectric
      } else if (kind === 'asphalt') {
        const grit = samplePeriodicNoise(nA, 32, u * 2, v * 2);
        const speckle = (rng() - 0.5) * 18;
        const tire = Math.exp(-Math.pow((u - 0.28) / 0.09, 2)) + Math.exp(-Math.pow((u - 0.72) / 0.09, 2));
        const crack = Math.abs(Math.sin(v * Math.PI * 2 + f2 * 1.4)) < 0.008;
        const lum = crack ? 30 : 54 + f2 * 14 + grit * 22 + speckle - tire * 6;
        img.data[i] = clampB(lum - 2);
        img.data[i + 1] = clampB(lum + 1);
        img.data[i + 2] = clampB(lum + 6);
        height[y * size + x] = crack ? 0.12 : 0.52 + grit * 0.25 + speckle * 0.006;
        ormData[i] = clampB(crack ? 124 : 232 + grit * 22); // R: AO
        ormData[i + 1] = clampB(crack ? 244 : 216 + grit * 24 - tire * 34); // G: matte tarmac w/ smoother tracks
        ormData[i + 2] = 0; // B: dielectric
      } else if (kind === 'turf') {
        const tuft = samplePeriodicNoise(nA, 32, u * 2, v * 2);
        const blade = (rng() - 0.5) * 18;
        img.data[i] = clampB(44 + f2 * 14 + tuft * 18 + blade * 0.5);
        img.data[i + 1] = clampB(96 + f2 * 20 + tuft * 26 + blade * 0.8);
        img.data[i + 2] = clampB(68 + f2 * 12 + tuft * 14 + blade * 0.4);
        height[y * size + x] = 0.5 + tuft * 0.3 + blade * 0.01;
        ormData[i] = clampB(220 + tuft * 32 + f2 * 14); // R: grass tuft AO
        ormData[i + 1] = clampB(230 + tuft * 18); // G: matte botanical roughness
        ormData[i + 2] = 0; // B: dielectric
      } else {
        // Ridged vertical tree bark
        const ridge = Math.sin(u * Math.PI * 2 * 10 + f2 * 2.2) * 0.5 + 0.5;
        const crack = ridge < 0.25;
        const lum = crack ? 36 : 68 + ridge * 24 + f1 * 18;
        img.data[i] = clampB(lum * 1.06);
        img.data[i + 1] = clampB(lum * 0.94);
        img.data[i + 2] = clampB(lum * 0.82);
        height[y * size + x] = crack ? 0.16 : 0.45 + ridge * 0.42 + f1 * 0.08;
        ormData[i] = clampB(crack ? 132 : 228 + f1 * 22);
        ormData[i + 1] = clampB(238 + f1 * 16);
        ormData[i + 2] = 0;
      }
      img.data[i + 3] = 255;
      ormData[i + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(options.repeatX, options.repeatY);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = Math.min(8, Math.max(1, options.anisotropy));
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;

  const ormMap = createLinearDataTexture(ormData, size, options.anisotropy, options.repeatX, options.repeatY);
  const normalStrength = kind === 'bark' ? 4.4 : kind === 'asphalt' ? 3.2 : kind === 'turf' ? 2.8 : 2.4;
  const { normalMap } = buildNormalAndBumpFromHeight(
    height,
    size,
    normalStrength,
    options.anisotropy,
    options.repeatX,
    options.repeatY,
    false,
  );
  options.disposables.push(map, ormMap, normalMap);
  return { map, normalMap, ormMap };
}

type EngineeredSurfaceKind =
  | 'carbon'
  | 'ceramic'
  | 'composite'
  | 'facade'
  | 'polymer'
  | 'structural'
  | 'rubber'
  | 'terrazzo'
  | 'ceiling'
  | 'fabric'
  | 'paint'
  | 'smart-glass'
  | 'illuminated-glass';

interface EngineeredPbrMapSet extends SurfacePbrMapSet {
  emissiveMap?: THREE.CanvasTexture;
}

/**
 * Compact seamless packed-ORM PBR generators for advanced futuristic architectural
 * materials — every surface gets authentic micro-detail (twill weave, chamfered ceramic
 * joints, engraved facade datum channels, fasteners, elastomer studs, acoustic slats,
 * textile warp/weft, orange-peel paint, smart frit grids, and illuminated diffuser bands).
 */
function createEngineeredPbrMaps(
  kind: EngineeredSurfaceKind,
  options: {
    seed: number;
    anisotropy: number;
    textureSize: number;
    repeatX: number;
    repeatY: number;
    disposables: Array<{ dispose: () => void }>;
  },
): EngineeredPbrMapSet {
  const size = Math.max(64, Math.min(128, Math.floor(options.textureSize)));
  const rng = makeRng(options.seed);
  const nA = makePeriodicNoiseGrid(rng, 32);
  const nB = makePeriodicNoiseGrid(rng, 16);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const ormData = new Uint8Array(size * size * 4);
  const height = new Float32Array(size * size);

  let eCanvas: HTMLCanvasElement | null = null;
  let eImg: ImageData | null = null;
  if (kind === 'illuminated-glass') {
    eCanvas = document.createElement('canvas');
    eCanvas.width = size;
    eCanvas.height = size;
    const eCtx = eCanvas.getContext('2d')!;
    eImg = eCtx.createImageData(size, size);
  }

  const clampB = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const i = (y * size + x) * 4;
      const f1 = samplePeriodicNoise(nA, 32, u, v);
      const f2 = samplePeriodicNoise(nB, 16, u, v);
      let r = 128;
      let g = 128;
      let b = 128;
      let ao = 240;
      let rough = 128;
      let metal = 0;
      let h = 0.5;

      if (kind === 'carbon') {
        // 2x2 diagonal twill carbon-fiber weave with directional fiber gloss shift
        const cell = size / 16;
        const cx = Math.floor(x / cell);
        const cy = Math.floor(y / cell);
        const lx = (x % cell) / cell;
        const ly = (y % cell) / cell;
        const isWarp = ((cx + cy) & 2) === 0;
        const crown = isWarp ? Math.sin(ly * Math.PI) : Math.sin(lx * Math.PI);
        const strand = isWarp ? Math.sin(lx * Math.PI * 6) * 4 : Math.sin(ly * Math.PI * 6) * 4;
        const base = isWarp ? 26 + crown * 22 : 16 + crown * 16;
        r = base + strand * 0.4 + f1 * 6;
        g = base + 3 + strand * 0.4 + f1 * 6;
        b = base + 8 + strand * 0.5 + f1 * 6;
        h = 0.25 + crown * 0.65;
        ao = 165 + crown * 85;
        rough = isWarp ? 186 + (1 - crown) * 30 : 206 + (1 - crown) * 28;
        metal = isWarp ? 34 : 18;
      } else if (kind === 'ceramic') {
        // Rectified matte architectural ceramic tiles with micro-chamfer joints & subtle glaze variation
        const cols = 4;
        const rows = 4;
        const fx = (u * cols) % 1;
        const fy = (v * rows) % 1;
        const edge = Math.min(fx, 1 - fx, fy, 1 - fy);
        const joint = edge < 0.025;
        const bevel = !joint && edge < 0.06;
        const glazeVar = samplePeriodicNoise(nB, 16, Math.floor(u * cols) / cols, Math.floor(v * rows) / rows) * 12;
        const lum = joint ? 124 : 208 + glazeVar + f1 * 6 + (bevel ? 3 : 0);
        r = lum + 2;
        g = lum + 1;
        b = lum - 2;
        h = joint ? 0.14 : bevel ? 0.52 + (edge - 0.025) * 8 : 0.8 + f1 * 0.03;
        ao = joint ? 148 : bevel ? 222 : 248;
        rough = joint ? 242 : 206 + Math.abs(f2) * 28;
        metal = 0;
      } else if (kind === 'composite') {
        // Matte painted architectural composite cladding with staggered flush seams & muted micro-fasteners
        const cols = 2;
        const rows = 4;
        const rowIdx = Math.floor(v * rows);
        const shiftU = rowIdx % 2 === 1 ? 0.5 : 0;
        const fx = ((u + shiftU) * cols) % 1;
        const fy = (v * rows) % 1;
        const edge = Math.min(fx, 1 - fx, fy, 1 - fy);
        const seam = edge < 0.02;
        const wear = !seam && edge < 0.055;
        const rivetDist = Math.min(
          Math.hypot(fx - 0.08, fy - 0.12),
          Math.hypot(fx - 0.92, fy - 0.12),
          Math.hypot(fx - 0.08, fy - 0.88),
          Math.hypot(fx - 0.92, fy - 0.88),
        );
        const rivet = rivetDist < 0.026;
        const panelTone = (Math.sin(rowIdx * 2.1 + Math.floor((u + shiftU) * cols) * 1.7) * 0.5 + 0.5) * 16;
        const grain = Math.sin(u * Math.PI * 2 * 36) * 2.0 + f1 * 12;
        const base = seam ? 82 : rivet ? 106 : 188 + panelTone + grain + (wear ? 4 : 0);
        r = base;
        g = base;
        b = base - 1;
        h = seam ? 0.12 : rivet ? 0.28 : wear ? 0.7 : 0.62 + f1 * 0.05;
        ao = seam ? 140 : rivet ? 175 : 244 + f2 * 10;
        rough = seam ? 240 : wear ? 196 : 206 + f1 * 24;
        // Matte dielectric panel faces; subtle brushed micro-fasteners only
        metal = seam ? 12 : rivet ? 120 : 8 + f2 * 4;
      } else if (kind === 'facade') {
        // Matte dielectric architectural facade panel with datum grooves & muted louver vents
        const fx = (u * 2) % 1;
        const fy = (v * 2) % 1;
        const border = Math.min(fx, 1 - fx, fy, 1 - fy);
        const seam = border < 0.022;
        const techGroove = Math.abs(fy - 0.32) < 0.012 || (fx > 0.14 && fx < 0.86 && Math.abs(fy - 0.74) < 0.01);
        const ventBand = fx > 0.18 && fx < 0.82 && fy > 0.78 && fy < 0.9 && ((Math.floor(y) % 4) < 2);
        const base = seam ? 78 : ventBand ? 94 : techGroove ? 122 : 194 + f2 * 14 + f1 * 10;
        r = base;
        g = base;
        b = base - 1;
        h = seam ? 0.1 : ventBand ? 0.24 : techGroove ? 0.36 : 0.68 + f1 * 0.04;
        ao = seam ? 136 : ventBand ? 152 : techGroove ? 186 : 246;
        rough = seam ? 242 : ventBand ? 216 : techGroove ? 208 : 208 + f1 * 22;
        metal = seam ? 8 : ventBand ? 84 : 6;
      } else if (kind === 'polymer') {
        // Fine micro-bead soft-touch matte polymer
        const bead = Math.sin(u * Math.PI * 2 * 48) * Math.sin(v * Math.PI * 2 * 48) * 0.06;
        const spec = (rng() - 0.5) * 10;
        const base = 54 + f2 * 10 + f1 * 10 + spec;
        r = base - 2;
        g = base + 1;
        b = base + 7;
        h = 0.5 + bead + f1 * 0.14;
        ao = 236 + f1 * 18;
        rough = 216 + f1 * 22;
        metal = 0;
      } else if (kind === 'structural') {
        // High-density reinforced graphite structural core with recessed expansion seams & wear edges
        const fx = (u * 2) % 1;
        const fy = (v * 2) % 1;
        const edge = Math.min(fx, 1 - fx, fy, 1 - fy);
        const seam = edge < 0.025;
        const wear = !seam && edge < 0.06;
        const agg = (rng() - 0.5) * 14;
        const base = seam ? 22 : wear ? 56 : 42 + f2 * 12 + f1 * 14 + agg * 0.6;
        r = base - 1;
        g = base + 1;
        b = base + 4;
        h = seam ? 0.08 : 0.56 + f1 * 0.18 + (wear ? 0.08 : 0);
        ao = seam ? 128 : 234 + f1 * 20;
        rough = seam ? 246 : wear ? 206 : 220 + f1 * 20;
        metal = 0;
      } else if (kind === 'rubber') {
        // Anti-slip micro-studded / flecked dark elastomer floor
        const cells = 12;
        const lx = (u * cells) % 1 - 0.5;
        const ly = (v * cells) % 1 - 0.5;
        const stud = Math.hypot(lx, ly) < 0.24;
        const fleck = rng() > 0.96 ? 34 : 0;
        const base = (stud ? 44 : 30) + fleck + f1 * 8;
        r = base;
        g = base + 2;
        b = base + 6;
        h = stud ? 0.78 : 0.34 + f1 * 0.08;
        ao = stud ? 248 : 196;
        rough = stud ? 196 : 228;
        metal = 0;
      } else if (kind === 'terrazzo') {
        // Satin architectural interior terrazzo flooring with controlled mineral flecks & hairline seams
        const seam = (x % 64) < 1 || (y % 64) < 1;
        const pick = rng();
        const fleckBoost = pick > 0.97 ? 42 : pick > 0.93 ? -26 : 0;
        const base = seam ? 112 : 178 + f2 * 14 + f1 * 10 + fleckBoost;
        r = base - 2;
        g = base + 1;
        b = base + 8;
        h = seam ? 0.2 : 0.62 + f1 * 0.04;
        ao = seam ? 172 : 246;
        rough = seam ? 210 : 88 + f1 * 28;
        metal = 0;
      } else if (kind === 'ceiling') {
        // Slatted linear acoustic baffle ceiling with deep shadow channels
        const slats = 8;
        const sy = (v * slats) % 1;
        const inGap = sy < 0.32;
        const microPerf = !inGap && (x % 6 < 2) && (y % 6 < 2);
        const base = inGap ? 22 : microPerf ? 54 : 84 + f1 * 10;
        r = base - 3;
        g = base + 1;
        b = base + 9;
        h = inGap ? 0.08 : microPerf ? 0.42 : 0.82;
        ao = inGap ? 112 : microPerf ? 186 : 244;
        rough = inGap ? 245 : 216 + f1 * 18;
        metal = 0;
      } else if (kind === 'fabric') {
        // Architectural woven upholstery textile with soft warp/weft thread normal
        const tx = Math.sin(u * Math.PI * 2 * 24);
        const ty = Math.sin(v * Math.PI * 2 * 24);
        const weave = (Math.floor(x / 2) + Math.floor(y / 2)) % 2 === 0 ? tx : ty;
        const base = 136 + weave * 20 + f2 * 16 + f1 * 10;
        r = base - 4;
        g = base + 1;
        b = base + 12;
        h = 0.5 + weave * 0.28 + f1 * 0.06;
        ao = 212 + weave * 34;
        rough = 228 + weave * 16;
        metal = 0;
      } else if (kind === 'paint') {
        // Matte powder-coated industrial chassis with subtle micro-normal
        const peel = samplePeriodicNoise(nA, 32, u * 3, v * 3) * 0.16;
        const wearMask = f2 > 0.28 ? 10 : 0;
        const seam = (x % 64) < 1 || (y % 64) < 1;
        const base = seam ? 34 : 72 + f1 * 10 + wearMask;
        r = base - 1;
        g = base + 1;
        b = base + 5;
        h = seam ? 0.15 : 0.58 + peel;
        ao = seam ? 150 : 242;
        rough = seam ? 236 : 196 + peel * 45;
        metal = 12;
      } else if (kind === 'smart-glass') {
        // Anti-glare smoked electrochromic smart glass with fine micro-frit conductive grid
        const gridLine = (x % 16) === 0 || (y % 16) === 0;
        const tint = 62 + f2 * 16;
        r = gridLine ? 108 : tint * 0.85;
        g = gridLine ? 128 : tint * 1.0;
        b = gridLine ? 148 : tint * 1.18;
        h = gridLine ? 0.62 : 0.48;
        ao = 248;
        rough = gridLine ? 172 : 118 + Math.abs(f1) * 24;
        metal = gridLine ? 62 : 10;
      } else {
        // illuminated-glass: anti-glare smoked glazing with selective horizontal light diffusers
        const row = (v * 6) % 1;
        const band = row > 0.42 && row < 0.54;
        const mullion = (u * 3) % 1 < 0.045;
        r = mullion ? 42 : band ? 176 : 56 + f1 * 10;
        g = mullion ? 48 : band ? 202 : 76 + f1 * 12;
        b = mullion ? 58 : band ? 222 : 98 + f1 * 14;
        h = mullion ? 0.82 : band ? 0.56 : 0.46;
        ao = mullion ? 236 : 248;
        rough = mullion ? 196 : band ? 148 : 118;
        metal = mullion ? 92 : 10;
        if (eImg) {
          const glow = !mullion && band ? 1 : !mullion && row > 0.34 && row < 0.62 ? 0.22 : 0;
          eImg.data[i] = clampB(glow * 148);
          eImg.data[i + 1] = clampB(glow * 218);
          eImg.data[i + 2] = clampB(glow * 255);
          eImg.data[i + 3] = 255;
        }
      }

      img.data[i] = clampB(r);
      img.data[i + 1] = clampB(g);
      img.data[i + 2] = clampB(b);
      img.data[i + 3] = 255;
      ormData[i] = clampB(ao);
      ormData[i + 1] = clampB(rough);
      ormData[i + 2] = clampB(metal);
      ormData[i + 3] = 255;
      height[y * size + x] = Math.max(0, Math.min(1, h));
    }
  }

  ctx.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(options.repeatX, options.repeatY);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = Math.min(8, Math.max(1, options.anisotropy));
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;

  const ormMap = createLinearDataTexture(ormData, size, options.anisotropy, options.repeatX, options.repeatY);
  const normalStrength =
    kind === 'carbon' || kind === 'ceiling'
      ? 4.0
      : kind === 'rubber' || kind === 'fabric'
        ? 3.4
        : kind === 'composite' || kind === 'facade' || kind === 'ceramic'
          ? 2.8
          : kind === 'smart-glass' || kind === 'illuminated-glass'
            ? 1.4
            : 2.2;
  const { normalMap } = buildNormalAndBumpFromHeight(
    height,
    size,
    normalStrength,
    options.anisotropy,
    options.repeatX,
    options.repeatY,
    false,
  );
  options.disposables.push(map, ormMap, normalMap);

  let emissiveMap: THREE.CanvasTexture | undefined;
  if (eCanvas && eImg) {
    const eCtx = eCanvas.getContext('2d')!;
    eCtx.putImageData(eImg, 0, 0);
    emissiveMap = new THREE.CanvasTexture(eCanvas);
    emissiveMap.wrapS = THREE.RepeatWrapping;
    emissiveMap.wrapT = THREE.RepeatWrapping;
    emissiveMap.repeat.set(options.repeatX, options.repeatY);
    emissiveMap.colorSpace = THREE.SRGBColorSpace;
    emissiveMap.anisotropy = Math.min(8, Math.max(1, options.anisotropy));
    emissiveMap.generateMipmaps = true;
    emissiveMap.minFilter = THREE.LinearMipmapLinearFilter;
    emissiveMap.magFilter = THREE.LinearFilter;
    emissiveMap.needsUpdate = true;
    options.disposables.push(emissiveMap);
  }
  return { map, normalMap, ormMap, emissiveMap };
}

/** Staggered perforated circular grille alpha cutout map (linear NoColorSpace). */
function createPerforatedAlphaTexture(
  anisotropy: number,
  disposables: Array<{ dispose: () => void }>,
): THREE.DataTexture {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  const cells = 12;
  const step = size / cells;
  const holeR = step * 0.28;
  for (let y = 0; y < size; y++) {
    const row = Math.floor(y / step);
    const ly = (y % step) - step * 0.5;
    for (let x = 0; x < size; x++) {
      const stagger = row % 2 === 1 ? step * 0.5 : 0;
      const lx = ((x + stagger) % step) - step * 0.5;
      const border = x < 3 || x >= size - 3 || y < 3 || y >= size - 3;
      const d = Math.hypot(lx, ly);
      const a = border ? 255 : d < holeR ? 0 : 255;
      const i = (y * size + x) * 4;
      data[i] = a;
      data[i + 1] = a;
      data[i + 2] = a;
      data[i + 3] = 255;
    }
  }
  const tex = createLinearDataTexture(data, size, anisotropy, 2, 2);
  disposables.push(tex);
  return tex;
}

/** Subtle clearcoat roughness micro-variation map for glazing & coated metallic hulls. */
function createClearcoatRoughnessTexture(
  anisotropy: number,
  disposables: Array<{ dispose: () => void }>,
): THREE.DataTexture {
  const size = 128;
  const rng = makeRng(44109);
  const grid = makePeriodicNoiseGrid(rng, 16);
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = samplePeriodicNoise(grid, 16, x / size, y / size);
      const v = Math.max(0, Math.min(255, Math.round(22 + n * 30)));
      const i = (y * size + x) * 4;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  const tex = createLinearDataTexture(data, size, anisotropy, 2, 2);
  disposables.push(tex);
  return tex;
}

/** High-frequency isotropic micro-detail normal map shared by close-up hero materials. */
function createMicroDetailNormalTexture(
  anisotropy: number,
  disposables: Array<{ dispose: () => void }>,
): THREE.DataTexture {
  const size = 128;
  const rng = makeRng(99371);
  const grid = makePeriodicNoiseGrid(rng, 32);
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      height[y * size + x] =
        0.5 +
        samplePeriodicNoise(grid, 32, (x / size) * 2, (y / size) * 2) * 0.25 +
        (rng() - 0.5) * 0.08;
    }
  }
  const { normalMap } = buildNormalAndBumpFromHeight(height, size, 2.2, anisotropy, 1, 1, false);
  disposables.push(normalMap);
  return normalMap;
}

export function createNocturneMaterialLibrary(
  maxAnisotropy = 4,
  options: { pbrTextureSize?: number; glassTier?: ArchitecturalGlassTier } = {},
): NocturneMaterialLibrary {
  const registry = new PbrResourceRegistry();
  const disposables: Array<{ dispose: () => void }> = [];
  const packedOrmTextures = new Set<THREE.Texture>();
  let detailNormalMaterials = 0;
  const track = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };
  const registerTexture = <T extends THREE.Texture>(key: string, factory: () => T): T =>
    registry.acquire(key, () => {
      const tex = factory();
      disposables.push(tex);
      return tex;
    });

  // Crisp 4-band legacy ramp buffer kept for compatibility with callers referencing toonGradient
  const dayPreset = NOCTURNE_LIGHTING_PRESETS.day;
  const toonGradient = registerTexture('core:toon-gradient', () => createToonGradient(dayPreset.toonRampStops));

  const inkOutlineMat = track(
    new THREE.MeshBasicMaterial({
      color: dayPreset.inkOutlineHex,
      side: THREE.BackSide,
    }),
  );
  const inkLineMat = track(
    new THREE.LineBasicMaterial({
      color: 0x221c33,
      transparent: true,
      opacity: 0.72,
    }),
  );
  const inkLineSoftMat = track(
    new THREE.LineBasicMaterial({
      color: 0x2a233d,
      transparent: true,
      opacity: 0.42,
    }),
  );

  const makePbr = (params: THREE.MeshStandardMaterialParameters) =>
    track(
      new THREE.MeshStandardMaterial({
        roughness: 0.56,
        metalness: 0.0,
        ...params,
      }),
    );
  const makeGlass = (params: THREE.MeshPhysicalMaterialParameters) =>
    track(
      new THREE.MeshPhysicalMaterial({
        roughness: 0.42,
        metalness: 0.06,
        clearcoat: 0.0,
        clearcoatRoughness: 0.48,
        ior: 1.52,
        reflectivity: 0.22,
        envMapIntensity: 0.34,
        transparent: true,
        depthWrite: false,
        ...params,
      }),
    );

  const pbrTextureSize = Math.max(
    0,
    Math.min(512, Math.floor(options.pbrTextureSize ?? 256)),
  );
  const surfaceTexSize = pbrTextureSize >= 64 ? Math.min(256, pbrTextureSize) : 0;
  const engTexSize = pbrTextureSize >= 64 ? Math.min(128, pbrTextureSize) : 0;
  const glassTier: ArchitecturalGlassTier = options.glassTier ?? (pbrTextureSize >= 256 ? 'ultra' : pbrTextureSize >= 128 ? 'physical' : 'standard');

  let architecturalStoneDetail: THREE.MeshStandardMaterial;
  let architecturalMetalDetail: THREE.MeshStandardMaterial;
  let architecturalStoneNormalMap: THREE.DataTexture;
  let architecturalMetalNormalMap: THREE.DataTexture;
  let sharedStoneMaps: ArchitecturalPbrMapSet | null = null;
  let sharedMetalMaps: ArchitecturalPbrMapSet | null = null;
  let microDetailNormalTex: THREE.DataTexture | null = null;

  if (pbrTextureSize >= 64) {
    const architecturalStoneMaps = createArchitecturalPbrMaps({
      seed: 17831,
      metal: false,
      anisotropy: maxAnisotropy,
      textureSize: pbrTextureSize,
      disposables,
    });
    const architecturalMetalMaps = createArchitecturalPbrMaps({
      seed: 28963,
      metal: true,
      anisotropy: maxAnisotropy,
      textureSize: pbrTextureSize,
      disposables,
    });
    sharedStoneMaps = architecturalStoneMaps;
    sharedMetalMaps = architecturalMetalMaps;
    packedOrmTextures.add(architecturalStoneMaps.ormMap);
    packedOrmTextures.add(architecturalMetalMaps.ormMap);
    architecturalStoneNormalMap = architecturalStoneMaps.normalMap;
    architecturalMetalNormalMap = architecturalMetalMaps.normalMap;
    microDetailNormalTex = registerTexture('detail:micro-normal', () =>
      createMicroDetailNormalTexture(maxAnisotropy, disposables),
    );

    // Hero close-up stone: matte mineral PBR stack + packed ORM + selective displacement relief
    architecturalStoneDetail = track(new THREE.MeshStandardMaterial({
      color: 0x565a62,
      map: architecturalStoneMaps.map,
      normalMap: architecturalStoneMaps.normalMap,
      normalScale: new THREE.Vector2(0.38, 0.38),
      ...(architecturalStoneMaps.bumpMap
        ? {
            bumpMap: architecturalStoneMaps.bumpMap,
            bumpScale: 0.012,
            displacementMap: architecturalStoneMaps.bumpMap,
            displacementScale: 0.014,
            displacementBias: -0.007,
          }
        : {}),
      roughness: 0.96,
      roughnessMap: architecturalStoneMaps.roughnessMap,
      metalness: 0.0,
      metalnessMap: architecturalStoneMaps.metalnessMap,
      aoMap: architecturalStoneMaps.aoMap,
      aoMapIntensity: 0.48,
      envMapIntensity: 0.14,
    }));
    attachDetailNormalMap(architecturalStoneDetail, microDetailNormalTex, 8.0, 0.26);
    detailNormalMaterials += 1;

    // Matte brushed architectural metal calibrated against ORM G mean (~184/255 = 0.72)
    architecturalMetalDetail = track(new THREE.MeshStandardMaterial({
      color: 0x70757d,
      map: architecturalMetalMaps.map,
      normalMap: architecturalMetalMaps.normalMap,
      normalScale: new THREE.Vector2(0.28, 0.28),
      roughness: 0.96,
      roughnessMap: architecturalMetalMaps.roughnessMap,
      metalness: 0.62,
      metalnessMap: architecturalMetalMaps.metalnessMap,
      aoMap: architecturalMetalMaps.aoMap,
      aoMapIntensity: 0.38,
      envMapIntensity: 0.28,
    }));
    attachDetailNormalMap(architecturalMetalDetail, microDetailNormalTex, 10.0, 0.18);
    detailNormalMaterials += 1;
  } else {
    architecturalStoneNormalMap = createArchitecturalReliefNormalMap({
      seed: 17831,
      metal: false,
      textureSize: 64,
      anisotropy: Math.min(2, maxAnisotropy),
      disposables,
    });
    architecturalMetalNormalMap = createArchitecturalReliefNormalMap({
      seed: 28963,
      metal: true,
      textureSize: 64,
      anisotropy: Math.min(2, maxAnisotropy),
      disposables,
    });
    architecturalStoneDetail = makePbr({ color: 0x565a62, roughness: 0.90, metalness: 0.0, envMapIntensity: 0.14 });
    architecturalMetalDetail = makePbr({ color: 0x70757d, roughness: 0.72, metalness: 0.52, envMapIntensity: 0.28 });
  }

  const STONE_ROUGH_MEAN = 228 / 255;
  const METAL_ROUGH_MEAN = 184 / 255;
  const withPbrNormal = <T extends THREE.MeshStandardMaterial>(
    material: T,
    normalMap: THREE.DataTexture,
    strength: number,
  ): T => {
    material.normalMap = normalMap;
    material.normalScale = new THREE.Vector2(strength, strength);
    material.needsUpdate = true;
    return material;
  };
  const withStonePbr = <T extends THREE.MeshStandardMaterial>(
    material: T,
    normalStrength: number,
    aoIntensity = 0.28,
  ): T => {
    material.normalMap = architecturalStoneNormalMap;
    material.normalScale = new THREE.Vector2(normalStrength, normalStrength);
    if (sharedStoneMaps) {
      material.roughnessMap = sharedStoneMaps.ormMap;
      material.roughness = Math.min(1, material.roughness / STONE_ROUGH_MEAN);
      material.aoMap = sharedStoneMaps.ormMap;
      material.aoMapIntensity = aoIntensity;
    }
    material.needsUpdate = true;
    return material;
  };
  const withMetalPbr = <T extends THREE.MeshStandardMaterial>(
    material: T,
    normalStrength: number,
    aoIntensity = 0.26,
  ): T => {
    material.normalMap = architecturalMetalNormalMap;
    material.normalScale = new THREE.Vector2(normalStrength, normalStrength);
    if (sharedMetalMaps) {
      material.roughnessMap = sharedMetalMaps.ormMap;
      material.roughness = Math.min(1, material.roughness / METAL_ROUGH_MEAN);
      material.metalnessMap = sharedMetalMaps.ormMap;
      material.aoMap = sharedMetalMaps.ormMap;
      material.aoMapIntensity = aoIntensity;
    }
    material.needsUpdate = true;
    return material;
  };

  // Architectural cladding & composite panel albedo textures
  const limeTex = registerTexture('albedo:limestone', () =>
    createIllustratedBlockTexture({
      seed: 1011,
      baseHex: '#d8e2ee',
      altHex: '#c6d3e3',
      inkHex: '#4f627a',
      rows: 4,
      cols: 2,
      repeatX: 2,
      repeatY: 2,
      anisotropy: maxAnisotropy,
      disposables,
    }),
  );
  const travTex = registerTexture('albedo:travertine', () =>
    createIllustratedBlockTexture({
      seed: 2023,
      baseHex: '#b8c6d8',
      altHex: '#9fb0c4',
      inkHex: '#344459',
      rows: 6,
      cols: 2,
      repeatX: 2,
      repeatY: 2,
      anisotropy: maxAnisotropy,
      disposables,
    }),
  );
  const concTex = registerTexture('albedo:concrete', () =>
    createIllustratedBlockTexture({
      seed: 3037,
      baseHex: '#333f54',
      altHex: '#293447',
      inkHex: '#121926',
      rows: 4,
      cols: 2,
      repeatX: 2,
      repeatY: 2,
      anisotropy: maxAnisotropy,
      disposables,
    }),
  );
  const ribbedTex = registerTexture('albedo:ribbed', () =>
    createIllustratedBlockTexture({
      seed: 4049,
      baseHex: '#73859e',
      altHex: '#5c6e87',
      inkHex: '#1b2638',
      rows: 4,
      cols: 4,
      repeatX: 3,
      repeatY: 2,
      verticalRibs: true,
      anisotropy: maxAnisotropy,
      disposables,
    }),
  );

  // Material-specific dedicated PBR sets (timber, asphalt, turf, bark)
  const timberMaps = surfaceTexSize >= 64
    ? createSurfacePbrMaps('timber', { seed: 5059, anisotropy: maxAnisotropy, textureSize: surfaceTexSize, repeatX: 2, repeatY: 2, disposables })
    : null;
  const asphaltMaps = surfaceTexSize >= 64
    ? createSurfacePbrMaps('asphalt', { seed: 6067, anisotropy: maxAnisotropy, textureSize: surfaceTexSize, repeatX: 6, repeatY: 2, disposables })
    : null;
  const turfMaps = surfaceTexSize >= 64
    ? createSurfacePbrMaps('turf', { seed: 9421, anisotropy: maxAnisotropy, textureSize: surfaceTexSize, repeatX: 3, repeatY: 3, disposables })
    : null;
  const barkMaps = surfaceTexSize >= 64
    ? createSurfacePbrMaps('bark', { seed: 9511, anisotropy: maxAnisotropy, textureSize: Math.min(128, surfaceTexSize), repeatX: 2, repeatY: 3, disposables })
    : null;
  for (const s of [timberMaps, asphaltMaps, turfMaps, barkMaps]) {
    if (s) packedOrmTextures.add(s.ormMap);
  }

  const perforatedAlphaTex = registerTexture('alpha:perforated-grille', () =>
    createPerforatedAlphaTexture(maxAnisotropy, disposables),
  );
  // Skip redundant clearcoat roughness micro-map on standard/mobile/software tiers.
  const useClearcoatMicroMap = glassTier !== 'standard';
  const clearcoatRoughTex = useClearcoatMicroMap
    ? registerTexture('clearcoat:micro-roughness', () =>
        createClearcoatRoughnessTexture(maxAnisotropy, disposables),
      )
    : null;
  const clearcoatMapParam = clearcoatRoughTex ? { clearcoatRoughnessMap: clearcoatRoughTex } : {};

  const waterTex = registerTexture('albedo:water', () => createIllustratedWaterTexture(maxAnisotropy, disposables));
  const waterNormalMap = registerTexture('normal:water', () => createWaterNormalMap(maxAnisotropy, disposables));
  const cityFacadeTex = createIllustratedCityFacade(7741, maxAnisotropy, disposables, 'warm');
  const arcologyFacadeTex = createIllustratedCityFacade(8821, maxAnisotropy, disposables, 'cool');
  packedOrmTextures.add(cityFacadeTex.ormMap);
  packedOrmTextures.add(arcologyFacadeTex.ormMap);

  // Engineered futuristic PBR map sets (compact 128px, packed ORM, zero software-GL bloat)
  const makeEng = (kind: EngineeredSurfaceKind, seed: number, rx: number, ry: number) => {
    if (engTexSize < 64) return null;
    const set = createEngineeredPbrMaps(kind, {
      seed,
      anisotropy: maxAnisotropy,
      textureSize: engTexSize,
      repeatX: rx,
      repeatY: ry,
      disposables,
    });
    packedOrmTextures.add(set.ormMap);
    return set;
  };
  const carbonMaps = makeEng('carbon', 12011, ARCHITECTURAL_UV_SCALE_TABLE.carbonComposite.repeatX, ARCHITECTURAL_UV_SCALE_TABLE.carbonComposite.repeatY);
  const ceramicMaps = makeEng('ceramic', 12043, ARCHITECTURAL_UV_SCALE_TABLE.ceramicPanel.repeatX, ARCHITECTURAL_UV_SCALE_TABLE.ceramicPanel.repeatY);
  const compositeMaps = makeEng('composite', 12071, ARCHITECTURAL_UV_SCALE_TABLE.compositeCladding.repeatX, ARCHITECTURAL_UV_SCALE_TABLE.compositeCladding.repeatY);
  const facadeMaps = makeEng('facade', 12107, ARCHITECTURAL_UV_SCALE_TABLE.facadePanel.repeatX, ARCHITECTURAL_UV_SCALE_TABLE.facadePanel.repeatY);
  const polymerMaps = makeEng('polymer', 12149, ARCHITECTURAL_UV_SCALE_TABLE.mattePolymer.repeatX, ARCHITECTURAL_UV_SCALE_TABLE.mattePolymer.repeatY);
  const structuralMaps = makeEng('structural', 12197, ARCHITECTURAL_UV_SCALE_TABLE.highDensityStructural.repeatX, ARCHITECTURAL_UV_SCALE_TABLE.highDensityStructural.repeatY);
  const rubberMaps = makeEng('rubber', 12239, ARCHITECTURAL_UV_SCALE_TABLE.rubberFloor.repeatX, ARCHITECTURAL_UV_SCALE_TABLE.rubberFloor.repeatY);
  const terrazzoMaps = makeEng('terrazzo', 12281, ARCHITECTURAL_UV_SCALE_TABLE.interiorFlooring.repeatX, ARCHITECTURAL_UV_SCALE_TABLE.interiorFlooring.repeatY);
  const ceilingMaps = makeEng('ceiling', 12323, ARCHITECTURAL_UV_SCALE_TABLE.ceilingAcoustic.repeatX, ARCHITECTURAL_UV_SCALE_TABLE.ceilingAcoustic.repeatY);
  const fabricMaps = makeEng('fabric', 12373, ARCHITECTURAL_UV_SCALE_TABLE.upholsteryFabric.repeatX, ARCHITECTURAL_UV_SCALE_TABLE.upholsteryFabric.repeatY);
  const paintMaps = makeEng('paint', 12413, ARCHITECTURAL_UV_SCALE_TABLE.paintedIndustrial.repeatX, ARCHITECTURAL_UV_SCALE_TABLE.paintedIndustrial.repeatY);
  const smartGlassMaps = makeEng('smart-glass', 12457, ARCHITECTURAL_UV_SCALE_TABLE.smartGlass.repeatX, ARCHITECTURAL_UV_SCALE_TABLE.smartGlass.repeatY);
  const illuminatedGlassMaps = makeEng('illuminated-glass', 12491, ARCHITECTURAL_UV_SCALE_TABLE.illuminatedGlass.repeatX, ARCHITECTURAL_UV_SCALE_TABLE.illuminatedGlass.repeatY);

  // Matte architectural stone & concrete cladding (metalness 0.0, roughness 0.84–0.94, low env glare)
  const limestone = withStonePbr(
    makePbr({ color: 0xa8acb0, map: limeTex, roughness: 0.88, metalness: 0.0, envMapIntensity: 0.14 }),
    0.26,
    0.38,
  );
  const travertine = withStonePbr(
    makePbr({ color: 0x93979c, map: travTex, roughness: 0.86, metalness: 0.0, envMapIntensity: 0.15 }),
    0.24,
    0.36,
  );
  const basalt = withStonePbr(
    makePbr({ color: 0x32353b, map: concTex, roughness: 0.90, metalness: 0.0, envMapIntensity: 0.12 }),
    0.28,
    0.42,
  );
  const polishedConcrete = withStonePbr(
    makePbr({ color: 0x55585e, map: concTex, roughness: 0.84, metalness: 0.0, envMapIntensity: 0.14 }),
    0.18,
    0.32,
  );
  const texturedConcrete = withStonePbr(
    makePbr({ color: 0x5e5c59, map: concTex, roughness: 0.93, metalness: 0.0, envMapIntensity: 0.10 }),
    0.26,
    0.40,
  );
  const sculptedStone = withStonePbr(
    makePbr({ color: 0x4d5056, map: concTex, roughness: 0.90, metalness: 0.0, envMapIntensity: 0.12 }),
    0.28,
    0.38,
  );

  // Restrained brushed & matte architectural metals (high roughness, desaturated, zero chrome sheen)
  const brushedSteel = withMetalPbr(
    makePbr({ color: 0x6d7279, roughness: 0.68, metalness: 0.86, envMapIntensity: 0.30 }),
    0.22,
    0.34,
  );
  const titanium = withMetalPbr(
    makePbr({ color: 0x7c7e80, roughness: 0.72, metalness: 0.88, envMapIntensity: 0.28 }),
    0.20,
    0.32,
  );
  if (microDetailNormalTex) {
    attachDetailNormalMap(titanium, microDetailNormalTex, 9.0, 0.18);
    detailNormalMaterials += 1;
  }
  const gunmetal = withMetalPbr(
    makePbr({ color: 0x2b2e34, roughness: 0.74, metalness: 0.90, envMapIntensity: 0.24 }),
    0.20,
    0.32,
  );
  const anodizedAluminium = withMetalPbr(
    track(new THREE.MeshPhysicalMaterial({
      color: 0x262930,
      roughness: 0.72,
      metalness: 0.84,
      clearcoat: 0.0,
      clearcoatRoughness: 0.6,
      envMapIntensity: 0.24,
    })),
    0.18,
    0.30,
  );
  const bronze = withMetalPbr(
    makePbr({ color: 0x8c6e4b, roughness: 0.66, metalness: 0.86, envMapIntensity: 0.30 }),
    0.20,
    0.32,
  );
  const darkBronzeFin = withMetalPbr(
    makePbr({ color: 0x4c3d30, roughness: 0.72, metalness: 0.84, envMapIntensity: 0.26 }),
    0.20,
    0.32,
  );
  const satinAluminium = withMetalPbr(
    makePbr({ color: 0x7a7d80, roughness: 0.74, metalness: 0.84, envMapIntensity: 0.26 }),
    0.18,
    0.30,
  );
  const machinedSteel = brushedSteel;
  const polishedMetalTrim = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x7c828a,
      roughness: 0.12,
      metalness: 0.98,
      clearcoat: 0.0,
      clearcoatRoughness: 0.48,
      normalMap: architecturalMetalNormalMap,
      normalScale: new THREE.Vector2(0.08, 0.08),
      envMapIntensity: 0.34,
    }),
  );
  const carbonComposite = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x23262c,
      roughness: carbonMaps ? 0.96 : 0.84,
      metalness: 0.12,
      clearcoat: 0.0,
      clearcoatRoughness: 0.55,
      envMapIntensity: 0.20,
      ...(carbonMaps
        ? {
            map: carbonMaps.map,
            normalMap: carbonMaps.normalMap,
            normalScale: new THREE.Vector2(0.38, 0.38),
            roughnessMap: carbonMaps.ormMap,
            metalnessMap: carbonMaps.ormMap,
            aoMap: carbonMaps.ormMap,
            aoMapIntensity: 0.40,
          }
        : {}),
    }),
  );
  const compositePanel = compositeMaps
    ? makePbr({
        color: 0xa4a29d,
        map: compositeMaps.map,
        normalMap: compositeMaps.normalMap,
        normalScale: new THREE.Vector2(0.32, 0.32),
        roughness: 0.98,
        roughnessMap: compositeMaps.ormMap,
        metalness: 0.05,
        metalnessMap: compositeMaps.ormMap,
        aoMap: compositeMaps.ormMap,
        aoMapIntensity: 0.40,
        envMapIntensity: 0.16,
      })
    : withStonePbr(
        makePbr({ color: 0x7e7b76, map: ribbedTex, roughness: 0.84, metalness: 0.04, envMapIntensity: 0.16 }),
        0.18,
        0.32,
      );
  const ceramicPanel = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xb6b3ac,
      roughness: ceramicMaps ? 0.98 : 0.84,
      metalness: 0.0,
      clearcoat: 0.0,
      clearcoatRoughness: 0.6,
      envMapIntensity: 0.16,
      ...(ceramicMaps
        ? {
            map: ceramicMaps.map,
            normalMap: ceramicMaps.normalMap,
            normalScale: new THREE.Vector2(0.28, 0.28),
            roughnessMap: ceramicMaps.ormMap,
            aoMap: ceramicMaps.ormMap,
            aoMapIntensity: 0.38,
          }
        : {}),
    }),
  );
  const facadePanel = makePbr({
    color: 0xa6a49f,
    roughness: facadeMaps ? 0.98 : 0.85,
    metalness: facadeMaps ? 0.05 : 0.03,
    envMapIntensity: 0.15,
    ...(facadeMaps
      ? {
          map: facadeMaps.map,
          normalMap: facadeMaps.normalMap,
          normalScale: new THREE.Vector2(0.34, 0.34),
          roughnessMap: facadeMaps.ormMap,
          metalnessMap: facadeMaps.ormMap,
          aoMap: facadeMaps.ormMap,
          aoMapIntensity: 0.40,
        }
      : {}),
  });
  const mattePolymer = makePbr({
    color: 0x33373f,
    roughness: polymerMaps ? 0.98 : 0.90,
    metalness: 0.0,
    envMapIntensity: 0.12,
    ...(polymerMaps
      ? {
          map: polymerMaps.map,
          normalMap: polymerMaps.normalMap,
          normalScale: new THREE.Vector2(0.24, 0.24),
          roughnessMap: polymerMaps.ormMap,
          aoMap: polymerMaps.ormMap,
          aoMapIntensity: 0.34,
        }
      : {}),
  });
  const highDensityStructural = makePbr({
    color: 0x2b2f38,
    roughness: structuralMaps ? 0.98 : 0.88,
    metalness: 0.02,
    envMapIntensity: 0.14,
    ...(structuralMaps
      ? {
          map: structuralMaps.map,
          normalMap: structuralMaps.normalMap,
          normalScale: new THREE.Vector2(0.38, 0.38),
          roughnessMap: structuralMaps.ormMap,
          aoMap: structuralMaps.ormMap,
          aoMapIntensity: 0.42,
        }
      : {}),
  });
  const ribbedPanel = withMetalPbr(
    makePbr({ color: 0x4f565f, map: ribbedTex, roughness: 0.78, metalness: 0.24, envMapIntensity: 0.22 }),
    0.16,
    0.32,
  );
  const perforatedMetal = withMetalPbr(
    makePbr({
      color: 0x343a44,
      roughness: 0.72,
      metalness: 0.84,
      alphaMap: perforatedAlphaTex,
      alphaTest: 0.45,
      side: THREE.DoubleSide,
      envMapIntensity: 0.26,
    }),
    0.22,
    0.34,
  );

  // Subdued anti-glare smoked architectural glass (zero harsh mirror highlights)
  const clearGlass = makeGlass({
    color: 0x3e5466,
    roughness: 0.38,
    metalness: 0.05,
    clearcoat: 0.0,
    envMapIntensity: 0.34,
    opacity: 0.48,
  });
  const smokedGlass = makeGlass({
    color: 0x1b222a,
    roughness: 0.40,
    opacity: 0.78,
    metalness: 0.06,
    clearcoat: 0.0,
    envMapIntensity: 0.32,
  });
  const frostedGlass = makeGlass({
    color: 0x5e6b78,
    roughness: 0.62,
    metalness: 0.0,
    opacity: 0.72,
    clearcoat: 0.0,
    envMapIntensity: 0.22,
  });
  const structuralGlass = makeGlass({
    color: 0x283847,
    roughness: 0.40,
    opacity: 0.62,
    metalness: 0.06,
    clearcoat: 0.0,
    envMapIntensity: 0.34,
  });
  const reflectiveGlass = makeGlass({
    color: 0x3b4d5c,
    roughness: 0.34,
    metalness: 0.14,
    opacity: 0.80,
    ior: 1.52,
    clearcoat: 0.08,
    clearcoatRoughness: 0.44,
    reflectivity: 0.28,
    envMapIntensity: 0.46,
    iridescence: glassTier === 'ultra' ? 0.34 : 0.0,
    ...(glassTier === 'ultra'
      ? {
          iridescenceIOR: 1.3,
          iridescenceThicknessMinimum: 120,
          iridescenceThicknessMaximum: 420,
        }
      : {}),
  });
  const smartGlass = makeGlass({
    color: 0x2c3c4b,
    roughness: 0.46,
    metalness: 0.05,
    opacity: 0.66,
    clearcoat: 0.0,
    envMapIntensity: 0.32,
    ...(smartGlassMaps
      ? {
          map: smartGlassMaps.map,
          normalMap: smartGlassMaps.normalMap,
          normalScale: new THREE.Vector2(0.12, 0.12),
          roughnessMap: smartGlassMaps.ormMap,
        }
      : {}),
  });
  const illuminatedGlass = makeGlass({
    color: 0x4d6b7d,
    roughness: 0.48,
    metalness: 0.04,
    opacity: 0.78,
    emissive: 0x8cc9e8,
    emissiveIntensity: 0.30,
    clearcoat: 0.0,
    envMapIntensity: 0.28,
    ...(illuminatedGlassMaps
      ? {
          map: illuminatedGlassMaps.map,
          normalMap: illuminatedGlassMaps.normalMap,
          normalScale: new THREE.Vector2(0.14, 0.14),
          roughnessMap: illuminatedGlassMaps.ormMap,
          ...(illuminatedGlassMaps.emissiveMap ? { emissiveMap: illuminatedGlassMaps.emissiveMap } : {}),
        }
      : {}),
  });
  const layeredGlassFacade = makeGlass({
    color: 0x2c3e4d,
    roughness: 0.38,
    metalness: 0.06,
    opacity: glassTier === 'ultra' ? 0.90 : 0.60,
    ior: 1.52,
    clearcoat: 0.0,
    reflectivity: 0.24,
    envMapIntensity: 0.38,
    ...(glassTier === 'ultra'
      ? {
          transmission: 0.42,
          thickness: 0.35,
          attenuationColor: new THREE.Color(0x1f303e),
          attenuationDistance: 4.5,
        }
      : {}),
  });

  // Biophilic dedicated timber, bark, organic turf & moving-ripple water
  const warmTimber = makePbr({
    color: 0x8f7058,
    roughness: timberMaps ? 0.88 : 0.56,
    metalness: 0.0,
    envMapIntensity: 0.48,
    ...(timberMaps
      ? {
          map: timberMaps.map,
          normalMap: timberMaps.normalMap,
          normalScale: new THREE.Vector2(0.28, 0.28),
          roughnessMap: timberMaps.ormMap,
          aoMap: timberMaps.ormMap,
          aoMapIntensity: 0.26,
        }
      : {}),
  });
  const darkHardwood = makePbr({
    color: 0x564234,
    roughness: timberMaps ? 0.78 : 0.48,
    metalness: 0.0,
    envMapIntensity: 0.52,
    ...(timberMaps
      ? {
          map: timberMaps.map,
          normalMap: timberMaps.normalMap,
          normalScale: new THREE.Vector2(0.32, 0.32),
          roughnessMap: timberMaps.ormMap,
          aoMap: timberMaps.ormMap,
          aoMapIntensity: 0.3,
        }
      : {}),
  });
  const foliageCanopy = makePbr({
    color: 0x2f6b50,
    roughness: turfMaps ? 0.96 : 0.86,
    metalness: 0.0,
    envMapIntensity: 0.38,
    ...(turfMaps
      ? {
          map: turfMaps.map,
          normalMap: turfMaps.normalMap,
          normalScale: new THREE.Vector2(0.22, 0.22),
          roughnessMap: turfMaps.ormMap,
        }
      : {}),
  });
  const treeBark = makePbr({
    color: 0x4b403a,
    roughness: barkMaps ? 0.98 : 0.92,
    metalness: 0.0,
    envMapIntensity: 0.32,
    ...(barkMaps
      ? {
          map: barkMaps.map,
          normalMap: barkMaps.normalMap,
          normalScale: new THREE.Vector2(0.45, 0.45),
          roughnessMap: barkMaps.ormMap,
          aoMap: barkMaps.ormMap,
          aoMapIntensity: 0.36,
        }
      : {}),
  });
  const waterDualNormal = glassTier !== 'standard';
  const waterSurface = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x185885,
      map: waterTex,
      normalMap: waterNormalMap,
      normalScale: new THREE.Vector2(0.36, 0.36),
      roughness: 0.04,
      metalness: 0.12,
      clearcoat: waterDualNormal ? 1.0 : 0.4,
      clearcoatRoughness: 0.03,
      ...clearcoatMapParam,
      ...(waterDualNormal
        ? {
            clearcoatNormalMap: waterNormalMap,
            clearcoatNormalScale: new THREE.Vector2(0.2, 0.2),
          }
        : {}),
      ior: 1.333,
      reflectivity: 0.92,
      envMapIntensity: waterDualNormal ? 2.15 : 1.85,
      emissive: 0x0e3b5c,
      emissiveIntensity: 0.14,
      transparent: true,
      depthWrite: false,
      opacity: 0.9,
    }),
  );
  const fountainRipple = makePbr({
    color: 0x8be2ff,
    emissive: 0x38d6f5,
    emissiveIntensity: 0.38,
    roughness: 0.2,
    metalness: 0.0,
    transparent: true,
    depthWrite: false,
    opacity: 0.68,
  });

  const terrainTex = registerTexture('albedo:terrain-ground', () =>
    createIllustratedGroundWashTexture({
      seed: 9137,
      anisotropy: maxAnisotropy,
      disposables,
    }),
  );
  const terrainRoughnessTex = registerTexture('roughness:terrain-ground', () =>
    createTerrainRoughnessTexture({
      seed: 9139,
      anisotropy: maxAnisotropy,
      disposables,
    }),
  );

  // Dedicated matte asphalt tarmac with aggregate normal & packed ORM
  const ASPHALT_ROUGH_MEAN = 216 / 255;
  const roadAsphalt = makePbr({
    color: 0x485466,
    roughness: asphaltMaps ? Math.min(1, 0.84 / ASPHALT_ROUGH_MEAN) : 0.84,
    metalness: 0.0,
    envMapIntensity: 0.28,
    ...(asphaltMaps
      ? {
          map: asphaltMaps.map,
          normalMap: asphaltMaps.normalMap,
          normalScale: new THREE.Vector2(0.36, 0.36),
          roughnessMap: asphaltMaps.ormMap,
          aoMap: asphaltMaps.ormMap,
          aoMapIntensity: 0.34,
        }
      : {}),
  });
  const sidewalkStone = withStonePbr(
    makePbr({
      color: 0x8798ad,
      map: concTex,
      roughness: 0.72,
      metalness: 0.02,
      envMapIntensity: 0.48,
    }),
    0.18,
    0.28,
  );
  // Terrain-only neutral lighting & fog uniforms (isolates 6km datum from purple fog and colored sky lights)
  const terrainUniforms = {
    uTerrainFogColor: { value: new THREE.Vector3(0x88 / 255, 0x88 / 255, 0x88 / 255) },
    uTerrainFogDensity: { value: 0.0003 },
    uTerrainLightBoost: { value: 1.0 },
  };
  let activeTerrainMode: NocturneTimeOfDay = 'day';
  const resolveTerrainProfile = (mode: NocturneTimeOfDay) => {
    if (mode === 'day') {
      return {
        tintHex: 0xa0a0a0,
        fogHex: 0x8a8a8a,
        fogVal: 0x8a / 255,
        fogDensity: 0.00028,
        lightBoost: 0.96,
      };
    }
    if (mode === 'evening') {
      return {
        tintHex: 0x777777,
        fogHex: 0x525252,
        fogVal: 0x52 / 255,
        fogDensity: 0.00034,
        lightBoost: 1.08,
      };
    }
    return {
      tintHex: 0x494949,
      fogHex: 0x262626,
      fogVal: 0x26 / 255,
      fogDensity: 0.0004,
      lightBoost: 1.18,
    };
  };
  const terrainGround = makePbr({
    name: 'nocturne-continuous-base-terrain-material',
    color: resolveTerrainProfile('day').tintHex,
    map: terrainTex,
    roughnessMap: terrainRoughnessTex,
    roughness: 1.0,
    metalness: 0.0,
    envMapIntensity: 0.0,
    fog: false,
    polygonOffset: true,
    polygonOffsetFactor: 4,
    polygonOffsetUnits: 4,
  });
  terrainGround.customProgramCacheKey = () => 'nocturne-neutral-terrain-v1';
  terrainGround.onBeforeCompile = (shader) => {
    shader.uniforms.uTerrainFogColor = terrainUniforms.uTerrainFogColor;
    shader.uniforms.uTerrainFogDensity = terrainUniforms.uTerrainFogDensity;
    shader.uniforms.uTerrainLightBoost = terrainUniforms.uTerrainLightBoost;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>
varying float vTerrainFogDepth;`,
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
vTerrainFogDepth = - mvPosition.z;`,
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
uniform vec3 uTerrainFogColor;
uniform float uTerrainFogDensity;
uniform float uTerrainLightBoost;
varying float vTerrainFogDepth;`,
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      'vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;',
      `float terrainDiffLum = dot( totalDiffuse, vec3( 0.2126, 0.7152, 0.0722 ) );
float terrainSpecLum = dot( totalSpecular, vec3( 0.2126, 0.7152, 0.0722 ) );
vec3 outgoingLight = vec3( terrainDiffLum * uTerrainLightBoost + terrainSpecLum * 0.12 ) + totalEmissiveRadiance;`,
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <fog_fragment>',
      `#include <fog_fragment>
float terrainFogFactor = 1.0 - exp( - uTerrainFogDensity * uTerrainFogDensity * vTerrainFogDepth * vTerrainFogDepth );
gl_FragColor.rgb = mix( gl_FragColor.rgb, uTerrainFogColor, clamp( terrainFogFactor, 0.0, 1.0 ) );`,
    );
  };
  terrainGround.userData.neutralTerrainFix = {
    applied: true,
    mode: 'day',
    tintHex: '#a0a0a0',
    neutralFogEnabled: true,
    neutralFogHex: '#8a8a8a',
    lightingIsolated: true,
    uniforms: terrainUniforms,
  };
  const parkTurf = makePbr({
    color: 0x4b7d63,
    roughness: turfMaps ? 0.96 : 0.88,
    metalness: 0.0,
    envMapIntensity: 0.32,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
    ...(turfMaps
      ? {
          map: turfMaps.map,
          normalMap: turfMaps.normalMap,
          normalScale: new THREE.Vector2(0.28, 0.28),
          roughnessMap: turfMaps.ormMap,
          aoMap: turfMaps.ormMap,
          aoMapIntensity: 0.3,
        }
      : {}),
  });
  const rubberFloor = makePbr({
    color: 0x262e3c,
    roughness: rubberMaps ? 0.94 : 0.86,
    metalness: 0.0,
    envMapIntensity: 0.24,
    ...(rubberMaps
      ? {
          map: rubberMaps.map,
          normalMap: rubberMaps.normalMap,
          normalScale: new THREE.Vector2(0.32, 0.32),
          roughnessMap: rubberMaps.ormMap,
          aoMap: rubberMaps.ormMap,
          aoMapIntensity: 0.32,
        }
      : {}),
  });
  const interiorFlooring = makePbr({
    color: 0xaebad0,
    roughness: terrazzoMaps ? 0.82 : 0.42,
    metalness: 0.02,
    envMapIntensity: 0.62,
    ...(terrazzoMaps
      ? {
          map: terrazzoMaps.map,
          normalMap: terrazzoMaps.normalMap,
          normalScale: new THREE.Vector2(0.16, 0.16),
          roughnessMap: terrazzoMaps.ormMap,
          aoMap: terrazzoMaps.ormMap,
          aoMapIntensity: 0.26,
        }
      : {}),
  });
  const ceilingAcoustic = makePbr({
    color: 0x3a485e,
    roughness: ceilingMaps ? 0.98 : 0.88,
    metalness: 0.0,
    envMapIntensity: 0.28,
    ...(ceilingMaps
      ? {
          map: ceilingMaps.map,
          normalMap: ceilingMaps.normalMap,
          normalScale: new THREE.Vector2(0.42, 0.42),
          roughnessMap: ceilingMaps.ormMap,
          aoMap: ceilingMaps.ormMap,
          aoMapIntensity: 0.42,
        }
      : {}),
  });
  const upholsteryFabric = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x3d4d66,
      roughness: fabricMaps ? 0.96 : 0.88,
      metalness: 0.0,
      sheen: glassTier === 'standard' ? 0.0 : 0.65,
      sheenRoughness: 0.72,
      sheenColor: new THREE.Color(0x9ab2d4),
      envMapIntensity: 0.26,
      ...(fabricMaps
        ? {
            map: fabricMaps.map,
            normalMap: fabricMaps.normalMap,
            normalScale: new THREE.Vector2(0.36, 0.36),
            roughnessMap: fabricMaps.ormMap,
            aoMap: fabricMaps.ormMap,
            aoMapIntensity: 0.34,
          }
        : {}),
    }),
  );
  const paintedIndustrial = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x343b45,
      roughness: paintMaps ? 0.96 : 0.84,
      metalness: 0.08,
      clearcoat: 0.0,
      clearcoatRoughness: 0.6,
      envMapIntensity: 0.18,
      ...(paintMaps
        ? {
            map: paintMaps.map,
            normalMap: paintMaps.normalMap,
            normalScale: new THREE.Vector2(0.24, 0.24),
            roughnessMap: paintMaps.ormMap,
            aoMap: paintMaps.ormMap,
            aoMapIntensity: 0.36,
          }
        : {}),
    }),
  );
  const buildingAoTex = registerTexture('ao:building-apron', () => createBuildingAoTexture(disposables));
  const buildingAoMat = track(
    new THREE.MeshBasicMaterial({
      map: buildingAoTex,
      color: 0x0a111f,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );
  const horizonRidge = makePbr({ color: 0x2a2f3a, roughness: 0.96, metalness: 0.0, envMapIntensity: 0.08 });
  const distantMonolith = makePbr({ color: 0x262930, roughness: 0.88, metalness: 0.06, envMapIntensity: 0.14 });

  // Restrained architectural linear LED & dominant purple/ultraviolet cyberpunk neon
  const lightPrimaryWarm = makePbr({ color: 0xe6c8a0, emissive: 0xd9944e, emissiveIntensity: 0.36, roughness: 0.45 });
  const lightPrimaryWhite = makePbr({ color: 0xd8dce6, emissive: 0xaab4c8, emissiveIntensity: 0.36, roughness: 0.42 });
  const lightSecondarySilver = makePbr({ color: 0x9aa4bd, emissive: 0x62729e, emissiveIntensity: 0.24, roughness: 0.44 });
  const lightSkylight = makePbr({ color: 0x9cb4db, emissive: 0x5c6cb8, emissiveIntensity: 0.38, roughness: 0.40 });
  const lightAccentViolet = makePbr({ color: 0xa855f7, emissive: 0x7c3aed, emissiveIntensity: 0.42, roughness: 0.36, metalness: 0.08 });
  const lightFunctionalPath = makePbr({ color: 0xa78bfa, emissive: 0x6d28d9, emissiveIntensity: 0.44, roughness: 0.40 });

  const neonCyan = makePbr({ color: 0x58c4db, emissive: 0x1ba2bf, emissiveIntensity: 0.44, roughness: 0.38, metalness: 0.08 });
  const neonBlue = makePbr({ color: 0x6485d8, emissive: 0x3b4fd4, emissiveIntensity: 0.44, roughness: 0.38, metalness: 0.08 });
  const neonAmber = makePbr({ color: 0xe6a85c, emissive: 0xd9822b, emissiveIntensity: 0.42, roughness: 0.40, metalness: 0.06 });
  const neonUltraviolet = makePbr({ color: 0x7c3aed, emissive: 0x6d28d9, emissiveIntensity: 0.42, roughness: 0.36, metalness: 0.08 });
  const neonLavender = makePbr({ color: 0xc4a1ff, emissive: 0xa855f7, emissiveIntensity: 0.38, roughness: 0.34, metalness: 0.08 });

  // Pooled per-district identity accents, roofs, cladding, facades & upholstery (zero duplicate textures)
  const districtAccents = {} as Record<MasterplanDistrictId, THREE.MeshStandardMaterial>;
  const districtRoofs = {} as Record<MasterplanDistrictId, THREE.MeshStandardMaterial>;
  const districtCladding = {} as Record<MasterplanDistrictId, THREE.MeshStandardMaterial>;
  const districtFacades = {} as Record<MasterplanDistrictId, THREE.MeshStandardMaterial>;
  const districtUpholstery = {} as Record<MasterplanDistrictId, THREE.MeshPhysicalMaterial>;
  for (const id of ALL_MASTERPLAN_DISTRICT_IDS) {
    const profile = DISTRICT_ART_DIRECTION[id];
    const distTint = new THREE.Color(profile.accentHexLight);
    districtAccents[id] = makePbr({
      color: profile.accentHexDark,
      emissive: profile.accentHexDark,
      emissiveIntensity: 0.56,
      roughness: 0.42,
      metalness: 0.08,
    });
    districtRoofs[id] = withStonePbr(
      makePbr({
        color: profile.roofTintHex,
        map: concTex,
        roughness: 0.92,
        metalness: 0.0,
        envMapIntensity: 0.12,
      }),
      0.22,
      0.34,
    );
    districtCladding[id] = track(compositePanel.clone());
    districtCladding[id].color.set(profile.shellCladdingHex);
    districtFacades[id] = track(facadePanel.clone());
    districtFacades[id].color.set(profile.facadePanelHex);
    districtUpholstery[id] = track(upholsteryFabric.clone());
    districtUpholstery[id].color.set(profile.roofTintHex).lerp(distTint, 0.22);
  }

  const interiorDisplayBacking = makePbr({ color: 0x101829, emissive: 0x1c2d4a, emissiveIntensity: 0.26, roughness: 0.62, metalness: 0.18 });
  const interiorCoveWash = makePbr({ color: 0xd0cce0, emissive: 0x7c6aa8, emissiveIntensity: 0.32, roughness: 0.45 });

  // Matte curtain-wall skyscraper & arcology cladding driven directly by packed ORM channels:
  // matte spandrels (~0.0 metal, ~0.89 rough), anti-glare smoked glass (~0.05 metal, ~0.56 rough),
  // and brushed matte fins (~0.31 metal, ~0.74 rough).
  const cityTowerFacade = withPbrNormal(
    makePbr({
      color: 0xccd0d6,
      map: cityFacadeTex.map,
      roughness: 1.0,
      roughnessMap: cityFacadeTex.ormMap,
      metalness: 1.0,
      metalnessMap: cityFacadeTex.ormMap,
      aoMap: cityFacadeTex.ormMap,
      aoMapIntensity: 0.42,
      envMapIntensity: 0.22,
      emissive: 0xffffff,
      emissiveMap: cityFacadeTex.emissiveMap,
      emissiveIntensity: 0.22,
    }),
    cityFacadeTex.normalMap,
    0.28,
  );
  const arcologyCladding = withPbrNormal(
    makePbr({
      color: 0xbac0c7,
      map: arcologyFacadeTex.map,
      roughness: 1.0,
      roughnessMap: arcologyFacadeTex.ormMap,
      metalness: 1.0,
      metalnessMap: arcologyFacadeTex.ormMap,
      aoMap: arcologyFacadeTex.ormMap,
      aoMapIntensity: 0.44,
      envMapIntensity: 0.24,
      emissive: 0xffffff,
      emissiveMap: arcologyFacadeTex.emissiveMap,
      emissiveIntensity: 0.26,
    }),
    arcologyFacadeTex.normalMap,
    0.30,
  );
  const transitPodBody = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xdbe6f4,
      roughness: 0.22,
      metalness: 0.72,
      clearcoat: glassTier === 'standard' ? 0.0 : 0.85,
      clearcoatRoughness: 0.09,
      ...clearcoatMapParam,
      envMapIntensity: 1.36,
      emissive: 0x4fb8e6,
      emissiveIntensity: 0.34,
    }),
  );
  const ambientCitizen = makePbr({ color: 0x4f607d, roughness: 0.72, metalness: 0.0 });

  // Segmented Obsidian Mirrorfield architectural foundation materials
  // Procedural subtle basalt grain & micro-distorted satin obsidian roughness/normal maps
  const obsidianSize = Math.max(64, Math.min(256, pbrTextureSize >= 64 ? pbrTextureSize : 64));
  const obsidianRng = makeRng(77123);
  const obsGridA = makePeriodicNoiseGrid(obsidianRng, 16);
  const obsGridB = makePeriodicNoiseGrid(obsidianRng, 32);
  const obsHeight = new Float32Array(obsidianSize * obsidianSize);
  const obsAlbedoData = new Uint8Array(obsidianSize * obsidianSize * 4);
  const obsSatinRoughData = new Uint8Array(obsidianSize * obsidianSize * 4);
  for (let y = 0; y < obsidianSize; y++) {
    const v = y / obsidianSize;
    for (let x = 0; x < obsidianSize; x++) {
      const u = x / obsidianSize;
      const idx = y * obsidianSize + x;
      const p4 = idx * 4;
      const macro = samplePeriodicNoise(obsGridA, 16, u, v);
      const micro = samplePeriodicNoise(obsGridB, 32, u, v);
      const bevelMask = Math.min(u, 1 - u, v, 1 - v);
      const edgeRim = bevelMask < 0.045 ? (bevelMask / 0.045) : 1.0;
      const hVal = 0.52 + macro * 0.14 + micro * 0.08 - (1 - edgeRim) * 0.28;
      obsHeight[idx] = Math.max(0, Math.min(1, hVal));
      // Normalized greyscale mineral albedo with bevel-edge shadow so material.color sets final charcoal luminance without double-darkening
      const lum = Math.max(115, Math.min(242, Math.round((186 + macro * 34 + micro * 22) * (0.68 + edgeRim * 0.32))));
      obsAlbedoData[p4] = lum;
      obsAlbedoData[p4 + 1] = lum + 1;
      obsAlbedoData[p4 + 2] = Math.min(255, lum + 3);
      obsAlbedoData[p4 + 3] = 255;
      // Satin obsidian roughness variation (0.29..0.50 -> soft, blurred dark reflections)
      const rVal = Math.max(74, Math.min(128, Math.round(98 + macro * 22 + micro * 10)));
      obsSatinRoughData[p4] = rVal;
      obsSatinRoughData[p4 + 1] = rVal;
      obsSatinRoughData[p4 + 2] = rVal;
      obsSatinRoughData[p4 + 3] = 255;
    }
  }
  const obsidianAlbedoTex = registerTexture('obsidian:albedo', () => {
    const tex = new THREE.DataTexture(obsAlbedoData, obsidianSize, obsidianSize, THREE.RGBAFormat);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, Math.max(1, maxAnisotropy));
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  });
  const obsidianSatinRoughTex = registerTexture('obsidian:satin-rough', () =>
    createLinearDataTexture(obsSatinRoughData, obsidianSize, maxAnisotropy, 1, 1),
  );
  const obsidianNormalTex = registerTexture('obsidian:normal', () => {
    const { normalMap } = buildNormalAndBumpFromHeight(obsHeight, obsidianSize, 1.4, maxAnisotropy, 1, 1, false);
    return normalMap;
  });

  const obsidianMatte = makePbr({
    name: 'nocturne-obsidian-matte',
    color: 0x2b2f38,
    map: obsidianAlbedoTex,
    normalMap: obsidianNormalTex,
    normalScale: new THREE.Vector2(0.28, 0.28),
    roughness: 0.90,
    metalness: 0.0,
    envMapIntensity: 0.14,
  });
  const obsidianSatinReflective = track(
    new THREE.MeshPhysicalMaterial({
      name: 'nocturne-obsidian-satin-reflective',
      color: 0x161a22,
      map: obsidianAlbedoTex,
      normalMap: obsidianNormalTex,
      normalScale: new THREE.Vector2(0.08, 0.08),
      roughness: 0.95,
      roughnessMap: obsidianSatinRoughTex,
      metalness: 0.18,
      clearcoat: glassTier === 'standard' ? 0.0 : 0.14,
      clearcoatRoughness: 0.42,
      reflectivity: 0.36,
      envMapIntensity: 0.42,
    }),
  );
  const obsidianEdgeTrim = makePbr({
    name: 'nocturne-obsidian-edge-trim',
    color: 0x303540,
    roughness: 0.78,
    metalness: 0.22,
    envMapIntensity: 0.18,
  });
  const obsidianGlassInset = track(
    new THREE.MeshPhysicalMaterial({
      name: 'nocturne-obsidian-glass-inset',
      color: 0x0e1218,
      normalMap: obsidianNormalTex,
      normalScale: new THREE.Vector2(0.05, 0.05),
      roughness: 0.32,
      metalness: 0.14,
      clearcoat: glassTier === 'standard' ? 0.0 : 0.18,
      clearcoatRoughness: 0.36,
      reflectivity: 0.38,
      envMapIntensity: 0.38,
    }),
  );
  const obsidianSubBase = makePbr({
    name: 'nocturne-obsidian-sub-base',
    color: 0x090b0f,
    roughness: 0.98,
    metalness: 0.0,
    envMapIntensity: 0.02,
  });
  const obsidianInlayCyan = makePbr({
    name: 'nocturne-obsidian-inlay-cyan',
    color: 0x163844,
    emissive: 0x22b8dc,
    emissiveIntensity: 0.20,
    roughness: 0.45,
    metalness: 0.0,
  });
  const obsidianInlayWarm = makePbr({
    name: 'nocturne-obsidian-inlay-warm',
    color: 0x3b372f,
    emissive: 0xe8d5b8,
    emissiveIntensity: 0.16,
    roughness: 0.45,
    metalness: 0.0,
  });
  const obsidianInlayViolet = makePbr({
    name: 'nocturne-obsidian-inlay-violet',
    color: 0x272138,
    emissive: 0x6d5fc7,
    emissiveIntensity: 0.10,
    roughness: 0.48,
    metalness: 0.0,
  });

  // Baked static lighting: neutral 1×1 linear fallbacks (zero black patches before load or on mobile)
  const fallbackGroundLightTex = createNeutralBakedFallbackTexture(0, 0, 0);
  const fallbackGroundAoTex = createNeutralBakedFallbackTexture(255, 255, 255);
  const fallbackFacadeLightTex = createNeutralBakedFallbackTexture(0, 0, 0);
  fallbackFacadeLightTex.channel = 1;
  disposables.push(fallbackGroundLightTex, fallbackGroundAoTex, fallbackFacadeLightTex);

  const groundBakedUniforms = {
    uBakedGroundLightMap: { value: fallbackGroundLightTex as THREE.Texture },
    uBakedGroundAoMap: { value: fallbackGroundAoTex as THREE.Texture },
    uBakedGroundLightIntensity: { value: BAKED_LIGHTING_TOD_CALIBRATION.day.groundLightMapIntensity },
    uBakedGroundAoIntensity: { value: BAKED_LIGHTING_TOD_CALIBRATION.day.groundAoIntensity },
    uBakedGroundMin: { value: new THREE.Vector2(BAKED_GROUND_BOUNDS.minX, BAKED_GROUND_BOUNDS.minZ) },
    uBakedGroundInvSpan: { value: 1 / BAKED_GROUND_BOUNDS.spanM },
  };

  let bakedTierActive: 'high' | 'low' | 'procedural' = 'procedural';
  let bakedGroundLightActive = false;
  let bakedGroundAoActive = false;
  let bakedFacadeLightActive = false;

  const worldSpaceGroundMaterials: THREE.MeshStandardMaterial[] = [
    obsidianMatte,
    obsidianSatinReflective,
    roadAsphalt,
    sidewalkStone,
  ];
  for (const mat of worldSpaceGroundMaterials) {
    const neutralGraphiteGround = mat === obsidianMatte || mat === obsidianSatinReflective;
    mat.customProgramCacheKey = () =>
      neutralGraphiteGround ? `${GROUND_BAKED_SHADER_CACHE_KEY}:neutral-graphite-v2` : GROUND_BAKED_SHADER_CACHE_KEY;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uBakedGroundLightMap = groundBakedUniforms.uBakedGroundLightMap;
      shader.uniforms.uBakedGroundAoMap = groundBakedUniforms.uBakedGroundAoMap;
      shader.uniforms.uBakedGroundLightIntensity = groundBakedUniforms.uBakedGroundLightIntensity;
      shader.uniforms.uBakedGroundAoIntensity = groundBakedUniforms.uBakedGroundAoIntensity;
      shader.uniforms.uBakedGroundMin = groundBakedUniforms.uBakedGroundMin;
      shader.uniforms.uBakedGroundInvSpan = groundBakedUniforms.uBakedGroundInvSpan;

      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        `#include <common>
uniform vec2 uBakedGroundMin;
uniform float uBakedGroundInvSpan;
varying vec2 vBakedWorldUv;
varying float vBakedGroundWeight;`,
      );
      shader.vertexShader = shader.vertexShader.replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
#ifdef USE_INSTANCING
\tvec4 noxBakeWp = modelMatrix * instanceMatrix * vec4( transformed, 1.0 );
#else
\tvec4 noxBakeWp = modelMatrix * vec4( transformed, 1.0 );
#endif
vBakedWorldUv = clamp( ( noxBakeWp.xz - uBakedGroundMin ) * uBakedGroundInvSpan, 0.0, 1.0 );
vBakedGroundWeight = smoothstep( 6.0, 1.2, noxBakeWp.y );`,
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
uniform sampler2D uBakedGroundLightMap;
uniform sampler2D uBakedGroundAoMap;
uniform float uBakedGroundLightIntensity;
uniform float uBakedGroundAoIntensity;
varying vec2 vBakedWorldUv;
varying float vBakedGroundWeight;`,
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <lights_fragment_maps>',
        `#include <lights_fragment_maps>
#if defined( RE_IndirectDiffuse )
\tirradiance += texture2D( uBakedGroundLightMap, vBakedWorldUv ).rgb * ( uBakedGroundLightIntensity * vBakedGroundWeight );
#endif`,
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
float noxBakedGroundAo = ( texture2D( uBakedGroundAoMap, vBakedWorldUv ).r - 1.0 ) * ( uBakedGroundAoIntensity * vBakedGroundWeight ) + 1.0;
reflectedLight.indirectDiffuse *= noxBakedGroundAo;
#if defined( USE_CLEARCOAT )
\tclearcoatSpecularIndirect *= noxBakedGroundAo;
#endif
#if defined( USE_ENVMAP ) && defined( STANDARD )
\tfloat noxDotNV = saturate( dot( geometryNormal, geometryViewDir ) );
\treflectedLight.indirectSpecular *= computeSpecularOcclusion( noxDotNV, noxBakedGroundAo, material.roughness );
#endif`,
      );
      // The large obsidian plates cover most of the visible ground. Strip colour
      // from direct, ambient, baked and environment lighting so violet sky presets
      // cannot tint the graphite floor. Preserve luminance, texture and AO detail.
      if (neutralGraphiteGround) {
        shader.fragmentShader = shader.fragmentShader.replace(
          'vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;',
          `vec3 noxGraphiteLitColor = totalDiffuse + totalSpecular + totalEmissiveRadiance;
float noxGraphiteLuminance = dot( noxGraphiteLitColor, vec3( 0.2126, 0.7152, 0.0722 ) );
vec3 outgoingLight = vec3( noxGraphiteLuminance );`,
        );
      }
    };
    mat.userData.bakedGroundLighting = {
      mode: 'world-space-shader',
      sharedShaderKey: GROUND_BAKED_SHADER_CACHE_KEY,
      bounds: BAKED_GROUND_BOUNDS,
    };
    if (neutralGraphiteGround) {
      mat.userData.neutralGraphiteGroundLighting = true;
    }
    mat.needsUpdate = true;
  }

  // Vertical architectural facade materials receive baked canyon irradiance via uv1 (channel = 1),
  // preserving tile-seam micro-AO on aoMap (channel = 0).
  const facadeLightmapMaterials: THREE.MeshStandardMaterial[] = [
    cityTowerFacade,
    arcologyCladding,
    facadePanel,
    compositePanel,
    ...ALL_MASTERPLAN_DISTRICT_IDS.map((id) => districtCladding[id]),
    ...ALL_MASTERPLAN_DISTRICT_IDS.map((id) => districtFacades[id]),
  ];
  for (const mat of facadeLightmapMaterials) {
    mat.lightMap = fallbackFacadeLightTex;
    mat.lightMapIntensity = BAKED_LIGHTING_TOD_CALIBRATION.day.facadeLightMapIntensity;
    mat.userData.bakedFacadeLighting = {
      mode: 'texture-uv1-channel1',
      channel: 1,
    };
  }

  const eveningRoofTint = new THREE.Color(0x52466e);

  const syncBakedCalibrationForMode = (mode: NocturneTimeOfDay) => {
    const cal = BAKED_LIGHTING_TOD_CALIBRATION[mode];
    groundBakedUniforms.uBakedGroundLightIntensity.value = bakedGroundLightActive
      ? cal.groundLightMapIntensity
      : 0;
    groundBakedUniforms.uBakedGroundAoIntensity.value = bakedGroundAoActive
      ? cal.groundAoIntensity
      : 0;
    const facadeIntensity = bakedFacadeLightActive ? cal.facadeLightMapIntensity : 0;
    for (const mat of facadeLightmapMaterials) {
      mat.lightMapIntensity = facadeIntensity;
    }
  };

  const applyBakedLightmaps = (maps: BakedLightmapPayload) => {
    bakedTierActive = maps.tier;
    const useExternal = maps.tier !== 'procedural';

    const nextGroundLight =
      useExternal && maps.groundLightMap ? maps.groundLightMap : fallbackGroundLightTex;
    const nextGroundAo =
      useExternal && maps.groundAoMap ? maps.groundAoMap : fallbackGroundAoTex;
    const nextFacadeLight =
      useExternal && maps.facadeLightMap ? maps.facadeLightMap : fallbackFacadeLightTex;

    bakedGroundLightActive = nextGroundLight !== fallbackGroundLightTex;
    bakedGroundAoActive = nextGroundAo !== fallbackGroundAoTex;
    bakedFacadeLightActive = nextFacadeLight !== fallbackFacadeLightTex;

    if (bakedGroundLightActive) {
      nextGroundLight.colorSpace = THREE.NoColorSpace;
      nextGroundLight.wrapS = THREE.ClampToEdgeWrapping;
      nextGroundLight.wrapT = THREE.ClampToEdgeWrapping;
    }
    if (bakedGroundAoActive) {
      nextGroundAo.colorSpace = THREE.NoColorSpace;
      nextGroundAo.wrapS = THREE.ClampToEdgeWrapping;
      nextGroundAo.wrapT = THREE.ClampToEdgeWrapping;
    }
    if (bakedFacadeLightActive) {
      nextFacadeLight.colorSpace = THREE.NoColorSpace;
      nextFacadeLight.wrapS = THREE.ClampToEdgeWrapping;
      nextFacadeLight.wrapT = THREE.ClampToEdgeWrapping;
      nextFacadeLight.channel = 1;
    }

    groundBakedUniforms.uBakedGroundLightMap.value = nextGroundLight;
    groundBakedUniforms.uBakedGroundAoMap.value = nextGroundAo;

    let facadeSwapChanged = false;
    for (const mat of facadeLightmapMaterials) {
      if (mat.lightMap !== nextFacadeLight) {
        mat.lightMap = nextFacadeLight;
        facadeSwapChanged = true;
      }
    }
    syncBakedCalibrationForMode(activeTerrainMode);
    if (facadeSwapChanged) {
      for (const mat of facadeLightmapMaterials) {
        mat.needsUpdate = true;
      }
    }
  };

  const getBakedLightingDiagnostics = (): BakedLightingDiagnostics => ({
    activeTier: bakedTierActive,
    groundLightMapActive: bakedGroundLightActive,
    groundAoMapActive: bakedGroundAoActive,
    facadeLightMapActive: bakedFacadeLightActive,
    groundLightMapIntensity: groundBakedUniforms.uBakedGroundLightIntensity.value,
    groundAoIntensity: groundBakedUniforms.uBakedGroundAoIntensity.value,
    facadeLightMapIntensity: cityTowerFacade.lightMapIntensity,
    timeOfDay: activeTerrainMode,
    facadeMaterialCount: facadeLightmapMaterials.length,
    worldSpaceGroundMaterialCount: worldSpaceGroundMaterials.length,
    groundShaderKey: GROUND_BAKED_SHADER_CACHE_KEY,
  });

  const applyTimeOfDay = (mode: NocturneTimeOfDay) => {
    const p = NOCTURNE_LIGHTING_PRESETS[mode];
    const isDark = mode === 'night';

    // Sync legacy ramp buffer for compatibility with any retained DataTexture reference
    const rampData = toonGradient.image.data as Uint8Array;
    for (let i = 0; i < 4; i++) {
      const v = p.toonRampStops[i];
      const o = i * 4;
      rampData[o] = v;
      rampData[o + 1] = v;
      rampData[o + 2] = v;
      rampData[o + 3] = 255;
    }
    toonGradient.needsUpdate = true;

    inkOutlineMat.color.setHex(p.inkOutlineHex);
    inkLineMat.color.setHex(p.inkLineHex);
    inkLineMat.opacity = p.inkLineOpacity;
    inkLineSoftMat.color.setHex(p.inkLineSoftHex);
    inkLineSoftMat.opacity = p.inkLineSoftOpacity;

    // Enforce strictly neutral graphite/slate terrain tint, lighting isolation, and neutral fog on every TOD switch
    activeTerrainMode = mode;
    const tp = resolveTerrainProfile(mode);
    terrainGround.color.setHex(tp.tintHex);
    terrainGround.fog = false;
    terrainGround.metalness = 0.0;
    terrainGround.roughness = 1.0;
    terrainGround.envMapIntensity = 0.0;
    terrainUniforms.uTerrainFogColor.value.set(tp.fogVal, tp.fogVal, tp.fogVal);
    terrainUniforms.uTerrainFogDensity.value = tp.fogDensity;
    terrainUniforms.uTerrainLightBoost.value = tp.lightBoost;
    terrainGround.userData.neutralTerrainFix = {
      applied: true,
      mode,
      tintHex: `#${tp.tintHex.toString(16).padStart(6, '0')}`,
      neutralFogEnabled: true,
      neutralFogHex: `#${tp.fogHex.toString(16).padStart(6, '0')}`,
      lightingIsolated: true,
      uniforms: terrainUniforms,
    };
    parkTurf.color.setHex(p.parkTurfTintHex);
    buildingAoMat.opacity = p.buildingAoOpacity;
    buildingAoMat.color.setHex(p.buildingAoTintHex);
    foliageCanopy.color.setHex(p.foliageTintHex);
    horizonRidge.color.setHex(p.horizonRidgeHex);
    distantMonolith.color.setHex(p.distantMonolithHex);
    waterSurface.color.setHex(p.waterTintHex);
    waterSurface.emissive.setHex(
      mode === 'day' ? 0x165580 : mode === 'evening' ? 0x3b355c : 0x101c4a,
    );
    waterSurface.emissiveIntensity = mode === 'day' ? 0.08 : mode === 'evening' ? 0.16 : 0.22;
    waterSurface.envMapIntensity = mode === 'day' ? 2.15 : mode === 'evening' ? 2.0 : 1.85;
    const roadRoughTarget = mode === 'day' ? 0.84 : mode === 'evening' ? 0.62 : 0.54;
    roadAsphalt.roughness = asphaltMaps
      ? Math.min(1, roadRoughTarget / ASPHALT_ROUGH_MEAN)
      : roadRoughTarget;
    roadAsphalt.envMapIntensity = mode === 'day' ? 0.28 : mode === 'evening' ? 0.44 : 0.52;
    // Slightly ground daytime travertine & sidewalk luminance so joint seams stay crisp under Daylight Paper
    limestone.color.setHex(p.limestoneTintHex);
    travertine.color.setHex(p.travertineTintHex);
    if (mode === 'day') {
      travertine.color.multiplyScalar(0.86);
      sidewalkStone.color.setHex(0x7c8ea4);
    } else if (mode === 'evening') {
      sidewalkStone.color.setHex(0x4f5168);
    } else {
      sidewalkStone.color.setHex(0x323047);
    }
    sculptedStone.color.setHex(p.sculptedStoneTintHex);
    satinAluminium.color.setHex(p.satinAluminiumTintHex);
    smartGlass.color.setHex(mode === 'day' ? 0x2c3c4b : mode === 'evening' ? 0x222036 : 0x191729);
    smartGlass.opacity = mode === 'day' ? 0.72 : mode === 'evening' ? 0.64 : 0.58;
    illuminatedGlass.emissive.setHex(
      mode === 'day' ? 0x8cc9e8 : mode === 'evening' ? 0x7c5cc4 : 0x6d28d9,
    );
    illuminatedGlass.emissiveIntensity = mode === 'day' ? 0.14 : mode === 'evening' ? 0.30 : 0.38;
    reflectiveGlass.envMapIntensity = mode === 'day' ? 0.46 : mode === 'evening' ? 0.38 : 0.32;
    cityTowerFacade.color.setHex(p.cityTowerTintHex);
    cityTowerFacade.emissive.setHex(p.cityWindowEmissiveHex);
    cityTowerFacade.emissiveIntensity = p.cityTowerEmissive;
    cityTowerFacade.envMapIntensity = mode === 'day' ? 0.22 : mode === 'evening' ? 0.19 : 0.16;
    arcologyCladding.color.setHex(p.arcologyTintHex);
    arcologyCladding.emissive.setHex(p.cityWindowEmissiveHex);
    arcologyCladding.emissiveIntensity = p.arcologyEmissive;
    arcologyCladding.envMapIntensity = mode === 'day' ? 0.24 : mode === 'evening' ? 0.21 : 0.18;
    // Keep the large visible Mirrorfield ground slabs neutral graphite in every
    // time-of-day preset. The violet palette remains on sky, glass and sparse inlays.
    const graphiteGroundProfile =
      mode === 'day'
        ? { matte: 0x343434, satin: 0x1b1b1b, edge: 0x292929, reflection: 0.42 }
        : mode === 'evening'
          ? { matte: 0x252525, satin: 0x151515, edge: 0x202020, reflection: 0.42 }
          : { matte: 0x191919, satin: 0x101010, edge: 0x171717, reflection: 0.44 };
    obsidianMatte.color.setHex(graphiteGroundProfile.matte);
    obsidianMatte.metalness = 0.0;
    obsidianMatte.envMapIntensity = 0.0;
    obsidianSatinReflective.color.setHex(graphiteGroundProfile.satin);
    obsidianSatinReflective.envMapIntensity = graphiteGroundProfile.reflection;
    obsidianEdgeTrim.color.setHex(graphiteGroundProfile.edge);
    obsidianEdgeTrim.metalness = 0.04;
    obsidianEdgeTrim.envMapIntensity = 0.04;
    obsidianGlassInset.envMapIntensity = mode === 'day' ? 0.38 : mode === 'evening' ? 0.40 : 0.42;
    obsidianInlayCyan.emissiveIntensity = mode === 'day' ? 0.16 : mode === 'evening' ? 0.32 : 0.48;
    obsidianInlayWarm.emissiveIntensity = mode === 'day' ? 0.12 : mode === 'evening' ? 0.24 : 0.36;
    obsidianInlayViolet.emissiveIntensity = mode === 'day' ? 0.08 : mode === 'evening' ? 0.36 : 0.62;
    interiorCoveWash.emissiveIntensity = mode === 'day' ? 0.34 : mode === 'evening' ? 0.28 : 0.22;
    lightPrimaryWarm.emissiveIntensity = p.lanternEmissive;
    lightPrimaryWhite.emissiveIntensity = p.whiteLightEmissive;
    lightFunctionalPath.emissiveIntensity = p.pathLightEmissive;
    lightSecondarySilver.emissiveIntensity = p.silverLightEmissive;
    lightSkylight.emissiveIntensity = p.skylightEmissive;
    lightAccentViolet.emissiveIntensity = p.neonVioletEmissive;
    lightAccentViolet.userData.skyBeamOpacity = p.skyBeamOpacity;
    lightAccentViolet.userData.timeOfDay = mode;
    neonUltraviolet.emissiveIntensity = p.neonVioletEmissive * 1.05;
    neonLavender.emissiveIntensity = p.neonLavenderEmissive;
    neonCyan.emissiveIntensity = p.accentEmissive;
    neonBlue.emissiveIntensity = p.accentEmissive;
    neonAmber.emissiveIntensity = p.amberEmissive;
    transitPodBody.emissive.setHex(
      mode === 'day' ? 0x4fb8e6 : mode === 'evening' ? 0x7e5bef : 0x7c3aed,
    );
    transitPodBody.emissiveIntensity = p.transitPodEmissive;
    transitPodBody.envMapIntensity = mode === 'day' ? 1.36 : mode === 'evening' ? 0.85 : 0.62;
    fountainRipple.emissiveIntensity = p.rippleEmissive;

    const eveningWarmShift = new THREE.Color(0xdfd0c0);
    for (const id of ALL_MASTERPLAN_DISTRICT_IDS) {
      const profile = DISTRICT_ART_DIRECTION[id];
      const hex = isDark ? profile.accentHexDark : profile.accentHexLight;
      districtAccents[id].color.set(hex);
      districtAccents[id].emissive.set(hex);
      districtAccents[id].emissiveIntensity = p.accentEmissive;
      districtRoofs[id].color.set(profile.roofTintHex);
      districtCladding[id].color.set(profile.shellCladdingHex);
      districtFacades[id].color.set(profile.facadePanelHex);
      if (isDark) {
        districtRoofs[id].color.multiplyScalar(0.76);
        districtCladding[id].color.multiplyScalar(0.84);
        districtFacades[id].color.multiplyScalar(0.84);
      } else if (mode === 'evening') {
        districtRoofs[id].color.lerp(eveningRoofTint, 0.14);
        districtCladding[id].color.lerp(eveningWarmShift, 0.08);
        districtFacades[id].color.lerp(eveningWarmShift, 0.08);
      }
    }

    syncBakedCalibrationForMode(mode);
  };

  // Start materials synchronized to the authoritative 'day' lighting preset
  applyTimeOfDay('day');

  const estimateGpuMemoryBytes = (): number => {
    let bytes = 0;
    const seen = new Set<THREE.Texture>();
    for (const d of disposables) {
      if (!(d instanceof THREE.Texture) || seen.has(d)) continue;
      seen.add(d);
      const img = d.image as { width?: number; height?: number } | undefined;
      const w = Math.max(1, img?.width ?? 1);
      const h = Math.max(1, img?.height ?? 1);
      const mipFactor = d.generateMipmaps ? 4 / 3 : 1;
      bytes += Math.round(w * h * 4 * mipFactor);
    }
    return bytes;
  };

  const getMaterialFactoryStats = (): MaterialFactoryStats => {
    const seen = new Set<THREE.Texture>();
    let totalCatalogMaterials = 0;
    for (const d of disposables) {
      if (d instanceof THREE.Texture) seen.add(d);
      if (d instanceof THREE.Material) totalCatalogMaterials += 1;
    }
    return {
      uniqueTextures: seen.size,
      activeTextureRefs: registry.getTotalRefs(),
      packedOrmTextures: packedOrmTextures.size,
      detailNormalMaterials,
      estimatedGpuMemoryBytes: estimateGpuMemoryBytes(),
      totalCatalogMaterials,
      glassTier,
      tierAnisotropy: Math.min(8, Math.max(1, maxAnisotropy)),
      waterDualNormal,
      sharedDetailShaderKey: DETAIL_NORMAL_SHADER_CACHE_KEY,
    };
  };

  return {
    toonGradient,
    inkOutlineMat,
    inkLineMat,
    inkLineSoftMat,
    limestone,
    travertine,
    basalt,
    architecturalStoneDetail,
    architecturalMetalDetail,
    polishedConcrete,
    texturedConcrete,
    sculptedStone,
    brushedSteel,
    machinedSteel,
    titanium,
    gunmetal,
    anodizedAluminium,
    polishedMetalTrim,
    carbonComposite,
    bronze,
    ceramicPanel,
    facadePanel,
    mattePolymer,
    highDensityStructural,
    clearGlass,
    smokedGlass,
    frostedGlass,
    reflectiveGlass,
    smartGlass,
    illuminatedGlass,
    layeredGlassFacade,
    warmTimber,
    darkHardwood,
    foliageCanopy,
    treeBark,
    waterSurface,
    ribbedPanel,
    perforatedMetal,
    roadAsphalt,
    sidewalkStone,
    terrainGround,
    parkTurf,
    rubberFloor,
    interiorFlooring,
    ceilingAcoustic,
    upholsteryFabric,
    paintedIndustrial,
    buildingAoMat,
    horizonRidge,
    lightPrimaryWarm,
    lightPrimaryWhite,
    lightSecondarySilver,
    lightSkylight,
    lightAccentViolet,
    lightFunctionalPath,
    satinAluminium,
    compositePanel,
    structuralGlass,
    darkBronzeFin,
    interiorDisplayBacking,
    interiorCoveWash,
    neonCyan,
    neonBlue,
    neonAmber,
    neonUltraviolet,
    neonLavender,
    districtAccents,
    districtRoofs,
    districtCladding,
    districtFacades,
    districtUpholstery,
    cityTowerFacade,
    arcologyCladding,
    distantMonolith,
    transitPodBody,
    ambientCitizen,
    fountainRipple,
    obsidianMatte,
    obsidianSatinReflective,
    obsidianEdgeTrim,
    obsidianGlassInset,
    obsidianSubBase,
    obsidianInlayCyan,
    obsidianInlayWarm,
    obsidianInlayViolet,
    applyTimeOfDay,
    applyBakedLightmaps,
    getBakedLightingDiagnostics,
    animateWater: (timeSec: number) => {
      waterTex.offset.set(timeSec * 0.012, timeSec * 0.007);
      waterNormalMap.offset.set(-timeSec * 0.018, timeSec * 0.014);
    },
    estimateGpuMemoryBytes,
    getMaterialFactoryStats,
    refreshTexturesAfterContextRestore: () => {
      for (const d of disposables) {
        if (d instanceof THREE.Texture) {
          d.needsUpdate = true;
        }
      }
      applyTimeOfDay(activeTerrainMode);
      terrainGround.needsUpdate = true;
    },
    dispose: () => {
      const seen = new Set<{ dispose: () => void }>();
      for (const d of disposables) {
        if (seen.has(d)) continue;
        seen.add(d);
        d.dispose();
      }
      registry.clearWithoutDispose();
    },
  };
}
