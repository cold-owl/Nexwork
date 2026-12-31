import { useState } from 'react';
import { Eye, History, RotateCcw, X } from 'lucide-react';
import { LEARNING_STAGE_LABEL, getGoalById } from '../../lib/academy';
import type {
  AcademyInspectedPlan,
  AcademyPlanHistoryItem,
  AcademyPlanProfileSnapshot,
} from '../../lib/academyPlanHistory';

export type PlanHistoryViewState = 'idle' | 'loading' | 'loaded' | 'error' | 'unauthorized';

interface AcademyPlanHistoryProps {
  signedIn: boolean;
  historyState: PlanHistoryViewState;
  historyError: string | null;
  plans: AcademyPlanHistoryItem[];
  inspectingPlanId: string | null;
  inspectedPlan: AcademyInspectedPlan | null;
  inspectError: string | null;
  restoringPlanId: string | null;
  restoreMessage: string | null;
  restoreError: string | null;
  onRefresh: () => void;
  onInspect: (planId: string) => void;
  onCloseInspect: () => void;
  onRestore: (planId: string) => Promise<void>;
}

const EXPERIENCE_LABEL: Record<AcademyPlanProfileSnapshot['experienceLevel'], string> = {
  beginner: 'Beginner',
  intermediate: 'Intermediate',
  advanced: 'Advanced',
};

const PACE_LABEL: Record<AcademyPlanProfileSnapshot['pace'], string> = {
  relaxed: 'Relaxed',
  steady: 'Steady',
  intensive: 'Intensive',
};

const STYLE_LABEL: Record<AcademyPlanProfileSnapshot['explanationStyle'], string> = {
  step_by_step: 'Step by step',
  visual_analogies: 'Visual analogies',
  concise_technical: 'Concise technical',
  code_first: 'Code first',
};

