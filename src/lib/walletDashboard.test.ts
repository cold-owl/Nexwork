import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCumulativeSeries,
  buildUnifiedTimeline,
  computePendingDpSummary,
  deriveNysorMilestones,
  filterDpTransactions,
  filterUnifiedTimeline,
  formatIsoMoney,
  mergeCommerceOrders,
  summarizeCommerceByCurrency,
  validateTimelineCurrencySeparation,
} from './walletDashboard';
import { computeContributorRank } from './nysorLobby';
import type { DpLedgerEntry } from './unifiedEconomy';

const sampleDpTx: DpLedgerEntry[] = [
  {
    id: 'dp-1',
    userId: 'u-1',
    amount: 25,
    transactionType: 'earn',
    sourceSystem: 'nysor',
    sourceEventId: 'ns-1',
    idempotencyKey: 'ik-1',
    description: 'Accepted Nysor quest',
    reversesEntryId: null,
    actorUserId: 'mod-1',
    actorService: 'nysor_quest_review',
    createdAt: '2026-12-20T10:00:00Z',
  },
  {
    id: 'dp-2',
    userId: 'u-1',
    amount: -20,
    transactionType: 'spend',
    sourceSystem: 'marketplace',
    sourceEventId: 'webhook_quota_pack',
    idempotencyKey: 'ik-2',
    description: 'Extended automation webhook quota',
    reversesEntryId: null,
    actorUserId: 'u-1',
    actorService: 'wallet_spend',
    createdAt: '2026-12-21T12:00:00Z',
  },
];

test('computePendingDpSummary excludes cap_blocked and failed from pendingTotalDp', () => {
  const summary = computePendingDpSummary(
    [
      { id: 'p1', policyKey: 'community_contribution', sourceSystem: 'contributions', sourceEventId: 'c1', proposedDp: 15, reason: 'Docs PR', status: 'pending', createdAt: '2026-12-22T09:00:00Z' },
    ],
    [
      { id: 'e1', policyKey: 'gaming_mission', sourceSystem: 'gaming', sourceEventId: 'g1', requestedDp: 6, description: 'Mission retry', status: 'pending', attempts: 1, maxAttempts: 5, lastErrorCode: 'transient', lastError: 'Timeout', createdAt: '2026-12-22T10:00:00Z', updatedAt: '2026-12-22T10:05:00Z' },
      { id: 'e2', policyKey: 'nysor_contribution', sourceSystem: 'nysor', sourceEventId: 'n1', requestedDp: 20, description: 'Cap hit', status: 'cap_blocked', attempts: 1, maxAttempts: 5, lastErrorCode: 'daily_cap_reached', lastError: 'Daily cap reached', createdAt: '2026-12-22T11:00:00Z', updatedAt: '2026-12-22T11:00:00Z' },
    ],
  );
  assert.equal(summary.pendingTotalDp, 21);
  assert.equal(summary.blockedCount, 1);
  assert.equal(summary.rows.length, 3);
});

test('filterDpTransactions supports all, earned, spent, and pending accurately', () => {
  const pending = computePendingDpSummary([], [
    { id: 'e1', policyKey: 'gaming_mission', sourceSystem: 'gaming', sourceEventId: 'g1', requestedDp: 8, description: 'Pending mission', status: 'pending', attempts: 0, maxAttempts: 5, lastErrorCode: null, lastError: null, createdAt: '2026-12-23T08:00:00Z', updatedAt: '2026-12-23T08:00:00Z' },
  ]).rows;

  assert.equal(filterDpTransactions(sampleDpTx, pending, 'all').length, 3);
  assert.deepEqual(filterDpTransactions(sampleDpTx, pending, 'earned').map((r) => r.id), ['dp-1']);
  assert.deepEqual(filterDpTransactions(sampleDpTx, pending, 'spent').map((r) => r.id), ['dp-2']);
  assert.deepEqual(filterDpTransactions(sampleDpTx, pending, 'pending').map((r) => r.id), ['rev-e1']);
});

