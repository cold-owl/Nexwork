import {
  getDpSourceLabel,
  getDpTransactionLabel,
  type DpBalanceSummary,
  type DpLedgerEntry,
  type DpSourceSystem,
  type DpTransactionType,
} from './unifiedEconomy';
import type { GamingAchievement, GamingPointEntry, PlayerProgression } from './ecoGaming';
import type { ComputedContributorRank, NysorProgressionEntry } from './nysorLobby';

export type WalletSectionId =
  | 'overview'
  | 'dp'
  | 'reputation'
  | 'gaming'
  | 'nysor'
  | 'commerce'
  | 'timeline';

export type DpTxFilter = 'all' | 'earned' | 'spent' | 'pending';
export type TimelineFilter = 'all' | 'dp' | 'reputation' | 'gaming' | 'nysor' | 'commerce';

export interface WalletPendingReward {
  id: string;
  policyKey: string;
  sourceSystem: string;
  sourceEventId: string;
  proposedDp: number;
  reason: string;
  status: string;
  createdAt: string;
}

export interface WalletRewardEvent {
  id: string;
  policyKey: string;
  sourceSystem: string;
  sourceEventId: string;
  requestedDp: number;
  description: string;
  status: 'pending' | 'cap_blocked' | 'failed';
  attempts: number;
  maxAttempts: number;
  lastErrorCode: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WalletPendingRow {
  id: string;
  sourceSystem: string;
  description: string;
  amountDp: number;
  status: 'pending' | 'approved' | 'cap_blocked' | 'failed';
  createdAt: string;
  detail?: string;
}

export interface WalletEligibleContribution {
  id: string;
  projectName: string;
  projectSlug: string;
  contributionType: string;
  verificationStatus: string;
  description: string;
  rewardDp: number;
}

export interface WalletEntitlement {
  id: string;
  catalogItemId: string;
  title: string;
  category: string;
  status: string;
  createdAt: string;
}

export interface WalletPayload {
  balance: DpBalanceSummary;
  recentTransactions: DpLedgerEntry[];
  pendingRewards: WalletPendingReward[];
  rewardEvents?: WalletRewardEvent[];
  capUsage?: {
    dailyEarned: number;
    weeklyEarned: number;
  };
  eligibleContributions: WalletEligibleContribution[];
  entitlements: WalletEntitlement[];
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

export interface WalletCatalogItem {
  id: string;
  category: string;
  title: string;
  description: string;
  costDp: number;
  runtimeMode: 'ledger_active' | 'requires_external_provider';
  consumable: boolean;
  owned: boolean;
}

export interface ReputationEvent {
  id: string;
  entryType: string;
  category: string;
  sourceType: string;
  sourceId: string;
  amount: number;
  reason: string;
  createdAt: string;
}

export interface EcosystemAchievement {
  key: string;
  title: string;
  bonusPoints: number;
  awardedAt: string;
}

export interface EcosystemOverviewPayload {
  reputationTotal: number;
  recentLedger: ReputationEvent[];
  achievements: EcosystemAchievement[];
}

export interface GamingMePayload {
  progression: PlayerProgression;
  achievements: GamingAchievement[];
  ledger: GamingPointEntry[];
  submissions: Array<{
    id: string;
    missionTitle: string;
    missionTrack: string;
    pointsReward: number;
    status: string;
    createdAt: string;
    reviewedAt: string | null;
  }>;
}

export interface GamingLeaderboardEntry {
  rank: number;
  userId: string;
  username: string;
  displayName: string;
  scopedPoints: number;
  totalPoints: number;
  level: number;
  levelTitle: string;
  completedMissions: number;
}

export interface NysorMePayload {
  rank: ComputedContributorRank;
  ledger: NysorProgressionEntry[];
  submissions: Array<{
    id: string;
    questTitle: string;
    status: string;
    reviewNote: string;
    createdAt: string;
  }>;
}

export interface CommerceOrderItem {
  id: string;
  title: string;
  role: 'buyer' | 'seller';
  counterparty: string;
  priceCents: number;
  currency: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface UnifiedTimelineEvent {
  id: string;
  kind: Exclude<TimelineFilter, 'all'>;
  systemLabel: 'DP' | 'PR' | 'Gaming XP' | 'Nysor XP' | 'Commerce';
  sourceLabel: string;
  description: string;
  status: string;
  amount: number;
  unit: 'DP' | 'PR' | 'XP' | 'INR' | 'USD' | string;
  direction: 'positive' | 'negative' | 'neutral';
  createdAt: string;
}

export interface SeriesPoint {
  label: string;
  value: number;
  date: string;
}

export interface NysorMilestone {
  id: string;
  title: string;
  requirement: string;
  earned: boolean;
  progress: string;
}

/**
 * Formats an integer minor-unit ISO money value (cents / paise) strictly with
 * its explicit ISO currency code. Never converts across currencies.
 */
export function formatIsoMoney(priceCents: number, currency: string): string {
  const iso = String(currency || 'USD').trim().toUpperCase();
  const safeCents = Number.isFinite(priceCents) ? priceCents : 0;
  const major = safeCents / 100;
  if (iso === 'INR') {
    return `${new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(major)} INR`;
  }
  if (iso === 'USD') {
    return `${new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(major)} USD`;
  }
  return `${major.toFixed(2)} ${iso}`;
}

/**
 * Computes pending DP totals separately from cap-blocked / failed outbox events
 * so users are never shown blocked DP as guaranteed pending balance.
 */
export function computePendingDpSummary(
  pendingRewards: readonly WalletPendingReward[],
  rewardEvents: readonly WalletRewardEvent[] = [],
): { pendingTotalDp: number; rows: WalletPendingRow[]; blockedCount: number } {
  const rows: WalletPendingRow[] = [];
  let pendingTotalDp = 0;
  let blockedCount = 0;

  for (const p of pendingRewards) {
    const amt = Math.max(0, Math.trunc(Number(p.proposedDp) || 0));
    const status = p.status === 'approved' ? 'approved' : 'pending';
    pendingTotalDp += amt;
    rows.push({
      id: `prw-${p.id}`,
      sourceSystem: p.sourceSystem,
      description: p.reason,
      amountDp: amt,
      status,
      createdAt: p.createdAt,
    });
  }

  for (const ev of rewardEvents) {
    const amt = Math.max(0, Math.trunc(Number(ev.requestedDp) || 0));
    if (ev.status === 'pending') {
      pendingTotalDp += amt;
    } else {
      blockedCount += 1;
    }
    rows.push({
      id: `rev-${ev.id}`,
      sourceSystem: ev.sourceSystem,
      description: ev.description,
      amountDp: amt,
      status: ev.status,
      createdAt: ev.updatedAt || ev.createdAt,
      detail: ev.lastError || (ev.lastErrorCode ? ev.lastErrorCode.replace(/_/g, ' ') : undefined),
    });
  }

  rows.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return { pendingTotalDp, rows, blockedCount };
}

export interface DpTransactionDisplayRow {
  id: string;
  date: string;
  typeLabel: string;
  sourceLabel: string;
  sourceSystem: string;
  description: string;
  amountDp: number;
  status: 'settled' | 'pending' | 'approved' | 'cap_blocked' | 'failed';
  direction: 'positive' | 'negative' | 'neutral';
  detail?: string;
}

/**
 * Normalizes settled DP ledger transactions and pending outbox items into one
 * filterable DP table. Supports: all | earned | spent | pending.
 */
export function filterDpTransactions(
  settled: readonly DpLedgerEntry[],
  pendingRows: readonly WalletPendingRow[],
  filter: DpTxFilter,
): DpTransactionDisplayRow[] {
  const settledRows: DpTransactionDisplayRow[] = settled.map((tx) => ({
    id: tx.id,
    date: tx.createdAt,
    typeLabel: getDpTransactionLabel(tx.transactionType as DpTransactionType),
    sourceLabel: getDpSourceLabel(tx.sourceSystem as DpSourceSystem),
    sourceSystem: tx.sourceSystem,
    description: tx.description,
    amountDp: tx.amount,
    status: 'settled',
    direction: tx.amount > 0 ? 'positive' : tx.amount < 0 ? 'negative' : 'neutral',
  }));

  const normalizedPending: DpTransactionDisplayRow[] = pendingRows.map((p) => ({
    id: p.id,
    date: p.createdAt,
    typeLabel: p.status === 'cap_blocked' ? 'Cap blocked' : p.status === 'failed' ? 'Retry queued' : 'Pending reward',
    sourceLabel: getDpSourceLabel((p.sourceSystem || 'system') as DpSourceSystem),
    sourceSystem: p.sourceSystem,
    description: p.description,
    amountDp: p.amountDp,
    status: p.status,
    direction: p.status === 'pending' || p.status === 'approved' ? 'positive' : 'neutral',
    detail: p.detail,
  }));

  let rows: DpTransactionDisplayRow[];
  if (filter === 'earned') {
    rows = settledRows.filter((r) => r.amountDp > 0);
  } else if (filter === 'spent') {
    rows = settledRows.filter((r) => r.amountDp < 0);
  } else if (filter === 'pending') {
    rows = normalizedPending;
  } else {
    rows = [...normalizedPending, ...settledRows];
  }

  return rows.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
}

/**
 * Merges real buyer and seller marketplace orders without duplicating orders
 * (in case of self-referenced historical records) while preserving explicit role
 * and ISO currency codes.
 */
export function mergeCommerceOrders(
  buyerOrders: ReadonlyArray<{
    id: string;
    title: string;
    sellerUsername?: string;
    sellerDisplayName?: string;
    priceCents: number;
    currency: string;
    status: string;
    createdAt: string;
    updatedAt: string;
  }>,
  sellerOrders: ReadonlyArray<{
    id: string;
    title: string;
    buyerUsername?: string;
    buyerDisplayName?: string;
    priceCents: number;
    currency: string;
    status: string;
    createdAt: string;
    updatedAt: string;
  }>,
): CommerceOrderItem[] {
  const seen = new Set<string>();
  const out: CommerceOrderItem[] = [];

  for (const o of buyerOrders) {
    if (seen.has(o.id)) continue;
    seen.add(o.id);
    out.push({
      id: o.id,
      title: o.title,
      role: 'buyer',
      counterparty: o.sellerDisplayName || o.sellerUsername || 'Provider',
      priceCents: Number(o.priceCents ?? 0),
      currency: String(o.currency || 'USD').toUpperCase(),
      status: o.status,
      createdAt: o.createdAt,
      updatedAt: o.updatedAt,
    });
  }

  for (const o of sellerOrders) {
    if (seen.has(o.id)) continue;
    seen.add(o.id);
    out.push({
      id: o.id,
      title: o.title,
      role: 'seller',
      counterparty: o.buyerDisplayName || o.buyerUsername || 'Client',
      priceCents: Number(o.priceCents ?? 0),
      currency: String(o.currency || 'USD').toUpperCase(),
      status: o.status,
      createdAt: o.createdAt,
      updatedAt: o.updatedAt,
    });
  }

  return out.sort((a, b) => Date.parse(b.updatedAt || b.createdAt) - Date.parse(a.updatedAt || a.createdAt));
}

/**
 * Sums commerce orders strictly per ISO currency code — never converts INR <-> USD.
 */
export function summarizeCommerceByCurrency(orders: readonly CommerceOrderItem[]): Record<string, { count: number; totalCents: number }> {
  const totals: Record<string, { count: number; totalCents: number }> = {};
  for (const o of orders) {
    const iso = String(o.currency || 'USD').toUpperCase();
    const bucket = totals[iso] ?? { count: 0, totalCents: 0 };
    bucket.count += 1;
    bucket.totalCents += Math.max(0, Math.trunc(Number(o.priceCents) || 0));
    totals[iso] = bucket;
  }
  return totals;
}

/**
 * Builds the unified chronological activity timeline while preserving each
 * event's exact system, source, and non-convertible unit.
 */
export function buildUnifiedTimeline(input: {
  dpTransactions: readonly DpLedgerEntry[];
  pendingDpRows: readonly WalletPendingRow[];
  reputationEvents: readonly ReputationEvent[];
  gamingXpEvents: readonly GamingPointEntry[];
  nysorXpEvents: readonly NysorProgressionEntry[];
  commerceOrders: readonly CommerceOrderItem[];
}): UnifiedTimelineEvent[] {
  const events: UnifiedTimelineEvent[] = [];

  for (const tx of input.dpTransactions) {
    events.push({
      id: `dp-${tx.id}`,
      kind: 'dp',
      systemLabel: 'DP',
      sourceLabel: getDpSourceLabel(tx.sourceSystem as DpSourceSystem),
      description: tx.description,
      status: 'settled',
      amount: tx.amount,
      unit: 'DP',
      direction: tx.amount > 0 ? 'positive' : tx.amount < 0 ? 'negative' : 'neutral',
      createdAt: tx.createdAt,
    });
  }

  for (const p of input.pendingDpRows) {
    events.push({
      id: `dpp-${p.id}`,
      kind: 'dp',
      systemLabel: 'DP',
      sourceLabel: getDpSourceLabel((p.sourceSystem || 'system') as DpSourceSystem),
      description: p.description,
      status: p.status,
      amount: p.amountDp,
      unit: 'DP',
      direction: p.status === 'pending' || p.status === 'approved' ? 'positive' : 'neutral',
      createdAt: p.createdAt,
    });
  }

  for (const rep of input.reputationEvents) {
    events.push({
      id: `pr-${rep.id}`,
      kind: 'reputation',
      systemLabel: 'PR',
      sourceLabel: rep.category.replace(/_/g, ' '),
      description: rep.reason,
      status: rep.entryType.replace(/_/g, ' '),
      amount: rep.amount,
      unit: 'PR',
      direction: rep.amount > 0 ? 'positive' : rep.amount < 0 ? 'negative' : 'neutral',
      createdAt: rep.createdAt,
    });
  }

  for (const g of input.gamingXpEvents) {
    events.push({
      id: `gxp-${g.id}`,
      kind: 'gaming',
      systemLabel: 'Gaming XP',
      sourceLabel: g.track,
      description: g.reason || 'Accepted gaming mission',
      status: 'verified',
      amount: g.delta,
      unit: 'XP',
      direction: 'positive',
      createdAt: g.createdAt,
    });
  }

  for (const n of input.nysorXpEvents) {
    events.push({
      id: `nxp-${n.id}`,
      kind: 'nysor',
      systemLabel: 'Nysor XP',
      sourceLabel: n.specialization.replace(/_/g, ' '),
      description: n.reason || 'Accepted Nysor quest',
      status: n.difficulty,
      amount: n.delta,
      unit: 'XP',
      direction: 'positive',
      createdAt: n.createdAt,
    });
  }

  for (const c of input.commerceOrders) {
    events.push({
      id: `com-${c.id}`,
      kind: 'commerce',
      systemLabel: 'Commerce',
      sourceLabel: c.role === 'buyer' ? `Order with ${c.counterparty}` : `Client: ${c.counterparty}`,
      description: c.title,
      status: c.status.replace(/_/g, ' '),
      amount: c.priceCents,
      unit: c.currency,
      direction: 'neutral',
      createdAt: c.updatedAt || c.createdAt,
    });
  }

  return events.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export function filterUnifiedTimeline(
  events: readonly UnifiedTimelineEvent[],
  filter: TimelineFilter,
): UnifiedTimelineEvent[] {
  if (filter === 'all') return [...events];
  return events.filter((e) => e.kind === filter);
}

/**
 * Computes a deterministic cumulative progression series from real ledger items.
 * Returns an empty array when no real events exist (never fabricates points).
 */
export function buildCumulativeSeries(
  items: ReadonlyArray<{ date: string; delta: number }>,
): SeriesPoint[] {
  if (items.length === 0) return [];
  const sorted = [...items]
    .filter((i) => Number.isFinite(i.delta) && Boolean(i.date))
    .sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  let running = 0;
  return sorted.map((item) => {
    running += item.delta;
    const d = new Date(item.date);
    const label = Number.isNaN(d.getTime())
      ? item.date.slice(0, 10)
      : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    return { label, value: running, date: item.date };
  });
}

/**
 * Derives honest Nysor-specific achievement milestones purely from real
 * ComputedContributorRank metrics. Zero fabricated awards.
 */
export function deriveNysorMilestones(rank: ComputedContributorRank): NysorMilestone[] {
  return [
    {
      id: 'nysor_first_quest',
      title: 'First accepted quest',
      requirement: 'Complete 1 accepted Nysor engineering quest.',
      earned: rank.acceptedQuests >= 1,
      progress: `${Math.min(rank.acceptedQuests, 1)} / 1 quests`,
    },
    {
      id: 'nysor_intermediate_path',
      title: 'Intermediate systems solver',
      requirement: 'Complete 2 intermediate or advanced Nysor quests.',
      earned: rank.intermediateOrHigherCount >= 2,
      progress: `${Math.min(rank.intermediateOrHigherCount, 2)} / 2 intermediate+`,
    },
    {
      id: 'nysor_spec_depth',
      title: 'Specialization depth',
      requirement: 'Reach Level 2 in any Nysor subsystem specialization.',
      earned: rank.highestSpecializationLevel >= 2,
      progress: `Lv. ${rank.highestSpecializationLevel} / Lv. 2`,
    },
    {
      id: 'nysor_peer_reviewer',
      title: 'Verified peer reviewer',
      requirement: 'Complete 3 verified Nysor quest reviews.',
      earned: rank.verifiedReviewsCount >= 3,
      progress: `${Math.min(rank.verifiedReviewsCount, 3)} / 3 reviews`,
    },
    {
      id: 'nysor_advanced_proof',
      title: 'Advanced subsystem work',
      requirement: 'Complete 1 advanced Nysor quest.',
      earned: rank.advancedCount >= 1,
      progress: `${Math.min(rank.advancedCount, 1)} / 1 advanced`,
    },
  ];
}

/**
 * Enforces mandatory separation: no unified timeline item may carry retired
 * legacy currency codes (GP, NP, DWC) or mismatch its pillar's unit.
 */
export function validateTimelineCurrencySeparation(events: readonly UnifiedTimelineEvent[]): {
  ok: boolean;
  violations: string[];
} {
  const violations: string[] = [];
  const legacyUnits = new Set(['GP', 'NP', 'DWC']);

  for (const e of events) {
    if (legacyUnits.has(String(e.unit).toUpperCase())) {
      violations.push(`Event ${e.id} uses retired legacy currency unit ${e.unit}.`);
    }
    if (e.kind === 'dp' && e.unit !== 'DP') {
      violations.push(`DP event ${e.id} must use unit DP, got ${e.unit}.`);
    }
    if (e.kind === 'reputation' && e.unit !== 'PR') {
      violations.push(`Reputation event ${e.id} must use unit PR, got ${e.unit}.`);
    }
    if ((e.kind === 'gaming' || e.kind === 'nysor') && e.unit !== 'XP') {
      violations.push(`Progression event ${e.id} must use unit XP, got ${e.unit}.`);
    }
    if (e.kind === 'commerce' && (e.unit === 'DP' || e.unit === 'PR' || e.unit === 'XP')) {
      violations.push(`Commerce event ${e.id} cannot use platform unit ${e.unit}.`);
    }
  }

  return { ok: violations.length === 0, violations };
}
