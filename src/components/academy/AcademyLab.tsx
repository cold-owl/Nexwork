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
    <div className="space-y-3 border border-white/10 bg-[#121526]/92 p-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[10px] font-mono uppercase tracking-[0.14em] text-[#a78bfa]">
            {lesson.exercise.kind.replace('_', ' ')} · {lesson.exercise.difficulty}
          </p>
          <h3 className="mt-1 text-sm font-medium text-[#f1f0f7]">{lesson.exercise.title}</h3>
        </div>
        <span className="border border-white/12 px-2 py-0.5 font-mono text-[10px] uppercase text-[#b9c1e0]">
          {track.executionSupport === 'browser_worker'
            ? 'JS Web Worker'
            : track.executionSupport === 'html_preview'
              ? 'Sandboxed HTML'
              : 'Local Rubric'}
        </span>
      </div>

      <p className="text-xs leading-relaxed text-[#c6cde4]">{lesson.exercise.prompt}</p>

      {track.executionSupport === 'guidance_only' && (
        <p className="border-l-2 border-[#a78bfa]/70 pl-2.5 text-[11px] leading-relaxed text-[#9da7cb]">
          {track.executionNote}
        </p>
      )}

      {hasMcq ? (
        <div className="space-y-1.5">
          {lesson.exercise.mcqOptions?.map((opt, idx) => {
            const active = mcqIdx === idx;
            return (
              <button
                key={opt}
                type="button"
                onClick={() => setMcqIdx(idx)}
                className={`w-full border px-3 py-2 text-left text-xs transition-colors ${
                  active
                    ? 'border-[#a78bfa] bg-[#241f44] text-[#f1f0f7]'
                    : 'border-white/10 bg-[#0d101f] text-[#c6cde4] hover:border-white/25'
                }`}
              >
                <span className="mr-2 font-mono text-[#9da7cb]">{String.fromCharCode(65 + idx)}.</span>
                {opt}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="space-y-2">
          <textarea
            value={code}
            onChange={(e) => setCode(e.target.value)}
            rows={9}
            spellCheck={false}
            aria-label="Code editor"
            className="w-full border border-white/12 bg-[#0c0f1d] p-3 font-mono text-xs leading-relaxed text-[#eef0fb] focus:border-[#a78bfa] focus:outline-none"
          />
          {track.executionSupport === 'html_preview' && (
            <div className="border border-white/12 bg-white">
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

      <div className="flex flex-wrap items-center gap-2">
        {!hasMcq && (
          <button
            type="button"
            onClick={() => void handleRun()}
            disabled={running}
            className="inline-flex items-center gap-1.5 border border-[#a78bfa]/70 bg-[#27214a] px-3 py-1.5 text-xs font-medium text-[#f1f0f7] hover:bg-[#322a5e] disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            {running ? 'Running…' : 'Run (Ctrl+Enter)'}
          </button>
        )}
        {!hasMcq && (
          <button
            type="button"
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 border border-white/12 bg-[#161a30] px-2.5 py-1.5 text-xs text-[#c6cde4] hover:border-white/25"
          >
            <Save className="h-3.5 w-3.5" />
            Save
          </button>
        )}
        <button
          type="button"
          onClick={() => setRevealedHints((h) => Math.min(lesson.exercise.hints.length, h + 1))}
          disabled={revealedHints >= lesson.exercise.hints.length}
          className="inline-flex items-center gap-1.5 border border-white/12 bg-[#161a30] px-2.5 py-1.5 text-xs text-[#c6cde4] hover:border-white/25 disabled:opacity-45"
        >
          <Lightbulb className="h-3.5 w-3.5 text-[#f6d598]" />
          Hint ({revealedHints}/{lesson.exercise.hints.length})
        </button>
        <button
          type="button"
          onClick={() => void handleSubmit()}
          disabled={submitting || !signedIn || (hasMcq && mcqIdx === null)}
          className="ml-auto inline-flex items-center gap-1.5 border border-[#c4b5fd]/60 bg-[#3a2f6e] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#493b88] disabled:opacity-45"
        >
          <Send className="h-3.5 w-3.5" />
          {submitting ? 'Evaluating…' : signedIn ? 'Submit' : 'Sign in to submit'}
        </button>
      </div>

      {savedNote && <p className="text-[11px] font-mono text-[#a7b0cf]">{savedNote}</p>}

      {revealedHints > 0 && (
        <div className="space-y-1 border-t border-white/10 pt-2.5">
          {lesson.exercise.hints.slice(0, revealedHints).map((hint, i) => (
            <p key={i} className="text-xs text-[#e8d5a8]">
              Hint {i + 1}: {hint}
            </p>
          ))}
        </div>
      )}

      {(output || runError || testResults.length > 0) && (
        <div className="space-y-2 border border-white/10 bg-[#0b0e1b] p-2.5 font-mono text-[11px]">
          {runError && <p className="text-[#fca5a5]">{runError}</p>}
          {output && <pre className="whitespace-pre-wrap text-[#c6cde4]">{output}</pre>}
          {testResults.length > 0 && (
            <ul className="space-y-1 border-t border-white/10 pt-2">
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
        <div
          className={`border p-2.5 text-xs leading-relaxed ${
            feedback.passed
              ? 'border-[#86efac]/40 bg-[#10251c] text-[#d1fae5]'
              : 'border-[#fbbf24]/40 bg-[#272010] text-[#fef3c7]'
          }`}
        >
          <p className="font-mono text-[10px] uppercase tracking-[0.12em]">
            {feedback.passed ? 'Passed' : 'Needs revision'} · Score {feedback.score}% · {feedback.evaluatedBy.replace('_', ' ')}
          </p>
          <p className="mt-1 whitespace-pre-wrap">{feedback.feedback}</p>
        </div>
      )}
    </div>
  );
}
