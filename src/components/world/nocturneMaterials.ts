import * as THREE from 'three';
import {
  ALL_MASTERPLAN_DISTRICT_IDS,
  DISTRICT_ART_DIRECTION,
  NOCTURNE_LIGHTING_PRESETS,
  type NocturneTimeOfDay,
} from '../../lib/nocturneArtDirection';
import type { MasterplanDistrictId } from '../../lib/nocturneMasterplan';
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
  // Restrained electric cyan, cobalt & warm amber accents
  neonCyan: THREE.MeshStandardMaterial;
  neonBlue: THREE.MeshStandardMaterial;
  neonAmber: THREE.MeshStandardMaterial;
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
  // Dynamic Day / Evening / Night PBR calibration (zero rebuilds)
  applyTimeOfDay: (mode: NocturneTimeOfDay) => void;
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

  // Neutral architectural graphite/slate-grey megacity ground plate (zero blue/violet albedo bias)
  ctx.fillStyle = '#6f7072';
  ctx.fillRect(0, 0, size, size);

  const washColors = ['#78797b', '#636466', '#727375', '#5c5d5f', '#7d7e80'];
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
        grad.addColorStop(1, 'rgba(111,112,114,0)');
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
    ctx.fillStyle = rng() > 0.5 ? 'rgba(232,233,235,0.06)' : 'rgba(26,26,28,0.09)';
    ctx.fillRect(px, py, s, s);
  }

  // Subtle urban paving joint rhythm (no distracting high-contrast aliasing lines from aerial views)
  ctx.strokeStyle = 'rgba(212, 214, 216, 0.08)';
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
  ctx.fillStyle = 'rgba(136, 138, 140, 0.05)';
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

  // Architectural cladding spandrel base: warm ivory-sandstone (warm) or muted slate-navy composite (cool)
  aCtx.fillStyle = paletteTone === 'warm' ? '#cfc4b2' : '#4a586a';
  aCtx.fillRect(0, 0, w, h);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, w, h);
  // Packed ORM base: R=AO (234), G=Roughness (162 -> ~0.64 matte-satin panel), B=Metalness (24 -> ~0.09 painted dielectric)
  ormCtx.fillStyle = 'rgb(234,162,24)';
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
      aCtx.fillStyle = paletteTone === 'warm' ? '#8c7e6a' : '#3a4654';
      aCtx.fillRect(0, r * ch, w, ch * 0.72);
      aCtx.fillStyle = 'rgba(20, 24, 30, 0.42)';
      for (let ly = 2; ly < ch * 0.68; ly += 3) {
        aCtx.fillRect(0, r * ch + ly, w, 1.2);
      }
      // Mechanical louver band: anodized recessed metal slats (G=0.64, B=0.58 selective metal)
      ormCtx.fillStyle = 'rgb(186,164,148)';
      ormCtx.fillRect(0, r * ch, w, ch * 0.72);
      hCtx.fillStyle = 'rgb(142,142,142)';
      hCtx.fillRect(0, r * ch, w, ch * 0.72);
      continue;
    }
    if (isAccentBand) {
      const bandColor = paletteTone === 'warm' ? '#e5ae6b' : '#4ec2de';
      eCtx.fillStyle = bandColor;
      eCtx.globalAlpha = 0.4;
      eCtx.fillRect(0, r * ch + ch * 0.74, w, 1.8);
      eCtx.globalAlpha = 1;
    }

    const floorOccupancy = isAccentBand ? 0.52 : 0.12 + rng() * 0.28;
    const isWarmFloor = rng() < 0.62;
    for (let c = 0; c < cols; c++) {
      const px = c * cw + 1.5;
      const py = r * ch + 1.8;
      const pw = cw - 3.0;
      const ph = ch - 3.4;

      // Recessed glazing: R=AO (212 perimeter/glass reveal), G=glossy (26 -> ~0.10), B=dielectric glass (20 -> ~0.08)
      ormCtx.fillStyle = 'rgb(212,26,20)';
      ormCtx.fillRect(px, py, pw, ph);
      hCtx.fillStyle = 'rgb(110,110,110)';
      hCtx.fillRect(px, py, pw, ph);

      const isLit = rng() < floorOccupancy;
      if (isLit) {
        const pick = rng();
        const litTop = pick < 0.56 || isWarmFloor
          ? '#ffefd1'
          : pick < 0.86
            ? '#dceeff'
            : '#a8e4fa';
        const litBot = pick < 0.56 || isWarmFloor
          ? '#cf9b5e'
          : pick < 0.86
            ? '#74a0cf'
            : '#4ba8d1';
        const litIntensity = 0.28 + rng() * 0.42;
        aCtx.fillStyle = paletteTone === 'warm' ? '#3a6273' : '#2d4d6e';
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
          // Dark teal-slate architectural tinted glass contrasting warm ivory/sandstone spandrels
          glassGrad.addColorStop(0, '#507d8f');
          glassGrad.addColorStop(0.5, '#2e5366');
          glassGrad.addColorStop(1, '#193242');
        } else {
          // Deep navy / blue-tinted curtain-wall glazing contrasting slate composite spandrels
          glassGrad.addColorStop(0, '#456b8e');
          glassGrad.addColorStop(0.5, '#264363');
          glassGrad.addColorStop(1, '#152840');
        }
        aCtx.fillStyle = glassGrad;
        aCtx.fillRect(px, py, pw, ph);
      }

      aCtx.fillStyle = paletteTone === 'warm' ? 'rgba(242, 232, 214, 0.14)' : 'rgba(210, 226, 244, 0.12)';
      aCtx.fillRect(px, py, pw, 1);
    }
  }

  // Selective metallic vertical trim fins (bronze on warm facades, brushed gunmetal/steel on cool facades)
  aCtx.fillStyle = paletteTone === 'warm' ? 'rgba(182, 152, 112, 0.72)' : 'rgba(148, 160, 176, 0.58)';
  ormCtx.fillStyle = 'rgb(246,104,218)';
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
      // Metal roughness mean stays centered at 134/255 (~0.525) for satin-brushed calibration.
      const aoVal = joint ? 160 : metalSeam ? 196 : 246 + Math.round(aoSample * 18);
      const roughVal = options.metal
        ? 134 + Math.round(roughSample * 46 + smudge - scratch * 26)
        : joint
          ? 244
          : 212 + Math.round(roughSample * 28);
      const metalVal = options.metal ? (metalSeam ? 192 : 228 + Math.round(metalSample * 24)) : 0;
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
        rough = isWarp ? 72 + (1 - crown) * 58 : 108 + (1 - crown) * 64;
        metal = isWarp ? 110 : 78;
      } else if (kind === 'ceramic') {
        // Rectified smooth warm-ivory architectural ceramic tiles with micro-chamfer joints & glaze variation
        const cols = 4;
        const rows = 4;
        const fx = (u * cols) % 1;
        const fy = (v * rows) % 1;
        const edge = Math.min(fx, 1 - fx, fy, 1 - fy);
        const joint = edge < 0.025;
        const bevel = !joint && edge < 0.06;
        const glazeVar = samplePeriodicNoise(nB, 16, Math.floor(u * cols) / cols, Math.floor(v * rows) / rows) * 14;
        const lum = joint ? 132 : 226 + glazeVar + f1 * 7 + (bevel ? 4 : 0);
        r = lum + 3;
        g = lum + 1;
        b = lum - 4;
        h = joint ? 0.14 : bevel ? 0.52 + (edge - 0.025) * 8 : 0.8 + f1 * 0.03;
        ao = joint ? 148 : bevel ? 222 : 248;
        rough = joint ? 236 : 112 + Math.abs(f2) * 42;
        metal = 0;
      } else if (kind === 'composite') {
        // Painted architectural composite cladding with staggered flush seams & metallic micro-fasteners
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
        const panelTone = (Math.sin(rowIdx * 2.1 + Math.floor((u + shiftU) * cols) * 1.7) * 0.5 + 0.5) * 18;
        const grain = Math.sin(u * Math.PI * 2 * 36) * 2.5 + f1 * 12;
        const base = seam ? 84 : rivet ? 112 : 196 + panelTone + grain + (wear ? 6 : 0);
        r = base;
        g = base;
        b = base - 2;
        h = seam ? 0.12 : rivet ? 0.28 : wear ? 0.7 : 0.62 + f1 * 0.05;
        ao = seam ? 140 : rivet ? 175 : 244 + f2 * 10;
        rough = seam ? 232 : wear ? 132 : 148 + f1 * 36;
        // Painted dielectric panel faces (0.07..0.12); metallic fasteners/rivets only (~0.78)
        metal = seam ? 96 : rivet ? 198 : 18 + f2 * 12;
      } else if (kind === 'facade') {
        // Precision-engineered dielectric architectural facade panel with datum grooves & metallic louver vents
        const fx = (u * 2) % 1;
        const fy = (v * 2) % 1;
        const border = Math.min(fx, 1 - fx, fy, 1 - fy);
        const seam = border < 0.022;
        const techGroove = Math.abs(fy - 0.32) < 0.012 || (fx > 0.14 && fx < 0.86 && Math.abs(fy - 0.74) < 0.01);
        const ventBand = fx > 0.18 && fx < 0.82 && fy > 0.78 && fy < 0.9 && ((Math.floor(y) % 4) < 2);
        const base = seam ? 82 : ventBand ? 98 : techGroove ? 128 : 206 + f2 * 16 + f1 * 10;
        r = base;
        g = base;
        b = base - 2;
        h = seam ? 0.1 : ventBand ? 0.24 : techGroove ? 0.36 : 0.68 + f1 * 0.04;
        ao = seam ? 136 : ventBand ? 152 : techGroove ? 186 : 246;
        rough = seam ? 236 : ventBand ? 188 : techGroove ? 168 : 152 + f1 * 32;
        // Dielectric ceramic/composite face (~0.06); selective anodized micro-vents (~0.61)
        metal = seam ? 32 : ventBand ? 156 : 16;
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
        rough = 192 + f1 * 26;
        metal = 0;
      } else if (kind === 'structural') {
        // High-density reinforced graphite structural core with recessed expansion seams & wear edges
        const fx = (u * 2) % 1;
        const fy = (v * 2) % 1;
        const edge = Math.min(fx, 1 - fx, fy, 1 - fy);
        const seam = edge < 0.025;
        const wear = !seam && edge < 0.06;
        const agg = (rng() - 0.5) * 14;
        const base = seam ? 22 : wear ? 58 : 42 + f2 * 12 + f1 * 14 + agg * 0.6;
        r = base - 2;
        g = base + 2;
        b = base + 10;
        h = seam ? 0.08 : 0.56 + f1 * 0.18 + (wear ? 0.08 : 0);
        ao = seam ? 128 : 234 + f1 * 20;
        rough = seam ? 242 : wear ? 148 : 186 + f1 * 32;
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
        // Powder-coated industrial chassis with subtle orange-peel micro-normal & faint edge wear
        const peel = samplePeriodicNoise(nA, 32, u * 3, v * 3) * 0.16;
        const wearMask = f2 > 0.28 ? 14 : 0;
        const seam = (x % 64) < 1 || (y % 64) < 1;
        const base = seam ? 34 : 76 + f1 * 12 + wearMask;
        r = base - 3;
        g = base + 4;
        b = base + 14;
        h = seam ? 0.15 : 0.58 + peel;
        ao = seam ? 150 : 242;
        rough = seam ? 225 : 108 + peel * 95 - wearMask * 0.8;
        metal = 36 + wearMask * 1.4;
      } else if (kind === 'smart-glass') {
        // Electrochromic smart glass with fine micro-frit conductive grid
        const gridLine = (x % 16) === 0 || (y % 16) === 0;
        const tint = 88 + f2 * 20;
        r = gridLine ? 168 : tint * 0.72;
        g = gridLine ? 210 : tint * 1.05;
        b = gridLine ? 242 : tint * 1.38;
        h = gridLine ? 0.62 : 0.48;
        ao = 248;
        rough = gridLine ? 98 : 22 + Math.abs(f1) * 18;
        metal = gridLine ? 120 : 18;
      } else {
        // illuminated-glass: clear/frosted architectural glazing with selective horizontal light diffusers
        const row = (v * 6) % 1;
        const band = row > 0.42 && row < 0.54;
        const mullion = (u * 3) % 1 < 0.045;
        r = mullion ? 46 : band ? 210 : 78 + f1 * 14;
        g = mullion ? 58 : band ? 236 : 112 + f1 * 16;
        b = mullion ? 78 : band ? 255 : 158 + f1 * 18;
        h = mullion ? 0.82 : band ? 0.56 : 0.46;
        ao = mullion ? 236 : 248;
        rough = mullion ? 132 : band ? 92 : 28;
        metal = mullion ? 205 : 16;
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
        roughness: 0.08,
        metalness: 0.08,
        clearcoat: 1.0,
        clearcoatRoughness: 0.05,
        ior: 1.52,
        envMapIntensity: 1.55,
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

    // Hero close-up stone: full PBR stack + packed ORM + selective displacement relief
    architecturalStoneDetail = track(new THREE.MeshStandardMaterial({
      color: 0x728096,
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
      roughness: 0.72,
      roughnessMap: architecturalStoneMaps.roughnessMap,
      metalness: 0.02,
      metalnessMap: architecturalStoneMaps.metalnessMap,
      aoMap: architecturalStoneMaps.aoMap,
      aoMapIntensity: 0.42,
      envMapIntensity: 0.62,
    }));
    attachDetailNormalMap(architecturalStoneDetail, microDetailNormalTex, 8.0, 0.24);
    detailNormalMaterials += 1;

    // Calibrate against packed ORM G mean (~134/255 = 0.525) & B mean (~228/255 = 0.894)
    // so effective surface reads as machined satin metal (~0.27 roughness, ~0.86 metalness).
    architecturalMetalDetail = track(new THREE.MeshStandardMaterial({
      color: 0xc8d4e6,
      map: architecturalMetalMaps.map,
      normalMap: architecturalMetalMaps.normalMap,
      normalScale: new THREE.Vector2(0.3, 0.3),
      roughness: 0.52,
      roughnessMap: architecturalMetalMaps.roughnessMap,
      metalness: 0.96,
      metalnessMap: architecturalMetalMaps.metalnessMap,
      aoMap: architecturalMetalMaps.aoMap,
      aoMapIntensity: 0.32,
      envMapIntensity: 1.15,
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
    architecturalStoneDetail = makePbr({ color: 0x627087, roughness: 0.72, metalness: 0.02 });
    architecturalMetalDetail = makePbr({ color: 0xb8c7da, roughness: 0.28, metalness: 0.88 });
  }

  const STONE_ROUGH_MEAN = 212 / 255;
  const METAL_ROUGH_MEAN = 134 / 255;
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

  // Calibrated dielectric stone & concrete cladding (low realistic metalness, varied matte/honed roughness)
  const limestone = withStonePbr(
    makePbr({ color: 0xe6edf6, map: limeTex, roughness: 0.68, metalness: 0.02, envMapIntensity: 0.56 }),
    0.22,
    0.32,
  );
  const travertine = withStonePbr(
    makePbr({ color: 0xc8d5e6, map: travTex, roughness: 0.58, metalness: 0.03, envMapIntensity: 0.64 }),
    0.2,
    0.3,
  );
  const basalt = withStonePbr(
    makePbr({ color: 0x424750, map: concTex, roughness: 0.78, metalness: 0.03, envMapIntensity: 0.38 }),
    0.24,
    0.36,
  );
  const polishedConcrete = withStonePbr(
    makePbr({ color: 0x6b7078, map: concTex, roughness: 0.58, metalness: 0.03, envMapIntensity: 0.44 }),
    0.14,
    0.24,
  );
  const texturedConcrete = withStonePbr(
    makePbr({ color: 0x7a7874, map: concTex, roughness: 0.84, metalness: 0.02, envMapIntensity: 0.34 }),
    0.22,
    0.34,
  );
  const sculptedStone = withStonePbr(
    makePbr({ color: 0x686b72, map: concTex, roughness: 0.76, metalness: 0.02, envMapIntensity: 0.38 }),
    0.24,
    0.32,
  );

  // Genuine architectural metals (selective mullions, frames, fins, trims & structural accents)
  const brushedSteel = withMetalPbr(
    makePbr({ color: 0xb0b8c2, roughness: 0.29, metalness: 0.88, envMapIntensity: 0.98 }),
    0.2,
    0.28,
  );
  const titanium = withMetalPbr(
    makePbr({ color: 0xc8c7c2, roughness: 0.28, metalness: 0.9, envMapIntensity: 1.06 }),
    0.16,
    0.24,
  );
  if (microDetailNormalTex) {
    attachDetailNormalMap(titanium, microDetailNormalTex, 9.0, 0.16);
    detailNormalMaterials += 1;
  }
  const gunmetal = withMetalPbr(
    makePbr({ color: 0x353b45, roughness: 0.34, metalness: 0.86, envMapIntensity: 0.92 }),
    0.18,
    0.28,
  );
  const anodizedAluminium = withMetalPbr(
    track(new THREE.MeshPhysicalMaterial({
      color: 0x262d38,
      roughness: 0.34,
      metalness: 0.84,
      clearcoat: glassTier === 'standard' ? 0.0 : 0.42,
      clearcoatRoughness: 0.28,
      ...clearcoatMapParam,
      envMapIntensity: 0.92,
    })),
    0.14,
    0.22,
  );
  const bronze = withMetalPbr(
    makePbr({ color: 0xb58d58, roughness: 0.32, metalness: 0.86, envMapIntensity: 0.98 }),
    0.18,
    0.26,
  );
  const darkBronzeFin = withMetalPbr(
    makePbr({ color: 0x634d39, roughness: 0.36, metalness: 0.84, envMapIntensity: 0.88 }),
    0.18,
    0.28,
  );
  const satinAluminium = withMetalPbr(
    makePbr({ color: 0xd4d2cd, roughness: 0.32, metalness: 0.84, envMapIntensity: 0.96 }),
    0.16,
    0.24,
  );
  const machinedSteel = brushedSteel;
  const polishedMetalTrim = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xe6eef8,
      roughness: 0.1,
      metalness: 0.98,
      clearcoat: glassTier === 'standard' ? 0.25 : 0.88,
      clearcoatRoughness: 0.06,
      ...clearcoatMapParam,
      normalMap: architecturalMetalNormalMap,
      normalScale: new THREE.Vector2(0.06, 0.06),
      envMapIntensity: 1.68,
    }),
  );
  const carbonComposite = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x2a3342,
      roughness: carbonMaps ? 0.72 : 0.32,
      metalness: 0.42,
      clearcoat: glassTier === 'standard' ? 0.0 : 0.92,
      clearcoatRoughness: 0.12,
      ...clearcoatMapParam,
      envMapIntensity: 1.34,
      ...(carbonMaps
        ? {
            map: carbonMaps.map,
            normalMap: carbonMaps.normalMap,
            normalScale: new THREE.Vector2(0.38, 0.38),
            roughnessMap: carbonMaps.ormMap,
            metalnessMap: carbonMaps.ormMap,
            aoMap: carbonMaps.ormMap,
            aoMapIntensity: 0.35,
          }
        : {}),
    }),
  );
  const compositePanel = compositeMaps
    ? makePbr({
        color: 0xd8d3c9,
        map: compositeMaps.map,
        normalMap: compositeMaps.normalMap,
        normalScale: new THREE.Vector2(0.3, 0.3),
        roughness: 0.96,
        roughnessMap: compositeMaps.ormMap,
        metalness: 0.95,
        metalnessMap: compositeMaps.ormMap,
        aoMap: compositeMaps.ormMap,
        aoMapIntensity: 0.34,
        envMapIntensity: 0.48,
      })
    : withStonePbr(
        makePbr({ color: 0xb6afa3, map: ribbedTex, roughness: 0.58, metalness: 0.1, envMapIntensity: 0.48 }),
        0.16,
        0.26,
      );
  const ceramicPanel = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xede6d8,
      roughness: ceramicMaps ? 0.92 : 0.42,
      metalness: 0.0,
      clearcoat: glassTier === 'standard' ? 0.0 : 0.32,
      clearcoatRoughness: 0.24,
      ...clearcoatMapParam,
      envMapIntensity: 0.46,
      ...(ceramicMaps
        ? {
            map: ceramicMaps.map,
            normalMap: ceramicMaps.normalMap,
            normalScale: new THREE.Vector2(0.24, 0.24),
            roughnessMap: ceramicMaps.ormMap,
            aoMap: ceramicMaps.ormMap,
            aoMapIntensity: 0.32,
          }
        : {}),
    }),
  );
  const facadePanel = makePbr({
    color: 0xddd7cc,
    roughness: facadeMaps ? 0.96 : 0.62,
    metalness: facadeMaps ? 0.92 : 0.08,
    envMapIntensity: 0.46,
    ...(facadeMaps
      ? {
          map: facadeMaps.map,
          normalMap: facadeMaps.normalMap,
          normalScale: new THREE.Vector2(0.32, 0.32),
          roughnessMap: facadeMaps.ormMap,
          metalnessMap: facadeMaps.ormMap,
          aoMap: facadeMaps.ormMap,
          aoMapIntensity: 0.36,
        }
      : {}),
  });
  const mattePolymer = makePbr({
    color: 0x3b4659,
    roughness: polymerMaps ? 0.96 : 0.74,
    metalness: 0.0,
    envMapIntensity: 0.34,
    ...(polymerMaps
      ? {
          map: polymerMaps.map,
          normalMap: polymerMaps.normalMap,
          normalScale: new THREE.Vector2(0.22, 0.22),
          roughnessMap: polymerMaps.ormMap,
          aoMap: polymerMaps.ormMap,
          aoMapIntensity: 0.28,
        }
      : {}),
  });
  const highDensityStructural = makePbr({
    color: 0x2f3b4f,
    roughness: structuralMaps ? 0.92 : 0.66,
    metalness: 0.04,
    envMapIntensity: 0.48,
    ...(structuralMaps
      ? {
          map: structuralMaps.map,
          normalMap: structuralMaps.normalMap,
          normalScale: new THREE.Vector2(0.36, 0.36),
          roughnessMap: structuralMaps.ormMap,
          aoMap: structuralMaps.ormMap,
          aoMapIntensity: 0.38,
        }
      : {}),
  });
  const ribbedPanel = withMetalPbr(
    makePbr({ color: 0x7a8ea8, map: ribbedTex, roughness: 0.42, metalness: 0.48, envMapIntensity: 0.92 }),
    0.14,
    0.26,
  );
  const perforatedMetal = withMetalPbr(
    makePbr({
      color: 0x41526e,
      roughness: 0.34,
      metalness: 0.84,
      alphaMap: perforatedAlphaTex,
      alphaTest: 0.45,
      side: THREE.DoubleSide,
      envMapIntensity: 1.05,
    }),
    0.22,
    0.3,
  );

  // Clearcoated reflective architectural glass blues with tier-aware transmission/iridescence fallbacks
  const clearGlass = makeGlass({
    color: 0x6cb0de,
    roughness: 0.05,
    metalness: 0.06,
    ...clearcoatMapParam,
    envMapIntensity: 1.88,
    opacity: 0.42,
  });
  const smokedGlass = makeGlass({
    color: 0x1e3859,
    roughness: 0.05,
    opacity: 0.72,
    metalness: 0.1,
    ...clearcoatMapParam,
    envMapIntensity: 1.92,
  });
  const frostedGlass = makeGlass({
    color: 0xa4c2de,
    roughness: 0.26,
    metalness: 0.02,
    opacity: 0.68,
    envMapIntensity: 1.25,
  });
  const structuralGlass = makeGlass({
    color: 0x387db8,
    roughness: 0.05,
    opacity: 0.52,
    metalness: 0.08,
    ...clearcoatMapParam,
    envMapIntensity: 1.94,
  });
  const reflectiveGlass = makeGlass({
    color: 0x86bce6,
    roughness: 0.03,
    metalness: 0.38,
    opacity: 0.78,
    ior: 1.54,
    ...clearcoatMapParam,
    envMapIntensity: 2.32,
    ...(glassTier !== 'standard'
      ? {
          iridescence: 0.42,
          iridescenceIOR: 1.38,
        }
      : {}),
  });
  const smartGlass = makeGlass({
    color: 0x4b87b8,
    roughness: 0.08,
    metalness: 0.12,
    opacity: 0.58,
    ...clearcoatMapParam,
    envMapIntensity: 1.8,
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
    color: 0x99d0f2,
    roughness: 0.14,
    metalness: 0.08,
    opacity: 0.76,
    emissive: 0x9ee0ff,
    emissiveIntensity: 0.36,
    ...clearcoatMapParam,
    envMapIntensity: 1.68,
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
    color: 0x62a6db,
    roughness: 0.04,
    metalness: 0.06,
    opacity: glassTier === 'ultra' ? 0.92 : 0.5,
    ior: 1.52,
    ...clearcoatMapParam,
    envMapIntensity: glassTier === 'ultra' ? 2.15 : 2.2,
    ...(glassTier === 'ultra'
      ? {
          transmission: 0.58,
          thickness: 0.35,
          attenuationColor: new THREE.Color(0x2a6c9e),
          attenuationDistance: 4.5,
        }
      : glassTier === 'physical'
        ? {
            iridescence: 0.34,
            iridescenceIOR: 1.35,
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
  const terrainGround = makePbr({
    color: dayPreset.terrainTintHex,
    map: terrainTex,
    roughnessMap: terrainRoughnessTex,
    roughness: 1.0,
    metalness: 0.0,
    envMapIntensity: 0.14,
    polygonOffset: true,
    polygonOffsetFactor: 4,
    polygonOffsetUnits: 4,
  });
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
      color: 0x3a4d68,
      roughness: paintMaps ? 0.88 : 0.42,
      metalness: 0.18,
      clearcoat: glassTier === 'standard' ? 0.0 : 0.48,
      clearcoatRoughness: 0.28,
      ...clearcoatMapParam,
      envMapIntensity: 0.76,
      ...(paintMaps
        ? {
            map: paintMaps.map,
            normalMap: paintMaps.normalMap,
            normalScale: new THREE.Vector2(0.24, 0.24),
            roughnessMap: paintMaps.ormMap,
            aoMap: paintMaps.ormMap,
            aoMapIntensity: 0.3,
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
  const horizonRidge = makePbr({ color: 0x364f70, roughness: 0.92, metalness: 0.02 });
  const distantMonolith = makePbr({ color: 0x2a3e5c, roughness: 0.52, metalness: 0.38, envMapIntensity: 0.82 });

  // Restrained architectural linear LED & holographic accents
  const lightPrimaryWarm = makePbr({ color: 0xffe4b8, emissive: 0xffb85c, emissiveIntensity: 0.5, roughness: 0.25 });
  const lightPrimaryWhite = makePbr({ color: 0xeef6ff, emissive: 0xcce4ff, emissiveIntensity: 0.46, roughness: 0.22 });
  const lightSecondarySilver = makePbr({ color: 0xbdd4ed, emissive: 0x7cb4f0, emissiveIntensity: 0.34, roughness: 0.24 });
  const lightSkylight = makePbr({ color: 0xcce8ff, emissive: 0x6ac4ff, emissiveIntensity: 0.52, roughness: 0.18 });
  const lightAccentViolet = makePbr({ color: 0x9b82ff, emissive: 0x7e6cf0, emissiveIntensity: 0.56, roughness: 0.22 });
  const lightFunctionalPath = makePbr({ color: 0x90e0ff, emissive: 0x38c6f0, emissiveIntensity: 0.48, roughness: 0.22 });

  const neonCyan = makePbr({ color: 0x7ce8ff, emissive: 0x22c8eb, emissiveIntensity: 0.58, roughness: 0.18, metalness: 0.1 });
  const neonBlue = makePbr({ color: 0x72b4ff, emissive: 0x3b82f6, emissiveIntensity: 0.56, roughness: 0.18, metalness: 0.1 });
  const neonAmber = makePbr({ color: 0xffc670, emissive: 0xf59e3d, emissiveIntensity: 0.54, roughness: 0.2, metalness: 0.08 });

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
      roughness: 0.22,
      metalness: 0.15,
    });
    districtRoofs[id] = withStonePbr(
      makePbr({
        color: profile.roofTintHex,
        map: concTex,
        roughness: 0.78,
        metalness: 0.04,
        envMapIntensity: 0.4,
      }),
      0.16,
      0.26,
    );
    districtCladding[id] = track(compositePanel.clone());
    districtCladding[id].color.set(profile.shellCladdingHex);
    districtFacades[id] = track(facadePanel.clone());
    districtFacades[id].color.set(profile.facadePanelHex);
    districtUpholstery[id] = track(upholsteryFabric.clone());
    districtUpholstery[id].color.set(profile.roofTintHex).lerp(distTint, 0.22);
  }

  const interiorDisplayBacking = makePbr({ color: 0x101829, emissive: 0x1c2d4a, emissiveIntensity: 0.26, roughness: 0.32, metalness: 0.42 });
  const interiorCoveWash = makePbr({ color: 0xe6f2ff, emissive: 0xaad4ff, emissiveIntensity: 0.48, roughness: 0.25 });

  // Curtain-wall skyscraper & arcology cladding driven directly by packed ORM channels:
  // dielectric painted/ceramic spandrels (~0.09 metal, ~0.64 rough), glossy recessed glass (~0.08 metal, ~0.10 rough),
  // and selective metallic mullions/fins/louvers (~0.58-0.85 metal).
  const cityTowerFacade = withPbrNormal(
    makePbr({
      color: 0xffffff,
      map: cityFacadeTex.map,
      roughness: 1.0,
      roughnessMap: cityFacadeTex.ormMap,
      metalness: 1.0,
      metalnessMap: cityFacadeTex.ormMap,
      aoMap: cityFacadeTex.ormMap,
      aoMapIntensity: 0.34,
      envMapIntensity: 0.74,
      emissive: 0xffffff,
      emissiveMap: cityFacadeTex.emissiveMap,
      emissiveIntensity: 0.28,
    }),
    cityFacadeTex.normalMap,
    0.26,
  );
  const arcologyCladding = withPbrNormal(
    makePbr({
      color: 0xf4f6f8,
      map: arcologyFacadeTex.map,
      roughness: 1.0,
      roughnessMap: arcologyFacadeTex.ormMap,
      metalness: 1.0,
      metalnessMap: arcologyFacadeTex.ormMap,
      aoMap: arcologyFacadeTex.ormMap,
      aoMapIntensity: 0.36,
      envMapIntensity: 0.78,
      emissive: 0xffffff,
      emissiveMap: arcologyFacadeTex.emissiveMap,
      emissiveIntensity: 0.34,
    }),
    arcologyFacadeTex.normalMap,
    0.28,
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

  const eveningRoofTint = new THREE.Color(0x52466e);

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

    terrainGround.color.setHex(p.terrainTintHex);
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
      sidewalkStone.color.setHex(0x708299);
    } else {
      sidewalkStone.color.setHex(0x5c6e85);
    }
    sculptedStone.color.setHex(p.sculptedStoneTintHex);
    satinAluminium.color.setHex(p.satinAluminiumTintHex);
    smartGlass.color.setHex(mode === 'day' ? 0x3b6e99 : mode === 'evening' ? 0x4b87b8 : 0x5c9cd1);
    smartGlass.opacity = mode === 'day' ? 0.68 : mode === 'evening' ? 0.56 : 0.46;
    illuminatedGlass.emissiveIntensity = mode === 'day' ? 0.16 : mode === 'evening' ? 0.48 : 0.72;
    reflectiveGlass.envMapIntensity = mode === 'day' ? 2.35 : mode === 'evening' ? 2.1 : 1.9;
    cityTowerFacade.color.setHex(p.cityTowerTintHex);
    cityTowerFacade.emissiveIntensity = p.cityTowerEmissive;
    arcologyCladding.color.setHex(p.arcologyTintHex);
    arcologyCladding.emissiveIntensity = p.arcologyEmissive;
    lightPrimaryWarm.emissiveIntensity = p.lanternEmissive;
    lightPrimaryWhite.emissiveIntensity = p.whiteLightEmissive;
    lightFunctionalPath.emissiveIntensity = p.pathLightEmissive;
    lightSecondarySilver.emissiveIntensity = p.silverLightEmissive;
    lightSkylight.emissiveIntensity = p.skylightEmissive;
    lightAccentViolet.emissiveIntensity = p.accentEmissive;
    neonCyan.emissiveIntensity = p.accentEmissive;
    neonBlue.emissiveIntensity = p.accentEmissive;
    neonAmber.emissiveIntensity = p.amberEmissive;
    transitPodBody.emissiveIntensity = p.transitPodEmissive;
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
    applyTimeOfDay,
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
