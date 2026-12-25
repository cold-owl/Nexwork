import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DP_CURRENCY,
  DP_ISSUANCE_LIMITS,
  DP_REWARD_POLICY,
  DP_SPEND_CATALOG,
  DRAFTWORK_COMMERCE_CONFIG,
  DRAFTWORK_COMMERCE_STREAMS,
  clampRewardToPolicy,
  computeContributionDp,
  computeGamingMissionDp,
  computeNysorQuestDp,
  foldDpLedger,
  formatDp,
  formatMoney,
  getDpSourceLabel,
  getDpTransactionLabel,
  getRewardPolicyByKey,
  isSpendAllowedForCurrency,
  type DpLedgerEntry,
} from './unifiedEconomy.ts';

function makeEntry(
  overrides: Partial<DpLedgerEntry> & Pick<DpLedgerEntry, 'id' | 'amount' | 'transactionType' | 'idempotencyKey'>,
): DpLedgerEntry {
  return {
    userId: 'u-1',
    sourceSystem: 'community',
    sourceEventId: overrides.id,
    description: 'test entry',
    reversesEntryId: null,
    actorUserId: 'u-1',
    actorService: 'test',
    createdAt: '2026-12-24T00:00:00.000Z',
    ...overrides,
  };
}

test('DP_CURRENCY enforces strict non-cash, non-transferable, and separation invariants', () => {
  assert.equal(DP_CURRENCY.code, 'DP');
  assert.equal(DP_CURRENCY.integerOnly, true);
  assert.equal(DP_CURRENCY.directCashEquivalent, false);
  assert.equal(DP_CURRENCY.cashRedemptionEnabled, false);
  assert.equal(DP_CURRENCY.transfersEnabled, false);
  assert.equal(DP_CURRENCY.directPurchaseEnabled, false);
  assert.equal(DP_CURRENCY.reputationPurchasable, false);
  assert.equal(DP_CURRENCY.rankPurchasable, false);
  assert.equal(DP_CURRENCY.challengeVictoryPurchasable, false);
  assert.equal(DP_CURRENCY.hiringPriorityPurchasable, false);
});

test('DP_REWARD_POLICY matches exact pilot ranges and issuance limits', () => {
  assert.equal(DP_REWARD_POLICY.length, 8);
  const expected: Record<string, [number, number]> = {
    verified_daily_quest: [5, 10],
    gaming_mission: [2, 10],
    challenge_submission: [10, 25],
    challenge_solution_accepted: [50, 150],
    challenge_solution_exceptional: [150, 250],
    verified_helpful_review: [5, 15],
    nysor_contribution: [10, 50],
    community_contribution: [5, 25],
  };
  for (const [key, [min, max]] of Object.entries(expected)) {
    const policy = getRewardPolicyByKey(key);
    assert.ok(policy, `Missing policy ${key}`);
    assert.equal(policy.minDp, min, `${key} minDp`);
    assert.equal(policy.maxDp, max, `${key} maxDp`);
    assert.ok(policy.defaultDp >= min && policy.defaultDp <= max, `${key} defaultDp in range`);
    assert.equal(policy.requiresVerification, true);
  }
  assert.equal(DP_ISSUANCE_LIMITS.dailyEarnCap, 150);
  assert.equal(DP_ISSUANCE_LIMITS.weeklyEarnCap, 600);
});

test('foldDpLedger computes exact lifetime totals and detects integrity violations', () => {
  const valid = foldDpLedger([
    makeEntry({ id: 'e1', amount: 100, transactionType: 'earn', idempotencyKey: 'k1' }),
    makeEntry({ id: 'e2', amount: -40, transactionType: 'spend', idempotencyKey: 'k2' }),
    makeEntry({ id: 'e3', amount: 40, transactionType: 'refund', reversesEntryId: 'e2', idempotencyKey: 'k3' }),
    makeEntry({ id: 'e4', amount: 25, transactionType: 'admin_adjustment', idempotencyKey: 'k4' }),
    makeEntry({ id: 'e5', amount: -10, transactionType: 'reversal', reversesEntryId: 'e4', idempotencyKey: 'k5' }),
  ]);
  assert.equal(valid.invariantOk, true);
  assert.equal(valid.violations.length, 0);
  assert.equal(valid.availableBalance, 115);
  assert.equal(valid.lifetimeEarned, 100);
  assert.equal(valid.lifetimeSpent, 40);
  assert.equal(valid.lifetimeRefunded, 40);
  assert.equal(valid.lifetimeAdjusted, 25);
  assert.equal(valid.lifetimeReversed, -10);
  assert.equal(valid.entryCount, 5);

  const neg = foldDpLedger([
    makeEntry({ id: 'n1', amount: 10, transactionType: 'earn', idempotencyKey: 'nk1' }),
    makeEntry({ id: 'n2', amount: -25, transactionType: 'spend', idempotencyKey: 'nk2' }),
  ]);
  assert.equal(neg.invariantOk, false);
  assert.ok(neg.violations.some((v) => /Negative DP balance/i.test(v)));

  const bad = foldDpLedger([
    makeEntry({ id: 'b1', amount: 10, transactionType: 'earn', idempotencyKey: 'dup' }),
    makeEntry({ id: 'b2', amount: 10, transactionType: 'earn', idempotencyKey: 'dup' }),
    makeEntry({ id: 'b3', amount: -5, transactionType: 'reversal', reversesEntryId: null, idempotencyKey: 'rk1' }),
  ]);
  assert.equal(bad.invariantOk, false);
  assert.ok(bad.violations.some((v) => /Duplicate idempotency key/i.test(v)));
  assert.ok(bad.violations.some((v) => /missing reversesEntryId/i.test(v)));

  const badSign = foldDpLedger([
    makeEntry({ id: 's1', amount: -5, transactionType: 'earn', idempotencyKey: 'sk1' }),
    makeEntry({ id: 's2', amount: 5, transactionType: 'spend', idempotencyKey: 'sk2' }),
  ]);
  assert.equal(badSign.invariantOk, false);
  assert.ok(badSign.violations.some((v) => /must be positive/i.test(v)));
  assert.ok(badSign.violations.some((v) => /must be negative/i.test(v)));
});

