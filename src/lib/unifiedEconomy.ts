/**
 * Draftwork Economy — Canonical Domain Contracts & Pure Policy Engine.
 *
 * Draftwork operates exactly three strictly separated economic pillars:
 * 1. DP — Draftwork Points: the ONLY spendable in-platform points currency
 *    (non-cash, non-transferable, earned through verified activity across the platform).
 * 2. PR — Professional Reputation: independent, evidence-based credibility ledger
 *    (never purchasable, never transferable, never exchanged with DP or money).
 * 3. Draftwork Commerce: real-money business and transaction layer
 *    (explicit ISO currencies, subscriptions, sponsorships, hiring tools, commissions;
 *     strictly isolated from DP and PR).
 *
 * Gaming levels and Nysor ranks remain independent non-currency progression systems.
 */

export const DP_CURRENCY = Object.freeze({
  code: 'DP',
  name: 'Draftwork Points',
  shortName: 'DP',
  integerOnly: true,
  directCashEquivalent: false as const,
  cashRedemptionEnabled: false as const,
  transfersEnabled: false as const,
  directPurchaseEnabled: false as const,
  reputationPurchasable: false as const,
  rankPurchasable: false as const,
  challengeVictoryPurchasable: false as const,
  hiringPriorityPurchasable: false as const,
});

export const DP_TRANSACTION_TYPES = Object.freeze([
  'earn',
  'spend',
  'refund',
  'reversal',
  'admin_adjustment',
] as const);

export type DpTransactionType = (typeof DP_TRANSACTION_TYPES)[number];

export const DP_SOURCE_SYSTEMS = Object.freeze([
  'gaming',
  'nysor',
  'challenges',
  'community',
  'contributions',
  'marketplace',
  'guild',
  'admin',
  'system',
] as const);

export type DpSourceSystem = (typeof DP_SOURCE_SYSTEMS)[number];

export type DpRewardPolicyKey =
  | 'verified_daily_quest'
  | 'gaming_mission'
  | 'challenge_submission'
  | 'challenge_solution_accepted'
  | 'challenge_solution_exceptional'
  | 'verified_helpful_review'
  | 'nysor_contribution'
  | 'community_contribution';

export interface DpRewardPolicyItem {
  key: DpRewardPolicyKey;
  label: string;
  sourceSystem: DpSourceSystem;
  minDp: number;
  maxDp: number;
  defaultDp: number;
  requiresVerification: boolean;
  description: string;
}

/**
 * Active pilot reward policy ranges.
 * Configurable server-side via `dp_reward_policies` within min/max guardrails.
 */
export const DP_REWARD_POLICY: readonly DpRewardPolicyItem[] = Object.freeze([
  {
    key: 'verified_daily_quest',
    label: 'Verified daily quest',
    sourceSystem: 'gaming',
    minDp: 5,
    maxDp: 10,
    defaultDp: 8,
    requiresVerification: true,
    description: 'Short, verifiable daily engineering or learning quest reviewed or auto-checked.',
  },
  {
    key: 'gaming_mission',
    label: 'Gaming mission',
    sourceSystem: 'gaming',
    minDp: 2,
    maxDp: 10,
    defaultDp: 6,
    requiresVerification: true,
    description: 'Accepted Draftwork Gaming mission contribution.',
  },
  {
    key: 'challenge_submission',
    label: 'Valid challenge submission',
    sourceSystem: 'challenges',
    minDp: 10,
    maxDp: 25,
    defaultDp: 15,
    requiresVerification: true,
    description: 'Quality-checked solution submission meeting minimum evidence criteria.',
  },
  {
    key: 'challenge_solution_accepted',
    label: 'Accepted challenge solution',
    sourceSystem: 'challenges',
    minDp: 50,
    maxDp: 150,
    defaultDp: 100,
    requiresVerification: true,
    description: 'Challenge solution accepted by independent reviewer or creator.',
  },
  {
    key: 'challenge_solution_exceptional',
    label: 'Exceptional solution',
    sourceSystem: 'challenges',
    minDp: 150,
    maxDp: 250,
    defaultDp: 200,
    requiresVerification: true,
    description: 'Standout or winning challenge solution with strong reproducible impact.',
  },
  {
    key: 'verified_helpful_review',
    label: 'Verified helpful review',
    sourceSystem: 'community',
    minDp: 5,
    maxDp: 15,
    defaultDp: 10,
    requiresVerification: true,
    description: 'Constructive code, challenge, or quest review verified as helpful.',
  },
  {
    key: 'nysor_contribution',
    label: 'Meaningful Nysor contribution',
    sourceSystem: 'nysor',
    minDp: 10,
    maxDp: 50,
    defaultDp: 25,
    requiresVerification: true,
    description: 'Accepted Nysor quest or subsystem engineering contribution.',
  },
  {
    key: 'community_contribution',
    label: 'Verified community contribution',
    sourceSystem: 'contributions',
    minDp: 5,
    maxDp: 25,
    defaultDp: 15,
    requiresVerification: true,
    description: 'Maintainer-approved docs, testing, mentorship, or project contribution.',
  },
]);

