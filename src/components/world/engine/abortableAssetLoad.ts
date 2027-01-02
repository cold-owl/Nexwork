/**
 * Race loaders that do not accept AbortSignal against an asset cancellation signal.
 *
 * The underlying Three.js request may still finish after cancellation. Its late
 * value must be disposed rather than leaked into the renderer/cache.
 */
export function awaitAbortableAssetLoad<T>(
  load: Promise<T>,
  signal: AbortSignal,
  disposeLateValue?: (value: T) => void,
): Promise<T> {
  const abortError = () => new DOMException('Asset load aborted', 'AbortError');
  const disposeLate = (value: T) => {
    try {
      disposeLateValue?.(value);
    } catch {
      // Cleanup must not turn a cancelled load into an unhandled rejection.
    }
  };

  if (signal.aborted) {
    void load.then(disposeLate, () => {});
    return Promise.reject(abortError());
  }

  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = () => signal.removeEventListener('abort', onAbort);
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(abortError());
    };

    signal.addEventListener('abort', onAbort, { once: true });
    load.then(
      (value) => {
        if (settled || signal.aborted) {
          settled = true;
          cleanup();
          disposeLate(value);
          return;
        }
        settled = true;
        cleanup();
        resolve(value);
      },
      (error: unknown) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      },
    );
  });
}