function formatDate(iso: string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return iso || 'Unknown date';
  return new Date(parsed).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function ProfileSnapshotDetails({ snapshot }: { snapshot: AcademyPlanProfileSnapshot | null }) {
  if (!snapshot) {
    return (
      <p className="text-[11px] text-ink-muted italic">
        Profile snapshot unavailable (recorded before per-version snapshots were enabled).
      </p>
    );
  }
  const goal = getGoalById(snapshot.goalId);
  const goalText = goal && goal.id === snapshot.goalId ? goal.title : snapshot.goalId;
  return (
    <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-5 gap-y-1.5 text-[11px] text-ink-secondary">
      <div>
        <dt className="inline font-mono text-[10px] uppercase tracking-[0.08em] text-ink-muted">Goal: </dt>
        <dd className="inline text-ink">{goalText}</dd>
      </div>
      <div>
        <dt className="inline font-mono text-[10px] uppercase tracking-[0.08em] text-ink-muted">Level: </dt>
        <dd className="inline text-ink">{EXPERIENCE_LABEL[snapshot.experienceLevel]}</dd>
      </div>
      <div>
        <dt className="inline font-mono text-[10px] uppercase tracking-[0.08em] text-ink-muted">Pace: </dt>
        <dd className="inline text-ink">
          {PACE_LABEL[snapshot.pace]} · {snapshot.dailyMinutes} min/day
        </dd>
      </div>
      <div>
        <dt className="inline font-mono text-[10px] uppercase tracking-[0.08em] text-ink-muted">Style: </dt>
        <dd className="inline text-ink">{STYLE_LABEL[snapshot.explanationStyle]}</dd>
      </div>
      <div className="sm:col-span-2 lg:col-span-2">
        <dt className="inline font-mono text-[10px] uppercase tracking-[0.08em] text-ink-muted">Targets: </dt>
        <dd className="inline text-ink">
          {snapshot.targetLanguages.length > 0 ? snapshot.targetLanguages.join(', ') : 'None specified'}
          {snapshot.knownLanguages.length > 0 ? ` (known: ${snapshot.knownLanguages.join(', ')})` : ''}
        </dd>
      </div>
      {snapshot.customGoal && (
        <div className="sm:col-span-2 lg:col-span-3">
          <dt className="inline font-mono text-[10px] uppercase tracking-[0.08em] text-ink-muted">Custom goal: </dt>
          <dd className="inline text-ink">{snapshot.customGoal}</dd>
        </div>
      )}
    </dl>
  );
}

export function AcademyPlanHistory({
  signedIn,
  historyState,
  historyError,
  plans,
  inspectingPlanId,
  inspectedPlan,
  inspectError,
  restoringPlanId,
  restoreMessage,
  restoreError,
  onRefresh,
  onInspect,
  onCloseInspect,
  onRestore,
}: AcademyPlanHistoryProps) {
  const [confirmRestorePlanId, setConfirmRestorePlanId] = useState<string | null>(null);

  const handleConfirmRestore = async (planId: string) => {
    setConfirmRestorePlanId(null);
    await onRestore(planId);
  };

  return (
    <section
      className="border-t border-line pt-5 space-y-4"
      aria-labelledby="academy-plan-history-heading"
      data-testid="academy-plan-history"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <p className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink-muted">
            <History className="w-3.5 h-3.5" aria-hidden="true" />
            Curriculum Version History
          </p>
          <h2 id="academy-plan-history-heading" className="font-display text-base font-bold text-ink">
            Saved AI-authored versions
          </h2>
          <p className="text-xs text-ink-secondary max-w-[68ch] leading-relaxed">
            Every generated curriculum is kept under its own version and unique lesson IDs. Restoring an archived version switches your active plan without regenerating it with AI. Lesson progress stays tied to each version&apos;s lesson IDs and is never merged across plans by title.
          </p>
        </div>

        {signedIn && (
          <button
            type="button"
            onClick={onRefresh}
            disabled={historyState === 'loading'}
            className="min-h-[34px] rounded border border-line hover:border-line-strong px-3 text-[11px] font-semibold text-ink-secondary hover:text-ink disabled:opacity-50 cursor-pointer"
          >
            {historyState === 'loading' ? 'Refreshing…' : 'Refresh history'}
          </button>
        )}
      </div>

      {restoreMessage && (
        <div
          role="status"
          className="border-y border-emerald-600/40 bg-emerald-500/8 px-3 py-2 text-xs text-ink"
          data-testid="academy-plan-restore-message"
        >
          {restoreMessage}
        </div>
      )}
      {restoreError && (
        <div
          role="alert"
          className="border-y border-rose-500/50 bg-rose-500/8 px-3 py-2 text-xs text-rose-700 dark:text-rose-300"
          data-testid="academy-plan-restore-error"
        >
          {restoreError}
        </div>
      )}
      {inspectError && (
        <div
          role="alert"
          className="border-y border-rose-500/50 bg-rose-500/8 px-3 py-2 text-xs text-rose-700 dark:text-rose-300"
        >
          {inspectError}
        </div>
      )}

      {!signedIn || historyState === 'unauthorized' ? (
        <p className="text-xs text-ink-secondary">
          Sign in to view your private curriculum version history, inspect archived plans, or restore an earlier version.
        </p>
      ) : historyState === 'loading' && plans.length === 0 ? (
        <p className="text-xs font-mono text-ink-muted py-2">Loading curriculum version history…</p>
      ) : historyState === 'error' ? (
        <div className="space-y-2 border-y border-rose-500/40 bg-rose-500/6 px-3 py-3 text-xs">
          <p className="text-rose-700 dark:text-rose-300">
            {historyError || 'Could not load curriculum version history.'}
          </p>
          <button
            type="button"
            onClick={onRefresh}
            className="min-h-[32px] rounded border border-line-strong px-3 text-[11px] font-semibold text-ink hover:bg-surface-hover cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : plans.length === 0 ? (
        <p className="text-xs text-ink-secondary py-1">
          No curriculum versions have been generated for this account yet.
        </p>
      ) : (
        <ol className="divide-y divide-line border-y border-line">
          {plans.map((item) => {
            const isActive = item.status === 'active';
            const isInspecting = inspectingPlanId === item.id;
            const isPreviewOpen = inspectedPlan?.plan.id === item.id;
            const isRestoring = restoringPlanId === item.id;
            const isConfirmingRestore = confirmRestorePlanId === item.id;
            const isLegacySchema = item.schemaVersion < 3;
            const providerLabel = item.model ? `${item.provider} · ${item.model}` : item.provider;

            return (
              <li
                key={item.id}
                className={`py-4 space-y-3 ${isActive ? 'bg-accent/[0.03] -mx-3 px-3 sm:-mx-4 sm:px-4' : ''}`}
                data-testid={`academy-plan-version-${item.version}`}
                data-plan-status={item.status}
              >
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 font-mono text-[10px] uppercase tracking-[0.1em]">
                      <span className="font-bold text-ink tabular-nums">v{item.version}</span>
                      <span
                        className={
                          isActive
                            ? 'font-bold text-accent underline underline-offset-4'
                            : 'text-ink-muted'
                        }
                      >
                        {isActive ? 'Active curriculum' : 'Archived'}
                      </span>
                      <span className="text-ink-muted">·</span>
                      <span className="text-ink-muted">{formatDate(item.createdAt)}</span>
                      {isLegacySchema && (
                        <>
                          <span className="text-ink-muted">·</span>
                          <span className="text-amber-700 dark:text-amber-300">
                            Legacy schema v{item.schemaVersion}
                          </span>
                        </>
                      )}
                    </div>

                    <h3 className="font-display text-sm font-bold text-ink">{item.title}</h3>
                    <p className="text-xs text-ink-secondary leading-relaxed max-w-[68ch]">{item.summary}</p>

                    <p className="font-mono text-[11px] text-ink-muted pt-0.5 tabular-nums">
                      {item.estimatedWeeks} {item.estimatedWeeks === 1 ? 'week' : 'weeks'}
                      {' · '}
                      {providerLabel}
                      {' · '}
                      {item.tracksCount} {item.tracksCount === 1 ? 'track' : 'tracks'}
                      {' · '}
                      {item.lessonsCount} {item.lessonsCount === 1 ? 'lesson' : 'lessons'}
                      {' · '}
                      {item.lessonsWithProgressCount} with saved progress ({item.completedLessonsCount} completed)
                    </p>

                    {item.parseError && (
                      <p className="text-[11px] text-rose-700 dark:text-rose-300 pt-0.5">
                        {item.parseError}
                      </p>
                    )}
                    {isLegacySchema && !item.parseError && item.legacyUncompletableCount > 0 && (
                      <p className="text-[11px] text-amber-700 dark:text-amber-300 pt-0.5">
                        {item.legacyUncompletableCount} lesson{item.legacyUncompletableCount === 1 ? '' : 's'} in this older version predate server-verifiable checkpoints.
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => (isPreviewOpen ? onCloseInspect() : onInspect(item.id))}
                      disabled={isInspecting || Boolean(item.parseError)}
                      className="inline-flex items-center gap-1.5 min-h-[34px] rounded border border-line hover:border-line-strong px-3 text-[11px] font-semibold text-ink-secondary hover:text-ink disabled:opacity-50 cursor-pointer"
                    >
                      {isPreviewOpen ? (
                        <>
                          <X className="w-3.5 h-3.5" aria-hidden="true" />
                          Close preview
                        </>
                      ) : (
                        <>
                          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                          {isInspecting ? 'Loading…' : isActive ? 'Inspect' : 'Inspect archived'}
                        </>
                      )}
                    </button>

                    {!isActive && (
                      <button
                        type="button"
                        onClick={() => setConfirmRestorePlanId(isConfirmingRestore ? null : item.id)}
                        disabled={isRestoring || Boolean(item.parseError)}
                        className="inline-flex items-center gap-1.5 min-h-[34px] rounded border border-accent/50 hover:bg-accent/10 px-3 text-[11px] font-bold text-accent disabled:opacity-50 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                        {isRestoring ? 'Restoring…' : 'Restore version'}
                      </button>
                    )}
                  </div>
                </div>

                <div className="pt-1 border-t border-line/60">
                  <ProfileSnapshotDetails snapshot={item.profileSnapshot} />
                </div>

                {isConfirmingRestore && !isActive && (
                  <div
                    className="border border-accent/40 bg-accent/[0.04] px-3.5 py-3 space-y-2.5 text-xs"
                    data-testid={`academy-plan-restore-confirm-${item.version}`}
                  >
                    <p className="font-semibold text-ink">
                      Restore curriculum v{item.version} as your active plan?
                    </p>
                    <p className="text-ink-secondary leading-relaxed max-w-[68ch]">
                      This only switches version status (archiving your current active plan and activating v{item.version}). It does not regenerate anything with AI.{' '}
                      {item.lessonsWithProgressCount > 0
                        ? `${item.lessonsWithProgressCount} of ${item.lessonsCount} lessons in v${item.version} already have saved progress (${item.completedLessonsCount} completed) that will reappear immediately.`
                        : 'This version has no saved progress yet.'}{' '}
                      Progress from other versions remains safely stored under their own lesson IDs and is never merged by title.
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleConfirmRestore(item.id)}
                        disabled={isRestoring}
                        className="min-h-[34px] rounded bg-accent-solid hover:bg-accent-solid-hover px-3.5 text-[11px] font-bold text-white disabled:opacity-50 cursor-pointer"
                      >
                        {isRestoring ? 'Restoring…' : `Confirm restore v${item.version}`}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRestorePlanId(null)}
                        disabled={isRestoring}
                        className="min-h-[34px] rounded border border-line hover:border-line-strong px-3 text-[11px] font-semibold text-ink-secondary hover:text-ink disabled:opacity-50 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {isPreviewOpen && inspectedPlan && (
                  <div
                    className="border border-line-strong bg-surface/60 px-4 py-4 space-y-4"
                    data-testid="academy-plan-inspect-panel"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3">
                      <div className="space-y-1">
                        <p className="font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink-muted">
                          {inspectedPlan.status === 'active'
                            ? `Active curriculum v${inspectedPlan.plan.version} — read-only preview`
                            : `Read-only archived preview · v${inspectedPlan.plan.version} — not active`}
                        </p>
                        <h4 className="font-display text-sm font-bold text-ink">
                          {inspectedPlan.plan.title}
                        </h4>
                        <p className="text-xs text-ink-secondary">
                          Outcome: {inspectedPlan.plan.targetOutcome}
                        </p>
                        <p className="font-mono text-[11px] text-ink-muted tabular-nums">
                          {inspectedPlan.progressSummary.lessonsWithProgressCount} of {inspectedPlan.progressSummary.totalLessons} lessons have saved progress · {inspectedPlan.progressSummary.completedLessonsCount} completed
                          {inspectedPlan.progressSummary.legacyUncompletableCount > 0
                            ? ` · ${inspectedPlan.progressSummary.legacyUncompletableCount} without checkpoints`
                            : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={onCloseInspect}
                        className="min-h-[32px] rounded border border-line hover:border-line-strong px-2.5 text-[11px] font-semibold text-ink-secondary hover:text-ink cursor-pointer"
                      >
                        Close preview
                      </button>
                    </div>

                    <div className="space-y-3">
                      {inspectedPlan.plan.tracks.map((track) => (
                        <div key={track.id} className="space-y-2">
                          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line/70 pb-1">
                            <p className="text-xs font-bold text-ink">
                              {track.name} <span className="font-normal text-ink-muted">· {track.paradigm}</span>
                            </p>
                            <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-ink-muted">
                              {track.lessons.length} lessons
                            </span>
                          </div>
                          <ul className="divide-y divide-line/50">
                            {track.lessons.map((lesson) => {
                              const saved = inspectedPlan.lessonProgress[lesson.id];
                              const statusLabel = saved?.status === 'completed'
                                ? 'Completed'
                                : saved?.status === 'in_progress'
                                  ? 'In progress'
                                  : saved && (saved.timeSpentSeconds > 0 || saved.attempts > 0)
                                    ? 'Activity saved'
                                    : 'Not started';
                              return (
                                <li key={lesson.id} className="py-2 flex flex-col sm:flex-row sm:items-baseline justify-between gap-1 text-xs">
                                  <div className="min-w-0">
                                    <span className="font-medium text-ink">{lesson.title}</span>
                                    <span className="ml-2 font-mono text-[10px] text-ink-muted uppercase">
                                      {LEARNING_STAGE_LABEL[lesson.stage] ?? lesson.stage} · {lesson.estimatedMinutes}m
                                    </span>
                                    {lesson.objectives[0] && (
                                      <p className="text-[11px] text-ink-secondary mt-0.5 truncate max-w-[68ch]">
                                        {lesson.objectives[0]}
                                      </p>
                                    )}
                                  </div>
                                  <span
                                    className={`shrink-0 font-mono text-[10px] uppercase tracking-[0.06em] ${
                                      saved?.status === 'completed'
                                        ? 'text-emerald-700 dark:text-emerald-300 font-semibold'
                                        : saved
                                          ? 'text-accent'
                                          : 'text-ink-muted'
                                    }`}
                                  >
                                    {statusLabel}
                                  </span>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