test('clampRewardToPolicy and domain reward mappers enforce pilot bounds', () => {
  assert.equal(clampRewardToPolicy({ minDp: 10, maxDp: 25 }, 500), 25);
  assert.equal(clampRewardToPolicy({ minDp: 10, maxDp: 25 }, 1), 10);
  assert.equal(clampRewardToPolicy({ minDp: 10, maxDp: 25 }, Number.NaN), 10);
  assert.equal(clampRewardToPolicy({ minDp: 10, maxDp: 25 }, 18.9), 18);

  assert.equal(computeGamingMissionDp('starter'), 4);
  assert.equal(computeGamingMissionDp('intermediate'), 6);
  assert.equal(computeGamingMissionDp('advanced'), 8);
  assert.equal(computeGamingMissionDp('research'), 10);

  assert.equal(computeNysorQuestDp('beginner'), 12);
  assert.equal(computeNysorQuestDp('intermediate'), 25);
  assert.equal(computeNysorQuestDp('advanced'), 45);

  assert.equal(computeContributionDp('pull_request'), 25);
  assert.equal(computeContributionDp('task_completion'), 20);
  assert.equal(computeContributionDp('documentation'), 15);
  assert.equal(computeContributionDp('other'), 10);
});

test('spend prohibitions and Draftwork Commerce isolation boundaries remain strict', () => {
  const forbiddenTargets = [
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
  ];
  for (const target of forbiddenTargets) {
    const check = isSpendAllowedForCurrency(target);
    assert.equal(check.allowed, false, `${target} must be blocked`);
  }
  assert.equal(isSpendAllowedForCurrency('profile_accent_pack').allowed, true);

  assert.ok(DP_SPEND_CATALOG.some((i) => i.id === 'cloud_compute_reservation' && i.runtimeMode === 'requires_external_provider'));
  assert.ok(DP_SPEND_CATALOG.every((i) => i.costDp > 0 && Number.isInteger(i.costDp)));

  assert.equal(DRAFTWORK_COMMERCE_CONFIG.brandName, 'Draftwork Commerce');
  assert.equal(DRAFTWORK_COMMERCE_CONFIG.paymentProviderConfigured, false);
  assert.equal(DRAFTWORK_COMMERCE_CONFIG.escrowEnabled, false);
  assert.equal(DRAFTWORK_COMMERCE_CONFIG.custodyEnabled, false);
  assert.equal(DRAFTWORK_COMMERCE_CONFIG.dpExchangeAllowed, false);
  assert.equal(DRAFTWORK_COMMERCE_CONFIG.reputationPurchasable, false);
  assert.equal(DRAFTWORK_COMMERCE_CONFIG.defaultCurrency, 'INR');
  assert.deepEqual(DRAFTWORK_COMMERCE_CONFIG.supportedCurrencies, ['INR', 'USD']);

  assert.equal(DRAFTWORK_COMMERCE_STREAMS.length, 7);
  for (const stream of DRAFTWORK_COMMERCE_STREAMS) {
    assert.equal(stream.paymentProviderRequired, true);
    assert.equal(stream.dpExchangeAllowed, false);
    assert.equal(stream.affectsReputation, false);
    assert.equal(stream.status, 'provider_unconfigured');
    assert.deepEqual(stream.supportedCurrencies, ['INR', 'USD']);
  }
});

test('formatting and label helpers produce clean DP and ISO currency copy', () => {
  assert.equal(formatDp(1234.9), '1,234 DP');
  assert.match(formatMoney(1500, 'INR'), /1,500/);
  assert.match(formatMoney(49.5, 'USD'), /\$49\.50/);
  assert.equal(getDpTransactionLabel('refund'), 'Refund');
  assert.equal(getDpTransactionLabel('admin_adjustment'), 'Admin adjustment');
  assert.equal(getDpSourceLabel('nysor'), 'Nysor');
});
