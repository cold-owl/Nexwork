import { formatDp } from '../../lib/unifiedEconomy';
import type { GamingMePayload, NysorMePayload, WalletPayload, WalletSectionId } from '../../lib/walletDashboard';

interface WalletOverviewStripProps {
  wallet: WalletPayload | null;
  reputationTotal: number | null;
  gaming: GamingMePayload | null;
  nysor: NysorMePayload | null;
  pendingTotalDp: number;
  activeSection?: WalletSectionId;
  onSelectSection: (id: 'dp' | 'reputation' | 'gaming' | 'nysor') => void;
}

export function WalletOverviewStrip({
  wallet,
  reputationTotal,
  gaming,
  nysor,
  pendingTotalDp,
  activeSection,
  onSelectSection,
}: WalletOverviewStripProps) {
  const dpBalance = wallet ? formatDp(wallet.balance.availableBalance) : '—';
  const prValue =
    reputationTotal !== null
      ? reputationTotal.toLocaleString()
      : wallet
        ? wallet.professionalReputation.total.toLocaleString()
        : '—';

  const pillars: Array<{
    id: 'dp' | 'reputation' | 'gaming' | 'nysor';
    label: string;
    tag: string;
    value: string;
    secondary?: string;
    meta: string;
    accentCss: string;
    progressPercent?: number;
  }> = [
    {
      id: 'dp',
      label: 'Draft Points',
      tag: 'Spendable DP',
      value: dpBalance,
      meta: wallet ? `${formatDp(pendingTotalDp)} pending · Sole currency` : 'Sign in to load balance',
      accentCss: 'var(--amber)',
    },
    {
      id: 'reputation',
      label: 'Reputation',
      tag: 'Non-spendable PR',
      value: prValue,
      meta: 'Evidence-based · Non-transferable',
      accentCss: 'var(--ivory)',
    },
    {
      id: 'gaming',
      label: 'Gaming XP',
      tag: 'Progression',
      value: gaming ? `${gaming.progression.totalPoints.toLocaleString()} XP` : '—',
      secondary: gaming ? `LVL ${gaming.progression.level}` : 'LVL —',
      meta: gaming
        ? `${gaming.progression.levelTitle} · ${gaming.progression.progressPercent}%`
        : 'Missions and seasonal track',
      accentCss: 'var(--teal)',
      progressPercent: gaming ? Math.max(0, Math.min(100, gaming.progression.progressPercent)) : undefined,
    },
    {
      id: 'nysor',
      label: 'Nysor XP',
      tag: 'Rank track',
      value: nysor ? `${nysor.rank.totalPoints.toLocaleString()} XP` : '—',
      secondary: nysor ? nysor.rank.rank.label : 'Rank —',
      meta: nysor
        ? nysor.rank.nextRank
          ? `${nysor.rank.progressPercent}% to ${nysor.rank.nextRank.label}`
          : 'Highest rank attained'
        : 'Independent contributor rank',
      accentCss: 'var(--lavender)',
      progressPercent: nysor ? Math.max(0, Math.min(100, nysor.rank.progressPercent)) : undefined,
    },
  ];

  return (
    <section
      aria-label="Economy balances and progression overview"
      className="border-y border-line grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-8"
    >
      {pillars.map((pillar) => {
        const isActive = activeSection === pillar.id;
        return (
          <button
            key={pillar.id}
            type="button"
            aria-pressed={isActive}
            onClick={() => onSelectSection(pillar.id)}
            className="group relative flex flex-col justify-between text-left py-6 transition-colors cursor-pointer min-w-0 focus-visible:outline-2 focus-visible:outline-accent"
          >
            <span
              className="absolute inset-x-0 top-0 transition-all duration-300"
              style={{
                height: isActive ? '2px' : '1px',
                backgroundColor: pillar.accentCss,
                opacity: isActive ? 0.95 : 0.3,
              }}
              aria-hidden="true"
            />
            <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-[11px] font-mono min-w-0">
              <span className="text-ink-secondary font-medium inline-flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: pillar.accentCss }}
                />
                <span>{pillar.label}</span>
              </span>
              <span className="text-[10px] tracking-[0.04em] text-ink-muted">
                {pillar.tag}
              </span>
            </div>

            <div className="mt-4 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
              <p className="font-display text-2xl sm:text-[28px] font-semibold text-ink tabular-nums tracking-[-0.03em] leading-none group-hover:text-accent transition-colors">
                {pillar.value}
              </p>
              {pillar.secondary ? (
                <span className="text-[11px] font-mono text-ink-secondary tabular-nums shrink-0">
                  {pillar.secondary}
                </span>
              ) : null}
            </div>

            <div className="mt-3 space-y-2">
              {typeof pillar.progressPercent === 'number' ? (
                <div className="h-[2px] w-full bg-line overflow-hidden" aria-hidden="true">
                  <div
                    className="h-full transition-all duration-500"
                    style={{
                      width: `${pillar.progressPercent}%`,
                      backgroundColor: pillar.accentCss,
                    }}
                  />
                </div>
              ) : null}
              <p className="text-[11px] text-ink-muted tabular-nums">
                {pillar.meta}
              </p>
            </div>
          </button>
        );
      })}
    </section>
  );
}
