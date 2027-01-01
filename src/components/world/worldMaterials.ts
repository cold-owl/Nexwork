import * as THREE from 'three';
import { NOCTURNE_LIGHTING_PRESETS } from '../../lib/nocturneArtDirection';

/**
 * Legacy atmosphere & post-processing shader utilities.
 *
 * AUTHORITATIVE PBR MATERIAL LIBRARY: `src/components/world/nocturneMaterials.ts`
 * is the single canonical PBR material system for all districts, buildings,
 * infrastructure, and interiors. Do NOT add new world surface materials here.
 * Active exports retained from this module:
 *  - `NocturnePostShader` (post-processing pass)
 *  - `createWorldAtmospherePalette` (sky dome & basin horizon uniforms)
 * `createWorldPalette()` is retained strictly as unreferenced legacy code.
 */
export interface WorldPalette {
  /** Tactile obsidian & brushed titanium-silver architectural materials */
  obsidianMatte: THREE.MeshStandardMaterial;
  nightVioletMatte: THREE.MeshStandardMaterial;
  deepUltraMatte: THREE.MeshStandardMaterial;
  brushedSilver: THREE.MeshStandardMaterial;
  darkChrome: THREE.MeshPhysicalMaterial;
  /** High-detail procedural PBR architectural materials (albedo + Sobel normal + roughness) */
  basaltConcrete: THREE.MeshStandardMaterial;
  flutedGranite: THREE.MeshStandardMaterial;
  courtyardSlab: THREE.MeshStandardMaterial;
  gunmetalSteel: THREE.MeshStandardMaterial;
  facadeLouver: THREE.MeshStandardMaterial;
  archGlass: THREE.MeshPhysicalMaterial;
  /** Controlled selective architectural & NOCTURNE illumination */
  warmArchLight: THREE.MeshStandardMaterial;
  skylightPanel: THREE.MeshStandardMaterial;
  coolStripLight: THREE.MeshStandardMaterial;
  silverGlow: THREE.MeshStandardMaterial;
  neonVioletGlow: THREE.MeshStandardMaterial;
  electricVioletGlow: THREE.MeshStandardMaterial;
  highlightVioletGlow: THREE.MeshStandardMaterial;
  indigoVioletGlow: THREE.MeshStandardMaterial;
  /** Custom GLSL Nocturne shaders */
  skyMaterial: THREE.ShaderMaterial;
  liquidFloorMaterial: THREE.ShaderMaterial;
  smokedViolet: THREE.ShaderMaterial;
  smokedUltraviolet: THREE.ShaderMaterial;
  smokedIndigo: THREE.ShaderMaterial;
  smokedSilver: THREE.ShaderMaterial;
  ribbonInactive: THREE.ShaderMaterial;
  ribbonActive: THREE.ShaderMaterial;
  volumetricShaftWarm: THREE.ShaderMaterial;
  volumetricShaftViolet: THREE.ShaderMaterial;
  volumetricShaftSilver: THREE.ShaderMaterial;
  contactShadowMat: THREE.MeshBasicMaterial;
  poolDisc: THREE.MeshStandardMaterial;
  poolRing: THREE.MeshStandardMaterial;
  monolithFin: THREE.MeshStandardMaterial;
  hitProxy: THREE.MeshBasicMaterial;
  /** Live uniforms updated per-frame for gentle drift, ripples, cursor lighting & mood transitions */
  shaderMaterials: THREE.ShaderMaterial[];
  setTime: (t: number) => void;
  setCursorWorld: (x: number, z: number, strength: number) => void;
  triggerRipple: (x: number, z: number, nowElapsed: number) => void;
  setTransitionPulse: (strength: number) => void;
  setScrollInfluence: (progress: number) => void;
  setHoverPulse: (strength: number) => void;
  setMood: (zenithHex: number, horizonHex: number, glowHex: number, blend: number) => void;
  disposables: Array<{ dispose: () => void }>;
  applyTheme: (theme: 'dark' | 'light') => void;
}

/** Smooth 2D value-noise chunk reused across atmospheric Nocturne shaders */
const GLSL_NOISE_CHUNK = /* glsl */ `
  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 3; i++) {
      v += a * vnoise(p);
      p = p * 2.04 + vec2(17.1, 31.7);
      a *= 0.5;
    }
    return v;
  }
`;

