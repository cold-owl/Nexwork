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
