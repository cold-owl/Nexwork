import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import { updatePageSeo } from '../lib/seo';
import { formatShortDate } from '../lib/format';
import type { CreditLedgerRecord, DerivedCreditBalance } from '../lib/ecoCredits';
import { Button, LinkButton } from '../components/ui/Button';
import { EmptyState, SkeletonRow } from '../components/ui/StateViews';

interface EligibleContribution {
  id: string;
  projectName: string;
  projectSlug: string;
  contributionType: string;
  verificationStatus: string;
  description: string;
  isDemo: boolean;
  rewardCredits: number;
}

interface SpendCatalogItem {
  id: string;
  reason: string;
  label: string;
  costCredits: number;
  availableOnRuntime: 'preview_ledger_only' | 'requires_cloud_provider';
  note: string;
}

interface LedgerResponse {
  balance: DerivedCreditBalance;
  entries: CreditLedgerRecord[];
  eligibleContributions: EligibleContribution[];
  policy: {
    dailyEarnCap: number;
    directCashEquivalent: false;
    reputationPurchasable: false;
    spendCatalog: SpendCatalogItem[];
  };
}

export default function CreditsPage() {
  const { user } = useAuth();
  const [data, setData] = useState<LedgerResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [verifyMessage, setVerifyMessage] = useState<string | null>(null);

  useEffect(() => {
    updatePageSeo({
      title: 'Draftwork Credits Ledger',
      description:
        'Transparent append-only ledger for Draftwork Credits — earned through verified contributions and strictly separate from real-money revenue and developer reputation.',
      path: '/credits',
    });
  }, []);

  const loadLedger = useCallback(async () => {
    if (!user) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<LedgerResponse>('/api/credits/ledger');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load your credits ledger.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadLedger();
  }, [loadLedger]);

  const handleClaim = async (contributionId: string) => {
    setBusyId(contributionId);
    setNotice(null);
    try {
      await apiRequest('/api/credits/claim-contribution', {
        method: 'POST',
        body: JSON.stringify({ contributionId }),
      });
      setNotice('Verified contribution credited in your append-only ledger.');
      await loadLedger();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not claim contribution credits.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSpend = async (itemId: string) => {
    setBusyId(itemId);
    setNotice(null);
    try {
      await apiRequest('/api/credits/spend', {
        method: 'POST',
        body: JSON.stringify({ itemId }),
      });
      setNotice('Credit spend recorded as a new immutable ledger entry.');
      await loadLedger();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not complete credit spend.');
    } finally {
      setBusyId(null);
    }
  };

  const handleVerify = async () => {
    setVerifyMessage(null);
    try {
      const res = await apiRequest<{
        invariantOk: boolean;
        available: number;
        entryCount: number;
        violations: string[];
      }>('/api/credits/verify');
      setVerifyMessage(
        res.invariantOk
          ? `Verified balanced across ${res.entryCount} append-only ${res.entryCount === 1 ? 'entry' : 'entries'} (${res.available} credits).`
          : `Integrity mismatch: ${res.violations.join('; ')}`,
      );
    } catch (err) {
      setVerifyMessage(err instanceof Error ? err.message : 'Verification failed.');
    }
  };

  return (
    <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-12 md:py-16">
      <header className="max-w-3xl pb-8 border-b border-line">
        <p className="text-xs font-medium text-ink-muted">Contribution economy</p>
        <h1 className="mt-2 text-3xl md:text-4xl font-semibold tracking-tight text-ink text-balance">
          Draftwork Credits ledger
        </h1>
        <p className="mt-3 text-base leading-relaxed text-ink-secondary max-w-[65ch]">
          Every credit balance is derived strictly from an append-only ledger of verified contributions, idempotent spends, and explicit reversals. Credits are non-cash internal units — never a substitute for real-money payouts or developer reputation.
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-ink-muted">
          <span>Cash equivalent: No</span>
          <span aria-hidden="true">·</span>
          <span>Purchases reputation: No</span>
          <span aria-hidden="true">·</span>
          <Link to="/cloud" className="text-accent hover:text-accent-hover inline-flex items-center gap-1">
            Draftwork Cloud (control plane)
            <ArrowRight className="w-3 h-3" aria-hidden="true" />
          </Link>
          <span aria-hidden="true">·</span>
          <Link to="/services" className="text-accent hover:text-accent-hover inline-flex items-center gap-1">
            Commercial services (separate)
            <ArrowRight className="w-3 h-3" aria-hidden="true" />
          </Link>
        </div>
      </header>

      {!user ? (
        <div className="mt-10">
          <EmptyState
            title="Sign in to view your credits ledger"
            description="Claim credits from verified project contributions and inspect your append-only balance history."
            action={<LinkButton to="/login?next=/credits">Sign in</LinkButton>}
          />
        </div>
      ) : loading ? (
        <div className="mt-8 space-y-4">
          <SkeletonRow className="h-24 w-full" />
          <SkeletonRow className="h-44 w-full" />
        </div>
      ) : error ? (
        <div className="mt-8">
          <EmptyState
            title="Could not load credits ledger"
            description={error}
            action={<Button variant="secondary" size="sm" onClick={loadLedger}>Retry</Button>}
          />
        </div>
      ) : data ? (
        <div className="mt-8 space-y-10">
          {/* Authoritative Balance Summary */}
          <section aria-label="Derived balance summary" className="rounded-lg border border-line bg-surface p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-ink-muted">Derived available balance</p>
                <p className="mt-1 text-4xl font-semibold tracking-tight text-ink tabular-nums">
                  {data.balance.available} <span className="text-lg font-normal text-ink-muted">credits</span>
                </p>
                <p className="mt-2 text-xs text-ink-secondary tabular-nums">
                  Earned: {data.balance.totalEarned} · Spent: {data.balance.totalSpent} · Reversed: {data.balance.totalReversed} · Daily earn cap: {data.policy.dailyEarnCap}/day
                </p>
              </div>
              <div className="flex flex-col items-end gap-2">
                <Button variant="secondary" size="sm" onClick={handleVerify}>
                  Verify ledger integrity
                </Button>
                {verifyMessage ? (
                  <p role="status" className="text-xs text-ok inline-flex items-center gap-1">
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    {verifyMessage}
                  </p>
                ) : null}
              </div>
            </div>
            {notice ? (
              <p role="status" className="mt-4 pt-3 border-t border-line text-xs font-medium text-accent">
                {notice}
              </p>
            ) : null}
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* Claimable verified contributions */}
            <section className="lg:col-span-6 space-y-3">
              <div>
                <h2 className="text-lg font-semibold tracking-tight text-ink">Eligible verified contributions</h2>
                <p className="mt-1 text-xs text-ink-secondary">
                  Only maintainer-approved or automatically verified contributions can mint credits. Each contribution can be claimed once.
                </p>
              </div>
              {data.eligibleContributions.length === 0 ? (
                <p className="text-sm text-ink-muted border border-line rounded-lg bg-surface p-5">
                  No unclaimed verified contributions right now. Ship reviewed work on a project to earn credits.
                </p>
              ) : (
                <div className="divide-y divide-line border border-line rounded-lg bg-surface">
                  {data.eligibleContributions.map((c) => (
                    <div key={c.id} className="p-4 flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-ink">
                          <Link to={`/projects/${c.projectSlug}`} className="hover:text-accent">
                            {c.projectName}
                          </Link>
                          <span className="text-xs text-ink-muted font-normal">
                            {' '}· {c.contributionType}
                            {c.isDemo ? ' · sample record' : ''}
                          </span>
                        </p>
                        <p className="mt-0.5 text-xs text-ink-secondary line-clamp-2">{c.description}</p>
                      </div>
                      <Button
                        size="sm"
                        disabled={busyId === c.id}
                        onClick={() => handleClaim(c.id)}
                      >
                        {busyId === c.id ? 'Claiming…' : `Claim +${c.rewardCredits}`}
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Spending catalog */}
            <section className="lg:col-span-6 space-y-3">
              <div>
                <h2 className="text-lg font-semibold tracking-tight text-ink">Use credits</h2>
                <p className="mt-1 text-xs text-ink-secondary">
                  Negative balances are blocked. External Linux compute reservations stay disabled until a real compute provider is connected.
                </p>
              </div>
              <div className="divide-y divide-line border border-line rounded-lg bg-surface">
                {data.policy.spendCatalog.map((item) => {
                  const unavailable = item.availableOnRuntime === 'requires_cloud_provider';
                  const insufficient = data.balance.available < item.costCredits;
                  return (
                    <div key={item.id} className="p-4 flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-ink">{item.label}</p>
                        <p className="mt-0.5 text-xs text-ink-secondary">{item.note}</p>
                      </div>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={unavailable || insufficient || busyId === item.id}
                        onClick={() => handleSpend(item.id)}
                      >
                        {unavailable
                          ? 'Cloud unconfigured'
                          : `${item.costCredits} credits`}
                      </Button>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>

          {/* Append-only transaction history */}
          <section aria-labelledby="ledger-history-heading" className="space-y-3">
            <h2 id="ledger-history-heading" className="text-lg font-semibold tracking-tight text-ink">
              Append-only transaction history ({data.entries.length})
            </h2>
            {data.entries.length === 0 ? (
              <p className="text-sm text-ink-muted">No ledger entries recorded yet.</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-line bg-surface">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-line bg-canvas-subtle text-ink-muted">
                    <tr>
                      <th className="py-3 px-4 font-medium">Date</th>
                      <th className="py-3 px-4 font-medium">Type</th>
                      <th className="py-3 px-4 font-medium">Reason &amp; reference</th>
                      <th className="py-3 px-4 font-medium text-right">Delta</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {data.entries.map((entry) => (
                      <tr key={entry.id}>
                        <td className="py-3 px-4 text-ink-muted whitespace-nowrap tabular-nums">
                          {formatShortDate(entry.createdAt)}
                        </td>
                        <td className="py-3 px-4 capitalize text-ink-secondary">{entry.kind}</td>
                        <td className="py-3 px-4 text-ink">
                          <p>{entry.note}</p>
                          <p className="font-mono text-[11px] text-ink-muted mt-0.5">{entry.idempotencyKey}</p>
                        </td>
                        <td
                          className={`py-3 px-4 text-right font-mono font-medium whitespace-nowrap tabular-nums ${
                            entry.delta > 0 ? 'text-ok' : 'text-ink'
                          }`}
                        >
                          {entry.delta > 0 ? `+${entry.delta}` : entry.delta}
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
    </div>
  );
}
