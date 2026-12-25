import * as THREE from 'three';

export interface WorldPalette {
  basaltMatte: THREE.MeshStandardMaterial;
  obsidian: THREE.MeshStandardMaterial;
  obsidianMirror: THREE.MeshStandardMaterial;
  titanium: THREE.MeshStandardMaterial;
  graphite: THREE.MeshStandardMaterial;
  brushedAluminum: THREE.MeshStandardMaterial;
  smokedGlass: THREE.MeshStandardMaterial;
  coveWhite: THREE.MeshStandardMaterial;
  cobaltSlit: THREE.MeshStandardMaterial;
  cobaltSoft: THREE.MeshStandardMaterial;
  emeraldVault: THREE.MeshStandardMaterial;
  horizonMass: THREE.MeshStandardMaterial;
  ground: THREE.MeshStandardMaterial;
  causeway: THREE.MeshStandardMaterial;
  causewayCurb: THREE.MeshStandardMaterial;
  causewayRail: THREE.MeshStandardMaterial;
  contactShadow: THREE.MeshBasicMaterial;
  skyMaterial: THREE.ShaderMaterial;
  hitProxy: THREE.MeshBasicMaterial;
  disposables: Array<{ dispose: () => void }>;
  applyTheme: (theme: 'dark' | 'light') => void;
}

/** Deterministic fast PRNG for crisp repeatable stone/metal textures */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Honed basalt monumental paving slabs (NO graph-paper neon grids!).
 * Subtle slab-to-slab tonal variation, mineral speckle, and recessed joints.
 */
function createBasaltPlazaTextures(isDark: boolean): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const rng = mulberry32(isDark ? 104729 : 224737);

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  // Base stone mortar / joint tone
  cCtx.fillStyle = isDark ? '#07090d' : '#b8c0cc';
  cCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#e8e8e8';
  rCtx.fillRect(0, 0, size, size);

  // Staggered ashlar monumental slabs (4 rows x 2 wide slabs per tile)
  const rows = 4;
  const cols = 2;
  const slabH = size / rows;
  const slabW = size / cols;
  const gap = 3;

  for (let row = 0; row < rows; row++) {
    const offset = row % 2 === 1 ? slabW * 0.5 : 0;
    for (let col = -1; col <= cols; col++) {
      const x = col * slabW + offset + gap * 0.5;
      const y = row * slabH + gap * 0.5;
      const w = slabW - gap;
      const h = slabH - gap;

      // Subtle slab-to-slab mineral tonal shift
      const v = rng();
      if (isDark) {
        const baseR = 14 + Math.floor(v * 11);
        const baseG = 17 + Math.floor(v * 12);
        const baseB = 23 + Math.floor(v * 14);
        cCtx.fillStyle = `rgb(${baseR},${baseG},${baseB})`;
      } else {
        const base = 198 + Math.floor(v * 20);
        cCtx.fillStyle = `rgb(${base},${base + 3},${base + 8})`;
      }
      cCtx.fillRect(x, y, w, h);

      // Honed stone subtle roughness variation (so grazing light glides organically)
      const roughVal = isDark ? 128 + Math.floor(rng() * 58) : 148 + Math.floor(rng() * 48);
      rCtx.fillStyle = `rgb(${roughVal},${roughVal},${roughVal})`;
      rCtx.fillRect(x, y, w, h);

      // Delicate top-edge micro highlight simulating chamfered slab bevel
      cCtx.fillStyle = isDark ? 'rgba(200, 215, 240, 0.045)' : 'rgba(255, 255, 255, 0.45)';
      cCtx.fillRect(x, y, w, 1.5);
      cCtx.fillRect(x, y, 1.5, h);

      // Soft bottom shadow reveal
      cCtx.fillStyle = isDark ? 'rgba(0, 0, 0, 0.45)' : 'rgba(40, 50, 65, 0.14)';
      cCtx.fillRect(x, y + h - 1.5, w, 1.5);
    }
  }

  // Fine mineral grain across entire tile
  for (let i = 0; i < 4200; i++) {
    const px = Math.floor(rng() * size);
    const py = Math.floor(rng() * size);
    const bright = rng() > 0.5;
    cCtx.fillStyle = isDark
      ? bright ? 'rgba(180,195,220,0.035)' : 'rgba(0,0,0,0.08)'
      : bright ? 'rgba(255,255,255,0.14)' : 'rgba(55,65,80,0.06)';
    cCtx.fillRect(px, py, 2, 1);
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(24, 24);
  map.colorSpace = THREE.SRGBColorSpace;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(24, 24);
  roughnessMap.colorSpace = THREE.NoColorSpace;

  return { map, roughnessMap };
}

