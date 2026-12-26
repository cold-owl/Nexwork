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
  // Selective futuristic neon accents (violet signature + cyan / blue / amber)
  neonCyan: THREE.MeshStandardMaterial;
  neonBlue: THREE.MeshStandardMaterial;
  neonAmber: THREE.MeshStandardMaterial;
  // Megacity outer layer & living world materials
  cityTowerFacade: THREE.MeshStandardMaterial;
  arcologyCladding: THREE.MeshStandardMaterial;
  distantMonolith: THREE.MeshStandardMaterial;
  transitPodBody: THREE.MeshStandardMaterial;
  ambientCitizen: THREE.MeshStandardMaterial;
  fountainRipple: THREE.MeshStandardMaterial;
  // Dynamic Day / Evening / Night material calibration (zero rebuilds)
  applyTimeOfDay: (mode: 'day' | 'evening' | 'night') => void;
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

/** Procedural illuminated curtain-wall skyscraper window facade for Layers B & C */
function createCityFacadeTextures(
  seed: number,
  anisotropy: number,
  disposables: Array<{ dispose: () => void }>,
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

  // Cool architectural gunmetal/slate mullion grid
  aCtx.fillStyle = '#252c38';
  aCtx.fillRect(0, 0, w, h);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, w, h);

  const cols = 16;
  const rows = 48;
  const cw = w / cols;
  const ch = h / rows;

  for (let r = 0; r < rows; r++) {
    const floorBand = r % 12 === 0;
    const floorLitBias = rng() > 0.35 ? 0.42 : 0.14;
    for (let c = 0; c < cols; c++) {
      const px = c * cw + 2;
      const py = r * ch + 2;
      const pw = cw - 4;
      const ph = ch - 3.5;

      if (floorBand) {
        // Mechanical floor spandrel louver
        aCtx.fillStyle = '#181e28';
        aCtx.fillRect(px, py, pw, ph);
        continue;
      }

      aCtx.fillStyle = '#38465a';
      aCtx.fillRect(px, py, pw, ph);

      const roll = rng();
      if (roll < floorLitBias) {
        const tone = rng();
        // Mostly warm-white & soft cool-white interiors, rare subtle cyan/violet tech floor
        const litHex =
          tone < 0.56
            ? '#ffe6be'
            : tone < 0.88
              ? '#cfe2ff'
              : tone < 0.95
                ? '#7ce2ff'
                : '#b38aff';
        aCtx.fillStyle = litHex;
        aCtx.globalAlpha = 0.55;
        aCtx.fillRect(px, py, pw, ph);
        aCtx.globalAlpha = 1;

        eCtx.fillStyle = litHex;
        eCtx.globalAlpha = 0.65 + rng() * 0.35;
        eCtx.fillRect(px, py, pw, ph);
        eCtx.globalAlpha = 1;
      }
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

  disposables.push(map, emissiveMap);
  return { map, emissiveMap };
}

export function createNocturneMaterialLibrary(maxAnisotropy = 4): NocturneMaterialLibrary {
  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };

  const limeTex = createProceduralTextureSet({
    seed: 1011,
    baseHex: '#7d8594',
    altHex: '#8d96a6',
    seamHex: 'rgba(20,25,35,0.34)',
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
    baseHex: '#6c7380',
    altHex: '#7b8392',
    seamHex: 'rgba(20,24,34,0.32)',
    rows: 6,
    cols: 2,
    repeatX: 2,
    repeatY: 2,
    grain: 18,
    roughMin: 175,
    roughMax: 228,
    anisotropy: maxAnisotropy,
    disposables,
  });

  const concTex = createProceduralTextureSet({
    seed: 3037,
    baseHex: '#4f5766',
    altHex: '#5e6879',
    seamHex: 'rgba(14,18,26,0.42)',
    rows: 4,
    cols: 2,
    repeatX: 2,
    repeatY: 2,
    grain: 20,
    roughMin: 175,
    roughMax: 232,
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

  const cityFacadeTex = createCityFacadeTextures(7741, maxAnisotropy, disposables);
  const arcologyFacadeTex = createCityFacadeTextures(8821, maxAnisotropy, disposables);

  const neonCyan = track(
    new THREE.MeshStandardMaterial({
      color: 0x67e8f9,
      emissive: 0x22d3ee,
      emissiveIntensity: 1.45,
      roughness: 0.25,
      metalness: 0.1,
    }),
  );
  const neonBlue = track(
    new THREE.MeshStandardMaterial({
      color: 0x7ab4ff,
      emissive: 0x3b82f6,
      emissiveIntensity: 1.35,
      roughness: 0.28,
      metalness: 0.12,
    }),
  );
  const neonAmber = track(
    new THREE.MeshStandardMaterial({
      color: 0xffd18a,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.2,
      roughness: 0.3,
      metalness: 0.12,
    }),
  );
  const lightAccentViolet = track(
    new THREE.MeshStandardMaterial({
      color: 0xc098ff,
      emissive: 0x8b5cf6,
      emissiveIntensity: 1.4,
      roughness: 0.28,
      metalness: 0.12,
    }),
  );
  const lightPrimaryWarm = track(
    new THREE.MeshStandardMaterial({
      color: 0xfff3de,
      emissive: 0xffdfad,
      emissiveIntensity: 1.35,
      roughness: 0.35,
    }),
  );
  const lightPrimaryWhite = track(
    new THREE.MeshStandardMaterial({
      color: 0xf7f9fc,
      emissive: 0xeaf0fb,
      emissiveIntensity: 1.25,
      roughness: 0.35,
    }),
  );
  const lightFunctionalPath = track(
    new THREE.MeshStandardMaterial({
      color: 0xf3e8d2,
      emissive: 0xebd3a4,
      emissiveIntensity: 0.95,
      roughness: 0.38,
    }),
  );
  const cityTowerFacade = track(
    new THREE.MeshStandardMaterial({
      map: cityFacadeTex.map,
      emissive: 0xffffff,
      emissiveMap: cityFacadeTex.emissiveMap,
      emissiveIntensity: 0.92,
      roughness: 0.42,
      metalness: 0.56,
    }),
  );
  const arcologyCladding = track(
    new THREE.MeshStandardMaterial({
      map: arcologyFacadeTex.map,
      emissive: 0xffffff,
      emissiveMap: arcologyFacadeTex.emissiveMap,
      emissiveIntensity: 1.05,
      roughness: 0.36,
      metalness: 0.68,
    }),
  );
  const terrainGround = track(
    new THREE.MeshStandardMaterial({
      color: 0x262d3a,
      roughness: 0.92,
      metalness: 0.05,
    }),
  );
  const horizonRidge = track(
    new THREE.MeshStandardMaterial({
      color: 0x1e2532,
      roughness: 0.96,
      metalness: 0.02,
    }),
  );
  const distantMonolith = track(
    new THREE.MeshStandardMaterial({
      color: 0x232b3b,
      roughness: 0.85,
      metalness: 0.35,
    }),
  );
  const waterSurface = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x2b506e,
      roughness: 0.08,
      metalness: 0.25,
      transparent: true,
      opacity: 0.84,
    }),
  );
  const fountainRipple = track(
    new THREE.MeshStandardMaterial({
      color: 0xc2ecff,
      emissive: 0x7dd3fc,
      emissiveIntensity: 0.75,
      transparent: true,
      opacity: 0.5,
      roughness: 0.2,
    }),
  );
  const transitPodBody = track(
    new THREE.MeshStandardMaterial({
      color: 0xe6ecf5,
      emissive: 0xbae6fd,
      emissiveIntensity: 0.55,
      roughness: 0.24,
      metalness: 0.72,
    }),
  );
  const ambientCitizen = track(
    new THREE.MeshStandardMaterial({
      color: 0x8b96a8,
      roughness: 0.75,
      metalness: 0.12,
    }),
  );

  const limestoneMat = track(
    new THREE.MeshStandardMaterial({
      map: limeTex.map,
      bumpMap: limeTex.bumpMap,
      bumpScale: 0.08,
      roughnessMap: limeTex.roughnessMap,
      roughness: 0.84,
      metalness: 0.08,
    }),
  );
  const travertineMat = track(
    new THREE.MeshStandardMaterial({
      map: travTex.map,
      bumpMap: travTex.bumpMap,
      bumpScale: 0.07,
      roughnessMap: travTex.roughnessMap,
      roughness: 0.8,
      metalness: 0.08,
    }),
  );
  const sculptedStoneMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x5c6676,
      bumpMap: limeTex.bumpMap,
      bumpScale: 0.09,
      roughness: 0.78,
      metalness: 0.1,
    }),
  );
  const satinAluminiumMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x6f7b8e,
      roughness: 0.36,
      metalness: 0.76,
    }),
  );
  const lightSecondarySilverMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xbac7db,
      emissive: 0x8ea2c8,
      emissiveIntensity: 0.6,
      roughness: 0.4,
    }),
  );
  const lightSkylightMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xcbd9ec,
      emissive: 0x9fb5d6,
      emissiveIntensity: 0.65,
      roughness: 0.3,
    }),
  );

  const applyTimeOfDay = (mode: 'day' | 'evening' | 'night') => {
    if (mode === 'day') {
      terrainGround.color.setHex(0x6d7782);
      horizonRidge.color.setHex(0x616d7a);
      distantMonolith.color.setHex(0x738294);
      waterSurface.color.setHex(0x2c6f9c);
      limestoneMat.color.setHex(0xd4dce6);
      travertineMat.color.setHex(0xc9d2de);
      sculptedStoneMat.color.setHex(0x9ea8b8);
      satinAluminiumMat.color.setHex(0xadb8c7);
      cityTowerFacade.emissiveIntensity = 0.08;
      arcologyCladding.emissiveIntensity = 0.12;
      lightPrimaryWarm.emissiveIntensity = 0.25;
      lightPrimaryWhite.emissiveIntensity = 0.2;
      lightFunctionalPath.emissiveIntensity = 0.2;
      lightSecondarySilverMat.emissiveIntensity = 0.18;
      lightSkylightMat.emissiveIntensity = 0.22;
      lightAccentViolet.emissiveIntensity = 0.42;
      neonCyan.emissiveIntensity = 0.46;
      neonBlue.emissiveIntensity = 0.42;
      neonAmber.emissiveIntensity = 0.36;
      transitPodBody.emissiveIntensity = 0.16;
      fountainRipple.emissiveIntensity = 0.22;
    } else if (mode === 'night') {
      terrainGround.color.setHex(0x161d29);
      horizonRidge.color.setHex(0x101621);
      distantMonolith.color.setHex(0x151d2b);
      waterSurface.color.setHex(0x18314a);
      limestoneMat.color.setHex(0x525d6e);
      travertineMat.color.setHex(0x4a5464);
      sculptedStoneMat.color.setHex(0x424c5c);
      satinAluminiumMat.color.setHex(0x556072);
      cityTowerFacade.emissiveIntensity = 1.25;
      arcologyCladding.emissiveIntensity = 1.4;
      lightPrimaryWarm.emissiveIntensity = 1.4;
      lightPrimaryWhite.emissiveIntensity = 1.2;
      lightFunctionalPath.emissiveIntensity = 0.95;
      lightSecondarySilverMat.emissiveIntensity = 0.62;
      lightSkylightMat.emissiveIntensity = 0.68;
      lightAccentViolet.emissiveIntensity = 1.65;
      neonCyan.emissiveIntensity = 1.75;
      neonBlue.emissiveIntensity = 1.6;
      neonAmber.emissiveIntensity = 1.45;
      transitPodBody.emissiveIntensity = 0.85;
      fountainRipple.emissiveIntensity = 0.88;
    } else {
      // Balanced architectural blue-hour evening
      terrainGround.color.setHex(0x212938);
      horizonRidge.color.setHex(0x18202e);
      distantMonolith.color.setHex(0x1d2636);
      waterSurface.color.setHex(0x244763);
      limestoneMat.color.setHex(0x6d788a);
      travertineMat.color.setHex(0x636e80);
      sculptedStoneMat.color.setHex(0x556073);
      satinAluminiumMat.color.setHex(0x6a768a);
      cityTowerFacade.emissiveIntensity = 0.95;
      arcologyCladding.emissiveIntensity = 1.05;
      lightPrimaryWarm.emissiveIntensity = 1.0;
      lightPrimaryWhite.emissiveIntensity = 0.88;
      lightFunctionalPath.emissiveIntensity = 0.72;
      lightSecondarySilverMat.emissiveIntensity = 0.48;
      lightSkylightMat.emissiveIntensity = 0.52;
      lightAccentViolet.emissiveIntensity = 1.3;
      neonCyan.emissiveIntensity = 1.35;
      neonBlue.emissiveIntensity = 1.25;
      neonAmber.emissiveIntensity = 1.12;
      transitPodBody.emissiveIntensity = 0.55;
      fountainRipple.emissiveIntensity = 0.72;
    }
  };

  return {
    limestone: limestoneMat,
    travertine: travertineMat,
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
    sculptedStone: sculptedStoneMat,
    brushedSteel: track(
      new THREE.MeshStandardMaterial({
        color: 0x768294,
        roughness: 0.36,
        metalness: 0.8,
      }),
    ),
    titanium: track(
      new THREE.MeshStandardMaterial({
        color: 0x6f7b8e,
        roughness: 0.32,
        metalness: 0.84,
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
    waterSurface,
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
    terrainGround,
    horizonRidge,
    // 5-Layer Lighting Materials (steady, calm, architectural)
    lightPrimaryWarm,
    lightPrimaryWhite,
    lightSecondarySilver: lightSecondarySilverMat,
    lightSkylight: lightSkylightMat,
    lightAccentViolet,
    lightFunctionalPath,
    satinAluminium: satinAluminiumMat,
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
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
