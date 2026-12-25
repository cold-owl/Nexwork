import * as THREE from 'three';

export interface SpatialPalette {
  obsidian: THREE.MeshStandardMaterial;
  graphite: THREE.MeshStandardMaterial;
  gunmetal: THREE.MeshStandardMaterial;
  brushedSilver: THREE.MeshStandardMaterial;
  electricAccent: THREE.MeshStandardMaterial;
  mutedAccent: THREE.MeshStandardMaterial;
  wireLine: THREE.LineBasicMaterial;
  accentLine: THREE.LineBasicMaterial;
  contactShadow: THREE.MeshBasicMaterial;
  particles: THREE.PointsMaterial;
  disposables: Array<{ dispose: () => void }>;
  applyTheme: (theme: 'dark' | 'light') => void;
}

function createBrushedMetalTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 2) {
      const shade = 110 + Math.floor(Math.sin(y * 1.7) * 14 + Math.cos(y * 0.43) * 10);
      ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
      ctx.fillRect(0, y, 256, 1);
    }
    // Fine horizontal hairline machining streaks
    ctx.globalAlpha = 0.25;
    for (let i = 0; i < 64; i++) {
      const y = (i * 19) % 256;
      const x = (i * 73) % 180;
      ctx.fillStyle = i % 2 === 0 ? '#a8a8a8' : '#5e5e5e';
      ctx.fillRect(x, y, 48 + (i % 5) * 14, 1);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(128, 128, 12, 128, 128, 122);
    grad.addColorStop(0, 'rgba(0, 0, 0, 0.62)');
    grad.addColorStop(0.5, 'rgba(0, 0, 0, 0.22)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createSpatialPalette(theme: 'dark' | 'light', isSoftwareGl: boolean): SpatialPalette {
  const isDark = theme === 'dark';
  const brushedMap = isSoftwareGl ? null : createBrushedMetalTexture();
  const shadowTex = createContactShadowTexture();

  const obsidian = new THREE.MeshStandardMaterial({
    color: isDark ? 0x11151d : 0x2c3340,
    metalness: 0.35,
    roughness: 0.68,
  });

  const graphite = new THREE.MeshStandardMaterial({
    color: isDark ? 0x1e2430 : 0x454f61,
    metalness: 0.55,
    roughness: 0.42,
    ...(brushedMap ? { roughnessMap: brushedMap } : {}),
  });

  const gunmetal = new THREE.MeshStandardMaterial({
    color: isDark ? 0x3b4454 : 0x677286,
    metalness: 0.86,
    roughness: 0.28,
    ...(brushedMap ? { roughnessMap: brushedMap } : {}),
  });

  const brushedSilver = new THREE.MeshStandardMaterial({
    color: isDark ? 0xaab4c4 : 0xc5cddb,
    metalness: 0.92,
    roughness: 0.22,
  });

  const electricAccent = new THREE.MeshStandardMaterial({
    color: isDark ? 0x5f97ff : 0x2a5ec4,
    metalness: 0.45,
    roughness: 0.24,
    emissive: isDark ? 0x234c9d : 0x163676,
    emissiveIntensity: isDark ? 0.55 : 0.18,
  });

  const mutedAccent = new THREE.MeshStandardMaterial({
    color: isDark ? 0x63b892 : 0x2a7655,
    metalness: 0.4,
    roughness: 0.36,
    emissive: isDark ? 0x1d4a36 : 0x0f2d20,
    emissiveIntensity: isDark ? 0.32 : 0.08,
  });

  const wireLine = new THREE.LineBasicMaterial({
    color: isDark ? 0x566276 : 0x7b8698,
    transparent: true,
    opacity: isDark ? 0.42 : 0.36,
  });

  const accentLine = new THREE.LineBasicMaterial({
    color: isDark ? 0x689cff : 0x2456ba,
    transparent: true,
    opacity: isDark ? 0.65 : 0.45,
  });

  const contactShadow = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    opacity: isDark ? 0.55 : 0.28,
  });

  const particles = new THREE.PointsMaterial({
    color: isDark ? 0x8ea4c8 : 0x4d5b72,
    size: 0.045,
    transparent: true,
    opacity: isDark ? 0.42 : 0.32,
    sizeAttenuation: true,
  });

  const disposables: Array<{ dispose: () => void }> = [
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
  if (brushedMap) disposables.push(brushedMap);

  const applyTheme = (nextTheme: 'dark' | 'light') => {
    const dark = nextTheme === 'dark';
    obsidian.color.setHex(dark ? 0x11151d : 0x2c3340);
    graphite.color.setHex(dark ? 0x1e2430 : 0x454f61);
    gunmetal.color.setHex(dark ? 0x3b4454 : 0x677286);
    brushedSilver.color.setHex(dark ? 0xaab4c4 : 0xc5cddb);
    electricAccent.color.setHex(dark ? 0x5f97ff : 0x2a5ec4);
    electricAccent.emissive.setHex(dark ? 0x234c9d : 0x163676);
    electricAccent.emissiveIntensity = dark ? 0.55 : 0.18;
    mutedAccent.color.setHex(dark ? 0x63b892 : 0x2a7655);
    mutedAccent.emissive.setHex(dark ? 0x1d4a36 : 0x0f2d20);
    mutedAccent.emissiveIntensity = dark ? 0.32 : 0.08;
    wireLine.color.setHex(dark ? 0x566276 : 0x7b8698);
    wireLine.opacity = dark ? 0.42 : 0.36;
    accentLine.color.setHex(dark ? 0x689cff : 0x2456ba);
    accentLine.opacity = dark ? 0.65 : 0.45;
    contactShadow.opacity = dark ? 0.55 : 0.28;
    particles.color.setHex(dark ? 0x8ea4c8 : 0x4d5b72);
    particles.opacity = dark ? 0.42 : 0.32;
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

/** Grounded octagonal architectural plinth used to anchor sculptures with real weight */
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
  base.receiveShadow = true;
  base.castShadow = true;
  group.add(base);

  const stepGeo = new THREE.CylinderGeometry(radius * 0.78, radius * 0.84, 0.1, seg);
  geometries.push(stepGeo);
  const step = new THREE.Mesh(stepGeo, palette.graphite);
  step.position.y = y + 0.13;
  step.receiveShadow = true;
  group.add(step);

  const trimGeo = new THREE.TorusGeometry(radius * 0.81, 0.016, 8, Math.max(seg, 40));
  geometries.push(trimGeo);
  const trim = new THREE.Mesh(trimGeo, palette.brushedSilver);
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

/** Restrained orbital star/dust field scaled by quality tier */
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
