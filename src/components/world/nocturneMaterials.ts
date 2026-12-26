import * as THREE from 'three';

/**
 * NOCTURNE — Material-First Architectural PBR Library.
 *
 * Moves definitively beyond monochrome purple neon:
 * identity comes from limestone, travertine, basalt, concrete, titanium,
 * gunmetal, bronze, timber, clear/smoked/frosted glass, water, and vegetation,
 * balanced by 5-layer architectural illumination.
 *
 * Zero external downloads (100% procedural CanvasTexture + Sobel normal maps).
 */

export interface NocturneMaterialLibrary {
  // Stone & Concrete
  limestone: THREE.MeshStandardMaterial;
  travertine: THREE.MeshStandardMaterial;
  basalt: THREE.MeshStandardMaterial;
  polishedConcrete: THREE.MeshStandardMaterial;
  texturedConcrete: THREE.MeshStandardMaterial;
  sculptedStone: THREE.MeshStandardMaterial;
  // Metals
  brushedSteel: THREE.MeshStandardMaterial;
  titanium: THREE.MeshStandardMaterial;
  gunmetal: THREE.MeshStandardMaterial;
  anodizedAluminium: THREE.MeshStandardMaterial;
  bronze: THREE.MeshStandardMaterial;
  // Glass
  clearGlass: THREE.MeshPhysicalMaterial;
  smokedGlass: THREE.MeshPhysicalMaterial;
  frostedGlass: THREE.MeshPhysicalMaterial;
  // Natural
  warmTimber: THREE.MeshStandardMaterial;
  darkHardwood: THREE.MeshStandardMaterial;
  foliageCanopy: THREE.MeshStandardMaterial;
  treeBark: THREE.MeshStandardMaterial;
  waterSurface: THREE.MeshPhysicalMaterial;
  // Advanced architectural panels
  ribbedPanel: THREE.MeshStandardMaterial;
  perforatedMetal: THREE.MeshStandardMaterial;
  roadAsphalt: THREE.MeshStandardMaterial;
  sidewalkStone: THREE.MeshStandardMaterial;
  terrainGround: THREE.MeshStandardMaterial;
  horizonRidge: THREE.MeshStandardMaterial;
  // 5-Layer Lighting Materials (Zero flicker / restrained accent)
  lightPrimaryWarm: THREE.MeshStandardMaterial;
  lightPrimaryWhite: THREE.MeshStandardMaterial;
  lightSecondarySilver: THREE.MeshStandardMaterial;
  lightSkylight: THREE.MeshStandardMaterial;
  lightAccentViolet: THREE.MeshStandardMaterial;
  lightFunctionalPath: THREE.MeshStandardMaterial;
  // Futuristic Megastructure Specialties
  satinAluminium: THREE.MeshStandardMaterial;
  compositePanel: THREE.MeshStandardMaterial;
  structuralGlass: THREE.MeshPhysicalMaterial;
  darkBronzeFin: THREE.MeshStandardMaterial;
  interiorDisplayBacking: THREE.MeshStandardMaterial;
  interiorCoveWash: THREE.MeshStandardMaterial;
  // Lifecycle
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

function createProceduralTextureSet(options: {
  seed: number;
  baseHex: string;
  altHex: string;
  seamHex: string;
  rows: number;
  cols: number;
  repeatX: number;
  repeatY: number;
  grain: number;
  verticalRibs?: boolean;
  roughMin?: number;
  roughMax?: number;
  anisotropy: number;
  disposables: Array<{ dispose: () => void }>;
}): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture } {
  const size = 256;
  const rng = makeRng(options.seed);

  const aCanvas = document.createElement('canvas');
  aCanvas.width = size;
  aCanvas.height = size;
  const aCtx = aCanvas.getContext('2d')!;

  const bCanvas = document.createElement('canvas');
  bCanvas.width = size;
  bCanvas.height = size;
  const bCtx = bCanvas.getContext('2d')!;

  const rCanvas = document.createElement('canvas');
  rCanvas.width = size;
  rCanvas.height = size;
  const rCtx = rCanvas.getContext('2d')!;

  aCtx.fillStyle = options.baseHex;
  aCtx.fillRect(0, 0, size, size);

  bCtx.fillStyle = '#909090';
  bCtx.fillRect(0, 0, size, size);

  const rMin = options.roughMin ?? 140;
  const rMax = options.roughMax ?? 225;
  const rMid = Math.round((rMin + rMax) * 0.5);
  rCtx.fillStyle = `rgb(${rMid},${rMid},${rMid})`;
  rCtx.fillRect(0, 0, size, size);

  const cellW = size / options.cols;
  const cellH = size / options.rows;
  for (let row = 0; row < options.rows; row++) {
    for (let col = 0; col < options.cols; col++) {
      const stagger = row % 2 === 1 ? cellW * 0.5 : 0;
      const x = (col * cellW + stagger) % size;
      const y = row * cellH;
      if (rng() > 0.45) {
        aCtx.globalAlpha = 0.25 + rng() * 0.2;
        aCtx.fillStyle = options.altHex;
        aCtx.fillRect(x, y, cellW, cellH);
        aCtx.globalAlpha = 1;
      }
      const rShade = Math.round(rMin + rng() * (rMax - rMin));
      rCtx.fillStyle = `rgb(${rShade},${rShade},${rShade})`;
      rCtx.fillRect(x, y, cellW, cellH);
    }
  }

  // Fine mineral / brushed grain
  const img = aCtx.getImageData(0, 0, size, size);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rng() - 0.5) * options.grain;
    img.data[i] = Math.max(0, Math.min(255, img.data[i] + n));
    img.data[i + 1] = Math.max(0, Math.min(255, img.data[i + 1] + n));
    img.data[i + 2] = Math.max(0, Math.min(255, img.data[i + 2] + n));
  }
  aCtx.putImageData(img, 0, 0);

  if (options.verticalRibs) {
    for (let x = 0; x < size; x += 8) {
      aCtx.fillStyle = 'rgba(0,0,0,0.16)';
      aCtx.fillRect(x, 0, 2, size);
      bCtx.fillStyle = '#555555';
      bCtx.fillRect(x, 0, 2, size);
      bCtx.fillStyle = '#d4d4d4';
      bCtx.fillRect(x + 2, 0, 3, size);
    }
  } else {
    aCtx.strokeStyle = options.seamHex;
    aCtx.lineWidth = 2;
    bCtx.strokeStyle = '#383838';
    bCtx.lineWidth = 2;
    for (let row = 0; row <= options.rows; row++) {
      const y = row * cellH;
      aCtx.beginPath();
      aCtx.moveTo(0, y);
      aCtx.lineTo(size, y);
      aCtx.stroke();
      bCtx.beginPath();
      bCtx.moveTo(0, y);
      bCtx.lineTo(size, y);
      bCtx.stroke();
    }
    for (let col = 0; col <= options.cols; col++) {
      const x = col * cellW;
      aCtx.beginPath();
      aCtx.moveTo(x, 0);
      aCtx.lineTo(x, size);
      aCtx.stroke();
      bCtx.beginPath();
      bCtx.moveTo(x, 0);
      bCtx.lineTo(x, size);
      bCtx.stroke();
    }
  }

  const configure = (canvas: HTMLCanvasElement, srgb: boolean) => {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(options.repeatX, options.repeatY);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = Math.min(8, options.anisotropy);
    t.needsUpdate = true;
    options.disposables.push(t);
    return t;
  };

  return {
    map: configure(aCanvas, true),
    bumpMap: configure(bCanvas, false),
    roughnessMap: configure(rCanvas, false),
  };
}

