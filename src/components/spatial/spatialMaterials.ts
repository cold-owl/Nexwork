import * as THREE from 'three';

/**
 * Shared cel-shaded, hand-inked 2.5D material palette for inline SpatialStage
 * sculptures so they match the main illustrated world and sketchbook UI 1:1.
 */
export interface SpatialPalette {
  obsidian: THREE.MeshToonMaterial;
  graphite: THREE.MeshToonMaterial;
  gunmetal: THREE.MeshToonMaterial;
  brushedSilver: THREE.MeshToonMaterial;
  electricAccent: THREE.MeshToonMaterial;
  mutedAccent: THREE.MeshToonMaterial;
  wireLine: THREE.LineBasicMaterial;
  accentLine: THREE.LineBasicMaterial;
  contactShadow: THREE.MeshBasicMaterial;
  particles: THREE.PointsMaterial;
  disposables: Array<{ dispose: () => void }>;
  applyTheme: (theme: 'dark' | 'light') => void;
}

function createToonGradient(): THREE.DataTexture {
  const data = new Uint8Array([
    102, 102, 102, 255,
    158, 158, 158, 255,
    214, 214, 214, 255,
    255, 255, 255, 255,
  ]);
  const tex = new THREE.DataTexture(data, 4, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function createSketchPaperTexture(isDark: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = isDark ? '#ece8df' : '#faf6ed';
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = isDark ? 'rgba(18, 20, 34, 0.08)' : 'rgba(34, 28, 51, 0.055)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 42; i++) {
      const x = (i * 59) % 256;
      const y = (i * 97) % 256;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + 18, y - 16);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(128, 128, 14, 128, 128, 120);
    grad.addColorStop(0, 'rgba(34, 28, 51, 0.5)');
    grad.addColorStop(0.5, 'rgba(34, 28, 51, 0.2)');
    grad.addColorStop(1, 'rgba(34, 28, 51, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createSpatialPalette(theme: 'dark' | 'light', isSoftwareGl: boolean): SpatialPalette {
  const isDark = theme === 'dark';
  const gradientMap = createToonGradient();
  const paperMap = isSoftwareGl ? null : createSketchPaperTexture(isDark);
  const shadowTex = createContactShadowTexture();

  const makeToon = (color: number, emissive = 0x000000, emissiveIntensity = 0) =>
    new THREE.MeshToonMaterial({
      color,
      gradientMap,
      ...(paperMap ? { map: paperMap } : {}),
      emissive,
      emissiveIntensity,
    });

  const obsidian = makeToon(isDark ? 0x3b4259 : 0x5c5373);
  const graphite = makeToon(isDark ? 0x545f7d : 0xdccfae);
  const gunmetal = makeToon(isDark ? 0x7384a6 : 0xe8dec6);
  const brushedSilver = makeToon(isDark ? 0xd9d2c2 : 0xf5ecd9);
  const electricAccent = makeToon(isDark ? 0x8f9bff : 0x4f46b8, isDark ? 0x5c68db : 0x3b3394, isDark ? 0.28 : 0.1);
  const mutedAccent = makeToon(isDark ? 0x5ec2b0 : 0x2d7d76, isDark ? 0x2d7d76 : 0x1c6b53, isDark ? 0.22 : 0.08);

  const wireLine = new THREE.LineBasicMaterial({
    color: isDark ? 0x0d0f1a : 0x221c33,
    transparent: true,
    opacity: isDark ? 0.72 : 0.56,
  });

  const accentLine = new THREE.LineBasicMaterial({
    color: isDark ? 0x8f9bff : 0x4f46b8,
    transparent: true,
    opacity: isDark ? 0.85 : 0.72,
  });

  const contactShadow = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    opacity: isDark ? 0.48 : 0.34,
  });

  const particles = new THREE.PointsMaterial({
    color: isDark ? 0xf2a65a : 0xc76f2d,
    size: 0.055,
    transparent: true,
    opacity: isDark ? 0.6 : 0.48,
    sizeAttenuation: true,
  });

  const disposables: Array<{ dispose: () => void }> = [
    gradientMap,
    obsidian,
    graphite,
    gunmetal,
    brushedSilver,
    electricAccent,
    mutedAccent,
    wireLine,
    accentLine,
    contactShadow,
    particles,
    shadowTex,
  ];
  if (paperMap) disposables.push(paperMap);

  const applyTheme = (nextTheme: 'dark' | 'light') => {
    const dark = nextTheme === 'dark';
    obsidian.color.setHex(dark ? 0x3b4259 : 0x5c5373);
    graphite.color.setHex(dark ? 0x545f7d : 0xdccfae);
    gunmetal.color.setHex(dark ? 0x7384a6 : 0xe8dec6);
    brushedSilver.color.setHex(dark ? 0xd9d2c2 : 0xf5ecd9);
    electricAccent.color.setHex(dark ? 0x8f9bff : 0x4f46b8);
    electricAccent.emissive.setHex(dark ? 0x5c68db : 0x3b3394);
    electricAccent.emissiveIntensity = dark ? 0.28 : 0.1;
    mutedAccent.color.setHex(dark ? 0x5ec2b0 : 0x2d7d76);
    mutedAccent.emissive.setHex(dark ? 0x2d7d76 : 0x1c6b53);
    mutedAccent.emissiveIntensity = dark ? 0.22 : 0.08;
    wireLine.color.setHex(dark ? 0x0d0f1a : 0x221c33);
    wireLine.opacity = dark ? 0.72 : 0.56;
    accentLine.color.setHex(dark ? 0x8f9bff : 0x4f46b8);
    accentLine.opacity = dark ? 0.85 : 0.72;
    contactShadow.opacity = dark ? 0.48 : 0.34;
    particles.color.setHex(dark ? 0xf2a65a : 0xc76f2d);
    particles.opacity = dark ? 0.6 : 0.48;
  };

  return {
    obsidian,
    graphite,
    gunmetal,
    brushedSilver,
    electricAccent,
    mutedAccent,
    wireLine,
    accentLine,
    contactShadow,
    particles,
    disposables,
    applyTheme,
  };
}

