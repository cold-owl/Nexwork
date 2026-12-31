import type { ConceptMasteryRecord, LessonProgressRecord } from '../../lib/academy';

interface AcademySkillMapProps {
  mastery: Record<string, ConceptMasteryRecord>;
  progress: Record<string, LessonProgressRecord>;
  completedCount: number;
  totalPlanLessons: number;
  overallCompletionPct: number;
  completableLessons?: number;
  uncompletableLegacyLessons?: number;
}

export function AcademySkillMap({
  mastery,
  progress,
  completedCount,
  totalPlanLessons,
  overallCompletionPct,
  completableLessons,
  uncompletableLegacyLessons = 0,
}: AcademySkillMapProps) {
  const concepts = Object.values(mastery).sort((a, b) => b.masteryScore - a.masteryScore);
  const totalMinutes = Math.round(
    Object.values(progress).reduce((acc, p) => acc + p.timeSpentSeconds, 0) / 60,
  );

  return (
    <section
      aria-label="Honor Alcove and Concept Mastery Ledger"
      className="relative rounded-sm border-2 border-[#7d5b3e]/70 bg-[var(--surface-vellum)]/65 p-4 sm:p-5 shadow-[inset_0_2px_10px_rgba(34,28,51,0.08)]"
    >
      {/* Brass corner rivets */}
      <span className="pointer-events-none absolute top-2 left-2 h-1.5 w-1.5 rounded-full bg-[#b88b4a] border border-[#221c33]/40" />
      <span className="pointer-events-none absolute top-2 right-2 h-1.5 w-1.5 rounded-full bg-[#b88b4a] border border-[#221c33]/40" />
      <span className="pointer-events-none absolute bottom-2 left-2 h-1.5 w-1.5 rounded-full bg-[#b88b4a] border border-[#221c33]/40" />
      <span className="pointer-events-none absolute bottom-2 right-2 h-1.5 w-1.5 rounded-full bg-[#b88b4a] border border-[#221c33]/40" />

      {/* Top carved beam label */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b-2 border-[#7d5b3e]/45 pb-2.5">
        <p className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-[#7d5b3e] dark:text-[#d4ad73]">
          Honor Alcove · Mastery Wall
        </p>
        <span className="font-mono text-[10px] font-semibold text-ink-muted tabular-nums">
          {overallCompletionPct}% shelf filled
        </span>
      </div>

      {/* Three recessed arched trophy plinths resting on a timber shelf rail */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 border-b-[5px] border-[#7d5b3e]/65 pb-4">
        <div className="rounded-t-[20px] border border-[var(--sketch-outline)]/30 bg-[var(--canvas)]/70 px-4 py-3 text-center shadow-[inset_0_2px_6px_rgba(34,28,51,0.06)]">
          <p className="font-mono text-[9.5px] font-bold uppercase tracking-[0.14em] text-ink-muted">Plan Progress</p>
          <p className="mt-1 font-display text-2xl font-bold text-ink tabular-nums">{overallCompletionPct}%</p>
          <p className="text-[11px] text-ink-secondary">
            {completedCount}/{totalPlanLessons} volumes shelved
          </p>
          {typeof completableLessons === 'number' && uncompletableLegacyLessons > 0 && (
            <p className="mt-1 font-mono text-[9.5px] text-amber">
              {completableLessons} verifiable · {uncompletableLegacyLessons} legacy
            </p>
          )}
        </div>
        <div className="rounded-t-[20px] border border-[var(--sketch-outline)]/30 bg-[var(--canvas)]/70 px-4 py-3 text-center shadow-[inset_0_2px_6px_rgba(34,28,51,0.06)]">
          <p className="font-mono text-[9.5px] font-bold uppercase tracking-[0.14em] text-ink-muted">Concepts Verified</p>
          <p className="mt-1 font-display text-2xl font-bold text-ink tabular-nums">
            {concepts.filter((c) => c.masteryScore >= 80).length}
          </p>
          <p className="text-[11px] text-ink-secondary">medallions of {concepts.length}</p>
        </div>
        <div className="rounded-t-[20px] border border-[var(--sketch-outline)]/30 bg-[var(--canvas)]/70 px-4 py-3 text-center shadow-[inset_0_2px_6px_rgba(34,28,51,0.06)]">
          <p className="font-mono text-[9.5px] font-bold uppercase tracking-[0.14em] text-ink-muted">Study Time</p>
          <p className="mt-1 font-display text-2xl font-bold text-ink tabular-nums">{totalMinutes}m</p>
          <p className="text-[11px] text-ink-secondary">hours logged at desk</p>
        </div>
      </div>

      {uncompletableLegacyLessons > 0 && (
        <p className="mt-3 border-y border-amber/50 bg-amber/10 px-3 py-2 text-[11.5px] text-ink-secondary">
          {uncompletableLegacyLessons} lesson{uncompletableLegacyLessons === 1 ? '' : 's'} in your saved plan come from a legacy format without a server-verifiable checkpoint. Regenerate your plan in the Grand Entrance to unlock full verified progression.
        </p>
      )}

      {concepts.length === 0 ? (
        <div className="pt-5 text-center sm:text-left">
          <p className="text-xs leading-relaxed text-ink-secondary max-w-[60ch]">
            Brass medallions and mastery gauges update strictly from server-verified checkpoints and assessments — never from advisory exercise feedback or page opens.
          </p>
        </div>
      ) : (
        <div className="pt-5 space-y-3">
          <p className="font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-ink-muted">
            Brass Vernier Gauges
          </p>
          <div className="divide-y divide-[#7d5b3e]/25">
            {concepts.map((c) => {
              const verified = c.masteryScore >= 80;
              return (
                <div key={c.concept} className="space-y-2 py-3.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-2 font-semibold text-ink">
                      <span
                        aria-hidden="true"
                        className={`inline-block h-2.5 w-2.5 rounded-full border border-[#221c33]/40 ${
                          verified
                            ? 'bg-[#c99b49]'
                            : c.masteryScore >= 65
                              ? 'bg-[#4f46b8]'
                              : 'bg-[#c76f2d]'
                        }`}
                      />
                      {c.concept}
                    </span>
                    <span className="font-mono text-[11px] font-bold text-accent tabular-nums">
                      {c.masteryScore}% · {c.passes}/{c.attempts} passed
                    </span>
                  </div>
                  {/* Graduated brass-rail gauge */}
                  <div className="relative h-2.5 w-full overflow-hidden rounded-[2px] border border-[#7d5b3e]/55 bg-[#221c33]/10 dark:bg-black/30">
                    <div
                      className="h-full transition-all duration-300"
                      style={{
                        width: `${c.masteryScore}%`,
                        backgroundColor: verified ? '#2d7d76' : c.masteryScore >= 65 ? '#4f46b8' : '#c76f2d',
                      }}
                    />
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 bg-[repeating-linear-gradient(90deg,transparent,transparent_19%,rgba(34,28,51,0.22)_19%,rgba(34,28,51,0.22)_20%)]"
                    />
                  </div>
                  {c.needsRevision && (
                    <p className="text-[10.5px] font-semibold text-warn">Queued for targeted revision</p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
