/**
 * Unified Draftwork Economy — Canonical Domain Contracts & Pure Policy Engine.
 *
 * Draftwork maintains exactly three strictly separated economic systems:
 * 1. Draftwork Points (DP) — the ONLY spendable in-platform points currency
 *    (unifies legacy DWC, GP, and NP spending/reward value; non-cash, non-transferable).
 * 2. Professional Reputation (PR) — independent, evidence-based credibility ledger
 *    (never purchasable, never transferable, never exchanged with DP).
 * 3. Real-Money Economy — independent commercial revenue streams
 *    (subscriptions, sponsorships, hiring tools, commissions; never mixed with DP).
 *
 * Gaming levels and Nysor ranks remain independent progression metrics.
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

export type DpTransactionType =
  | 'earn'
  | 'spend'
  | 'refund'
  | 'reversal'
  | 'migration'
  | 'admin_adjustment';

export type DpSourceSystem =
  | 'gaming'
  | 'nysor'
  | 'challenges'
  | 'community'
  | 'contributions'
  | 'marketplace'
  | 'guild'
  | 'legacy_migration'
  | 'admin'
  | 'system';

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
 * Pilot reward policy ranges (proposed starting values — NOT historical production rates).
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
  lifetimeMigrated: number;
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
  let lifetimeMigrated = 0;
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
      case 'migration':
        if (e.amount <= 0) violations.push(`Migration entry ${e.id} must be positive`);
        lifetimeMigrated += e.amount;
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
    lifetimeEarned - lifetimeSpent + lifetimeRefunded + lifetimeMigrated + lifetimeAdjusted + lifetimeReversed;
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
    lifetimeMigrated,
    lifetimeAdjusted,
    lifetimeReversed,
    entryCount: entries.length,
    invariantOk: violations.length === 0,
    violations,
  };
}

export function getRewardPolicyByKey(key: string): DpRewardPolicyItem | undefined {
  return DP_REWARD_POLICY.find((p) => p.key === key);
}

export function clampRewardToPolicy(policy: Pick<DpRewardPolicyItem, 'minDp' | 'maxDp'>, requested: number): number {
  const n = Math.trunc(Number(requested));
  if (!Number.isFinite(n)) return policy.minDp;
  return Math.max(policy.minDp, Math.min(policy.maxDp, n));
}

export function computeLegacyContributionDp(contributionType: string): number {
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

export function computeGamingMissionDp(difficulty: string, rawLegacyPoints?: number): number {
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
      if (typeof rawLegacyPoints === 'number' && rawLegacyPoints > 0) {
        return Math.max(2, Math.min(10, Math.round(rawLegacyPoints / 30)));
      }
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

export function computeConversionRateAmount(
  balance: number,
  numerator: number,
  denominator: number,
): number {
  if (!Number.isFinite(balance) || balance <= 0) return 0;
  if (!Number.isInteger(numerator) || !Number.isInteger(denominator) || numerator < 0 || denominator <= 0) {
    return 0;
  }
  return Math.floor((Math.trunc(balance) * numerator) / denominator);
}

export interface ConversionScenario {
  id: 'conservative' | 'balanced' | 'generous';
  label: string;
  description: string;
  dwc: { numerator: number; denominator: number };
  gp: { numerator: number; denominator: number };
  np: { numerator: number; denominator: number };
}

export const CONVERSION_SCENARIOS: readonly ConversionScenario[] = Object.freeze([
  {
    id: 'conservative',
    label: 'Conservative',
    description: 'Minimizes initial DP supply while honoring 1 DWC = 1 DP.',
    dwc: { numerator: 1, denominator: 1 },
    gp: { numerator: 1, denominator: 10 },
    np: { numerator: 1, denominator: 10 },
  },
  {
    id: 'balanced',
    label: 'Balanced (recommended)',
    description: 'Aligns historical GP (2–10 DP/mission) and NP (10–50 DP/quest) with pilot DP reward rates.',
    dwc: { numerator: 1, denominator: 1 },
    gp: { numerator: 1, denominator: 20 },
    np: { numerator: 1, denominator: 5 },
  },
  {
    id: 'generous',
    label: 'Generous',
    description: 'Higher conversion of legacy progression-only balances; carries higher inflation risk.',
    dwc: { numerator: 1, denominator: 1 },
    gp: { numerator: 1, denominator: 5 },
    np: { numerator: 1, denominator: 2 },
  },
]);

export function simulateLegacyConversion(
  balances: { dwc: number; gp: number; np: number },
  scenario: ConversionScenario,
): { dwcDp: number; gpDp: number; npDp: number; totalDp: number } {
  const dwcDp = computeConversionRateAmount(balances.dwc, scenario.dwc.numerator, scenario.dwc.denominator);
  const gpDp = computeConversionRateAmount(balances.gp, scenario.gp.numerator, scenario.gp.denominator);
  const npDp = computeConversionRateAmount(balances.np, scenario.np.numerator, scenario.np.denominator);
  return { dwcDp, gpDp, npDp, totalDp: dwcDp + gpDp + npDp };
}

export function isSpendAllowedForCurrency(target: string): { allowed: boolean; reason: string } {
  const forbidden = new Set([
    'professional_reputation',
    'reputation',
    'gaming_rank',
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

export interface MonetizationStream {
  id: string;
  title: string;
  priority: number;
  category: 'subscription' | 'sponsorship' | 'hiring' | 'commission' | 'customization';
  summary: string;
  paymentProviderRequired: true;
  dpExchangeAllowed: false;
  status: 'boundary_ready_unconfigured';
}

/**
 * Commercial real-money revenue streams — strictly isolated from DP and PR.
 * No credentials, no fake checkout, no custody/escrow until an approved provider is integrated.
 */