/** Grounded hand-inked octagonal illustrated plinth */
export function addArchitecturalPlinth(
  group: THREE.Group,
  palette: SpatialPalette,
  geometries: THREE.BufferGeometry[],
  options: { radius?: number; y?: number; segments?: number } = {},
): void {
  const radius = options.radius ?? 2.3;
  const y = options.y ?? -1.55;
  const seg = options.segments ?? 8;

  const baseGeo = new THREE.CylinderGeometry(radius, radius * 1.08, 0.16, seg);
  geometries.push(baseGeo);
  const base = new THREE.Mesh(baseGeo, palette.obsidian);
  base.position.y = y;
  const baseEdges = new THREE.EdgesGeometry(baseGeo, 24);
  geometries.push(baseEdges);
  base.add(new THREE.LineSegments(baseEdges, palette.wireLine));
  group.add(base);

  const stepGeo = new THREE.CylinderGeometry(radius * 0.78, radius * 0.84, 0.1, seg);
  geometries.push(stepGeo);
  const step = new THREE.Mesh(stepGeo, palette.graphite);
  step.position.y = y + 0.13;
  const stepEdges = new THREE.EdgesGeometry(stepGeo, 24);
  geometries.push(stepEdges);
  step.add(new THREE.LineSegments(stepEdges, palette.wireLine));
  group.add(step);

  const trimGeo = new THREE.TorusGeometry(radius * 0.81, 0.018, 8, Math.max(seg, 40));
  geometries.push(trimGeo);
  const trim = new THREE.Mesh(trimGeo, palette.electricAccent);
  trim.rotation.x = Math.PI / 2;
  trim.position.y = y + 0.185;
  group.add(trim);

  const shadowGeo = new THREE.PlaneGeometry(radius * 3.1, radius * 3.1);
  geometries.push(shadowGeo);
  const shadow = new THREE.Mesh(shadowGeo, palette.contactShadow);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = y - 0.09;
  group.add(shadow);
}

/** Subtle floating illustrated ink/spark dust field */
export function addDustField(
  group: THREE.Group,
  palette: SpatialPalette,
  geometries: THREE.BufferGeometry[],
  count: number,
  rand: () => number,
  spread = 5.4,
): THREE.Points | null {
  if (count <= 0) return null;
  const pos = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const r = spread * (0.55 + rand() * 0.55);
    const theta = rand() * Math.PI * 2;
    const phi = Math.acos(2 * rand() - 1);
    pos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    pos[i * 3 + 1] = r * Math.cos(phi) * 0.58;
    pos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometries.push(geo);
  const pts = new THREE.Points(geo, palette.particles);
  group.add(pts);
  return pts;
}
