import { ArrowRight, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatShortDate } from '../../lib/format';
import { buildCumulativeSeries, type EcosystemOverviewPayload } from '../../lib/walletDashboard';
import { EmptyState } from '../ui/StateViews';
import { WalletSvgChart } from './WalletSvgChart';

interface WalletReputationSectionProps {
  reputationTotal: number;
  ecosystem: EcosystemOverviewPayload | null;
  error?: string | null;
  onRetry?: () => void;
}

export function WalletReputationSection({
  reputationTotal,
  ecosystem,
  error,
  onRetry,
}: WalletReputationSectionProps) {
  const events = ecosystem?.recentLedger ?? [];
  const series = buildCumulativeSeries(events.map((e) => ({ date: e.createdAt, delta: e.amount })));

  return (
    <section className="space-y-8" aria-labelledby="pr-section-heading">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-line">
        <div className="space-y-1.5">
          <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-ink-muted inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-ok" aria-hidden="true" />
            Non-spendable · Non-transferable · Evidence-based
          </p>
          <h2 id="pr-section-heading" className="font-display text-2xl font-semibold tracking-tight text-ink">
            Platform Reputation (PR)
          </h2>
          <p className="text-xs text-ink-secondary max-w-2xl leading-relaxed">
            PR reflects verified engineering impact, accepted challenge work, and peer trust. It is not money, cannot be transferred, and can never be purchased or converted with DP or real currency.
          </p>
        </div>
        <div className="flex items-baseline gap-3 shrink-0">
          <span className="font-display text-3xl font-semibold text-ink tabular-nums tracking-[-0.03em]">
            {reputationTotal.toLocaleString()}
          </span>
          <span className="text-xs font-mono text-ink-muted">PR</span>
          <Link to="/leaderboards" className="ml-2 text-xs font-mono text-accent hover:text-accent-hover inline-flex items-center gap-1 whitespace-nowrap">
            Leaderboards <ArrowRight className="w-3 h-3" aria-hidden="true" />
          </Link>
        </div>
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
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-10">
        <div className="lg:col-span-2 space-y-5">
          <div>
            <h3 className="text-sm font-semibold text-ink mb-3">Reputation trajectory</h3>
            <WalletSvgChart
              points={series}
              unit="PR"
              strokeColorVar="var(--success)"
              ariaLabel="Cumulative Platform Reputation progression chart"
              emptyLabel="Verified reputation awards will appear here over time."
            />
          </div>
          {ecosystem && ecosystem.achievements.length > 0 ? (
            <div className="pt-4 border-t border-line space-y-2.5">
              <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-ink-muted">Ecosystem recognitions</p>
              <ul className="divide-y divide-line">
                {ecosystem.achievements.slice(0, 5).map((ach) => (
                  <li key={ach.key} className="py-2 flex items-center justify-between gap-2 text-xs">
                    <span className="text-ink truncate">{ach.title}</span>
                    <span className="font-mono text-ink-muted whitespace-nowrap tabular-nums">
                      {formatShortDate(ach.awardedAt)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>

        <div className="lg:col-span-3 space-y-3">
          <h3 className="text-sm font-semibold text-ink">Reputation history</h3>
          {events.length === 0 ? (
            <EmptyState
              title="No reputation events recorded yet"
              description="Accepted challenge solutions, verified contributions, and completed engagements add immutable entries to your PR history."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line text-[11px] font-mono uppercase tracking-[0.08em] text-ink-muted">
                  <tr>
                    <th className="py-2.5 pr-4 font-normal">Date</th>
                    <th className="py-2.5 px-4 font-normal">Reason</th>
                    <th className="py-2.5 px-4 font-normal">Category</th>
                    <th className="py-2.5 pl-4 font-normal text-right">PR</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {events.map((ev) => (
                    <tr key={ev.id} className="hover:bg-accent-soft/40 transition-colors">
                      <td className="py-3 pr-4 font-mono text-ink-muted whitespace-nowrap tabular-nums">
                        {formatShortDate(ev.createdAt)}
                      </td>
                      <td className="py-3 px-4 text-ink max-w-sm">
                        <p>{ev.reason}</p>
                        <p className="text-[11px] text-ink-muted capitalize">{ev.entryType.replace(/_/g, ' ')}</p>
                      </td>
                      <td className="py-3 px-4 text-ink-muted capitalize whitespace-nowrap">
                        {ev.category.replace(/_/g, ' ')}
                      </td>
                      <td className={`py-3 pl-4 font-mono font-semibold text-right whitespace-nowrap tabular-nums ${ev.amount >= 0 ? 'text-ok' : 'text-danger'}`}>
                        {ev.amount >= 0 ? `+${ev.amount}` : ev.amount} PR
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
