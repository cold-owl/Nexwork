import * as THREE from 'three';

export interface WorldPalette {
  /** Tactile obsidian & brushed titanium-silver architectural materials */
  obsidianMatte: THREE.MeshStandardMaterial;
  nightVioletMatte: THREE.MeshStandardMaterial;
  deepUltraMatte: THREE.MeshStandardMaterial;
  brushedSilver: THREE.MeshStandardMaterial;
  darkChrome: THREE.MeshPhysicalMaterial;
  /** Controlled selective electric-violet & silver illumination */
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
  poolDisc: THREE.MeshStandardMaterial;
  poolRing: THREE.MeshStandardMaterial;
  monolithFin: THREE.MeshStandardMaterial;
  hitProxy: THREE.MeshBasicMaterial;
  /** Live uniforms updated per-frame for breathing, ripples, cursor lighting & mood transitions */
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

/**
 * Filmic Nocturne Post-Processing ShaderPass (Codrops / ShaderToy inspired).
 * Subtle velocity-driven fluid UV ripple, RGB chromatic aberration during transitions,
 * soft atmospheric vignette, and micro-grain for cinematic non-digital warmth.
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

      // Subtle fluid lens displacement during fast camera flights & scroll inertia
      float waveAmp = uVelocity * 0.0045;
      vec2 waveOffset = vec2(
        sin(vUv.y * 16.0 + uTime * 3.8) * waveAmp,
        cos(vUv.x * 14.0 - uTime * 3.2) * waveAmp * 0.7
      ) * smoothstep(0.05, 0.65, r);

      // Restrained RGB chromatic aberration tied strictly to camera flight velocity + edge radial factor
      float chromaAmt = (0.00045 + uVelocity * 0.0038) * (0.35 + r * 1.45);
      vec2 dir = r > 0.0001 ? centered / r : vec2(0.0);

      vec2 uvR = clamp(vUv + waveOffset + dir * chromaAmt, 0.0, 1.0);
      vec2 uvG = clamp(vUv + waveOffset, 0.0, 1.0);
      vec2 uvB = clamp(vUv + waveOffset - dir * chromaAmt, 0.0, 1.0);

      vec3 col;
      col.r = texture2D(tDiffuse, uvR).r;
      col.g = texture2D(tDiffuse, uvG).g;
      col.b = texture2D(tDiffuse, uvB).b;

      // Delicate film grain so dark void black feels rich rather than flat #000
      float g = (grainHash(vUv * 920.0 + fract(uTime) * 41.0) - 0.5) * mix(0.022, 0.012, uIsLight);
      col += g;

      // Cinematic deep-violet perimeter vignette breathing slightly with scroll progress
      float vigOuter = mix(0.86, 0.94, uIsLight) - uScroll * 0.05;
      float vignette = smoothstep(0.28, vigOuter, r);
      vec3 vigTint = mix(vec3(0.024, 0.012, 0.045), vec3(0.88, 0.85, 0.93), uIsLight);
      col = mix(col, vigTint, vignette * mix(0.46, 0.16, uIsLight));

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

function createNocturneSkyMaterial(isDark: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    toneMapped: false,
    fog: false,
    uniforms: {
      uTime: { value: 1.2 },
      uScroll: { value: 0.0 },
      uZenith: { value: new THREE.Color(isDark ? 0x06040a : 0xdad5e6) },
      uMid: { value: new THREE.Color(isDark ? 0x0c0714 : 0xe9e4f2) },
      uHorizon: { value: new THREE.Color(isDark ? 0x180b29 : 0xf4f1f8) },
      uElectricShadow: { value: new THREE.Color(isDark ? 0x3b1566 : 0x9b7cc7) },
      uNeonViolet: { value: new THREE.Color(isDark ? 0x7629d9 : 0x7c4fd1) },
      uMoodGlow: { value: new THREE.Color(isDark ? 0x7629d9 : 0x7c4fd1) },
      uIsLight: { value: isDark ? 0.0 : 1.0 },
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
      uniform float uIsLight;
      varying vec3 vDir;
      ${GLSL_NOISE_CHUNK}
      void main() {
        float h = clamp(vDir.y, 0.0, 1.0);
        float t = uTime * 0.12 + uScroll * 0.9;

        vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.22, h));
        col = mix(col, uZenith, smoothstep(0.14, 0.62, h));

        // Restrained deep-ultraviolet volumetric wisps drifting across the horizon
        vec2 skyUv = vDir.xz / (h + 0.56);
        float n1 = fbm(skyUv * 1.15 + vec2(t * 0.36, -t * 0.18));
        float n2 = fbm(skyUv * 1.7 + vec2(-t * 0.24, t * 0.30) + 6.7);

        float band = smoothstep(0.0, 0.14, h) * (1.0 - smoothstep(0.14, 0.45, h));
        float wShadow = smoothstep(0.40, 0.88, n1) * band;
        float wViolet = smoothstep(0.54, 0.94, n2) * band;

        // Faint horizon energy behind the far sanctuary, subtly intensified as users scroll
        float azGlow = pow(max(0.0, dot(normalize(vec2(vDir.x, vDir.z) + 1e-4), normalize(vec2(-0.55, -0.83)))), 5.5);
        float wAz = azGlow * (1.0 - smoothstep(0.0, 0.28, h));

        float strength = mix(0.16 + uScroll * 0.06, 0.10, uIsLight);
        col += uElectricShadow * wShadow * strength * 0.72;
        col += uNeonViolet * wViolet * strength * 0.30;
        col += uMoodGlow * (wAz * (0.095 + uScroll * 0.04) + band * mix(0.036, 0.025, uIsLight));

        // Seamless horizon mirror dissolve matching the obsidian basin
        col = mix(uHorizon, col, smoothstep(-0.04, 0.04, vDir.y));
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
      uBaseColor: { value: new THREE.Color(isDark ? 0x08050d : 0xe9e6f0) },
      uMidTone: { value: new THREE.Color(isDark ? 0x120a1f : 0xdcd6e8) },
      uDeepGlow: { value: new THREE.Color(isDark ? 0x26103d : 0xcfc4e3) },
      uAccent: { value: new THREE.Color(isDark ? 0xa855f7 : 0x6d28d9) },
      uHighlight: { value: new THREE.Color(isDark ? 0xc084fc : 0x5b21b6) },
      uMoodGlow: { value: new THREE.Color(isDark ? 0x7629d9 : 0x6d28d9) },
      uHorizonColor: { value: new THREE.Color(isDark ? 0x180b29 : 0xf4f1f8) },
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
        float t = uTime * 0.24 + uScroll * 1.4;

        // Subtle fluid obsidian caustic noise (ShaderToy inspired)
        float w1 = fbm(p * 0.055 + vec2(t * 0.14, -t * 0.09));
        float w2 = fbm(p * 0.105 + vec2(-t * 0.11, t * 0.12) + 5.1);
        float caustic = smoothstep(0.58, 0.92, abs(w1 - w2) * 2.4);

        // Razor-thin architectural radial calibration rings (museum floor precision)
        float r1 = smoothstep(0.11, 0.0, abs(dist - 15.0));
        float r2 = smoothstep(0.13, 0.0, abs(dist - 29.0));
        float r3 = smoothstep(0.15, 0.0, abs(dist - 44.0));
        float rings = (r1 * 0.56 + r2 * 0.42 + r3 * 0.30) * (1.0 - smoothstep(46.0, 62.0, dist));

        // Ultra-fine cross-axis architectural sightlines meeting at the Atrium
        float axisX = smoothstep(0.06, 0.0, abs(p.x)) * (1.0 - smoothstep(10.0, 44.0, abs(p.y)));
        float axisZ = smoothstep(0.06, 0.0, abs(p.y)) * (1.0 - smoothstep(10.0, 44.0, abs(p.x)));
        float axes = max(axisX, axisZ) * 0.24 * smoothstep(6.0, 12.0, dist);

        // View-dependent dark obsidian Fresnel sheen
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - max(0.0, viewDir.y), 2.35);

        vec3 col = mix(uBaseColor, uMidTone, smoothstep(0.32, 0.86, w1) * mix(0.68, 0.42, uIsLight));
        col = mix(col, uDeepGlow, smoothstep(0.42, 0.92, w2) * mix(0.48, 0.26, uIsLight));
        col += uMoodGlow * caustic * mix(0.045, 0.02, uIsLight);

        // Ambient breathing pulse radiating outward from the Atrium nexus
        float ambientWave = sin(dist * 0.46 - uTime * 0.58 - uScroll * 3.0 + w1 * 2.2) * 0.5 + 0.5;
        float ambientMask = smoothstep(6.0, 12.0, dist) * (1.0 - smoothstep(28.0, 62.0, dist));
        col += uMoodGlow * ambientWave * ambientMask * mix(0.052 + uScroll * 0.03, 0.024, uIsLight);

        // ShaderToy-inspired click shockwave ripple across the obsidian basin
        float rd = length(p - uRippleCenter);
        float front = uRippleAge * 21.0;
        float env = exp(-pow(rd - front, 2.0) * 0.14) * exp(-uRippleAge * 1.15) * uRippleStrength;
        float trail = sin((rd - front) * 1.85) * 0.5 + 0.5;
        float shockRing = env * (0.48 + 0.52 * trail);
        col += mix(uAccent, uHighlight, 0.55) * shockRing * mix(0.62, 0.34, uIsLight);

        // Crisp hairline architectural rings & subtle sightlines
        col += mix(uAccent, vec3(0.847, 0.824, 0.886), 0.38) * (rings + axes) * mix(0.38, 0.24, uIsLight);

        // Live cursor-reactive electric-violet light pool across the obsidian mirror
        float cDist = length(p - uCursorWorld.xz);
        float cursorPool = exp(-cDist * cDist * 0.016) * uCursorStrength;
        col += uAccent * cursorPool * mix(0.26, 0.14, uIsLight);

        // Seamless horizon dissolution into the exact live sky horizon color
        float viewDist = length(cameraPosition.xz - p);
        float horizonFade = smoothstep(26.0, 126.0, viewDist);
        col = mix(col, uHorizonColor, clamp(fresnel * 0.44 + horizonFade * 0.90, 0.0, 1.0));

        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

/**
 * Smoked Translucent Obsidian Glass Shader (Codrops + ShaderToy inspired).
 * Organic 3D trigonometric-noise vertex morphing, dual-slope electric-violet Fresnel edges,
 * hover/proximity energy surge, and flight-transition shimmer.
 */
function createSmokedGlassMaterial(
  coreHex: number,
  rimHex: number,
  highlightHex: number,
  opacity: number,
  isDark: boolean,
  breatheAmp = 0.032,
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
      varying float vMorph;
      void main() {
        float t = uTime * 0.72 + uScroll * 2.1;
        // Layered organic 3D surface morphing
        float w1 = sin(position.y * 1.5 + t) * cos(position.x * 1.25 - t * 0.7);
        float w2 = sin(position.z * 1.8 - t * 0.85) * sin(position.y * 2.1 + t * 0.55);
        float morph = (w1 * 0.65 + w2 * 0.35);
        float amp = uBreathe * (1.0 + uTransition * 2.2 + uHoverPulse * 1.15);
        vec3 displaced = position + normal * morph * amp;
        vec4 wp = modelMatrix * vec4(displaced, 1.0);
        vPos = wp.xyz;
        vMorph = morph;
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
      varying float vMorph;
      void main() {
        vec3 N = normalize(gl_FrontFacing ? vNormalW : -vNormalW);
        vec3 V = normalize(vViewDir);
        float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);

        // Dual-slope Fresnel: broad deep-violet shoulder + razor-sharp electric highlight edge
        float fresnelSoft = pow(1.0 - ndotv, 1.95);
        float fresnelSharp = pow(1.0 - ndotv, 4.2);

        // Traveling vertical sheen & morph-driven subtle iridescence
        float band = 0.5 + 0.5 * sin(vPos.y * 0.78 - uTime * 0.44 + ndotv * 3.2 + vMorph * 1.4);
        vec3 rimCol = mix(uRim, uHighlight, clamp(fresnelSharp * 0.92 + band * 0.28 + uTransition * 0.35, 0.0, 1.0));

        // Precision museum overhead key & cool silver back-specular
        vec3 L1 = normalize(vec3(0.45, 0.78, 0.42));
        vec3 H1 = normalize(L1 + V);
        float spec1 = pow(max(0.0, dot(N, H1)), 42.0) * 0.78;

        vec3 L2 = normalize(vec3(-0.62, 0.48, -0.58));
        vec3 H2 = normalize(L2 + V);
        float spec2 = pow(max(0.0, dot(N, H2)), 26.0) * 0.38;

        float boost = 1.0 + uHoverPulse * 0.28 + uTransition * 0.22;
        vec3 col = mix(uCore, rimCol, fresnelSoft * 0.90 + 0.07) * boost;
        col += mix(uHighlight, vec3(0.847, 0.824, 0.886), 0.5) * spec1 * mix(1.0, 0.55, uIsLight);
        col += uRim * spec2 * mix(0.92, 0.45, uIsLight);

        float alpha = clamp(uOpacity * (0.34 + fresnelSoft * 0.94 + uHoverPulse * 0.08), 0.14, 0.96);
        gl_FragColor = vec4(col, alpha);
        #include <colorspace_fragment>
      }
    `,
  });
}

/** Luminous silk-thin electric violet passage ribbons linking connected destinations */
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
      uniform float uTime;
      uniform vec3 uColor;
      uniform vec3 uHighlight;
      uniform float uActive;
      varying vec2 vUv;
      void main() {
        float pulse = pow(0.5 + 0.5 * sin(vUv.x * 12.566 - uTime * 1.55), 7.0);
        float ends = smoothstep(0.0, 0.12, vUv.x) * (1.0 - smoothstep(0.88, 1.0, vUv.x));
        vec3 col = mix(uColor, uHighlight, pulse * mix(0.22, 0.66, uActive));
        float alpha = ends * mix(0.15 + pulse * 0.18, 0.56 + pulse * 0.36, uActive);
        gl_FragColor = vec4(col, alpha);
        #include <colorspace_fragment>
      }
    `,
  });
}

