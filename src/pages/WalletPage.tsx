import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, RefreshCw } from 'lucide-react';
import { useAuth } from '../app/AuthContext';
import { apiRequest } from '../services/api';
import { updatePageSeo } from '../lib/seo';
import {
  DP_SPEND_CATALOG,
  formatDp,
  type DpBalanceSummary,
  type DpLedgerEntry,
} from '../lib/unifiedEconomy';
import {
  buildUnifiedTimeline,
  computePendingDpSummary,
  mergeCommerceOrders,
  type CommerceOrderItem,
  type DpTxFilter,
  type EcosystemOverviewPayload,
  type GamingLeaderboardEntry,
  type GamingMePayload,
  type NysorMePayload,
  type TimelineFilter,
  type WalletCatalogItem,
  type WalletPayload,
  type WalletSectionId,
} from '../lib/walletDashboard';
import { Button, LinkButton } from '../components/ui/Button';
import { SkeletonRow } from '../components/ui/StateViews';
import { WalletOverviewStrip } from '../components/wallet/WalletOverviewStrip';
import { WalletDpSection } from '../components/wallet/WalletDpSection';
import { WalletReputationSection } from '../components/wallet/WalletReputationSection';
import { WalletGamingSection, WalletNysorSection } from '../components/wallet/WalletProgressionSection';
import { WalletCommerceSection } from '../components/wallet/WalletCommerceSection';
import { WalletTimelineSection } from '../components/wallet/WalletTimelineSection';
import { SpatialStage } from '../components/spatial/SpatialStage';

interface RawOrderResponse {
  orders?: Array<{
    id: string;
    title: string;
    buyerUsername?: string;
    buyerDisplayName?: string;
    sellerUsername?: string;
    sellerDisplayName?: string;
    priceCents: number;
    currency: string;
    status: string;
    createdAt: string;
    updatedAt: string;
  }>;
}

const SECTION_TABS: ReadonlyArray<[WalletSectionId, string]> = [
  ['overview', 'Overview'],
  ['dp', 'DP Wallet'],
  ['reputation', 'Reputation'],
  ['gaming', 'Gaming'],
  ['nysor', 'Nysor'],
  ['commerce', 'Commerce'],
  ['timeline', 'Activity'],
];

function extractError(reason: unknown, fallback: string): string {
  return reason instanceof Error ? reason.message : fallback;
}

