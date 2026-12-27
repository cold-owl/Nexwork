import { useEffect, useState } from 'react';
import {
  ACADEMY_GOAL_TEMPLATES,
  type ExperienceLevel,
  type ExplanationStyle,
  type LearnerProfile,
  type StudyPace,
} from '../../lib/academy';

interface AcademyOnboardingProps {
  profile: LearnerProfile | null;
  signedIn: boolean;
  onSave: (payload: {
    experienceLevel: ExperienceLevel;
    knownLanguages: string[];
    targetLanguages: string[];
    goalId: string;
    customGoal: string;
    pace: StudyPace;
    dailyMinutes: number;
    explanationStyle: ExplanationStyle;
  }) => Promise<void>;
}

export function AcademyOnboarding({ profile, signedIn, onSave }: AcademyOnboardingProps) {
  const [experienceLevel, setExperienceLevel] = useState<ExperienceLevel>(profile?.experienceLevel ?? 'beginner');
  const [knownLanguageInput, setKnownLanguageInput] = useState<string>((profile?.knownLanguages ?? []).join(', '));
  const [targetLanguageInput, setTargetLanguageInput] = useState<string>((profile?.targetLanguages ?? []).join(', '));
  const [goalId, setGoalId] = useState<string>(profile?.goalId ?? 'python-zero');
  const [customGoal, setCustomGoal] = useState<string>(profile?.customGoal ?? '');
  const [pace, setPace] = useState<StudyPace>(profile?.pace ?? 'steady');
  const [dailyMinutes, setDailyMinutes] = useState<number>(profile?.dailyMinutes ?? 45);
  const [explanationStyle, setExplanationStyle] = useState<ExplanationStyle>(profile?.explanationStyle ?? 'step_by_step');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (!profile) return;
    setExperienceLevel(profile.experienceLevel);
    setKnownLanguageInput(profile.knownLanguages.join(', '));
    setTargetLanguageInput(profile.targetLanguages.join(', '));
    setGoalId(profile.goalId);
    setCustomGoal(profile.customGoal);
    setPace(profile.pace);
    setDailyMinutes(profile.dailyMinutes);
    setExplanationStyle(profile.explanationStyle);
  }, [profile?.updatedAt]);

  const handleSave = async () => {
    if (!signedIn) return;
    setSaving(true);
    setSaveError(null);
    const goal = ACADEMY_GOAL_TEMPLATES.find((g) => g.id === goalId);
    const parseList = (value: string) => [...new Set(value.split(',').map((item) => item.trim()).filter(Boolean).map((item) => item.slice(0, 32)))].slice(0, 20);
    try {
      await onSave({
        experienceLevel,
        knownLanguages: parseList(knownLanguageInput),
        targetLanguages: parseList(targetLanguageInput).length ? parseList(targetLanguageInput) : goal?.targetTrackIds ?? [],
        goalId,
        customGoal: customGoal.trim(),
        pace,
        dailyMinutes,
        explanationStyle,
      });
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not generate your learning plan. Please retry.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      aria-label="Registrar Study Ledger"
      className="relative space-y-4 rounded-sm border-2 border-[#7d5b3e]/70 bg-[var(--surface-vellum)]/65 p-4 sm:p-5 text-xs shadow-[inset_0_2px_10px_rgba(34,28,51,0.08)]"
    >
      {/* Brass corner rivets */}
      <span className="pointer-events-none absolute top-2 left-2 h-1.5 w-1.5 rounded-full bg-[#b88b4a] border border-[#221c33]/40" />
      <span className="pointer-events-none absolute top-2 right-2 h-1.5 w-1.5 rounded-full bg-[#b88b4a] border border-[#221c33]/40" />
      <span className="pointer-events-none absolute bottom-2 left-2 h-1.5 w-1.5 rounded-full bg-[#b88b4a] border border-[#221c33]/40" />
      <span className="pointer-events-none absolute bottom-2 right-2 h-1.5 w-1.5 rounded-full bg-[#b88b4a] border border-[#221c33]/40" />

      <div className="border-b-2 border-[#7d5b3e]/45 pb-2.5">
        <p className="font-mono text-[9.5px] font-bold uppercase tracking-[0.16em] text-[#7d5b3e] dark:text-[#d4ad73]">
          Registrar&apos;s Lectern
        </p>
        <h3 className="mt-0.5 font-display text-lg font-bold tracking-[-0.02em] text-ink">Personalized Study Plan</h3>
        <p className="mt-1 text-[12px] leading-relaxed text-ink-secondary max-w-[60ch]">
          The AI teacher designs your full curriculum, lesson sequence, practice questions, answer keys, hints and feedback from these settings.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
        <label className="space-y-1">
          <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink-muted">Experience</span>
          <select
            value={experienceLevel}
            onChange={(e) => setExperienceLevel(e.target.value as ExperienceLevel)}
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
            value={pace}
            onChange={(e) => setPace(e.target.value as StudyPace)}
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
          value={goalId}
          onChange={(e) => setGoalId(e.target.value)}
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
            value={explanationStyle}
            onChange={(e) => setExplanationStyle(e.target.value as ExplanationStyle)}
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
            value={dailyMinutes}
            onChange={(e) => setDailyMinutes(Math.max(10, Math.min(480, Number(e.target.value) || 45)))}
            className="nocturne-field w-full py-2 text-xs text-ink"
          />
        </label>
      </div>

      <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
        <label className="space-y-1">
          <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink-muted">Languages / Skills You Already Know</span>
          <input
            type="text"
            value={knownLanguageInput}
            onChange={(e) => setKnownLanguageInput(e.target.value)}
            placeholder="e.g. Python, HTML, SQL"
            className="nocturne-field w-full py-2 text-xs text-ink placeholder:text-ink-muted"
          />
        </label>
        <label className="space-y-1">
          <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink-muted">Topics / Languages to Learn</span>
          <input
            type="text"
            value={targetLanguageInput}
            onChange={(e) => setTargetLanguageInput(e.target.value)}
            placeholder="e.g. Rust, distributed systems, APIs"
            className="nocturne-field w-full py-2 text-xs text-ink placeholder:text-ink-muted"
          />
        </label>
      </div>

      <input
        type="text"
        value={customGoal}
        onChange={(e) => setCustomGoal(e.target.value)}
        placeholder="Optional custom focus (e.g. build a tested CLI tool in 3 weeks)"
        className="nocturne-field w-full py-2 text-xs text-ink placeholder:text-ink-muted"
      />

      {saveError && (
        <p role="alert" className="border-b border-danger pb-2 text-[11.5px] font-medium text-danger">
          {saveError}
        </p>
      )}

      <div className="pt-1">
        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={!signedIn || saving}
          className="min-h-[42px] px-5 rounded bg-accent-solid hover:bg-accent-solid-hover text-xs font-bold text-white disabled:opacity-50 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {saving ? 'AI is designing your curriculum…' : signedIn ? 'Generate my AI learning plan' : 'Sign in to generate your plan'}
        </button>
      </div>
    </section>
  );
}
