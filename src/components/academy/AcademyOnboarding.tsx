import { useEffect, useMemo, useState } from 'react';
import {
  ACADEMY_GOAL_TEMPLATES,
  type AcademyGeneratedPlan,
  type ExperienceLevel,
  type ExplanationStyle,
  type LearnerProfile,
  type StudyPace,
} from '../../lib/academy';
import {
  EMPTY_ONBOARDING_VALUES,
  areOnboardingValuesEqual,
  evaluatePlanProfileSync,
  onboardingValuesFromProfile,
  type OnboardingFormValues,
} from '../../lib/academyAccountState';

export interface OnboardingProfilePayload {
  experienceLevel: ExperienceLevel;
  knownLanguages: string[];
  targetLanguages: string[];
  goalId: string;
  customGoal: string;
  pace: StudyPace;
  dailyMinutes: number;
  explanationStyle: ExplanationStyle;
}

export type OnboardingSaveState = 'idle' | 'saving' | 'saved' | 'error';
export type OnboardingGenerationState = 'idle' | 'saving_profile' | 'generating_plan' | 'succeeded' | 'failed';

interface AcademyOnboardingProps {
  userId: string | null;
  profile: LearnerProfile | null;
  activePlan: Pick<AcademyGeneratedPlan, 'version' | 'createdAt' | 'title'> | null;
  signedIn: boolean;
  saveState: OnboardingSaveState;
  saveMessage: string | null;
  saveError: string | null;
  generationState: OnboardingGenerationState;
  generationError: string | null;
  onSavePreferences: (payload: OnboardingProfilePayload) => Promise<boolean>;
  onGeneratePlan: (options: {
    saveFirst: boolean;
    profilePayload: OnboardingProfilePayload;
    focus: string;
  }) => Promise<void>;
  onCancelGenerate?: () => void;
}

function parseList(value: string): string[] {
  return [...new Set(value.split(',').map((item) => item.trim()).filter(Boolean).map((item) => item.slice(0, 32)))].slice(0, 20);
}

function buildPayload(values: OnboardingFormValues): OnboardingProfilePayload {
  const goal = ACADEMY_GOAL_TEMPLATES.find((g) => g.id === values.goalId);
  const parsedTargets = parseList(values.targetLanguageInput);
  return {
    experienceLevel: values.experienceLevel,
    knownLanguages: parseList(values.knownLanguageInput),
    targetLanguages: parsedTargets.length > 0 ? parsedTargets : goal?.targetTrackIds ?? [],
    goalId: values.goalId,
    customGoal: values.customGoal.trim(),
    pace: values.pace,
    dailyMinutes: values.dailyMinutes,
    explanationStyle: values.explanationStyle,
  };
}

