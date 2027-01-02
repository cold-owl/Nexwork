import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { RefreshCw, ShieldAlert } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { formatShortDate } from '../../lib/format';
import {
  DRAFTWORK_COMMERCE_CONFIG,
  DRAFTWORK_COMMERCE_STREAMS,
  formatDp,
} from '../../lib/unifiedEconomy';
import { Button } from '../ui/Button';

type AdminEconomyTab = 'dp' | 'reputation' | 'commerce';

interface AdminEconomyOverview {
  totals: {
    activeWallets: number;
    totalEntries: number;
    totalEarned: number;
    totalSpent: number;
    totalRefunded: number;
    netSupply: number;
  };
  policies: Array<{
    key: string;
    label: string;
    sourceSystem: string;
    minDp: number;
    maxDp: number;
    defaultDp: number;
    dailyCap: number;
    weeklyCap: number;
    active: boolean;
  }>;
  pendingRewards?: Array<{
    id: string;
    user_id: string;
    username?: string | null;
    policy_key: string;
    source_system: string;
    source_event_id: string;
    proposed_dp: number;
    reason: string;
    status: 'pending' | 'approved';
    reviewed_by_user_id?: string | null;
    review_note?: string | null;
    created_at: string;
    updated_at: string;
  }>;
  rewardEvents?: Array<{
    id: string;
    user_id: string;
    policy_key: string;
    source_system: string;
    source_event_id: string;
    requested_dp: number;
    status: string;
    attempts: number;
    max_attempts: number;
    last_error_code: string | null;
    last_error: string | null;
    updated_at: string;
  }>;
  fraudSignals: Array<{
    id: string;
    user_id: string;
    signal_type: string;
    severity: string;
    source_system: string;
    detail: string;
    created_at: string;
  }>;
  reputation: {
    totalEntries: number;
    totalReputation: number;
    uniqueUsers: number;
    recentEntries: Array<{
      id: string;
      user_id: string;
      entry_type: string;
      category: string;
      amount: number;
      reason: string;
      created_at: string;
    }>;
  };
  commerce: {
    brandName: string;
    defaultCurrency: string;
    supportedCurrencies: string[];
    paymentProviderConfigured: boolean;
    escrowEnabled: boolean;
    custodyEnabled: boolean;
    activeServiceListings?: number;
    recordedOrders: number;
  };
}

