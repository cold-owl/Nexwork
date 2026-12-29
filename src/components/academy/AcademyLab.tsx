import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckSquare,
  Lightbulb,
  Play,
  Save,
  Send,
  Square,
} from 'lucide-react';
import type { AcademyLanguageTrack, AcademyLesson } from '../../lib/academy';
import { isAdvisoryCodingSandboxSupported } from '../../lib/academyEvaluation';
import {
  MAX_SANDBOX_CODE_BYTES,
  validateCodeSubmissionSize,
} from '../../lib/academyExecution';
import {
  runJavascriptInIsolatedWorker,
  type SandboxTestResult,
} from '../../lib/academySandboxRunner';

export interface AcademySubmissionFeedback {
  feedback: string;
  passed: boolean;
  score: number;
  evaluatedBy: string;
  verificationStatus?: 'verified_completion' | 'advisory_feedback';
}

export interface AcademyLabSubmitOutcome {
  submission?: AcademySubmissionFeedback | null;
  verificationStatus?: 'verified_completion' | 'advisory_feedback';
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

interface ArchitectureDraft {
  components: string;
  dataFlow: string;
  tradeOffs: string;
  failureModes: string;
}

interface MiniProjectDraft {
  checkedMilestones: number[];
  artifactUrl: string;
  summary: string;
}

const EMPTY_ARCH_DRAFT: ArchitectureDraft = {
  components: '',
  dataFlow: '',
  tradeOffs: '',
  failureModes: '',
};

const EMPTY_PROJECT_DRAFT: MiniProjectDraft = {
  checkedMilestones: [],
  artifactUrl: '',
  summary: '',
};


function readJsonDraft<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return fallback;
    return { ...fallback, ...(parsed as Partial<T>) };
  } catch {
    return fallback;
  }
}

