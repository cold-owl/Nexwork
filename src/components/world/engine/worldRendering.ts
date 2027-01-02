export interface GpuFencePacerDiagnostics {
  pendingRaf: boolean;
  pendingTimer: boolean;
  pendingFences: number;
  duplicateAttempts: number;
  cancelledCount: number;
  generation: number;
}

/** Manages WebGL2 FenceSync backpressure and single-continuation frame pacing for software and hardware WebGL contexts. */
export function createGpuFencePacer(params: {
  gl: WebGLRenderingContext | WebGL2RenderingContext;
  isSoftwareGl: boolean;
  isDisposed: () => boolean;
  isContextLost: () => boolean;
  isDocumentHidden?: () => boolean;
}) {
  const { gl, isSoftwareGl, isDisposed, isContextLost } = params;
  const isDocumentHidden =
    params.isDocumentHidden ?? (() => typeof document !== 'undefined' && document.hidden);
  const isGl2 =
    typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
  const pendingGpuFences = new Set<WebGLSync>();
  let timerId = 0;
  let rafId = 0;
  let generation = 0;
  let duplicateAttempts = 0;
  let cancelledCount = 0;

  const canSchedule = () => !isDisposed() && !isContextLost() && !isDocumentHidden();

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
    let didCancel = false;
    generation += 1;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
      didCancel = true;
    }
    if (timerId) {
      window.clearTimeout(timerId);
      timerId = 0;
      didCancel = true;
    }
    if (didCancel) cancelledCount += 1;
  };

  const flushAllFences = () => {
    for (const sync of pendingGpuFences) {
      releaseGpuFence(sync);
    }
  };

  const hasPendingTick = () => rafId !== 0 || timerId !== 0;

  const scheduleRaf = (next: () => void, token: number) => {
    if (token !== generation || !canSchedule()) return;
    if (rafId) {
      duplicateAttempts += 1;
      return;
    }
    rafId = requestAnimationFrame(() => {
      if (token !== generation || !canSchedule()) {
        rafId = 0;
        return;
      }
      rafId = 0;
      next();
    });
  };

  const scheduleImmediate = (next: () => void) => {
    if (!canSchedule()) return;
    if (rafId || timerId) {
      duplicateAttempts += 1;
      return;
    }
    const token = ++generation;
    scheduleRaf(next, token);
  };

  const consumeRafId = () => {
    rafId = 0;
  };

  const afterDraw = (next: () => void, idleDelayMs = 0) => {
    // Always cancel any stale pending continuation before scheduling the next one.
    if (rafId || timerId) {
      duplicateAttempts += 1;
      clearScheduled();
      // clearScheduled cancels the poll callback too, so its normal stale-token
      // branch cannot release a fence that is still waiting in the pending set.
      // Release those sync handles now before replacing the continuation.
      flushAllFences();
    }
    if (!canSchedule()) return;
    const token = ++generation;

    if (!isSoftwareGl) {
      if (idleDelayMs > 0) {
        timerId = window.setTimeout(() => {
          timerId = 0;
          scheduleRaf(next, token);
        }, idleDelayMs);
      } else {
        scheduleRaf(next, token);
      }
      return;
    }
    if (!isGl2) {
      timerId = window.setTimeout(() => {
        timerId = 0;
        scheduleRaf(next, token);
      }, 80);
      return;
    }
    const gl2 = gl as WebGL2RenderingContext;
    const sync = gl2.fenceSync(gl2.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (sync) pendingGpuFences.add(sync);
    gl2.flush();
    const poll = () => {
      timerId = 0;
      if (token !== generation || !canSchedule()) {
        releaseGpuFence(sync);
        return;
      }
      if (!sync) {
        timerId = window.setTimeout(() => {
          timerId = 0;
          if (token === generation && canSchedule()) next();
        }, 60);
        return;
      }
      if (typeof gl2.isContextLost === 'function' && gl2.isContextLost()) {
        releaseGpuFence(sync);
        return;
      }
      const status = gl2.getSyncParameter(sync, gl2.SYNC_STATUS);
      if (status === gl2.SIGNALED || status === null) {
        releaseGpuFence(sync);
        timerId = window.setTimeout(() => {
          timerId = 0;
          scheduleRaf(next, token);
        }, 50);
      } else {
        timerId = window.setTimeout(poll, 16);
      }
    };
    timerId = window.setTimeout(poll, 16);
  };

  const getDiagnostics = (): GpuFencePacerDiagnostics => ({
    pendingRaf: rafId !== 0,
    pendingTimer: timerId !== 0,
    pendingFences: pendingGpuFences.size,
    duplicateAttempts,
    cancelledCount,
    generation,
  });

  return {
    afterDraw,
    clearScheduled,
    flushAllFences,
    hasPendingTick,
    scheduleImmediate,
    consumeRafId,
    releaseGpuFence,
    getDiagnostics,
  };
}

export interface CoalescedResizeDiagnostics {
  lastWidth: number;
  lastHeight: number;
  applyCount: number;
  coalescedCount: number;
  skippedSameSizeCount: number;
  skippedZeroSizeCount: number;
}

/**
 * Coalesces rapid container/window resize notifications into at most one apply per frame,
 * skips unchanged or zero dimensions, and cleans up pending RAF safely on unmount.
 */
export function createCoalescedResizeController(params: {
  initialWidth: number;
  initialHeight: number;
  onApply: (width: number, height: number) => void;
  scheduleRaf?: (cb: () => void) => number;
  cancelRaf?: (id: number) => void;
}) {
  const scheduleRaf = params.scheduleRaf ?? ((cb) => requestAnimationFrame(cb));
  const cancelRaf = params.cancelRaf ?? ((id) => cancelAnimationFrame(id));
  let lastWidth = params.initialWidth;
  let lastHeight = params.initialHeight;
  let pendingWidth = params.initialWidth;
  let pendingHeight = params.initialHeight;
  let pendingRafId = 0;
  let disposed = false;
  let applyCount = 0;
  let coalescedCount = 0;
  let skippedSameSizeCount = 0;
  let skippedZeroSizeCount = 0;

  const flush = (force = false) => {
    pendingRafId = 0;
    if (disposed) return;
    if (pendingWidth <= 0 || pendingHeight <= 0) {
      skippedZeroSizeCount += 1;
      return;
    }
    const w = Math.floor(pendingWidth);
    const h = Math.floor(pendingHeight);
    if (!force && w === lastWidth && h === lastHeight) {
      skippedSameSizeCount += 1;
      return;
    }
    lastWidth = w;
    lastHeight = h;
    applyCount += 1;
    params.onApply(w, h);
  };

  const request = (width: number, height: number, immediate = false) => {
    if (disposed) return;
    pendingWidth = width;
    pendingHeight = height;
    if (immediate) {
      if (pendingRafId) {
        cancelRaf(pendingRafId);
        pendingRafId = 0;
      }
      flush(true);
      return;
    }
    if (width <= 0 || height <= 0) {
      skippedZeroSizeCount += 1;
      return;
    }
    if (pendingRafId) {
      coalescedCount += 1;
      return;
    }
    pendingRafId = scheduleRaf(() => flush(false));
  };

  const dispose = () => {
    disposed = true;
    if (pendingRafId) {
      cancelRaf(pendingRafId);
      pendingRafId = 0;
    }
  };

  const getDiagnostics = (): CoalescedResizeDiagnostics => ({
    lastWidth,
    lastHeight,
    applyCount,
    coalescedCount,
    skippedSameSizeCount,
    skippedZeroSizeCount,
  });

  return { request, flushNow: () => flush(true), dispose, getDiagnostics };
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
