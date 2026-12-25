import { Check, RefreshCw, ShoppingBag } from 'lucide-react';
import { formatShortDate } from '../../lib/format';
import {
  DP_REWARD_POLICY,
  formatDp,
  getDpSourceLabel,
} from '../../lib/unifiedEconomy';
import {
  filterDpTransactions,
  type DpTxFilter,
  type WalletCatalogItem,
  type WalletPayload,
  type WalletPendingRow,
} from '../../lib/walletDashboard';
import { Button, LinkButton } from '../ui/Button';
import { EmptyState } from '../ui/StateViews';

interface WalletDpSectionProps {
  wallet: WalletPayload;
  pendingTotalDp: number;
  pendingRows: readonly WalletPendingRow[];
  blockedCount: number;
  txFilter: DpTxFilter;
  onTxFilterChange: (next: DpTxFilter) => void;
  onReconcile: () => void;
  reconcileMsg: string | null;
  onClaim: (contributionId: string) => void;
  busyId: string | null;
  catalog: readonly WalletCatalogItem[];
  confirmItemId: string | null;
  onConfirmItemId: (id: string | null) => void;
  onSpend: (item: WalletCatalogItem) => void;
  migrationPending: boolean;
  showManagePanels?: boolean;
}

export function WalletDpSection({
  wallet,
  pendingTotalDp,
  pendingRows,
  blockedCount,
  txFilter,
  onTxFilterChange,
  onReconcile,
  reconcileMsg,
  onClaim,
  busyId,
  catalog,
  confirmItemId,
  onConfirmItemId,
  onSpend,
  migrationPending,
  showManagePanels = true,
}: WalletDpSectionProps) {
  const rows = filterDpTransactions(wallet.recentTransactions, pendingRows, txFilter);
  const dailyEarned = wallet.capUsage?.dailyEarned ?? 0;
  const weeklyEarned = wallet.capUsage?.weeklyEarned ?? 0;
  const dailyPct = Math.min(100, Math.round((dailyEarned / Math.max(1, wallet.limits.dailyEarnCap)) * 100));
  const weeklyPct = Math.min(100, Math.round((weeklyEarned / Math.max(1, wallet.limits.weeklyEarnCap)) * 100));

  return (
    <div className="space-y-12">
      {/* Open Swiss Ledger KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-x-8 gap-y-6 pb-6 border-b border-line">
        <div>
          <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-ink-muted">Available DP</p>
          <p className="mt-2 font-display text-2xl sm:text-3xl font-semibold text-ink tabular-nums tracking-[-0.03em]">
            {formatDp(wallet.balance.availableBalance)}
          </p>
          <p className="mt-1 text-[11px] text-ink-muted">Spendable platform balance</p>
        </div>
        <div>
          <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-ink-muted">Total earned</p>
          <p className="mt-2 font-display text-2xl sm:text-3xl font-semibold text-ok tabular-nums tracking-[-0.03em]">
            +{formatDp(wallet.balance.lifetimeEarned)}
          </p>
          <p className="mt-1 text-[11px] text-ink-muted">Verified activity awards</p>
        </div>
        <div>
          <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-ink-muted">Total spent</p>
          <p className="mt-2 font-display text-2xl sm:text-3xl font-semibold text-ink tabular-nums tracking-[-0.03em]">
            {wallet.balance.lifetimeSpent > 0 ? `-${formatDp(wallet.balance.lifetimeSpent)}` : formatDp(0)}
          </p>
          <p className="mt-1 text-[11px] text-ink-muted">
            {wallet.balance.lifetimeRefunded > 0 ? `${formatDp(wallet.balance.lifetimeRefunded)} refunded` : 'Catalog redemptions'}
          </p>
        </div>
        <div>
          <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-ink-muted">Pending rewards</p>
          <p className="mt-2 font-display text-2xl sm:text-3xl font-semibold text-warn tabular-nums tracking-[-0.03em]">
            {formatDp(pendingTotalDp)}
          </p>
          <p className="mt-1 text-[11px] text-ink-muted">
            {blockedCount > 0 ? `${blockedCount} cap-blocked / retry queued` : 'Awaiting settlement'}
          </p>
        </div>
      </div>

      {/* Earn cap meters — open hairline tracks */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-8 pb-6 border-b border-line">
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-ink-secondary font-medium">Daily earn cap (UTC)</span>
            <span className="font-mono text-ink tabular-nums">
              {dailyEarned} / {wallet.limits.dailyEarnCap} DP
            </span>
          </div>
          <div className="h-[2px] bg-line overflow-hidden">
            <div
              className="h-full bg-accent transition-transform duration-200 origin-left"
              style={{ transform: `scaleX(${dailyPct / 100})` }}
              aria-hidden="true"
            />
          </div>
        </div>
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-ink-secondary font-medium">Rolling 7-day earn cap</span>
            <span className="font-mono text-ink tabular-nums">
              {weeklyEarned} / {wallet.limits.weeklyEarnCap} DP
            </span>
          </div>
          <div className="h-[2px] bg-line overflow-hidden">
            <div
              className="h-full bg-accent transition-transform duration-200 origin-left"
              style={{ transform: `scaleX(${weeklyPct / 100})` }}
              aria-hidden="true"
            />
          </div>
        </div>
      </div>

      {/* DP Transaction Ledger */}
      <section className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-line pb-0">
          <div className="flex items-center gap-6 overflow-x-auto" role="group" aria-label="Filter DP transactions">
            {(
              [
                ['all', 'All'],
                ['earned', 'Earned'],
                ['spent', 'Spent'],
                ['pending', 'Pending'],
              ] as Array<[DpTxFilter, string]>
            ).map(([id, label]) => {
              const active = txFilter === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onTxFilterChange(id)}
                  className={`relative pb-3 text-xs font-mono tracking-[0.06em] uppercase whitespace-nowrap cursor-pointer transition-colors ${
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
          <button
            type="button"
            onClick={onReconcile}
            className="self-start sm:self-auto pb-3 inline-flex items-center gap-1.5 text-xs font-mono text-ink-secondary hover:text-accent transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Verify ledger integrity
          </button>
        </div>

        {reconcileMsg ? (
          <p className="text-xs font-mono text-ink-secondary" role="status">{reconcileMsg}</p>
        ) : null}

        {rows.length === 0 ? (
          <EmptyState
            title={txFilter === 'all' ? 'No DP transactions yet' : `No ${txFilter} DP transactions`}
            description="Complete verified missions, Nysor quests, challenges, or approved contributions to earn Draftwork Points."
            action={<LinkButton to="/gaming" size="sm" variant="secondary">Explore missions</LinkButton>}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line text-[11px] font-mono uppercase tracking-[0.08em] text-ink-muted">
                <tr>
                  <th className="py-3 pr-4 font-normal">Date</th>
                  <th className="py-3 px-4 font-normal">Description</th>
                  <th className="py-3 px-4 font-normal">Source</th>
                  <th className="py-3 px-4 font-normal">Status</th>
                  <th className="py-3 pl-4 font-normal text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((tx) => {
                  const amountText =
                    tx.status === 'cap_blocked' || tx.status === 'failed'
                      ? formatDp(tx.amountDp)
                      : tx.amountDp > 0
                        ? `+${formatDp(tx.amountDp)}`
                        : formatDp(tx.amountDp);
                  const amountTone =
                    tx.status === 'cap_blocked' || tx.status === 'failed'
                      ? 'text-warn'
                      : tx.amountDp > 0
                        ? 'text-ok'
                        : 'text-danger';
                  const statusTone =
                    tx.status === 'settled'
                      ? 'text-ink-secondary'
                      : tx.status === 'pending' || tx.status === 'approved'
                        ? 'text-warn'
                        : 'text-danger';

                  return (
                    <tr key={tx.id} className="hover:bg-accent-soft/40 transition-colors">
                      <td className="py-3.5 pr-4 font-mono text-ink-muted whitespace-nowrap tabular-nums">
                        {formatShortDate(tx.date)}
                      </td>
                      <td className="py-3.5 px-4 text-ink max-w-md">
                        <p className="font-medium text-ink">{tx.description}</p>
                        {tx.detail ? <p className="text-[11px] text-ink-muted mt-0.5">{tx.detail}</p> : null}
                      </td>
                      <td className="py-3.5 px-4 text-ink-muted whitespace-nowrap">
                        {tx.typeLabel} · {tx.sourceLabel}
                      </td>
                      <td className={`py-3.5 px-4 whitespace-nowrap capitalize ${statusTone}`}>
                        {tx.status.replace(/_/g, ' ')}
                      </td>
                      <td className={`py-3.5 pl-4 font-mono font-semibold text-right whitespace-nowrap tabular-nums ${amountTone}`}>
                        {amountText}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {showManagePanels ? (
        <div className="space-y-12 pt-6 border-t border-line">
          {wallet.eligibleContributions.length > 0 ? (
            <section className="space-y-3">
              <h3 className="text-base font-semibold text-ink">Claim verified contributions</h3>
              <div className="divide-y divide-line border-t border-b border-line">
                {wallet.eligibleContributions.map((c) => (
                  <div key={c.id} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-ink">{c.projectName} · {c.contributionType}</p>
                      <p className="text-xs text-ink-secondary mt-0.5 truncate">{c.description}</p>
                    </div>
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={busyId === c.id}
                      onClick={() => onClaim(c.id)}
                      className="shrink-0"
                    >
                      {busyId === c.id ? 'Claiming…' : `Claim +${formatDp(c.rewardDp)}`}
                    </Button>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          <section className="space-y-4">
            <div>
              <h3 className="font-display text-lg font-semibold text-ink">Spend DP catalog</h3>
              <p className="text-xs text-ink-secondary mt-1 max-w-2xl">
                Approved non-financial customizations and conveniences only. DP never buys PR, ranks, challenge wins, or cash value.
              </p>
            </div>
            <div className="divide-y divide-line border-t border-b border-line">
              {catalog.map((item) => {
                const blockedExternal = item.runtimeMode === 'requires_external_provider';
                const canAfford = wallet.balance.availableBalance >= item.costDp;
                return (
                  <div
                    key={item.id}
                    data-nocturne-row
                    className="py-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
                  >
                    <div className="min-w-0 max-w-2xl">
                      <div className="flex flex-wrap items-center gap-x-2 text-[11px] font-mono text-ink-muted">
                        <span className="capitalize">{item.category.replace(/_/g, ' ')}</span>
                      </div>
                      <h4 className="mt-1 text-sm font-semibold text-ink">{item.title}</h4>
                      <p className="mt-1 text-xs text-ink-secondary leading-relaxed">{item.description}</p>
                    </div>
                    <div className="flex items-center gap-5 shrink-0">
                      <span className="font-mono text-sm font-semibold text-ink tabular-nums">
                        {formatDp(item.costDp)}
                      </span>
                      {item.owned && !item.consumable ? (
                        <span className="inline-flex items-center gap-1.5 text-xs text-ok font-medium">
                          <Check className="w-3.5 h-3.5" aria-hidden="true" /> Unlocked
                        </span>
                      ) : blockedExternal ? (
                        <span className="text-xs text-ink-muted">Pending compute provider</span>
                      ) : confirmItemId === item.id ? (
                        <div className="flex items-center gap-2">
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={busyId === item.id || !canAfford}
                            onClick={() => onSpend(item)}
                          >
                            {busyId === item.id ? 'Processing…' : `Confirm ${formatDp(item.costDp)}`}
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => onConfirmItemId(null)}>Cancel</Button>
                        </div>
                      ) : (
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={!canAfford || migrationPending}
                          onClick={() => onConfirmItemId(item.id)}
                        >
                          <ShoppingBag className="w-3.5 h-3.5" aria-hidden="true" />
                          {!canAfford ? 'Insufficient DP' : 'Redeem'}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="space-y-4">
            <div>
              <h3 className="font-display text-lg font-semibold text-ink">Pilot earning policy</h3>
              <p className="text-xs text-ink-secondary mt-1">
                All rewards require verified activity and respect server-side daily ({wallet.limits.dailyEarnCap} DP) and 7-day ({wallet.limits.weeklyEarnCap} DP) caps.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line text-[11px] font-mono uppercase tracking-[0.08em] text-ink-muted">
                  <tr>
                    <th className="py-2.5 pr-4 font-normal">Activity</th>
                    <th className="py-2.5 px-4 font-normal">Source</th>
                    <th className="py-2.5 px-4 font-normal text-right">Pilot range</th>
                    <th className="py-2.5 pl-4 font-normal text-right">Default</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {DP_REWARD_POLICY.map((p) => (
                    <tr key={p.key} className="hover:bg-accent-soft/40 transition-colors">
                      <td className="py-3 pr-4">
                        <p className="font-medium text-ink">{p.label}</p>
                        <p className="text-[11px] text-ink-muted">{p.description}</p>
                      </td>
                      <td className="py-3 px-4 text-ink-muted whitespace-nowrap">{getDpSourceLabel(p.sourceSystem)}</td>
                      <td className="py-3 px-4 font-mono text-ink text-right whitespace-nowrap tabular-nums">{p.minDp}–{p.maxDp} DP</td>
                      <td className="py-3 pl-4 font-mono text-ink-secondary text-right whitespace-nowrap tabular-nums">{p.defaultDp} DP</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
