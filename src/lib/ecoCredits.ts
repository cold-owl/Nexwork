/**
 * Append-only Draftwork Credits accounting engine.
 *
 * Pure integer-only ledger math and anti-abuse invariants:
 * - Credits are a non-cash internal contribution economy.
 * - Credits NEVER convert directly to cash and NEVER purchase reputation or verification badges.
 * - Balance is ALWAYS derived by folding append-only entries — never stored as mutable client state.
 * - Duplicate idempotency keys are rejected to prevent double-earning or double-spending.
 */

export type CreditEntryKind = 'earn' | 'spend' | 'reversal';

export type CreditEntryReason =
  | 'verified_contribution'
  | 'project_maintenance'
  | 'mentorship_session'
  | 'extension_release'
  | 'admin_grant'
  | 'cloud_compute_reservation'
  | 'tool_access'
  | 'api_quota_bundle'
  | 'refund'
  | 'admin_correction';

export interface CreditLedgerRecord {
  id: string;
  userId: string;
  kind: CreditEntryKind;
  /** Integer amount: strictly positive for 'earn', negative for 'spend', non-zero for 'reversal'. */
  delta: number;
  reason: CreditEntryReason;
  referenceType: 'contribution' | 'extension' | 'cloud_workspace' | 'tool' | 'admin' | 'reversal';
  referenceId: string;
  note: string;
  idempotencyKey: string;
  reversesEntryId: string | null;
  createdByUserId: string;
  createdAt: string;
}

export const CREDIT_POLICY = Object.freeze({
  currencyUnit: 'credits',
  integerOnly: true,
  dailyEarnCap: 250,
  directCashEquivalent: false as const,
  reputationPurchasable: false as const,
  qualificationPurchasable: false as const,
  contributionRewards: Object.freeze({
    pull_request: 40,
    task_completion: 30,
    code_review: 25,
    design: 35,
    documentation: 25,
    testing: 25,
    research: 35,
  } as Record<string, number>),
  spendCatalog: Object.freeze([
    {
      id: 'tool_access_monthly',
      reason: 'tool_access' as CreditEntryReason,
      label: 'Optional workspace tooling bundle (30 days)',
      costCredits: 30,
      availableOnRuntime: 'preview_ledger_only' as const,
      note: 'Records a real idempotent debit in the local ledger. External tool licensing is not connected yet.',
    },
    {
      id: 'cloud_dev_credit_pack',
      reason: 'cloud_compute_reservation' as CreditEntryReason,
      label: 'Linux dev container credit reservation (2 hours)',
      costCredits: 50,
      availableOnRuntime: 'requires_cloud_provider' as const,
      note: 'Blocked from execution until a real Coder / Guacamole compute provider is configured.',
    },
    {
      id: 'api_quota_pack',
      reason: 'api_quota_bundle' as CreditEntryReason,
      label: 'Extended automation webhook quota (local policy)',
      costCredits: 20,
      availableOnRuntime: 'preview_ledger_only' as const,
      note: 'Records a real idempotent debit in the local ledger; production Worker quota metering is pending.',
    },
  ]),
});

export interface DerivedCreditBalance {
  available: number;
  totalEarned: number;
  totalSpent: number;
  totalReversed: number;
  entryCount: number;
  invariantOk: boolean;
  violations: string[];
}

export function getRewardForContributionType(contributionType: string): number {
  return CREDIT_POLICY.contributionRewards[contributionType] ?? 20;
}

export function computeBalanceFromLedger(entries: readonly CreditLedgerRecord[]): DerivedCreditBalance {
  const seenIds = new Set<string>();
  const seenKeys = new Set<string>();
  const violations: string[] = [];

  let totalEarned = 0;
  let totalSpent = 0;
  let totalReversed = 0;
  let running = 0;

  for (const entry of entries) {
    if (!Number.isInteger(entry.delta) || entry.delta === 0) {
      violations.push(`Entry ${entry.id} has invalid non-integer or zero delta.`);
      continue;
    }
    if (seenIds.has(entry.id)) {
      violations.push(`Duplicate entry id detected: ${entry.id}.`);
      continue;
    }
    if (seenKeys.has(entry.idempotencyKey)) {
      violations.push(`Duplicate idempotency key detected: ${entry.idempotencyKey}.`);
      continue;
    }
    seenIds.add(entry.id);
    seenKeys.add(entry.idempotencyKey);

    if (entry.kind === 'earn') {
      if (entry.delta <= 0) violations.push(`Earn entry ${entry.id} must be positive.`);
      totalEarned += entry.delta;
    } else if (entry.kind === 'spend') {
      if (entry.delta >= 0) violations.push(`Spend entry ${entry.id} must be negative.`);
      totalSpent += Math.abs(entry.delta);
    } else if (entry.kind === 'reversal') {
      if (!entry.reversesEntryId) {
        violations.push(`Reversal entry ${entry.id} must reference reversesEntryId.`);
      }
      totalReversed += entry.delta;
    }
    running += entry.delta;
  }

  const expected = totalEarned - totalSpent + totalReversed;
  if (running !== expected) {
    violations.push(`Balance mismatch: running=${running}, expected=${expected}.`);
  }
  if (running < 0) {
    violations.push(`Negative balance violation: available=${running}.`);
  }

  return {
    available: running,
    totalEarned,
    totalSpent,
    totalReversed,
    entryCount: entries.length,
    invariantOk: violations.length === 0,
    violations,
  };
}

