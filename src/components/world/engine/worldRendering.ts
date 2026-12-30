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
    if (isDisposed()) return;
    if (!isSoftwareGl) {
      if (idleDelayMs > 0) {
        timerId = window.setTimeout(() => {
          timerId = 0;
          if (!isDisposed()) rafId = requestAnimationFrame(next);
        }, idleDelayMs);
      } else {
        rafId = requestAnimationFrame(next);
      }
      return;
    }
    if (!isGl2) {
      timerId = window.setTimeout(() => {
        timerId = 0;
        if (!isDisposed()) rafId = requestAnimationFrame(next);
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
          next();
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