export const MONETIZATION_STREAMS: readonly MonetizationStream[] = Object.freeze([
  {
    id: 'premium_membership',
    title: 'Premium memberships',
    priority: 1,
    category: 'subscription',
    summary: 'Recurring billing for advanced portfolio analytics, workspace conveniences, and extended tooling.',
    paymentProviderRequired: true,
    dpExchangeAllowed: false,
    status: 'boundary_ready_unconfigured',
  },
  {
    id: 'sponsored_challenges',
    title: 'Sponsored challenges',
    priority: 2,
    category: 'sponsorship',
    summary: 'Organizations fund challenge hosting and external prizes paid directly outside DP.',
    paymentProviderRequired: true,
    dpExchangeAllowed: false,
    status: 'boundary_ready_unconfigured',
  },
  {
    id: 'hiring_discovery',
    title: 'Professional discovery & hiring tools',
    priority: 3,
    category: 'hiring',
    summary: 'Recruiter search filters, team seats, and verified talent outreach tooling.',
    paymentProviderRequired: true,
    dpExchangeAllowed: false,
    status: 'boundary_ready_unconfigured',
  },
  {
    id: 'guild_team_subscriptions',
    title: 'Guild & team subscriptions',
    priority: 4,
    category: 'subscription',
    summary: 'Shared collaboration quotas, organization governance controls, and private guild tooling.',
    paymentProviderRequired: true,
    dpExchangeAllowed: false,
    status: 'boundary_ready_unconfigured',
  },
  {
    id: 'marketplace_commissions',
    title: 'Marketplace commissions',
    priority: 5,
    category: 'commission',
    summary: 'Platform fee boundary on verified real-money service orders once a payment processor is enabled.',
    paymentProviderRequired: true,
    dpExchangeAllowed: false,
    status: 'boundary_ready_unconfigured',
  },
  {
    id: 'premium_customization',
    title: 'Premium customization',
    priority: 6,
    category: 'customization',
    summary: 'Optional paid cosmetic bundles strictly separate from PR, ranks, and challenge judging.',
    paymentProviderRequired: true,
    dpExchangeAllowed: false,
    status: 'boundary_ready_unconfigured',
  },
]);

export const DP_MIGRATION_APPROVAL_PHRASE = 'APPROVE_EXECUTE_DP_MIGRATION';

export function formatDp(amount: number): string {
  return `${Math.trunc(amount).toLocaleString()} DP`;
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
    case 'migration':
      return 'Legacy migration';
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
    case 'legacy_migration':
      return 'Legacy conversion';
    case 'admin':
      return 'Administration';
    case 'system':
      return 'System';
  }
}