/** Deterministic PRNG for procedural PBR textures */
function makeRng(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Generate a seamless tangent-space normal map from a heightfield Float32Array via Sobel filter */
function heightToNormalTexture(
  height: Float32Array,
  size: number,
  strength: number,
  repeatX: number,
  repeatY: number,
  maxAnisotropy: number,
): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const sample = (x: number, y: number) => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return height[wy * size + wx];
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = sample(x - 1, y - 1);
      const l = sample(x - 1, y);
      const bl = sample(x - 1, y + 1);
      const t = sample(x, y - 1);
      const b = sample(x, y + 1);
      const tr = sample(x + 1, y - 1);
      const r = sample(x + 1, y);
      const br = sample(x + 1, y + 1);
      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.hypot(dx, dy, dz);
      const idx = (y * size + x) * 4;
      data[idx] = Math.round(((-dx * invLen) * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round(((-dy * invLen) * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round(((dz * invLen) * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

interface PbrMapSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.CanvasTexture;
  emissiveMap?: THREE.CanvasTexture;
}

function configureTex(tex: THREE.CanvasTexture, repeatX: number, repeatY: number, srgb: boolean, maxAniso: number): THREE.CanvasTexture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = Math.min(8, maxAniso);
  tex.needsUpdate = true;
  return tex;
}

/** Board-formed dark architectural basalt concrete PBR set */
function createBasaltConcreteMaps(maxAniso: number): PbrMapSet {
  const size = 256;
  const rng = makeRng(44109);
  const height = new Float32Array(size * size);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  const aImg = aCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  const bandRows = 4;
  const bandH = size / bandRows;
  for (let y = 0; y < size; y++) {
    const band = Math.floor(y / bandH);
    const localY = y % bandH;
    const isHSeam = localY < 2 || localY === bandH - 1;
    const bandTint = (band % 2 === 0 ? 1 : -1) * 0.04;
    for (let x = 0; x < size; x++) {
      const localX = (x + band * 64) % 128;
      const isVSeam = localX < 2;
      const grain = (rng() - 0.5) * 0.14;
      const streak = Math.sin(x * 0.11 + band * 2.1) * 0.025 + Math.cos(y * 0.37) * 0.015;
      const seamDip = isHSeam || isVSeam ? -0.35 : 0;
      const hVal = 0.58 + bandTint + grain + streak + seamDip;
      height[y * size + x] = Math.max(0, Math.min(1, hVal));

      const baseLum = Math.max(76, Math.min(162, Math.round(118 + (hVal - 0.5) * 64)));
      const idx = (y * size + x) * 4;
      aImg.data[idx] = baseLum;
      aImg.data[idx + 1] = Math.max(72, baseLum - 3);
      aImg.data[idx + 2] = Math.min(176, baseLum + 10);
      aImg.data[idx + 3] = 255;

      const rVal = isHSeam || isVSeam ? 242 : Math.max(175, Math.min(238, Math.round(208 - grain * 110)));
      rImg.data[idx] = rVal;
      rImg.data[idx + 1] = rVal;
      rImg.data[idx + 2] = rVal;
      rImg.data[idx + 3] = 255;
    }
  }
  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  // Subtle architectural form-tie recesses
  for (let band = 0; band < bandRows; band++) {
    for (let col = 0; col < 2; col++) {
      const cx = (col * 128 + 32 + band * 64) % size;
      const cy = band * bandH + bandH * 0.5;
      aCtx.fillStyle = '#0c0912';
      aCtx.beginPath();
      aCtx.arc(cx, cy, 3, 0, Math.PI * 2);
      aCtx.fill();
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          if (dx * dx + dy * dy <= 9) {
            const wx = (Math.round(cx + dx) + size) % size;
            const wy = (Math.round(cy + dy) + size) % size;
            height[wy * size + wx] = 0.08;
          }
        }
      }
    }
  }

  return {
    map: configureTex(new THREE.CanvasTexture(albedoCanvas), 2, 2, true, maxAniso),
    normalMap: heightToNormalTexture(height, size, 1.9, 2, 2, maxAniso),
    roughnessMap: configureTex(new THREE.CanvasTexture(roughCanvas), 2, 2, false, maxAniso),
  };
}

/** Vertical fluted dark granite column PBR set */
function createFlutedGraniteMaps(maxAniso: number): PbrMapSet {
  const size = 256;
  const rng = makeRng(82311);
  const height = new Float32Array(size * size);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d')!;
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  const aImg = aCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  const flutes = 16;
  for (let y = 0; y < size; y++) {
    const courseJoint = y % 64 < 2 ? -0.28 : 0;
    for (let x = 0; x < size; x++) {
      const phase = (x / size) * flutes * Math.PI * 2;
      const flute = Math.sin(phase) * 0.34;
      const ridge = Math.pow(Math.max(0, Math.sin(phase)), 6.0) * 0.14;
      const speck = (rng() - 0.5) * 0.08;
      const hVal = Math.max(0, Math.min(1, 0.5 + flute + ridge + courseJoint + speck));
      height[y * size + x] = hVal;

      const idx = (y * size + x) * 4;
      const lum = Math.max(92, Math.min(182, Math.round(138 + (hVal - 0.5) * 62)));
      aImg.data[idx] = lum;
      aImg.data[idx + 1] = Math.max(88, lum - 3);
      aImg.data[idx + 2] = Math.min(194, lum + 10);
      aImg.data[idx + 3] = 255;

      const rVal = courseJoint < 0 ? 235 : Math.max(120, Math.min(220, Math.round(176 - ridge * 260 + speck * 90)));
      rImg.data[idx] = rVal;
      rImg.data[idx + 1] = rVal;
      rImg.data[idx + 2] = rVal;
      rImg.data[idx + 3] = 255;
    }
  }
  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: configureTex(new THREE.CanvasTexture(albedoCanvas), 1, 2, true, maxAniso),
    normalMap: heightToNormalTexture(height, size, 2.3, 1, 2, maxAniso),
    roughnessMap: configureTex(new THREE.CanvasTexture(roughCanvas), 1, 2, false, maxAniso),
  };
}

/** Large-format dark stone courtyard paving tiles */
function createCourtyardSlabMaps(maxAniso: number): PbrMapSet {
  const size = 256;
  const rng = makeRng(19927);
  const height = new Float32Array(size * size);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d')!;
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  const aImg = aCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  const tiles = 4;
  const tileSize = size / tiles;
  const tileTone = Array.from({ length: tiles * tiles }, () => (rng() - 0.5) * 0.14);
  const tileRough = Array.from({ length: tiles * tiles }, () => Math.round(118 + rng() * 68));

  for (let y = 0; y < size; y++) {
    const ty = Math.floor(y / tileSize);
    const ly = y % tileSize;
    for (let x = 0; x < size; x++) {
      const tx = Math.floor(x / tileSize);
      const lx = x % tileSize;
      const joint = lx < 2 || ly < 2 || lx === tileSize - 1 || ly === tileSize - 1;
      const tIdx = ty * tiles + tx;
      const speck = (rng() - 0.5) * 0.06;
      const hVal = joint ? 0.12 : 0.65 + tileTone[tIdx] * 0.6 + speck;
      height[y * size + x] = Math.max(0, Math.min(1, hVal));

      const idx = (y * size + x) * 4;
      const lum = joint ? 58 : Math.max(82, Math.min(148, Math.round(108 + tileTone[tIdx] * 68 + speck * 36)));
      aImg.data[idx] = lum;
      aImg.data[idx + 1] = Math.max(78, lum - 3);
      aImg.data[idx + 2] = Math.min(162, lum + 10);
      aImg.data[idx + 3] = 255;

      const rVal = joint ? 240 : Math.max(85, Math.min(220, tileRough[tIdx] + Math.round(speck * 80)));
      rImg.data[idx] = rVal;
      rImg.data[idx + 1] = rVal;
      rImg.data[idx + 2] = rVal;
      rImg.data[idx + 3] = 255;
    }
  }
  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: configureTex(new THREE.CanvasTexture(albedoCanvas), 6, 6, true, maxAniso),
    normalMap: heightToNormalTexture(height, size, 1.8, 6, 6, maxAniso),
    roughnessMap: configureTex(new THREE.CanvasTexture(roughCanvas), 6, 6, false, maxAniso),
  };
}

/** Brushed dark architectural gunmetal steel PBR set */
function createGunmetalMaps(maxAniso: number): PbrMapSet {
  const size = 256;
  const rng = makeRng(55021);
  const height = new Float32Array(size * size);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d')!;
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  const aImg = aCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const rowStreak = (rng() - 0.5) * 0.14;
    const hSeam = y % 128 < 2 ? -0.35 : 0;
    for (let x = 0; x < size; x++) {
      const vSeam = x % 128 < 2 ? -0.3 : 0;
      const micro = (rng() - 0.5) * 0.04;
      const hVal = Math.max(0, Math.min(1, 0.55 + rowStreak * 0.6 + hSeam + vSeam + micro));
      height[y * size + x] = hVal;

      const idx = (y * size + x) * 4;
      const lum = Math.max(96, Math.min(184, Math.round(146 + (hVal - 0.5) * 58)));
      aImg.data[idx] = lum;
      aImg.data[idx + 1] = Math.max(92, lum - 2);
      aImg.data[idx + 2] = Math.min(198, lum + 11);
      aImg.data[idx + 3] = 255;

      const rVal = hSeam < 0 || vSeam < 0 ? 190 : Math.max(60, Math.min(148, Math.round(98 - rowStreak * 110)));
      rImg.data[idx] = rVal;
      rImg.data[idx + 1] = rVal;
      rImg.data[idx + 2] = rVal;
      rImg.data[idx + 3] = 255;
    }
  }
  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: configureTex(new THREE.CanvasTexture(albedoCanvas), 2, 2, true, maxAniso),
    normalMap: heightToNormalTexture(height, size, 1.4, 2, 2, maxAniso),
    roughnessMap: configureTex(new THREE.CanvasTexture(roughCanvas), 2, 2, false, maxAniso),
  };
}

/** Megastructure facade louvers + restrained sparse architectural slit lighting */
function createFacadeLouverMaps(maxAniso: number): PbrMapSet {
  const size = 256;
  const rng = makeRng(77113);
  const height = new Float32Array(size * size);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d')!;
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;
  const emCanvas = document.createElement('canvas');
  emCanvas.width = size;
  emCanvas.height = size;
  const eCtx = emCanvas.getContext('2d')!;

  aCtx.fillStyle = '#312e45';
  aCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#a8a8a8';
  rCtx.fillRect(0, 0, size, size);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, size, size);

  const floors = 16;
  const floorH = size / floors;
  const bays = 8;
  const bayW = size / bays;

  for (let y = 0; y < size; y++) {
    const fy = y % floorH;
    const isSlab = fy < 6;
    for (let x = 0; x < size; x++) {
      const fx = x % bayW;
      const isMullion = fx < 4;
      height[y * size + x] = isSlab ? 0.85 : isMullion ? 0.78 : 0.25;
    }
  }

  for (let f = 0; f < floors; f++) {
    // Illuminated concrete slab ledge
    aCtx.fillStyle = '#4e4a66';
    aCtx.fillRect(0, f * floorH, size, 5);
    rCtx.fillStyle = '#c8c8c8';
    rCtx.fillRect(0, f * floorH, size, 5);

    for (let b = 0; b < bays; b++) {
      // Recessed dusk architectural glazing
      aCtx.fillStyle = '#201e31';
      aCtx.fillRect(b * bayW + 4, f * floorH + 6, bayW - 5, floorH - 7);
      rCtx.fillStyle = '#383838';
      rCtx.fillRect(b * bayW + 4, f * floorH + 6, bayW - 5, floorH - 7);

      // Architectural window lighting: mostly warm-white interior glow, cool-silver & restrained violet
      const roll = rng();
      if (roll < 0.16) {
        eCtx.fillStyle = roll < 0.11 ? '#f0dfc4' : '#c8cde0';
        eCtx.fillRect(b * bayW + 6, f * floorH + 8, bayW - 9, 3.5);
      } else if (roll < 0.20) {
        eCtx.fillStyle = '#9e6af0';
        eCtx.fillRect(b * bayW + 7, f * floorH + 8, bayW - 11, 2.5);
      }
    }
  }

  return {
    map: configureTex(new THREE.CanvasTexture(albedoCanvas), 2, 4, true, maxAniso),
    normalMap: heightToNormalTexture(height, size, 1.6, 2, 4, maxAniso),
    roughnessMap: configureTex(new THREE.CanvasTexture(roughCanvas), 2, 4, false, maxAniso),
    emissiveMap: configureTex(new THREE.CanvasTexture(emCanvas), 2, 4, true, maxAniso),
  };
}

