import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Check,
  Coins,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../app/AuthContext';
import { apiRequest } from '../services/api';
import { formatShortDate } from '../lib/format';
import { updatePageSeo } from '../lib/seo';
import {
  CONVERSION_SCENARIOS,
  DP_REWARD_POLICY,
  DP_SPEND_CATALOG,
  MONETIZATION_STREAMS,
  formatDp,
  getDpSourceLabel,
  getDpTransactionLabel,
  type DpBalanceSummary,
  type DpLedgerEntry,
  type DpSourceSystem,
  type DpTransactionType,
} from '../lib/unifiedEconomy';
import { Button, LinkButton } from '../components/ui/Button';
import { EmptyState, SkeletonRow } from '../components/ui/StateViews';

type WalletTab = 'overview' | 'earn' | 'spend' | 'legacy' | 'commercial';

interface EligibleContribution {
  id: string;
  projectName: string;
  projectSlug: string;
  contributionType: string;
  verificationStatus: string;
  description: string;
  rewardDp: number;
}

interface PendingRewardItem {
  id: string;
  policyKey: string;
  sourceSystem: string;
  sourceEventId: string;
  proposedDp: number;
  reason: string;
  status: string;
  createdAt: string;
}

interface EntitlementItem {
  id: string;
  catalogItemId: string;
  title: string;
  category: string;
  status: string;
  createdAt: string;
}

interface WalletPayload {
  balance: DpBalanceSummary;
  recentTransactions: DpLedgerEntry[];
  pendingRewards: PendingRewardItem[];
  eligibleContributions: EligibleContribution[];
  entitlements: EntitlementItem[];
  legacyReadOnly: {
    dwc: { available: number; earned: number; spent: number; present: boolean };
    gp: { total: number; present: boolean };
    np: { total: number; present: boolean };
    note: string;
  };
  professionalReputation: {
    total: number;
    independentFromDp: boolean;
    note: string;
  };
  limits: {
    dailyEarnCap: number;
    weeklyEarnCap: number;
  };
}

interface CatalogItemPayload {
  id: string;
  category: string;
  title: string;
  description: string;
  costDp: number;
  runtimeMode: 'ledger_active' | 'requires_external_provider';
  consumable: boolean;
  owned: boolean;
}

