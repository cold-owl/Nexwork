/**
 * Adaptive 3D rendering capability detection, tier selection, and
 * frame-budget governance for Draftwork's spatial environments.
 *
 * Pure module — zero Three.js or DOM hard dependencies so it can be
 * deterministically unit-tested via `node:test` / `tsx --test`.
 */

export type QualityTier = 'full' | 'balanced' | 'lite';
export type QualityPreference = 'auto' | QualityTier;

export type SpatialSceneKind =
  | 'dashboard'
  | 'projects'
  | 'discover'
  | 'community'
  | 'profile'
  | 'wallet'
  | 'gaming'
  | 'nysor'
  | 'settings';

export interface SpatialSceneData {
  /** Generic numeric counts derived from real application records */
  primaryCount?: number;
  secondaryCount?: number;
  tertiaryCount?: number;
  /** Normalized progress ratio 0..1 */
  progress?: number;
  /** Deterministic seed string (e.g. username, project slug) */
  seed?: string;
  /** Maturity or rank stage index (0..5) */
  stage?: number;
  /** Category or active filter label */
  activeLabel?: string;
  /** Optional node list for spatial graph / discover / community */
  nodes?: Array<{
    id: string;
    label: string;
    group?: string;
    weight?: number;
    highlighted?: boolean;
  }>;
  /** Economy pillar separation data for /wallet (strictly separated, never mixed) */
  economy?: {
    dpBalance: number;
    prScore: number;
    gamingXp: number;
    nysorXp: number;
    commerceOrderCount: number;
  };
  /** Optional tier preview for /settings calibration sculpture */
  previewTier?: QualityTier;
  /** Active interactive focus target (e.g. wallet plane, dashboard tab, project node) */
  focusTarget?: string;
  /** Selected index inside spatial node array (e.g. discover project node highlight) */
  selectedIndex?: number;
}

export interface HardwareCapabilities {
  webgl2Supported: boolean;
  webglSupported: boolean;
  webgpuSupported: boolean;
  isSoftwareGl: boolean;
  rendererName: string;
  deviceMemoryGb: number | null;
  hardwareConcurrency: number | null;
  maxTextureSize: number | null;
  reducedMotion: boolean;
  saveData: boolean;
  coarsePointer: boolean;
}

export interface TierRenderConfig {
  tier: QualityTier;
  label: string;
  description: string;
  useWebGL: boolean;
  maxPixelRatio: number;
  antialias: boolean;
  shadows: boolean;
  geometryDetail: 'high' | 'medium' | 'low';
  radialSegments: number;
  particleFactor: number;
  instanceFactor: number;
  targetFrameBudgetMs: number;
  idleAnimation: boolean;
  pointerParallax: boolean;
  enableEnvMap: boolean;
}

export const SPATIAL_PREF_STORAGE_KEY = 'draftwork_spatial_quality';

export const TIER_CONFIGS: Record<QualityTier, TierRenderConfig> = {
  full: {
    tier: 'full',
    label: 'Full',
    description: 'High-detail architectural geometry, metallic reflections, shadows, and responsive camera depth.',
    useWebGL: true,
    maxPixelRatio: 2,
    antialias: true,
    shadows: true,
    geometryDetail: 'high',
    radialSegments: 72,
    particleFactor: 1,
    instanceFactor: 1,
    targetFrameBudgetMs: 22,
    idleAnimation: true,
    pointerParallax: true,
    enableEnvMap: true,
  },
  balanced: {
    tier: 'balanced',
    label: 'Balanced',
    description: 'Optimized geometry, capped resolution, reduced particles, and touch-safe framing for mobile hardware.',
    useWebGL: true,
    maxPixelRatio: 1.5,
    antialias: true,
    shadows: false,
    geometryDetail: 'medium',
    radialSegments: 40,
    particleFactor: 0.45,
    instanceFactor: 0.65,
    targetFrameBudgetMs: 32,
    idleAnimation: true,
    pointerParallax: false,
    enableEnvMap: true,
  },
  lite: {
    tier: 'lite',
    label: 'Lite',
    description: 'Zero-GPU architectural depth using CSS lighting, baked metallic SVG geometry, and lightweight motion.',
    useWebGL: false,
    maxPixelRatio: 1,
    antialias: false,
    shadows: false,
    geometryDetail: 'low',
    radialSegments: 0,
    particleFactor: 0,
    instanceFactor: 0,
    targetFrameBudgetMs: 16,
    idleAnimation: false,
    pointerParallax: false,
    enableEnvMap: false,
  },
};