/** Soft radial grounded contact shadow decal eliminating floating architecture feel */
function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0.0, 'rgba(3, 2, 6, 0.72)');
  grad.addColorStop(0.45, 'rgba(3, 2, 6, 0.42)');
  grad.addColorStop(0.78, 'rgba(3, 2, 6, 0.12)');
  grad.addColorStop(1.0, 'rgba(3, 2, 6, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Steady atmospheric volumetric god-ray light shaft shader.
 * Soft view-angle Fresnel edge fade + smooth axial attenuation = zero hard cone edges
 * and ZERO rhythmic pulsing or flickering.
 */
function createVolumetricShaftMaterial(colorHex: number, opacity: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: opacity },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      void main() {
        vec3 N = normalize(vNormalW);
        vec3 V = normalize(vViewDir);
        // Soft edge fade when looking across cone silhouettes
        float edge = pow(abs(dot(N, V)), 2.2);
        // Brighter near skylight source (vUv.y = 1), dissolving cleanly into haze at floor
        float axial = smoothstep(0.0, 0.34, vUv.y) * smoothstep(1.0, 0.80, vUv.y);
        float beam = edge * axial * uOpacity;
        gl_FragColor = vec4(uColor * beam, beam);
        #include <colorspace_fragment>
      }
    `,
  });
}

/**
 * Filmic Nocturne Post-Processing ShaderPass.
 * Subtle velocity-driven fluid UV ripple and RGB aberration strictly during camera flights,
 * static spatial micro-dither (zero boiling grain flicker), and steady deep-violet vignette.
 */
export const NocturnePostShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0.0 },
    uVelocity: { value: 0.0 },
    uScroll: { value: 0.0 },
    uIsLight: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uVelocity;
    uniform float uScroll;
    uniform float uIsLight;
    varying vec2 vUv;

    float grainHash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float r = length(centered);

      // Restrained fluid lens displacement strictly during fast camera flights
      float velMask = smoothstep(0.02, 0.25, uVelocity);
      float waveAmp = velMask * uVelocity * 0.0028;
      vec2 waveOffset = vec2(
        sin(vUv.y * 16.0 + uTime * 2.4) * waveAmp,
        cos(vUv.x * 14.0 - uTime * 2.0) * waveAmp * 0.7
      ) * smoothstep(0.05, 0.65, r);

      // RGB chromatic aberration strictly during active flight (zero resting fringe)
      float chromaAmt = velMask * uVelocity * 0.0024 * (0.35 + r * 1.45);
      vec2 dir = r > 0.0001 ? centered / r : vec2(0.0);

      vec2 uvR = clamp(vUv + waveOffset + dir * chromaAmt, 0.0, 1.0);
      vec2 uvG = clamp(vUv + waveOffset, 0.0, 1.0);
      vec2 uvB = clamp(vUv + waveOffset - dir * chromaAmt, 0.0, 1.0);

      vec3 col;
      col.r = texture2D(tDiffuse, uvR).r;
      col.g = texture2D(tDiffuse, uvG).g;
      col.b = texture2D(tDiffuse, uvB).b;

      // Static spatial micro-dither (eliminates per-frame grain flicker)
      float g = (grainHash(vUv * 920.0) - 0.5) * mix(0.01, 0.005, uIsLight);
      col += g;

      // Steady cinematic perimeter vignette
      float vigOuter = mix(0.90, 0.96, uIsLight) - uScroll * 0.03;
      float vignette = smoothstep(0.34, vigOuter, r);
      vec3 vigTint = mix(vec3(0.02, 0.01, 0.04), vec3(0.88, 0.85, 0.93), uIsLight);
      col = mix(col, vigTint, vignette * mix(0.38, 0.12, uIsLight));

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

function createNocturneSkyMaterial(isDark: boolean): THREE.ShaderMaterial {
  const preset = isDark ? NOCTURNE_LIGHTING_PRESETS.night : NOCTURNE_LIGHTING_PRESETS.day;
  const [kx, ky, kz] = preset.keyLightPos;
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    toneMapped: false,
    fog: false,
    uniforms: {
      uTime: { value: 1.2 },
      uScroll: { value: 0.0 },
      uZenith: { value: new THREE.Color(preset.skyZenithHex) },
      uMid: { value: new THREE.Color(preset.skyMidHex) },
      uHorizon: { value: new THREE.Color(preset.skyHorizonHex) },
      uElectricShadow: { value: new THREE.Color(preset.skyCloudShadowHex) },
      uNeonViolet: { value: new THREE.Color(preset.skyHorizonTintHex) },
      uMoodGlow: { value: new THREE.Color(preset.skyHorizonTintHex) },
      uSunDir: { value: new THREE.Vector3(kx, ky, kz).normalize() },
      uIsLight: { value: preset.skyLightFlag },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vDir = normalize(wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uScroll;
      uniform vec3 uZenith;
      uniform vec3 uMid;
      uniform vec3 uHorizon;
      uniform vec3 uElectricShadow;
      uniform vec3 uNeonViolet;
      uniform vec3 uMoodGlow;
      uniform vec3 uSunDir;
      uniform float uIsLight;
      varying vec3 vDir;
      ${GLSL_NOISE_CHUNK}
      void main() {
        vec3 dir = normalize(vDir);
        vec3 sunDir = normalize(uSunDir);
        float h = clamp(dir.y, 0.0, 1.0);
        float t = uTime * 0.032 + uScroll * 0.35;

        // Smooth mood blend weights derived from uIsLight (1.0 = day, 0.52 = evening, 0.0 = night)
        float dayW = smoothstep(0.62, 0.98, uIsLight);
        float nightW = 1.0 - smoothstep(0.06, 0.42, uIsLight);
        float eveningW = clamp(1.0 - dayW - nightW, 0.0, 1.0);

        // Smooth Rayleigh atmospheric gradient across horizon -> mid sky -> zenith
        float midCurve = pow(h, 0.55);
        float zenithCurve = smoothstep(0.16, 0.88, h);
        vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.34, midCurve));
        col = mix(col, uZenith, zenithCurve);

        // Subtle deep indigo-violet cosmic nebula veil at night
        if (nightW > 0.01 && h > 0.02) {
          vec2 nebUv = dir.xz / (h + 0.65);
          float neb1 = fbm(nebUv * 1.15 + vec2(1.4, -0.7));
          float neb2 = fbm(nebUv * 2.1 - vec2(0.8, 2.3));
          float nebMask = smoothstep(0.30, 0.78, neb1 * 0.65 + neb2 * 0.35) * smoothstep(0.03, 0.44, h);
          vec3 nebCol = mix(vec3(0.07, 0.05, 0.20), vec3(0.22, 0.08, 0.38), neb2);
          col += nebCol * nebMask * 0.36 * nightW;
        }

        // Directional Mie forward-scattering solar/lunar aureole
        float sunDot = max(dot(dir, sunDir), 0.0);
        float wideScatter = pow(sunDot, 3.2) * (1.0 - smoothstep(0.08, 0.78, h));
        float tightScatter = pow(sunDot, 22.0);
        vec3 scatterCol =
          vec3(1.0, 0.94, 0.82) * dayW +
          vec3(0.95, 0.48, 0.38) * eveningW +
          vec3(0.48, 0.36, 0.78) * nightW;
        col += scatterCol * wideScatter * (0.28 * dayW + 0.38 * eveningW + 0.09 * nightW);
        col += scatterCol * tightScatter * (0.36 * dayW + 0.34 * eveningW + 0.11 * nightW);

        // Crisp subtle twinkling high-altitude starfield (night + upper evening zenith)
        float starVis = clamp(nightW + eveningW * 0.25 * smoothstep(0.35, 0.78, h), 0.0, 1.0);
        if (starVis > 0.02 && h > 0.06) {
          vec2 sg1 = floor(dir.xz / (h + 0.42) * 145.0);
          float sh1 = fract(sin(dot(sg1, vec2(127.1, 311.7))) * 43758.5453);
          float tw1 = 0.7 + 0.3 * sin(uTime * 1.4 + sh1 * 47.0);
          float stars1 = smoothstep(0.9945, 0.9992, sh1) * tw1;

          vec2 sg2 = floor(dir.xz / (h + 0.52) * 260.0 + 13.7);
          float sh2 = fract(sin(dot(sg2, vec2(269.5, 183.3))) * 43758.5453);
          float stars2 = step(0.9968, sh2) * 0.45;

          float horizonFade = smoothstep(0.06, 0.38, h);
          col += mix(vec3(0.84, 0.90, 1.0), vec3(1.0, 0.92, 0.80), step(0.7, sh1)) * (stars1 + stars2) * horizonFade * starVis * 0.85;
        }

        // Multi-layer soft volumetric cloud system with directional silver-lining lighting
        vec2 skyUv = dir.xz / (h + 0.28);
        float cBase = fbm(skyUv * 0.82 + vec2(t * 0.14, -t * 0.05));
        float cDetail = fbm(skyUv * 1.95 + vec2(-t * 0.09, t * 0.07) + 4.1);
        float cLitSample = fbm((skyUv + sunDir.xz * 0.08) * 0.82 + vec2(t * 0.14, -t * 0.05));
        float cirrus = fbm(skyUv * vec2(0.45, 2.15) + vec2(t * 0.20, 1.3));

        float cloudBand = smoothstep(0.03, 0.18, h) * (1.0 - smoothstep(0.42, 0.84, h));
        float density = smoothstep(0.44, 0.72, cBase * 0.72 + cDetail * 0.28) * cloudBand;
        float selfLight = clamp(0.5 + (cBase - cLitSample) * 3.8 + pow(sunDot, 2.0) * 0.42, 0.0, 1.0);
        float silverRim = pow(sunDot, 6.0) * (1.0 - density * 0.65) * smoothstep(0.05, 0.45, density);
        float wispy = smoothstep(0.55, 0.78, cirrus) * smoothstep(0.14, 0.46, h) * (1.0 - smoothstep(0.62, 0.92, h));

        vec3 cloudLit =
          vec3(0.98, 0.97, 0.96) * dayW +
          vec3(0.76, 0.48, 0.58) * eveningW +
          vec3(0.28, 0.19, 0.46) * nightW;
        vec3 cloudShade =
          vec3(0.50, 0.64, 0.82) * dayW +
          vec3(0.16, 0.12, 0.30) * eveningW +
          vec3(0.05, 0.04, 0.13) * nightW;
        vec3 cloudCol = mix(cloudShade, cloudLit, selfLight);
        cloudCol += scatterCol * silverRim * (0.42 * dayW + 0.48 * eveningW + 0.18 * nightW);

        col = mix(col, cloudLit, wispy * (0.28 * dayW + 0.18 * eveningW + 0.08 * nightW));
        col = mix(col, cloudCol, density * (0.76 * dayW + 0.62 * eveningW + 0.44 * nightW));

        // Clean atmospheric Sun (day/evening) or muted lavender-Lunar (night) disc + soft aureole
        float disc = smoothstep(0.9978, 0.9990, sunDot);
        float halo = smoothstep(0.986, 0.9985, sunDot);
        vec3 bodyColor =
          vec3(1.0, 0.97, 0.90) * dayW +
          vec3(0.96, 0.72, 0.58) * eveningW +
          vec3(0.72, 0.68, 0.90) * nightW;
        float elevMask = smoothstep(0.0, 0.08, dir.y);
        col = mix(col, mix(bodyColor, uHorizon, 0.35), halo * elevMask * (0.34 * dayW + 0.36 * eveningW + 0.16 * nightW));
        col = mix(col, bodyColor, disc * elevMask * (0.95 * dayW + 0.82 * eveningW + 0.64 * nightW));

        // Layered skyline atmospheric violet-indigo haze matching scene FogExp2 seamlessly
        float horizonWash = pow(1.0 - h, 3.8);
        col = mix(col, uHorizon, horizonWash * (0.58 * dayW + 0.62 * eveningW + 0.64 * nightW));
        col = mix(col, uMoodGlow, smoothstep(0.0, 0.18, h) * (1.0 - smoothstep(0.18, 0.48, h)) * (0.12 * dayW + 0.24 * eveningW + 0.26 * nightW));

        // Below-horizon mirror bounce fades gently into horizon color
        col = mix(uHorizon, col, smoothstep(-0.06, 0.03, dir.y));
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

function createObsidianFloorMaterial(isDark: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: false,
    toneMapped: false,
    uniforms: {
      uTime: { value: 1.2 },
      uScroll: { value: 0.0 },
      uBaseColor: { value: new THREE.Color(isDark ? 0x2a314a : 0xe9e1cf) },
      uMidTone: { value: new THREE.Color(isDark ? 0x36405e : 0xf4ede0) },
      uDeepGlow: { value: new THREE.Color(isDark ? 0x3d4868 : 0xd9ceb8) },
      uAccent: { value: new THREE.Color(isDark ? 0x8ea0e0 : 0x4f46b8) },
      uHighlight: { value: new THREE.Color(isDark ? 0xf2d99b : 0x2d7d76) },
      uMoodGlow: { value: new THREE.Color(isDark ? 0x5c6d9c : 0xd8d0c0) },
      uHorizonColor: { value: new THREE.Color(isDark ? 0x262f4d : 0xefe6d2) },
      uSunDir: { value: new THREE.Vector3(0.55, 0.72, 0.42).normalize() },
      uCursorWorld: { value: new THREE.Vector3(0, 0, 0) },
      uCursorStrength: { value: 0.0 },
      uRippleCenter: { value: new THREE.Vector2(0, 0) },
      uRippleAge: { value: 10.0 },
      uRippleStrength: { value: 0.0 },
      uIsLight: { value: isDark ? 0.0 : 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uScroll;
      uniform vec3 uBaseColor;
      uniform vec3 uMidTone;
      uniform vec3 uDeepGlow;
      uniform vec3 uAccent;
      uniform vec3 uHighlight;
      uniform vec3 uMoodGlow;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunDir;
      uniform vec3 uCursorWorld;
      uniform float uCursorStrength;
      uniform vec2 uRippleCenter;
      uniform float uRippleAge;
      uniform float uRippleStrength;
      uniform float uIsLight;
      varying vec3 vWorldPos;
      ${GLSL_NOISE_CHUNK}
      void main() {
        vec2 p = vWorldPos.xz;
        float dist = length(p);
        float t = uTime * 0.03 + uScroll * 0.25;

        // Hand-inked drafting stone plaza joints (6m architectural bays)
        vec2 cell = floor(p / 6.0);
        vec2 tile = abs(fract(p / 6.0) - 0.5);
        float seam = 1.0 - smoothstep(0.478, 0.494, max(tile.x, tile.y));
        float inkLine = (1.0 - seam) * (1.0 - smoothstep(85.0, 190.0, length(cameraPosition.xz - p)));
        float tileNoise = hash21(cell);

        // Stepped gouache tonal variation across ground slabs
        float w1 = fbm(p * 0.045 + vec2(t * 0.04, -t * 0.03));
        float steppedBand = floor(clamp(w1, 0.0, 0.999) * 3.0) / 3.0;
        vec3 col = mix(uBaseColor, uMidTone, steppedBand * 0.7);
        col = mix(col, uDeepGlow, step(0.68, tileNoise) * 0.28);

        // Crisp hand-inked tile seams (never pure black)
        vec3 inkCol = mix(vec3(0.10, 0.12, 0.20), vec3(0.24, 0.20, 0.18), uIsLight);
        col = mix(col, inkCol, inkLine * mix(0.28, 0.20, uIsLight));

        // Architectural compass datum rings inlaid into central plaza
        float r1 = smoothstep(0.14, 0.0, abs(dist - 15.0));
        float r2 = smoothstep(0.16, 0.0, abs(dist - 30.5));
        float r3 = smoothstep(0.18, 0.0, abs(dist - 50.0));
        float r4 = smoothstep(0.22, 0.0, abs(dist - 66.0));
        float rings = (r1 * 0.65 + r2 * 0.48 + r3 * 0.34 + r4 * 0.24) * (1.0 - smoothstep(70.0, 92.0, dist));
        col = mix(col, uAccent, rings * mix(0.45, 0.35, uIsLight));

        // Click shockwave ring rendered as crisp painted ink contour
        float rd = length(p - uRippleCenter);
        float front = uRippleAge * 21.0;
        float env = exp(-pow(rd - front, 2.0) * 0.18) * exp(-uRippleAge * 1.2) * uRippleStrength;
        col = mix(col, mix(uAccent, uHighlight, 0.45), smoothstep(0.12, 0.55, env) * 0.65);

        // Subtle cursor indicator wash
        float cDist = length(p - uCursorWorld.xz);
        float cursorPool = exp(-cDist * cDist * 0.018) * uCursorStrength;
        col = mix(col, uAccent, cursorPool * mix(0.18, 0.10, uIsLight));

        // Subtle grazing sky/sun sheen across honed basalt arrival slabs (zero extra lights)
        vec3 viewVec = normalize(cameraPosition - vWorldPos);
        vec3 halfVec = normalize(normalize(uSunDir) + viewVec);
        float sheenSpec = pow(max(0.0, halfVec.y), 18.0) * (0.08 + 0.08 * seam);
        float fresnel = pow(1.0 - clamp(viewVec.y, 0.0, 1.0), 3.0);
        col += mix(uAccent, uHorizonColor, 0.65) * (sheenSpec + fresnel * 0.06) * (0.7 + 0.3 * uIsLight);

        // Soft painted atmospheric horizon blend matching sky wash
        float viewDist = length(cameraPosition.xz - p);
        float horizonFade = smoothstep(95.0, 290.0, viewDist);
        col = mix(col, uHorizonColor, clamp(horizonFade * 0.90, 0.0, 1.0));

        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

function createSmokedGlassMaterial(
  coreHex: number,
  rimHex: number,
  highlightHex: number,
  opacity: number,
  isDark: boolean,
  breatheAmp = 0.008,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    uniforms: {
      uTime: { value: 1.2 },
      uCore: { value: new THREE.Color(coreHex) },
      uRim: { value: new THREE.Color(rimHex) },
      uHighlight: { value: new THREE.Color(highlightHex) },
      uOpacity: { value: opacity },
      uBreathe: { value: breatheAmp },
      uTransition: { value: 0.0 },
      uHoverPulse: { value: 0.0 },
      uScroll: { value: 0.0 },
      uIsLight: { value: isDark ? 0.0 : 1.0 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uBreathe;
      uniform float uTransition;
      uniform float uHoverPulse;
      uniform float uScroll;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      varying vec3 vPos;
      void main() {
        float t = uTime * 0.16 + uScroll * 0.8;
        float w1 = sin(position.y * 1.4 + t) * cos(position.x * 1.15 - t * 0.65);
        float w2 = sin(position.z * 1.6 - t * 0.55) * sin(position.y * 1.9 + t * 0.4);
        float morph = (w1 * 0.65 + w2 * 0.35);
        float amp = uBreathe * (1.0 + uTransition * 1.1 + uHoverPulse * 0.7);
        vec3 displaced = position + normal * morph * amp;
        vec4 wp = modelMatrix * vec4(displaced, 1.0);
        vPos = wp.xyz;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uCore;
      uniform vec3 uRim;
      uniform vec3 uHighlight;
      uniform float uOpacity;
      uniform float uTransition;
      uniform float uHoverPulse;
      uniform float uIsLight;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      varying vec3 vPos;
      void main() {
        vec3 N = normalize(gl_FrontFacing ? vNormalW : -vNormalW);
        vec3 V = normalize(vViewDir);
        float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);

        float fresnelSoft = pow(1.0 - ndotv, 1.95);
        float fresnelSharp = pow(1.0 - ndotv, 4.2);

        float elev = clamp((vPos.y - 0.5) * 0.12, 0.0, 1.0);
        vec3 rimCol = mix(uRim, uHighlight, clamp(fresnelSharp * 0.86 + elev * 0.18 + uTransition * 0.22, 0.0, 1.0));

        vec3 L1 = normalize(vec3(0.45, 0.78, 0.42));
        vec3 H1 = normalize(L1 + V);
        float spec1 = pow(max(0.0, dot(N, H1)), 42.0) * 0.74;

        vec3 L2 = normalize(vec3(-0.62, 0.48, -0.58));
        vec3 H2 = normalize(L2 + V);
        float spec2 = pow(max(0.0, dot(N, H2)), 26.0) * 0.34;

        float boost = 1.0 + uHoverPulse * 0.18 + uTransition * 0.12;
        vec3 col = mix(uCore, rimCol, fresnelSoft * 0.86 + 0.06) * boost;
        col += mix(uHighlight, vec3(0.847, 0.824, 0.886), 0.5) * spec1 * mix(0.95, 0.52, uIsLight);
        col += uRim * spec2 * mix(0.86, 0.42, uIsLight);

        float alpha = clamp(uOpacity * (0.36 + fresnelSoft * 0.90 + uHoverPulse * 0.06), 0.16, 0.96);
        gl_FragColor = vec4(col, alpha);
        #include <colorspace_fragment>
      }
    `,
  });
}

