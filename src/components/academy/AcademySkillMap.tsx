import type { ConceptMasteryRecord, LessonProgressRecord } from '../../lib/academy';

interface AcademySkillMapProps {
  mastery: Record<string, ConceptMasteryRecord>;
  progress: Record<string, LessonProgressRecord>;
  completedCount: number;
  totalPlanLessons: number;
  overallCompletionPct: number;
}

export function AcademySkillMap({
  mastery,
  progress,
  completedCount,
  totalPlanLessons,
  overallCompletionPct,
}: AcademySkillMapProps) {
  const concepts = Object.values(mastery).sort((a, b) => b.masteryScore - a.masteryScore);
  const totalMinutes = Math.round(
    Object.values(progress).reduce((acc, p) => acc + p.timeSpentSeconds, 0) / 60,
  );

  return (
    <div className="space-y-3 border border-white/10 bg-[#121526]/92 p-3.5">
      <div className="grid grid-cols-3 gap-2">
        <div className="border border-white/10 bg-[#0d101f] p-2.5">
          <p className="font-mono text-[10px] uppercase text-[#8f99bd]">Plan Progress</p>
          <p className="mt-1 text-lg font-semibold text-[#f1f0f7]">{overallCompletionPct}%</p>
          <p className="text-[10px] text-[#9da7cb]">
            {completedCount}/{totalPlanLessons} lessons
          </p>
        </div>
        <div className="border border-white/10 bg-[#0d101f] p-2.5">
          <p className="font-mono text-[10px] uppercase text-[#8f99bd]">Concepts Verified</p>
          <p className="mt-1 text-lg font-semibold text-[#f1f0f7]">
            {concepts.filter((c) => c.masteryScore >= 80).length}
          </p>
          <p className="text-[10px] text-[#9da7cb]">of {concepts.length} practiced</p>
        </div>
        <div className="border border-white/10 bg-[#0d101f] p-2.5">
          <p className="font-mono text-[10px] uppercase text-[#8f99bd]">Study Time</p>
          <p className="mt-1 text-lg font-semibold text-[#f1f0f7]">{totalMinutes}m</p>
          <p className="text-[10px] text-[#9da7cb]">logged sessions</p>
        </div>
      </div>

      {concepts.length === 0 ? (
        <div className="border border-white/8 bg-[#0b0e1b] p-3.5 text-xs leading-relaxed text-[#9da7cb]">
          Mastery scores appear strictly after you submit real exercises or assessments. No scores are fabricated.
        </div>
      ) : (
        <div className="space-y-2">
          <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#a7b0cf]">
            Concept Mastery Map
          </p>
          {concepts.map((c) => (
            <div key={c.concept} className="space-y-1 border border-white/8 bg-[#0d101f] p-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[#f1f0f7]">{c.concept}</span>
                <span className="font-mono text-[11px] text-[#c4b5fd]">
                  {c.masteryScore}% · {c.passes}/{c.attempts} passed
                </span>
              </div>
              <div className="h-1.5 w-full bg-white/10">
                <div
                  className="h-full"
                  style={{
                    width: `${c.masteryScore}%`,
                    backgroundColor: c.masteryScore >= 80 ? '#86efac' : c.masteryScore >= 65 ? '#a78bfa' : '#fbbf24',
                  }}
                />
              </div>
              {c.needsRevision && (
                <p className="text-[10px] text-[#fcd34d]">Queued for targeted revision</p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
