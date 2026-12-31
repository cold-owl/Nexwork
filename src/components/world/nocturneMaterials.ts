import * as THREE from 'three';
import {
  ALL_MASTERPLAN_DISTRICT_IDS,
  DISTRICT_ART_DIRECTION,
  NOCTURNE_LIGHTING_PRESETS,
  type NocturneTimeOfDay,
} from '../../lib/nocturneArtDirection';
import type { MasterplanDistrictId } from '../../lib/nocturneMasterplan';

/**
 * UNIFIED 2.5D ILLUSTRATED SKETCHBOOK MATERIAL LIBRARY.
 *
 * Replaces the legacy dark metallic PBR palette across the ENTIRE 6,000 × 6,000 m
 * megacity so every building, plaza, streetlamp, tree, transit pod, bridge, and
 * outer skyline tower shares the exact same cel-shaded, hand-inked, gouache-textured
 * aesthetic defined in `nocturneArtDirection.ts`.
 *
 * Zero external downloads — 100% procedural DataTexture toon ramps & Canvas2D art.
 */

export interface NocturneMaterialLibrary {
  // Shared cel-shading & ink primitives (consumed by builders for unified outlines)
  toonGradient: THREE.DataTexture;
  inkOutlineMat: THREE.MeshBasicMaterial;
  inkLineMat: THREE.LineBasicMaterial;
  inkLineSoftMat: THREE.LineBasicMaterial;
  // Stone & Concrete (warm storybook cream, sandstone, slate & terracotta)
  limestone: THREE.MeshToonMaterial;
  travertine: THREE.MeshToonMaterial;
  basalt: THREE.MeshToonMaterial;
  /** PBR on supported tiers; toon fallback on software GL. */
  architecturalStoneDetail: THREE.MeshStandardMaterial | THREE.MeshToonMaterial;
  architecturalMetalDetail: THREE.MeshStandardMaterial | THREE.MeshToonMaterial;
  polishedConcrete: THREE.MeshToonMaterial;
  texturedConcrete: THREE.MeshToonMaterial;
  sculptedStone: THREE.MeshToonMaterial;
  // Metals & Painted Architectural Trim
  brushedSteel: THREE.MeshToonMaterial;
  titanium: THREE.MeshToonMaterial;
  gunmetal: THREE.MeshToonMaterial;
  anodizedAluminium: THREE.MeshToonMaterial;
  bronze: THREE.MeshToonMaterial;
  // Stylized Illustrated Glass
  clearGlass: THREE.MeshToonMaterial;
  smokedGlass: THREE.MeshToonMaterial;
  frostedGlass: THREE.MeshToonMaterial;
  // Natural
  warmTimber: THREE.MeshToonMaterial;
  darkHardwood: THREE.MeshToonMaterial;
  foliageCanopy: THREE.MeshToonMaterial;
  treeBark: THREE.MeshToonMaterial;
  waterSurface: THREE.MeshToonMaterial;
  // Architectural panels & ground
  ribbedPanel: THREE.MeshToonMaterial;
  perforatedMetal: THREE.MeshToonMaterial;
  roadAsphalt: THREE.MeshToonMaterial;
  sidewalkStone: THREE.MeshToonMaterial;
  terrainGround: THREE.MeshToonMaterial;
  parkTurf: THREE.MeshToonMaterial;
  buildingAoMat: THREE.MeshBasicMaterial;
  horizonRidge: THREE.MeshToonMaterial;
  // Lighting Fixtures (warm lantern & skylight gouache glows)
  lightPrimaryWarm: THREE.MeshToonMaterial;
  lightPrimaryWhite: THREE.MeshToonMaterial;
  lightSecondarySilver: THREE.MeshToonMaterial;
  lightSkylight: THREE.MeshToonMaterial;
  lightAccentViolet: THREE.MeshToonMaterial;
  lightFunctionalPath: THREE.MeshToonMaterial;
  // Megastructure Specialties
  satinAluminium: THREE.MeshToonMaterial;
  compositePanel: THREE.MeshToonMaterial;
  structuralGlass: THREE.MeshToonMaterial;
  darkBronzeFin: THREE.MeshToonMaterial;
  interiorDisplayBacking: THREE.MeshToonMaterial;
  interiorCoveWash: THREE.MeshToonMaterial;
  // Selective illustrated mineral landmark accents (teal, cobalt, ochre — kept under legacy keys)
  neonCyan: THREE.MeshToonMaterial;
  neonBlue: THREE.MeshToonMaterial;
  neonAmber: THREE.MeshToonMaterial;
  // Pooled per-district identity materials (shared across shells, crowns, roofs & interiors)
  districtAccents: Record<MasterplanDistrictId, THREE.MeshToonMaterial>;
  districtRoofs: Record<MasterplanDistrictId, THREE.MeshToonMaterial>;
  // Outer city rings & living world
  cityTowerFacade: THREE.MeshToonMaterial;
  arcologyCladding: THREE.MeshToonMaterial;
  distantMonolith: THREE.MeshToonMaterial;
  transitPodBody: THREE.MeshToonMaterial;
  ambientCitizen: THREE.MeshToonMaterial;
  fountainRipple: THREE.MeshToonMaterial;
  // Dynamic Day / Evening / Night storybook palette calibration (zero rebuilds)
  applyTimeOfDay: (mode: NocturneTimeOfDay) => void;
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

/** Hand-drawn sketchbook blockwork / plank / ribbed gouache albedo texture */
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
      const stagger = row % 2 === 1 ? cellW * 0.5 : 0;
      const x = (col * cellW + stagger) % size;
      const y = row * cellH;
      if (rng() > 0.42) {
        ctx.globalAlpha = 0.22 + rng() * 0.2;
        ctx.fillStyle = options.altHex;
        ctx.fillRect(x, y, cellW, cellH);
        // Wrap around seam if staggered
        if (x + cellW > size) ctx.fillRect(0, y, x + cellW - size, cellH);
        ctx.globalAlpha = 1;
      }
    }
  }

  // Gouache paper speckle tooth
  for (let i = 0; i < 420; i++) {
    const px = rng() * size;
    const py = rng() * size;
    ctx.fillStyle = rng() > 0.5 ? 'rgba(255,250,238,0.12)' : 'rgba(30,24,46,0.06)';
    ctx.fillRect(px, py, 1.5, 1.5);
  }

  // Hand-inked cross-hatch strokes
  const hatches = options.hatchCount ?? 38;
  ctx.strokeStyle = options.inkHex;
  ctx.globalAlpha = 0.14;
  ctx.lineWidth = 1.1;
  for (let i = 0; i < hatches; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const len = 10 + rng() * 20;
    const ang = -Math.PI * 0.25 + (rng() - 0.5) * 0.18;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // Crisp hand-ruled mortar / rib ink lines with slight human wobble
  ctx.strokeStyle = options.inkHex;
  ctx.globalAlpha = 0.34;
  ctx.lineWidth = options.verticalRibs ? 2 : 1.7;
  if (options.verticalRibs) {
    for (let x = 0; x < size; x += 16) {
      ctx.beginPath();
      ctx.moveTo(x + (rng() - 0.5) * 0.8, 0);
      ctx.lineTo(x + (rng() - 0.5) * 0.8, size);
      ctx.stroke();
    }
  } else {
    for (let row = 0; row <= options.rows; row++) {
      const y = row * cellH;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.quadraticCurveTo(size * 0.5, y + (rng() - 0.5) * 1.4, size, y);
      ctx.stroke();
    }
    for (let row = 0; row < options.rows; row++) {
      const stagger = row % 2 === 1 ? cellW * 0.5 : 0;
      for (let col = 0; col < options.cols; col++) {
        const x = (col * cellW + stagger) % size;
        ctx.beginPath();
        ctx.moveTo(x, row * cellH);
        ctx.lineTo(x + (rng() - 0.5) * 0.9, (row + 1) * cellH);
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

/** Stylized illustrated watercolor/gouache building facade with inked window frames */
function createIllustratedCityFacade(
  seed: number,
  anisotropy: number,
  disposables: Array<{ dispose: () => void }>,
  paletteTone: 'warm' | 'cool',
): { map: THREE.CanvasTexture; emissiveMap: THREE.CanvasTexture } {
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

  // Soft storybook wall base (warm cream/terracotta-tinted or cool slate-blue)
  aCtx.fillStyle = paletteTone === 'warm' ? '#e7dac2' : '#c6d1df';
  aCtx.fillRect(0, 0, w, h);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, w, h);

  const cols = 8;
  const rows = 20;
  const cw = w / cols;
  const ch = h / rows;

  for (let r = 0; r < rows; r++) {
    const isBand = r % 5 === 0;
    if (isBand) {
      // Hand-inked architectural cornice/spandrel stripe
      aCtx.fillStyle = paletteTone === 'warm' ? '#d4c0a1' : '#a8b8cc';
      aCtx.fillRect(0, r * ch, w, ch * 0.42);
      aCtx.strokeStyle = 'rgba(30, 25, 48, 0.35)';
      aCtx.lineWidth = 1.5;
      aCtx.beginPath();
      aCtx.moveTo(0, r * ch + ch * 0.42);
      aCtx.lineTo(w, r * ch + ch * 0.42);
      aCtx.stroke();
    }

    for (let c = 0; c < cols; c++) {
      const px = c * cw + 5;
      const py = r * ch + 5;
      const pw = cw - 10;
      const ph = ch - 9;

      // Illustrated sky-reflecting cartoon pane
      const isLit = rng() < 0.28;
      if (isLit) {
        const litTone = rng() < 0.72 ? '#ffe8a8' : rng() < 0.9 ? '#c8e4ff' : '#d6c8ff';
        aCtx.fillStyle = litTone;
        aCtx.fillRect(px, py, pw, ph);
        eCtx.fillStyle = litTone;
        eCtx.globalAlpha = 0.65;
        eCtx.fillRect(px, py, pw, ph);
        eCtx.globalAlpha = 1;
      } else {
        aCtx.fillStyle = paletteTone === 'warm' ? '#7a94ad' : '#647f9e';
        aCtx.fillRect(px, py, pw, ph);
        // Diagonal cartoon highlight streak inside window glass
        aCtx.fillStyle = 'rgba(255, 252, 240, 0.34)';
        aCtx.beginPath();
        aCtx.moveTo(px + 2, py + ph - 3);
        aCtx.lineTo(px + pw - 3, py + 2);
        aCtx.lineTo(px + pw - 1, py + 5);
        aCtx.lineTo(px + 5, py + ph - 1);
        aCtx.closePath();
        aCtx.fill();
      }

      // Crisp hand-inked window frame outline
      aCtx.strokeStyle = '#221c33';
      aCtx.lineWidth = 1.6;
      aCtx.strokeRect(px, py, pw, ph);
    }
  }

  // Subtle vertical drafting lines
  aCtx.strokeStyle = 'rgba(34, 28, 51, 0.16)';
  aCtx.lineWidth = 1.2;
  for (let c = 0; c <= cols; c++) {
    aCtx.beginPath();
    aCtx.moveTo(c * cw, 0);
    aCtx.lineTo(c * cw, h);
    aCtx.stroke();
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

  disposables.push(map, emissiveMap);
  return { map, emissiveMap };
}

/** Stylized hand-drawn water ripple texture */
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

  ctx.fillStyle = '#5fa8bd';
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = 'rgba(255, 252, 240, 0.45)';
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  for (let i = 0; i < 36; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const len = 18 + rng() * 30;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + len * 0.5, y - 4, x + len, y);
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(28, 56, 78, 0.25)';
  ctx.lineWidth = 1.6;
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
  roughnessMap: THREE.CanvasTexture;
  metalnessMap: THREE.CanvasTexture;
  aoMap: THREE.CanvasTexture;
}

/** Compact tileable surface maps shared across the city's close-up architectural details. */
function createArchitecturalPbrMaps(options: {
  seed: number;
  metal: boolean;
  anisotropy: number;
  textureSize: number;
  disposables: Array<{ dispose: () => void }>;
}): ArchitecturalPbrMapSet {
  const size = Math.max(64, Math.min(512, Math.floor(options.textureSize)));
  const rng = makeRng(options.seed);
  const canvases = Array.from({ length: 4 }, () => {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    return canvas;
  });
  const [albedoCanvas, roughnessCanvas, metalnessCanvas, aoCanvas] = canvases;
  const albedoCtx = albedoCanvas.getContext('2d');
  const roughnessCtx = roughnessCanvas.getContext('2d');
  const metalnessCtx = metalnessCanvas.getContext('2d');
  const aoCtx = aoCanvas.getContext('2d');
  if (!albedoCtx || !roughnessCtx || !metalnessCtx || !aoCtx) {
    throw new Error('Unable to create architectural PBR texture canvases');
  }
  const albedo = albedoCtx.createImageData(size, size);
  const roughness = roughnessCtx.createImageData(size, size);
  const metalness = metalnessCtx.createImageData(size, size);
  const ao = aoCtx.createImageData(size, size);
  const base = options.metal ? [144, 158, 178] : [202, 192, 174];
  // Periodic value noise avoids visible seams when the maps repeat across large surfaces.
  const noiseSize = 32;
  const makeNoiseGrid = () => {
    const grid = new Float32Array(noiseSize * noiseSize);
    for (let i = 0; i < grid.length; i++) grid[i] = rng() - 0.5;
    return grid;
  };
  const colorNoise = makeNoiseGrid();
  const roughNoise = makeNoiseGrid();
  const metalNoise = makeNoiseGrid();
  const aoNoise = makeNoiseGrid();
  const sampleNoise = (grid: Float32Array, x: number, y: number): number => {
    const gx = (x / size) * noiseSize;
    const gy = (y / size) * noiseSize;
    const x0 = Math.floor(gx) % noiseSize;
    const y0 = Math.floor(gy) % noiseSize;
    const x1 = (x0 + 1) % noiseSize;
    const y1 = (y0 + 1) % noiseSize;
    const sx = (gx - Math.floor(gx)) ** 2 * (3 - 2 * (gx - Math.floor(gx)));
    const sy = (gy - Math.floor(gy)) ** 2 * (3 - 2 * (gy - Math.floor(gy)));
    const a = grid[y0 * noiseSize + x0] * (1 - sx) + grid[y0 * noiseSize + x1] * sx;
    const b = grid[y1 * noiseSize + x0] * (1 - sx) + grid[y1 * noiseSize + x1] * sx;
    return a * (1 - sy) + b * sy;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const brushedGrain = options.metal
        ? Math.sin((x / size) * Math.PI * 2 * 44) * 0.035
        : Math.sin((y / size) * Math.PI * 2 * 8) * 0.018;
      const micro = sampleNoise(colorNoise, x, y) * (options.metal ? 24 : 36);
      const tileX = x % 64;
      const tileY = y % 64;
      const joint = !options.metal &&
        (tileX < 2 || tileX >= 62 || tileY < 2 || tileY >= 62);
      const tone = joint ? -24 : micro + brushedGrain * 255;
      for (let channel = 0; channel < 3; channel++) {
        albedo.data[i + channel] = Math.max(0, Math.min(255, base[channel] + tone));
      }
      albedo.data[i + 3] = 255;

      const roughSample = sampleNoise(roughNoise, x, y);
      const metalSample = sampleNoise(metalNoise, x, y);
      const aoSample = sampleNoise(aoNoise, x, y);
      const roughValue = options.metal
        ? 134 + Math.round(roughSample * 48)
        : 232 + Math.round(roughSample * 24);
      for (let channel = 0; channel < 3; channel++) {
        roughness.data[i + channel] = roughValue;
        metalness.data[i + channel] = options.metal ? 220 + Math.round(metalSample * 40) : 0;
        ao.data[i + channel] = joint ? 172 : 246 + Math.round(aoSample * 18);
      }
      roughness.data[i + 3] = metalness.data[i + 3] = ao.data[i + 3] = 255;
      // Relief is generated by createArchitecturalReliefNormalMap below.
    }
  }

  albedoCtx.putImageData(albedo, 0, 0);
  roughnessCtx.putImageData(roughness, 0, 0);
  metalnessCtx.putImageData(metalness, 0, 0);
  aoCtx.putImageData(ao, 0, 0);

  const makeCanvasMap = (canvas: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture => {
    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(2, 2);
    texture.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    texture.anisotropy = Math.min(8, Math.max(1, options.anisotropy));
    texture.generateMipmaps = true;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    options.disposables.push(texture);
    return texture;
  };

  const normalMap = createArchitecturalReliefNormalMap({
    seed: options.seed,
    metal: options.metal,
    textureSize: size,
    anisotropy: options.anisotropy,
    disposables: options.disposables,
  });

  return {
    map: makeCanvasMap(albedoCanvas, true),
    normalMap,
    roughnessMap: makeCanvasMap(roughnessCanvas, false),
    metalnessMap: makeCanvasMap(metalnessCanvas, false),
    aoMap: makeCanvasMap(aoCanvas, false),
  };
}

export function createNocturneMaterialLibrary(
  maxAnisotropy = 4,
  options: { pbrTextureSize?: number } = {},
): NocturneMaterialLibrary {
  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };

  // Crisp 4-band cartoon cel ramp shared by EVERY object in the world & 2.5D artifacts
  const dayPreset = NOCTURNE_LIGHTING_PRESETS.day;
  const toonGradient = createToonGradient(dayPreset.toonRampStops);
  disposables.push(toonGradient);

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

  const makeToon = (params: THREE.MeshToonMaterialParameters) =>
    track(
      new THREE.MeshToonMaterial({
        gradientMap: toonGradient,
        ...params,
      }),
    );

  const pbrTextureSize = Math.max(
    0,
    Math.min(512, Math.floor(options.pbrTextureSize ?? 256)),
  );
  let architecturalStoneDetail: THREE.MeshStandardMaterial | THREE.MeshToonMaterial;
  let architecturalMetalDetail: THREE.MeshStandardMaterial | THREE.MeshToonMaterial;
  let architecturalStoneNormalMap: THREE.DataTexture;
  let architecturalMetalNormalMap: THREE.DataTexture;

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
    architecturalStoneNormalMap = architecturalStoneMaps.normalMap;
    architecturalMetalNormalMap = architecturalMetalMaps.normalMap;
    architecturalStoneDetail = track(new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: architecturalStoneMaps.map,
      normalMap: architecturalStoneMaps.normalMap,
      normalScale: new THREE.Vector2(0.24, 0.24),
      roughness: 0.92,
      roughnessMap: architecturalStoneMaps.roughnessMap,
      metalness: 0,
      metalnessMap: architecturalStoneMaps.metalnessMap,
      aoMap: architecturalStoneMaps.aoMap,
      aoMapIntensity: 0.28,
      envMapIntensity: 0.16,
    }));
    architecturalMetalDetail = track(new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: architecturalMetalMaps.map,
      normalMap: architecturalMetalMaps.normalMap,
      normalScale: new THREE.Vector2(0.2, 0.2),
      roughness: 0.42,
      roughnessMap: architecturalMetalMaps.roughnessMap,
      metalness: 0.68,
      metalnessMap: architecturalMetalMaps.metalnessMap,
      aoMap: architecturalMetalMaps.aoMap,
      aoMapIntensity: 0.22,
      envMapIntensity: 0.22,
    }));
  } else {
    // Software/mobile keeps only two tiny 64px relief maps for the existing toon surfaces.
    // No PBR albedo, roughness, metalness or AO maps are allocated on this branch.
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
    architecturalStoneDetail = makeToon({ color: 0xd7cbb7 });
    architecturalMetalDetail = makeToon({ color: 0x8998af });
  }

  // MeshToonMaterial uses the same tangent-space normal-map shader chunks.
  // Keep the cel ramp; add only low-strength normals for perceptible stone grain
  // and brushed metal highlights on the hero-building surfaces.
  const withToonNormal = (
    material: THREE.MeshToonMaterial,
    normalMap: THREE.DataTexture,
    strength: number,
  ): THREE.MeshToonMaterial => {
    Object.assign(material, {
      normalMap,
      normalScale: new THREE.Vector2(strength, strength),
    });
    material.needsUpdate = true;
    return material;
  };

  // Hand-illustrated procedural Canvas2D textures
  const limeTex = createIllustratedBlockTexture({
    seed: 1011,
    baseHex: '#f1e7d2',
    altHex: '#e4d5b8',
    inkHex: '#2c2540',
    rows: 4,
    cols: 2,
    repeatX: 2,
    repeatY: 2,
    anisotropy: maxAnisotropy,
    disposables,
  });
  const travTex = createIllustratedBlockTexture({
    seed: 2023,
    baseHex: '#e6d3b3',
    altHex: '#d8be98',
    inkHex: '#3c2e28',
    rows: 6,
    cols: 2,
    repeatX: 2,
    repeatY: 2,
    anisotropy: maxAnisotropy,
    disposables,
  });
  const concTex = createIllustratedBlockTexture({
    seed: 3037,
    baseHex: '#c6ced6',
    altHex: '#b2bcc9',
    inkHex: '#242b3d',
    rows: 4,
    cols: 2,
    repeatX: 2,
    repeatY: 2,
    anisotropy: maxAnisotropy,
    disposables,
  });
  const ribbedTex = createIllustratedBlockTexture({
    seed: 4049,
    baseHex: '#b7c7d9',
    altHex: '#9fb3ca',
    inkHex: '#20263a',
    rows: 4,
    cols: 4,
    repeatX: 3,
    repeatY: 2,
    verticalRibs: true,
    anisotropy: maxAnisotropy,
    disposables,
  });
  const timberTex = createIllustratedBlockTexture({
    seed: 5059,
    baseHex: '#b88255',
    altHex: '#9e6b40',
    inkHex: '#362319',
    rows: 8,
    cols: 1,
    repeatX: 2,
    repeatY: 2,
    anisotropy: maxAnisotropy,
    disposables,
  });
  const roadTex = createIllustratedBlockTexture({
    seed: 6067,
    baseHex: '#8d8b96',
    altHex: '#7d7a87',
    inkHex: '#262136',
    rows: 4,
    cols: 2,
    repeatX: 6,
    repeatY: 2,
    hatchCount: 28,
    anisotropy: maxAnisotropy,
    disposables,
  });
  const waterTex = createIllustratedWaterTexture(maxAnisotropy, disposables);
  const cityFacadeTex = createIllustratedCityFacade(7741, maxAnisotropy, disposables, 'warm');
  const arcologyFacadeTex = createIllustratedCityFacade(8821, maxAnisotropy, disposables, 'cool');

  // Core architectural surfaces
  const limestone = withToonNormal(makeToon({ color: 0xffffff, map: limeTex }), architecturalStoneNormalMap, 0.11);
  const travertine = withToonNormal(makeToon({ color: 0xffffff, map: travTex }), architecturalStoneNormalMap, 0.095);
  const basalt = withToonNormal(makeToon({ color: 0x5c647d, map: concTex }), architecturalStoneNormalMap, 0.1);
  const polishedConcrete = withToonNormal(makeToon({ color: 0xdbe0e5, map: concTex }), architecturalStoneNormalMap, 0.045);
  const texturedConcrete = withToonNormal(makeToon({ color: 0xc8ced6, map: concTex }), architecturalStoneNormalMap, 0.085);
  const sculptedStone = withToonNormal(makeToon({ color: 0xd9cdb8, map: limeTex }), architecturalStoneNormalMap, 0.12);

  // Painted structural metals & warm terracotta/bronze trims
  const brushedSteel = withToonNormal(makeToon({ color: 0xaab8c9 }), architecturalMetalNormalMap, 0.07);
  const titanium = withToonNormal(makeToon({ color: 0xc2cfe0 }), architecturalMetalNormalMap, 0.055);
  const gunmetal = withToonNormal(makeToon({ color: 0x526078 }), architecturalMetalNormalMap, 0.06);
  const anodizedAluminium = makeToon({ color: 0x45536b });
  const bronze = makeToon({ color: 0xc9834b });
  const darkBronzeFin = makeToon({ color: 0x9c6238 });
  const satinAluminium = withToonNormal(makeToon({ color: 0xd8dfe8 }), architecturalMetalNormalMap, 0.06);
  const compositePanel = withToonNormal(makeToon({ color: 0xc9d3e0, map: ribbedTex }), architecturalMetalNormalMap, 0.055);
  const ribbedPanel = withToonNormal(makeToon({ color: 0xffffff, map: ribbedTex }), architecturalMetalNormalMap, 0.045);
  const perforatedMetal = makeToon({ color: 0x7a89a1 });

  // Stylized cartoon glass
  const clearGlass = makeToon({
    color: 0xaed4ed,
    transparent: true,
    opacity: 0.52,
    depthWrite: false,
  });
  const smokedGlass = makeToon({
    color: 0x6f8fb3,
    transparent: true,
    opacity: 0.64,
    depthWrite: false,
  });
  const frostedGlass = makeToon({
    color: 0xe6eff7,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  const structuralGlass = makeToon({
    color: 0x8fc0e3,
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
  });

  // Natural storybook timber, foliage & painted water
  const warmTimber = makeToon({ color: 0xffffff, map: timberTex });
  const darkHardwood = makeToon({ color: 0x8a5b39, map: timberTex });
  const foliageCanopy = makeToon({ color: 0x6ca875 });
  const treeBark = makeToon({ color: 0x7a573d });
  const waterSurface = makeToon({
    color: 0xffffff,
    map: waterTex,
    transparent: true,
    opacity: 0.88,
  });
  const fountainRipple = makeToon({
    color: 0xfff8e8,
    emissive: 0xfff2cf,
    emissiveIntensity: 0.3,
    transparent: true,
    opacity: 0.72,
  });

  const terrainTex = createIllustratedBlockTexture({
    seed: 9137,
    baseHex: '#efe8da',
    altHex: '#e7decc',
    inkHex: '#a3998b',
    rows: 2,
    cols: 2,
    repeatX: 64,
    repeatY: 64,
    hatchCount: 6,
    anisotropy: maxAnisotropy,
    disposables,
  });

  // Ground, boulevards & distant pastel hills
  const roadAsphalt = makeToon({ color: 0xffffff, map: roadTex });
  const sidewalkStone = makeToon({ color: 0xe8ddc8, map: limeTex });
  const terrainGround = makeToon({
    color: 0xe6decb,
    map: terrainTex,
    polygonOffset: true,
    polygonOffsetFactor: 4,
    polygonOffsetUnits: 4,
  });
  const parkTurfTex = createIllustratedBlockTexture({
    seed: 9421,
    baseHex: '#b9cc9e',
    altHex: '#a5bd8a',
    inkHex: '#4f6346',
    rows: 4,
    cols: 4,
    repeatX: 3,
    repeatY: 3,
    hatchCount: 16,
    anisotropy: maxAnisotropy,
    disposables,
  });
  const parkTurf = makeToon({
    color: 0xffffff,
    map: parkTurfTex,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  const buildingAoTex = createBuildingAoTexture(disposables);
  const buildingAoMat = track(
    new THREE.MeshBasicMaterial({
      map: buildingAoTex,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );
  const horizonRidge = makeToon({ color: 0x99aec4 });
  const distantMonolith = makeToon({ color: 0x91a4bd });

  // Restrained storybook lantern & accent glows (zero garish neon haze)
  const lightPrimaryWarm = makeToon({ color: 0xfff2cf, emissive: 0xffd585, emissiveIntensity: 0.45 });
  const lightPrimaryWhite = makeToon({ color: 0xfffaf0, emissive: 0xfff0d4, emissiveIntensity: 0.35 });
  const lightSecondarySilver = makeToon({ color: 0xd9e4f2, emissive: 0xb0c8e8, emissiveIntensity: 0.25 });
  const lightSkylight = makeToon({ color: 0xe6f2ff, emissive: 0xcce3fa, emissiveIntensity: 0.35 });
  const lightAccentViolet = makeToon({ color: 0x6c63cc, emissive: 0x5c53b8, emissiveIntensity: 0.38 });
  const lightFunctionalPath = makeToon({ color: 0xfae6b8, emissive: 0xf2c879, emissiveIntensity: 0.28 });

  const neonCyan = makeToon({ color: 0x1d7887, emissive: 0x1d7887, emissiveIntensity: 0.22 });
  const neonBlue = makeToon({ color: 0x2864a8, emissive: 0x2864a8, emissiveIntensity: 0.22 });
  const neonAmber = makeToon({ color: 0xa36222, emissive: 0xa36222, emissiveIntensity: 0.24 });

  // Pooled per-district identity accents & roof/parapet pigments (reused across all geometry)
  const districtAccents = {} as Record<MasterplanDistrictId, THREE.MeshToonMaterial>;
  const districtRoofs = {} as Record<MasterplanDistrictId, THREE.MeshToonMaterial>;
  for (const id of ALL_MASTERPLAN_DISTRICT_IDS) {
    const profile = DISTRICT_ART_DIRECTION[id];
    districtAccents[id] = makeToon({
      color: profile.accentHexLight,
      emissive: profile.accentHexLight,
      emissiveIntensity: 0.2,
    });
    districtRoofs[id] = makeToon({
      color: profile.roofTintHex,
      map: concTex,
    });
  }

  const interiorDisplayBacking = makeToon({ color: 0x2b324a, emissive: 0x3b4466, emissiveIntensity: 0.2 });
  const interiorCoveWash = makeToon({ color: 0xfff3d8, emissive: 0xf7d89c, emissiveIntensity: 0.4 });

  // Illustrated city towers & living characters/pods
  const cityTowerFacade = makeToon({
    color: 0xffffff,
    map: cityFacadeTex.map,
    emissive: 0xffffff,
    emissiveMap: cityFacadeTex.emissiveMap,
    emissiveIntensity: 0.14,
  });
  const arcologyCladding = makeToon({
    color: 0xffffff,
    map: arcologyFacadeTex.map,
    emissive: 0xffffff,
    emissiveMap: arcologyFacadeTex.emissiveMap,
    emissiveIntensity: 0.16,
  });
  const transitPodBody = makeToon({
    color: 0xf7ebd2,
    emissive: 0xf5d693,
    emissiveIntensity: 0.15,
  });
  const ambientCitizen = makeToon({ color: 0xd96f55 });

  const eveningRoofTint = new THREE.Color(0xe6bfa0);

  const applyTimeOfDay = (mode: NocturneTimeOfDay) => {
    const p = NOCTURNE_LIGHTING_PRESETS[mode];
    const isDark = mode === 'night';

    // Sync the shared 4-band toon ramp stops in-place so every bound MeshToonMaterial updates immediately.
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
    limestone.color.setHex(p.limestoneTintHex);
    travertine.color.setHex(p.travertineTintHex);
    sculptedStone.color.setHex(p.sculptedStoneTintHex);
    satinAluminium.color.setHex(p.satinAluminiumTintHex);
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

    for (const id of ALL_MASTERPLAN_DISTRICT_IDS) {
      const profile = DISTRICT_ART_DIRECTION[id];
      const hex = isDark ? profile.accentHexDark : profile.accentHexLight;
      districtAccents[id].color.set(hex);
      districtAccents[id].emissive.set(hex);
      districtAccents[id].emissiveIntensity = p.accentEmissive;
      districtRoofs[id].color.set(profile.roofTintHex);
      if (isDark) {
        districtRoofs[id].color.multiplyScalar(0.72);
      } else if (mode === 'evening') {
        districtRoofs[id].color.lerp(eveningRoofTint, 0.16);
      }
    }
  };

  // Start materials synchronized to the authoritative 'day' lighting preset
  applyTimeOfDay('day');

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
    titanium,
    gunmetal,
    anodizedAluminium,
    bronze,
    clearGlass,
    smokedGlass,
    frostedGlass,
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
    cityTowerFacade,
    arcologyCladding,
    distantMonolith,
    transitPodBody,
    ambientCitizen,
    fountainRipple,
    applyTimeOfDay,
    refreshTexturesAfterContextRestore: () => {
      for (const d of disposables) {
        if (d instanceof THREE.Texture) {
          d.needsUpdate = true;
        }
      }
    },
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
