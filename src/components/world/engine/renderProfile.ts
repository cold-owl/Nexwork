import type * as THREE from 'three';

export interface RendererMetricsSnapshot {
  drawCalls: number;
  triangles: number;
  points: number;
  lines: number;
  geometries: number;
  textures: number;
  programs: number;
  pixelRatio: number;
}

/**
 * Computes clamped adaptive pixel ratio respecting software WebGL, tier cap,
 * and user resolution scale preference.
 */
export function computeAdaptivePixelRatio(input: {
  isSoftwareGl: boolean;
  maxPixelRatio: number;
  resolutionScale: number;
  devicePixelRatio?: number;
}): number {
  if (input.isSoftwareGl) return 1;
  const nativeDpr = input.devicePixelRatio ?? (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
  const raw = Math.min(nativeDpr, input.maxPixelRatio) * input.resolutionScale;
  return Math.max(0.5, Math.min(2.0, raw));
}

export type WorldGraphicsQualityProfile =
  | 'ultra'
  | 'high'
  | 'balanced'
  | 'performance'
  | 'mobile';

/**
 * Detail-map memory budget for optional architectural PBR trims.
 * Software GL/mobile allocate no PBR textures; mid tiers use compact 128px maps;
 * High/Ultra use 256px maps. Core architecture remains illustrated/toon.
 */
export function resolveArchitecturalPbrTextureSize(input: {
  qualityProfileId: WorldGraphicsQualityProfile;
  isSoftwareGl: boolean;
}): 0 | 128 | 256 {
  if (input.isSoftwareGl || input.qualityProfileId === 'mobile') return 0;
  if (input.qualityProfileId === 'high' || input.qualityProfileId === 'ultra') return 256;
  return 128;
}

export type ArchitecturalGlassTier = 'standard' | 'physical' | 'ultra';

export type RenderTierPath =
  | 'software'
  | 'mobile'
  | 'performance'
  | 'balanced'
  | 'high'
  | 'ultra';

/** Canonical active rendering pipeline path factoring hardware GL vs software WebGL. */
export function resolveRenderTierPath(input: {
  qualityProfileId: WorldGraphicsQualityProfile;
  isSoftwareGl: boolean;
}): RenderTierPath {
  if (input.isSoftwareGl) return 'software';
  return input.qualityProfileId;
}

/**
 * Selects progressive MeshPhysicalMaterial glazing features per rendering tier.
 * Software WebGL/mobile/performance stay on lightweight clearcoated alpha glass;
 * balanced/high enable reflective iridescent clearcoat with zero extra scene pass;
 * ultra enables selective transmission and volumetric thickness on hero facades.
 */
export function resolveArchitecturalGlassTier(input: {
  qualityProfileId: WorldGraphicsQualityProfile;
  isSoftwareGl: boolean;
}): ArchitecturalGlassTier {
  if (input.isSoftwareGl || input.qualityProfileId === 'mobile' || input.qualityProfileId === 'performance') {
    return 'standard';
  }
  if (input.qualityProfileId === 'ultra') {
    return 'ultra';
  }
  return 'physical';
}

/** Directional shadow frustum half-extent tuned per quality tier. */
export function resolveShadowExtentForTier(input: {
  qualityProfileId: WorldGraphicsQualityProfile;
  isSoftwareGl: boolean;
}): number {
  if (input.isSoftwareGl || input.qualityProfileId === 'mobile') return 0;
  if (input.qualityProfileId === 'ultra') return 96;
  if (input.qualityProfileId === 'high') return 84;
  if (input.qualityProfileId === 'balanced') return 68;
  return 52;
}

/**
 * Snaps a moving directional shadow frustum center to discrete shadow-map texels
 * so shadows stay anchored across all 9 districts without shimmering on motion.
 */
export function computeSnappedShadowCenter(input: {
  targetX: number;
  targetZ: number;
  shadowExtent: number;
  shadowMapSize: number;
}): { x: number; z: number } {
  const safeExtent = Math.max(1, input.shadowExtent);
  const safeSize = Math.max(1, input.shadowMapSize);
  const worldUnitsPerTexel = (safeExtent * 2) / safeSize;
  const x = Math.round(input.targetX / worldUnitsPerTexel) * worldUnitsPerTexel;
  const z = Math.round(input.targetZ / worldUnitsPerTexel) * worldUnitsPerTexel;
  return { x, z };
}

/**
 * Tier-aware shadow-map refresh interval in rendered frames while dynamic objects move.
 * Returns 0 when shadows are disabled on software/mobile tiers.
 */
export function resolveShadowUpdateInterval(tierPath: RenderTierPath): number {
  if (tierPath === 'software' || tierPath === 'mobile') return 0;
  if (tierPath === 'ultra') return 1;
  if (tierPath === 'high') return 2;
  if (tierPath === 'balanced') return 3;
  return 4;
}

/**
 * Decides whether the directional shadow map should redraw this rendered frame.
 * Forced updates (frustum shift, lighting/quality change, context restore) always run immediately;
 * static idle scenes skip redraws entirely.
 */
export function shouldUpdateShadowMap(input: {
  shadowsEnabled: boolean;
  tierPath: RenderTierPath;
  force: boolean;
  hasDynamicShadowMotion: boolean;
  framesSinceLastUpdate: number;
}): boolean {
  if (!input.shadowsEnabled) return false;
  if (input.force) return true;
  if (!input.hasDynamicShadowMotion) return false;
  const interval = resolveShadowUpdateInterval(input.tierPath);
  if (interval <= 0) return false;
  return input.framesSinceLastUpdate >= interval;
}

export interface WorldGraphicsPreset {
  toneMapping: 'aces-filmic' | 'none';
  toneMappingExposure: number;
  shadowFilter: 'pcf-soft' | 'pcf';
  environmentIntensity: number;
  /** Multiplicative finishing scale applied on top of Day/Evening/Night preset exposure. */
  exposureScale: number;
  /** Multiplicative reflection scale applied on top of Day/Evening/Night preset environmentIntensity. */
  environmentIntensityScale: number;
  /** Anisotropy cap used by procedural PBR textures on this tier. */
  maxAnisotropyCap: number;
}

/**
 * Tier-aware finishing pass for the futuristic PBR World.
 * Preserves ACES Filmic highlight compression and environment reflections across
 * all hardware tiers while scaling shadow filtering, anisotropy, and glass complexity.
 */
export function resolveWorldGraphicsPreset(input: {
  qualityProfileId: WorldGraphicsQualityProfile;
  isSoftwareGl: boolean;
}): WorldGraphicsPreset {
  if (input.isSoftwareGl || input.qualityProfileId === 'performance' || input.qualityProfileId === 'mobile') {
    return {
      toneMapping: 'aces-filmic',
      toneMappingExposure: 1.04,
      shadowFilter: 'pcf',
      environmentIntensity: 0.72,
      exposureScale: 0.98,
      environmentIntensityScale: 0.88,
      maxAnisotropyCap: input.isSoftwareGl ? 1 : input.qualityProfileId === 'mobile' ? 2 : 4,
    };
  }

  if (input.qualityProfileId === 'ultra') {
    return {
      toneMapping: 'aces-filmic',
      toneMappingExposure: 1.08,
      shadowFilter: 'pcf-soft',
      environmentIntensity: 0.92,
      exposureScale: 1.03,
      environmentIntensityScale: 1.08,
      maxAnisotropyCap: 8,
    };
  }

  if (input.qualityProfileId === 'high') {
    return {
      toneMapping: 'aces-filmic',
      toneMappingExposure: 1.06,
      shadowFilter: 'pcf-soft',
      environmentIntensity: 0.85,
      exposureScale: 1.01,
      environmentIntensityScale: 1.0,
      maxAnisotropyCap: 8,
    };
  }

  return {
    toneMapping: 'aces-filmic',
    toneMappingExposure: 1.05,
    shadowFilter: 'pcf',
    environmentIntensity: 0.8,
    exposureScale: 1.0,
    environmentIntensityScale: 0.94,
    maxAnisotropyCap: 4,
  };
}

export interface WorldShadowFilterConfig {
  /** Always 'pcf' because Three.js r187 removed PCFSoftShadowMap (now unified into PCFShadowMap). */
  shadowMapType: 'pcf';
  /** PCF softness radius distinguishing high/ultra soft shadows from crisp balanced/performance shadows. */
  shadowRadius: number;
}

/**
 * Maps graphics-preset shadow intent onto valid Three.js r187+ shadow settings.
 * Using PCFShadowMap with tuned shadow.radius prevents both the removed
 * PCFSoftShadowMap warning and the sampler2D/sampler2DShadow mismatch GL error.
 */
export function resolveShadowFilterConfig(
  shadowFilter: WorldGraphicsPreset['shadowFilter'],
): WorldShadowFilterConfig {
  return {
    shadowMapType: 'pcf',
    shadowRadius: shadowFilter === 'pcf-soft' ? 2.2 : 1.0,
  };
}

/**
 * Reads lightweight GPU/scene telemetry directly from Three.js WebGLRenderer.info
 * without triggering any allocations or readbacks.
 */
export function collectRendererMetrics(renderer: THREE.WebGLRenderer): RendererMetricsSnapshot {
  const { render, memory, programs } = renderer.info;
  return {
    drawCalls: render.calls,
    triangles: render.triangles,
    points: render.points,
    lines: render.lines,
    geometries: memory.geometries,
    textures: memory.textures,
    programs: programs?.length ?? 0,
    pixelRatio: renderer.getPixelRatio(),
  };
}

/**
 * Lightweight EWMA frame-time sampler with zero heap churn inside rAF.
 */
export class FrameTimeSampler {
  private ewmaMs = 16.6;
  private sampleCount = 0;

  record(durationMs: number): number {
    const clamped = Math.max(0, Math.min(250, durationMs));
    this.sampleCount += 1;
    const alpha = this.sampleCount < 10 ? 0.25 : 0.08;
    this.ewmaMs = this.ewmaMs * (1 - alpha) + clamped * alpha;
    return this.ewmaMs;
  }

  get averageMs(): number {
    return this.ewmaMs;
  }

  get count(): number {
    return this.sampleCount;
  }

  reset(): void {
    this.ewmaMs = 16.6;
    this.sampleCount = 0;
  }
}

export interface AdaptiveResolutionInput {
  currentScale: number;
  avgFrameMs: number;
  consecutiveSlowFrames: number;
  consecutiveFastFrames: number;
  minScale?: number;
  maxScale?: number;
  cooldownFramesRemaining?: number;
  transitionActive?: boolean;
}

export interface AdaptiveResolutionResult {
  nextScale: number;
  resetCounters: boolean;
  cooldownFrames?: number;
}

/**
 * Steps internal rendering resolution gently downward under sustained slow frames
 * before forcing a coarser quality profile, and restores sharpness once headroom returns.
 * Respects cooldown/residence time and freezes non-critical steps during active transitions.
 */
export function computeGovernorResolutionScale(
  input: AdaptiveResolutionInput,
): AdaptiveResolutionResult {
  const minScale = input.minScale ?? 0.7;
  const maxScale = input.maxScale ?? 1.0;
  const current = Math.max(minScale, Math.min(maxScale, input.currentScale));
  const cooldown = input.cooldownFramesRemaining ?? 0;

  if (cooldown > 0) {
    return { nextScale: current, resetCounters: false };
  }

  // Freeze non-critical resolution shifts during portal or camera transitions.
  const isCriticalSlowdown = input.avgFrameMs > 45 && input.consecutiveSlowFrames >= 30;
  if (input.transitionActive && !isCriticalSlowdown) {
    return { nextScale: current, resetCounters: false };
  }

  if (input.consecutiveSlowFrames >= 18 && input.avgFrameMs > 28 && current > minScale) {
    const stepped = Math.max(minScale, Math.round((current - 0.1) * 100) / 100);
    return { nextScale: stepped, resetCounters: true, cooldownFrames: 24 };
  }

  if (input.consecutiveFastFrames >= 45 && input.avgFrameMs < 12.5 && current < maxScale) {
    const stepped = Math.min(maxScale, Math.round((current + 0.05) * 100) / 100);
    return { nextScale: stepped, resetCounters: true, cooldownFrames: 45 };
  }

  return { nextScale: current, resetCounters: false };
}

/**
 * Estimates actual GPU memory bytes for a Texture, accounting for mipmap chains
 * when `generateMipmaps` is enabled.
 */
export function estimateTextureBytes(texture: {
  image?: unknown;
  generateMipmaps?: boolean;
} | null | undefined, fallbackWidth = 512, fallbackHeight = 128): number {
  if (!texture) return 0;
  const img = texture.image as { width?: number; height?: number } | undefined;
  const w = Math.max(1, img?.width ?? fallbackWidth);
  const h = Math.max(1, img?.height ?? fallbackHeight);
  const baseBytes = w * h * 4;
  return texture.generateMipmaps === false ? baseBytes : Math.ceil((baseBytes * 4) / 3);
}

/**
 * Estimates actual BufferAttribute + index array bytes for a BufferGeometry.
 */
export function estimateGeometryBytes(geometry: {
  attributes?: Record<string, { array?: { byteLength?: number } }>;
  index?: { array?: { byteLength?: number } } | null;
} | null | undefined): number {
  if (!geometry) return 0;
  let bytes = 0;
  if (geometry.attributes) {
    for (const attr of Object.values(geometry.attributes)) {
      bytes += attr?.array?.byteLength ?? 0;
    }
  }
  if (geometry.index?.array?.byteLength) {
    bytes += geometry.index.array.byteLength;
  }
  return bytes;
}