export function createNocturneMaterialLibrary(maxAnisotropy = 4): NocturneMaterialLibrary {
  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };

  const limeTex = createProceduralTextureSet({
    seed: 1011,
    baseHex: '#cfc7b8',
    altHex: '#dfd8ca',
    seamHex: 'rgba(65,60,52,0.28)',
    rows: 4,
    cols: 2,
    repeatX: 2,
    repeatY: 2,
    grain: 14,
    roughMin: 185,
    roughMax: 235,
    anisotropy: maxAnisotropy,
    disposables,
  });

  const travTex = createProceduralTextureSet({
    seed: 2023,
    baseHex: '#b9aa93',
    altHex: '#cbbea8',
    seamHex: 'rgba(72,62,48,0.26)',
    rows: 6,
    cols: 2,
    repeatX: 2,
    repeatY: 2,
    grain: 18,
    roughMin: 170,
    roughMax: 225,
    anisotropy: maxAnisotropy,
    disposables,
  });

  const concTex = createProceduralTextureSet({
    seed: 3037,
    baseHex: '#7d828c',
    altHex: '#9298a4',
    seamHex: 'rgba(34,37,44,0.34)',
    rows: 4,
    cols: 2,
    repeatX: 2,
    repeatY: 2,
    grain: 20,
    roughMin: 165,
    roughMax: 228,
    anisotropy: maxAnisotropy,
    disposables,
  });

  const ribbedTex = createProceduralTextureSet({
    seed: 4049,
    baseHex: '#636a78',
    altHex: '#747b8c',
    seamHex: 'rgba(20,24,32,0.35)',
    rows: 4,
    cols: 4,
    repeatX: 3,
    repeatY: 2,
    grain: 12,
    verticalRibs: true,
    roughMin: 115,
    roughMax: 180,
    anisotropy: maxAnisotropy,
    disposables,
  });

  const timberTex = createProceduralTextureSet({
    seed: 5059,
    baseHex: '#7f593b',
    altHex: '#936b4a',
    seamHex: 'rgba(42,28,16,0.32)',
    rows: 8,
    cols: 1,
    repeatX: 2,
    repeatY: 2,
    grain: 16,
    roughMin: 165,
    roughMax: 215,
    anisotropy: maxAnisotropy,
    disposables,
  });

  const roadTex = createProceduralTextureSet({
    seed: 6067,
    baseHex: '#353844',
    altHex: '#3e4250',
    seamHex: 'rgba(18,20,28,0.45)',
    rows: 4,
    cols: 2,
    repeatX: 6,
    repeatY: 2,
    grain: 18,
    roughMin: 200,
    roughMax: 242,
    anisotropy: maxAnisotropy,
    disposables,
  });

  return {
    limestone: track(
      new THREE.MeshStandardMaterial({
        map: limeTex.map,
        bumpMap: limeTex.bumpMap,
        bumpScale: 0.08,
        roughnessMap: limeTex.roughnessMap,
        roughness: 0.84,
        metalness: 0.05,
      }),
    ),
    travertine: track(
      new THREE.MeshStandardMaterial({
        map: travTex.map,
        bumpMap: travTex.bumpMap,
        bumpScale: 0.07,
        roughnessMap: travTex.roughnessMap,
        roughness: 0.78,
        metalness: 0.06,
      }),
    ),
    basalt: track(
      new THREE.MeshStandardMaterial({
        color: 0x3b3e4b,
        bumpMap: concTex.bumpMap,
        bumpScale: 0.08,
        roughness: 0.76,
        metalness: 0.14,
      }),
    ),
    polishedConcrete: track(
      new THREE.MeshStandardMaterial({
        map: concTex.map,
        bumpMap: concTex.bumpMap,
        bumpScale: 0.04,
        roughness: 0.44,
        metalness: 0.18,
      }),
    ),
    texturedConcrete: track(
      new THREE.MeshStandardMaterial({
        map: concTex.map,
        bumpMap: concTex.bumpMap,
        bumpScale: 0.1,
        roughnessMap: concTex.roughnessMap,
        roughness: 0.88,
        metalness: 0.06,
      }),
    ),
    sculptedStone: track(
      new THREE.MeshStandardMaterial({
        color: 0x9ea2aa,
        bumpMap: limeTex.bumpMap,
        bumpScale: 0.09,
        roughness: 0.74,
        metalness: 0.08,
      }),
    ),
    brushedSteel: track(
      new THREE.MeshStandardMaterial({
        color: 0xc2c8d1,
        roughness: 0.34,
        metalness: 0.82,
      }),
    ),
    titanium: track(
      new THREE.MeshStandardMaterial({
        color: 0xbac3cf,
        roughness: 0.3,
        metalness: 0.86,
      }),
    ),
    gunmetal: track(
      new THREE.MeshStandardMaterial({
        color: 0x454a57,
        roughness: 0.38,
        metalness: 0.78,
      }),
    ),
    anodizedAluminium: track(
      new THREE.MeshStandardMaterial({
        color: 0x2f3542,
        roughness: 0.42,
        metalness: 0.72,
      }),
    ),
    bronze: track(
      new THREE.MeshStandardMaterial({
        color: 0x9b7c54,
        roughness: 0.36,
        metalness: 0.84,
      }),
    ),
    clearGlass: track(
      new THREE.MeshPhysicalMaterial({
        color: 0xbfd4e8,
        roughness: 0.12,
        metalness: 0.1,
        transparent: true,
        opacity: 0.38,
        depthWrite: false,
      }),
    ),
    smokedGlass: track(
      new THREE.MeshPhysicalMaterial({
        color: 0x445169,
        roughness: 0.14,
        metalness: 0.18,
        transparent: true,
        opacity: 0.56,
        depthWrite: false,
      }),
    ),
    frostedGlass: track(
      new THREE.MeshPhysicalMaterial({
        color: 0xd9e3ef,
        roughness: 0.54,
        metalness: 0.05,
        transparent: true,
        opacity: 0.62,
        depthWrite: false,
      }),
    ),
    warmTimber: track(
      new THREE.MeshStandardMaterial({
        map: timberTex.map,
        bumpMap: timberTex.bumpMap,
        bumpScale: 0.06,
        roughness: 0.72,
        metalness: 0.04,
      }),
    ),
    darkHardwood: track(
      new THREE.MeshStandardMaterial({
        color: 0x4a3425,
        bumpMap: timberTex.bumpMap,
        bumpScale: 0.05,
        roughness: 0.68,
        metalness: 0.05,
      }),
    ),
    foliageCanopy: track(
      new THREE.MeshStandardMaterial({
        color: 0x4d6b58,
        roughness: 0.92,
        metalness: 0.0,
      }),
    ),
    treeBark: track(
      new THREE.MeshStandardMaterial({
        color: 0x4c3d32,
        roughness: 0.95,
        metalness: 0.0,
      }),
    ),
    waterSurface: track(
      new THREE.MeshPhysicalMaterial({
        color: 0x36526d,
        roughness: 0.08,
        metalness: 0.25,
        transparent: true,
        opacity: 0.82,
      }),
    ),
    ribbedPanel: track(
      new THREE.MeshStandardMaterial({
        map: ribbedTex.map,
        bumpMap: ribbedTex.bumpMap,
        bumpScale: 0.12,
        roughnessMap: ribbedTex.roughnessMap,
        roughness: 0.54,
        metalness: 0.58,
      }),
    ),
    perforatedMetal: track(
      new THREE.MeshStandardMaterial({
        color: 0x5c6473,
        roughness: 0.48,
        metalness: 0.72,
      }),
    ),
    roadAsphalt: track(
      new THREE.MeshStandardMaterial({
        map: roadTex.map,
        bumpMap: roadTex.bumpMap,
        bumpScale: 0.05,
        roughness: 0.88,
        metalness: 0.06,
      }),
    ),
    sidewalkStone: track(
      new THREE.MeshStandardMaterial({
        color: 0x8f9096,
        roughness: 0.82,
        metalness: 0.05,
      }),
    ),
    terrainGround: track(
      new THREE.MeshStandardMaterial({
        color: 0x2a2f3d,
        roughness: 0.94,
        metalness: 0.04,
      }),
    ),
    horizonRidge: track(
      new THREE.MeshStandardMaterial({
        color: 0x242838,
        roughness: 0.96,
        metalness: 0.02,
      }),
    ),
    // 5-Layer Lighting Materials (steady, calm, architectural)
    lightPrimaryWarm: track(
      new THREE.MeshStandardMaterial({
        color: 0xfff3de,
        emissive: 0xffdfad,
        emissiveIntensity: 1.35,
        roughness: 0.35,
      }),
    ),
    lightPrimaryWhite: track(
      new THREE.MeshStandardMaterial({
        color: 0xf7f9fc,
        emissive: 0xeaf0fb,
        emissiveIntensity: 1.25,
        roughness: 0.35,
      }),
    ),
    lightSecondarySilver: track(
      new THREE.MeshStandardMaterial({
        color: 0xd4dcf0,
        emissive: 0xaab8dc,
        emissiveIntensity: 0.95,
        roughness: 0.4,
      }),
    ),
    lightSkylight: track(
      new THREE.MeshStandardMaterial({
        color: 0xeaf1fa,
        emissive: 0xcfdcf2,
        emissiveIntensity: 1.05,
        roughness: 0.28,
      }),
    ),
    lightAccentViolet: track(
      new THREE.MeshStandardMaterial({
        color: 0xb58df5,
        emissive: 0x8f5ce6,
        emissiveIntensity: 1.05,
        roughness: 0.32,
      }),
    ),
    lightFunctionalPath: track(
      new THREE.MeshStandardMaterial({
        color: 0xf3e8d2,
        emissive: 0xebd3a4,
        emissiveIntensity: 1.0,
        roughness: 0.38,
      }),
    ),
    satinAluminium: track(
      new THREE.MeshStandardMaterial({
        color: 0xc9d0da,
        roughness: 0.34,
        metalness: 0.78,
      }),
    ),
    compositePanel: track(
      new THREE.MeshStandardMaterial({
        color: 0x454d5c,
        bumpMap: ribbedTex.bumpMap,
        bumpScale: 0.06,
        roughness: 0.44,
        metalness: 0.32,
      }),
    ),
    structuralGlass: track(
      new THREE.MeshPhysicalMaterial({
        color: 0x9fc2de,
        roughness: 0.09,
        metalness: 0.16,
        transparent: true,
        opacity: 0.36,
        depthWrite: false,
      }),
    ),
    darkBronzeFin: track(
      new THREE.MeshStandardMaterial({
        color: 0x6f553c,
        roughness: 0.42,
        metalness: 0.68,
      }),
    ),
    interiorDisplayBacking: track(
      new THREE.MeshStandardMaterial({
        color: 0x161b26,
        emissive: 0x1f2a3e,
        emissiveIntensity: 0.45,
        roughness: 0.32,
        metalness: 0.4,
      }),
    ),
    interiorCoveWash: track(
      new THREE.MeshStandardMaterial({
        color: 0xfff5e4,
        emissive: 0xf5dfb8,
        emissiveIntensity: 0.9,
        roughness: 0.45,
      }),
    ),
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
