import { ArrowRight, CheckCircle2, Circle, Compass, Trophy } from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatShortDate } from '../../lib/format';
import {
  buildCumulativeSeries,
  deriveNysorMilestones,
  type GamingLeaderboardEntry,
  type GamingMePayload,
  type NysorMePayload,
} from '../../lib/walletDashboard';
import { EmptyState } from '../ui/StateViews';
import { WalletSvgChart } from './WalletSvgChart';

interface WalletGamingSectionProps {
  gaming: GamingMePayload | null;
  leaderboardEntry: GamingLeaderboardEntry | null;
  error?: string | null;
  onRetry?: () => void;
}

export function WalletGamingSection({
  gaming,
  leaderboardEntry,
  error,
  onRetry,
}: WalletGamingSectionProps) {
  const series = gaming
    ? buildCumulativeSeries(gaming.ledger.map((l) => ({ date: l.createdAt, delta: l.delta })))
    : [];

  return (
    <section className="space-y-8" aria-labelledby="gaming-section-heading">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-line">
        <div className="space-y-1.5">
          <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-ink-muted inline-flex items-center gap-1.5">
            <Trophy className="w-3.5 h-3.5 text-warn" aria-hidden="true" />
            Progression system · Never spendable as DP
          </p>
          <h2 id="gaming-section-heading" className="font-display text-2xl font-semibold tracking-tight text-ink">
            Gaming progression
          </h2>
          <p className="text-xs text-ink-secondary max-w-2xl leading-relaxed">
            Gaming XP and levels track verified Draftwork Gaming mission performance only. Separate from your DP wallet balance, PR reputation, and Nysor rank.
          </p>
        </div>
        <Link to="/gaming" className="text-xs font-mono text-accent hover:text-accent-hover inline-flex items-center gap-1 whitespace-nowrap shrink-0">
          Open Gaming hub <ArrowRight className="w-3 h-3" aria-hidden="true" />
        </Link>
      </div>

      {error ? (
        <div className="border-l-2 border-danger pl-4 py-1 flex items-center justify-between gap-3 text-xs text-danger">
          <span>{error}</span>
          {onRetry ? (
            <button type="button" onClick={onRetry} className="underline whitespace-nowrap cursor-pointer">
              Retry
            </button>
          ) : null}
        </div>
      ) : !gaming ? (
        <EmptyState
          title="Gaming progression unavailable"
          description="Accepted mission XP, levels, achievements, and track rankings will appear once Draftwork Gaming data is available."
        />
      ) : (
        <div className="space-y-10">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-x-8 gap-y-6 pb-6 border-b border-line">
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-ink-muted">Total Gaming XP</p>
              <p className="mt-2 font-display text-2xl sm:text-3xl font-semibold text-ink tabular-nums tracking-[-0.03em]">
                {gaming.progression.totalPoints.toLocaleString()} XP
              </p>
              <p className="mt-1 text-[11px] text-ink-muted tabular-nums">
                Season: {gaming.progression.seasonPoints.toLocaleString()} XP
              </p>
            </div>
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-ink-muted">Current level</p>
              <p className="mt-2 font-display text-2xl sm:text-3xl font-semibold text-ink tabular-nums tracking-[-0.03em]">
                Level {gaming.progression.level}
              </p>
              <p className="mt-1 text-[11px] text-ink-muted">{gaming.progression.levelTitle}</p>
            </div>
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-ink-muted">Next level</p>
              <p className="mt-2 font-display text-2xl sm:text-3xl font-semibold text-ink tabular-nums tracking-[-0.03em]">
                {gaming.progression.progressPercent}%
              </p>
              <p className="mt-1 text-[11px] text-ink-muted tabular-nums">
                Target: {gaming.progression.nextLevelPoints.toLocaleString()} XP
              </p>
            </div>
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-ink-muted">Leaderboard</p>
              <p className="mt-2 font-display text-2xl sm:text-3xl font-semibold text-ink tabular-nums tracking-[-0.03em]">
                {leaderboardEntry ? `#${leaderboardEntry.rank}` : 'Unranked'}
              </p>
              <p className="mt-1 text-[11px] text-ink-muted">
                {leaderboardEntry
                  ? `${leaderboardEntry.completedMissions} accepted mission${leaderboardEntry.completedMissions === 1 ? '' : 's'}`
                  : 'Complete a verified mission to rank'}
              </p>
            </div>
          </div>

          <div className="space-y-2.5 pb-6 border-b border-line">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-ink">
                Level {gaming.progression.level} ({gaming.progression.levelTitle}) to Level {gaming.progression.level + 1}
              </span>
              <span className="font-mono text-ink-secondary tabular-nums">
                {gaming.progression.totalPoints.toLocaleString()} / {gaming.progression.nextLevelPoints.toLocaleString()} XP
              </span>
            </div>
            <div className="h-[2px] bg-line overflow-hidden">
              <div
                className="h-full bg-warn transition-transform duration-200 origin-left"
                style={{ transform: `scaleX(${Math.min(100, gaming.progression.progressPercent) / 100})` }}
                aria-hidden="true"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-10">
            <div className="space-y-6">
              <div>
                <h3 className="text-sm font-semibold text-ink mb-3">XP trajectory</h3>
                <WalletSvgChart
                  points={series}
                  unit="XP"
                  strokeColorVar="var(--warning)"
                  ariaLabel="Cumulative Gaming XP progression chart"
                  emptyLabel="Accepted gaming missions will plot your XP progression here."
                />
              </div>
              <div className="pt-5 border-t border-line space-y-3">
                <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-ink-muted">Gaming achievements</p>
                <ul className="divide-y divide-line">
                  {gaming.achievements.map((ach) => (
                    <li key={ach.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                      <span className="inline-flex items-start gap-2 text-ink">
                        {ach.earned ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-ok shrink-0 mt-0.5" aria-hidden="true" />
                        ) : (
                          <Circle className="w-3.5 h-3.5 text-ink-muted shrink-0 mt-0.5" aria-hidden="true" />
                        )}
                        <span>
                          <span className={ach.earned ? 'font-medium text-ink' : 'text-ink-secondary'}>{ach.title}</span>
                          <span className="block text-[11px] text-ink-muted">{ach.requirement}</span>
                        </span>
                      </span>
                      <span className="font-mono text-[11px] text-ink-muted whitespace-nowrap tabular-nums">{ach.progress}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-ink">Gaming XP history</h3>
              {gaming.ledger.length === 0 ? (
                <EmptyState
                  title="No Gaming XP earned yet"
                  description="Accepted solo and team mission submissions award Gaming XP here."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-line text-[11px] font-mono uppercase tracking-[0.08em] text-ink-muted">
                      <tr>
                        <th className="py-2.5 pr-4 font-normal">Date</th>
                        <th className="py-2.5 px-4 font-normal">Mission</th>
                        <th className="py-2.5 px-4 font-normal">Track</th>
                        <th className="py-2.5 pl-4 font-normal text-right">XP</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {gaming.ledger.slice(0, 20).map((entry) => (
                        <tr key={entry.id} className="hover:bg-accent-soft/40 transition-colors">
                          <td className="py-3 pr-4 font-mono text-ink-muted whitespace-nowrap tabular-nums">
                            {formatShortDate(entry.createdAt)}
                          </td>
                          <td className="py-3 px-4 text-ink max-w-xs truncate">{entry.reason}</td>
                          <td className="py-3 px-4 text-ink-muted capitalize whitespace-nowrap">{entry.track}</td>
                          <td className="py-3 pl-4 font-mono font-semibold text-warn text-right whitespace-nowrap tabular-nums">
                            +{entry.delta} XP
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

interface WalletNysorSectionProps {
  nysor: NysorMePayload | null;
  error?: string | null;
  onRetry?: () => void;
}

export function WalletNysorSection({ nysor, error, onRetry }: WalletNysorSectionProps) {
  const series = nysor
    ? buildCumulativeSeries(nysor.ledger.map((l) => ({ date: l.createdAt, delta: l.delta })))
    : [];
  const milestones = nysor ? deriveNysorMilestones(nysor.rank) : [];

  return (
    <section className="space-y-8" aria-labelledby="nysor-section-heading">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-line">
        <div className="space-y-1.5">
          <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-ink-muted inline-flex items-center gap-1.5">
            <Compass className="w-3.5 h-3.5 text-ink-secondary" aria-hidden="true" />
            Subsystem progression · Independent from DP wallet and Gaming
          </p>
          <h2 id="nysor-section-heading" className="font-display text-2xl font-semibold tracking-tight text-ink">
            Nysor progression
          </h2>
          <p className="text-xs text-ink-secondary max-w-2xl leading-relaxed">
            Nysor XP, ranks, and specialization tiers measure accepted Project Nysor quest engineering and verified peer reviews. Ranks cannot be purchased with DP or money.
          </p>
        </div>
        <Link to="/gaming" className="text-xs font-mono text-accent hover:text-accent-hover inline-flex items-center gap-1 whitespace-nowrap shrink-0">
          Open Nysor lobby <ArrowRight className="w-3 h-3" aria-hidden="true" />
        </Link>
      </div>

      {error ? (
        <div className="border-l-2 border-danger pl-4 py-1 flex items-center justify-between gap-3 text-xs text-danger">
          <span>{error}</span>
          {onRetry ? (
            <button type="button" onClick={onRetry} className="underline whitespace-nowrap cursor-pointer">
              Retry
            </button>
          ) : null}
        </div>
      ) : !nysor ? (
        <EmptyState
          title="Nysor progression unavailable"
          description="Accepted Nysor quests, specialization progress, and rank milestones will appear once available."
        />
      ) : (
        <div className="space-y-10">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-x-8 gap-y-6 pb-6 border-b border-line">
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-ink-muted">Nysor XP</p>
              <p className="mt-2 font-display text-2xl sm:text-3xl font-semibold text-ink tabular-nums tracking-[-0.03em]">
                {nysor.rank.totalPoints.toLocaleString()} XP
              </p>
              <p className="mt-1 text-[11px] text-ink-muted tabular-nums">
                {nysor.rank.acceptedQuests} accepted quest{nysor.rank.acceptedQuests === 1 ? '' : 's'}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-ink-muted">Current rank</p>
              <p className="mt-2 font-display text-2xl sm:text-3xl font-semibold text-ink tracking-[-0.03em]">
                {nysor.rank.rank.label}
              </p>
              <p className="mt-1 text-[11px] text-ink-muted">
                {nysor.rank.isMaintainerAppointed ? 'Maintainer-appointed' : 'Earned through verified quests'}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-ink-muted">Next rank progress</p>
              <p className="mt-2 font-display text-2xl sm:text-3xl font-semibold text-ink tabular-nums tracking-[-0.03em]">
                {nysor.rank.nextRank ? `${nysor.rank.progressPercent}%` : 'Max'}
              </p>
              <p className="mt-1 text-[11px] text-ink-muted">
                {nysor.rank.nextRank ? `Next: ${nysor.rank.nextRank.label}` : 'Top rank reached'}
              </p>
            </div>
          </div>

          {nysor.rank.nextRank ? (
            <div className="space-y-4 pb-6 border-b border-line">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-ink">
                  {nysor.rank.rank.label} to {nysor.rank.nextRank.label}
                </span>
                <span className="font-mono text-ink-secondary tabular-nums">{nysor.rank.progressPercent}%</span>
              </div>
              <div className="h-[2px] bg-line overflow-hidden">
                <div
                  className="h-full bg-accent transition-transform duration-200 origin-left"
                  style={{ transform: `scaleX(${Math.min(100, nysor.rank.progressPercent) / 100})` }}
                  aria-hidden="true"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-2 pt-1">
                {nysor.rank.nextRankCriteria.map((c) => (
                  <div key={c.label} className="flex items-center justify-between gap-2 text-xs py-1 border-b border-line/60">
                    <span className="text-ink-secondary truncate">{c.label}</span>
                    <span className={`font-mono whitespace-nowrap tabular-nums ${c.met ? 'text-ok' : 'text-ink-muted'}`}>
                      {c.current} / {c.target}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-10">
            <div className="space-y-6">
              <div>
                <h3 className="text-sm font-semibold text-ink mb-3">Progression trajectory</h3>
                <WalletSvgChart
                  points={series}
                  unit="XP"
                  strokeColorVar="var(--accent)"
                  ariaLabel="Cumulative Nysor XP progression chart"
                  emptyLabel="Accepted Nysor quests will plot your subsystem XP curve here."
                />
              </div>
              <div className="pt-5 border-t border-line space-y-3">
                <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-ink-muted">Nysor milestones</p>
                <ul className="divide-y divide-line">
                  {milestones.map((m) => (
                    <li key={m.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                      <span className="inline-flex items-start gap-2">
                        {m.earned ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-ok shrink-0 mt-0.5" aria-hidden="true" />
                        ) : (
                          <Circle className="w-3.5 h-3.5 text-ink-muted shrink-0 mt-0.5" aria-hidden="true" />
                        )}
                        <span>
                          <span className={m.earned ? 'font-medium text-ink' : 'text-ink-secondary'}>{m.title}</span>
                          <span className="block text-[11px] text-ink-muted">{m.requirement}</span>
                        </span>
                      </span>
                      <span className="font-mono text-[11px] text-ink-muted whitespace-nowrap tabular-nums">{m.progress}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-ink">Nysor progression history</h3>
              {nysor.ledger.length === 0 ? (
                <EmptyState
                  title="No Nysor XP recorded yet"
                  description="Verified Nysor quest submissions record immutable progression entries here."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-line text-[11px] font-mono uppercase tracking-[0.08em] text-ink-muted">
                      <tr>
                        <th className="py-2.5 pr-4 font-normal">Date</th>
                        <th className="py-2.5 px-4 font-normal">Quest</th>
                        <th className="py-2.5 px-4 font-normal">Area</th>
                        <th className="py-2.5 pl-4 font-normal text-right">XP</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {nysor.ledger.slice(0, 20).map((entry) => (
                        <tr key={entry.id} className="hover:bg-accent-soft/40 transition-colors">
                          <td className="py-3 pr-4 font-mono text-ink-muted whitespace-nowrap tabular-nums">
                            {formatShortDate(entry.createdAt)}
                          </td>
                          <td className="py-3 px-4 text-ink max-w-xs truncate">{entry.reason}</td>
                          <td className="py-3 px-4 text-ink-muted capitalize whitespace-nowrap">
                            {entry.specialization.replace(/_/g, ' ')}
                          </td>
                          <td className="py-3 pl-4 font-mono font-semibold text-accent text-right whitespace-nowrap tabular-nums">
                            +{entry.delta} XP
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
