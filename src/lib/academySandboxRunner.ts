import {
  MAX_SANDBOX_OUTPUT_CHARS,
  MAX_SANDBOX_TESTS,
  MAX_TEST_VALUE_CHARS,
  SANDBOX_TIMEOUT_MS,
  validateCodeSubmissionSize,
} from './academyExecution.ts';

export interface SandboxTestResult {
  name: string;
  passed: boolean;
  actual?: string;
  expected?: string;
}

export interface SandboxRunResult {
  output: string;
  tests: SandboxTestResult[];
  error: string | null;
  timedOut: boolean;
  truncated: boolean;
}

function createRunId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Executes JavaScript strictly inside a dedicated, terminable same-origin Web Worker.
 *
 * Guarantees:
 * - Off the main UI thread (infinite loops cannot freeze the renderer).
 * - Terminated unconditionally via `worker.terminate()` on timeout, completion, or cancel.
 * - Enforces strict input byte size, output length, test count, and wall-clock timeout.
 * - Results are strictly advisory and never sent as verified grading evidence.
 */
export function runJavascriptInIsolatedWorker(
  code: string,
  testCases: Array<{ name: string; expression: string; expected: string }>,
  onRegisterCleanup?: (cleanup: () => void) => void,
): Promise<SandboxRunResult> {
  const sizeCheck = validateCodeSubmissionSize(code);
  if (!sizeCheck.ok) {
    return Promise.resolve({
      output: '',
      tests: [],
      error: sizeCheck.error,
      timedOut: false,
      truncated: false,
    });
  }

  if (typeof Worker === 'undefined') {
    return Promise.resolve({
      output: '',
      tests: [],
      error: 'Web Worker execution is unavailable in this browser environment.',
      timedOut: false,
      truncated: false,
    });
  }

  return new Promise<SandboxRunResult>((resolve) => {
    const runId = createRunId();
    let worker: Worker;
    try {
      worker = new Worker(
        new URL('../components/academy/academySandbox.worker.ts', import.meta.url),
        { type: 'module', name: 'academy-advisory-sandbox' },
      );
    } catch {
      resolve({
        output: '',
        tests: [],
        error: 'Could not start the isolated execution Worker under current browser security policy.',
        timedOut: false,
        truncated: false,
      });
      return;
    }

    let settled = false;
    let timer = 0;

    const cleanup = () => {
      window.clearTimeout(timer);
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
    };

    const finish = (result: SandboxRunResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    worker.onmessage = (event: MessageEvent) => {
      if (settled) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || data.type !== 'academy-worker-result' || data.runId !== runId) return;
      const output = typeof data.output === 'string' ? data.output.slice(0, MAX_SANDBOX_OUTPUT_CHARS + 64) : '';
      const rawTests = Array.isArray(data.tests) ? data.tests.slice(0, MAX_SANDBOX_TESTS) : [];
      const tests: SandboxTestResult[] = rawTests
        .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'))
        .map((t) => ({
          name: typeof t.name === 'string' ? t.name.slice(0, 120) : 'test',
          passed: Boolean(t.passed),
          actual: typeof t.actual === 'string' ? t.actual.slice(0, MAX_TEST_VALUE_CHARS + 24) : undefined,
          expected: typeof t.expected === 'string' ? t.expected.slice(0, MAX_TEST_VALUE_CHARS + 24) : undefined,
        }));
      finish({
        output,
        tests,
        error: data.ok ? null : typeof data.error === 'string' ? data.error.slice(0, 1_000) : 'Execution error.',
        timedOut: false,
        truncated: Boolean(data.truncated),
      });
    };

    worker.onerror = (event: ErrorEvent) => {
      event.preventDefault();
      finish({
        output: '',
        tests: [],
        error: event.message ? event.message.slice(0, 500) : 'Isolated Worker terminated due to a runtime error.',
        timedOut: false,
        truncated: false,
      });
    };

    onRegisterCleanup?.(() => {
      finish({
        output: '',
        tests: [],
        error: 'Sandbox run cancelled and Worker terminated.',
        timedOut: false,
        truncated: false,
      });
    });

    timer = window.setTimeout(() => {
      finish({
        output: '',
        tests: [],
        error: `Execution terminated after ${SANDBOX_TIMEOUT_MS}ms timeout (check for infinite loops or heavy recursion).`,
        timedOut: true,
        truncated: false,
      });
    }, SANDBOX_TIMEOUT_MS);

    worker.postMessage({
      type: 'academy-worker-run',
      runId,
      code,
      tests: testCases.slice(0, MAX_SANDBOX_TESTS),
    });
  });
}
