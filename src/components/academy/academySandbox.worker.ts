/// <reference lib="webworker" />

/**
 * Isolated, terminable dedicated Web Worker for ADVISORY JavaScript practice runs.
 *
 * Isolation properties:
 * - Runs off the main browser thread so infinite loops cannot freeze the UI.
 * - Parent enforces a strict wall-clock timeout and calls worker.terminate().
 * - Captures postMessage privately and shadows network/storage/import APIs inside
 *   the learner execution scope before invoking user code.
 * - Enforces strict input byte size, test count, and output truncation limits.
 * - If strict CSP forbids dynamic compilation (EvalError), reports that honestly
 *   instead of crashing or requesting unsafe-eval.
 */

const MAX_CODE_BYTES = 12_000;
const MAX_OUTPUT_CHARS = 8_000;
const MAX_TESTS = 20;
const MAX_VALUE_CHARS = 500;

interface WorkerRunRequest {
  type: 'academy-worker-run';
  runId: string;
  code: string;
  tests: Array<{ name: string; expression: string; expected: string }>;
}

interface WorkerTestResult {
  name: string;
  passed: boolean;
  actual?: string;
  expected?: string;
}

const sendMessage = self.postMessage.bind(self);

function clampText(value: unknown, maxChars: number): string {
  const str = typeof value === 'string' ? value : String(value ?? '');
  return str.length > maxChars ? `${str.slice(0, maxChars)}\n…[truncated]` : str;
}

function appendLog(logs: string[], currentLengthRef: { value: number }, args: unknown[]): void {
  if (currentLengthRef.value >= MAX_OUTPUT_CHARS) return;
  const line = args.map((item) => {
    if (typeof item === 'string') return item;
    try {
      return JSON.stringify(item);
    } catch {
      return String(item);
    }
  }).join(' ');
  const remaining = MAX_OUTPUT_CHARS - currentLengthRef.value;
  const clipped = line.slice(0, remaining);
  logs.push(clipped);
  currentLengthRef.value += clipped.length + 1;
}

self.addEventListener('message', (event: MessageEvent<WorkerRunRequest>) => {
  const data = event.data;
  if (!data || data.type !== 'academy-worker-run' || typeof data.runId !== 'string') return;

  const code = typeof data.code === 'string' ? data.code : '';
  const codeBytes = new TextEncoder().encode(code).byteLength;
  if (codeBytes > MAX_CODE_BYTES) {
    sendMessage({
      type: 'academy-worker-result',
      runId: data.runId,
      ok: false,
      output: '',
      tests: [],
      error: `Code exceeds the ${MAX_CODE_BYTES.toLocaleString()} byte sandbox limit.`,
      truncated: false,
    });
    return;
  }

  const rawTests = Array.isArray(data.tests) ? data.tests.slice(0, MAX_TESTS) : [];
  const logs: string[] = [];
  const lengthRef = { value: 0 };
  const fakeConsole = {
    log: (...args: unknown[]) => appendLog(logs, lengthRef, args),
    warn: (...args: unknown[]) => appendLog(logs, lengthRef, args),
    error: (...args: unknown[]) => appendLog(logs, lengthRef, args),
  };

  try {
    // Shadow network, storage, script-loading, and messaging globals inside learner scope.
    const blockedNames = [
      'fetch',
      'XMLHttpRequest',
      'WebSocket',
      'EventSource',
      'importScripts',
      'indexedDB',
      'caches',
      'navigator',
      'BroadcastChannel',
      'postMessage',
      'self',
      'globalThis',
    ];
    const fn = new Function(
      'console',
      ...blockedNames,
      `"use strict";\n${code}\n;return { solve: typeof solve === "function" ? solve : undefined };`,
    );
    const blockedValues = blockedNames.map(() => undefined);
    const exported = fn(fakeConsole, ...blockedValues) as { solve?: unknown };

    const tests: WorkerTestResult[] = [];
    for (const tc of rawTests) {
      if (!tc || typeof tc.expression !== 'string') continue;
      const expected = clampText(tc.expected, MAX_VALUE_CHARS);
      try {
        const evalFn = new Function('solve', ...blockedNames, `"use strict"; return (${tc.expression});`);
        const actualVal = evalFn(exported?.solve, ...blockedValues);
        const actualSerialized = (() => {
          try {
            const s = JSON.stringify(actualVal);
            return s !== undefined ? s : String(actualVal);
          } catch {
            return String(actualVal);
          }
        })();
        tests.push({
          name: clampText(tc.name ?? 'test', 120),
          passed: String(actualVal) === expected || actualSerialized === expected,
          actual: clampText(actualSerialized, MAX_VALUE_CHARS),
          expected,
        });
      } catch (err) {
        tests.push({
          name: clampText(tc.name ?? 'test', 120),
          passed: false,
          actual: clampText(err instanceof Error ? err.message : String(err), MAX_VALUE_CHARS),
          expected,
        });
      }
    }

    const joined = logs.join('\n');
    const truncated = lengthRef.value >= MAX_OUTPUT_CHARS;
    sendMessage({
      type: 'academy-worker-result',
      runId: data.runId,
      ok: true,
      output: truncated ? `${joined}\n…[output truncated at ${MAX_OUTPUT_CHARS} chars]` : joined,
      tests,
      error: null,
      truncated,
    });
  } catch (err) {
    const isCspEvalError = err instanceof EvalError || /content security policy|unsafe-eval/i.test(String(err));
    const message = isCspEvalError
      ? 'Local advisory execution is blocked by this environment’s strict Content Security Policy. Submit for rubric review or run the snippet locally in Node.js.'
      : clampText(err instanceof Error ? `${err.name}: ${err.message}` : String(err), 1_000);
    sendMessage({
      type: 'academy-worker-result',
      runId: data.runId,
      ok: false,
      output: logs.join('\n').slice(0, MAX_OUTPUT_CHARS),
      tests: [],
      error: message,
      truncated: lengthRef.value >= MAX_OUTPUT_CHARS,
    });
  }
});
