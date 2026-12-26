import { useEffect, useState } from 'react';
import {
  ACADEMY_GOAL_TEMPLATES,
  ACADEMY_LANGUAGE_TRACKS,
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
  const [knownLanguages, setKnownLanguages] = useState<string[]>(profile?.knownLanguages ?? []);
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
    setKnownLanguages(profile.knownLanguages);
    setGoalId(profile.goalId);
    setCustomGoal(profile.customGoal);
    setPace(profile.pace);
    setDailyMinutes(profile.dailyMinutes);
    setExplanationStyle(profile.explanationStyle);
  }, [profile?.updatedAt]);

  const toggleKnown = (id: string) => {
    setKnownLanguages((prev) => (prev.includes(id) ? prev.filter((k) => k !== id) : [...prev, id]));
  };

  const handleSave = async () => {
    if (!signedIn) return;
    setSaving(true);
    setSaveError(null);
    const goal = ACADEMY_GOAL_TEMPLATES.find((g) => g.id === goalId);
    try {
      await onSave({
        experienceLevel,
        knownLanguages,
        targetLanguages: goal?.targetTrackIds ?? ['python'],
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
    <div className="space-y-3 border border-white/10 bg-[#121526]/92 p-3.5 text-xs">
      <div>
        <h3 className="text-sm font-medium text-[#f1f0f7]">Personalized Study Plan</h3>
        <p className="mt-0.5 text-[11px] text-[#9da7cb]">
          The AI teacher designs your full curriculum, lesson sequence, practice questions, answer keys, hints and feedback from these settings.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className="font-mono text-[10px] uppercase text-[#8f99bd]">Experience</span>
          <select
            value={experienceLevel}
            onChange={(e) => setExperienceLevel(e.target.value as ExperienceLevel)}
            className="w-full border border-white/12 bg-[#0b0e1b] px-2.5 py-1.5 text-xs text-[#f1f0f7]"
          >
            <option value="beginner">Beginner</option>
            <option value="intermediate">Intermediate</option>
            <option value="advanced">Advanced</option>
          </select>
        </label>
        <label className="space-y-1">
          <span className="font-mono text-[10px] uppercase text-[#8f99bd]">Pace</span>
          <select
            value={pace}
            onChange={(e) => setPace(e.target.value as StudyPace)}
            className="w-full border border-white/12 bg-[#0b0e1b] px-2.5 py-1.5 text-xs text-[#f1f0f7]"
          >
            <option value="relaxed">Relaxed</option>
            <option value="steady">Steady</option>
            <option value="intensive">Intensive</option>
          </select>
        </label>
      </div>

      <label className="block space-y-1">
        <span className="font-mono text-[10px] uppercase text-[#8f99bd]">Primary Learning Goal</span>
        <select
          value={goalId}
          onChange={(e) => setGoalId(e.target.value)}
          className="w-full border border-white/12 bg-[#0b0e1b] px-2.5 py-1.5 text-xs text-[#f1f0f7]"
        >
          {ACADEMY_GOAL_TEMPLATES.map((g) => (
            <option key={g.id} value={g.id}>
              {g.title} ({g.recommendedWeeks}w)
            </option>
          ))}
        </select>
      </label>

      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className="font-mono text-[10px] uppercase text-[#8f99bd]">Teaching Style</span>
          <select
            value={explanationStyle}
            onChange={(e) => setExplanationStyle(e.target.value as ExplanationStyle)}
            className="w-full border border-white/12 bg-[#0b0e1b] px-2.5 py-1.5 text-xs text-[#f1f0f7]"
          >
            <option value="step_by_step">Step-by-step</option>
            <option value="visual_analogies">Visual analogies</option>
            <option value="concise_technical">Concise technical</option>
            <option value="code_first">Code first</option>
          </select>
        </label>
        <label className="space-y-1">
          <span className="font-mono text-[10px] uppercase text-[#8f99bd]">Daily Minutes</span>
          <input
            type="number"
            min={10}
            max={480}
            value={dailyMinutes}
            onChange={(e) => setDailyMinutes(Math.max(10, Math.min(480, Number(e.target.value) || 45)))}
            className="w-full border border-white/12 bg-[#0b0e1b] px-2.5 py-1.5 text-xs text-[#f1f0f7]"
          />
        </label>
      </div>

      <div className="space-y-1.5">
        <span className="font-mono text-[10px] uppercase text-[#8f99bd]">
          Languages You Already Know (skip redundant intro)
        </span>
        <div className="flex flex-wrap gap-1.5">
          {ACADEMY_LANGUAGE_TRACKS.map((t) => {
            const active = knownLanguages.includes(t.id);
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => toggleKnown(t.id)}
                className={`border px-2 py-0.5 text-[10px] ${
                  active
                    ? 'border-[#a78bfa] bg-[#2a2350] text-[#f1f0f7]'
                    : 'border-white/10 bg-[#0b0e1b] text-[#9da7cb] hover:border-white/25'
                }`}
              >
                {t.name}
              </button>
            );
          })}
        </div>
      </div>

      <input
        type="text"
        value={customGoal}
        onChange={(e) => setCustomGoal(e.target.value)}
        placeholder="Optional custom focus (e.g. build a tested CLI tool in 3 weeks)"
        className="w-full border border-white/12 bg-[#0b0e1b] px-2.5 py-1.5 text-xs text-[#f1f0f7] placeholder:text-[#6f789a]"
      />

      {saveError && <p role="alert" className="border border-[#f87171]/35 bg-[#2a151b] px-3 py-2 text-[11px] text-[#fecaca]">{saveError}</p>}

      <button
        type="button"
        onClick={() => void handleSave()}
        disabled={!signedIn || saving}
        className="w-full border border-[#c4b5fd]/60 bg-[#3a2f6e] py-2 text-xs font-medium text-white hover:bg-[#493b88] disabled:opacity-45"
      >
        {saving ? 'AI is designing your curriculum…' : signedIn ? 'Generate my AI learning plan' : 'Sign in to generate your plan'}
      </button>
    </div>
  );
}
