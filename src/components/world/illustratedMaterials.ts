import * as THREE from 'three';
import {
  ILLUSTRATED_PALETTES,
  type IllustratedPalette,
  type IllustratedThemeMode,
} from '../../lib/illustratedSpatialSystem';

/**
 * Shared cel-shading, inverted-hull ink outline, edge-crease line, and
 * procedural sketchbook paper texture factory for 2.5D illustrated 3D assets.
 *
 * Zero external texture downloads — 100% procedural CanvasTexture & DataTexture.
 */

export interface IllustratedMaterialKit {
  palette: IllustratedPalette;
  toonGradient: THREE.DataTexture;
  paperGrainTex: THREE.CanvasTexture;
  contactShadowTex: THREE.CanvasTexture;
  inkOutlineMat: THREE.MeshBasicMaterial;
  inkLineMat: THREE.LineBasicMaterial;
  makeToonMat: (hex: string | number, options?: { emissive?: string | number; emissiveIntensity?: number; opacity?: number }) => THREE.MeshToonMaterial;
  makeOutlineMesh: (geometry: THREE.BufferGeometry, thickness?: number) => THREE.Mesh;
  makeInkEdges: (geometry: THREE.BufferGeometry, thresholdAngle?: number) => THREE.LineSegments;
  addStylizedMesh: (
    parent: THREE.Object3D,
    geometry: THREE.BufferGeometry,
    hex: string | number,
    options?: {
      outlineThickness?: number;
      edgeThreshold?: number;
      noEdges?: boolean;
      emissive?: string | number;
      emissiveIntensity?: number;
      opacity?: number;
    },
  ) => THREE.Mesh;
  makeContactShadow: (radius?: number, opacity?: number) => THREE.Mesh;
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

function createSketchPaperTexture(seed: number, dark: boolean): THREE.CanvasTexture {
  const size = 256;
  const rng = makeRng(seed);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = dark ? '#ece8df' : '#faf7f0';
  ctx.fillRect(0, 0, size, size);

  // Subtle hand-drawn cross-hatch strokes & fiber speckles so cel surfaces feel printed/illustrated
  ctx.strokeStyle = dark ? 'rgba(18, 20, 34, 0.08)' : 'rgba(42, 34, 58, 0.055)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 64; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const len = 10 + rng() * 24;
    const angle = -Math.PI * 0.25 + (rng() - 0.5) * 0.16;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(angle) * len, y + Math.sin(angle) * len);
    ctx.stroke();
  }

  for (let i = 0; i < 420; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const r = 0.6 + rng() * 1.1;
    ctx.fillStyle = rng() > 0.5
      ? (dark ? 'rgba(20, 22, 36, 0.07)' : 'rgba(60, 48, 72, 0.045)')
      : 'rgba(255, 252, 244, 0.09)';
    ctx.fillRect(x, y, r, r);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createContactShadowTexture(outlineHexInt: number): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const r = (outlineHexInt >> 16) & 255;
  const g = (outlineHexInt >> 8) & 255;
  const b = outlineHexInt & 255;

  const grad = ctx.createRadialGradient(size / 2, size / 2, size * 0.08, size / 2, size / 2, size * 0.48);
  grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.52)`);
  grad.addColorStop(0.55, `rgba(${r}, ${g}, ${b}, 0.24)`);
  grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createIllustratedMaterialKit(mode: IllustratedThemeMode): IllustratedMaterialKit {
  const palette = ILLUSTRATED_PALETTES[mode];
  const disposables: Array<{ dispose: () => void }> = [];
  const toonCache = new Map<string, THREE.MeshToonMaterial>();

  const toonGradient = createToonGradient(palette.toonRampStops);
  const paperGrainTex = createSketchPaperTexture(mode === 'dark' ? 409 : 137, mode === 'dark');
  const contactShadowTex = createContactShadowTexture(palette.outlineHexInt);
  disposables.push(toonGradient, paperGrainTex, contactShadowTex);

  const inkOutlineMat = new THREE.MeshBasicMaterial({
    color: palette.outlineHexInt,
    side: THREE.BackSide,
  });
  const inkLineMat = new THREE.LineBasicMaterial({
    color: palette.outlineHexInt,
    transparent: true,
    opacity: mode === 'dark' ? 0.85 : 0.78,
  });
  disposables.push(inkOutlineMat, inkLineMat);

  const makeToonMat: IllustratedMaterialKit['makeToonMat'] = (hex, options = {}) => {
    const key = `${String(hex)}|${String(options.emissive ?? '')}|${options.emissiveIntensity ?? 0}|${options.opacity ?? 1}`;
    const cached = toonCache.get(key);
    if (cached) return cached;
    const transparent = (options.opacity ?? 1) < 0.999;
    const mat = new THREE.MeshToonMaterial({
      color: new THREE.Color(hex),
      gradientMap: toonGradient,
      map: paperGrainTex,
      emissive: options.emissive !== undefined ? new THREE.Color(options.emissive) : new THREE.Color(0x000000),
      emissiveIntensity: options.emissiveIntensity ?? 0,
      transparent,
      opacity: options.opacity ?? 1,
    });
    toonCache.set(key, mat);
    disposables.push(mat);
    return mat;
  };

  const makeOutlineMesh: IllustratedMaterialKit['makeOutlineMesh'] = (geometry, thickness = 0.048) => {
    const mesh = new THREE.Mesh(geometry, inkOutlineMat);
    const s = 1 + thickness;
    mesh.scale.set(s, s, s);
    mesh.renderOrder = -1;
    return mesh;
  };

  const makeInkEdges: IllustratedMaterialKit['makeInkEdges'] = (geometry, thresholdAngle = 24) => {
    const edges = new THREE.EdgesGeometry(geometry, thresholdAngle);
    disposables.push(edges);
    return new THREE.LineSegments(edges, inkLineMat);
  };

  const addStylizedMesh: IllustratedMaterialKit['addStylizedMesh'] = (
    parent,
    geometry,
    hex,
    options = {},
  ) => {
    disposables.push(geometry);
    const mat = makeToonMat(hex, {
      emissive: options.emissive,
      emissiveIntensity: options.emissiveIntensity,
      opacity: options.opacity,
    });
    const mesh = new THREE.Mesh(geometry, mat);
    if ((options.opacity ?? 1) >= 0.99) {
      mesh.add(makeOutlineMesh(geometry, options.outlineThickness ?? 0.052));
    }
    if (!options.noEdges) {
      mesh.add(makeInkEdges(geometry, options.edgeThreshold ?? 26));
    }
    parent.add(mesh);
    return mesh;
  };

  const makeContactShadow: IllustratedMaterialKit['makeContactShadow'] = (radius = 1.15, opacity = 0.55) => {
    const geo = new THREE.CircleGeometry(radius, 28);
    const mat = new THREE.MeshBasicMaterial({
      map: contactShadowTex,
      transparent: true,
      opacity,
      depthWrite: false,
    });
    disposables.push(geo, mat);
    const disc = new THREE.Mesh(geo, mat);
    disc.rotation.x = -Math.PI * 0.5;
    disc.position.y = -0.02;
    return disc;
  };

  const dispose = () => {
    for (const d of disposables) {
      d.dispose();
    }
    disposables.length = 0;
    toonCache.clear();
  };

  return {
    palette,
    toonGradient,
    paperGrainTex,
    contactShadowTex,
    inkOutlineMat,
    inkLineMat,
    makeToonMat,
    makeOutlineMesh,
    makeInkEdges,
    addStylizedMesh,
    makeContactShadow,
    dispose,
  };
}