export const DP_ISSUANCE_LIMITS = Object.freeze({
  dailyEarnCap: 150,
  weeklyEarnCap: 600,
  maxSingleEarnAward: 250,
  maxAdminAdjustment: 10000,
  duplicateBurstThresholdPerHour: 5,
});

export interface DpSpendCatalogItem {
  id: string;
  category: 'profile_customization' | 'guild_customization' | 'convenience' | 'digital_item';
  title: string;
  description: string;
  costDp: number;
  runtimeMode: 'ledger_active' | 'requires_external_provider';
  consumable: boolean;
}

/**
 * Approved non-financial DP spending catalog.
 * Strictly prohibits purchasing PR, ranks, challenge wins, hiring priority, or cash value.
 */
export const DP_SPEND_CATALOG: readonly DpSpendCatalogItem[] = Object.freeze([
  {
    id: 'profile_accent_pack',
    category: 'profile_customization',
    title: 'Profile visual theme accent',
    description: 'Unlocks subtle cosmetic accent styling on your public developer profile.',
    costDp: 40,
    runtimeMode: 'ledger_active',
    consumable: false,
  },
  {
    id: 'profile_showcase_slot',
    category: 'profile_customization',
    title: 'Extra portfolio showcase slot',
    description: 'Adds one additional featured project highlight slot on your profile page.',
    costDp: 60,
    runtimeMode: 'ledger_active',
    consumable: true,
  },
  {
    id: 'guild_banner_cosmetic',
    category: 'guild_customization',
    title: 'Guild banner & emblem styling',
    description: 'Cosmetic customization token for a guild you lead or co-manage.',
    costDp: 80,
    runtimeMode: 'ledger_active',
    consumable: true,
  },
  {
    id: 'workspace_tooling_bundle',
    category: 'convenience',
    title: 'Workspace tooling convenience pack (30 days)',
    description: 'Enables extended workspace template helpers and export convenience features.',
    costDp: 30,
    runtimeMode: 'ledger_active',
    consumable: true,
  },
  {
    id: 'webhook_quota_pack',
    category: 'convenience',
    title: 'Extended automation webhook quota',
    description: 'Non-financial platform convenience boost for project webhook automation.',
    costDp: 20,
    runtimeMode: 'ledger_active',
    consumable: true,
  },
  {
    id: 'cloud_compute_reservation',
    category: 'digital_item',
    title: 'Linux dev container reservation (2 hours)',
    description: 'Reserved until an external compute provider (Coder/Guacamole) is configured.',
    costDp: 50,
    runtimeMode: 'requires_external_provider',
    consumable: true,
  },
]);

