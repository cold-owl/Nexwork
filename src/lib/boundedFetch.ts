/**
 * Fetch a bounded response body under one deadline.
 *
 * A timeout that stops when fetch() returns only covers response headers.
 * This helper keeps the AbortController active until the body is consumed and
 * prevents untrusted upstreams from forcing unbounded response buffering.
 */
export const DEFAULT_MAX_RESPONSE_BODY_BYTES = 5 * 1024 * 1024;

export class ResponseBodyTooLargeError extends Error {
  constructor(limitBytes: number) {
    super(`Response body exceeded the ${limitBytes}-byte limit.`);
    this.name = 'ResponseBodyTooLargeError';
  }
}

export class InvalidResponseContentLengthError extends Error {
  constructor() {
    super('Response returned an invalid Content-Length header.');
    this.name = 'InvalidResponseContentLengthError';
  }
}

export async function fetchResponseWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  options: {
    timeoutMs: number;
    maxResponseBytes?: number;
  },
): Promise<Response> {
  const timeoutMs = Number.isFinite(options.timeoutMs) ? Math.max(1, options.timeoutMs) : 10_000;
  const maxResponseBytes =
    Number.isSafeInteger(options.maxResponseBytes) && (options.maxResponseBytes ?? 0) > 0
      ? options.maxResponseBytes!
      : DEFAULT_MAX_RESPONSE_BODY_BYTES;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let removeAbortListener: (() => void) | null = null;

  try {
    const response = await fetchImpl(url, {
      ...init,
      // OAuth credentials and provider API tokens must never follow a redirect
      // to an origin that was not explicitly configured.
      redirect: init.redirect ?? 'manual',
      signal: controller.signal,
    });
    const lengthHeader = response.headers.get('content-length');
    if (lengthHeader !== null) {
      const declaredLength = Number(lengthHeader);
      if (!Number.isSafeInteger(declaredLength) || declaredLength < 0) {
        await response.body?.cancel().catch(() => {});
        throw new InvalidResponseContentLengthError();
      }
      if (declaredLength > maxResponseBytes) {
        await response.body?.cancel().catch(() => {});
        throw new ResponseBodyTooLargeError(maxResponseBytes);
      }
    }

    if (!response.body) {
      if (controller.signal.aborted) {
        throw new DOMException('Upstream response timed out.', 'AbortError');
      }
      return new Response(null, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    }

    reader = response.body.getReader();
    let rejectAborted!: (reason: Error) => void;
    const aborted = new Promise<never>((_, reject) => {
      rejectAborted = reject;
    });
    const onAbort = () => rejectAborted(new DOMException('Upstream response body timed out.', 'AbortError'));
    if (controller.signal.aborted) onAbort();
    else controller.signal.addEventListener('abort', onAbort, { once: true });
    removeAbortListener = () => controller.signal.removeEventListener('abort', onAbort);

    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    while (true) {
      const part = await Promise.race([reader.read(), aborted]);
      if (part.done) break;
      if (!part.value) continue;
      totalBytes += part.value.byteLength;
      if (totalBytes > maxResponseBytes) {
        throw new ResponseBodyTooLargeError(maxResponseBytes);
      }
      chunks.push(part.value);
    }

    if (controller.signal.aborted) {
      throw new DOMException('Upstream response body timed out.', 'AbortError');
    }

    const bytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }

    const headers = new Headers(response.headers);
    // fetch() exposes decoded bytes, so wire-level encoding/length headers may
    // no longer describe the reconstructed in-memory Response accurately.
    headers.delete('content-length');
    headers.delete('content-encoding');
    const bodylessStatus = response.status === 204 || response.status === 205 || response.status === 304;
    return new Response(!bodylessStatus && totalBytes > 0 ? bytes : null, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  } catch (error) {
    await reader?.cancel().catch(() => {});
    if (controller.signal.aborted && !(error instanceof Error && error.name === 'AbortError')) {
      throw new DOMException('Upstream request timed out.', 'AbortError');
    }
    throw error;
  } finally {
    removeAbortListener?.();
    try {
      reader?.releaseLock();
    } catch {
      // The stream may already have released its reader after failure/cancellation.
    }
    clearTimeout(timer);
  }
}