export function sumDailyEarnedCredits(
  entries: readonly CreditLedgerRecord[],
  isoDatePrefix: string,
): number {
  let sum = 0;
  for (const entry of entries) {
    if (entry.kind === 'earn' && entry.createdAt.startsWith(isoDatePrefix)) {
      sum += entry.delta;
    }
  }
  return sum;
}

export function validateNewLedgerEntry(input: {
  existingEntries: readonly CreditLedgerRecord[];
  candidate: Omit<CreditLedgerRecord, 'id' | 'createdAt'>;
  nowIso?: string;
}): { ok: true } | { ok: false; status: number; error: string } {
  const { existingEntries, candidate } = input;
  const nowDay = (input.nowIso ?? new Date().toISOString()).slice(0, 10);

  if (!Number.isInteger(candidate.delta) || candidate.delta === 0) {
    return { ok: false, status: 400, error: 'Credit delta must be a non-zero integer.' };
  }
  if (!candidate.idempotencyKey || candidate.idempotencyKey.trim().length < 6) {
    return { ok: false, status: 400, error: 'A valid idempotency key (min 6 chars) is required.' };
  }
  if (existingEntries.some((e) => e.idempotencyKey === candidate.idempotencyKey)) {
    return { ok: false, status: 409, error: 'This credit transaction has already been recorded.' };
  }

  if (candidate.kind === 'earn') {
    if (candidate.delta <= 0) {
      return { ok: false, status: 400, error: 'Earn entries must be positive integers.' };
    }
    if (candidate.reason !== 'admin_grant') {
      const earnedToday = sumDailyEarnedCredits(existingEntries, nowDay);
      if (earnedToday + candidate.delta > CREDIT_POLICY.dailyEarnCap) {
        return {
          ok: false,
          status: 429,
          error: `Daily credit earn cap (${CREDIT_POLICY.dailyEarnCap} credits/day) reached. Remaining today: ${Math.max(0, CREDIT_POLICY.dailyEarnCap - earnedToday)}.`,
        };
      }
    }
  } else if (candidate.kind === 'spend') {
    if (candidate.delta >= 0) {
      return { ok: false, status: 400, error: 'Spend entries must be negative integers.' };
    }
    const balance = computeBalanceFromLedger(existingEntries);
    if (balance.available + candidate.delta < 0) {
      return {
        ok: false,
        status: 409,
        error: `Insufficient credits. Available: ${balance.available}, required: ${Math.abs(candidate.delta)}.`,
      };
    }
  } else if (candidate.kind === 'reversal') {
    if (!candidate.reversesEntryId) {
      return { ok: false, status: 400, error: 'Reversal entries must specify reversesEntryId.' };
    }
    const original = existingEntries.find((e) => e.id === candidate.reversesEntryId);
    if (!original) {
      return { ok: false, status: 404, error: 'Original ledger entry to reverse was not found.' };
    }
    if (existingEntries.some((e) => e.reversesEntryId === original.id)) {
      return { ok: false, status: 409, error: 'That ledger entry has already been reversed.' };
    }
    if (candidate.delta !== -original.delta) {
      return { ok: false, status: 400, error: 'Reversal delta must exactly negate the original entry.' };
    }
    const balance = computeBalanceFromLedger(existingEntries);
    if (balance.available + candidate.delta < 0) {
      return {
        ok: false,
        status: 409,
        error: 'Reversal cannot drive an account balance below zero.',
      };
    }
  }

  return { ok: true };
}