export function isSoftwareRendererString(rendererString: string): boolean {
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render|Subzero/i.test(rendererString);
}

/**
 * Determine the optimal quality tier from actual hardware capabilities.
 * Never uses screen width or user-agent sniffing as the primary gate.
 */
export function detectQualityTier(caps: HardwareCapabilities): QualityTier {
  // Cannot run WebGL at all or user explicitly requested reduced data
  if (!caps.webgl2Supported && !caps.webglSupported) {
    return 'lite';
  }
  if (caps.saveData) {
    return 'lite';
  }
  // Reduced motion disables continuous 3D motion — keep Lite static depth on very low specs,
  // or Balanced (demand-rendered static WebGL) when capable GPU exists.
  if (caps.deviceMemoryGb !== null && caps.deviceMemoryGb <= 2) {
    return 'lite';
  }
  if (caps.hardwareConcurrency !== null && caps.hardwareConcurrency <= 2) {
    return 'lite';
  }
  if (caps.maxTextureSize !== null && caps.maxTextureSize < 4096) {
    return 'lite';
  }

  // Software WebGL renders on CPU — keep Balanced (no shadows/heavy passes) so scenes
  // remain identical in composition without stalling the main thread.
  if (caps.isSoftwareGl) {
    return 'balanced';
  }

  // Mid-range mobile / tablet hardware heuristics based purely on device capability signals
  const lowMemory = caps.deviceMemoryGb !== null && caps.deviceMemoryGb <= 4;
  const lowCores = caps.hardwareConcurrency !== null && caps.hardwareConcurrency <= 4;
  const modestGpu = caps.maxTextureSize !== null && caps.maxTextureSize < 8192;

  if (lowMemory || lowCores || modestGpu || (caps.coarsePointer && caps.deviceMemoryGb !== null && caps.deviceMemoryGb <= 6)) {
    return 'balanced';
  }

  return 'full';
}

/**
 * Resolve final effective tier respecting explicit user override, hard WebGL
 * availability, and thermal/frame-time step-down pressure.
 */
export function resolveEffectiveTier(params: {
  preference: QualityPreference;
  detectedTier: QualityTier;
  webglSupported: boolean;
  thermalStepDown: number; // 0 = none, 1 = step down one tier, 2 = lite
}): QualityTier {
  if (!params.webglSupported) {
    return 'lite';
  }
  const base: QualityTier = params.preference === 'auto' ? params.detectedTier : params.preference;
  // User explicitly forcing 'lite' always wins
  if (base === 'lite') return 'lite';

  if (params.thermalStepDown >= 2) return 'lite';
  if (params.thermalStepDown === 1) {
    return base === 'full' ? 'balanced' : 'lite';
  }
  return base;
}

export function getTierConfig(tier: QualityTier, options?: { isSoftwareGl?: boolean; reducedMotion?: boolean }): TierRenderConfig {
  const base = TIER_CONFIGS[tier];
  const isSoftwareGl = Boolean(options?.isSoftwareGl);
  const reducedMotion = Boolean(options?.reducedMotion);
  return {
    ...base,
    maxPixelRatio: isSoftwareGl ? 1 : base.maxPixelRatio,
    antialias: isSoftwareGl ? false : base.antialias,
    shadows: isSoftwareGl ? false : base.shadows,
    idleAnimation: reducedMotion ? false : base.idleAnimation,
    pointerParallax: reducedMotion ? false : base.pointerParallax,
  };
}

/**
 * Deterministic PRNG (Mulberry32 / Park-Miller) seeded from an integer or string
 * so every user profile, project, and arena gets a consistent unique architectural form.
 */
export function hashSeed(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) || 1337;
}

