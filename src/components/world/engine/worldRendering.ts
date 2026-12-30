/** Manages WebGL2 FenceSync backpressure and frame pacing for software and hardware WebGL contexts. */
export function createGpuFencePacer(params: {
  gl: WebGLRenderingContext | WebGL2RenderingContext;
  isSoftwareGl: boolean;
  isDisposed: () => boolean;
  isContextLost: () => boolean;
}) {
  const { gl, isSoftwareGl, isDisposed, isContextLost } = params;
  const isGl2 =
    typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
  const pendingGpuFences = new Set<WebGLSync>();
  let timerId = 0;
  let rafId = 0;

  const releaseGpuFence = (sync: WebGLSync | null) => {
    if (!sync) return;
    pendingGpuFences.delete(sync);
    try {
      (gl as WebGL2RenderingContext).deleteSync(sync);
    } catch {
      // Context may already be lost; browser owns invalidated GL resources.
    }
  };

  const clearScheduled = () => {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (timerId) {
      window.clearTimeout(timerId);
      timerId = 0;
    }
  };

  const flushAllFences = () => {
    for (const sync of pendingGpuFences) {
      releaseGpuFence(sync);
    }
  };

  const hasPendingTick = () => rafId !== 0 || timerId !== 0;

  const scheduleImmediate = (next: () => void) => {
    if (isDisposed() || isContextLost() || document.hidden) return;
    if (rafId || timerId) return;
    rafId = requestAnimationFrame(next);
  };

  const consumeRafId = () => {
    rafId = 0;
  };

  const afterDraw = (next: () => void, idleDelayMs = 0) => {
    if (isDisposed() || isContextLost()) return;
    if (!isSoftwareGl) {
      if (idleDelayMs > 0) {
        timerId = window.setTimeout(() => {
          timerId = 0;
          if (!isDisposed() && !isContextLost()) rafId = requestAnimationFrame(next);
        }, idleDelayMs);
      } else {
        rafId = requestAnimationFrame(next);
      }
      return;
    }
    if (!isGl2) {
      timerId = window.setTimeout(() => {
        timerId = 0;
        if (!isDisposed() && !isContextLost()) rafId = requestAnimationFrame(next);
      }, 80);
      return;
    }
    const gl2 = gl as WebGL2RenderingContext;
    const sync = gl2.fenceSync(gl2.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (sync) pendingGpuFences.add(sync);
    gl2.flush();
    const poll = () => {
      timerId = 0;
      if (isDisposed() || isContextLost()) {
        releaseGpuFence(sync);
        return;
      }
      if (!sync) {
        timerId = window.setTimeout(() => {
          timerId = 0;
          if (!isDisposed() && !isContextLost()) next();
        }, 60);
        return;
      }
      const status = gl2.getSyncParameter(sync, gl2.SYNC_STATUS);
      if (status === gl2.SIGNALED || status === null) {
        releaseGpuFence(sync);
        timerId = window.setTimeout(() => {
          timerId = 0;
          if (!isDisposed() && !isContextLost()) rafId = requestAnimationFrame(next);
        }, 50);
      } else {
        timerId = window.setTimeout(poll, 16);
      }
    };
    timerId = window.setTimeout(poll, 16);
  };

  return {
    afterDraw,
    clearScheduled,
    flushAllFences,
    hasPendingTick,
    scheduleImmediate,
    consumeRafId,
    releaseGpuFence,
  };
}

export interface WorldLoopSuppressionInput {
  documentHidden: boolean;
  panelOpen: boolean;
  hudHidden: boolean;
  portalBlockingInput: boolean;
  isSanctuary: boolean;
  isHome: boolean;
  workspaceMode: 'explore' | 'destination' | 'focused';
  viewportWidth: number;
  mobileMaxWidth: number;
}

/**
 * Single authoritative predicate controlling whether the World render and
 * simulation loop must completely suspend (no timers, no rAF, no draw calls).
 */
export function shouldSuppressWorldLoop(input: WorldLoopSuppressionInput): boolean {
  if (input.documentHidden) return true;
  if (!input.panelOpen || input.hudHidden) return false;
  if (input.portalBlockingInput) return false;
  if (input.isSanctuary || input.isHome) return false;
  return input.workspaceMode === 'focused' || input.viewportWidth <= input.mobileMaxWidth;
}

export const FIXED_PHYSICS_DT_SEC = 1 / 60;
export const MAX_PHYSICS_ACCUMULATOR_SEC = 0.1;
export const MAX_PHYSICS_SUBSTEPS = 4;

export interface FixedStepResult {
  steps: number;
  fixedDt: number;
  alpha: number;
  droppedSec: number;
}

/**
 * Bounded fixed-timestep simulation accumulator.
 * Decouples simulation rate (60 Hz) from display refresh rate (30/60/120/144 Hz)
 * and prevents spiral-of-death catch-up after hitches or tab switches.
 */
export class FixedStepAccumulator {
  readonly fixedDt: number;
  readonly maxAccumulatorSec: number;
  readonly maxSubsteps: number;
  private accumulatorSec = 0;

  constructor(options?: {
    fixedDt?: number;
    maxAccumulatorSec?: number;
    maxSubsteps?: number;
  }) {
    this.fixedDt = Math.max(1 / 240, options?.fixedDt ?? FIXED_PHYSICS_DT_SEC);
    this.maxAccumulatorSec = Math.max(this.fixedDt, options?.maxAccumulatorSec ?? MAX_PHYSICS_ACCUMULATOR_SEC);
    this.maxSubsteps = Math.max(1, Math.floor(options?.maxSubsteps ?? MAX_PHYSICS_SUBSTEPS));
  }

  advance(rawDtSec: number): FixedStepResult {
    const safeDt = Number.isFinite(rawDtSec) ? Math.max(0, rawDtSec) : 0;
    let droppedSec = 0;
    let nextAcc = this.accumulatorSec + safeDt;
    if (nextAcc > this.maxAccumulatorSec) {
      droppedSec = nextAcc - this.maxAccumulatorSec;
      nextAcc = this.maxAccumulatorSec;
    }

    let steps = 0;
    while (nextAcc + 1e-6 >= this.fixedDt && steps < this.maxSubsteps) {
      nextAcc = Math.max(0, nextAcc - this.fixedDt);
      steps += 1;
    }
    if (steps === this.maxSubsteps && nextAcc > this.fixedDt) {
      droppedSec += nextAcc - this.fixedDt;
      nextAcc = this.fixedDt;
    }

    this.accumulatorSec = nextAcc;
    return {
      steps,
      fixedDt: this.fixedDt,
      alpha: Math.max(0, Math.min(1, nextAcc / this.fixedDt)),
      droppedSec,
    };
  }

  get remainderSec(): number {
    return this.accumulatorSec;
  }

  reset(): void {
    this.accumulatorSec = 0;
  }
}

export interface FramePercentiles {
  count: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
}

/**
 * Fixed-capacity ring buffer for zero-allocation per-frame duration recording.
 * Sorting only happens on demand when `getPercentiles()` is queried.
 */
export class FrameIntervalRingBuffer {
  private readonly samples: Float32Array;
  private readonly scratch: Float32Array;
  private writeIndex = 0;
  private filled = 0;
  private sum = 0;

  constructor(capacity = 120) {
    const size = Math.max(8, Math.floor(capacity));
    this.samples = new Float32Array(size);
    this.scratch = new Float32Array(size);
  }

  record(durationMs: number): void {
    if (!Number.isFinite(durationMs) || durationMs < 0) return;
    const clamped = Math.min(250, durationMs);
    if (this.filled === this.samples.length) {
      this.sum -= this.samples[this.writeIndex];
    } else {
      this.filled += 1;
    }
    this.samples[this.writeIndex] = clamped;
    this.sum += clamped;
    this.writeIndex = (this.writeIndex + 1) % this.samples.length;
  }

  getPercentiles(): FramePercentiles {
    const n = this.filled;
    if (n === 0) {
      return { count: 0, avgMs: 0, p50Ms: 0, p95Ms: 0, maxMs: 0 };
    }
    const view = this.scratch.subarray(0, n);
    for (let i = 0; i < n; i++) {
      view[i] = this.samples[i];
    }
    view.sort();
    const p50Idx = Math.min(n - 1, Math.floor((n - 1) * 0.5));
    const p95Idx = Math.min(n - 1, Math.ceil(n * 0.95) - 1);
    return {
      count: n,
      avgMs: Math.round((this.sum / n) * 100) / 100,
      p50Ms: Math.round(view[p50Idx] * 100) / 100,
      p95Ms: Math.round(view[p95Idx] * 100) / 100,
      maxMs: Math.round(view[n - 1] * 100) / 100,
    };
  }

  reset(): void {
    this.writeIndex = 0;
    this.filled = 0;
    this.sum = 0;
    this.samples.fill(0);
  }
}