export default function WalletPage() {
  const { user } = useAuth();
  const [section, setSection] = useState<WalletSectionId>('overview');

  const [wallet, setWallet] = useState<WalletPayload | null>(null);
  const [catalog, setCatalog] = useState<WalletCatalogItem[]>([]);
  const [ecosystem, setEcosystem] = useState<EcosystemOverviewPayload | null>(null);
  const [gaming, setGaming] = useState<GamingMePayload | null>(null);
  const [gamingBoard, setGamingBoard] = useState<GamingLeaderboardEntry[]>([]);
  const [nysor, setNysor] = useState<NysorMePayload | null>(null);
  const [commerceOrders, setCommerceOrders] = useState<CommerceOrderItem[]>([]);

  const [loading, setLoading] = useState(true);
  const [migrationPending, setMigrationPending] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [ecosystemError, setEcosystemError] = useState<string | null>(null);
  const [gamingError, setGamingError] = useState<string | null>(null);
  const [nysorError, setNysorError] = useState<string | null>(null);
  const [commerceError, setCommerceError] = useState<string | null>(null);

  const [dpTxFilter, setDpTxFilter] = useState<DpTxFilter>('all');
  const [timelineFilter, setTimelineFilter] = useState<TimelineFilter>('all');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reconcileMsg, setReconcileMsg] = useState<string | null>(null);
  const [confirmItemId, setConfirmItemId] = useState<string | null>(null);

  useEffect(() => {
    updatePageSeo({
      title: 'Wallet & Economy Dashboard',
      description:
        'Manage Draftwork Points (DP), review evidence-based Platform Reputation (PR), track Gaming XP and Nysor ranks, and view isolated Draftwork Commerce orders.',
      path: '/wallet',
    });
  }, []);

  const loadAll = useCallback(async () => {
    if (!user) {
      setLoading(false);
      setWallet(null);
      setEcosystem(null);
      setGaming(null);
      setGamingBoard([]);
      setNysor(null);
      setCommerceOrders([]);
      return;
    }

    setLoading(true);
    setMigrationPending(false);
    setWalletError(null);
    setEcosystemError(null);
    setGamingError(null);
    setNysorError(null);
    setCommerceError(null);

    const [
      walletRes,
      catalogRes,
      ecoRes,
      gamingRes,
      gamingLbRes,
      nysorRes,
      buyerRes,
      sellerRes,
    ] = await Promise.allSettled([
      apiRequest<WalletPayload>('/api/wallet'),
      apiRequest<{ items: WalletCatalogItem[] }>('/api/wallet/catalog'),
      apiRequest<EcosystemOverviewPayload>('/api/ecosystem/me/overview'),
      apiRequest<GamingMePayload>('/api/gaming/me'),
      apiRequest<{ entries: GamingLeaderboardEntry[] }>('/api/gaming/leaderboards?scope=overall'),
      apiRequest<NysorMePayload>('/api/nysor/lobby/me'),
      apiRequest<RawOrderResponse>('/api/freelance/dashboard/buyer'),
      apiRequest<RawOrderResponse>('/api/freelance/dashboard/seller'),
    ]);

    if (walletRes.status === 'fulfilled') {
      setWallet(walletRes.value);
    } else {
      const msg = extractError(walletRes.reason, 'Unable to load Draftwork Points wallet.');
      if (/migration 0022|migration_pending|501/i.test(msg)) {
        setMigrationPending(true);
      } else {
        setWalletError(msg);
      }
      setWallet(null);
    }

    if (catalogRes.status === 'fulfilled') {
      setCatalog(catalogRes.value.items ?? []);
    }

    if (ecoRes.status === 'fulfilled') {
      setEcosystem(ecoRes.value);
    } else {
      setEcosystem(null);
      setEcosystemError(extractError(ecoRes.reason, 'Unable to load reputation history.'));
    }

    if (gamingRes.status === 'fulfilled') {
      setGaming(gamingRes.value);
    } else {
      setGaming(null);
      setGamingError(extractError(gamingRes.reason, 'Unable to load Gaming progression.'));
    }

    if (gamingLbRes.status === 'fulfilled') {
      setGamingBoard(gamingLbRes.value.entries ?? []);
    } else {
      setGamingBoard([]);
    }

    if (nysorRes.status === 'fulfilled') {
      setNysor(nysorRes.value);
    } else {
      setNysor(null);
      setNysorError(extractError(nysorRes.reason, 'Unable to load Nysor progression.'));
    }

    const buyerOrders = buyerRes.status === 'fulfilled' ? buyerRes.value.orders ?? [] : [];
    const sellerOrders = sellerRes.status === 'fulfilled' ? sellerRes.value.orders ?? [] : [];
    if (buyerRes.status === 'rejected' && sellerRes.status === 'rejected') {
      setCommerceOrders([]);
      setCommerceError(extractError(buyerRes.reason, 'Unable to load Draftwork Commerce orders.'));
    } else {
      setCommerceOrders(mergeCommerceOrders(buyerOrders, sellerOrders));
    }

    setLoading(false);
  }, [user]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const pendingSummary = useMemo(
    () => computePendingDpSummary(wallet?.pendingRewards ?? [], wallet?.rewardEvents ?? []),
    [wallet],
  );

  const effectiveCatalog = useMemo<WalletCatalogItem[]>(
    () =>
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
          })),
    [catalog],
  );

  const myLeaderboardEntry = useMemo(
    () => (user ? gamingBoard.find((entry) => entry.userId === user.id) ?? null : null),
    [gamingBoard, user],
  );

  const reputationTotal = useMemo(() => {
    if (ecosystem) return ecosystem.reputationTotal;
    if (wallet) return wallet.professionalReputation.total;
    return null;
  }, [ecosystem, wallet]);

  const timelineEvents = useMemo(
    () =>
      buildUnifiedTimeline({
        dpTransactions: wallet?.recentTransactions ?? [],
        pendingDpRows: pendingSummary.rows,
        reputationEvents: ecosystem?.recentLedger ?? [],
        gamingXpEvents: gaming?.ledger ?? [],
        nysorXpEvents: nysor?.ledger ?? [],
        commerceOrders,
      }),
    [wallet, pendingSummary.rows, ecosystem, gaming, nysor, commerceOrders],
  );

  const handleClaim = async (contributionId: string) => {
    setBusyId(contributionId);
    setNotice(null);
    try {
      const res = await apiRequest<{ entry: DpLedgerEntry }>('/api/wallet/claim-contribution', {
        method: 'POST',
        body: JSON.stringify({ contributionId }),
      });
      setNotice({ kind: 'ok', text: `Awarded ${formatDp(res.entry.amount)} for your verified contribution.` });
      await loadAll();
    } catch (err) {
      setNotice({ kind: 'error', text: extractError(err, 'Could not claim DP reward.') });
    } finally {
      setBusyId(null);
    }
  };

  const handleSpend = async (item: WalletCatalogItem) => {
    setBusyId(item.id);
    setNotice(null);
    try {
      const idempotencyKey = `web-spend:${user?.id ?? 'u'}:${item.id}:${crypto.randomUUID()}`;
      await apiRequest('/api/wallet/spend', {
        method: 'POST',
        body: JSON.stringify({ itemId: item.id, idempotencyKey }),
      });
      setConfirmItemId(null);
      setNotice({ kind: 'ok', text: `Spent ${formatDp(item.costDp)} on "${item.title}". Recorded in your DP ledger.` });
      await loadAll();
    } catch (err) {
      setNotice({ kind: 'error', text: extractError(err, 'Could not complete DP spend.') });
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
      setReconcileMsg(extractError(err, 'Reconciliation check unavailable.'));
    }
  };

  return (
    <div className="min-h-full">
      {/* Full-bleed interactive Economy Vault chamber */}
      <section className="relative bg-canvas-subtle overflow-hidden">
        <div className="relative h-[300px] sm:h-[340px] lg:h-[380px] w-full">
          <div className="absolute inset-0 lg:left-[28%]">
            <SpatialStage
              kind="wallet"
              frameless
              data={{
                seed: user?.id ?? 'wallet-vault',
                focusTarget: section,
                economy: {
                  dpBalance: wallet?.balance.availableBalance ?? 0,
                  prScore: reputationTotal ?? 0,
                  gamingXp: gaming?.progression.totalPoints ?? 0,
                  nysorXp: nysor?.rank.totalPoints ?? 0,
                  commerceOrderCount: commerceOrders.length,
                },
              }}
              heightClass="h-full"
            />
          </div>
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-canvas via-canvas/70 via-35% to-transparent" />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-canvas via-transparent to-canvas/20" />

          <div className="absolute inset-0 max-w-[1360px] mx-auto px-5 md:px-10 py-8 lg:py-10 flex flex-col justify-between">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <p className="text-[11px] font-mono uppercase tracking-[0.16em] text-ink-muted">
                <span className="text-accent">02 / Vault</span>
                <span className="mx-2">·</span>
                Focus: <span className="text-ink">{SECTION_TABS.find(([id]) => id === section)?.[1] ?? section}</span>
              </p>
              <div className="flex items-center gap-4">
                <Link to="/leaderboards" className="text-[11px] font-mono text-ink-secondary hover:text-accent inline-flex items-center gap-1 whitespace-nowrap">
                  Leaderboards <ArrowRight className="w-3 h-3" aria-hidden="true" />
                </Link>
                {user ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={loadAll}
                    disabled={loading}
                    className="shrink-0"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
                    Refresh
                  </Button>
                ) : null}
              </div>
            </div>

            <div className="max-w-xl">
              <h1 className="font-display text-4xl sm:text-5xl font-semibold tracking-[-0.03em] leading-[0.98] text-ink">
                Economy vault
              </h1>
              <p className="mt-3 text-sm text-ink-secondary leading-relaxed max-w-lg">
                Spendable <strong>Draft Points (DP)</strong> stay structurally isolated from evidence-based <strong>Platform Reputation (PR)</strong>, progression XP, and real-money <strong>Commerce</strong>.
              </p>
              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono text-ink-muted">
                <span>Cash-out: Disabled</span>
                <span aria-hidden="true">·</span>
                <span>Transfers: Disabled</span>
                <span aria-hidden="true">·</span>
                <span>Conversions: None</span>
                <span aria-hidden="true">·</span>
                <span>Payments: Unconfigured</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Hairline-ruled 4-pillar architectural strip (clicking steers the 3D Vault camera) */}
      <div className="max-w-[1360px] mx-auto px-5 md:px-10">
        <WalletOverviewStrip
          wallet={wallet}
          reputationTotal={reputationTotal}
          gaming={gaming}
          nysor={nysor}
          pendingTotalDp={pendingSummary.pendingTotalDp}
          activeSection={section}
          onSelectSection={(id) => setSection(id)}
        />
      </div>

      <div className="max-w-[1360px] mx-auto px-5 md:px-10 py-8 lg:py-10 space-y-8">
      {notice ? (
        <div
          role={notice.kind === 'error' ? 'alert' : 'status'}
          className={`border-l-2 px-4 py-3 text-xs ${
            notice.kind === 'error' ? 'border-danger text-danger bg-surface/60' : 'border-ok text-ok bg-surface/60'
          }`}
        >
          {notice.text}
        </div>
      ) : null}

      {/* Ruled section navigation */}
      <div className="overflow-x-auto border-b border-line">
        <div role="tablist" aria-label="Wallet & economy sections" className="flex items-center gap-x-7 min-w-max">
          {SECTION_TABS.map(([id, label]) => {
            const active = section === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSection(id)}
                className={`relative pb-3 text-xs font-mono uppercase tracking-[0.12em] whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  active ? 'text-ink' : 'text-ink-muted hover:text-ink-secondary'
                }`}
              >
                {label}
                {active ? <span className="absolute left-0 right-0 bottom-0 h-[2px] bg-accent" aria-hidden="true" /> : null}
              </button>
            );
          })}
        </div>
      </div>

      {/* Borderless signed-out gate for private tabs */}
      {!user && section !== 'commerce' ? (
        <section className="py-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-end border-b border-line">
          <div className="lg:col-span-7">
            <p className="text-[11px] font-mono uppercase tracking-[0.16em] text-accent">Private ledger</p>
            <h2 className="mt-2 font-display text-2xl sm:text-3xl font-medium tracking-[-0.02em] text-ink">
              Sign in to inspect your personal vault
            </h2>
            <p className="mt-3 text-sm text-ink-secondary max-w-xl leading-relaxed">
              Your Draft Points balance, ledger history, Platform Reputation events, Gaming and Nysor progression, and service orders stay private to your account.
            </p>
          </div>
          <div className="lg:col-span-5 flex flex-wrap lg:justify-end items-center gap-3">
            <LinkButton to="/login" variant="primary" size="md">Sign in</LinkButton>
            <Button variant="secondary" size="md" onClick={() => setSection('commerce')}>
              View Commerce overview
            </Button>
          </div>
        </section>
      ) : loading && user ? (
        <div className="space-y-3" aria-label="Loading wallet dashboard">
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </div>
      ) : null}

      {/* Migration pending notice */}
      {user && !loading && migrationPending && (section === 'overview' || section === 'dp') ? (
        <div className="rounded-lg border border-warn/40 bg-surface p-5 space-y-2">
          <h2 className="text-sm font-semibold text-ink">Draft Points ledger awaiting database migration</h2>
          <p className="text-xs text-ink-secondary leading-relaxed">
            This environment has not yet applied the unified economy migrations (<span className="font-mono">0022</span>–<span className="font-mono">0025</span>). Apply migrations on the backend to activate live DP balances and transaction history.
          </p>
        </div>
      ) : null}

      {/* Wallet load error */}
      {user && !loading && walletError && (section === 'overview' || section === 'dp') ? (
        <div className="rounded-lg border border-danger/40 bg-surface p-5 flex items-center justify-between gap-4 text-xs text-danger">
          <span>{walletError}</span>
          <Button size="sm" variant="secondary" onClick={loadAll}>Retry</Button>
        </div>
      ) : null}

      {/* Active section content */}
      {!loading && user && section === 'overview' ? (
        <div className="space-y-12">
          {wallet ? (
            <section className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xl font-semibold tracking-tight text-ink">DP wallet summary</h2>
                <button
                  type="button"
                  onClick={() => setSection('dp')}
                  className="text-xs text-accent hover:text-accent-hover inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  Open full DP wallet <ArrowRight className="w-3 h-3" aria-hidden="true" />
                </button>
              </div>
              <WalletDpSection
                wallet={wallet}
                pendingTotalDp={pendingSummary.pendingTotalDp}
                pendingRows={pendingSummary.rows}
                blockedCount={pendingSummary.blockedCount}
                txFilter={dpTxFilter}
                onTxFilterChange={setDpTxFilter}
                onReconcile={handleReconcile}
                reconcileMsg={reconcileMsg}
                onClaim={handleClaim}
                busyId={busyId}
                catalog={effectiveCatalog}
                confirmItemId={confirmItemId}
                onConfirmItemId={setConfirmItemId}
                onSpend={handleSpend}
                migrationPending={migrationPending}
                showManagePanels={false}
              />
            </section>
          ) : null}

          <div className="pt-8 border-t border-line">
            <WalletReputationSection
              reputationTotal={reputationTotal ?? 0}
              ecosystem={ecosystem}
              error={ecosystemError}
              onRetry={loadAll}
            />
          </div>

          <div className="pt-8 border-t border-line">
            <WalletGamingSection
              gaming={gaming}
              leaderboardEntry={myLeaderboardEntry}
              error={gamingError}
              onRetry={loadAll}
            />
          </div>

          <div className="pt-8 border-t border-line">
            <WalletNysorSection nysor={nysor} error={nysorError} onRetry={loadAll} />
          </div>

          <div className="pt-8 border-t border-line">
            <WalletCommerceSection
              orders={commerceOrders}
              signedIn={Boolean(user)}
              error={commerceError}
              onRetry={loadAll}
            />
          </div>

          <div className="pt-8 border-t border-line">
            <WalletTimelineSection
              events={timelineEvents}
              filter={timelineFilter}
              onFilterChange={setTimelineFilter}
              maxVisible={20}
            />
          </div>
        </div>
      ) : null}

      {!loading && user && section === 'dp' && wallet ? (
        <WalletDpSection
          wallet={wallet}
          pendingTotalDp={pendingSummary.pendingTotalDp}
          pendingRows={pendingSummary.rows}
          blockedCount={pendingSummary.blockedCount}
          txFilter={dpTxFilter}
          onTxFilterChange={setDpTxFilter}
          onReconcile={handleReconcile}
          reconcileMsg={reconcileMsg}
          onClaim={handleClaim}
          busyId={busyId}
          catalog={effectiveCatalog}
          confirmItemId={confirmItemId}
          onConfirmItemId={setConfirmItemId}
          onSpend={handleSpend}
          migrationPending={migrationPending}
          showManagePanels
        />
      ) : null}

      {!loading && user && section === 'reputation' ? (
        <WalletReputationSection
          reputationTotal={reputationTotal ?? 0}
          ecosystem={ecosystem}
          error={ecosystemError}
          onRetry={loadAll}
        />
      ) : null}

      {!loading && user && section === 'gaming' ? (
        <WalletGamingSection
          gaming={gaming}
          leaderboardEntry={myLeaderboardEntry}
          error={gamingError}
          onRetry={loadAll}
        />
      ) : null}

      {!loading && user && section === 'nysor' ? (
        <WalletNysorSection nysor={nysor} error={nysorError} onRetry={loadAll} />
      ) : null}

      {section === 'commerce' && (!user || !loading) ? (
        <WalletCommerceSection
          orders={commerceOrders}
          signedIn={Boolean(user)}
          error={commerceError}
          onRetry={user ? loadAll : undefined}
        />
      ) : null}

      {!loading && user && section === 'timeline' ? (
        <WalletTimelineSection
          events={timelineEvents}
          filter={timelineFilter}
          onFilterChange={setTimelineFilter}
        />
      ) : null}
      </div>
    </div>
  );
}
