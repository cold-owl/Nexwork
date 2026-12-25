import { formatShortDate } from '../../lib/format';
import {
  filterUnifiedTimeline,
  formatIsoMoney,
  type TimelineFilter,
  type UnifiedTimelineEvent,
} from '../../lib/walletDashboard';
import { EmptyState } from '../ui/StateViews';

interface WalletTimelineSectionProps {
  events: readonly UnifiedTimelineEvent[];
  filter: TimelineFilter;
  onFilterChange: (next: TimelineFilter) => void;
  maxVisible?: number;
}

const FILTERS: ReadonlyArray<[TimelineFilter, string]> = [
  ['all', 'All activity'],
  ['dp', 'DP transactions'],
  ['reputation', 'Reputation'],
  ['gaming', 'Gaming XP'],
  ['nysor', 'Nysor XP'],
  ['commerce', 'Commerce'],
];

export function WalletTimelineSection({
  events,
  filter,
  onFilterChange,
  maxVisible,
}: WalletTimelineSectionProps) {
  const filtered = filterUnifiedTimeline(events, filter);
  const visible = maxVisible ? filtered.slice(0, maxVisible) : filtered;

  return (
    <section className="space-y-5" aria-labelledby="timeline-section-heading">
      <div className="space-y-1">
        <h2 id="timeline-section-heading" className="font-display text-2xl font-semibold tracking-tight text-ink">
          Activity timeline
        </h2>
        <p className="text-xs text-ink-secondary">
          Chronological record across all systems. Each event preserves its exact source and non-convertible unit.
        </p>
      </div>

      <div className="overflow-x-auto border-b border-line">
        <div
          className="inline-flex items-center gap-6"
          role="group"
          aria-label="Filter unified activity timeline"
        >
          {FILTERS.map(([id, label]) => {
            const active = filter === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onFilterChange(id)}
                className={`relative pb-3 text-xs font-mono uppercase tracking-[0.06em] whitespace-nowrap cursor-pointer transition-colors ${
                  active ? 'text-ink font-medium' : 'text-ink-muted hover:text-ink'
                }`}
              >
                {label}
                {active ? (
                  <span className="absolute inset-x-0 -bottom-px h-[2px] bg-accent" aria-hidden="true" />
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      {visible.length === 0 ? (
        <EmptyState
          title={filter === 'all' ? 'No activity recorded yet' : `No ${filter} events yet`}
          description="Verified platform actions, rewards, progression awards, and marketplace orders will appear here in chronological order."
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-line text-[11px] font-mono uppercase tracking-[0.08em] text-ink-muted">
              <tr>
                <th className="py-2.5 pr-4 font-normal">Date</th>
                <th className="py-2.5 px-4 font-normal">System</th>
                <th className="py-2.5 px-4 font-normal">Event</th>
                <th className="py-2.5 px-4 font-normal">Status</th>
                <th className="py-2.5 pl-4 font-normal text-right">Value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {visible.map((ev) => {
                const formatted =
                  ev.kind === 'commerce'
                    ? formatIsoMoney(ev.amount, ev.unit)
                    : ev.amount > 0
                      ? `+${ev.amount.toLocaleString()} ${ev.unit}`
                      : `${ev.amount.toLocaleString()} ${ev.unit}`;
                const valueTone =
                  ev.kind === 'commerce'
                    ? 'text-ink'
                    : ev.kind === 'gaming'
                      ? 'text-warn'
                      : ev.kind === 'nysor'
                        ? 'text-accent'
                        : ev.direction === 'positive'
                          ? 'text-ok'
                          : ev.direction === 'negative'
                            ? 'text-danger'
                            : 'text-ink-secondary';

                return (
                  <tr key={ev.id} className="hover:bg-accent-soft/40 transition-colors">
                    <td className="py-3.5 pr-4 font-mono text-ink-muted whitespace-nowrap tabular-nums">
                      {formatShortDate(ev.createdAt)}
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap text-ink-secondary font-medium">
                      {ev.systemLabel}
                    </td>
                    <td className="py-3.5 px-4 max-w-md">
                      <p className="text-ink font-medium">{ev.description}</p>
                      <p className="text-[11px] text-ink-muted capitalize">{ev.sourceLabel}</p>
                    </td>
                    <td className="py-3.5 px-4 text-ink-muted capitalize whitespace-nowrap">
                      {ev.status}
                    </td>
                    <td className={`py-3.5 pl-4 font-mono font-semibold text-right whitespace-nowrap tabular-nums ${valueTone}`}>
                      {formatted}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
