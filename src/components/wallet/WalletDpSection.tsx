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
    <div className="space-y-8">
      {/* DP Wallet KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-lg border border-line-strong bg-surface p-4">
          <p className="text-xs text-ink-muted">Available DP</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono text-ink tabular-nums">
            {formatDp(wallet.balance.availableBalance)}
          </p>
          <p className="mt-1 text-[11px] text-ink-muted">Spendable platform balance</p>
        </div>
        <div className="rounded-lg border border-line bg-surface p-4">
          <p className="text-xs text-ink-muted">Total DP earned</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono text-ok tabular-nums">
            +{formatDp(wallet.balance.lifetimeEarned)}
          </p>
          <p className="mt-1 text-[11px] text-ink-muted">Verified activity awards</p>
        </div>
        <div className="rounded-lg border border-line bg-surface p-4">
          <p className="text-xs text-ink-muted">Total DP spent</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono text-ink tabular-nums">
            {wallet.balance.lifetimeSpent > 0 ? `-${formatDp(wallet.balance.lifetimeSpent)}` : formatDp(0)}
          </p>
          <p className="mt-1 text-[11px] text-ink-muted">
            {wallet.balance.lifetimeRefunded > 0 ? `${formatDp(wallet.balance.lifetimeRefunded)} refunded` : 'Catalog redemptions'}
          </p>
        </div>
        <div className="rounded-lg border border-line bg-surface p-4">
          <p className="text-xs text-ink-muted">Pending DP rewards</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono text-warn tabular-nums">
            {formatDp(pendingTotalDp)}
          </p>
          <p className="mt-1 text-[11px] text-ink-muted">
            {blockedCount > 0 ? `${blockedCount} cap-blocked / retry queued` : 'Awaiting settlement'}
          </p>
        </div>
      </div>

      {/* Earn cap meters */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 rounded-lg border border-line bg-surface p-5">
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-ink-secondary font-medium">Daily earn cap (UTC)</span>
            <span className="font-mono text-ink tabular-nums">
              {dailyEarned} / {wallet.limits.dailyEarnCap} DP
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-canvas-subtle overflow-hidden">
            <div
              className="h-full rounded-full bg-accent transition-transform duration-200 origin-left"
              style={{ transform: `scaleX(${dailyPct / 100})` }}
              aria-hidden="true"
            />
          </div>
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-ink-secondary font-medium">Rolling 7-day earn cap</span>
            <span className="font-mono text-ink tabular-nums">
              {weeklyEarned} / {wallet.limits.weeklyEarnCap} DP
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-canvas-subtle overflow-hidden">
            <div
              className="h-full rounded-full bg-accent transition-transform duration-200 origin-left"
              style={{ transform: `scaleX(${weeklyPct / 100})` }}
              aria-hidden="true"
            />
          </div>
        </div>
      </div>

      {/* DP Transaction Ledger */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-canvas-subtle border border-line w-fit" role="group" aria-label="Filter DP transactions">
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
                  className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer transition-colors ${
                    active ? 'bg-surface text-ink shadow-xs' : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <Button size="sm" variant="secondary" onClick={onReconcile} className="self-start sm:self-auto">
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Verify ledger integrity
          </Button>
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
          <div className="overflow-x-auto rounded-lg border border-line bg-surface">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-canvas-subtle text-ink-muted">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Date</th>
                  <th className="py-2.5 px-4 font-medium">Description</th>
                  <th className="py-2.5 px-4 font-medium">Source</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium text-right">Amount</th>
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
                    <tr key={tx.id} className="hover:bg-surface-hover/60 transition-colors">
                      <td className="py-3 px-4 font-mono text-ink-muted whitespace-nowrap tabular-nums">
                        {formatShortDate(tx.date)}
                      </td>
                      <td className="py-3 px-4 text-ink max-w-md">
                        <p className="font-medium text-ink">{tx.description}</p>
                        {tx.detail ? <p className="text-[11px] text-ink-muted mt-0.5">{tx.detail}</p> : null}
                      </td>
                      <td className="py-3 px-4 text-ink-muted whitespace-nowrap">
                        {tx.typeLabel} · {tx.sourceLabel}
                      </td>
                      <td className={`py-3 px-4 whitespace-nowrap capitalize ${statusTone}`}>
                        {tx.status.replace(/_/g, ' ')}
                      </td>
                      <td className={`py-3 px-4 font-mono font-semibold text-right whitespace-nowrap tabular-nums ${amountTone}`}>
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
        <div className="space-y-8 pt-4 border-t border-line">
          {wallet.eligibleContributions.length > 0 ? (
            <section className="space-y-3">
              <h3 className="text-base font-semibold text-ink">Claim verified contributions</h3>
              <div className="divide-y divide-line rounded-lg border border-line bg-surface">
                {wallet.eligibleContributions.map((c) => (
                  <div key={c.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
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

          <section className="space-y-3">
            <div>
              <h3 className="text-base font-semibold text-ink">Spend DP catalog</h3>
              <p className="text-xs text-ink-secondary mt-1">
                Approved non-financial customizations and conveniences only. DP never buys PR, ranks, challenge wins, or cash value.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {catalog.map((item) => {
                const blockedExternal = item.runtimeMode === 'requires_external_provider';
                const canAfford = wallet.balance.availableBalance >= item.costDp;
                return (
                  <div key={item.id} className="rounded-lg border border-line bg-surface p-5 flex flex-col justify-between gap-4">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2 text-xs text-ink-muted">
                        <span className="capitalize">{item.category.replace(/_/g, ' ')}</span>
                        <span className="font-mono font-semibold text-ink tabular-nums">{formatDp(item.costDp)}</span>
                      </div>
                      <h4 className="text-sm font-semibold text-ink">{item.title}</h4>
                      <p className="text-xs text-ink-secondary leading-relaxed">{item.description}</p>
                    </div>
                    <div>
                      {item.owned && !item.consumable ? (
                        <span className="inline-flex items-center gap-1.5 text-xs text-ok font-medium">
                          <Check className="w-3.5 h-3.5" aria-hidden="true" /> Unlocked on your account
                        </span>
                      ) : blockedExternal ? (
                        <p className="text-xs text-ink-muted">Pending external compute provider setup.</p>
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
                          {!canAfford ? 'Insufficient DP' : `Redeem for ${formatDp(item.costDp)}`}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="space-y-3">
            <div>
              <h3 className="text-base font-semibold text-ink">Pilot earning policy</h3>
              <p className="text-xs text-ink-secondary mt-1">
                All rewards require verified activity and respect server-side daily ({wallet.limits.dailyEarnCap} DP) and 7-day ({wallet.limits.weeklyEarnCap} DP) caps.
              </p>
            </div>
            <div className="overflow-x-auto rounded-lg border border-line bg-surface">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line bg-canvas-subtle text-ink-muted">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Activity</th>
                    <th className="py-2.5 px-4 font-medium">Source</th>
                    <th className="py-2.5 px-4 font-medium text-right">Pilot range</th>
                    <th className="py-2.5 px-4 font-medium text-right">Default</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {DP_REWARD_POLICY.map((p) => (
                    <tr key={p.key}>
                      <td className="py-2.5 px-4">
                        <p className="font-medium text-ink">{p.label}</p>
                        <p className="text-[11px] text-ink-muted">{p.description}</p>
                      </td>
                      <td className="py-2.5 px-4 text-ink-muted whitespace-nowrap">{getDpSourceLabel(p.sourceSystem)}</td>
                      <td className="py-2.5 px-4 font-mono text-ink text-right whitespace-nowrap tabular-nums">{p.minDp}–{p.maxDp} DP</td>
                      <td className="py-2.5 px-4 font-mono text-ink-secondary text-right whitespace-nowrap tabular-nums">{p.defaultDp} DP</td>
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