export interface DpLedgerEntry {
  id: string;
  userId: string;
  amount: number;
  transactionType: DpTransactionType;
  sourceSystem: DpSourceSystem;
  sourceEventId: string;
  idempotencyKey: string;
  description: string;
  metadata?: Record<string, unknown>;
  reversesEntryId: string | null;
  actorUserId: string | null;
  actorService: string;
  createdAt: string;
}

export interface DpBalanceSummary {
  availableBalance: number;
  lifetimeEarned: number;
  lifetimeSpent: number;
  lifetimeRefunded: number;
  lifetimeAdjusted: number;
  lifetimeReversed: number;
  entryCount: number;
  invariantOk: boolean;
  violations: string[];
}

export function foldDpLedger(entries: readonly DpLedgerEntry[]): DpBalanceSummary {
  const seenIds = new Set<string>();
  const seenKeys = new Set<string>();
  const violations: string[] = [];

  let availableBalance = 0;
  let lifetimeEarned = 0;
  let lifetimeSpent = 0;
  let lifetimeRefunded = 0;
  let lifetimeAdjusted = 0;
  let lifetimeReversed = 0;

  for (const e of entries) {
    if (!Number.isInteger(e.amount) || e.amount === 0) {
      violations.push(`Invalid non-integer or zero amount on ${e.id}`);
      continue;
    }
    if (seenIds.has(e.id)) {
      violations.push(`Duplicate entry id ${e.id}`);
      continue;
    }
    if (seenKeys.has(e.idempotencyKey)) {
      violations.push(`Duplicate idempotency key ${e.idempotencyKey}`);
      continue;
    }
    if (!(DP_TRANSACTION_TYPES as readonly string[]).includes(e.transactionType)) {
      violations.push(`Unsupported transaction type "${String(e.transactionType)}" on ${e.id}`);
      continue;
    }
    if (!(DP_SOURCE_SYSTEMS as readonly string[]).includes(e.sourceSystem)) {
      violations.push(`Unsupported source system "${String(e.sourceSystem)}" on ${e.id}`);
      continue;
    }
    seenIds.add(e.id);
    seenKeys.add(e.idempotencyKey);

    switch (e.transactionType) {
      case 'earn':
        if (e.amount <= 0) violations.push(`Earn entry ${e.id} must be positive`);
        lifetimeEarned += e.amount;
        break;
      case 'spend':
        if (e.amount >= 0) violations.push(`Spend entry ${e.id} must be negative`);
        lifetimeSpent += Math.abs(e.amount);
        break;
      case 'refund':
        if (e.amount <= 0) violations.push(`Refund entry ${e.id} must be positive`);
        lifetimeRefunded += e.amount;
        break;
      case 'admin_adjustment':
        lifetimeAdjusted += e.amount;
        break;
      case 'reversal':
        if (!e.reversesEntryId) violations.push(`Reversal entry ${e.id} missing reversesEntryId`);
        lifetimeReversed += e.amount;
        break;
    }
    availableBalance += e.amount;
  }

  const expected =
    lifetimeEarned - lifetimeSpent + lifetimeRefunded + lifetimeAdjusted + lifetimeReversed;
  if (availableBalance !== expected) {
    violations.push(`Balance mismatch: folded=${availableBalance}, expected=${expected}`);
  }
  if (availableBalance < 0) {
    violations.push(`Negative DP balance violation: ${availableBalance}`);
  }

  return {
    availableBalance,
    lifetimeEarned,
    lifetimeSpent,
    lifetimeRefunded,
    lifetimeAdjusted,
    lifetimeReversed,
    entryCount: entries.length,
    invariantOk: violations.length === 0,
    violations,
  };
}

function sortJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJsonValue);
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      if (record[key] !== undefined) {
        sorted[key] = sortJsonValue(record[key]);
      }
    }
    return sorted;
  }
  return value;
}

export interface DpFingerprintInput {
  userId: string;
  transactionType: string;
  amount: number;
  sourceSystem: string;
  sourceEventId: string;
  reversesEntryId?: string | null;
  catalogItemId?: string | null;
  metadata?: Record<string, unknown>;
}

