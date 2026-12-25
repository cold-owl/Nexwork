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
    index: string;
    label: string;
    tag: string;
    value: string;
    secondary?: string;
    meta: string;
  }> = [
    {
      id: 'dp',
      index: '01',
      label: 'Draft Points',
      tag: 'Spendable DP',
      value: dpBalance,
      meta: wallet ? `${formatDp(pendingTotalDp)} pending · Sole currency` : 'Sign in to load balance',
    },
    {
      id: 'reputation',
      index: '02',
      label: 'Reputation',
      tag: 'Non-spendable PR',
      value: prValue,
      meta: 'Evidence-based · Non-transferable',
    },
    {
      id: 'gaming',
      index: '03',
      label: 'Gaming XP',
      tag: 'Progression',
      value: gaming ? `${gaming.progression.totalPoints.toLocaleString()} XP` : '—',
      secondary: gaming ? `LVL ${gaming.progression.level}` : 'LVL —',
      meta: gaming
        ? `${gaming.progression.levelTitle} · ${gaming.progression.progressPercent}%`
        : 'Missions and seasonal track',
    },
    {
      id: 'nysor',
      index: '04',
      label: 'Nysor XP',
      tag: 'Rank track',
      value: nysor ? `${nysor.rank.totalPoints.toLocaleString()} XP` : '—',
      secondary: nysor ? nysor.rank.rank.label : 'Rank —',
      meta: nysor
        ? nysor.rank.nextRank
          ? `${nysor.rank.progressPercent}% to ${nysor.rank.nextRank.label}`
          : 'Highest rank attained'
        : 'Independent contributor rank',
    },
  ];

  return (
    <section
      aria-label="Economy balances and progression overview"
      className="border-y border-line grid grid-cols-1 sm:grid-cols-2 bg-surface/20"
    >
      {pillars.map((pillar, idx) => {
        const isActive = activeSection === pillar.id;
        const borderRightCls = idx % 2 === 0 ? 'sm:border-r sm:border-line' : '';
        const borderBottomCls = idx < 2 ? 'border-b border-line' : idx === 2 ? 'border-b sm:border-b-0 border-line' : '';
        return (
          <button
            key={pillar.id}
            type="button"
            aria-pressed={isActive}
            onClick={() => onSelectSection(pillar.id)}
            className={`group relative flex flex-col justify-between text-left px-5 py-5 transition-colors cursor-pointer min-w-0 focus-visible:outline-2 focus-visible:outline-accent ${borderRightCls} ${borderBottomCls} ${
              isActive ? 'bg-surface/80' : 'hover:bg-surface/40'
            }`}
          >
            {isActive ? (
              <span className="absolute inset-x-0 top-0 h-[2px] bg-accent" aria-hidden="true" />
            ) : (
              <span className="absolute inset-x-0 top-0 h-[1px] bg-transparent group-hover:bg-line-strong transition-colors" aria-hidden="true" />
            )}
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-[11px] font-mono min-w-0">
              <span className="text-ink-secondary font-medium">
                <span className={isActive ? 'text-accent mr-2' : 'text-ink-muted mr-2'}>{pillar.index}</span>
                {pillar.label}
              </span>
              <span className="text-[10px] tracking-[0.04em] text-ink-muted">
                {pillar.tag}
              </span>
            </div>

            <div className="mt-4 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <p className="font-display text-2xl sm:text-[26px] font-semibold text-ink tabular-nums tracking-[-0.025em] leading-none">
                {pillar.value}
              </p>
              {pillar.secondary ? (
                <span className="text-[11px] font-mono text-ink-secondary tabular-nums shrink-0">
                  {pillar.secondary}
                </span>
              ) : null}
            </div>

            <p className="mt-2.5 text-xs text-ink-muted tabular-nums">
              {pillar.meta}
            </p>
          </button>
        );
      })}
    </section>
  );
}