function readTextDraft(key: string, fallback: string): string {
  try {
    return window.localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function serializeArchDraft(draft: ArchitectureDraft): string {
  return [
    draft.components.trim() && `Components & Responsibilities:\n${draft.components.trim()}`,
    draft.dataFlow.trim() && `Data Flow & Interfaces:\n${draft.dataFlow.trim()}`,
    draft.tradeOffs.trim() && `Trade-offs & Scaling:\n${draft.tradeOffs.trim()}`,
    draft.failureModes.trim() && `Failure Modes & Recovery:\n${draft.failureModes.trim()}`,
  ].filter(Boolean).join('\n\n');
}

function serializeProjectDraft(draft: MiniProjectDraft, milestones: string[]): string {
  const milestoneLines = milestones.map(
    (label, idx) => `- [${draft.checkedMilestones.includes(idx) ? 'x' : ' '}] ${label}`,
  );
  return [
    draft.artifactUrl.trim() && `Artifact / Repository URL: ${draft.artifactUrl.trim()}`,
    milestoneLines.length > 0 && `Milestones (self-reported checklist):\n${milestoneLines.join('\n')}`,
    draft.summary.trim() && `Implementation Summary & Notes:\n${draft.summary.trim()}`,
  ].filter(Boolean).join('\n\n');
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function AcademyLab({ track, lesson, signedIn, onSubmitSolution }: AcademyLabProps) {
  const ex = lesson.exercise;
  // CRITICAL INVARIANT: Route strictly on the exercise kind discriminant,
  // NEVER on the presence of mcqOptions.
  const exerciseKind = ex.kind;
  const isMcq = exerciseKind === 'mcq';
  const isCoding = exerciseKind === 'coding';
  const isConceptual = exerciseKind === 'conceptual';
  const isArchitecture = exerciseKind === 'architecture_design';
  const isMiniProject = exerciseKind === 'mini_project';

  const sandboxMode = useMemo(
    () => isAdvisoryCodingSandboxSupported(track.executionSupport, ex),
    [track.executionSupport, ex],
  );
  const canRunSandbox = sandboxMode === 'js' || sandboxMode === 'html';

  const textStorageKey = `academy_draft:${lesson.id}`;
  const archStorageKey = `academy_draft:${lesson.id}:arch`;
  const projectStorageKey = `academy_draft:${lesson.id}:project`;

  const [textAnswer, setTextAnswer] = useState<string>(() => readTextDraft(textStorageKey, ex.starterCode));
  const [archDraft, setArchDraft] = useState<ArchitectureDraft>(() =>
    readJsonDraft<ArchitectureDraft>(archStorageKey, EMPTY_ARCH_DRAFT),
  );
  const [projectDraft, setProjectDraft] = useState<MiniProjectDraft>(() =>
    readJsonDraft<MiniProjectDraft>(projectStorageKey, EMPTY_PROJECT_DRAFT),
  );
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
    setTextAnswer(readTextDraft(textStorageKey, ex.starterCode));
    setArchDraft(readJsonDraft<ArchitectureDraft>(archStorageKey, EMPTY_ARCH_DRAFT));
    setProjectDraft(readJsonDraft<MiniProjectDraft>(projectStorageKey, EMPTY_PROJECT_DRAFT));
    setMcqIdx(null);
    setRevealedHints(0);
    setOutput('');
    setRunError(null);
    setTestResults([]);
    setFeedback(null);
    setSubmitError(null);
    setSavedNote(null);
    setRunning(false);
  }, [archStorageKey, cancelActiveRun, ex.starterCode, lesson.id, projectStorageKey, textStorageKey]);

  const handleSave = useCallback(() => {
    if (isMcq) return;
    try {
      if (isArchitecture) {
        window.localStorage.setItem(archStorageKey, JSON.stringify(archDraft));
      } else if (isMiniProject) {
        window.localStorage.setItem(projectStorageKey, JSON.stringify(projectDraft));
      } else {
        window.localStorage.setItem(textStorageKey, textAnswer);
      }
      setSavedNote('Draft saved locally');
      window.setTimeout(() => setSavedNote(null), 1800);
    } catch {
      setSavedNote('Local storage unavailable');
    }
  }, [archDraft, archStorageKey, isArchitecture, isMcq, isMiniProject, projectDraft, projectStorageKey, textAnswer, textStorageKey]);

  const handleRun = useCallback(async () => {
    if (!canRunSandbox) return;
    if (sandboxMode === 'js') {
      cancelActiveRun();
      setRunning(true);
      setRunError(null);
      const publicTests = ex.testCases.filter((t) => t.visibility !== 'private');
      const res = await runJavascriptInIsolatedWorker(textAnswer, publicTests, (fn) => {
        activeCleanupRef.current = fn;
      });
      activeCleanupRef.current = null;
      setOutput(res.output);
      setRunError(res.error);
      setTestResults(res.tests);
      setRunning(false);
      return;
    }
    if (sandboxMode === 'html') {
      setRunError(null);
      setOutput('Preview updated inside sandboxed iframe (scripts disabled).');
    }
  }, [canRunSandbox, cancelActiveRun, ex.testCases, sandboxMode, textAnswer]);

  const milestones = useMemo(() => ex.milestones ?? [], [ex.milestones]);
  const rubric = useMemo(
    () => (ex.rubric && ex.rubric.length > 0 ? ex.rubric : ex.evaluationCriteria),
    [ex.evaluationCriteria, ex.rubric],
  );
  const publicTests = useMemo(
    () => ex.testCases.filter((t) => t.visibility !== 'private'),
    [ex.testCases],
  );

  const composedResponse = useMemo(() => {
    if (isMcq) return ex.mcqOptions?.[mcqIdx ?? -1] ?? '';
    if (isArchitecture) return serializeArchDraft(archDraft);
    if (isMiniProject) return serializeProjectDraft(projectDraft, milestones);
    return textAnswer;
  }, [archDraft, ex.mcqOptions, isArchitecture, isMcq, isMiniProject, mcqIdx, milestones, projectDraft, textAnswer]);

  const submissionSizeCheck = useMemo(
    () => validateCodeSubmissionSize(composedResponse),
    [composedResponse],
  );

  const canSubmit = useMemo(() => {
    if (submitting || !signedIn || !submissionSizeCheck.ok) return false;
    if (isMcq) return mcqIdx !== null && Boolean(ex.mcqOptions?.length);
    if (isMiniProject) return projectDraft.summary.trim().length >= 2 || projectDraft.artifactUrl.trim().length >= 8;
    return composedResponse.trim().length >= 2;
  }, [composedResponse, ex.mcqOptions?.length, isMcq, isMiniProject, mcqIdx, projectDraft.artifactUrl, projectDraft.summary, signedIn, submissionSizeCheck.ok, submitting]);

  const handleSubmit = useCallback(async () => {
    if (!signedIn) return;
    setSubmitting(true);
    setSubmitError(null);
    setFeedback(null);
    try {
      const outcome = await onSubmitSolution({
        lessonId: lesson.id,
        codeOrAnswer: composedResponse,
        // Never send mcqSelectedIndex on any non-MCQ exercise.
        mcqSelectedIndex: isMcq ? mcqIdx ?? undefined : undefined,
        hintsUsed: revealedHints,
      });
      if (outcome.error) {
        setSubmitError(outcome.error);
      } else if (outcome.submission) {
        setFeedback({
          ...outcome.submission,
          verificationStatus: outcome.verificationStatus ?? outcome.submission.verificationStatus,
        });
      } else {
        setSubmitError('No evaluation response was returned by the server.');
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Submission failed.');
    } finally {
      setSubmitting(false);
    }
  }, [composedResponse, isMcq, lesson.id, mcqIdx, onSubmitSolution, revealedHints, signedIn]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isMcq) return;
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && canRunSandbox) {
        e.preventDefault();
        void handleRun();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canRunSandbox, handleRun, handleSave, isMcq]);

  const toggleMilestone = (index: number) => {
    setProjectDraft((prev) => {
      const next = prev.checkedMilestones.includes(index)
        ? prev.checkedMilestones.filter((item) => item !== index)
        : [...prev.checkedMilestones, index].sort((a, b) => a - b);
      return { ...prev, checkedMilestones: next };
    });
  };

  const modeBadge = (() => {
    switch (exerciseKind) {
      case 'mcq':
        return 'Server-verified MCQ';
      case 'coding':
        if (sandboxMode === 'js') return 'Coding Lab · Isolated Web Worker (Advisory)';
        if (sandboxMode === 'html') return 'Coding Lab · Sandboxed HTML';
        return 'Coding Lab · Advisory Review';
      case 'conceptual':
        return 'Conceptual · Rubric Review';
      case 'architecture_design':
        return 'Architecture Design · Rubric Review';
      case 'mini_project':
        return 'Mini-Project · Deliverables Review';
      default:
        return 'Advisory Review';
    }
  })();

  const isAdvisoryResult = feedback?.verificationStatus === 'advisory_feedback';

  return (
    <section
      aria-label="Practice Workbench"
      data-exercise-kind={exerciseKind}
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
            Workbench · {exerciseKind.replace(/_/g, ' ')} · {ex.difficulty}
          </p>
          <h3 className="mt-1 font-display text-lg font-bold tracking-[-0.02em] text-ink">{ex.title}</h3>
        </div>
        <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
          {modeBadge}
        </span>
      </div>

      <p className="text-[12.5px] leading-relaxed text-ink-secondary max-w-[68ch]">{ex.prompt}</p>

      {/* --- 1. MCQ WORKSPACE --- */}
      {isMcq && (
        ex.mcqOptions?.length ? (
          <div className="divide-y divide-[#7d5b3e]/30 border-y-2 border-[#7d5b3e]/45" role="radiogroup" aria-label="Answer options">
            {ex.mcqOptions.map((opt, idx) => {
              const active = mcqIdx === idx;
              return (
                <button
                  key={`${idx}-${opt}`}
                  type="button"
                  role="radio"
                  aria-checked={active}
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
          <p className="border-y border-amber/45 py-3 text-xs text-ink-secondary">
            This multiple-choice question has no answer options available. Regenerate your curriculum plan to repair it.
          </p>
        )
      )}

      {/* --- 2. CODING WORKSPACE --- */}
      {isCoding && (
        <div className="space-y-3">
          {ex.expectedBehavior && (
            <div className="border-l-2 border-accent pl-3 py-0.5 text-xs">
              <p className="font-mono text-[9.5px] font-bold uppercase tracking-[0.12em] text-accent">Expected Behavior</p>
              <p className="mt-0.5 text-ink-secondary leading-relaxed max-w-[68ch]">{ex.expectedBehavior}</p>
            </div>
          )}
          <p className="font-mono text-[11px] leading-relaxed text-ink-muted">
            {sandboxMode === 'js'
              ? 'Local Run uses a sandboxed opaque-origin frame and a terminable Worker. The code cannot read application storage or call application APIs; results are advisory and never count as server-verified completion.'
              : sandboxMode === 'html'
                ? 'HTML preview renders inside a restricted iframe with scripts disabled. Submissions receive advisory rubric feedback.'
                : 'No isolated server-side code execution service is configured for this language. Arbitrary learner code is never executed in the API Worker; submissions receive advisory rubric feedback.'}
          </p>
          <div className="overflow-hidden rounded-sm border-[3px] border-[#7d5b3e] bg-[#243d39] shadow-[inset_0_2px_12px_rgba(0,0,0,0.32)]">
            <textarea
              value={textAnswer}
              onChange={(e) => setTextAnswer(e.target.value)}
              rows={10}
              spellCheck={false}
              aria-label="Coding solution editor"
              className="w-full bg-transparent p-3.5 font-mono text-xs leading-relaxed text-[#f5efe0] focus:outline-none"
            />
            <div className="flex items-center justify-between gap-2 border-t-[3px] border-[#8c6745] bg-[#5c432d] px-3 py-1">
              <span className="font-mono text-[9.5px] uppercase tracking-[0.14em] text-[#e5d4b7]/85">
                {ex.language || track.name} editor ·{' '}
                {submissionSizeCheck.ok
                  ? `${submissionSizeCheck.bytes.toLocaleString()} / ${MAX_SANDBOX_CODE_BYTES.toLocaleString()} bytes`
                  : submissionSizeCheck.error}
              </span>
              <span className="flex items-center gap-1.5" aria-hidden="true">
                <span className="h-1 w-6 rounded-full bg-[#f5efe0]/85" />
                <span className="h-1 w-4 rounded-full bg-[#c9e3d5]/80" />
              </span>
            </div>
          </div>
          {!submissionSizeCheck.ok && (
            <p role="alert" className="font-mono text-[11px] font-semibold text-danger">
              {submissionSizeCheck.error}
            </p>
          )}

          {sandboxMode === 'html' && (
            <div className="overflow-hidden rounded-sm border-2 border-[#7d5b3e]/55 bg-white">
              <iframe
                title="Sandboxed HTML Preview"
                sandbox=""
                srcDoc={textAnswer}
                className="h-36 w-full"
              />
            </div>
          )}

          {(publicTests.length > 0 || (ex.privateTestCount ?? 0) > 0) && (
            <div className="space-y-1.5 border-t border-[#7d5b3e]/30 pt-2.5 text-xs">
              <p className="font-mono text-[9.5px] font-bold uppercase tracking-[0.12em] text-ink-muted">
                Sample checks ({publicTests.length} public{ex.privateTestCount ? ` · ${ex.privateTestCount} private server-held` : ''})
              </p>
              {publicTests.length > 0 && (
                <ul className="divide-y divide-line font-mono text-[11px] text-ink-secondary">
                  {publicTests.map((t) => (
                    <li key={t.name} className="py-1.5 flex flex-wrap justify-between gap-2">
                      <span>{t.name}: <code className="text-ink">{t.expression}</code></span>
                      <span className="text-ink-muted">expect {t.expected}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {/* --- 3. CONCEPTUAL WORKSPACE --- */}
      {isConceptual && (
        <div className="space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <label htmlFor={`conceptual-${lesson.id}`} className="font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[#7d5b3e] dark:text-[#d4ad73]">
              Your Explanation &amp; Reasoning
            </label>
            <span className="font-mono text-[10px] text-ink-muted tabular-nums">
              {countWords(textAnswer)} words
            </span>
          </div>
          <textarea
            id={`conceptual-${lesson.id}`}
            value={textAnswer}
            onChange={(e) => setTextAnswer(e.target.value)}
            rows={7}
            placeholder="Explain the core idea clearly, including why it works and one concrete trade-off or example…"
            className="w-full rounded-sm border-2 border-[#7d5b3e]/50 bg-canvas/90 p-3.5 text-[13px] leading-relaxed text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
          />
          <p className="font-mono text-[10.5px] text-ink-muted">
            Reviewed against the lesson rubric as advisory feedback — model answers stay server-side.
          </p>
        </div>
      )}

      {/* --- 4. ARCHITECTURE DESIGN WORKSPACE --- */}
      {isArchitecture && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-y border-[#7d5b3e]/35 py-3 text-xs">
            <div>
              <p className="font-mono text-[9.5px] font-bold uppercase tracking-[0.12em] text-accent">Requirements</p>
              <ul className="mt-1.5 list-disc pl-4 space-y-1 text-ink-secondary">
                {(ex.requirements?.length ? ex.requirements : ['Satisfy the stated system problem']).map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
            <div>
              <p className="font-mono text-[9.5px] font-bold uppercase tracking-[0.12em] text-amber">Constraints</p>
              <ul className="mt-1.5 list-disc pl-4 space-y-1 text-ink-secondary">
                {(ex.constraints?.length ? ex.constraints : ['Explicitly document key trade-offs']).map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <label className="space-y-1 block">
              <span className="font-mono text-[9.5px] font-bold uppercase tracking-[0.1em] text-ink-muted">Components &amp; Responsibilities</span>
              <textarea
                rows={4}
                value={archDraft.components}
                onChange={(e) => setArchDraft((prev) => ({ ...prev, components: e.target.value }))}
                placeholder="Services, storage engines, queues, and boundary owners…"
                className="w-full rounded-sm border-2 border-[#7d5b3e]/45 bg-canvas/90 p-2.5 text-xs leading-relaxed text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
              />
            </label>
            <label className="space-y-1 block">
              <span className="font-mono text-[9.5px] font-bold uppercase tracking-[0.1em] text-ink-muted">Data Flow &amp; Interfaces</span>
              <textarea
                rows={4}
                value={archDraft.dataFlow}
                onChange={(e) => setArchDraft((prev) => ({ ...prev, dataFlow: e.target.value }))}
                placeholder="Request/write paths, contracts, caching, and read models…"
                className="w-full rounded-sm border-2 border-[#7d5b3e]/45 bg-canvas/90 p-2.5 text-xs leading-relaxed text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
              />
            </label>
            <label className="space-y-1 block">
              <span className="font-mono text-[9.5px] font-bold uppercase tracking-[0.1em] text-ink-muted">Trade-offs &amp; Scaling</span>
              <textarea
                rows={3}
                value={archDraft.tradeOffs}
                onChange={(e) => setArchDraft((prev) => ({ ...prev, tradeOffs: e.target.value }))}
                placeholder="Consistency vs latency, bottlenecks, and chosen compromises…"
                className="w-full rounded-sm border-2 border-[#7d5b3e]/45 bg-canvas/90 p-2.5 text-xs leading-relaxed text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
              />
            </label>
            <label className="space-y-1 block">
              <span className="font-mono text-[9.5px] font-bold uppercase tracking-[0.1em] text-ink-muted">Failure Modes &amp; Recovery</span>
              <textarea
                rows={3}
                value={archDraft.failureModes}
                onChange={(e) => setArchDraft((prev) => ({ ...prev, failureModes: e.target.value }))}
                placeholder="Timeouts, retries, backpressure, partial outages, and rollback…"
                className="w-full rounded-sm border-2 border-[#7d5b3e]/45 bg-canvas/90 p-2.5 text-xs leading-relaxed text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
              />
            </label>
          </div>
          <p className="font-mono text-[10.5px] text-ink-muted">
            Architecture submissions receive advisory rubric feedback — never claimed as verified runtime performance.
          </p>
        </div>
      )}

      {/* --- 5. MINI-PROJECT WORKSPACE --- */}
      {isMiniProject && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-y border-[#7d5b3e]/35 py-3 text-xs">
            <div>
              <p className="font-mono text-[9.5px] font-bold uppercase tracking-[0.12em] text-accent">Deliverables</p>
              <ul className="mt-1.5 list-disc pl-4 space-y-1 text-ink-secondary">
                {(ex.deliverables?.length ? ex.deliverables : ['Working solution and short README notes']).map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
            <div>
              <p className="font-mono text-[9.5px] font-bold uppercase tracking-[0.12em] text-ok">Acceptance Criteria</p>
              <ul className="mt-1.5 list-disc pl-4 space-y-1 text-ink-secondary">
                {(ex.acceptanceCriteria?.length ? ex.acceptanceCriteria : rubric).map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          </div>

          {milestones.length > 0 && (
            <div className="space-y-1.5">
              <p className="font-mono text-[9.5px] font-bold uppercase tracking-[0.12em] text-ink-muted">
                Milestone Checklist (local planning notes · {projectDraft.checkedMilestones.length}/{milestones.length})
              </p>
              <ul className="divide-y divide-line border-y border-line">
                {milestones.map((m, idx) => {
                  const checked = projectDraft.checkedMilestones.includes(idx);
                  return (
                    <li key={`${idx}-${m}`}>
                      <button
                        type="button"
                        onClick={() => toggleMilestone(idx)}
                        className="flex w-full items-start gap-2.5 py-2 text-left text-xs cursor-pointer hover:bg-canvas-subtle/35 transition-colors"
                      >
                        {checked
                          ? <CheckSquare className="h-4 w-4 shrink-0 text-ok mt-0.5" />
                          : <Square className="h-4 w-4 shrink-0 text-ink-muted mt-0.5" />}
                        <span className={checked ? 'text-ink-muted line-through' : 'text-ink-secondary'}>{m}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          <label className="space-y-1 block">
            <span className="font-mono text-[9.5px] font-bold uppercase tracking-[0.1em] text-ink-muted">
              Repository or Artifact Link (optional)
            </span>
            <input
              type="url"
              value={projectDraft.artifactUrl}
              onChange={(e) => setProjectDraft((prev) => ({ ...prev, artifactUrl: e.target.value }))}
              placeholder="https://github.com/you/project-name"
              className="w-full rounded-sm border-2 border-[#7d5b3e]/45 bg-canvas/90 px-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
            />
          </label>

          <label className="space-y-1 block">
            <span className="font-mono text-[9.5px] font-bold uppercase tracking-[0.1em] text-ink-muted">
              Implementation Summary, Evidence &amp; Reflections
            </span>
            <textarea
              rows={6}
              value={projectDraft.summary}
              onChange={(e) => setProjectDraft((prev) => ({ ...prev, summary: e.target.value }))}
              placeholder="Summarize what you built, how it satisfies each acceptance criterion, key trade-offs, and tests you ran locally…"
              className="w-full rounded-sm border-2 border-[#7d5b3e]/45 bg-canvas/90 p-3 text-xs leading-relaxed text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
            />
          </label>
        </div>
      )}

      {/* --- 6. LEGACY NON-MCQ FALLBACK (debugging / code_reading / algorithm / portfolio_project) --- */}
      {!isMcq && !isCoding && !isConceptual && !isArchitecture && !isMiniProject && (
        <div className="space-y-3">
          <p className="font-mono text-[11px] leading-relaxed text-ink-muted">
            {track.executionNote}
          </p>
          <div className="overflow-hidden rounded-sm border-[3px] border-[#7d5b3e] bg-[#243d39] shadow-[inset_0_2px_12px_rgba(0,0,0,0.32)]">
            <textarea
              value={textAnswer}
              onChange={(e) => setTextAnswer(e.target.value)}
              rows={8}
              spellCheck={false}
              aria-label="Response editor"
              className="w-full bg-transparent p-3.5 font-mono text-xs leading-relaxed text-[#f5efe0] focus:outline-none"
            />
            <div className="flex items-center justify-between gap-2 border-t-[3px] border-[#8c6745] bg-[#5c432d] px-3 py-1">
              <span className="font-mono text-[9.5px] uppercase tracking-[0.14em] text-[#e5d4b7]/85">
                {track.name} slate
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Rubric visibility for non-MCQ exercises */}
      {!isMcq && rubric.length > 0 && (
        <div className="border-t border-[#7d5b3e]/25 pt-2.5">
          <p className="font-mono text-[9.5px] font-bold uppercase tracking-[0.12em] text-ink-muted">
            Evaluation Rubric
          </p>
          <ul className="mt-1 list-disc pl-4 space-y-0.5 text-[11.5px] text-ink-secondary">
            {rubric.map((criterion) => (
              <li key={criterion}>{criterion}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-[#7d5b3e]/35 pt-3">
        {canRunSandbox && (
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
        {!isMcq && (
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
          onClick={() => setRevealedHints((h) => Math.min(ex.hints.length, h + 1))}
          disabled={revealedHints >= ex.hints.length}
          className="min-h-[38px] border-b border-transparent hover:border-amber inline-flex items-center gap-1.5 text-xs font-semibold text-ink-secondary hover:text-ink disabled:opacity-45 cursor-pointer"
        >
          <Lightbulb className="h-3.5 w-3.5 text-amber" />
          Hint ({revealedHints}/{ex.hints.length})
        </button>
        <button
          type="button"
          onClick={() => void handleSubmit()}
          disabled={!canSubmit}
          className="ml-auto min-h-[38px] rounded-[2px] border-2 border-[var(--sketch-outline)]/40 inline-flex items-center gap-1.5 bg-accent-solid hover:bg-accent-solid-hover px-4 text-xs font-bold text-white shadow-[0_2px_0_rgba(34,28,51,0.28)] active:translate-y-[1px] active:shadow-none transition-[background-color,transform] disabled:opacity-45 cursor-pointer"
        >
          <Send className="h-3.5 w-3.5" />
          {submitting
            ? 'Evaluating…'
            : !signedIn
              ? 'Sign in to submit'
              : isMcq
                ? 'Check Answer'
                : 'Submit for Review'}
        </button>
      </div>

      {savedNote && <p className="text-[11px] font-mono font-semibold text-ink-muted">{savedNote}</p>}

      {revealedHints > 0 && (
        <div className="space-y-1 border-y border-amber/40 bg-amber/8 px-3 py-2.5">
          {ex.hints.slice(0, revealedHints).map((hint, i) => (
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
              ? `Advisory feedback — not verified completion · ${feedback.evaluatedBy.replace(/_/g, ' ')}`
              : `${feedback.passed ? 'Verified pass' : 'Needs revision'} · Score ${feedback.score}% · ${feedback.evaluatedBy.replace(/_/g, ' ')}`}
          </p>
          <p className="mt-1 whitespace-pre-wrap text-ink-secondary">{feedback.feedback}</p>
        </div>
      )}
    </section>
  );
}