export function AdminEconomyPanel({ isAdmin }: { isAdmin: boolean }) {
  const [tab, setTab] = useState<AdminEconomyTab>('dp');
  const [data, setData] = useState<AdminEconomyOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reconcileResult, setReconcileResult] = useState<string | null>(null);
  const [reviewingPendingId, setReviewingPendingId] = useState<string | null>(null);

  const [adjUsername, setAdjUsername] = useState('');
  const [adjAmount, setAdjAmount] = useState('');
  const [adjReason, setAdjReason] = useState('');

  const load = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<AdminEconomyOverview>('/api/admin/economy/overview');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Economy admin requires migrations 0022–0023.');
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    load();
  }, [load]);

  const handleAdjust = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    try {
      await apiRequest('/api/admin/economy/adjust', {
        method: 'POST',
        body: JSON.stringify({
          username: adjUsername.trim(),
          amount: Number.parseInt(adjAmount, 10),
          reason: adjReason.trim(),
          idempotencyKey: `adm-adj:${adjUsername.trim()}:${Date.now()}`,
        }),
      });
      setNotice(`Recorded audited DP adjustment for @${adjUsername.trim()}.`);
      setAdjUsername('');
      setAdjAmount('');
      setAdjReason('');
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Adjustment failed.');
    }
  };

  const handleReconcile = async () => {
    setReconcileResult(null);
    try {
      let cursor = '';
      let totalChecked = 0;
      let totalDrift = 0;
      let totalMissingCache = 0;
      let totalEligible = 0;
      let hasMore = true;
      let pages = 0;
      while (hasMore && pages < 50) {
        const qs = cursor ? `?afterUserId=${encodeURIComponent(cursor)}&limit=100` : '?limit=100';
        const res = await apiRequest<{
          totalEligibleUsers: number;
          checkedUsers: number;
          driftCount: number;
          missingCacheCount: number;
          hasMore: boolean;
          nextCursor: string | null;
        }>(`/api/admin/economy/reconcile${qs}`);
        totalEligible = res.totalEligibleUsers;
        totalChecked += res.checkedUsers;
        totalDrift += res.driftCount;
        totalMissingCache += res.missingCacheCount;
        hasMore = res.hasMore && Boolean(res.nextCursor);
        cursor = res.nextCursor ?? '';
        pages += 1;
      }
      if (hasMore) {
        setReconcileResult(
          `Checked ${totalChecked}/${totalEligible} wallet(s) (partial — ${totalDrift} drift found so far).`,
        );
      } else if (totalDrift === 0) {
        setReconcileResult(`All ${totalChecked}/${totalEligible} wallet(s) reconciled with 0 drift.`);
      } else {
        setReconcileResult(
          `Drift detected on ${totalDrift} of ${totalChecked} wallet(s) (${totalMissingCache} missing balance cache row(s)).`,
        );
      }
    } catch (err) {
      setReconcileResult(err instanceof Error ? err.message : 'Reconciliation unavailable.');
    }
  };

  const handleReviewPending = async (rewardId: string, decision: 'approve' | 'reject') => {
    setNotice(null);
    setReviewingPendingId(rewardId);
    try {
      const res = await apiRequest<{ status?: string; entry?: { amount: number } }>(
        `/api/admin/economy/pending/${encodeURIComponent(rewardId)}/review`,
        {
          method: 'POST',
          body: JSON.stringify({
            decision,
            note: decision === 'approve' ? 'Reviewed in Admin Economy Control Center.' : 'Rejected in Admin Economy Control Center.',
          }),
        },
      );
      if (decision === 'approve') {
        setNotice(
          res.status === 'issued'
            ? `Pending reward ${rewardId} issued (${res.entry?.amount ?? 0} DP).`
            : `Pending reward ${rewardId} approval resumed.`,
        );
      } else {
        setNotice(`Pending reward ${rewardId} rejected.`);
      }
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Pending reward review failed.');
      await load();
    } finally {
      setReviewingPendingId(null);
    }
  };

  const handleRetryEvent = async (eventId: string) => {
    setNotice(null);
    try {
      const res = await apiRequest<{ eventStatus?: string; amount?: number }>(
        `/api/admin/economy/events/${encodeURIComponent(eventId)}/retry`,
        { method: 'POST' },
      );
      setNotice(`Reward event ${eventId} resolved with status "${res.eventStatus ?? 'issued'}".`);
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Retry failed.');
      await load();
    }
  };

  if (!isAdmin) {
    return (
      <div className="border-b border-line py-4 text-sm text-ink-secondary">
        Administrator privileges are required to manage Draftwork Points, Professional Reputation oversight, and Draftwork Commerce.
      </div>
    );
  }

  if (loading) return <p className="text-sm text-ink-muted">Loading economy controls…</p>;
  if (error) {
    return (
      <div className="border-b border-line py-4 space-y-2">
        <h2 className="text-sm font-semibold text-ink">Economy ledger awaiting migrations 0022–0023</h2>
        <p className="text-xs text-ink-secondary">{error}</p>
      </div>
    );
  }
  if (!data) return null;

  return (
    <div className="space-y-6">
      <div role="tablist" aria-label="Economy pillars" className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line">
        {(
          [
            ['dp', 'Draftwork Points'],
            ['reputation', 'Professional Reputation'],
            ['commerce', 'Draftwork Commerce'],
          ] as Array<[AdminEconomyTab, string]>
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

      {notice ? (
        <div className="border-b border-line py-2.5 text-xs text-ink">{notice}</div>
      ) : null}

      {/* PILLAR 1: Draftwork Points (DP) */}
      {tab === 'dp' ? (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            {[
              ['Active wallets', data.totals.activeWallets.toLocaleString()],
              ['Total DP earned', formatDp(data.totals.totalEarned)],
              ['Total DP spent', formatDp(data.totals.totalSpent)],
              ['Total DP refunded', formatDp(data.totals.totalRefunded)],
              ['Net circulating DP', formatDp(data.totals.netSupply)],
            ].map(([label, value]) => (
              <div key={String(label)} className="border-b border-line py-4">
                <p className="text-[11px] text-ink-muted">{label}</p>
                <p className="mt-1 font-mono text-lg font-semibold text-ink tabular-nums">{value}</p>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" variant="secondary" onClick={handleReconcile}>
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Reconcile all wallets
            </Button>
            {reconcileResult ? <span className="text-xs font-mono text-ink-secondary">{reconcileResult}</span> : null}
          </div>

          <section className="border-b border-line py-4 space-y-3">
            <h3 className="text-sm font-semibold text-ink">Audited DP adjustment</h3>
            <p className="text-xs text-ink-secondary">
              Every manual adjustment is append-only, idempotent, and permanently recorded in the economy audit log.
            </p>
            <form onSubmit={handleAdjust} className="grid grid-cols-1 md:grid-cols-4 gap-2">
              <input
                required
                placeholder="username"
                value={adjUsername}
                onChange={(e) => setAdjUsername(e.target.value)}
                className="h-9 px-3 text-xs rounded-md border border-line bg-canvas text-ink font-mono"
              />
              <input
                required
                type="number"
                placeholder="+/- DP amount"
                value={adjAmount}
                onChange={(e) => setAdjAmount(e.target.value)}
                className="h-9 px-3 text-xs rounded-md border border-line bg-canvas text-ink font-mono"
              />
              <input
                required
                minLength={8}
                placeholder="Audit reason (min 8 chars)"
                value={adjReason}
                onChange={(e) => setAdjReason(e.target.value)}
                className="h-9 px-3 text-xs rounded-md border border-line bg-canvas text-ink"
              />
              <Button type="submit" size="sm" variant="primary">Apply adjustment</Button>
            </form>
          </section>

          <section className="border-b border-line overflow-hidden">
            <div className="px-5 py-3.5 border-b border-line">
              <h3 className="text-sm font-semibold text-ink">Reward policies</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line bg-canvas text-ink-muted">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Policy</th>
                    <th className="py-2.5 px-4 font-medium">Source</th>
                    <th className="py-2.5 px-4 font-medium">Range</th>
                    <th className="py-2.5 px-4 font-medium">Default</th>
                    <th className="py-2.5 px-4 font-medium">Caps (day / 7d)</th>
                    <th className="py-2.5 px-4 font-medium">State</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data.policies.map((p) => (
                    <tr key={p.key}>
                      <td className="py-2.5 px-4 font-medium text-ink">{p.label}</td>
                      <td className="py-2.5 px-4 text-ink-muted font-mono">{p.sourceSystem}</td>
                      <td className="py-2.5 px-4 font-mono text-ink tabular-nums">{p.minDp}–{p.maxDp} DP</td>
                      <td className="py-2.5 px-4 font-mono text-ink-secondary tabular-nums">{p.defaultDp} DP</td>
                      <td className="py-2.5 px-4 font-mono text-ink-muted tabular-nums">{p.dailyCap} / {p.weeklyCap}</td>
                      <td className="py-2.5 px-4 font-mono text-ink-secondary">{p.active ? 'active' : 'paused'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="border-b border-line py-4 space-y-3">
            <h3 className="text-sm font-semibold text-ink">
              Pending DP review queue ({(data.pendingRewards ?? []).length})
            </h3>
            <p className="text-xs text-ink-secondary">
              Review new reward requests or resume an approval that was interrupted before its ledger entry and issued status were both finalized. Approved rewards stay locked to their original reviewer; platform admins can recover them.
            </p>
            {(data.pendingRewards ?? []).length === 0 ? (
              <p className="text-xs text-ink-muted">No pending or interrupted approvals.</p>
            ) : (
              <div className="divide-y divide-line text-xs">
                {(data.pendingRewards ?? []).map((reward) => (
                  <div key={reward.id} className="py-3 flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="font-mono text-ink">{reward.username ? `@${reward.username}` : reward.user_id}</span>
                        <span className="font-mono text-ink-secondary">{reward.proposed_dp} DP</span>
                        <span className="font-mono text-ink-muted">[{reward.status}]</span>
                      </div>
                      <p className="text-ink-secondary">{reward.reason}</p>
                      <p className="text-[11px] text-ink-muted">
                        {reward.source_system} · {reward.policy_key} · {formatShortDate(reward.created_at)}
                        {reward.reviewed_by_user_id ? ` · reviewed by ${reward.reviewed_by_user_id}` : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {reward.status === 'approved' ? (
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={reviewingPendingId === reward.id}
                          onClick={() => handleReviewPending(reward.id, 'approve')}
                        >
                          Resume approval
                        </Button>
                      ) : (
                        <>
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={reviewingPendingId === reward.id}
                            onClick={() => handleReviewPending(reward.id, 'approve')}
                          >
                            Approve
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={reviewingPendingId === reward.id}
                            onClick={() => handleReviewPending(reward.id, 'reject')}
                          >
                            Reject
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="border-b border-line py-4 space-y-3">
            <h3 className="text-sm font-semibold text-ink">
              Durable reward outbox ({(data.rewardEvents ?? []).length})
            </h3>
            <p className="text-xs text-ink-secondary">
              Tracks every automated DP award intent across Gaming, Nysor, and Challenges so transient errors and cap blocks are never silently dropped.
            </p>
            {(data.rewardEvents ?? []).length === 0 ? (
              <p className="text-xs text-ink-muted">No reward outbox events recorded yet.</p>
            ) : (
              <div className="divide-y divide-line text-xs">
                {(data.rewardEvents ?? []).map((ev) => (
                  <div key={ev.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <span className="font-mono text-ink">
                        [{ev.status}] {ev.source_system} · {ev.policy_key} ({ev.requested_dp} DP)
                      </span>
                      <p className="text-ink-muted">
                        Attempts: {ev.attempts}/{ev.max_attempts}
                        {ev.last_error ? ` · ${ev.last_error}` : ''}
                      </p>
                    </div>
                    {ev.status !== 'issued' && ev.status !== 'cancelled' && ev.attempts < ev.max_attempts ? (
                      <Button size="sm" variant="secondary" onClick={() => handleRetryEvent(ev.id)}>
                        Retry
                      </Button>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="border-b border-line py-4 space-y-3">
            <h3 className="text-sm font-semibold text-ink inline-flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4 text-ink-muted" aria-hidden="true" />
              Open anti-farming &amp; fraud signals ({data.fraudSignals.length})
            </h3>
            {data.fraudSignals.length === 0 ? (
              <p className="text-xs text-ink-muted">No open fraud signals.</p>
            ) : (
              <div className="divide-y divide-line text-xs">
                {data.fraudSignals.map((f) => (
                  <div key={f.id} className="py-2.5 flex flex-wrap justify-between gap-2">
                    <span className="text-ink">{f.signal_type} ({f.severity}) — {f.detail}</span>
                    <span className="font-mono text-ink-muted">{f.source_system}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      ) : null}

      {/* PILLAR 2: Professional Reputation (PR) */}
      {tab === 'reputation' ? (
        <div className="space-y-6">
          <div className="border-b border-line py-4 space-y-1.5">
            <h3 className="text-sm font-semibold text-ink">Independent Professional Reputation ledger</h3>
            <p className="text-xs text-ink-secondary leading-relaxed">
              PR is evidence-based, append-only, and strictly isolated from DP and Draftwork Commerce. It cannot be bought, transferred, or converted. To issue an audited compensating reversal, use the <strong>Ecosystem &amp; rep</strong> moderation view.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {[
              ['Ledger entries', data.reputation.totalEntries.toLocaleString()],
              ['Net PR across members', data.reputation.totalReputation.toLocaleString()],
              ['Credited members', data.reputation.uniqueUsers.toLocaleString()],
            ].map(([label, value]) => (
              <div key={String(label)} className="border-b border-line py-4">
                <p className="text-[11px] text-ink-muted">{label}</p>
                <p className="mt-1 font-mono text-lg font-semibold text-ink tabular-nums">{value}</p>
              </div>
            ))}
          </div>

          <section className="border-b border-line overflow-hidden">
            <div className="px-5 py-3.5 border-b border-line">
              <h3 className="text-sm font-semibold text-ink">Recent PR ledger entries</h3>
            </div>
            {data.reputation.recentEntries.length === 0 ? (
              <p className="p-5 text-xs text-ink-muted">No reputation ledger entries recorded yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-line bg-canvas text-ink-muted">
                    <tr>
                      <th className="py-2.5 px-4 font-medium">Date</th>
                      <th className="py-2.5 px-4 font-medium">Member</th>
                      <th className="py-2.5 px-4 font-medium">Source</th>
                      <th className="py-2.5 px-4 font-medium">Reason</th>
                      <th className="py-2.5 px-4 font-medium text-right">Delta</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {data.reputation.recentEntries.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2.5 px-4 font-mono text-ink-muted whitespace-nowrap">
                          {formatShortDate(r.created_at)}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-ink whitespace-nowrap">
                          {r.user_id}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-ink-muted whitespace-nowrap">{r.category || r.entry_type}</td>
                        <td className="py-2.5 px-4 text-ink-secondary">{r.reason}</td>
                        <td className={`py-2.5 px-4 font-mono font-semibold text-right tabular-nums ${r.amount >= 0 ? 'text-ok' : 'text-danger'}`}>
                          {r.amount > 0 ? `+${r.amount}` : r.amount} PR
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      ) : null}

      {/* PILLAR 3: Draftwork Commerce */}
      {tab === 'commerce' ? (
        <div className="space-y-6">
          <div className="border-b border-line py-4 space-y-2">
            <h3 className="text-sm font-semibold text-ink">{data.commerce.brandName} status</h3>
            <p className="text-xs text-ink-secondary leading-relaxed">
              Real-money transactions are strictly separate from DP and PR. No payment processor, escrow, or custody integration is active on this environment, and no DP is ever issued from commerce activity.
            </p>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              ['Payment provider', data.commerce.paymentProviderConfigured ? 'Configured' : 'Disabled'],
              ['Escrow & custody', data.commerce.escrowEnabled || data.commerce.custodyEnabled ? 'Enabled' : 'Disabled'],
              ['ISO currencies', data.commerce.supportedCurrencies.join(' / ') || DRAFTWORK_COMMERCE_CONFIG.supportedCurrencies.join(' / ')],
              ['Listings / orders', `${data.commerce.activeServiceListings ?? 0} / ${data.commerce.recordedOrders}`],
            ].map(([label, value]) => (
              <div key={String(label)} className="border-b border-line py-4">
                <p className="text-[11px] text-ink-muted">{label}</p>
                <p className="mt-1 font-mono text-base font-semibold text-ink tabular-nums">{value}</p>
              </div>
            ))}
          </div>

          <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {DRAFTWORK_COMMERCE_STREAMS.map((stream) => (
              <div key={stream.id} className="border-b border-line py-4 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-mono text-ink-muted">
                  <span>Priority #{stream.priority}</span>
                  <span>{stream.category}</span>
                </div>
                <p className="text-sm font-semibold text-ink">{stream.title}</p>
                <p className="text-xs text-ink-secondary leading-relaxed">{stream.summary}</p>
              </div>
            ))}
          </section>
        </div>
      ) : null}
    </div>
  );
}
