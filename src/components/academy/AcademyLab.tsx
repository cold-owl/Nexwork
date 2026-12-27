import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Lightbulb, Play, Save, Send } from 'lucide-react';
import type { AcademyLanguageTrack, AcademyLesson } from '../../lib/academy';

interface SandboxTestResult {
  name: string;
  passed: boolean;
  actual?: string;
  expected?: string;
}

export interface AcademySubmissionFeedback {
  feedback: string;
  passed: boolean;
  score: number;
  evaluatedBy: string;
  verificationStatus?: 'verified_completion' | 'advisory_feedback';
}

export interface AcademyLabSubmitOutcome {
  submission?: AcademySubmissionFeedback | null;
  error?: string | null;
}

interface AcademyLabProps {
  track: AcademyLanguageTrack;
  lesson: AcademyLesson;
  signedIn: boolean;
  onSubmitSolution: (payload: {
    lessonId: string;
    codeOrAnswer: string;
    mcqSelectedIndex?: number;
    hintsUsed: number;
  }) => Promise<AcademyLabSubmitOutcome>;
}

const SANDBOX_TIMEOUT_MS = 2000;

function createRunId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function escapeJsonForInlineScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function buildSandboxSrcDoc(
  runId: string,
  code: string,
  testCases: Array<{ name: string; expression: string; expected: string }>,
): string {
  const payload = escapeJsonForInlineScript({ runId, code, tests: testCases });
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; connect-src 'none'; img-src 'none'; style-src 'none'; form-action 'none'; base-uri 'none';" />
</head>
<body>
<script>
(function() {
  var payload = ${payload};
  var logs = [];
  var fakeConsole = {
    log: function() { logs.push(Array.prototype.slice.call(arguments).map(String).join(' ')); },
    warn: function() { logs.push(Array.prototype.slice.call(arguments).map(String).join(' ')); },
    error: function() { logs.push(Array.prototype.slice.call(arguments).map(String).join(' ')); }
  };
  function send(res) {
    parent.postMessage({
      type: 'academy-sandbox-result',
      runId: payload.runId,
      ok: Boolean(res.ok),
      output: String(res.output || ''),
      tests: Array.isArray(res.tests) ? res.tests : [],
      error: res.error ? String(res.error) : null
    }, '*');
  }
  try {
    var fn = new Function('console', '"use strict";\\n' + payload.code + '\\n;return { solve: typeof solve === "function" ? solve : undefined };');
    var exported = fn(fakeConsole);
    var tests = [];
    for (var i = 0; i < payload.tests.length; i++) {
      var tc = payload.tests[i];
      try {
        var evalFn = new Function('solve', '"use strict"; return (' + tc.expression + ');');
        var actualVal = evalFn(exported.solve);
        var actualStr = JSON.stringify(actualVal);
        tests.push({
          name: String(tc.name),
          passed: String(actualVal) === tc.expected || actualStr === tc.expected,
          actual: actualStr !== undefined ? actualStr : String(actualVal),
          expected: String(tc.expected)
        });
      } catch (err) {
        tests.push({
          name: String(tc.name),
          passed: false,
          actual: String(err),
          expected: String(tc.expected)
        });
      }
    }
    send({ ok: true, output: logs.join('\\n'), tests: tests, error: null });
  } catch (err) {
    send({ ok: false, output: logs.join('\\n'), tests: [], error: String(err) });
  }
})();
</script>
</body>
</html>`;
}

/**
 * Executes JavaScript strictly inside an opaque-origin `<iframe sandbox="allow-scripts">`
 * (NO `allow-same-origin`). Messages are verified against `iframe.contentWindow`,
 * opaque origin (`"null"`), and a per-run nonce. Results are strictly advisory.
 */
function runJavascriptInSandboxedIframe(
  code: string,
  testCases: Array<{ name: string; expression: string; expected: string }>,
  onRegisterCleanup: (cleanup: () => void) => void,
): Promise<{ output: string; tests: SandboxTestResult[]; error: string | null }> {
  return new Promise((resolve) => {
    const runId = createRunId();
    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('referrerpolicy', 'no-referrer');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.title = 'Advisory JavaScript execution sandbox';
    iframe.className = 'hidden';

    let settled = false;
    let timer = 0;

    const cleanup = () => {
      window.clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    };

    const finish = (result: { output: string; tests: SandboxTestResult[]; error: string | null }) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const onMessage = (event: MessageEvent) => {
      if (settled) return;
      if (event.source !== iframe.contentWindow) return;
      if (event.origin !== 'null') return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || typeof data !== 'object') return;
      if (data.type !== 'academy-sandbox-result' || data.runId !== runId) return;

      const output = typeof data.output === 'string' ? data.output.slice(0, 20_000) : '';
      const rawTests = Array.isArray(data.tests) ? data.tests.slice(0, 50) : [];
      const tests: SandboxTestResult[] = rawTests
        .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'))
        .map((t) => ({
          name: typeof t.name === 'string' ? t.name : 'test',
          passed: Boolean(t.passed),
          actual: typeof t.actual === 'string' ? t.actual.slice(0, 500) : undefined,
          expected: typeof t.expected === 'string' ? t.expected.slice(0, 500) : undefined,
        }));
      const ok = Boolean(data.ok);
      const errorMsg = !ok
        ? typeof data.error === 'string'
          ? data.error.slice(0, 1000)
          : 'Runtime error inside sandbox.'
        : null;

      finish({ output, tests, error: errorMsg });
    };

    onRegisterCleanup(() => finish({ output: '', tests: [], error: 'Sandbox run cancelled.' }));
    window.addEventListener('message', onMessage);

    timer = window.setTimeout(() => {
      finish({
        output: '',
        tests: [],
        error: `Execution stopped after ${SANDBOX_TIMEOUT_MS}ms timeout (check for infinite loops).`,
      });
    }, SANDBOX_TIMEOUT_MS);

    iframe.srcdoc = buildSandboxSrcDoc(runId, code, testCases);
    document.body.appendChild(iframe);
  });
}

export function AcademyLab({ track, lesson, signedIn, onSubmitSolution }: AcademyLabProps) {
  const storageKey = `academy_draft:${lesson.id}`;
  const [code, setCode] = useState<string>(() => {
    try {
      return window.localStorage.getItem(storageKey) ?? lesson.exercise.starterCode;
    } catch {
      return lesson.exercise.starterCode;
    }
  });
  const [mcqIdx, setMcqIdx] = useState<number | null>(null);
  const [revealedHints, setRevealedHints] = useState<number>(0);
  const [output, setOutput] = useState<string>('');
  const [runError, setRunError] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<SandboxTestResult[]>([]);
  const [running, setRunning] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<AcademySubmissionFeedback | null>(null);

  const activeCleanupRef = useRef<(() => void) | null>(null);
  const cancelActiveRun = useCallback(() => {
    if (activeCleanupRef.current) {
      const fn = activeCleanupRef.current;
      activeCleanupRef.current = null;
      fn();
    }
  }, []);

  useEffect(() => () => cancelActiveRun(), [cancelActiveRun]);

  const prevLessonRef = useRef(lesson.id);
  useEffect(() => {
    if (prevLessonRef.current === lesson.id) return;
    prevLessonRef.current = lesson.id;
    cancelActiveRun();
    try {
      setCode(window.localStorage.getItem(storageKey) ?? lesson.exercise.starterCode);
    } catch {
      setCode(lesson.exercise.starterCode);
    }
    setMcqIdx(null);
    setRevealedHints(0);
    setOutput('');
    setRunError(null);
    setTestResults([]);
    setFeedback(null);
    setSubmitError(null);
    setSavedNote(null);
    setRunning(false);
  }, [cancelActiveRun, lesson.id, lesson.exercise.starterCode, storageKey]);

  const handleSave = useCallback(() => {
    try {
      window.localStorage.setItem(storageKey, code);
      setSavedNote('Draft saved locally');
      window.setTimeout(() => setSavedNote(null), 1800);
    } catch {
      setSavedNote('Local storage unavailable');
    }
  }, [code, storageKey]);

  const handleRun = useCallback(async () => {
    if (track.executionSupport === 'browser_worker') {
      cancelActiveRun();
      setRunning(true);
      setRunError(null);
      const res = await runJavascriptInSandboxedIframe(code, lesson.exercise.testCases, (fn) => {
        activeCleanupRef.current = fn;
      });
      activeCleanupRef.current = null;
      setOutput(res.output);
      setRunError(res.error);
      setTestResults(res.tests);
      setRunning(false);
      return;
    }
    if (track.executionSupport === 'html_preview') {
      setRunError(null);
      setOutput('Preview updated inside sandboxed iframe (scripts disabled).');
      return;
    }
    setRunError(null);
    setOutput(track.executionNote);
  }, [cancelActiveRun, code, lesson.exercise.testCases, track.executionNote, track.executionSupport]);

  const hasMcq = Boolean(lesson.exercise.mcqOptions?.length);

  const handleSubmit = useCallback(async () => {
    if (!signedIn) return;
    setSubmitting(true);
    setSubmitError(null);
    setFeedback(null);
    try {
      const outcome = await onSubmitSolution({
        lessonId: lesson.id,
        codeOrAnswer: hasMcq
          ? lesson.exercise.mcqOptions?.[mcqIdx ?? -1] ?? ''
          : code,
        mcqSelectedIndex: hasMcq ? mcqIdx ?? undefined : undefined,
        hintsUsed: revealedHints,
      });
      if (outcome.error) {
        setSubmitError(outcome.error);
      } else if (outcome.submission) {
        setFeedback(outcome.submission);
      } else {
        setSubmitError('No evaluation response was returned by the server.');
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Submission failed.');
    } finally {
      setSubmitting(false);
    }
  }, [code, hasMcq, lesson.exercise.mcqOptions, lesson.id, mcqIdx, onSubmitSolution, revealedHints, signedIn]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (hasMcq) return;
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        void handleRun();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleRun, handleSave, hasMcq]);

  const isAdvisoryResult = feedback?.verificationStatus === 'advisory_feedback';

  return (
    <section
      aria-label="Practice Workbench"
      className="relative space-y-4 rounded-sm border-2 border-[#7d5b3e]/70 bg-[var(--surface-vellum)]/65 p-4 sm:p-5 shadow-[inset_0_2px_10px_rgba(34,28,51,0.08)]"
    >
      {/* Brass corner rivets */}
      <span className="pointer-events-none absolute top-2 left-2 h-1.5 w-1.5 rounded-full bg-[#b88b4a] border border-[#221c33]/40" />
      <span className="pointer-events-none absolute top-2 right-2 h-1.5 w-1.5 rounded-full bg-[#b88b4a] border border-[#221c33]/40" />
      <span className="pointer-events-none absolute bottom-2 left-2 h-1.5 w-1.5 rounded-full bg-[#b88b4a] border border-[#221c33]/40" />
      <span className="pointer-events-none absolute bottom-2 right-2 h-1.5 w-1.5 rounded-full bg-[#b88b4a] border border-[#221c33]/40" />

      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2.5 border-b-2 border-[#7d5b3e]/45">
        <div>
          <p className="text-[10px] font-mono font-bold uppercase tracking-[0.14em] text-[#7d5b3e] dark:text-[#d4ad73]">
            Workbench · {lesson.exercise.kind.replace('_', ' ')} · {lesson.exercise.difficulty}
          </p>
          <h3 className="mt-1 font-display text-lg font-bold tracking-[-0.02em] text-ink">{lesson.exercise.title}</h3>
        </div>
        <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
          {hasMcq
            ? 'Server-verified MCQ'
            : track.executionSupport === 'browser_worker'
              ? 'Sandboxed JS (Advisory)'
              : track.executionSupport === 'html_preview'
                ? 'Sandboxed HTML'
                : 'Advisory Review'}
        </span>
      </div>

      <p className="text-[12.5px] leading-relaxed text-ink-secondary max-w-[65ch]">{lesson.exercise.prompt}</p>

      {!hasMcq && (
        <p className="font-mono text-[11px] leading-relaxed text-ink-muted">
          {track.executionSupport === 'browser_worker'
            ? 'Runs in an opaque-origin sandboxed iframe with no access to your session. Local runs are advisory only and never count as server-verified completion.'
            : track.executionNote}
        </p>
      )}

      {hasMcq ? (
        <div className="divide-y divide-[#7d5b3e]/30 border-y-2 border-[#7d5b3e]/45">
          {lesson.exercise.mcqOptions?.map((opt, idx) => {
            const active = mcqIdx === idx;
            return (
              <button
                key={`${idx}-${opt}`}
                type="button"
                onClick={() => setMcqIdx(idx)}
                className={`w-full py-3 px-2.5 text-left text-xs transition-colors cursor-pointer flex items-baseline gap-2.5 ${
                  active
                    ? 'bg-accent-soft/75 text-ink font-semibold'
                    : 'text-ink-secondary hover:text-ink hover:bg-canvas-subtle/40'
                }`}
              >
                <span className={`font-mono font-bold shrink-0 ${active ? 'text-accent' : 'text-[#7d5b3e] dark:text-[#d4ad73]'}`}>
                  {String.fromCharCode(65 + idx)}.
                </span>
                <span>{opt}</span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="space-y-3">
          {/* Timber-framed chalkboard editor */}
          <div className="overflow-hidden rounded-sm border-[3px] border-[#7d5b3e] bg-[#243d39] shadow-[inset_0_2px_12px_rgba(0,0,0,0.32)]">
            <textarea
              value={code}
              onChange={(e) => setCode(e.target.value)}
              rows={9}
              spellCheck={false}
              aria-label="Code or response editor"
              className="w-full bg-transparent p-3.5 font-mono text-xs leading-relaxed text-[#f5efe0] focus:outline-none"
            />
            <div className="flex items-center justify-between gap-2 border-t-[3px] border-[#8c6745] bg-[#5c432d] px-3 py-1">
              <span className="font-mono text-[9.5px] uppercase tracking-[0.14em] text-[#e5d4b7]/85">
                {track.name} slate
              </span>
              <span className="flex items-center gap-1.5" aria-hidden="true">
                <span className="h-1 w-6 rounded-full bg-[#f5efe0]/85" />
                <span className="h-1 w-4 rounded-full bg-[#c9e3d5]/80" />
              </span>
            </div>
          </div>
          {track.executionSupport === 'html_preview' && (
            <div className="overflow-hidden rounded-sm border-2 border-[#7d5b3e]/55 bg-white">
              <iframe
                title="Sandboxed HTML Preview"
                sandbox=""
                srcDoc={code}
                className="h-36 w-full"
              />
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-[#7d5b3e]/35 pt-3">
        {!hasMcq && (
          <button
            type="button"
            onClick={() => void handleRun()}
            disabled={running}
            className="min-h-[38px] border-b-2 border-[var(--sketch-outline)]/45 hover:border-accent inline-flex items-center gap-1.5 text-xs font-bold text-ink disabled:opacity-50 cursor-pointer"
          >
            <Play className="h-3.5 w-3.5 text-accent" />
            {running ? 'Running…' : 'Run (Ctrl+Enter)'}
          </button>
        )}
        {!hasMcq && (
          <button
            type="button"
            onClick={handleSave}
            className="min-h-[38px] border-b border-transparent hover:border-[var(--sketch-outline)]/45 inline-flex items-center gap-1.5 text-xs font-semibold text-ink-secondary hover:text-ink cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" />
            Save
          </button>
        )}
        <button
          type="button"
          onClick={() => setRevealedHints((h) => Math.min(lesson.exercise.hints.length, h + 1))}
          disabled={revealedHints >= lesson.exercise.hints.length}
          className="min-h-[38px] border-b border-transparent hover:border-amber inline-flex items-center gap-1.5 text-xs font-semibold text-ink-secondary hover:text-ink disabled:opacity-45 cursor-pointer"
        >
          <Lightbulb className="h-3.5 w-3.5 text-amber" />
          Hint ({revealedHints}/{lesson.exercise.hints.length})
        </button>
        <button
          type="button"
          onClick={() => void handleSubmit()}
          disabled={submitting || !signedIn || (hasMcq && mcqIdx === null) || (!hasMcq && code.trim().length < 2)}
          className="ml-auto min-h-[38px] rounded-[2px] border-2 border-[var(--sketch-outline)]/40 inline-flex items-center gap-1.5 bg-accent-solid hover:bg-accent-solid-hover px-4 text-xs font-bold text-white shadow-[0_2px_0_rgba(34,28,51,0.28)] active:translate-y-[1px] active:shadow-none transition-[background-color,transform] disabled:opacity-45 cursor-pointer"
        >
          <Send className="h-3.5 w-3.5" />
          {submitting ? 'Evaluating…' : signedIn ? 'Submit' : 'Sign in to submit'}
        </button>
      </div>

      {savedNote && <p className="text-[11px] font-mono font-semibold text-ink-muted">{savedNote}</p>}

      {revealedHints > 0 && (
        <div className="space-y-1 border-y border-amber/40 bg-amber/8 px-3 py-2.5">
          {lesson.exercise.hints.slice(0, revealedHints).map((hint, i) => (
            <p key={i} className="text-xs font-medium text-amber">
              Hint {i + 1}: {hint}
            </p>
          ))}
        </div>
      )}

      {(output || runError || testResults.length > 0) && (
        <div className="space-y-2 rounded-sm border-2 border-[#7d5b3e]/70 bg-[#1d2236] p-3.5 font-mono text-[11px] text-[#f5efe0]">
          <p className="text-[9.5px] font-bold uppercase tracking-[0.14em] text-[#fbbf24]">
            Advisory browser run — not server-verified grading evidence
          </p>
          {runError && <p className="text-[#fca5a5]">{runError}</p>}
          {output && <pre className="whitespace-pre-wrap text-[#e2dcf0]">{output}</pre>}
          {testResults.length > 0 && (
            <ul className="space-y-1 border-t border-white/15 pt-2">
              {testResults.map((t) => (
                <li key={t.name} className={t.passed ? 'text-[#86efac]' : 'text-[#fca5a5]'}>
                  {t.passed ? 'PASS' : 'FAIL'} · {t.name}
                  {!t.passed && t.expected ? ` (expected ${t.expected}, got ${t.actual})` : ''}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {submitError && (
        <div role="alert" className="flex items-start gap-2 border-y-2 border-danger/55 bg-danger/10 px-3.5 py-2.5 text-xs text-ink">
          <AlertTriangle className="h-4 w-4 shrink-0 text-danger mt-0.5" />
          <p className="leading-relaxed">{submitError}</p>
        </div>
      )}

      {feedback && (
        <div
          className={`border-y-2 bg-[var(--canvas)]/70 px-3.5 py-3 text-xs leading-relaxed ${
            isAdvisoryResult ? 'border-amber/60' : feedback.passed ? 'border-ok/60' : 'border-warn/60'
          }`}
        >
          <p
            className={`font-mono text-[10px] font-bold uppercase tracking-[0.12em] ${
              isAdvisoryResult ? 'text-amber' : feedback.passed ? 'text-ok' : 'text-warn'
            }`}
          >
            {isAdvisoryResult
              ? `Advisory feedback — not verified completion · ${feedback.evaluatedBy.replace('_', ' ')}`
              : `${feedback.passed ? 'Verified pass' : 'Needs revision'} · Score ${feedback.score}% · ${feedback.evaluatedBy.replace('_', ' ')}`}
          </p>
          <p className="mt-1 whitespace-pre-wrap text-ink-secondary">{feedback.feedback}</p>
        </div>
      )}
    </section>
  );
}