export function AcademyOnboarding({
  userId,
  profile,
  activePlan,
  signedIn,
  saveState,
  saveMessage,
  saveError,
  generationState,
  generationError,
  onSavePreferences,
  onGeneratePlan,
  onCancelGenerate,
}: AcademyOnboardingProps) {
  // Defense-in-depth: never display a profile belonging to another user ID.
  const safeProfile = useMemo(() => {
    if (!profile || !signedIn || !userId) return null;
    if (profile.userId && profile.userId !== userId) return null;
    return profile;
  }, [profile, signedIn, userId]);

  const [values, setValues] = useState<OnboardingFormValues>(() => onboardingValuesFromProfile(safeProfile));

  // Reset form strictly when authenticated user changes, profile becomes null, or profile version changes.
  useEffect(() => {
    setValues(safeProfile ? onboardingValuesFromProfile(safeProfile) : { ...EMPTY_ONBOARDING_VALUES });
  }, [userId, safeProfile?.userId, safeProfile?.updatedAt]);

  const savedValues = useMemo(() => onboardingValuesFromProfile(safeProfile), [safeProfile]);
  const isDirty = useMemo(() => {
    if (!safeProfile) return !areOnboardingValuesEqual(values, EMPTY_ONBOARDING_VALUES);
    return !areOnboardingValuesEqual(values, savedValues);
  }, [safeProfile, savedValues, values]);

  const syncStatus = useMemo(
    () => evaluatePlanProfileSync(safeProfile, activePlan),
    [activePlan, safeProfile],
  );

  const busy = saveState === 'saving' || generationState === 'saving_profile' || generationState === 'generating_plan';

  const handleSaveOnly = async () => {
    if (!signedIn || busy) return;
    await onSavePreferences(buildPayload(values));
  };

  const handleGenerate = async () => {
    if (!signedIn || busy) return;
    const payload = buildPayload(values);
    await onGeneratePlan({
      saveFirst: !safeProfile || isDirty,
      profilePayload: payload,
      focus: payload.customGoal,
    });
  };

  const syncToneClass =
    syncStatus.state === 'matches'
      ? 'border-ok/50 text-ok'
      : syncStatus.state === 'outdated'
        ? 'border-amber/60 text-amber'
        : 'border-line text-ink-secondary';

  return (
    <section
      aria-label="Registrar Study Ledger"
      data-testid="academy-onboarding-form"
      data-user-scope={userId ?? 'anon'}
      className="relative space-y-4 rounded-sm border-2 border-[#7d5b3e]/70 bg-[var(--surface-vellum)]/65 p-4 sm:p-5 text-xs shadow-[inset_0_2px_10px_rgba(34,28,51,0.08)]"
    >
      {/* Brass corner rivets */}
      <span className="pointer-events-none absolute top-2 left-2 h-1.5 w-1.5 rounded-full bg-[#b88b4a] border border-[#221c33]/40" />
      <span className="pointer-events-none absolute top-2 right-2 h-1.5 w-1.5 rounded-full bg-[#b88b4a] border border-[#221c33]/40" />
      <span className="pointer-events-none absolute bottom-2 left-2 h-1.5 w-1.5 rounded-full bg-[#b88b4a] border border-[#221c33]/40" />
      <span className="pointer-events-none absolute bottom-2 right-2 h-1.5 w-1.5 rounded-full bg-[#b88b4a] border border-[#221c33]/40" />

      <div className="border-b-2 border-[#7d5b3e]/45 pb-2.5 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="font-mono text-[9.5px] font-bold uppercase tracking-[0.16em] text-[#7d5b3e] dark:text-[#d4ad73]">
              Registrar&apos;s Lectern
            </p>
            <h3 className="mt-0.5 font-display text-lg font-bold tracking-[-0.02em] text-ink">Personalized Study Plan</h3>
          </div>
          {signedIn && (
            <span
              data-testid="academy-plan-sync-badge"
              data-sync-state={syncStatus.state}
              className={`border-b font-mono text-[10px] font-bold uppercase tracking-[0.08em] pb-0.5 ${syncToneClass}`}
            >
              {syncStatus.label}
            </span>
          )}
        </div>
        <p className="text-[12px] leading-relaxed text-ink-secondary max-w-[65ch]">
          Save your learning preferences first or generate a new AI-authored curriculum. Saving preferences never overwrites or removes your active plan.
        </p>
        {signedIn && (
          <p className="text-[11px] text-ink-muted max-w-[65ch]">
            {syncStatus.description}
            {isDirty && safeProfile ? ' You have unsaved edits below.' : ''}
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
        <label className="space-y-1">
          <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink-muted">Experience</span>
          <select
            value={values.experienceLevel}
            onChange={(e) => setValues((prev) => ({ ...prev, experienceLevel: e.target.value as ExperienceLevel }))}
            className="nocturne-field w-full py-2 text-xs text-ink"
          >
            <option value="beginner">Beginner</option>
            <option value="intermediate">Intermediate</option>
            <option value="advanced">Advanced</option>
          </select>
        </label>
        <label className="space-y-1">
          <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink-muted">Pace</span>
          <select
            value={values.pace}
            onChange={(e) => setValues((prev) => ({ ...prev, pace: e.target.value as StudyPace }))}
            className="nocturne-field w-full py-2 text-xs text-ink"
          >
            <option value="relaxed">Relaxed</option>
            <option value="steady">Steady</option>
            <option value="intensive">Intensive</option>
          </select>
        </label>
      </div>

      <label className="block space-y-1">
        <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink-muted">Primary Learning Goal</span>
        <select
          value={values.goalId}
          onChange={(e) => setValues((prev) => ({ ...prev, goalId: e.target.value }))}
          className="nocturne-field w-full py-2 text-xs text-ink"
        >
          {ACADEMY_GOAL_TEMPLATES.map((g) => (
            <option key={g.id} value={g.id}>
              {g.title} ({g.recommendedWeeks}w)
            </option>
          ))}
        </select>
      </label>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
        <label className="space-y-1">
          <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink-muted">Teaching Style</span>
          <select
            value={values.explanationStyle}
            onChange={(e) => setValues((prev) => ({ ...prev, explanationStyle: e.target.value as ExplanationStyle }))}
            className="nocturne-field w-full py-2 text-xs text-ink"
          >
            <option value="step_by_step">Step-by-step</option>
            <option value="visual_analogies">Visual analogies</option>
            <option value="concise_technical">Concise technical</option>
            <option value="code_first">Code first</option>
          </select>
        </label>
        <label className="space-y-1">
          <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink-muted">Daily Minutes</span>
          <input
            type="number"
            min={10}
            max={480}
            value={values.dailyMinutes}
            onChange={(e) =>
              setValues((prev) => ({
                ...prev,
                dailyMinutes: Math.max(10, Math.min(480, Number(e.target.value) || 45)),
              }))
            }
            className="nocturne-field w-full py-2 text-xs text-ink"
          />
        </label>
      </div>

      <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
        <label className="space-y-1">
          <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink-muted">Languages / Skills You Already Know</span>
          <input
            type="text"
            value={values.knownLanguageInput}
            onChange={(e) => setValues((prev) => ({ ...prev, knownLanguageInput: e.target.value }))}
            placeholder="e.g. Python, HTML, SQL"
            className="nocturne-field w-full py-2 text-xs text-ink placeholder:text-ink-muted"
          />
        </label>
        <label className="space-y-1">
          <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink-muted">Topics / Languages to Learn</span>
          <input
            type="text"
            value={values.targetLanguageInput}
            onChange={(e) => setValues((prev) => ({ ...prev, targetLanguageInput: e.target.value }))}
            placeholder="e.g. Rust, distributed systems, APIs"
            className="nocturne-field w-full py-2 text-xs text-ink placeholder:text-ink-muted"
          />
        </label>
      </div>

      <input
        type="text"
        value={values.customGoal}
        onChange={(e) => setValues((prev) => ({ ...prev, customGoal: e.target.value }))}
        placeholder="Optional custom focus (e.g. build a tested CLI tool in 3 weeks)"
        className="nocturne-field w-full py-2 text-xs text-ink placeholder:text-ink-muted"
      />

      {saveState === 'saved' && saveMessage && (
        <p role="status" aria-live="polite" className="border-l-[3px] border-ok bg-ok/10 px-3 py-2 text-[11.5px] font-medium text-ink">
          {saveMessage}
        </p>
      )}

      {saveError && (
        <p role="alert" className="border-l-[3px] border-danger bg-danger/10 px-3 py-2 text-[11.5px] font-medium text-ink">
          {saveError}
        </p>
      )}

      {(generationState === 'saving_profile' || generationState === 'generating_plan') && (
        <div
          role="status"
          aria-live="polite"
          data-testid="academy-generation-status"
          data-generation-state={generationState}
          className="flex flex-wrap items-center justify-between gap-2 border-l-[3px] border-accent bg-accent-soft/50 px-3 py-2 text-[11.5px] font-medium text-ink"
        >
          <span>
            {generationState === 'saving_profile'
              ? 'Step 1 of 2: Saving your learner preferences…'
              : `Step 2 of 2: Designing your AI curriculum…${activePlan ? ` Your active plan (v${activePlan.version}) stays active until generation succeeds.` : ''}`}
          </span>
          {onCancelGenerate && (
            <button
              type="button"
              data-testid="academy-cancel-generation"
              onClick={onCancelGenerate}
              className="border-b border-ink-muted text-[11px] font-bold uppercase tracking-wider text-ink-secondary hover:text-ink cursor-pointer"
            >
              Cancel
            </button>
          )}
        </div>
      )}

      {generationState === 'failed' && generationError && (
        <div role="alert" className="space-y-2 border-l-[3px] border-danger bg-danger/10 px-3 py-2.5 text-[11.5px] text-ink">
          <p className="font-semibold">
            {generationError}
          </p>
          <p className="text-ink-secondary">
            {safeProfile
              ? activePlan
                ? `Your saved preferences were preserved. Your previous active curriculum (v${activePlan.version}) is still active and was NOT regenerated.`
                : 'Your saved preferences were preserved, but no curriculum was created.'
              : 'No curriculum was created.'}
          </p>
          <button
            type="button"
            onClick={() => void handleGenerate()}
            disabled={!signedIn || busy}
            className="min-h-[32px] border-b border-accent text-xs font-bold text-accent hover:text-ink disabled:opacity-50 cursor-pointer"
          >
            Retry generation
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 pt-1">
        <button
          type="button"
          data-testid="academy-save-profile-button"
          onClick={() => void handleSaveOnly()}
          disabled={!signedIn || busy || (Boolean(safeProfile) && !isDirty)}
          className="min-h-[42px] px-4 rounded border border-[var(--sketch-outline)]/45 hover:border-accent text-xs font-bold text-ink disabled:opacity-50 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {saveState === 'saving'
            ? 'Saving preferences…'
            : safeProfile && !isDirty
              ? 'Preferences saved'
              : 'Save preferences'}
        </button>

        <button
          type="button"
          data-testid="academy-generate-button"
          onClick={() => void handleGenerate()}
          disabled={!signedIn || busy}
          className="min-h-[42px] px-5 rounded bg-accent-solid hover:bg-accent-solid-hover text-xs font-bold text-white disabled:opacity-50 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {generationState === 'saving_profile'
            ? 'Saving preferences…'
            : generationState === 'generating_plan'
              ? 'AI is designing your curriculum…'
              : !signedIn
                ? 'Sign in to generate your plan'
                : activePlan
                  ? 'Generate new plan version'
                  : 'Generate my AI learning plan'}
        </button>
      </div>
    </section>
  );
}