export default function WalletPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState<WalletTab>('overview');
  const [wallet, setWallet] = useState<WalletPayload | null>(null);
  const [transactions, setTransactions] = useState<DpLedgerEntry[]>([]);
  const [catalog, setCatalog] = useState<CatalogItemPayload[]>([]);
  const [txTypeFilter, setTxTypeFilter] = useState<string>('all');
  const [txSourceFilter, setTxSourceFilter] = useState<string>('all');
  const [loading, setLoading] = useState(true);
  const [migrationPending, setMigrationPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reconcileMsg, setReconcileMsg] = useState<string | null>(null);
  const [confirmItemId, setConfirmItemId] = useState<string | null>(null);

  useEffect(() => {
    updatePageSeo({
      title: 'Draftwork Points Wallet',
      description:
        'Canonical wallet for Draftwork Points (DP) — the sole spendable in-platform currency, strictly separate from Professional Reputation (PR) and real-money payments.',
      path: '/wallet',
    });
  }, []);

  const loadWallet = useCallback(async () => {
    if (!user) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    setMigrationPending(false);
    try {
      const [walletRes, catalogRes] = await Promise.all([
        apiRequest<WalletPayload>('/api/wallet'),
        apiRequest<{ items: CatalogItemPayload[] }>('/api/wallet/catalog'),
      ]);
      setWallet(walletRes);
      setTransactions(walletRes.recentTransactions ?? []);
      setCatalog(catalogRes.items ?? []);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load Draftwork Points wallet.';
      if (/migration 0022|migration_pending|501/i.test(msg)) {
        setMigrationPending(true);
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadWallet();
  }, [loadWallet]);

  const loadFilteredTransactions = useCallback(async () => {
    if (!user || migrationPending || !wallet) return;
    const params = new URLSearchParams();
    params.set('limit', '100');
    if (txTypeFilter !== 'all') params.set('type', txTypeFilter);
    if (txSourceFilter !== 'all') params.set('source', txSourceFilter);
    try {
      const res = await apiRequest<{ transactions: DpLedgerEntry[] }>(`/api/wallet/transactions?${params.toString()}`);
      setTransactions(res.transactions ?? []);
    } catch {
      // Keep previous list on transient error
    }
  }, [user, migrationPending, wallet, txTypeFilter, txSourceFilter]);

  useEffect(() => {
    if (wallet) {
      loadFilteredTransactions();
    }
  }, [txTypeFilter, txSourceFilter, loadFilteredTransactions]);

  const handleClaim = async (contributionId: string) => {
    setBusyId(contributionId);
    setNotice(null);
    try {
      const res = await apiRequest<{ entry: DpLedgerEntry }>('/api/wallet/claim-contribution', {
        method: 'POST',
        body: JSON.stringify({ contributionId }),
      });
      setNotice({ kind: 'ok', text: `Awarded ${formatDp(res.entry.amount)} for your verified contribution.` });
      await loadWallet();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Could not claim DP reward.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleSpend = async (item: CatalogItemPayload) => {
    setBusyId(item.id);
    setNotice(null);
    try {
      const idempotencyKey = `web-spend:${user?.id ?? 'u'}:${item.id}:${crypto.randomUUID()}`;
      await apiRequest('/api/wallet/spend', {
        method: 'POST',
        body: JSON.stringify({ itemId: item.id, idempotencyKey }),
      });
      setConfirmItemId(null);
      setNotice({ kind: 'ok', text: `Spent ${formatDp(item.costDp)} on "${item.title}". Recorded in your append-only DP ledger.` });
      await loadWallet();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Could not complete DP spend.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleReconcile = async () => {
    setReconcileMsg(null);
    try {
      const res = await apiRequest<{ inSync: boolean; drift: number; ledger: DpBalanceSummary }>('/api/wallet/reconcile');
      setReconcileMsg(
        res.inSync
          ? `Ledger verified across ${res.ledger.entryCount} entries — cache matches canonical balance (${formatDp(res.ledger.availableBalance)}).`
          : `Integrity check flagged drift of ${res.drift} DP. Contact an administrator.`,
      );
    } catch (err) {
      setReconcileMsg(err instanceof Error ? err.message : 'Reconciliation check unavailable.');
    }
  };

  const effectiveCatalog: CatalogItemPayload[] =
    catalog.length > 0
      ? catalog
      : DP_SPEND_CATALOG.map((c) => ({
          id: c.id,
          category: c.category,
          title: c.title,
          description: c.description,
          costDp: c.costDp,
          runtimeMode: c.runtimeMode,
          consumable: c.consumable,
          owned: false,
        }));

  return (
    <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-12 md:py-16 space-y-8">
      {/* Header */}
      <header className="pb-8 border-b border-line flex flex-col lg:flex-row lg:items-end justify-between gap-6">
        <div className="max-w-3xl space-y-3">
          <p className="text-xs font-medium text-ink-muted inline-flex items-center gap-1.5">
            <Wallet className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
            Unified Draftwork Economy
          </p>
          <h1 className="text-3xl md:text-4xl font-semibold tracking-tight text-ink">
            Draftwork Points wallet
          </h1>
          <p className="text-sm md:text-base leading-relaxed text-ink-secondary">
            <strong>Draftwork Points (DP)</strong> is the sole spendable in-platform currency—unifying eligible rewards from Gaming, Nysor, Challenges, and verified contributions. <strong>Professional Reputation (PR)</strong> and real-money commercial plans remain strictly independent.
          </p>
          <div className="pt-1 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-ink-muted">
            <span>Cash redemption: Disabled</span>
            <span aria-hidden="true">·</span>
            <span>User transfers: Disabled</span>
            <span aria-hidden="true">·</span>
            <span>Buys reputation or rank: Never</span>
            <span aria-hidden="true">·</span>
            <Link to="/leaderboards" className="text-ink-secondary hover:text-accent inline-flex items-center gap-1">
              PR Leaderboards <ArrowRight className="w-3 h-3" aria-hidden="true" />
            </Link>
          </div>
        </div>

        {wallet ? (
          <div className="rounded-lg border border-line-strong bg-surface px-5 py-4 min-w-[240px]">
            <p className="text-xs text-ink-muted">Available DP balance</p>
            <p className="mt-1 text-3xl font-semibold font-mono text-ink tabular-nums">
              {formatDp(wallet.balance.availableBalance)}
            </p>
            <div className="mt-2 flex items-center justify-between text-[11px] font-mono text-ink-muted">
              <span>Cap: {wallet.limits.dailyEarnCap}/day</span>
              <span aria-hidden="true">·</span>
              <span>{wallet.limits.weeklyEarnCap}/7d</span>
            </div>
          </div>
        ) : null}
      </header>

      {/* Three-system clarity bar */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-lg border border-line bg-surface p-4 space-y-1">
          <p className="text-xs font-semibold text-ink inline-flex items-center gap-1.5">
            <Coins className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
            1. Draftwork Points (DP)
          </p>
          <p className="text-xs text-ink-secondary leading-relaxed">
            Universal non-cash points currency for profile &amp; guild customization and platform conveniences.
          </p>
        </div>
        <div className="rounded-lg border border-line bg-surface p-4 space-y-1">
          <p className="text-xs font-semibold text-ink inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-ok" aria-hidden="true" />
            2. Professional Reputation (PR)
          </p>
          <p className="text-xs text-ink-secondary leading-relaxed">
            Independent, evidence-based credibility ledger. Cannot be bought, transferred, or traded for DP.
            {wallet ? (
              <span className="block mt-1 font-mono text-ink tabular-nums">
                Your PR: {wallet.professionalReputation.total.toLocaleString()}
              </span>
            ) : null}
          </p>
        </div>
        <div className="rounded-lg border border-line bg-surface p-4 space-y-1">
          <p className="text-xs font-semibold text-ink inline-flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-ink-secondary" aria-hidden="true" />
            3. Real-money economy
          </p>
          <p className="text-xs text-ink-secondary leading-relaxed">
            Commercial memberships, sponsorships, hiring tools, and commissions. Completely separate from DP &amp; PR.
          </p>
        </div>
      </section>

      {notice ? (
        <div
          role={notice.kind === 'error' ? 'alert' : 'status'}
          className={`rounded-md border px-4 py-3 text-xs ${
            notice.kind === 'error' ? 'border-danger/50 text-danger bg-surface' : 'border-ok/40 text-ok bg-surface'
          }`}
        >
          {notice.text}
        </div>
      ) : null}

      {/* Tabs */}
      <div role="tablist" className="flex items-center gap-5 border-b border-line overflow-x-auto" aria-label="Wallet sections">
        {(
          [
            ['overview', 'Balance & History'],
            ['earn', 'Earn DP'],
            ['spend', 'Spend DP'],
            ['legacy', 'Legacy Balances'],
            ['commercial', 'Commercial Plans'],
          ] as Array<[WalletTab, string]>
        ).map(([id, label]) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(id)}
              className={`relative pb-3 text-sm font-medium whitespace-nowrap cursor-pointer transition-colors ${
                active ? 'text-ink' : 'text-ink-muted hover:text-ink-secondary'
              }`}
            >
              {label}
              {active ? <span className="absolute left-0 right-0 bottom-0 h-[2px] bg-accent" aria-hidden="true" /> : null}
            </button>
          );
        })}
      </div>

      {!user && (tab === 'overview' || tab === 'legacy') ? (
        <EmptyState
          title="Sign in to view your Draftwork Points wallet"
          description="Your append-only DP balance, transaction history, pending rewards, and read-only legacy balances are private to your account."
          action={<LinkButton to="/login">Sign in</LinkButton>}
        />
      ) : migrationPending && (tab === 'overview' || tab === 'legacy') ? (
        <div className="rounded-lg border border-line bg-surface p-6 space-y-2">
          <h2 className="text-sm font-semibold text-ink">Canonical DP ledger awaiting migration 0022</h2>
          <p className="text-xs text-ink-secondary leading-relaxed">
            The unified Draftwork Points wallet is ready in code and verified against an in-memory D1 rehearsal. Apply additive migration <span className="font-mono">0022_unified_draftwork_economy.sql</span> on the Cloudflare Workers + D1 backend to activate live DP balances and history.
          </p>
        </div>
      ) : loading && user && (tab === 'overview' || tab === 'legacy') ? (
        <div className="space-y-3">
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </div>
      ) : error && (tab === 'overview' || tab === 'legacy') ? (
        <div className="rounded-lg border border-danger/40 bg-surface p-5 text-xs text-danger">{error}</div>
      ) : null}

      {/* TAB 1: Overview & History */}
      {tab === 'overview' && wallet ? (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            {[
              ['Earned', wallet.balance.lifetimeEarned],
              ['Spent', wallet.balance.lifetimeSpent],
              ['Refunded', wallet.balance.lifetimeRefunded],
              ['Migrated', wallet.balance.lifetimeMigrated],
              ['Net adjustments', wallet.balance.lifetimeAdjusted + wallet.balance.lifetimeReversed],
            ].map(([label, val]) => (
              <div key={String(label)} className="rounded-md border border-line bg-surface p-3.5">
                <p className="text-[11px] text-ink-muted">{label}</p>
                <p className="mt-1 font-mono text-base font-semibold text-ink tabular-nums">
                  {formatDp(Number(val))}
                </p>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter by transaction type"
                value={txTypeFilter}
                onChange={(e) => setTxTypeFilter(e.target.value)}
                className="h-9 rounded-md border border-line bg-canvas px-2.5 text-xs text-ink"
              >
                <option value="all">All types</option>
                {(['earn', 'spend', 'refund', 'reversal', 'migration', 'admin_adjustment'] as DpTransactionType[]).map((t) => (
                  <option key={t} value={t}>{getDpTransactionLabel(t)}</option>
                ))}
              </select>
              <select
                aria-label="Filter by source system"
                value={txSourceFilter}
                onChange={(e) => setTxSourceFilter(e.target.value)}
                className="h-9 rounded-md border border-line bg-canvas px-2.5 text-xs text-ink"
              >
                <option value="all">All sources</option>
                {(['gaming', 'nysor', 'challenges', 'community', 'contributions', 'marketplace', 'guild', 'legacy_migration', 'admin'] as DpSourceSystem[]).map((s) => (
                  <option key={s} value={s}>{getDpSourceLabel(s)}</option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="secondary" onClick={handleReconcile}>
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                Verify ledger integrity
              </Button>
            </div>
          </div>

          {reconcileMsg ? (
            <p className="text-xs font-mono text-ink-secondary">{reconcileMsg}</p>
          ) : null}

          {transactions.length === 0 ? (
            <EmptyState
              title="No Draftwork Points transactions yet"
              description="Complete verified quests, missions, challenges, or approved contributions to earn DP."
              action={<Button size="sm" variant="secondary" onClick={() => setTab('earn')}>View earning policy</Button>}
            />
          ) : (
            <div className="overflow-x-auto border border-line rounded-lg bg-surface">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line bg-canvas text-ink-muted">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Date</th>
                    <th className="py-2.5 px-4 font-medium">Type</th>
                    <th className="py-2.5 px-4 font-medium">Source</th>
                    <th className="py-2.5 px-4 font-medium">Description</th>
                    <th className="py-2.5 px-4 font-medium text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {transactions.map((tx) => (
                    <tr key={tx.id}>
                      <td className="py-2.5 px-4 font-mono text-ink-muted whitespace-nowrap">
                        {formatShortDate(tx.createdAt)}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap text-ink-secondary">
                        {getDpTransactionLabel(tx.transactionType)}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap text-ink-muted">
                        {getDpSourceLabel(tx.sourceSystem)}
                      </td>
                      <td className="py-2.5 px-4 text-ink max-w-md">{tx.description}</td>
                      <td
                        className={`py-2.5 px-4 font-mono font-semibold text-right whitespace-nowrap tabular-nums ${
                          tx.amount > 0 ? 'text-ok' : 'text-ink'
                        }`}
                      >
                        {tx.amount > 0 ? `+${formatDp(tx.amount)}` : formatDp(tx.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}

      {/* TAB 2: Earn DP */}
      {tab === 'earn' ? (
        <div className="space-y-8">
          {wallet && wallet.eligibleContributions.length > 0 ? (
            <section className="space-y-3">
              <h2 className="text-base font-semibold text-ink">Claim verified contributions</h2>
              <div className="divide-y divide-line border border-line rounded-lg bg-surface">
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
                      onClick={() => handleClaim(c.id)}
                      className="shrink-0"
                    >
                      {busyId === c.id ? 'Claiming…' : `Claim +${formatDp(c.rewardDp)}`}
                    </Button>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {wallet && wallet.pendingRewards.length > 0 ? (
            <section className="space-y-3">
              <h2 className="text-base font-semibold text-ink">Pending review-gated rewards</h2>
              <div className="divide-y divide-line border border-line rounded-lg bg-surface">
                {wallet.pendingRewards.map((p) => (
                  <div key={p.id} className="p-4 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <p className="text-ink font-medium">{p.reason}</p>
                      <p className="text-ink-muted mt-0.5">{p.sourceSystem} · {p.status}</p>
                    </div>
                    <span className="font-mono font-semibold text-ink tabular-nums">+{formatDp(p.proposedDp)}</span>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          <section className="space-y-3">
            <div>
              <h2 className="text-base font-semibold text-ink">Pilot reward schedule</h2>
              <p className="text-xs text-ink-secondary mt-1">
                All awards require verified activity and are subject to daily and weekly anti-farming limits. These are pilot ranges adjustable by platform admins within strict bounds.
              </p>
            </div>
            <div className="overflow-x-auto border border-line rounded-lg bg-surface">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line bg-canvas text-ink-muted">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Activity</th>
                    <th className="py-2.5 px-4 font-medium">System</th>
                    <th className="py-2.5 px-4 font-medium">Pilot DP range</th>
                    <th className="py-2.5 px-4 font-medium">Default</th>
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
                      <td className="py-2.5 px-4 font-mono text-ink whitespace-nowrap tabular-nums">
                        {p.minDp}–{p.maxDp} DP
                      </td>
                      <td className="py-2.5 px-4 font-mono text-ink-secondary whitespace-nowrap tabular-nums">
                        {p.defaultDp} DP
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : null}

      {/* TAB 3: Spend DP */}
      {tab === 'spend' ? (
        <div className="space-y-6">
          <p className="text-xs text-ink-secondary max-w-2xl">
            Draftwork Points can only be spent on approved non-financial customizations and conveniences. DP can never buy Professional Reputation, Gaming or Nysor ranks, challenge wins, hiring priority, or cash value.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {effectiveCatalog.map((item) => {
              const blockedExternal = item.runtimeMode === 'requires_external_provider';
              const canAfford = wallet ? wallet.balance.availableBalance >= item.costDp : false;
              return (
                <div key={item.id} className="rounded-lg border border-line bg-surface p-5 flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-ink-muted">
                      <span>{item.category.replace(/_/g, ' ')}</span>
                      <span className="text-ink font-semibold tabular-nums">{formatDp(item.costDp)}</span>
                    </div>
                    <h3 className="text-sm font-semibold text-ink">{item.title}</h3>
                    <p className="text-xs text-ink-secondary leading-relaxed">{item.description}</p>
                  </div>
                  <div>
                    {item.owned && !item.consumable ? (
                      <span className="inline-flex items-center gap-1.5 text-xs text-ok font-medium">
                        <Check className="w-3.5 h-3.5" aria-hidden="true" /> Unlocked on your account
                      </span>
                    ) : blockedExternal ? (
                      <p className="text-[11px] text-ink-muted">Pending external compute provider setup.</p>
                    ) : !user ? (
                      <LinkButton to="/login" size="sm" variant="secondary">Sign in to spend</LinkButton>
                    ) : confirmItemId === item.id ? (
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={busyId === item.id || !canAfford}
                          onClick={() => handleSpend(item)}
                        >
                          {busyId === item.id ? 'Processing…' : `Confirm ${formatDp(item.costDp)}`}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setConfirmItemId(null)}>Cancel</Button>
                      </div>
                    ) : (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={!wallet || !canAfford || migrationPending}
                        onClick={() => setConfirmItemId(item.id)}
                      >
                        <ShoppingBag className="w-3.5 h-3.5" aria-hidden="true" />
                        {wallet && !canAfford ? 'Insufficient DP' : `Redeem for ${formatDp(item.costDp)}`}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* TAB 4: Legacy Balances */}
      {tab === 'legacy' && wallet ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-lg border border-line bg-surface p-5 space-y-1">
              <p className="text-xs text-ink-muted">Legacy Draftwork Credits (DWC)</p>
              <p className="font-mono text-2xl font-semibold text-ink tabular-nums">
                {wallet.legacyReadOnly.dwc.available.toLocaleString()} DWC
              </p>
              <p className="text-[11px] text-ink-muted">Baseline anchor: 1 DWC = 1 DP (read-only historical ledger)</p>
            </div>
            <div className="rounded-lg border border-line bg-surface p-5 space-y-1">
              <p className="text-xs text-ink-muted">Gaming Points (GP — progression)</p>
              <p className="font-mono text-2xl font-semibold text-ink tabular-nums">
                {wallet.legacyReadOnly.gp.total.toLocaleString()} GP
              </p>
              <p className="text-[11px] text-ink-muted">Retained for Gaming levels &amp; seasonal leaderboards only.</p>
            </div>
            <div className="rounded-lg border border-line bg-surface p-5 space-y-1">
              <p className="text-xs text-ink-muted">Nysor Points (NP — rank progression)</p>
              <p className="font-mono text-2xl font-semibold text-ink tabular-nums">
                {wallet.legacyReadOnly.np.total.toLocaleString()} NP
              </p>
              <p className="text-[11px] text-ink-muted">Retained for Nysor ranks &amp; specialization competency only.</p>
            </div>
          </div>

          <section className="rounded-lg border border-line bg-surface p-5 space-y-3">
            <h2 className="text-sm font-semibold text-ink">Proposed legacy conversion scenarios (gated)</h2>
            <p className="text-xs text-ink-secondary">
              One-time conversion into DP requires verified production snapshot review and explicit admin approval. No live balances are altered automatically.
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              {CONVERSION_SCENARIOS.map((s) => (
                <div key={s.id} className="rounded-md border border-line bg-canvas p-3.5 space-y-1">
                  <p className="font-semibold text-ink">{s.label}</p>
                  <p className="font-mono text-[11px] text-ink-secondary">
                    DWC {s.dwc.denominator}:1 · GP {s.gp.denominator}:1 · NP {s.np.denominator}:1
                  </p>
                  <p className="text-[11px] text-ink-muted">{s.description}</p>
                </div>
              ))}
            </div>
          </section>
        </div>
      ) : null}

      {/* TAB 5: Commercial Plans */}
      {tab === 'commercial' ? (
        <div className="space-y-5">
          <div className="rounded-lg border border-line bg-surface p-5 space-y-1.5">
            <h2 className="text-sm font-semibold text-ink">Real-money commercial economy (separate from DP)</h2>
            <p className="text-xs text-ink-secondary">
              No payment processor, escrow, or custody service is currently active on this environment. Commercial products will never sell Professional Reputation, challenge wins, or direct DP exchange.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {MONETIZATION_STREAMS.map((m) => (
              <div key={m.id} className="rounded-lg border border-line bg-surface p-5 space-y-2">
                <div className="flex items-center justify-between text-[11px] font-mono text-ink-muted">
                  <span>Priority #{m.priority}</span>
                  <span>{m.category}</span>
                </div>
                <h3 className="text-sm font-semibold text-ink">{m.title}</h3>
                <p className="text-xs text-ink-secondary leading-relaxed">{m.summary}</p>
                <p className="text-[11px] text-ink-muted pt-1">Status: Architecture ready (provider unconfigured)</p>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
