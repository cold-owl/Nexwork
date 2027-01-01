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

/**
 * Selects progressive MeshPhysicalMaterial glazing features per rendering tier.
 * Software WebGL/mobile/performance stay on lightweight clearcoated alpha glass;
 * balanced enables reflective/iridescent clearcoat; high/ultra enable selective
 * transmission and volumetric thickness on hero layered glass facades.
 */
export function resolveArchitecturalGlassTier(input: {
  qualityProfileId: WorldGraphicsQualityProfile;
  isSoftwareGl: boolean;
}): ArchitecturalGlassTier {
  if (input.isSoftwareGl || input.qualityProfileId === 'mobile' || input.qualityProfileId === 'performance') {
    return 'standard';
  }
  if (input.qualityProfileId === 'high' || input.qualityProfileId === 'ultra') {
    return 'ultra';
  }
  return 'physical';
}

export interface WorldGraphicsPreset {
  toneMapping: 'aces-filmic' | 'none';
  toneMappingExposure: number;
  shadowFilter: 'pcf-soft' | 'pcf';
  environmentIntensity: number;
}

/**
 * Tier-aware finishing pass for the illustrated World.
 * Filmic highlight compression and softer PCF shadows are reserved for capable
 * hardware; software GL and low tiers keep the inexpensive untone-mapped path.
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
    };
  }

  if (input.qualityProfileId === 'ultra') {
    return {
      toneMapping: 'aces-filmic',
      toneMappingExposure: 1.08,
      shadowFilter: 'pcf-soft',
      environmentIntensity: 0.92,
    };
  }

  if (input.qualityProfileId === 'high') {
    return {
      toneMapping: 'aces-filmic',
      toneMappingExposure: 1.06,
      shadowFilter: 'pcf-soft',
      environmentIntensity: 0.85,
    };
  }

  return {
    toneMapping: 'aces-filmic',
    toneMappingExposure: 1.05,
    shadowFilter: 'pcf',
    environmentIntensity: 0.8,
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
}

export interface AdaptiveResolutionResult {
  nextScale: number;
  resetCounters: boolean;
}

/**
 * Steps internal rendering resolution gently downward under sustained slow frames
 * before forcing a coarser quality profile, and restores sharpness once headroom returns.
 */
export function computeGovernorResolutionScale(
  input: AdaptiveResolutionInput,
): AdaptiveResolutionResult {
  const minScale = input.minScale ?? 0.7;
  const maxScale = input.maxScale ?? 1.0;
  const current = Math.max(minScale, Math.min(maxScale, input.currentScale));

  if (input.consecutiveSlowFrames >= 18 && input.avgFrameMs > 28 && current > minScale) {
    const stepped = Math.max(minScale, Math.round((current - 0.1) * 100) / 100);
    return { nextScale: stepped, resetCounters: true };
  }

  if (input.consecutiveFastFrames >= 45 && input.avgFrameMs < 12.5 && current < maxScale) {
    const stepped = Math.min(maxScale, Math.round((current + 0.05) * 100) / 100);
    return { nextScale: stepped, resetCounters: true };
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

