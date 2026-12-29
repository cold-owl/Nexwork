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
 * Executes untrusted JavaScript in a dedicated Worker created by a sandboxed
 * iframe with a unique opaque origin. The frame has no same-origin access and
 * a restrictive CSP (connect-src 'none'); Worker APIs are further removed from
 * the guest global. Results remain advisory and never count as verified grading.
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

  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return Promise.resolve({
      output: '',
      tests: [],
      error: 'The browser sandbox is unavailable in this environment.',
      timedOut: false,
      truncated: false,
    });
  }

  return new Promise<SandboxRunResult>((resolve) => {
    const runId = createRunId();
    const frame = document.createElement('iframe');
    frame.title = 'Isolated Academy JavaScript execution';
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('aria-hidden', 'true');
    frame.referrerPolicy = 'no-referrer';
    frame.style.position = 'fixed';
    frame.style.left = '-10000px';
    frame.style.top = '0';
    frame.style.width = '1px';
    frame.style.height = '1px';
    frame.style.border = '0';
    frame.style.opacity = '0';
    frame.style.pointerEvents = 'none';

    let settled = false;
    let timer = 0;

    const cleanup = () => {
      window.clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      try {
        frame.contentWindow?.postMessage({ type: 'academy-sandbox-cancel', runId }, '*');
      } catch {
        // The frame may not have completed navigation yet.
      }
      frame.remove();
    };

    const finish = (result: SandboxRunResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const onMessage = (event: MessageEvent) => {
      if (settled || event.source !== frame.contentWindow || event.origin !== 'null') return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || data.type !== 'academy-sandbox-result' || data.runId !== runId || data.opaqueOrigin !== true) {
        return;
      }

      const rawTests = Array.isArray(data.tests) ? data.tests.slice(0, MAX_SANDBOX_TESTS) : [];
      const tests: SandboxTestResult[] = rawTests
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => ({
          name: typeof item.name === 'string' ? item.name.slice(0, 120) : 'test',
          passed: Boolean(item.passed),
          actual: typeof item.actual === 'string' ? item.actual.slice(0, MAX_TEST_VALUE_CHARS + 24) : undefined,
          expected: typeof item.expected === 'string' ? item.expected.slice(0, MAX_TEST_VALUE_CHARS + 24) : undefined,
        }));

      finish({
        output: typeof data.output === 'string' ? data.output.slice(0, MAX_SANDBOX_OUTPUT_CHARS + 64) : '',
        tests,
        error: data.ok ? null : typeof data.error === 'string' ? data.error.slice(0, 1_000) : 'Sandbox execution failed.',
        timedOut: Boolean(data.timedOut),
        truncated: Boolean(data.truncated),
      });
    };

    window.addEventListener('message', onMessage);
    frame.addEventListener('load', () => {
      frame.contentWindow?.postMessage({
        type: 'academy-sandbox-run',
        runId,
        code,
        tests: testCases.slice(0, MAX_SANDBOX_TESTS),
      }, '*');
    }, { once: true });
    frame.addEventListener('error', () => {
      finish({
        output: '',
        tests: [],
        error: 'The opaque-origin sandbox frame could not be loaded.',
        timedOut: false,
        truncated: false,
      });
    }, { once: true });

    timer = window.setTimeout(() => {
      finish({
        output: '',
        tests: [],
        error: `Execution did not return within ${SANDBOX_TIMEOUT_MS + 900}ms. The sandbox frame was terminated.`,
        timedOut: true,
        truncated: false,
      });
    }, SANDBOX_TIMEOUT_MS + 900);

    onRegisterCleanup?.(() => {
      finish({
        output: '',
        tests: [],
        error: 'Sandbox run cancelled and its opaque-origin frame was removed.',
        timedOut: false,
        truncated: false,
      });
    });

    frame.src = new URL('/academy-sandbox.html', window.location.href).toString();
    document.body.appendChild(frame);
  });
}