export function canonicalizeDpRequestPayload(input: DpFingerprintInput): string {
  return JSON.stringify(
    sortJsonValue({
      userId: String(input.userId),
      transactionType: String(input.transactionType),
      amount: Math.trunc(input.amount),
      sourceSystem: String(input.sourceSystem),
      sourceEventId: String(input.sourceEventId).slice(0, 140),
      reversesEntryId: input.reversesEntryId ?? null,
      catalogItemId: input.catalogItemId ?? null,
      metadata: input.metadata ?? {},
    }),
  );
}

export function getRewardPolicyByKey(key: string): DpRewardPolicyItem | undefined {
  return DP_REWARD_POLICY.find((p) => p.key === key);
}

export function clampRewardToPolicy(policy: Pick<DpRewardPolicyItem, 'minDp' | 'maxDp'>, requested: number): number {
  const n = Math.trunc(Number(requested));
  if (!Number.isFinite(n)) return policy.minDp;
  return Math.max(policy.minDp, Math.min(policy.maxDp, n));
}

export function computeContributionDp(contributionType: string): number {
  switch (contributionType) {
    case 'pull_request':
    case 'research':
    case 'design':
      return 25;
    case 'task_completion':
      return 20;
    case 'code_review':
    case 'documentation':
    case 'testing':
      return 15;
    default:
      return 10;
  }
}

export function computeGamingMissionDp(difficulty: string): number {
  switch (difficulty) {
    case 'research':
      return 10;
    case 'advanced':
      return 8;
    case 'intermediate':
      return 6;
    case 'starter':
      return 4;
    default:
      return 6;
  }
}

export function computeNysorQuestDp(difficulty: string): number {
  switch (difficulty) {
    case 'advanced':
      return 45;
    case 'intermediate':
      return 25;
    case 'beginner':
    default:
      return 12;
  }
}

export function isSpendAllowedForCurrency(target: string): { allowed: boolean; reason: string } {
  const forbidden = new Set([
    'professional_reputation',
    'reputation',
    'gaming_rank',
    'gaming_level',
    'nysor_rank',
    'challenge_victory',
    'hiring_priority',
    'review',
    'rating',
    'endorsement',
    'cash_redemption',
    'inr_conversion',
    'user_transfer',
    'direct_dp_purchase',
  ]);
  if (forbidden.has(target)) {
    return {
      allowed: false,
      reason: `Draftwork Points (DP) can never be used for ${target.replace(/_/g, ' ')}.`,
    };
  }
  return { allowed: true, reason: 'Eligible non-financial DP utility.' };
}

export const DRAFTWORK_COMMERCE_CONFIG = Object.freeze({
  brandName: 'Draftwork Commerce',
  paymentProviderConfigured: false as const,
  escrowEnabled: false as const,
  custodyEnabled: false as const,
  dpExchangeAllowed: false as const,
  reputationPurchasable: false as const,
  defaultCurrency: 'INR' as const,
  supportedCurrencies: Object.freeze(['INR', 'USD'] as const),
});

export interface DraftworkCommerceStream {
  id: string;
  title: string;
  priority: number;
  category: 'subscription' | 'sponsorship' | 'hiring' | 'commission' | 'services' | 'customization';
  summary: string;
  supportedCurrencies: readonly ('INR' | 'USD')[];
  paymentProviderRequired: true;
  dpExchangeAllowed: false;
  affectsReputation: false;
  status: 'provider_unconfigured';
}

/**
 * Draftwork Commerce revenue streams — strictly isolated from DP and PR.
 * No credentials, no fake checkout, no custody/escrow until an approved provider is integrated.
 */
