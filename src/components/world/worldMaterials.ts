import * as THREE from 'three';

export interface WorldPalette {
  obsidian: THREE.MeshStandardMaterial;
  obsidianGloss: THREE.MeshStandardMaterial;
  graphite: THREE.MeshStandardMaterial;
  gunmetal: THREE.MeshStandardMaterial;
  darkChrome: THREE.MeshStandardMaterial;
  brushedSilver: THREE.MeshStandardMaterial;
  electricAccent: THREE.MeshStandardMaterial;
  electricSoft: THREE.MeshStandardMaterial;
  tealAccent: THREE.MeshStandardMaterial;
  horizonMonolith: THREE.MeshStandardMaterial;
  ground: THREE.MeshStandardMaterial;
  causeway: THREE.MeshStandardMaterial;
  causewayRail: THREE.MeshStandardMaterial;
  wireLine: THREE.LineBasicMaterial;
  accentLine: THREE.LineBasicMaterial;
  contactShadow: THREE.MeshBasicMaterial;
  dust: THREE.PointsMaterial;
  hitProxy: THREE.MeshBasicMaterial;
  disposables: Array<{ dispose: () => void }>;
  applyTheme: (theme: 'dark' | 'light') => void;
}

function createArchitecturalGridTexture(isDark: boolean): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = isDark ? '#0b0e14' : '#d6dce6';
    ctx.fillRect(0, 0, size, size);

    // Subtle stone/metal micro variation so floor catches directional light organically
    for (let i = 0; i < 640; i++) {
      const x = (i * 97) % size;
      const y = (i * 53) % size;
      const w = 18 + (i % 6) * 14;
      const h = 12 + (i % 4) * 10;
      ctx.fillStyle = isDark
        ? i % 2 === 0
          ? 'rgba(28, 35, 48, 0.24)'
          : 'rgba(6, 8, 12, 0.28)'
        : i % 2 === 0
          ? 'rgba(255, 255, 255, 0.16)'
          : 'rgba(130, 142, 162, 0.12)';
      ctx.fillRect(x, y, w, h);
    }

    // Secondary minor grid
    ctx.strokeStyle = isDark ? 'rgba(138, 162, 200, 0.08)' : 'rgba(25, 34, 48, 0.08)';
    ctx.lineWidth = 1;
    for (let p = 0; p <= size; p += 64) {
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(size, p);
      ctx.stroke();
    }

    // Primary slab seam
    ctx.strokeStyle = isDark ? 'rgba(130, 168, 232, 0.2)' : 'rgba(30, 78, 181, 0.18)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, size - 2, size - 2);

    // Precision crosshair tick at corners
    ctx.fillStyle = isDark ? 'rgba(125, 175, 255, 0.35)' : 'rgba(30, 78, 181, 0.32)';
    ctx.fillRect(0, 0, 8, 2);
    ctx.fillRect(0, 0, 2, 8);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(22, 22);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createBrushedRoughnessTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#7e7e7e';
    ctx.fillRect(0, 0, size, size);
    for (let y = 0; y < size; y += 2) {
      const shade = 104 + Math.floor(Math.sin(y * 1.35) * 18 + Math.cos(y * 0.39) * 12);
      ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
      ctx.fillRect(0, y, size, 1);
    }
    ctx.globalAlpha = 0.28;
    for (let i = 0; i < 80; i++) {
      const x = (i * 61) % 200;
      const y = (i * 23) % size;
      ctx.fillStyle = i % 2 === 0 ? '#bcbcbc' : '#525252';
      ctx.fillRect(x, y, 42 + (i % 5) * 16, 1);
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
    const grad = ctx.createRadialGradient(128, 128, 14, 128, 128, 124);
    grad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
    grad.addColorStop(0.45, 'rgba(0, 0, 0, 0.34)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createWorldPalette(
  theme: 'dark' | 'light',
  maxAnisotropy: number,
  isSoftwareGl: boolean,
): WorldPalette {
  const isDark = theme === 'dark';
  const gridDark = createArchitecturalGridTexture(true);
  const gridLight = createArchitecturalGridTexture(false);
  gridDark.anisotropy = Math.min(8, Math.max(1, maxAnisotropy));
  gridLight.anisotropy = Math.min(8, Math.max(1, maxAnisotropy));

  const brushedMap = isSoftwareGl ? null : createBrushedRoughnessTexture();
  const shadowTex = createContactShadowTexture();

  const obsidian = new THREE.MeshStandardMaterial({
    color: isDark ? 0x131822 : 0x313a49,
    metalness: 0.32,
    roughness: 0.76,
  });

  const obsidianGloss = new THREE.MeshStandardMaterial({
    color: isDark ? 0x181f2c : 0x3b4557,
    metalness: 0.72,
    roughness: 0.18,
  });

  const graphite = new THREE.MeshStandardMaterial({
    color: isDark ? 0x222a38 : 0x4c586d,
    metalness: 0.56,
    roughness: 0.48,
    ...(brushedMap ? { roughnessMap: brushedMap } : {}),
  });

  const gunmetal = new THREE.MeshStandardMaterial({
    color: isDark ? 0x434f63 : 0x6f7d94,
    metalness: 0.88,
    roughness: 0.28,
    ...(brushedMap ? { roughnessMap: brushedMap } : {}),
  });

  const darkChrome = new THREE.MeshStandardMaterial({
    color: isDark ? 0x67758d : 0x8d9cb4,
    metalness: 0.96,
    roughness: 0.14,
  });

  const brushedSilver = new THREE.MeshStandardMaterial({
    color: isDark ? 0xbcc7d8 : 0xcbd4e3,
    metalness: 0.92,
    roughness: 0.22,
  });

  const electricAccent = new THREE.MeshStandardMaterial({
    color: isDark ? 0x69a0ff : 0x2559c7,
    metalness: 0.35,
    roughness: 0.2,
    emissive: isDark ? 0x2f68d8 : 0x1a4194,
    emissiveIntensity: isDark ? 0.95 : 0.35,
  });

  const electricSoft = new THREE.MeshStandardMaterial({
    color: isDark ? 0x4773c4 : 0x3d68b8,
    metalness: 0.45,
    roughness: 0.35,
    emissive: isDark ? 0x1d4088 : 0x152f66,
    emissiveIntensity: isDark ? 0.48 : 0.18,
  });

  const tealAccent = new THREE.MeshStandardMaterial({
    color: isDark ? 0x62bc94 : 0x257351,
    metalness: 0.38,
    roughness: 0.28,
    emissive: isDark ? 0x1e5c41 : 0x0e3424,
    emissiveIntensity: isDark ? 0.65 : 0.22,
  });

  const horizonMonolith = new THREE.MeshStandardMaterial({
    color: isDark ? 0x121721 : 0x8692a6,
    metalness: 0.4,
    roughness: 0.82,
  });

  // Always keep material.color = 0xffffff when binding a color map so it never darkens texture
  const ground = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: isDark ? gridDark : gridLight,
    metalness: 0.22,
    roughness: 0.78,
  });

  const causeway = new THREE.MeshStandardMaterial({
    color: isDark ? 0x1a202c : 0x677489,
    metalness: 0.5,
    roughness: 0.55,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const causewayRail = new THREE.MeshStandardMaterial({
    color: isDark ? 0x5c96ff : 0x285cc4,
    metalness: 0.35,
    roughness: 0.28,
    emissive: isDark ? 0x285bc4 : 0x173a82,
    emissiveIntensity: isDark ? 0.62 : 0.25,
  });

  const wireLine = new THREE.LineBasicMaterial({
    color: isDark ? 0x5a6880 : 0x69768b,
    transparent: true,
    opacity: isDark ? 0.46 : 0.36,
  });

  const accentLine = new THREE.LineBasicMaterial({
    color: isDark ? 0x6ea4ff : 0x2253b8,
    transparent: true,
    opacity: isDark ? 0.72 : 0.48,
  });

  const contactShadow = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    opacity: isDark ? 0.68 : 0.3,
  });

  const dust = new THREE.PointsMaterial({
    color: isDark ? 0x99b3de : 0x455670,
    size: 0.22,
    transparent: true,
    opacity: isDark ? 0.45 : 0.3,
    sizeAttenuation: true,
  });

  const hitProxy = new THREE.MeshBasicMaterial({
    visible: false,
  });

  const disposables: Array<{ dispose: () => void }> = [
    obsidian,
    obsidianGloss,
    graphite,
    gunmetal,
    darkChrome,
    brushedSilver,
    electricAccent,
    electricSoft,
    tealAccent,
    horizonMonolith,
    ground,
    causeway,
    causewayRail,
    wireLine,
    accentLine,
    contactShadow,
    dust,
    hitProxy,
    gridDark,
    gridLight,
    shadowTex,
  ];
  if (brushedMap) disposables.push(brushedMap);

  const applyTheme = (nextTheme: 'dark' | 'light') => {
    const dark = nextTheme === 'dark';
    obsidian.color.setHex(dark ? 0x131822 : 0x313a49);
    obsidianGloss.color.setHex(dark ? 0x181f2c : 0x3b4557);
    graphite.color.setHex(dark ? 0x222a38 : 0x4c586d);
    gunmetal.color.setHex(dark ? 0x434f63 : 0x6f7d94);
    darkChrome.color.setHex(dark ? 0x67758d : 0x8d9cb4);
    brushedSilver.color.setHex(dark ? 0xbcc7d8 : 0xcbd4e3);
    electricAccent.color.setHex(dark ? 0x69a0ff : 0x2559c7);
    electricAccent.emissive.setHex(dark ? 0x2f68d8 : 0x1a4194);
    electricAccent.emissiveIntensity = dark ? 0.95 : 0.35;
    electricSoft.color.setHex(dark ? 0x4773c4 : 0x3d68b8);
    electricSoft.emissiveIntensity = dark ? 0.48 : 0.18;
    tealAccent.color.setHex(dark ? 0x62bc94 : 0x257351);
    tealAccent.emissiveIntensity = dark ? 0.65 : 0.22;
    horizonMonolith.color.setHex(dark ? 0x121721 : 0x8692a6);
    ground.map = dark ? gridDark : gridLight;
    ground.needsUpdate = true;
    causeway.color.setHex(dark ? 0x1a202c : 0x677489);
    causewayRail.color.setHex(dark ? 0x5c96ff : 0x285cc4);
    causewayRail.emissiveIntensity = dark ? 0.62 : 0.25;
    wireLine.color.setHex(dark ? 0x5a6880 : 0x69768b);
    wireLine.opacity = dark ? 0.46 : 0.36;
    accentLine.color.setHex(dark ? 0x6ea4ff : 0x2253b8);
    accentLine.opacity = dark ? 0.72 : 0.48;
    contactShadow.opacity = dark ? 0.68 : 0.3;
    dust.color.setHex(dark ? 0x99b3de : 0x455670);
    dust.opacity = dark ? 0.45 : 0.3;
  };

  return {
    obsidian,
    obsidianGloss,
    graphite,
    gunmetal,
    darkChrome,
    brushedSilver,
    electricAccent,
    electricSoft,
    tealAccent,
    horizonMonolith,
    ground,
    causeway,
    causewayRail,
    wireLine,
    accentLine,
    contactShadow,
    dust,
    hitProxy,
    disposables,
    applyTheme,
  };
}
