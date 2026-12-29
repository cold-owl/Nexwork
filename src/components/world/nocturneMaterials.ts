import * as THREE from 'three';

/**
 * UNIFIED 2.5D ILLUSTRATED SKETCHBOOK MATERIAL LIBRARY.
 *
 * Replaces the legacy dark metallic PBR palette across the ENTIRE 6,000 × 6,000 m
 * megacity so every building, plaza, streetlamp, tree, transit pod, bridge, and
 * outer skyline tower shares the exact same cel-shaded, hand-inked, gouache-textured
 * cartoon aesthetic as the illustrated HUD and 3D artifacts.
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
  // Selective illustrated landmark accents (cobalt, teal, amber)
  neonCyan: THREE.MeshToonMaterial;
  neonBlue: THREE.MeshToonMaterial;
  neonAmber: THREE.MeshToonMaterial;
  // Outer city rings & living world
  cityTowerFacade: THREE.MeshToonMaterial;
  arcologyCladding: THREE.MeshToonMaterial;
  distantMonolith: THREE.MeshToonMaterial;
  transitPodBody: THREE.MeshToonMaterial;
  ambientCitizen: THREE.MeshToonMaterial;
  fountainRipple: THREE.MeshToonMaterial;
  // Dynamic Day / Evening / Night storybook palette calibration (zero rebuilds)
  applyTimeOfDay: (mode: 'day' | 'evening' | 'night') => void;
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
function createIllustratedWaterTexture(disposables: Array<{ dispose: () => void }>): THREE.CanvasTexture {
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

export function createNocturneMaterialLibrary(maxAnisotropy = 4): NocturneMaterialLibrary {
  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };

  // Crisp 4-band cartoon cel ramp shared by EVERY object in the world
  const toonGradient = createToonGradient([106, 158, 214, 255]);
  disposables.push(toonGradient);

  const inkOutlineMat = track(
    new THREE.MeshBasicMaterial({
      color: 0x221c33,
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
  const waterTex = createIllustratedWaterTexture(disposables);
  const cityFacadeTex = createIllustratedCityFacade(7741, maxAnisotropy, disposables, 'warm');
  const arcologyFacadeTex = createIllustratedCityFacade(8821, maxAnisotropy, disposables, 'cool');

  // Core architectural surfaces
  const limestone = makeToon({ color: 0xffffff, map: limeTex });
  const travertine = makeToon({ color: 0xffffff, map: travTex });
  const basalt = makeToon({ color: 0x5c647d, map: concTex });
  const polishedConcrete = makeToon({ color: 0xdbe0e5, map: concTex });
  const texturedConcrete = makeToon({ color: 0xc8ced6, map: concTex });
  const sculptedStone = makeToon({ color: 0xd9cdb8, map: limeTex });

  // Painted structural metals & warm terracotta/bronze trims
  const brushedSteel = makeToon({ color: 0xaab8c9 });
  const titanium = makeToon({ color: 0xc2cfe0 });
  const gunmetal = makeToon({ color: 0x526078 });
  const anodizedAluminium = makeToon({ color: 0x45536b });
  const bronze = makeToon({ color: 0xc9834b });
  const darkBronzeFin = makeToon({ color: 0x9c6238 });
  const satinAluminium = makeToon({ color: 0xd8dfe8 });
  const compositePanel = makeToon({ color: 0xc9d3e0, map: ribbedTex });
  const ribbedPanel = makeToon({ color: 0xffffff, map: ribbedTex });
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
    baseHex: '#e6dfd0',
    altHex: '#ddd4c2',
    inkHex: '#6b6258',
    rows: 4,
    cols: 4,
    repeatX: 160,
    repeatY: 160,
    hatchCount: 10,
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

  const neonCyan = makeToon({ color: 0x3b9fb5, emissive: 0x2d8ba1, emissiveIntensity: 0.35 });
  const neonBlue = makeToon({ color: 0x4b74c7, emissive: 0x3c64b5, emissiveIntensity: 0.35 });
  const neonAmber = makeToon({ color: 0xe08d3c, emissive: 0xd1792c, emissiveIntensity: 0.35 });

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

  const applyTimeOfDay = (mode: 'day' | 'evening' | 'night') => {
    if (mode === 'day') {
      inkOutlineMat.color.setHex(0x221c33);
      inkLineMat.color.setHex(0x221c33);
      inkLineMat.opacity = 0.72;
      inkLineSoftMat.color.setHex(0x2a233d);
      inkLineSoftMat.opacity = 0.38;

      terrainGround.color.setHex(0xede6d8);
      parkTurf.color.setHex(0xf4f7ec);
      buildingAoMat.opacity = 0.36;
      buildingAoMat.color.setHex(0xffffff);
      foliageCanopy.color.setHex(0x78b57d);
      horizonRidge.color.setHex(0x9cb3c9);
      distantMonolith.color.setHex(0x94a8c2);
      waterSurface.color.setHex(0xffffff);
      limestone.color.setHex(0xffffff);
      travertine.color.setHex(0xffffff);
      sculptedStone.color.setHex(0xe8decb);
      satinAluminium.color.setHex(0xd8dfe8);
      cityTowerFacade.color.setHex(0xffffff);
      cityTowerFacade.emissiveIntensity = 0.08;
      arcologyCladding.color.setHex(0xffffff);
      arcologyCladding.emissiveIntensity = 0.1;
      lightPrimaryWarm.emissiveIntensity = 0.22;
      lightPrimaryWhite.emissiveIntensity = 0.18;
      lightFunctionalPath.emissiveIntensity = 0.18;
      lightSecondarySilver.emissiveIntensity = 0.15;
      lightSkylight.emissiveIntensity = 0.22;
      lightAccentViolet.emissiveIntensity = 0.24;
      neonCyan.emissiveIntensity = 0.24;
      neonBlue.emissiveIntensity = 0.22;
      neonAmber.emissiveIntensity = 0.22;
      transitPodBody.emissiveIntensity = 0.1;
      fountainRipple.emissiveIntensity = 0.2;
    } else if (mode === 'night') {
      inkOutlineMat.color.setHex(0x0b0d17);
      inkLineMat.color.setHex(0x0b0d17);
      inkLineMat.opacity = 0.88;
      inkLineSoftMat.color.setHex(0x111524);
      inkLineSoftMat.opacity = 0.56;

      // Storybook Twilight Ink palette — still readable & richly tinted, never pure black
      terrainGround.color.setHex(0x3a4b6b);
      parkTurf.color.setHex(0x4b636e);
      buildingAoMat.opacity = 0.62;
      buildingAoMat.color.setHex(0x8899cc);
      foliageCanopy.color.setHex(0x4b7870);
      horizonRidge.color.setHex(0x2d3a57);
      distantMonolith.color.setHex(0x3d4d6e);
      waterSurface.color.setHex(0x5282a8);
      limestone.color.setHex(0xa3aec7);
      travertine.color.setHex(0x9c9db8);
      sculptedStone.color.setHex(0x8f98b5);
      satinAluminium.color.setHex(0x8291b0);
      cityTowerFacade.color.setHex(0xa1acc7);
      cityTowerFacade.emissiveIntensity = 1.05;
      arcologyCladding.color.setHex(0x94a4c2);
      arcologyCladding.emissiveIntensity = 1.08;
      lightPrimaryWarm.emissiveIntensity = 0.95;
      lightPrimaryWhite.emissiveIntensity = 0.82;
      lightFunctionalPath.emissiveIntensity = 0.72;
      lightSecondarySilver.emissiveIntensity = 0.45;
      lightSkylight.emissiveIntensity = 0.55;
      lightAccentViolet.emissiveIntensity = 0.82;
      neonCyan.emissiveIntensity = 0.82;
      neonBlue.emissiveIntensity = 0.78;
      neonAmber.emissiveIntensity = 0.88;
      transitPodBody.emissiveIntensity = 0.58;
      fountainRipple.emissiveIntensity = 0.55;
    } else {
      // Cozy Golden Hour Gouache
      inkOutlineMat.color.setHex(0x231b30);
      inkLineMat.color.setHex(0x231b30);
      inkLineMat.opacity = 0.76;
      inkLineSoftMat.color.setHex(0x302642);
      inkLineSoftMat.opacity = 0.45;

      terrainGround.color.setHex(0xcfb79f);
      parkTurf.color.setHex(0xc7c29e);
      buildingAoMat.opacity = 0.48;
      buildingAoMat.color.setHex(0xffe0c4);
      foliageCanopy.color.setHex(0x739c70);
      horizonRidge.color.setHex(0x7c84ad);
      distantMonolith.color.setHex(0x878ca8);
      waterSurface.color.setHex(0x79a4bd);
      limestone.color.setHex(0xfce6d0);
      travertine.color.setHex(0xf0d5ba);
      sculptedStone.color.setHex(0xe0c8b4);
      satinAluminium.color.setHex(0xcbc4d6);
      cityTowerFacade.color.setHex(0xf0d9cb);
      cityTowerFacade.emissiveIntensity = 0.58;
      arcologyCladding.color.setHex(0xd8d1e3);
      arcologyCladding.emissiveIntensity = 0.62;
      lightPrimaryWarm.emissiveIntensity = 0.72;
      lightPrimaryWhite.emissiveIntensity = 0.6;
      lightFunctionalPath.emissiveIntensity = 0.52;
      lightSecondarySilver.emissiveIntensity = 0.34;
      lightSkylight.emissiveIntensity = 0.42;
      lightAccentViolet.emissiveIntensity = 0.58;
      neonCyan.emissiveIntensity = 0.58;
      neonBlue.emissiveIntensity = 0.55;
      neonAmber.emissiveIntensity = 0.68;
      transitPodBody.emissiveIntensity = 0.38;
      fountainRipple.emissiveIntensity = 0.42;
    }
  };

  return {
    toonGradient,
    inkOutlineMat,
    inkLineMat,
    inkLineSoftMat,
    limestone,
    travertine,
    basalt,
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
