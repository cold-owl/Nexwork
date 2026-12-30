/**
 * Latest-value throttle for high-frequency telemetry.
 *
 * Sends the first value immediately, then emits only the newest queued value
 * once the interval expires. This bounds network traffic without allowing an
 * old queued movement sample to arrive after a newer one.
 */
export interface LatestValueThrottleScheduler {
  setTimeout(callback: () => void, delayMs: number): ReturnType<typeof setTimeout>;
  clearTimeout(handle: ReturnType<typeof setTimeout>): void;
}

export interface LatestValueThrottle<T> {
  enqueue(value: T): void;
  clear(): void;
  dispose(): void;
}

export function createLatestValueThrottle<T>(
  intervalMs: number,
  send: (value: T) => boolean | void,
  options: {
    now?: () => number;
    scheduler?: LatestValueThrottleScheduler;
  } = {},
): LatestValueThrottle<T> {
  const interval = Number.isFinite(intervalMs) ? Math.max(0, intervalMs) : 0;
  const now = options.now ?? Date.now;
  const scheduler = options.scheduler ?? {
    setTimeout: (callback: () => void, delayMs: number) => globalThis.setTimeout(callback, delayMs),
    clearTimeout: (handle: ReturnType<typeof setTimeout>) => globalThis.clearTimeout(handle),
  };

  let lastSentAtMs = Number.NEGATIVE_INFINITY;
  let pendingValue: T | undefined;
  let hasPendingValue = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const cancelTimer = () => {
    if (timer === null) return;
    scheduler.clearTimeout(timer);
    timer = null;
  };

  const scheduleFlush = () => {
    if (disposed || !hasPendingValue || timer !== null) return;
    const remainingMs = Math.max(0, interval - (now() - lastSentAtMs));
    timer = scheduler.setTimeout(() => {
      timer = null;
      flush();
    }, remainingMs);
  };

  const flush = () => {
    if (disposed || !hasPendingValue) return;
    const remainingMs = interval - (now() - lastSentAtMs);
    if (remainingMs > 0) {
      scheduleFlush();
      return;
    }

    cancelTimer();
    const value = pendingValue as T;
    pendingValue = undefined;
    hasPendingValue = false;

    // A failed send must not consume the rate-limit window. The next enqueue
    // can retry immediately when the socket is available again.
    if (send(value) !== false) {
      lastSentAtMs = now();
    }
  };

  return {
    enqueue(value) {
      if (disposed) return;
      pendingValue = value;
      hasPendingValue = true;
      flush();
    },
    clear() {
      pendingValue = undefined;
      hasPendingValue = false;
      cancelTimer();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      pendingValue = undefined;
      hasPendingValue = false;
      cancelTimer();
    },
  };
}