test('formatIsoMoney and summarizeCommerceByCurrency never mix INR and USD', () => {
  assert.ok(formatIsoMoney(250000, 'INR').endsWith('INR'));
  assert.ok(formatIsoMoney(15000, 'USD').endsWith('USD'));

  const merged = mergeCommerceOrders(
    [
      { id: 'ord-1', title: 'API audit', sellerUsername: 'alice', priceCents: 15000, currency: 'USD', status: 'completed', createdAt: '2026-12-10T00:00:00Z', updatedAt: '2026-12-12T00:00:00Z' },
      { id: 'ord-2', title: 'Perf tuning', sellerUsername: 'bob', priceCents: 250000, currency: 'INR', status: 'in_progress', createdAt: '2026-12-15T00:00:00Z', updatedAt: '2026-12-16T00:00:00Z' },
    ],
    [
      { id: 'ord-1', title: 'API audit', buyerUsername: 'me', priceCents: 15000, currency: 'USD', status: 'completed', createdAt: '2026-12-10T00:00:00Z', updatedAt: '2026-12-12T00:00:00Z' },
      { id: 'ord-3', title: 'Schema review', buyerUsername: 'carol', priceCents: 9000, currency: 'USD', status: 'requested', createdAt: '2026-12-18T00:00:00Z', updatedAt: '2026-12-19T00:00:00Z' },
    ],
  );
  assert.equal(merged.length, 3);
  const byIso = summarizeCommerceByCurrency(merged);
  assert.deepEqual(byIso, {
    USD: { count: 2, totalCents: 24000 },
    INR: { count: 1, totalCents: 250000 },
  });
});

test('unified timeline preserves strict DP / PR / XP / Commerce currency separation', () => {
  const timeline = buildUnifiedTimeline({
    dpTransactions: sampleDpTx,
    pendingDpRows: [],
    reputationEvents: [
      { id: 'r1', entryType: 'challenge_award', category: 'challenges', sourceType: 'challenge', sourceId: 'c1', amount: 40, reason: 'Accepted solution', createdAt: '2026-12-22T00:00:00Z' },
    ],
    gamingXpEvents: [
      { id: 'g1', userId: 'u-1', delta: 80, track: 'engineering', seasonId: '2026-s1', missionId: 'm1', submissionId: 's1', reason: 'Mission cleared', idempotencyKey: 'gx-1', createdAt: '2026-12-23T00:00:00Z' },
    ],
    nysorXpEvents: [
      { id: 'n1', userId: 'u-1', delta: 120, specialization: 'graphs', difficulty: 'intermediate', questId: 'q1', submissionId: 'ns1', reason: 'Graph solver', idempotencyKey: 'nx-1', createdAt: '2026-12-24T00:00:00Z' },
    ],
    commerceOrders: [
      { id: 'o1', title: 'Consulting retainer', role: 'seller', counterparty: 'Acme', priceCents: 50000, currency: 'USD', status: 'in_progress', createdAt: '2026-12-24T12:00:00Z', updatedAt: '2026-12-24T12:00:00Z' },
    ],
  });

  assert.equal(timeline.length, 6);
  assert.equal(timeline[0].id, 'com-o1');
  assert.equal(validateTimelineCurrencySeparation(timeline).ok, true);
  assert.equal(filterUnifiedTimeline(timeline, 'dp').length, 2);
  assert.equal(filterUnifiedTimeline(timeline, 'reputation').length, 1);
  assert.equal(filterUnifiedTimeline(timeline, 'gaming').length, 1);
  assert.equal(filterUnifiedTimeline(timeline, 'nysor').length, 1);
  assert.equal(filterUnifiedTimeline(timeline, 'commerce').length, 1);

  const badCheck = validateTimelineCurrencySeparation([
    { ...timeline[0], unit: 'GP' },
    { ...timeline[1], kind: 'reputation', unit: 'DP' },
  ]);
  assert.equal(badCheck.ok, false);
  assert.equal(badCheck.violations.length, 2);
});

test('buildCumulativeSeries and deriveNysorMilestones derive strictly from real entries', () => {
  assert.deepEqual(buildCumulativeSeries([]), []);
  const series = buildCumulativeSeries([
    { date: '2026-12-22T00:00:00Z', delta: 30 },
    { date: '2026-12-20T00:00:00Z', delta: 20 },
  ]);
  assert.equal(series.length, 2);
  assert.equal(series[0].value, 20);
  assert.equal(series[1].value, 50);

  const rank = computeContributorRank({
    entries: [
      { id: 'n1', userId: 'u-1', delta: 120, specialization: 'graphs', difficulty: 'intermediate', questId: 'q1', submissionId: 'ns1', reason: 'Q1', idempotencyKey: 'nk-1', createdAt: '2026-12-20T00:00:00Z' },
    ],
    verifiedReviewsCount: 1,
    appointedRank: null,
  });
  const milestones = deriveNysorMilestones(rank);
  assert.equal(milestones.find((m) => m.id === 'nysor_first_quest')?.earned, true);
  assert.equal(milestones.find((m) => m.id === 'nysor_intermediate_path')?.earned, false);
  assert.equal(milestones.find((m) => m.id === 'nysor_peer_reviewer')?.earned, false);
});