/** Directional brushed titanium/aluminum roughness grain */
function createBrushedMetalTexture(): THREE.CanvasTexture {
  const size = 256;
  const rng = mulberry32(8191);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y++) {
    const streak = 96 + Math.floor(rng() * 52 + Math.sin(y * 0.45) * 14);
    ctx.fillStyle = `rgb(${streak},${streak},${streak})`;
    ctx.fillRect(0, y, size, 1);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

/** Subtle architectural concrete / basalt micro-grain bump texture */
function createConcreteGrainTexture(): THREE.CanvasTexture {
  const size = 256;
  const rng = mulberry32(31337);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);

  // Subtle horizontal board-formed concrete seams
  for (let y = 0; y < size; y += 32) {
    ctx.fillStyle = 'rgba(40,40,40,0.4)';
    ctx.fillRect(0, y, size, 2);
    ctx.fillStyle = 'rgba(180,180,180,0.18)';
    ctx.fillRect(0, y + 2, size, 1);
  }

  for (let i = 0; i < 3600; i++) {
    const x = Math.floor(rng() * size);
    const y = Math.floor(rng() * size);
    const g = 100 + Math.floor(rng() * 55);
    ctx.fillStyle = `rgb(${g},${g},${g})`;
    ctx.fillRect(x, y, 2, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 128, 18, 128, 128, 124);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.85)');
  grad.addColorStop(0.5, 'rgba(0, 0, 0, 0.36)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSkyDomeMaterial(isDark: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    toneMapped: false,
    fog: false,
    uniforms: {
      uZenith: { value: new THREE.Color(isDark ? 0x080f1c : 0xb2c3dc) },
      uMid: { value: new THREE.Color(isDark ? 0x132035 : 0xd6e0ed) },
      uHorizon: { value: new THREE.Color(isDark ? 0x263854 : 0xedf2f7) },
      uGlow: { value: new THREE.Color(isDark ? 0x456ba3 : 0xffffff) },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uZenith;
      uniform vec3 uMid;
      uniform vec3 uHorizon;
      uniform vec3 uGlow;
      varying vec3 vWorldPos;
      void main() {
        vec3 dir = normalize(vWorldPos);
        float h = clamp(dir.y, 0.0, 1.0);
        vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.22, h));
        col = mix(col, uZenith, smoothstep(0.16, 0.68, h));
        // Subtle directional atmospheric band behind the central axis
        float sunDot = max(0.0, dot(normalize(vec3(dir.x, dir.y * 0.55, dir.z)), normalize(vec3(0.45, 0.18, -0.86))));
        col += uGlow * pow(sunDot, 7.0) * 0.30 * (1.0 - smoothstep(0.0, 0.42, h));
        // Below-horizon safety fade matching horizon mist
        col = mix(uHorizon * 0.85, col, smoothstep(-0.08, 0.04, dir.y));
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

export function createWorldPalette(
  theme: 'dark' | 'light',
  maxAnisotropy: number,
  _isSoftwareGl: boolean,
): WorldPalette {
  const isDark = theme === 'dark';
  const aniso = Math.min(8, Math.max(1, maxAnisotropy));

  const darkPlaza = createBasaltPlazaTextures(true);
  const lightPlaza = createBasaltPlazaTextures(false);
  darkPlaza.map.anisotropy = aniso;
  darkPlaza.roughnessMap.anisotropy = aniso;
  lightPlaza.map.anisotropy = aniso;
  lightPlaza.roughnessMap.anisotropy = aniso;

  const brushedMap = createBrushedMetalTexture();
  const concreteBump = createConcreteGrainTexture();
  const shadowTex = createContactShadowTexture();
  const skyMaterial = createSkyDomeMaterial(isDark);

  // Dead-matte volcanic basalt / board-formed concrete for monumental structural mass
  const basaltMatte = new THREE.MeshStandardMaterial({
    color: isDark ? 0x161a22 : 0x5c6472,
    metalness: 0.06,
    roughness: 0.9,
    bumpMap: concreteBump,
    bumpScale: 0.04,
  });

  // Dense honed architectural obsidian for podiums, monolith faces, walls
  const obsidian = new THREE.MeshStandardMaterial({
    color: isDark ? 0x11151d : 0x3b4352,
    metalness: 0.22,
    roughness: 0.52,
    bumpMap: concreteBump,
    bumpScale: 0.018,
  });

  // Polished volcanic obsidian mirror for water basins & vertical monolith blades
  const obsidianMirror = new THREE.MeshStandardMaterial({
    color: isDark ? 0x0b0e14 : 0x2a3240,
    metalness: 0.58,
    roughness: 0.12,
  });

  // Dark anodized titanium with directional brushed character
  const titanium = new THREE.MeshStandardMaterial({
    color: isDark ? 0x242b38 : 0x586478,
    metalness: 0.82,
    roughness: 0.34,
    roughnessMap: brushedMap,
  });

  // Architectural graphite mid-tone steel
  const graphite = new THREE.MeshStandardMaterial({
    color: isDark ? 0x343d4d : 0x768296,
    metalness: 0.68,
    roughness: 0.44,
    roughnessMap: brushedMap,
  });

  // Precision-machined brushed aluminum for sharp architectural edges, ribs & mullions
  const brushedAluminum = new THREE.MeshStandardMaterial({
    color: isDark ? 0xbec6d4 : 0xd5dbe4,
    metalness: 0.94,
    roughness: 0.22,
    roughnessMap: brushedMap,
  });

  // Controlled smoked architectural glass for atrium glazing & cantilevered bays
  const smokedGlass = new THREE.MeshStandardMaterial({
    color: isDark ? 0x141d2b : 0x546884,
    metalness: 0.35,
    roughness: 0.08,
    transparent: true,
    opacity: isDark ? 0.62 : 0.48,
  });

  // Warm-neutral architectural cove illumination (4800K alabaster, never garish neon)
  const coveWhite = new THREE.MeshStandardMaterial({
    color: 0xf4f6fa,
    metalness: 0.1,
    roughness: 0.2,
    emissive: 0xe6edf8,
    emissiveIntensity: isDark ? 1.15 : 0.35,
  });

  // Restrained cobalt focal aperture slit — ONLY for active focal point
  const cobaltSlit = new THREE.MeshStandardMaterial({
    color: isDark ? 0x6ea4ff : 0x2054bf,
    metalness: 0.2,
    roughness: 0.18,
    emissive: isDark ? 0x3b78f0 : 0x1d4ab0,
    emissiveIntensity: isDark ? 1.45 : 0.45,
  });

  // Quiet muted cobalt accent for subtle active rings
  const cobaltSoft = new THREE.MeshStandardMaterial({
    color: isDark ? 0x3f659c : 0x4b74b8,
    metalness: 0.3,
    roughness: 0.36,
    emissive: isDark ? 0x1a3366 : 0x1f438a,
    emissiveIntensity: isDark ? 0.48 : 0.12,
  });

  // Subtle architectural bronze-emerald for Wallet's distinct DP plane reveal
  const emeraldVault = new THREE.MeshStandardMaterial({
    color: isDark ? 0x4e9b7a : 0x2a6e51,
    metalness: 0.45,
    roughness: 0.3,
    emissive: isDark ? 0x184733 : 0x0f2f21,
    emissiveIntensity: isDark ? 0.52 : 0.15,
  });

  // Distant architectural citadel & retaining walls blending smoothly into horizon mist
  const horizonMass = new THREE.MeshStandardMaterial({
    color: isDark ? 0x162030 : 0xb3bece,
    metalness: 0.14,
    roughness: 0.92,
  });

  // Ground always binds white color so texture never darkens doubly
  const ground = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: isDark ? darkPlaza.map : lightPlaza.map,
    roughnessMap: isDark ? darkPlaza.roughnessMap : lightPlaza.roughnessMap,
    metalness: 0.14,
    roughness: 0.78,
  });

  const causeway = new THREE.MeshStandardMaterial({
    color: isDark ? 0x181d27 : 0x8b95a6,
    metalness: 0.22,
    roughness: 0.62,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const causewayCurb = new THREE.MeshStandardMaterial({
    color: isDark ? 0x3e4758 : 0xb8c1cf,
    metalness: 0.75,
    roughness: 0.36,
  });

  const causewayRail = new THREE.MeshStandardMaterial({
    color: isDark ? 0x4b6388 : 0x5c7296,
    metalness: 0.4,
    roughness: 0.34,
    emissive: isDark ? 0x16294a : 0x1a325c,
    emissiveIntensity: isDark ? 0.28 : 0.08,
  });

  const contactShadow = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    opacity: isDark ? 0.76 : 0.34,
  });

  const hitProxy = new THREE.MeshBasicMaterial({ visible: false });

  const disposables: Array<{ dispose: () => void }> = [
    basaltMatte,
    obsidian,
    obsidianMirror,
    titanium,
    graphite,
    brushedAluminum,
    smokedGlass,
    coveWhite,
    cobaltSlit,
    cobaltSoft,
    emeraldVault,
    horizonMass,
    ground,
    causeway,
    causewayCurb,
    causewayRail,
    contactShadow,
    skyMaterial,
    hitProxy,
    darkPlaza.map,
    darkPlaza.roughnessMap,
    lightPlaza.map,
    lightPlaza.roughnessMap,
    brushedMap,
    concreteBump,
    shadowTex,
  ];

  const applyTheme = (nextTheme: 'dark' | 'light') => {
    const dark = nextTheme === 'dark';
    basaltMatte.color.setHex(dark ? 0x161a22 : 0x5c6472);
    obsidian.color.setHex(dark ? 0x11151d : 0x3b4352);
    obsidianMirror.color.setHex(dark ? 0x0b0e14 : 0x2a3240);
    titanium.color.setHex(dark ? 0x242b38 : 0x586478);
    graphite.color.setHex(dark ? 0x343d4d : 0x768296);
    brushedAluminum.color.setHex(dark ? 0xbec6d4 : 0xd5dbe4);
    smokedGlass.color.setHex(dark ? 0x141d2b : 0x546884);
    smokedGlass.opacity = dark ? 0.62 : 0.48;
    coveWhite.emissiveIntensity = dark ? 1.15 : 0.35;
    cobaltSlit.color.setHex(dark ? 0x6ea4ff : 0x2054bf);
    cobaltSlit.emissive.setHex(dark ? 0x3b78f0 : 0x1d4ab0);
    cobaltSlit.emissiveIntensity = dark ? 1.45 : 0.45;
    cobaltSoft.color.setHex(dark ? 0x3f659c : 0x4b74b8);
    cobaltSoft.emissiveIntensity = dark ? 0.48 : 0.12;
    emeraldVault.color.setHex(dark ? 0x4e9b7a : 0x2a6e51);
    emeraldVault.emissiveIntensity = dark ? 0.52 : 0.15;
    horizonMass.color.setHex(dark ? 0x162030 : 0xb3bece);
    ground.map = dark ? darkPlaza.map : lightPlaza.map;
    ground.roughnessMap = dark ? darkPlaza.roughnessMap : lightPlaza.roughnessMap;
    ground.needsUpdate = true;
    causeway.color.setHex(dark ? 0x181d27 : 0x8b95a6);
    causewayCurb.color.setHex(dark ? 0x3e4758 : 0xb8c1cf);
    causewayRail.color.setHex(dark ? 0x4b6388 : 0x5c7296);
    causewayRail.emissiveIntensity = dark ? 0.28 : 0.08;
    contactShadow.opacity = dark ? 0.76 : 0.34;
    skyMaterial.uniforms.uZenith.value.setHex(dark ? 0x080f1c : 0xb2c3dc);
    skyMaterial.uniforms.uMid.value.setHex(dark ? 0x132035 : 0xd6e0ed);
    skyMaterial.uniforms.uHorizon.value.setHex(dark ? 0x263854 : 0xedf2f7);
    skyMaterial.uniforms.uGlow.value.setHex(dark ? 0x456ba3 : 0xffffff);
  };

  return {
    basaltMatte,
    obsidian,
    obsidianMirror,
    titanium,
    graphite,
    brushedAluminum,
    smokedGlass,
    coveWhite,
    cobaltSlit,
    cobaltSoft,
    emeraldVault,
    horizonMass,
    ground,
    causeway,
    causewayCurb,
    causewayRail,
    contactShadow,
    skyMaterial,
    hitProxy,
    disposables,
    applyTheme,
  };
}