function createLightRibbonMaterial(colorHex: number, isActive: boolean, isDark: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    uniforms: {
      uTime: { value: 1.2 },
      uColor: { value: new THREE.Color(colorHex) },
      uHighlight: { value: new THREE.Color(isDark ? 0xd8d2e2 : 0xffffff) },
      uActive: { value: isActive ? 1.0 : 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform vec3 uHighlight;
      uniform float uActive;
      varying vec2 vUv;
      void main() {
        float ends = smoothstep(0.0, 0.14, vUv.x) * (1.0 - smoothstep(0.86, 1.0, vUv.x));
        float crest = smoothstep(0.0, 0.5, vUv.x) * (1.0 - smoothstep(0.5, 1.0, vUv.x));
        vec3 col = mix(uColor, uHighlight, crest * mix(0.14, 0.36, uActive));
        float alpha = ends * mix(0.18, 0.56, uActive);
        gl_FragColor = vec4(col, alpha);
        #include <colorspace_fragment>
      }
    `,
  });
}

function createMicroGrainTexture(): THREE.CanvasTexture {
  const size = 256;
  const rng = makeRng(918273);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#848484';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 5200; i++) {
    const x = Math.floor(rng() * size);
    const y = Math.floor(rng() * size);
    const g = 104 + Math.floor(rng() * 72);
    ctx.fillStyle = `rgb(${g},${g},${g})`;
    ctx.fillRect(x, y, 2, 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

export function createWorldPalette(
  theme: 'dark' | 'light',
  maxAnisotropy: number,
  isSoftwareGl: boolean,
): WorldPalette {
  const isDark = theme === 'dark';
  const grain = createMicroGrainTexture();
  const basaltMaps = createBasaltConcreteMaps(maxAnisotropy);
  const flutedMaps = createFlutedGraniteMaps(maxAnisotropy);
  const slabMaps = createCourtyardSlabMaps(maxAnisotropy);
  const gunmetalMaps = createGunmetalMaps(maxAnisotropy);
  const facadeMaps = createFacadeLouverMaps(maxAnisotropy);
  const contactTex = createContactShadowTexture();

  // Tactile illuminated stone, slate-titanium, and cool brushed silver
  const obsidianMatte = new THREE.MeshStandardMaterial({
    color: isDark ? 0x353147 : 0x524863,
    metalness: 0.28,
    roughness: 0.56,
    roughnessMap: grain,
  });

  const nightVioletMatte = new THREE.MeshStandardMaterial({
    color: isDark ? 0x453a60 : 0x6b5c82,
    metalness: 0.24,
    roughness: 0.52,
    roughnessMap: grain,
  });

  const deepUltraMatte = new THREE.MeshStandardMaterial({
    color: isDark ? 0x4f3570 : 0x7b63a0,
    metalness: 0.28,
    roughness: 0.44,
    roughnessMap: grain,
  });

  const brushedSilver = new THREE.MeshStandardMaterial({
    color: isDark ? 0xe5e0ee : 0xd3cde0,
    metalness: 0.88,
    roughness: 0.22,
    roughnessMap: grain,
  });

  const darkChrome = new THREE.MeshPhysicalMaterial({
    color: isDark ? 0x4a3d63 : 0xa596c0,
    metalness: 0.82,
    roughness: 0.16,
    transparent: true,
    opacity: isDark ? 0.54 : 0.44,
    iridescence: 0.55,
    iridescenceIOR: 1.38,
  });

  // High-detail procedural PBR architectural materials (clearly readable honed stone & satin metal)
  const basaltConcrete = new THREE.MeshStandardMaterial({
    color: isDark ? 0xd9d4e3 : 0xebe6f2,
    map: basaltMaps.map,
    normalMap: basaltMaps.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: basaltMaps.roughnessMap,
    roughness: 0.82,
    metalness: 0.08,
  });

  const flutedGranite = new THREE.MeshStandardMaterial({
    color: isDark ? 0xe4dfec : 0xf0ecf7,
    map: flutedMaps.map,
    normalMap: flutedMaps.normalMap,
    normalScale: new THREE.Vector2(1.35, 1.35),
    roughnessMap: flutedMaps.roughnessMap,
    roughness: 0.66,
    metalness: 0.12,
  });

  const courtyardSlab = new THREE.MeshStandardMaterial({
    color: isDark ? 0xd5cfdf : 0xebe7f2,
    map: slabMaps.map,
    normalMap: slabMaps.normalMap,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughnessMap: slabMaps.roughnessMap,
    roughness: 0.62,
    metalness: 0.18,
  });

  const gunmetalSteel = new THREE.MeshStandardMaterial({
    color: isDark ? 0xdcd7e6 : 0xcfc8dc,
    map: gunmetalMaps.map,
    normalMap: gunmetalMaps.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: gunmetalMaps.roughnessMap,
    roughness: 0.34,
    metalness: 0.8,
  });

  const facadeLouver = new THREE.MeshStandardMaterial({
    color: isDark ? 0xe2dde9 : 0xd9d3e3,
    map: facadeMaps.map,
    normalMap: facadeMaps.normalMap,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughnessMap: facadeMaps.roughnessMap,
    emissive: new THREE.Color(isDark ? 0xfff8ed : 0x5c4f73),
    emissiveMap: facadeMaps.emissiveMap,
    emissiveIntensity: isDark ? 1.05 : 0.16,
    roughness: 0.6,
    metalness: 0.36,
  });

  const archGlass = new THREE.MeshPhysicalMaterial({
    color: isDark ? 0x625a82 : 0xdad4e6,
    metalness: 0.18,
    roughness: 0.08,
    transparent: true,
    opacity: isDark ? 0.36 : 0.42,
    clearcoat: 1.0,
    ior: 1.52,
    transmission: isSoftwareGl ? 0 : 0.0,
    depthWrite: false,
  });

  // Primary architectural white/warm-neutral illumination fixtures
  const warmArchLight = new THREE.MeshStandardMaterial({
    color: isDark ? 0xfff3de : 0xfff7ea,
    metalness: 0.08,
    roughness: 0.18,
    emissive: isDark ? 0xfce7c2 : 0xebd7b7,
    emissiveIntensity: isDark ? 1.15 : 0.35,
  });

  const skylightPanel = new THREE.MeshStandardMaterial({
    color: isDark ? 0xf3f0fa : 0xffffff,
    metalness: 0.05,
    roughness: 0.25,
    emissive: isDark ? 0xe7e2f5 : 0xf4f0ff,
    emissiveIntensity: isDark ? 0.88 : 0.28,
  });

  const coolStripLight = new THREE.MeshStandardMaterial({
    color: isDark ? 0xe4e9f5 : 0xd3dbe8,
    metalness: 0.2,
    roughness: 0.2,
    emissive: isDark ? 0xd0dcf2 : 0x8ea4c9,
    emissiveIntensity: isDark ? 0.72 : 0.22,
  });

  // Controlled selective NOCTURNE secondary & accent illumination
  const silverGlow = new THREE.MeshStandardMaterial({
    color: isDark ? 0xebe6f2 : 0x4c3f63,
    metalness: 0.78,
    roughness: 0.2,
    emissive: isDark ? 0xd8d2e8 : 0x3b2f52,
    emissiveIntensity: isDark ? 0.62 : 0.12,
  });

  const neonVioletGlow = new THREE.MeshStandardMaterial({
    color: isDark ? 0x9b64e8 : 0x5b21b6,
    metalness: 0.22,
    roughness: 0.22,
    emissive: isDark ? 0x823ee0 : 0x4c1d95,
    emissiveIntensity: isDark ? 0.92 : 0.26,
  });

  const electricVioletGlow = new THREE.MeshStandardMaterial({
    color: isDark ? 0xb778fa : 0x6d28d9,
    metalness: 0.18,
    roughness: 0.2,
    emissive: isDark ? 0xa855f7 : 0x5b21b6,
    emissiveIntensity: isDark ? 0.96 : 0.28,
  });

  const highlightVioletGlow = new THREE.MeshStandardMaterial({
    color: isDark ? 0xd5b0ff : 0x7c3aed,
    metalness: 0.16,
    roughness: 0.2,
    emissive: isDark ? 0xc084fc : 0x6d28d9,
    emissiveIntensity: isDark ? 0.85 : 0.24,
  });

  const indigoVioletGlow = new THREE.MeshStandardMaterial({
    color: isDark ? 0xaea0fc : 0x4f46e5,
    metalness: 0.2,
    roughness: 0.22,
    emissive: isDark ? 0x8470f2 : 0x4338ca,
    emissiveIntensity: isDark ? 0.88 : 0.24,
  });

  const poolDisc = new THREE.MeshStandardMaterial({
    color: isDark ? 0x2c293e : 0xe3deec,
    map: slabMaps.map,
    normalMap: slabMaps.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: slabMaps.roughnessMap,
    metalness: 0.28,
    roughness: 0.44,
    side: THREE.DoubleSide,
  });

  const poolRing = new THREE.MeshStandardMaterial({
    color: isDark ? 0x8e7dad : 0x826ca3,
    metalness: 0.72,
    roughness: 0.26,
    transparent: true,
    opacity: isDark ? 0.68 : 0.46,
    emissive: isDark ? 0x735aa6 : 0x5b21b6,
    emissiveIntensity: isDark ? 0.42 : 0.08,
  });

  const monolithFin = new THREE.MeshStandardMaterial({
    color: isDark ? 0x423e57 : 0xcfc7dd,
    map: basaltMaps.map,
    normalMap: basaltMaps.normalMap,
    roughnessMap: basaltMaps.roughnessMap,
    metalness: 0.35,
    roughness: 0.62,
    emissive: isDark ? 0x231d36 : 0x000000,
    emissiveIntensity: isDark ? 0.14 : 0.0,
  });

  const volumetricShaftWarm = createVolumetricShaftMaterial(isDark ? 0xffe8c4 : 0xfff3de, isDark ? 0.115 : 0.032);
  const volumetricShaftViolet = createVolumetricShaftMaterial(isDark ? 0x9b6ae8 : 0x7c3aed, isDark ? 0.08 : 0.025);
  const volumetricShaftSilver = createVolumetricShaftMaterial(isDark ? 0xdfe4f5 : 0xffffff, isDark ? 0.105 : 0.03);

  const contactShadowMat = new THREE.MeshBasicMaterial({
    map: contactTex,
    transparent: true,
    depthWrite: false,
    opacity: isDark ? 0.46 : 0.2,
  });

  const skyMaterial = createNocturneSkyMaterial(isDark);
  const liquidFloorMaterial = createObsidianFloorMaterial(isDark);

  const smokedViolet = createSmokedGlassMaterial(
    isDark ? 0x0d0715 : 0xd6cde6,
    isDark ? 0x7629d9 : 0x6d28d9,
    isDark ? 0xc084fc : 0x4c1d95,
    0.84,
    isDark,
    0.008,
  );
  const smokedUltraviolet = createSmokedGlassMaterial(
    isDark ? 0x120820 : 0xdcd3ec,
    isDark ? 0x471a78 : 0x5b21b6,
    isDark ? 0xa855f7 : 0x6d28d9,
    0.82,
    isDark,
    0.007,
  );
  const smokedIndigo = createSmokedGlassMaterial(
    isDark ? 0x0c071b : 0xd3d0ec,
    isDark ? 0x6d28d9 : 0x4338ca,
    isDark ? 0xa78bfa : 0x5b21b6,
    0.82,
    isDark,
    0.008,
  );
  const smokedSilver = createSmokedGlassMaterial(
    isDark ? 0x140e1e : 0xe4e0ec,
    isDark ? 0x937bb8 : 0x65557d,
    isDark ? 0xd8d2e2 : 0x3b314a,
    0.78,
    isDark,
    0.006,
  );

  const smokedGlassList = [smokedViolet, smokedUltraviolet, smokedIndigo, smokedSilver];
  const ribbonInactive = createLightRibbonMaterial(isDark ? 0x471a78 : 0x7e6aa0, false, isDark);
  const ribbonActive = createLightRibbonMaterial(isDark ? 0xa855f7 : 0x6d28d9, true, isDark);

  const hitProxy = new THREE.MeshBasicMaterial({ visible: false });

  const shaderMaterials: THREE.ShaderMaterial[] = [
    skyMaterial,
    liquidFloorMaterial,
    smokedViolet,
    smokedUltraviolet,
    smokedIndigo,
    smokedSilver,
    ribbonInactive,
    ribbonActive,
  ];

  const targetGlow = new THREE.Color(isDark ? 0x8b67d6 : 0x7c4fd1);
  const targetHorizonTint = new THREE.Color(isDark ? 0x2e3f69 : 0xede5d3);
  let rippleStartElapsed = -10.0;

  const setTime = (t: number) => {
    for (const sm of shaderMaterials) {
      sm.uniforms.uTime.value = t;
    }
    const age = Math.max(0, t - 1.2 - rippleStartElapsed);
    liquidFloorMaterial.uniforms.uRippleAge.value = age;
    if (age > 4.5 && liquidFloorMaterial.uniforms.uRippleStrength.value > 0) {
      liquidFloorMaterial.uniforms.uRippleStrength.value = 0;
    }
  };

  const setCursorWorld = (x: number, z: number, strength: number) => {
    liquidFloorMaterial.uniforms.uCursorWorld.value.set(x, 0, z);
    liquidFloorMaterial.uniforms.uCursorStrength.value = strength;
  };

  const triggerRipple = (x: number, z: number, nowElapsed: number) => {
    liquidFloorMaterial.uniforms.uRippleCenter.value.set(x, z);
    liquidFloorMaterial.uniforms.uRippleAge.value = 0.0;
    liquidFloorMaterial.uniforms.uRippleStrength.value = 1.0;
    rippleStartElapsed = nowElapsed;
  };

  const setTransitionPulse = (strength: number) => {
    const clamped = Math.max(0, Math.min(1, strength));
    for (const sm of smokedGlassList) {
      sm.uniforms.uTransition.value = clamped;
    }
  };

  const setScrollInfluence = (progress: number) => {
    const clamped = Math.max(0, Math.min(1, progress));
    skyMaterial.uniforms.uScroll.value = clamped;
    liquidFloorMaterial.uniforms.uScroll.value = clamped;
    for (const sm of smokedGlassList) {
      sm.uniforms.uScroll.value = clamped;
    }
  };

  const setHoverPulse = (strength: number) => {
    const clamped = Math.max(0, Math.min(1, strength));
    for (const sm of smokedGlassList) {
      sm.uniforms.uHoverPulse.value = clamped;
    }
  };

  const setMood = (_zenithHex: number, horizonHex: number, glowHex: number, blend: number) => {
    const k = Math.min(1, Math.max(0, blend));
    targetGlow.setHex(glowHex);
    skyMaterial.uniforms.uMoodGlow.value.lerp(targetGlow, k * 0.35);
    liquidFloorMaterial.uniforms.uMoodGlow.value.lerp(targetGlow, k * 0.45);
    // Gentle horizon mood drift keeps transitions between districts atmospheric yet cohesive
    targetHorizonTint.setHex(horizonHex);
    skyMaterial.uniforms.uMoodGlow.value.lerp(targetHorizonTint, k * 0.08);
    ribbonActive.uniforms.uColor.value.lerp(targetGlow, k);
  };

  const applyTheme = (nextTheme: 'dark' | 'light') => {
    const dark = nextTheme === 'dark';
    const lightFlag = dark ? 0.0 : 1.0;

    obsidianMatte.color.setHex(dark ? 0x1a202c : 0x454e5e);
    nightVioletMatte.color.setHex(dark ? 0x222938 : 0x556072);
    deepUltraMatte.color.setHex(dark ? 0x262438 : 0x5c5772);
    brushedSilver.color.setHex(dark ? 0xa3aec0 : 0x9aa6b8);
    darkChrome.color.setHex(dark ? 0x2d3748 : 0x6f7e94);

    basaltConcrete.color.setHex(dark ? 0x3b4454 : 0xc5cdd9);
    flutedGranite.color.setHex(dark ? 0x465063 : 0xd1d8e3);
    courtyardSlab.color.setHex(dark ? 0x2b3342 : 0xc7cfdb);
    gunmetalSteel.color.setHex(dark ? 0x4d596e : 0x9aa7b9);
    facadeLouver.color.setHex(dark ? 0x3a4456 : 0xbcc6d4);
    facadeLouver.emissive.setHex(dark ? 0xffdfb0 : 0x526075);
    facadeLouver.emissiveIntensity = dark ? 0.24 : 0.08;
    archGlass.color.setHex(dark ? 0x27394f : 0xc2d0e0);
    archGlass.opacity = dark ? 0.46 : 0.42;

    warmArchLight.emissiveIntensity = dark ? 0.72 : 0.22;
    skylightPanel.emissiveIntensity = dark ? 0.56 : 0.18;
    coolStripLight.emissiveIntensity = dark ? 0.52 : 0.16;

    silverGlow.color.setHex(dark ? 0xd9e3f0 : 0x334155);
    silverGlow.emissive.setHex(dark ? 0xb8cae0 : 0x273447);
    silverGlow.emissiveIntensity = dark ? 0.48 : 0.1;

    neonVioletGlow.emissiveIntensity = dark ? 0.88 : 0.24;
    electricVioletGlow.emissiveIntensity = dark ? 0.92 : 0.26;
    highlightVioletGlow.emissiveIntensity = dark ? 0.8 : 0.22;
    indigoVioletGlow.emissiveIntensity = dark ? 0.84 : 0.22;

    poolDisc.color.setHex(dark ? 0x1e2838 : 0xd4dde8);
    poolRing.color.setHex(dark ? 0x6b7fa3 : 0x617394);
    poolRing.emissiveIntensity = dark ? 0.36 : 0.06;
    monolithFin.color.setHex(dark ? 0x2c3647 : 0xbac5d4);
    monolithFin.emissiveIntensity = dark ? 0.12 : 0.0;

    volumetricShaftWarm.uniforms.uOpacity.value = dark ? 0.075 : 0.025;
    volumetricShaftViolet.uniforms.uOpacity.value = dark ? 0.045 : 0.015;
    volumetricShaftSilver.uniforms.uOpacity.value = dark ? 0.065 : 0.02;
    contactShadowMat.opacity = dark ? 0.52 : 0.22;

    skyMaterial.uniforms.uZenith.value.setHex(dark ? 0x0f1726 : 0x6d99c7);
    skyMaterial.uniforms.uMid.value.setHex(dark ? 0x1a263b : 0x9fc0e0);
    skyMaterial.uniforms.uHorizon.value.setHex(dark ? 0x2c3e59 : 0xd6e4f2);
    skyMaterial.uniforms.uElectricShadow.value.setHex(dark ? 0x283a5c : 0x7b9fc4);
    skyMaterial.uniforms.uNeonViolet.value.setHex(dark ? 0x5c73a8 : 0x6b8fb8);
    skyMaterial.uniforms.uIsLight.value = lightFlag;

    liquidFloorMaterial.uniforms.uBaseColor.value.setHex(dark ? 0x18202e : 0xd8e1ec);
    liquidFloorMaterial.uniforms.uMidTone.value.setHex(dark ? 0x222d3f : 0xc6d3e2);
    liquidFloorMaterial.uniforms.uDeepGlow.value.setHex(dark ? 0x2b3b54 : 0xb2c3d8);
    liquidFloorMaterial.uniforms.uAccent.value.setHex(dark ? 0x7c3aed : 0x5b21b6);
    liquidFloorMaterial.uniforms.uHighlight.value.setHex(dark ? 0xe6edf5 : 0x334155);
    liquidFloorMaterial.uniforms.uHorizonColor.value.setHex(dark ? 0x2c3e59 : 0xd6e4f2);
    liquidFloorMaterial.uniforms.uIsLight.value = lightFlag;

    smokedViolet.uniforms.uCore.value.setHex(dark ? 0x0d0715 : 0xd6cde6);
    smokedViolet.uniforms.uHighlight.value.setHex(dark ? 0xc084fc : 0x4c1d95);
    smokedUltraviolet.uniforms.uCore.value.setHex(dark ? 0x120820 : 0xdcd3ec);
    smokedUltraviolet.uniforms.uHighlight.value.setHex(dark ? 0xa855f7 : 0x6d28d9);
    smokedIndigo.uniforms.uCore.value.setHex(dark ? 0x0c071b : 0xd3d0ec);
    smokedIndigo.uniforms.uHighlight.value.setHex(dark ? 0xa78bfa : 0x5b21b6);
    smokedSilver.uniforms.uCore.value.setHex(dark ? 0x140e1e : 0xe4e0ec);
    smokedSilver.uniforms.uHighlight.value.setHex(dark ? 0xd8d2e2 : 0x3b314a);

    for (const sm of smokedGlassList) {
      sm.uniforms.uIsLight.value = lightFlag;
    }

    ribbonInactive.uniforms.uColor.value.setHex(dark ? 0x471a78 : 0x7e6aa0);
    ribbonInactive.uniforms.uHighlight.value.setHex(dark ? 0xd8d2e2 : 0xffffff);
    ribbonActive.uniforms.uHighlight.value.setHex(dark ? 0xd8d2e2 : 0xffffff);
  };

  const allMaps = [basaltMaps, flutedMaps, slabMaps, gunmetalMaps, facadeMaps];
  const mapDisposables: Array<{ dispose: () => void }> = [];
  for (const s of allMaps) {
    mapDisposables.push(s.map, s.normalMap, s.roughnessMap);
    if (s.emissiveMap) mapDisposables.push(s.emissiveMap);
  }

  const disposables: Array<{ dispose: () => void }> = [
    grain,
    contactTex,
    ...mapDisposables,
    obsidianMatte,
    nightVioletMatte,
    deepUltraMatte,
    brushedSilver,
    darkChrome,
    basaltConcrete,
    flutedGranite,
    courtyardSlab,
    gunmetalSteel,
    facadeLouver,
    archGlass,
    warmArchLight,
    skylightPanel,
    coolStripLight,
    silverGlow,
    neonVioletGlow,
    electricVioletGlow,
    highlightVioletGlow,
    indigoVioletGlow,
    poolDisc,
    poolRing,
    monolithFin,
    volumetricShaftWarm,
    volumetricShaftViolet,
    volumetricShaftSilver,
    contactShadowMat,
    hitProxy,
    ...shaderMaterials,
  ];

  return {
    obsidianMatte,
    nightVioletMatte,
    deepUltraMatte,
    brushedSilver,
    darkChrome,
    basaltConcrete,
    flutedGranite,
    courtyardSlab,
    gunmetalSteel,
    facadeLouver,
    archGlass,
    warmArchLight,
    skylightPanel,
    coolStripLight,
    silverGlow,
    neonVioletGlow,
    electricVioletGlow,
    highlightVioletGlow,
    indigoVioletGlow,
    skyMaterial,
    liquidFloorMaterial,
    smokedViolet,
    smokedUltraviolet,
    smokedIndigo,
    smokedSilver,
    ribbonInactive,
    ribbonActive,
    volumetricShaftWarm,
    volumetricShaftViolet,
    volumetricShaftSilver,
    contactShadowMat,
    poolDisc,
    poolRing,
    monolithFin,
    hitProxy,
    shaderMaterials,
    setTime,
    setCursorWorld,
    triggerRipple,
    setTransitionPulse,
    setScrollInfluence,
    setHoverPulse,
    setMood,
    disposables,
    applyTheme,
  };
}

/**
 * Lightweight atmosphere-only palette for the unified cel-shaded masterplan world.
 * Allocates ONLY the sky dome shader and horizon ground uniform shell — skipping
 * all 6 legacy 256×256 PBR Canvas2D texture sets, 4 smoked-glass shaders, 2 ribbon
 * shaders, 3 volumetric shaft shaders, and 20+ unused MeshStandardMaterials.
 */
export interface WorldAtmospherePalette {
  skyMaterial: THREE.ShaderMaterial;
  liquidFloorMaterial: THREE.ShaderMaterial;
  setTime: (t: number) => void;
  setCursorWorld: (x: number, z: number, strength: number) => void;
  triggerRipple: (x: number, z: number, nowElapsed: number) => void;
  setTransitionPulse: (strength: number) => void;
  setScrollInfluence: (progress: number) => void;
  setHoverPulse: (strength: number) => void;
  setMood: (_zenithHex: number, horizonHex: number, glowHex: number, blend: number) => void;
  applyTheme: (nextTheme: 'dark' | 'light') => void;
  disposables: Array<{ dispose: () => void }>;
}

export function createWorldAtmospherePalette(theme: 'dark' | 'light'): WorldAtmospherePalette {
  const isDark = theme === 'dark';
  const skyMaterial = createNocturneSkyMaterial(isDark);
  const liquidFloorMaterial = createObsidianFloorMaterial(isDark);
  const targetGlow = new THREE.Color(isDark ? 0x42578a : 0x92a8c8);
  const targetHorizonTint = new THREE.Color(
    isDark ? NOCTURNE_LIGHTING_PRESETS.night.skyHorizonHex : NOCTURNE_LIGHTING_PRESETS.day.skyHorizonHex,
  );
  let rippleStartElapsed = -10.0;

  return {
    skyMaterial,
    liquidFloorMaterial,
    setTime: (t: number) => {
      skyMaterial.uniforms.uTime.value = t;
      liquidFloorMaterial.uniforms.uTime.value = t;
      const age = Math.max(0, t - 1.2 - rippleStartElapsed);
      liquidFloorMaterial.uniforms.uRippleAge.value = age;
      if (age > 4.5 && liquidFloorMaterial.uniforms.uRippleStrength.value > 0) {
        liquidFloorMaterial.uniforms.uRippleStrength.value = 0;
      }
    },
    setCursorWorld: (x: number, z: number, strength: number) => {
      liquidFloorMaterial.uniforms.uCursorWorld.value.set(x, 0, z);
      liquidFloorMaterial.uniforms.uCursorStrength.value = strength;
    },
    triggerRipple: (x: number, z: number, nowElapsed: number) => {
      liquidFloorMaterial.uniforms.uRippleCenter.value.set(x, z);
      liquidFloorMaterial.uniforms.uRippleAge.value = 0.0;
      liquidFloorMaterial.uniforms.uRippleStrength.value = 1.0;
      rippleStartElapsed = nowElapsed;
    },
    setTransitionPulse: () => {
      // Retired legacy smoked-glass pulse; sky dome handles calm mood transitions.
    },
    setScrollInfluence: (progress: number) => {
      const clamped = Math.max(0, Math.min(1, progress));
      skyMaterial.uniforms.uScroll.value = clamped;
      liquidFloorMaterial.uniforms.uScroll.value = clamped;
    },
    setHoverPulse: () => {
      // Retired legacy smoked-glass hover pulse.
    },
    setMood: (_zenithHex: number, horizonHex: number, glowHex: number, blend: number) => {
      const k = Math.min(1, Math.max(0, blend));
      targetGlow.setHex(glowHex);
      skyMaterial.uniforms.uMoodGlow.value.lerp(targetGlow, k * 0.25);
      liquidFloorMaterial.uniforms.uMoodGlow.value.lerp(targetGlow, k * 0.3);
      targetHorizonTint.setHex(horizonHex);
      skyMaterial.uniforms.uMoodGlow.value.lerp(targetHorizonTint, k * 0.08);
    },
    applyTheme: (nextTheme: 'dark' | 'light') => {
      const preset = nextTheme === 'dark' ? NOCTURNE_LIGHTING_PRESETS.night : NOCTURNE_LIGHTING_PRESETS.day;
      skyMaterial.uniforms.uZenith.value.setHex(preset.skyZenithHex);
      skyMaterial.uniforms.uMid.value.setHex(preset.skyMidHex);
      skyMaterial.uniforms.uHorizon.value.setHex(preset.skyHorizonHex);
      skyMaterial.uniforms.uElectricShadow.value.setHex(preset.skyCloudShadowHex);
      skyMaterial.uniforms.uNeonViolet.value.setHex(preset.skyHorizonTintHex);
      skyMaterial.uniforms.uIsLight.value = preset.skyLightFlag;
      liquidFloorMaterial.uniforms.uBaseColor.value.setHex(preset.groundBaseHex);
      liquidFloorMaterial.uniforms.uMidTone.value.setHex(preset.groundMidHex);
      liquidFloorMaterial.uniforms.uDeepGlow.value.setHex(preset.groundDeepHex);
      liquidFloorMaterial.uniforms.uHorizonColor.value.setHex(preset.skyHorizonHex);
      liquidFloorMaterial.uniforms.uIsLight.value = preset.skyLightFlag;
    },
    disposables: [skyMaterial, liquidFloorMaterial],
  };
}