export const DRAFTWORK_COMMERCE_STREAMS: readonly DraftworkCommerceStream[] = Object.freeze([
  {
    id: 'premium_membership',
    title: 'Premium plans & memberships',
    priority: 1,
    category: 'subscription',
    summary: 'Recurring billing in explicit fiat currencies (INR/USD) for advanced workspace analytics and tooling.',
    supportedCurrencies: ['INR', 'USD'],
    paymentProviderRequired: true,
    dpExchangeAllowed: false,
    affectsReputation: false,
    status: 'provider_unconfigured',
  },
  {
    id: 'sponsored_challenges',
    title: 'Sponsored challenges',
    priority: 2,
    category: 'sponsorship',
    summary: 'Organizations fund real-world challenges and external prizes billed outside DP and PR.',
    supportedCurrencies: ['INR', 'USD'],
    paymentProviderRequired: true,
    dpExchangeAllowed: false,
    affectsReputation: false,
    status: 'provider_unconfigured',
  },
  {
    id: 'professional_services',
    title: 'Professional services & marketplace',
    priority: 3,
    category: 'services',
    summary: 'Direct scoped service agreements using explicit ISO currency amounts. No escrow or custody is active.',
    supportedCurrencies: ['INR', 'USD'],
    paymentProviderRequired: true,
    dpExchangeAllowed: false,
    affectsReputation: false,
    status: 'provider_unconfigured',
  },
  {
    id: 'hiring_discovery',
    title: 'Hiring & partnership tools',
    priority: 4,
    category: 'hiring',
    summary: 'Recruiter discovery filters, team seats, and business partnership workflows (never alters candidate PR).',
    supportedCurrencies: ['INR', 'USD'],
    paymentProviderRequired: true,
    dpExchangeAllowed: false,
    affectsReputation: false,
    status: 'provider_unconfigured',
  },
  {
    id: 'guild_team_subscriptions',
    title: 'Team & guild subscriptions',
    priority: 5,
    category: 'subscription',
    summary: 'Shared collaboration quotas, organization governance controls, and private guild tooling.',
    supportedCurrencies: ['INR', 'USD'],
    paymentProviderRequired: true,
    dpExchangeAllowed: false,
    affectsReputation: false,
    status: 'provider_unconfigured',
  },
  {
    id: 'marketplace_commissions',
    title: 'Marketplace commissions',
    priority: 6,
    category: 'commission',
    summary: 'Platform fee boundary on verified real-money service orders once a payment processor is enabled.',
    supportedCurrencies: ['INR', 'USD'],
    paymentProviderRequired: true,
    dpExchangeAllowed: false,
    affectsReputation: false,
    status: 'provider_unconfigured',
  },
  {
    id: 'premium_customization',
    title: 'Premium customization',
    priority: 7,
    category: 'customization',
    summary: 'Optional paid cosmetic bundles strictly separate from DP catalog pricing, PR, ranks, and challenge judging.',
    supportedCurrencies: ['INR', 'USD'],
    paymentProviderRequired: true,
    dpExchangeAllowed: false,
    affectsReputation: false,
    status: 'provider_unconfigured',
  },
]);

export function formatDp(amount: number): string {
  return `${Math.trunc(amount).toLocaleString()} DP`;
}

export function formatMoney(amountMinorOrMajor: number, currency: 'INR' | 'USD' = 'INR'): string {
  return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
  }).format(amountMinorOrMajor);
}

export function getDpTransactionLabel(type: DpTransactionType): string {
  switch (type) {
    case 'earn':
      return 'Earned';
    case 'spend':
      return 'Spent';
    case 'refund':
      return 'Refund';
    case 'reversal':
      return 'Reversal';
    case 'admin_adjustment':
      return 'Admin adjustment';
  }
}

export function getDpSourceLabel(source: DpSourceSystem): string {
  switch (source) {
    case 'gaming':
      return 'Gaming';
    case 'nysor':
      return 'Nysor';
    case 'challenges':
      return 'Challenges';
    case 'community':
      return 'Community';
    case 'contributions':
      return 'Contributions';
    case 'marketplace':
      return 'Marketplace';
    case 'guild':
      return 'Guilds';
    case 'admin':
      return 'Administration';
    case 'system':
      return 'System';
  }
}