/** Subtle micro-grain roughness map giving obsidian & brushed metal real tactile depth */
function createMicroGrainTexture(): THREE.CanvasTexture {
  const size = 256;
  let a = 918273;
  const rng = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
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
  _maxAnisotropy: number,
  _isSoftwareGl: boolean,
): WorldPalette {
  const isDark = theme === 'dark';
  const grain = createMicroGrainTexture();

  // Tactile obsidian, night violet, and cool brushed titanium-silver
  const obsidianMatte = new THREE.MeshStandardMaterial({
    color: isDark ? 0x100b16 : 0x3b314a,
    metalness: 0.34,
    roughness: 0.48,
    roughnessMap: grain,
  });

  const nightVioletMatte = new THREE.MeshStandardMaterial({
    color: isDark ? 0x160d25 : 0x524568,
    metalness: 0.28,
    roughness: 0.44,
    roughnessMap: grain,
  });

  const deepUltraMatte = new THREE.MeshStandardMaterial({
    color: isDark ? 0x26103d : 0x6b568a,
    metalness: 0.32,
    roughness: 0.42,
    roughnessMap: grain,
  });

  const brushedSilver = new THREE.MeshStandardMaterial({
    color: isDark ? 0xd8d2e2 : 0xcdc6da,
    metalness: 0.92,
    roughness: 0.24,
    roughnessMap: grain,
  });

  const darkChrome = new THREE.MeshPhysicalMaterial({
    color: isDark ? 0x26183b : 0x9b8bb8,
    metalness: 0.85,
    roughness: 0.16,
    transparent: true,
    opacity: isDark ? 0.56 : 0.48,
    iridescence: 0.72,
    iridescenceIOR: 1.38,
  });

  // Selective precision illumination — zero excessive neon wash or flat white discs
  const silverGlow = new THREE.MeshStandardMaterial({
    color: isDark ? 0xd8d2e2 : 0x4c3f63,
    metalness: 0.84,
    roughness: 0.22,
    emissive: isDark ? 0x6b28d9 : 0x3b2f52,
    emissiveIntensity: isDark ? 0.28 : 0.1,
  });

  const neonVioletGlow = new THREE.MeshStandardMaterial({
    color: isDark ? 0x934ee6 : 0x5b21b6,
    metalness: 0.24,
    roughness: 0.22,
    emissive: isDark ? 0x7629d9 : 0x4c1d95,
    emissiveIntensity: isDark ? 1.05 : 0.3,
  });

  const electricVioletGlow = new THREE.MeshStandardMaterial({
    color: isDark ? 0xb46bfa : 0x6d28d9,
    metalness: 0.2,
    roughness: 0.2,
    emissive: isDark ? 0xa855f7 : 0x5b21b6,
    emissiveIntensity: isDark ? 1.12 : 0.32,
  });

  const highlightVioletGlow = new THREE.MeshStandardMaterial({
    color: isDark ? 0xd3a4ff : 0x7c3aed,
    metalness: 0.18,
    roughness: 0.2,
    emissive: isDark ? 0xc084fc : 0x6d28d9,
    emissiveIntensity: isDark ? 0.92 : 0.28,
  });

  const indigoVioletGlow = new THREE.MeshStandardMaterial({
    color: isDark ? 0xa78bfa : 0x4f46e5,
    metalness: 0.2,
    roughness: 0.22,
    emissive: isDark ? 0x7c3aed : 0x4338ca,
    emissiveIntensity: isDark ? 0.96 : 0.28,
  });

  const poolDisc = new THREE.MeshStandardMaterial({
    color: isDark ? 0x0e0817 : 0xe3deec,
    metalness: 0.44,
    roughness: 0.34,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: isDark ? 0.86 : 0.72,
  });

  const poolRing = new THREE.MeshStandardMaterial({
    color: isDark ? 0x6e548f : 0x826ca3,
    metalness: 0.72,
    roughness: 0.28,
    transparent: true,
    opacity: isDark ? 0.52 : 0.42,
    emissive: isDark ? 0x471a78 : 0x5b21b6,
    emissiveIntensity: isDark ? 0.34 : 0.08,
  });

  const monolithFin = new THREE.MeshStandardMaterial({
    color: isDark ? 0x130b1f : 0xcfc7dd,
    metalness: 0.62,
    roughness: 0.42,
    roughnessMap: grain,
    emissive: isDark ? 0x1f0c36 : 0x000000,
    emissiveIntensity: isDark ? 0.22 : 0.0,
  });

  // Custom Nocturne GLSL shaders
  const skyMaterial = createNocturneSkyMaterial(isDark);
  const liquidFloorMaterial = createObsidianFloorMaterial(isDark);

  const smokedViolet = createSmokedGlassMaterial(
    isDark ? 0x0d0715 : 0xd6cde6,
    isDark ? 0x7629d9 : 0x6d28d9,
    isDark ? 0xc084fc : 0x4c1d95,
    0.84,
    isDark,
    0.036,
  );
  const smokedUltraviolet = createSmokedGlassMaterial(
    isDark ? 0x120820 : 0xdcd3ec,
    isDark ? 0x471a78 : 0x5b21b6,
    isDark ? 0xa855f7 : 0x6d28d9,
    0.82,
    isDark,
    0.032,
  );
  const smokedIndigo = createSmokedGlassMaterial(
    isDark ? 0x0c071b : 0xd3d0ec,
    isDark ? 0x6d28d9 : 0x4338ca,
    isDark ? 0xa78bfa : 0x5b21b6,
    0.82,
    isDark,
    0.038,
  );
  const smokedSilver = createSmokedGlassMaterial(
    isDark ? 0x140e1e : 0xe4e0ec,
    isDark ? 0x937bb8 : 0x65557d,
    isDark ? 0xd8d2e2 : 0x3b314a,
    0.78,
    isDark,
    0.028,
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

  const targetZenith = new THREE.Color(isDark ? 0x06040a : 0xdad5e6);
  const targetHorizon = new THREE.Color(isDark ? 0x180b29 : 0xf4f1f8);
  const targetGlow = new THREE.Color(isDark ? 0x7629d9 : 0x7c4fd1);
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

  const setMood = (zenithHex: number, horizonHex: number, glowHex: number, blend: number) => {
    targetZenith.setHex(zenithHex);
    targetHorizon.setHex(horizonHex);
    targetGlow.setHex(glowHex);
    if (skyMaterial.uniforms.uIsLight.value > 0.5) {
      targetZenith.lerp(new THREE.Color(0xdad5e6), 0.78);
      targetHorizon.lerp(new THREE.Color(0xf4f1f8), 0.82);
      targetGlow.lerp(new THREE.Color(0x6d28d9), 0.4);
    }
    skyMaterial.uniforms.uZenith.value.lerp(targetZenith, blend);
    skyMaterial.uniforms.uHorizon.value.lerp(targetHorizon, blend);
    skyMaterial.uniforms.uMoodGlow.value.lerp(targetGlow, blend);
    liquidFloorMaterial.uniforms.uMoodGlow.value.lerp(targetGlow, blend);
    liquidFloorMaterial.uniforms.uHorizonColor.value.lerp(targetHorizon, blend);
    ribbonActive.uniforms.uColor.value.lerp(targetGlow, blend);
  };

  const applyTheme = (nextTheme: 'dark' | 'light') => {
    const dark = nextTheme === 'dark';
    const lightFlag = dark ? 0.0 : 1.0;

    obsidianMatte.color.setHex(dark ? 0x100b16 : 0x3b314a);
    nightVioletMatte.color.setHex(dark ? 0x160d25 : 0x524568);
    deepUltraMatte.color.setHex(dark ? 0x26103d : 0x6b568a);
    brushedSilver.color.setHex(dark ? 0xd8d2e2 : 0xcdc6da);
    darkChrome.color.setHex(dark ? 0x26183b : 0x9b8bb8);

    silverGlow.color.setHex(dark ? 0xd8d2e2 : 0x4c3f63);
    silverGlow.emissive.setHex(dark ? 0x6b28d9 : 0x3b2f52);
    silverGlow.emissiveIntensity = dark ? 0.28 : 0.1;

    neonVioletGlow.emissiveIntensity = dark ? 1.05 : 0.3;
    electricVioletGlow.emissiveIntensity = dark ? 1.12 : 0.32;
    highlightVioletGlow.emissiveIntensity = dark ? 0.92 : 0.28;
    indigoVioletGlow.emissiveIntensity = dark ? 0.96 : 0.28;

    poolDisc.color.setHex(dark ? 0x0e0817 : 0xe3deec);
    poolDisc.opacity = dark ? 0.86 : 0.72;
    poolRing.color.setHex(dark ? 0x6e548f : 0x826ca3);
    poolRing.emissiveIntensity = dark ? 0.34 : 0.08;
    monolithFin.color.setHex(dark ? 0x130b1f : 0xcfc7dd);
    monolithFin.emissiveIntensity = dark ? 0.22 : 0.0;

    skyMaterial.uniforms.uZenith.value.setHex(dark ? 0x06040a : 0xdad5e6);
    skyMaterial.uniforms.uMid.value.setHex(dark ? 0x0c0714 : 0xe9e4f2);
    skyMaterial.uniforms.uHorizon.value.setHex(dark ? 0x180b29 : 0xf4f1f8);
    skyMaterial.uniforms.uElectricShadow.value.setHex(dark ? 0x3b1566 : 0x9b7cc7);
    skyMaterial.uniforms.uNeonViolet.value.setHex(dark ? 0x7629d9 : 0x7c4fd1);
    skyMaterial.uniforms.uIsLight.value = lightFlag;

    liquidFloorMaterial.uniforms.uBaseColor.value.setHex(dark ? 0x08050d : 0xe9e6f0);
    liquidFloorMaterial.uniforms.uMidTone.value.setHex(dark ? 0x120a1f : 0xdcd6e8);
    liquidFloorMaterial.uniforms.uDeepGlow.value.setHex(dark ? 0x26103d : 0xcfc4e3);
    liquidFloorMaterial.uniforms.uAccent.value.setHex(dark ? 0xa855f7 : 0x6d28d9);
    liquidFloorMaterial.uniforms.uHighlight.value.setHex(dark ? 0xc084fc : 0x5b21b6);
    liquidFloorMaterial.uniforms.uHorizonColor.value.setHex(dark ? 0x180b29 : 0xf4f1f8);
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

  const disposables: Array<{ dispose: () => void }> = [
    grain,
    obsidianMatte,
    nightVioletMatte,
    deepUltraMatte,
    brushedSilver,
    darkChrome,
    silverGlow,
    neonVioletGlow,
    electricVioletGlow,
    highlightVioletGlow,
    indigoVioletGlow,
    poolDisc,
    poolRing,
    monolithFin,
    hitProxy,
    ...shaderMaterials,
  ];

  return {
    obsidianMatte,
    nightVioletMatte,
    deepUltraMatte,
    brushedSilver,
    darkChrome,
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