export function createSeededRng(seed: number | string): () => number {
  let s = (typeof seed === 'string' ? hashSeed(seed) : seed) % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/**
 * Thermal / frame-time pressure monitor with hysteresis so brief GC spikes never
 * flicker quality down, while sustained slow frames step down smoothly.
 */
export interface FrameBudgetState {
  emaMs: number;
  slowStreak: number;
  stepDown: number;
  samples: number;
}

export function createFrameBudgetState(): FrameBudgetState {
  return { emaMs: 16.7, slowStreak: 0, stepDown: 0, samples: 0 };
}

export function updateFrameBudget(
  state: FrameBudgetState,
  frameMs: number,
  targetBudgetMs: number,
): FrameBudgetState {
  // Ignore extreme background-tab pauses or initial shader compile spike
  if (!Number.isFinite(frameMs) || frameMs <= 0 || frameMs > 500) {
    return state;
  }
  const samples = state.samples + 1;
  const alpha = samples < 10 ? 0.25 : 0.12;
  const emaMs = state.emaMs * (1 - alpha) + frameMs * alpha;

  const isOverBudget = emaMs > targetBudgetMs * 1.85;
  const slowStreak = isOverBudget ? state.slowStreak + 1 : Math.max(0, state.slowStreak - 1);

  let stepDown = state.stepDown;
  if (samples >= 24 && slowStreak >= 18 && stepDown < 2) {
    stepDown += 1;
    return { emaMs, slowStreak: 0, stepDown, samples };
  }
  return { emaMs, slowStreak, stepDown, samples };
}

export function parseSavedQualityPreference(raw: string | null | undefined): QualityPreference {
  if (raw === 'full' || raw === 'balanced' || raw === 'lite' || raw === 'auto') {
    return raw;
  }
  return 'auto';
}

/**
 * Probe actual browser WebGL/WebGPU hardware capabilities safely and release
 * the temporary probe context immediately so we never consume mobile WebGL slots.
 */
export function probeBrowserCapabilities(): HardwareCapabilities {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return {
      webgl2Supported: false,
      webglSupported: false,
      webgpuSupported: false,
      isSoftwareGl: true,
      rendererName: 'server',
      deviceMemoryGb: null,
      hardwareConcurrency: null,
      maxTextureSize: null,
      reducedMotion: false,
      saveData: false,
      coarsePointer: false,
    };
  }

  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { saveData?: boolean };
    gpu?: unknown;
  };

  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const coarsePointer = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const saveData = Boolean(nav.connection?.saveData);
  const webgpuSupported = typeof nav.gpu !== 'undefined' && nav.gpu !== null;
  const deviceMemoryGb = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null;
  const hardwareConcurrency = typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : null;

  let webgl2Supported = false;
  let webglSupported = false;
  let rendererName = 'Unavailable';
  let maxTextureSize: number | null = null;
  let isSoftwareGl = true;

  try {
    const canvas = document.createElement('canvas');
    const gl2 = canvas.getContext('webgl2', { powerPreference: 'default', failIfMajorPerformanceCaveat: false });
    const gl = gl2 ?? canvas.getContext('webgl', { powerPreference: 'default' });
    if (gl) {
      webgl2Supported = Boolean(gl2);
      webglSupported = true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      rendererName = String(gl.getParameter(param) || 'WebGL Renderer');
      const tex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
      maxTextureSize = typeof tex === 'number' ? tex : null;
      isSoftwareGl = isSoftwareRendererString(rendererName);
      // Immediately release probe context to protect mobile WebGL context limits
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    webgl2Supported = false;
    webglSupported = false;
    isSoftwareGl = true;
  }

  return {
    webgl2Supported,
    webglSupported,
    webgpuSupported,
    isSoftwareGl,
    rendererName,
    deviceMemoryGb,
    hardwareConcurrency,
    maxTextureSize,
    reducedMotion,
    saveData,
    coarsePointer,
  };
}

/**
 * Normalize a scene's economy plane ratios for the dimensional Wallet vault
 * while preserving strict non-convertible separation across all pillars.
 */
export function computeWalletPlaneMetrics(economy: SpatialSceneData['economy']): {
  dpRatio: number;
  prRatio: number;
  gamingRatio: number;
  nysorRatio: number;
  hasCommerce: boolean;
} {
  if (!economy) {
    return { dpRatio: 0.25, prRatio: 0.25, gamingRatio: 0.2, nysorRatio: 0.2, hasCommerce: false };
  }
  const logNorm = (v: number, scale: number) =>
    v <= 0 ? 0.14 : Math.min(1, 0.18 + (Math.log10(v + 1) / scale) * 0.82);

  return {
    dpRatio: logNorm(economy.dpBalance, 4.2),
    prRatio: logNorm(economy.prScore, 3.6),
    gamingRatio: logNorm(economy.gamingXp, 4.0),
    nysorRatio: logNorm(economy.nysorXp, 3.8),
    hasCommerce: economy.commerceOrderCount > 0,
  };
}
