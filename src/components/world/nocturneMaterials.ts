import * as THREE from 'three';
import {
  ALL_MASTERPLAN_DISTRICT_IDS,
  DISTRICT_ART_DIRECTION,
  NOCTURNE_LIGHTING_PRESETS,
  type NocturneTimeOfDay,
} from '../../lib/nocturneArtDirection';
import type { MasterplanDistrictId } from '../../lib/nocturneMasterplan';

/**
 * NEXT-GENERATION SCI-FI MEGACITY PBR MATERIAL LIBRARY.
 *
 * Physically based `MeshStandardMaterial` & `MeshPhysicalMaterial` palette across
 * the entire 6,000 × 6,000 m NOCTURNE metropolis: deep graphite, titanium silver,
 * cool metallic grey, midnight blue, architectural white, clearcoated reflective
 * glass blues, and restrained electric-cyan / violet / warm-amber accents.
 *
 * Zero external downloads — 100% procedural Canvas2D albedo/emissive & linear DataTexture maps.
 */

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
  titanium: THREE.MeshStandardMaterial;
  gunmetal: THREE.MeshStandardMaterial;
  anodizedAluminium: THREE.MeshStandardMaterial;
  bronze: THREE.MeshStandardMaterial;
  // Reflective Clearcoated Architectural Glazing
  clearGlass: THREE.MeshPhysicalMaterial;
  smokedGlass: THREE.MeshPhysicalMaterial;
  frostedGlass: THREE.MeshPhysicalMaterial;
  // Biophilic & Environmental
  warmTimber: THREE.MeshStandardMaterial;
  darkHardwood: THREE.MeshStandardMaterial;
  foliageCanopy: THREE.MeshStandardMaterial;
  treeBark: THREE.MeshStandardMaterial;
  waterSurface: THREE.MeshPhysicalMaterial;
  // Engineered panels, roads & terrain
  ribbedPanel: THREE.MeshStandardMaterial;
  perforatedMetal: THREE.MeshStandardMaterial;
  roadAsphalt: THREE.MeshStandardMaterial;
  sidewalkStone: THREE.MeshStandardMaterial;
  terrainGround: THREE.MeshStandardMaterial;
  parkTurf: THREE.MeshStandardMaterial;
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

  // Cool dark basalt-slate megacity ground plate
  ctx.fillStyle = '#243045';
  ctx.fillRect(0, 0, size, size);

  const washColors = ['#2b3952', '#1e283b', '#26344a', '#1b2436', '#314059'];
  for (let i = 0; i < 36; i++) {
    const cx = rng() * size;
    const cy = rng() * size;
    const radius = 44 + rng() * 96;
    const hex = washColors[Math.floor(rng() * washColors.length)];
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const px = cx + ox;
        const py = cy + oy;
        if (px + radius < 0 || px - radius > size || py + radius < 0 || py - radius > size) continue;
        const grad = ctx.createRadialGradient(px, py, radius * 0.08, px, py, radius);
        grad.addColorStop(0, hex);
        grad.addColorStop(1, 'rgba(36,48,69,0)');
        ctx.globalAlpha = 0.28 + rng() * 0.2;
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(px, py, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.globalAlpha = 1;

  // Fine mineral grain / engineered concrete aggregate
  for (let i = 0; i < 1800; i++) {
    const px = rng() * size;
    const py = rng() * size;
    const s = 1 + rng() * 1.5;
    ctx.fillStyle = rng() > 0.5 ? 'rgba(180,210,245,0.06)' : 'rgba(6,10,18,0.12)';
    ctx.fillRect(px, py, s, s);
  }

  // Crisp futuristic urban infrastructure grid & micro-avenue subdivisions
  ctx.strokeStyle = 'rgba(92, 158, 214, 0.24)';
  ctx.lineWidth = 1.6;
  for (let g = 0; g < 4; g++) {
    const pos = (g / 4) * size;
    ctx.beginPath();
    ctx.moveTo(0, pos);
    ctx.lineTo(size, pos);
    ctx.moveTo(pos, 0);
    ctx.lineTo(pos, size);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(72, 165, 224, 0.12)';
  ctx.lineWidth = 1;
  for (let g = 1; g < 8; g += 2) {
    const pos = (g / 8) * size;
    ctx.beginPath();
    ctx.moveTo(0, pos);
    ctx.lineTo(size, pos);
    ctx.moveTo(pos, 0);
    ctx.lineTo(pos, size);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(64, 128, 178, 0.08)';
  ctx.fillRect(14, 14, 100, 100);
  ctx.fillRect(270, 270, 100, 100);
  ctx.strokeStyle = 'rgba(64, 196, 235, 0.16)';
  ctx.lineWidth = 1;
  ctx.strokeRect(128, 128, 256, 256);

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

/** High-tech glass curtain-wall skyscraper facade with metallic spandrels, roughness variance & interior lighting */
function createIllustratedCityFacade(
  seed: number,
  anisotropy: number,
  disposables: Array<{ dispose: () => void }>,
  paletteTone: 'warm' | 'cool',
): { map: THREE.CanvasTexture; emissiveMap: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture } {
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

  const rCanvas = document.createElement('canvas');
  rCanvas.width = w;
  rCanvas.height = h;
  const rCtx = rCanvas.getContext('2d')!;

  // Sleek metallic frame base (titanium silver or anodized midnight graphite)
  aCtx.fillStyle = paletteTone === 'warm' ? '#6a798f' : '#26344a';
  aCtx.fillRect(0, 0, w, h);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, w, h);
  // Spandrels & mullions satin rough (~0.48), glass glossy (~0.09)
  rCtx.fillStyle = 'rgb(128,128,128)';
  rCtx.fillRect(0, 0, w, h);

  const cols = 8;
  const rows = 24;
  const cw = w / cols;
  const ch = h / rows;

  for (let r = 0; r < rows; r++) {
    const isMechFloor = r % 8 === 0;
    const isAccentBand = r === 12 || r === 22;
    if (isMechFloor) {
      aCtx.fillStyle = paletteTone === 'warm' ? '#8c9eb5' : '#3a4b66';
      aCtx.fillRect(0, r * ch, w, ch * 0.65);
      // Mechanical louver lines
      aCtx.fillStyle = 'rgba(12, 20, 34, 0.45)';
      for (let ly = 2; ly < ch * 0.6; ly += 4) {
        aCtx.fillRect(0, r * ch + ly, w, 1.5);
      }
      rCtx.fillStyle = 'rgb(155,155,155)';
      rCtx.fillRect(0, r * ch, w, ch * 0.65);
      continue;
    }
    if (isAccentBand) {
      const bandColor = paletteTone === 'warm' ? '#f2b368' : '#38d6f5';
      eCtx.fillStyle = bandColor;
      eCtx.globalAlpha = 0.55;
      eCtx.fillRect(0, r * ch + ch * 0.72, w, 2.5);
      eCtx.globalAlpha = 1;
    }

    const floorOccupancy = isAccentBand ? 0.65 : 0.16 + rng() * 0.42;
    const isWarmFloor = rng() < 0.68;
    for (let c = 0; c < cols; c++) {
      const px = c * cw + 2.5;
      const py = r * ch + 2.5;
      const pw = cw - 5;
      const ph = ch - 5;

      // Glossy low-roughness curtain glass pixel
      rCtx.fillStyle = 'rgb(20,20,20)';
      rCtx.fillRect(px, py, pw, ph);

      const isLit = rng() < floorOccupancy;
      if (isLit) {
        const pick = rng();
        const litTop = pick < 0.56 || isWarmFloor
          ? '#fff0cc'
          : pick < 0.86
            ? '#e0f0ff'
            : '#9ce8ff';
        const litBot = pick < 0.56 || isWarmFloor
          ? '#cf8d4a'
          : pick < 0.86
            ? '#6c9bd1'
            : '#3ea8d4';
        const litIntensity = 0.36 + rng() * 0.54;
        aCtx.fillStyle = paletteTone === 'warm' ? '#415f80' : '#294569';
        aCtx.fillRect(px, py, pw, ph);

        // Interior room vertical light falloff (brighter near ceiling fixtures, warmer/dimmer below)
        const roomGrad = eCtx.createLinearGradient(px, py, px, py + ph);
        roomGrad.addColorStop(0, litTop);
        roomGrad.addColorStop(0.58, litTop);
        roomGrad.addColorStop(1, litBot);
        eCtx.fillStyle = roomGrad;
        eCtx.globalAlpha = litIntensity;
        eCtx.fillRect(px + 1, py + 1.5, pw - 2, ph - 2.5);

        // Occasional subtle interior ceiling blind / mullion silhouette for architectural realism
        if (rng() < 0.32) {
          eCtx.fillStyle = '#090e1c';
          eCtx.globalAlpha = 0.42;
          eCtx.fillRect(px + 1, py + 1.5, pw - 2, ph * (0.28 + rng() * 0.25));
        }
        eCtx.globalAlpha = 1;
      } else {
        // Reflective cool sky-blue / midnight sapphire glazing gradient with sky horizon flip
        const glassGrad = aCtx.createLinearGradient(px, py, px + pw, py + ph);
        if (paletteTone === 'warm') {
          glassGrad.addColorStop(0, '#6a92ba');
          glassGrad.addColorStop(0.45, '#3e628c');
          glassGrad.addColorStop(1, '#1e3552');
        } else {
          glassGrad.addColorStop(0, '#44709c');
          glassGrad.addColorStop(0.48, '#1f3e63');
          glassGrad.addColorStop(1, '#0e1d36');
        }
        aCtx.fillStyle = glassGrad;
        aCtx.fillRect(px, py, pw, ph);
      }

      // Crisp metallic bevel gleam line along top transom
      aCtx.fillStyle = 'rgba(218, 240, 255, 0.2)';
      aCtx.fillRect(px, py, pw, 1.5);
    }
  }

  // Sleek titanium vertical facade fins
  aCtx.fillStyle = paletteTone === 'warm' ? 'rgba(215, 228, 245, 0.25)' : 'rgba(150, 185, 220, 0.18)';
  for (let c = 0; c <= cols; c += 2) {
    aCtx.fillRect(c * cw - 1, 0, 2, h);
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

  const roughnessMap = new THREE.CanvasTexture(rCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.anisotropy = Math.min(8, anisotropy);
  roughnessMap.needsUpdate = true;

  disposables.push(map, emissiveMap, roughnessMap);
  return { map, emissiveMap, roughnessMap };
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

  const makePbr = (params: THREE.MeshStandardMaterialParameters) =>
    track(
      new THREE.MeshStandardMaterial({
        roughness: 0.5,
        metalness: 0.15,
        ...params,
      }),
    );
  const makeGlass = (params: THREE.MeshPhysicalMaterialParameters) =>
    track(
      new THREE.MeshPhysicalMaterial({
        roughness: 0.08,
        metalness: 0.22,
        clearcoat: 1.0,
        clearcoatRoughness: 0.06,
        ior: 1.52,
        envMapIntensity: 1.45,
        transparent: true,
        depthWrite: false,
        ...params,
      }),
    );

  const pbrTextureSize = Math.max(
    0,
    Math.min(512, Math.floor(options.pbrTextureSize ?? 256)),
  );
  let architecturalStoneDetail: THREE.MeshStandardMaterial;
  let architecturalMetalDetail: THREE.MeshStandardMaterial;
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
      color: 0x627087,
      map: architecturalStoneMaps.map,
      normalMap: architecturalStoneMaps.normalMap,
      normalScale: new THREE.Vector2(0.32, 0.32),
      roughness: 0.54,
      roughnessMap: architecturalStoneMaps.roughnessMap,
      metalness: 0.18,
      metalnessMap: architecturalStoneMaps.metalnessMap,
      aoMap: architecturalStoneMaps.aoMap,
      aoMapIntensity: 0.36,
      envMapIntensity: 0.72,
    }));
    architecturalMetalDetail = track(new THREE.MeshStandardMaterial({
      color: 0xc8d4e6,
      map: architecturalMetalMaps.map,
      normalMap: architecturalMetalMaps.normalMap,
      normalScale: new THREE.Vector2(0.28, 0.28),
      roughness: 0.26,
      roughnessMap: architecturalMetalMaps.roughnessMap,
      metalness: 0.88,
      metalnessMap: architecturalMetalMaps.metalnessMap,
      aoMap: architecturalMetalMaps.aoMap,
      aoMapIntensity: 0.28,
      envMapIntensity: 1.1,
    }));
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
    architecturalStoneDetail = makePbr({ color: 0x56647a, roughness: 0.54, metalness: 0.18 });
    architecturalMetalDetail = makePbr({ color: 0xb8c7da, roughness: 0.28, metalness: 0.86 });
  }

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

  // Precision procedural architectural panel, cladding, road & curtain-wall textures
  const limeTex = createIllustratedBlockTexture({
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
  });
  const travTex = createIllustratedBlockTexture({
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
  });
  const concTex = createIllustratedBlockTexture({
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
  });
  const ribbedTex = createIllustratedBlockTexture({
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
  });
  const timberTex = createIllustratedBlockTexture({
    seed: 5059,
    baseHex: '#7a5236',
    altHex: '#634028',
    inkHex: '#2e1d12',
    rows: 8,
    cols: 1,
    repeatX: 2,
    repeatY: 2,
    anisotropy: maxAnisotropy,
    disposables,
  });
  const roadTex = createIllustratedBlockTexture({
    seed: 6067,
    baseHex: '#1b2230',
    altHex: '#161c28',
    inkHex: '#314259',
    rows: 4,
    cols: 2,
    repeatX: 6,
    repeatY: 2,
    anisotropy: maxAnisotropy,
    disposables,
  });
  const waterTex = createIllustratedWaterTexture(maxAnisotropy, disposables);
  const waterNormalMap = createWaterNormalMap(maxAnisotropy, disposables);
  const cityFacadeTex = createIllustratedCityFacade(7741, maxAnisotropy, disposables, 'warm');
  const arcologyFacadeTex = createIllustratedCityFacade(8821, maxAnisotropy, disposables, 'cool');

  // Primary architectural PBR cladding & structural graphite concrete
  const limestone = withPbrNormal(
    makePbr({ color: 0xe6edf6, map: limeTex, roughness: 0.38, metalness: 0.36, envMapIntensity: 0.92 }),
    architecturalStoneNormalMap,
    0.16,
  );
  const travertine = withPbrNormal(
    makePbr({ color: 0xc8d5e6, map: travTex, roughness: 0.32, metalness: 0.58, envMapIntensity: 1.05 }),
    architecturalStoneNormalMap,
    0.14,
  );
  const basalt = withPbrNormal(
    makePbr({ color: 0x202a3c, map: concTex, roughness: 0.44, metalness: 0.42, envMapIntensity: 0.85 }),
    architecturalStoneNormalMap,
    0.18,
  );
  const polishedConcrete = withPbrNormal(
    makePbr({ color: 0x526178, map: concTex, roughness: 0.48, metalness: 0.22, envMapIntensity: 0.72 }),
    architecturalStoneNormalMap,
    0.1,
  );
  const texturedConcrete = withPbrNormal(
    makePbr({ color: 0x3a475c, map: concTex, roughness: 0.52, metalness: 0.28, envMapIntensity: 0.7 }),
    architecturalStoneNormalMap,
    0.15,
  );
  const sculptedStone = withPbrNormal(
    makePbr({ color: 0x46546b, map: concTex, roughness: 0.44, metalness: 0.26, envMapIntensity: 0.75 }),
    architecturalStoneNormalMap,
    0.18,
  );

  // Aerospace brushed metals & anodized alloys (calibrated high-reflection sheen)
  const brushedSteel = withPbrNormal(
    makePbr({ color: 0xb8c7da, roughness: 0.2, metalness: 0.9, envMapIntensity: 1.4 }),
    architecturalMetalNormalMap,
    0.16,
  );
  const titanium = withPbrNormal(
    makePbr({ color: 0xd8e4f2, roughness: 0.18, metalness: 0.92, envMapIntensity: 1.48 }),
    architecturalMetalNormalMap,
    0.12,
  );
  const gunmetal = withPbrNormal(
    makePbr({ color: 0x2b384f, roughness: 0.24, metalness: 0.86, envMapIntensity: 1.28 }),
    architecturalMetalNormalMap,
    0.14,
  );
  const anodizedAluminium = makePbr({ color: 0x1d283d, roughness: 0.28, metalness: 0.82, envMapIntensity: 1.18 });
  const bronze = makePbr({ color: 0x9c8e7a, roughness: 0.22, metalness: 0.88, envMapIntensity: 1.32 });
  const darkBronzeFin = makePbr({ color: 0x57504a, roughness: 0.26, metalness: 0.84, envMapIntensity: 1.18 });
  const satinAluminium = withPbrNormal(
    makePbr({ color: 0xd8e4f2, roughness: 0.2, metalness: 0.86, envMapIntensity: 1.35 }),
    architecturalMetalNormalMap,
    0.14,
  );
  const compositePanel = withPbrNormal(
    makePbr({ color: 0x94a8c2, map: ribbedTex, roughness: 0.34, metalness: 0.58, envMapIntensity: 1.05 }),
    architecturalMetalNormalMap,
    0.12,
  );
  const ribbedPanel = withPbrNormal(
    makePbr({ color: 0x7a8ea8, map: ribbedTex, roughness: 0.36, metalness: 0.54, envMapIntensity: 1.0 }),
    architecturalMetalNormalMap,
    0.1,
  );
  const perforatedMetal = makePbr({ color: 0x41526e, roughness: 0.34, metalness: 0.76, envMapIntensity: 1.08 });

  // Clearcoated reflective architectural glass blues
  const clearGlass = makeGlass({
    color: 0x6cb0de,
    roughness: 0.05,
    metalness: 0.26,
    envMapIntensity: 1.85,
    opacity: 0.42,
  });
  const smokedGlass = makeGlass({
    color: 0x1e3859,
    roughness: 0.05,
    opacity: 0.72,
    metalness: 0.42,
    envMapIntensity: 1.9,
  });
  const frostedGlass = makeGlass({
    color: 0xa4c2de,
    roughness: 0.24,
    opacity: 0.66,
    envMapIntensity: 1.35,
  });
  const structuralGlass = makeGlass({
    color: 0x387db8,
    roughness: 0.05,
    opacity: 0.52,
    metalness: 0.38,
    envMapIntensity: 1.9,
  });

  // Biophilic timber, foliage & deep reflective sapphire water with moving ripple normal map
  const warmTimber = makePbr({ color: 0x82654f, map: timberTex, roughness: 0.52, metalness: 0.08 });
  const darkHardwood = makePbr({ color: 0x4a392e, map: timberTex, roughness: 0.46, metalness: 0.1 });
  const foliageCanopy = makePbr({ color: 0x2f6b50, roughness: 0.84, metalness: 0.0, envMapIntensity: 0.42 });
  const treeBark = makePbr({ color: 0x3b3532, roughness: 0.92, metalness: 0.0 });
  const waterSurface = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x185885,
      map: waterTex,
      normalMap: waterNormalMap,
      normalScale: new THREE.Vector2(0.32, 0.32),
      roughness: 0.04,
      metalness: 0.48,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      ior: 1.33,
      envMapIntensity: 2.05,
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
    transparent: true,
    opacity: 0.68,
  });

  const terrainTex = createIllustratedGroundWashTexture({
    seed: 9137,
    anisotropy: maxAnisotropy,
    disposables,
  });

  // Engineered asphalt with subtle architectural sheen for catching evening/night reflections
  const roadAsphalt = makePbr({
    color: 0x283347,
    map: roadTex,
    roughness: 0.28,
    metalness: 0.28,
    envMapIntensity: 1.02,
  });
  const sidewalkStone = makePbr({
    color: 0x46556b,
    map: concTex,
    roughness: 0.44,
    metalness: 0.22,
    envMapIntensity: 0.72,
  });
  const terrainGround = makePbr({
    color: 0x243045,
    map: terrainTex,
    roughness: 0.64,
    metalness: 0.14,
    envMapIntensity: 0.6,
    polygonOffset: true,
    polygonOffsetFactor: 4,
    polygonOffsetUnits: 4,
  });
  const parkTurfTex = createIllustratedBlockTexture({
    seed: 9421,
    baseHex: '#2f614b',
    altHex: '#244d3b',
    inkHex: '#18362a',
    rows: 4,
    cols: 4,
    repeatX: 3,
    repeatY: 3,
    anisotropy: maxAnisotropy,
    disposables,
  });
  const parkTurf = makePbr({
    color: 0x3a7056,
    map: parkTurfTex,
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 0.35,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  const buildingAoTex = createBuildingAoTexture(disposables);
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
  const horizonRidge = makePbr({ color: 0x364f70, roughness: 0.86, metalness: 0.08 });
  const distantMonolith = makePbr({ color: 0x2a3e5c, roughness: 0.46, metalness: 0.45, envMapIntensity: 0.85 });

  // Restrained architectural linear LED & holographic accents
  const lightPrimaryWarm = makePbr({ color: 0xffe4b8, emissive: 0xffb85c, emissiveIntensity: 0.5, roughness: 0.25 });
  const lightPrimaryWhite = makePbr({ color: 0xeef6ff, emissive: 0xcce4ff, emissiveIntensity: 0.46, roughness: 0.22 });
  const lightSecondarySilver = makePbr({ color: 0xbdd4ed, emissive: 0x7cb4f0, emissiveIntensity: 0.34, roughness: 0.24 });
  const lightSkylight = makePbr({ color: 0xcce8ff, emissive: 0x6ac4ff, emissiveIntensity: 0.52, roughness: 0.18 });
  const lightAccentViolet = makePbr({ color: 0x9b82ff, emissive: 0x7e6cf0, emissiveIntensity: 0.56, roughness: 0.22 });
  const lightFunctionalPath = makePbr({ color: 0x90e0ff, emissive: 0x38c6f0, emissiveIntensity: 0.48, roughness: 0.22 });

  const neonCyan = makePbr({ color: 0x7ce8ff, emissive: 0x22c8eb, emissiveIntensity: 0.58, roughness: 0.18, metalness: 0.2 });
  const neonBlue = makePbr({ color: 0x72b4ff, emissive: 0x3b82f6, emissiveIntensity: 0.56, roughness: 0.18, metalness: 0.2 });
  const neonAmber = makePbr({ color: 0xffc670, emissive: 0xf59e3d, emissiveIntensity: 0.54, roughness: 0.2, metalness: 0.15 });

  // Pooled per-district identity accents & roof/parapet pigments
  const districtAccents = {} as Record<MasterplanDistrictId, THREE.MeshStandardMaterial>;
  const districtRoofs = {} as Record<MasterplanDistrictId, THREE.MeshStandardMaterial>;
  for (const id of ALL_MASTERPLAN_DISTRICT_IDS) {
    const profile = DISTRICT_ART_DIRECTION[id];
    districtAccents[id] = makePbr({
      color: profile.accentHexDark,
      emissive: profile.accentHexDark,
      emissiveIntensity: 0.56,
      roughness: 0.22,
      metalness: 0.25,
    });
    districtRoofs[id] = makePbr({
      color: profile.roofTintHex,
      map: concTex,
      roughness: 0.4,
      metalness: 0.52,
      envMapIntensity: 0.9,
    });
  }

  const interiorDisplayBacking = makePbr({ color: 0x101829, emissive: 0x1c2d4a, emissiveIntensity: 0.26, roughness: 0.35, metalness: 0.5 });
  const interiorCoveWash = makePbr({ color: 0xe6f2ff, emissive: 0xaad4ff, emissiveIntensity: 0.48, roughness: 0.25 });

  // Reflective curtain-wall skyscraper & arcology cladding with normal relief & crisp glazing
  const cityTowerFacade = withPbrNormal(
    makePbr({
      color: 0xf4f8ff,
      map: cityFacadeTex.map,
      roughness: 0.92,
      roughnessMap: cityFacadeTex.roughnessMap,
      metalness: 0.72,
      envMapIntensity: 1.55,
      emissive: 0xffffff,
      emissiveMap: cityFacadeTex.emissiveMap,
      emissiveIntensity: 0.28,
    }),
    architecturalMetalNormalMap,
    0.09,
  );
  const arcologyCladding = withPbrNormal(
    makePbr({
      color: 0xeaf2fc,
      map: arcologyFacadeTex.map,
      roughness: 0.9,
      roughnessMap: arcologyFacadeTex.roughnessMap,
      metalness: 0.78,
      envMapIntensity: 1.65,
      emissive: 0xffffff,
      emissiveMap: arcologyFacadeTex.emissiveMap,
      emissiveIntensity: 0.34,
    }),
    architecturalMetalNormalMap,
    0.09,
  );
  const transitPodBody = makePbr({
    color: 0xdbe6f4,
    roughness: 0.24,
    metalness: 0.68,
    envMapIntensity: 1.2,
    emissive: 0x4fb8e6,
    emissiveIntensity: 0.34,
  });
  const ambientCitizen = makePbr({ color: 0x4f607d, roughness: 0.65, metalness: 0.15 });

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
    roadAsphalt.roughness = mode === 'day' ? 0.32 : mode === 'evening' ? 0.24 : 0.22;
    roadAsphalt.envMapIntensity = mode === 'day' ? 0.95 : mode === 'evening' ? 1.18 : 1.24;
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
    animateWater: (timeSec: number) => {
      waterTex.offset.set(timeSec * 0.012, timeSec * 0.007);
      waterNormalMap.offset.set(-timeSec * 0.018, timeSec * 0.014);
    },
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
