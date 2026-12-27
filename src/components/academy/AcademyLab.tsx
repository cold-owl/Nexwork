import { useCallback, useEffect, useRef, useState } from 'react';
import { Lightbulb, Play, Save, Send } from 'lucide-react';
import type { AcademyLanguageTrack, AcademyLesson } from '../../lib/academy';

interface WorkerTestResult {
  name: string;
  passed: boolean;
  actual?: string;
  expected?: string;
}

interface AcademyLabProps {
  track: AcademyLanguageTrack;
  lesson: AcademyLesson;
  signedIn: boolean;
  onSubmitSolution: (payload: {
    lessonId: string;
    codeOrAnswer: string;
    mcqSelectedIndex?: number;
    workerTestResults?: Array<{ name: string; passed: boolean }>;
    hintsUsed: number;
  }) => Promise<{ feedback: string; passed: boolean; score: number; evaluatedBy: string } | null>;
}

const SANDBOX_TIMEOUT_MS = 2000;

/** Isolated Blob Web Worker runner for JavaScript with no DOM/network access */
function runJavascriptInWorker(
  code: string,
  testCases: Array<{ name: string; expression: string; expected: string }>,
): Promise<{ output: string; tests: WorkerTestResult[]; error: string | null }> {
  return new Promise((resolve) => {
    const workerSrc = `
      self.onmessage = function(e) {
        const logs = [];
        const fakeConsole = {
          log: function() { logs.push(Array.prototype.slice.call(arguments).map(String).join(' ')); },
          warn: function() { logs.push(Array.prototype.slice.call(arguments).map(String).join(' ')); },
          error: function() { logs.push(Array.prototype.slice.call(arguments).map(String).join(' ')); },
        };
        try {
          const fn = new Function('console', '"use strict";\\n' + e.data.code + '\\n;return { solve: typeof solve === "function" ? solve : undefined };');
          const exported = fn(fakeConsole);
          const tests = [];
          for (const tc of e.data.tests) {
            try {
              const evalFn = new Function('solve', '"use strict"; return (' + tc.expression + ');');
              const actualVal = evalFn(exported.solve);
              const actualStr = JSON.stringify(actualVal);
              tests.push({
                name: tc.name,
                passed: String(actualVal) === tc.expected || actualStr === tc.expected,
                actual: actualStr ?? String(actualVal),
                expected: tc.expected,
              });
            } catch (err) {
              tests.push({ name: tc.name, passed: false, actual: String(err), expected: tc.expected });
            }
          }
          self.postMessage({ ok: true, output: logs.join('\\n'), tests });
        } catch (err) {
          self.postMessage({ ok: false, output: logs.join('\\n'), tests: [], error: String(err) });
        }
      };
    `;
    const blob = new Blob([workerSrc], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url);
    let settled = false;

    const cleanup = () => {
      worker.terminate();
      URL.revokeObjectURL(url);
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        output: '',
        tests: [],
        error: `Execution stopped after ${SANDBOX_TIMEOUT_MS}ms timeout (check for infinite loops).`,
      });
    }, SANDBOX_TIMEOUT_MS);

    worker.onmessage = (event) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      const data = event.data as { ok: boolean; output: string; tests: WorkerTestResult[]; error?: string };
      resolve({
        output: data.output || '',
        tests: data.tests || [],
        error: data.ok ? null : data.error ?? 'Runtime error',
      });
    };

    worker.onerror = (err) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      resolve({ output: '', tests: [], error: err.message || 'Sandbox worker error.' });
    };

    worker.postMessage({ code, tests: testCases });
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
  const [testResults, setTestResults] = useState<WorkerTestResult[]>([]);
  const [running, setRunning] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    feedback: string;
    passed: boolean;
    score: number;
    evaluatedBy: string;
  } | null>(null);

  const prevLessonRef = useRef(lesson.id);
  useEffect(() => {
    if (prevLessonRef.current === lesson.id) return;
    prevLessonRef.current = lesson.id;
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
    setSavedNote(null);
  }, [lesson.id, lesson.exercise.starterCode, storageKey]);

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
      setRunning(true);
      setRunError(null);
      const res = await runJavascriptInWorker(code, lesson.exercise.testCases);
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
  }, [code, lesson.exercise.testCases, track.executionNote, track.executionSupport]);

  const handleSubmit = useCallback(async () => {
    if (!signedIn) return;
    setSubmitting(true);
    let latestTests = testResults;
    if (track.executionSupport === 'browser_worker' && lesson.exercise.testCases.length > 0 && testResults.length === 0) {
      const res = await runJavascriptInWorker(code, lesson.exercise.testCases);
      latestTests = res.tests;
      setTestResults(res.tests);
      setOutput(res.output);
      setRunError(res.error);
    }
    const result = await onSubmitSolution({
      lessonId: lesson.id,
      codeOrAnswer: lesson.exercise.mcqOptions
        ? lesson.exercise.mcqOptions[mcqIdx ?? -1] ?? ''
        : code,
      mcqSelectedIndex: lesson.exercise.mcqOptions ? mcqIdx ?? undefined : undefined,
      workerTestResults:
        track.executionSupport === 'browser_worker'
          ? latestTests.map((t) => ({ name: t.name, passed: t.passed }))
          : undefined,
      hintsUsed: revealedHints,
    });
    if (result) setFeedback(result);
    setSubmitting(false);
  }, [code, lesson.exercise.mcqOptions, lesson.exercise.testCases, lesson.id, mcqIdx, onSubmitSolution, revealedHints, signedIn, testResults, track.executionSupport]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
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
  }, [handleRun, handleSave]);

  const hasMcq = Boolean(lesson.exercise.mcqOptions?.length);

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
          {track.executionSupport === 'browser_worker'
            ? 'JS Web Worker'
            : track.executionSupport === 'html_preview'
              ? 'Sandboxed HTML'
              : 'Local Rubric'}
        </span>
      </div>

      <p className="text-[12.5px] leading-relaxed text-ink-secondary max-w-[65ch]">{lesson.exercise.prompt}</p>

      {track.executionSupport === 'guidance_only' && (
        <p className="font-mono text-[11px] leading-relaxed text-ink-muted">
          Note — {track.executionNote}
        </p>
      )}

      {hasMcq ? (
        <div className="divide-y divide-[#7d5b3e]/25 border border-[#7d5b3e]/45 bg-[var(--canvas)]/65 rounded-[2px]">
          {lesson.exercise.mcqOptions?.map((opt, idx) => {
            const active = mcqIdx === idx;
            return (
              <button
                key={opt}
                type="button"
                onClick={() => setMcqIdx(idx)}
                className={`w-full py-3 px-3 text-left text-xs transition-colors cursor-pointer ${
                  active
                    ? 'bg-accent-soft text-ink font-semibold'
                    : 'text-ink-secondary hover:text-ink hover:bg-canvas-subtle/50'
                }`}
              >
                <span className="mr-2.5 font-mono font-bold text-accent">{String.fromCharCode(65 + idx)}.</span>
                {opt}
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
              aria-label="Code editor"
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
          disabled={submitting || !signedIn || (hasMcq && mcqIdx === null)}
          className="ml-auto min-h-[40px] rounded inline-flex items-center gap-1.5 bg-accent-solid hover:bg-accent-solid-hover px-4 text-xs font-bold text-white disabled:opacity-45 cursor-pointer"
        >
          <Send className="h-3.5 w-3.5" />
          {submitting ? 'Evaluating…' : signedIn ? 'Submit' : 'Sign in to submit'}
        </button>
      </div>

      {savedNote && <p className="text-[11px] font-mono font-semibold text-ink-muted">{savedNote}</p>}

      {revealedHints > 0 && (
        <div className="space-y-1 border-l-[3px] border-amber bg-amber/10 px-3 py-2">
          {lesson.exercise.hints.slice(0, revealedHints).map((hint, i) => (
            <p key={i} className="text-xs font-medium text-amber">
              Hint {i + 1}: {hint}
            </p>
          ))}
        </div>
      )}

      {(output || runError || testResults.length > 0) && (
        <div className="space-y-2 rounded-sm border-2 border-[#7d5b3e]/70 bg-[#1d2236] p-3.5 font-mono text-[11px] text-[#f5efe0]">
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

      {feedback && (
        <div className={`border-l-[4px] bg-[var(--canvas)]/75 px-4 py-3 text-xs leading-relaxed ${feedback.passed ? 'border-ok' : 'border-warn'}`}>
          <p className={`font-mono text-[10px] font-bold uppercase tracking-[0.12em] ${feedback.passed ? 'text-ok' : 'text-warn'}`}>
            {feedback.passed ? 'Passed' : 'Needs revision'} · Score {feedback.score}% · {feedback.evaluatedBy.replace('_', ' ')}
          </p>
          <p className="mt-1 whitespace-pre-wrap text-ink-secondary">{feedback.feedback}</p>
        </div>
      )}
    </section>
  );
}
