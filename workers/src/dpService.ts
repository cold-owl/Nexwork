/**
 * Centralized Draftwork Points (DP) Ledger Service — Single Source of Truth.
 *
 * All earning, spending, refunds, reversals, legacy migrations, and administrative
 * adjustments for Draftwork Points MUST flow through this service.
 *
 * Security & correctness invariants:
 * - Append-only ledger (`draftwork_points_ledger`) enforced by DB triggers.
 * - Atomic SQL balance guard prevents concurrent spends from driving balances negative.
 * - Unique `idempotency_key` blocks duplicate rewards, double spends, and migration replays.
 * - Derived balance cache (`draftwork_points_balances`) recomputed directly from the ledger.
 * - Never touches `reputation_ledger` (PR), gaming rank progression, or real-money records.
 * - Never trusts caller-supplied reward amounts for policy-backed rewards; enforces policy bounds.
 */

import {
  DP_ISSUANCE_LIMITS,
  DP_MIGRATION_APPROVAL_PHRASE,
  DP_REWARD_POLICY,
  clampRewardToPolicy,
  computeConversionRateAmount,
  foldDpLedger,
  getRewardPolicyByKey,
  type DpBalanceSummary,
  type DpLedgerEntry,
  type DpRewardPolicyKey,
  type DpSourceSystem,
  type DpTransactionType,
} from '../../src/lib/unifiedEconomy.ts';
import type { D1Database } from './types.ts';
import { isMissingSchemaError, isUniqueConstraintError } from './d1Compat.ts';

interface RawLedgerRow {
  id: string;
  user_id: string;
  amount: number;
  transaction_type: DpTransactionType;
  source_system: DpSourceSystem;
  source_event_id: string;
  idempotency_key: string;
  description: string;
  metadata_json: string;
  reverses_entry_id: string | null;
  actor_user_id: string | null;
  actor_service: string;
  created_at: string;
}

interface RawBalanceRow {
  user_id: string;
  available_balance: number;
  lifetime_earned: number;
  lifetime_spent: number;
  lifetime_refunded: number;
  lifetime_migrated: number;
  lifetime_adjusted: number;
  lifetime_reversed: number;
  last_entry_id: string | null;
  updated_at: string;
}

interface RawPolicyRow {
  policy_key: string;
  label: string;
  source_system: DpSourceSystem;
  min_dp: number;
  max_dp: number;
  default_dp: number;
  daily_cap: number;
  weekly_cap: number;
  requires_verification: number;
  active: number;
  updated_by_user_id: string | null;
  updated_at: string;
}

export interface DpMutationResult {
  ok: true;
  replayed: boolean;
  entry: DpLedgerEntry;
  balance: DpBalanceSummary;
}

export interface DpMutationError {
  ok: false;
  status: number;
  code: string;
  error: string;
}

function safeParseObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function mapLedgerRow(row: RawLedgerRow): DpLedgerEntry {
  return {
    id: row.id,
    userId: row.user_id,
    amount: Number(row.amount),
    transactionType: row.transaction_type,
    sourceSystem: row.source_system,
    sourceEventId: row.source_event_id,
    idempotencyKey: row.idempotency_key,
    description: row.description,
    metadata: safeParseObject(row.metadata_json),
    reversesEntryId: row.reverses_entry_id ?? null,
    actorUserId: row.actor_user_id ?? null,
    actorService: row.actor_service,
    createdAt: row.created_at,
  };
}

export async function logEconomyAudit(
  db: D1Database,
  input: {
    actorUserId?: string | null;
    actorRole?: string;
    action: string;
    targetType: string;
    targetId: string;
    detail?: Record<string, unknown>;
  },
): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO economy_audit_log (id, actor_user_id, actor_role, action, target_type, target_id, detail_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        `eaud-${crypto.randomUUID()}`,
        input.actorUserId ?? null,
        input.actorRole ?? 'system',
        input.action.slice(0, 80),
        input.targetType.slice(0, 60),
        input.targetId.slice(0, 120),
        JSON.stringify(input.detail ?? {}),
        new Date().toISOString(),
      )
      .run();
  } catch {
    // Non-fatal if audit table is unavailable on unmigrated staging DB
  }
}

export async function recordFraudSignal(
  db: D1Database,
  input: {
    userId: string;
    signalType: string;
    severity: 'low' | 'medium' | 'high';
    sourceSystem: string;
    detail: string;
  },
): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO dp_fraud_signals (id, user_id, signal_type, severity, source_system, detail, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'open', ?)`,
      )
      .bind(
        `dpf-${crypto.randomUUID()}`,
        input.userId,
        input.signalType.slice(0, 64),
        input.severity,
        input.sourceSystem.slice(0, 40),
        input.detail.slice(0, 300),
        new Date().toISOString(),
      )
      .run();
  } catch {
    // Non-fatal if table absent
  }
}

export async function listUserDpEntries(
  db: D1Database,
  userId: string,
  opts?: { type?: string; source?: string; limit?: number; offset?: number },
): Promise<DpLedgerEntry[]> {
  const clauses = ['user_id = ?'];
  const params: unknown[] = [userId];
  if (opts?.type && ['earn', 'spend', 'refund', 'reversal', 'migration', 'admin_adjustment'].includes(opts.type)) {
    clauses.push('transaction_type = ?');
    params.push(opts.type);
  }
  if (
    opts?.source &&
    ['gaming', 'nysor', 'challenges', 'community', 'contributions', 'marketplace', 'guild', 'legacy_migration', 'admin', 'system'].includes(opts.source)
  ) {
    clauses.push('source_system = ?');
    params.push(opts.source);
  }
  const limit = Math.max(1, Math.min(200, Math.trunc(opts?.limit ?? 100)));
  const offset = Math.max(0, Math.trunc(opts?.offset ?? 0));
  const res = await db
    .prepare(
      `SELECT * FROM draftwork_points_ledger
       WHERE ${clauses.join(' AND ')}
       ORDER BY created_at DESC, id DESC
       LIMIT ? OFFSET ?`,
    )
    .bind(...params, limit, offset)
    .all<RawLedgerRow>();
  return (res.results ?? []).map(mapLedgerRow);
}

export async function refreshDpBalanceCache(db: D1Database, userId: string, lastEntryId?: string | null): Promise<DpBalanceSummary> {
  const allRows = await db
    .prepare(`SELECT * FROM draftwork_points_ledger WHERE user_id = ? ORDER BY created_at ASC, id ASC`)
    .bind(userId)
    .all<RawLedgerRow>();
  const entries = (allRows.results ?? []).map(mapLedgerRow);
  const summary = foldDpLedger(entries);
  const now = new Date().toISOString();
  const latestId = lastEntryId ?? entries[entries.length - 1]?.id ?? null;

  if (summary.availableBalance >= 0) {
    await db
      .prepare(
        `INSERT INTO draftwork_points_balances (
           user_id, available_balance, lifetime_earned, lifetime_spent, lifetime_refunded,
           lifetime_migrated, lifetime_adjusted, lifetime_reversed, last_entry_id, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           available_balance = excluded.available_balance,
           lifetime_earned = excluded.lifetime_earned,
           lifetime_spent = excluded.lifetime_spent,
           lifetime_refunded = excluded.lifetime_refunded,
           lifetime_migrated = excluded.lifetime_migrated,
           lifetime_adjusted = excluded.lifetime_adjusted,
           lifetime_reversed = excluded.lifetime_reversed,
           last_entry_id = excluded.last_entry_id,
           updated_at = excluded.updated_at`,
      )
      .bind(
        userId,
        summary.availableBalance,
        summary.lifetimeEarned,
        summary.lifetimeSpent,
        summary.lifetimeRefunded,
        summary.lifetimeMigrated,
        summary.lifetimeAdjusted,
        summary.lifetimeReversed,
        latestId,
        now,
      )
      .run();
  }
  return summary;
}

export async function getUserDpBalance(db: D1Database, userId: string): Promise<DpBalanceSummary> {
  const allRows = await db
    .prepare(`SELECT * FROM draftwork_points_ledger WHERE user_id = ? ORDER BY created_at ASC, id ASC`)
    .bind(userId)
    .all<RawLedgerRow>();
  return foldDpLedger((allRows.results ?? []).map(mapLedgerRow));
}

export async function reconcileUserDpBalance(db: D1Database, userId: string): Promise<{
  userId: string;
  ledger: DpBalanceSummary;
  cachedBalance: number | null;
  drift: number;
  inSync: boolean;
}> {
  const [ledger, cacheRow] = await Promise.all([
    getUserDpBalance(db, userId),
    db.prepare(`SELECT * FROM draftwork_points_balances WHERE user_id = ?`).bind(userId).first<RawBalanceRow>(),
  ]);
  const cachedBalance = cacheRow ? Number(cacheRow.available_balance) : null;
  const drift = cachedBalance === null ? 0 : ledger.availableBalance - cachedBalance;
  const inSync = ledger.invariantOk && (cachedBalance === null || drift === 0);
  return { userId, ledger, cachedBalance, drift, inSync };
}

export async function loadRewardPolicies(db: D1Database): Promise<RawPolicyRow[]> {
  try {
    const res = await db.prepare(`SELECT * FROM dp_reward_policies ORDER BY policy_key ASC`).all<RawPolicyRow>();
    if ((res.results ?? []).length > 0) return res.results ?? [];
  } catch {
    // Fallback to static pilot defaults if table missing
  }
  return DP_REWARD_POLICY.map((p) => ({
    policy_key: p.key,
    label: p.label,
    source_system: p.sourceSystem,
    min_dp: p.minDp,
    max_dp: p.maxDp,
    default_dp: p.defaultDp,
    daily_cap: DP_ISSUANCE_LIMITS.dailyEarnCap,
    weekly_cap: DP_ISSUANCE_LIMITS.weeklyEarnCap,
    requires_verification: p.requiresVerification ? 1 : 0,
    active: 1,
    updated_by_user_id: null,
    updated_at: '2026-12-24T00:00:00Z',
  }));
}

async function sumRecentEarnDp(db: D1Database, userId: string, sinceIso: string): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS total
       FROM draftwork_points_ledger
       WHERE user_id = ? AND transaction_type = 'earn' AND created_at >= ?`,
    )
    .bind(userId, sinceIso)
    .first<{ total: number }>();
  return Number(row?.total ?? 0);
}

async function findByIdempotencyKey(db: D1Database, idempotencyKey: string): Promise<RawLedgerRow | null> {
  return db
    .prepare(`SELECT * FROM draftwork_points_ledger WHERE idempotency_key = ? LIMIT 1`)
    .bind(idempotencyKey)
    .first<RawLedgerRow>();
}

function validateIdempotencyKey(key: string): boolean {
  return /^[A-Za-z0-9:._\-/]{6,160}$/.test(key);
}

/**
 * Core atomic ledger writer for all DP transactions.
 * Enforces idempotency, sign constraints, and SQL-level nonnegative balance protection.
 */
async function commitLedgerEntry(
  db: D1Database,
  input: {
    userId: string;
    amount: number;
    transactionType: DpTransactionType;
    sourceSystem: DpSourceSystem;
    sourceEventId: string;
    idempotencyKey: string;
    description: string;
    metadata?: Record<string, unknown>;
    reversesEntryId?: string | null;
    actorUserId?: string | null;
    actorService: string;
    allowNegativeBalanceCheck?: boolean;
  },
): Promise<DpMutationResult | DpMutationError> {
  const key = input.idempotencyKey.trim();
  if (!validateIdempotencyKey(key)) {
    return { ok: false, status: 400, code: 'invalid_idempotency_key', error: 'Idempotency key must be 6–160 safe characters.' };
  }
  const amount = Math.trunc(input.amount);
  if (!Number.isInteger(amount) || amount === 0) {
    return { ok: false, status: 400, code: 'invalid_amount', error: 'DP amount must be a non-zero integer.' };
  }
  if ((input.transactionType === 'earn' || input.transactionType === 'refund' || input.transactionType === 'migration') && amount <= 0) {
    return { ok: false, status: 400, code: 'invalid_sign', error: `${input.transactionType} amount must be positive.` };
  }
  if (input.transactionType === 'spend' && amount >= 0) {
    return { ok: false, status: 400, code: 'invalid_sign', error: 'Spend amount must be negative.' };
  }

  // Fast idempotent replay check
  const existing = await findByIdempotencyKey(db, key);
  if (existing) {
    if (existing.user_id !== input.userId) {
      return { ok: false, status: 409, code: 'idempotency_conflict', error: 'Idempotency key already used by another transaction.' };
    }
    const balance = await getUserDpBalance(db, input.userId);
    return { ok: true, replayed: true, entry: mapLedgerRow(existing), balance };
  }

  const id = `dp-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const description = input.description.trim().slice(0, 280) || `${input.transactionType} (${input.sourceSystem})`;
  const metadataJson = JSON.stringify(input.metadata ?? {});
  const needsBalanceGuard = amount < 0 && input.allowNegativeBalanceCheck !== false;

  try {
    const res = needsBalanceGuard
      ? await db
          .prepare(
            `INSERT INTO draftwork_points_ledger (
               id, user_id, amount, transaction_type, source_system, source_event_id,
               idempotency_key, description, metadata_json, reverses_entry_id,
               actor_user_id, actor_service, created_at
             )
             SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
             WHERE (SELECT COALESCE(SUM(amount), 0) FROM draftwork_points_ledger WHERE user_id = ?) + ? >= 0`,
          )
          .bind(
            id,
            input.userId,
            amount,
            input.transactionType,
            input.sourceSystem,
            input.sourceEventId.slice(0, 140),
            key,
            description,
            metadataJson,
            input.reversesEntryId ?? null,
            input.actorUserId ?? null,
            input.actorService.slice(0, 60),
            now,
            input.userId,
            amount,
          )
          .run()
      : await db
          .prepare(
            `INSERT INTO draftwork_points_ledger (
               id, user_id, amount, transaction_type, source_system, source_event_id,
               idempotency_key, description, metadata_json, reverses_entry_id,
               actor_user_id, actor_service, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            id,
            input.userId,
            amount,
            input.transactionType,
            input.sourceSystem,
            input.sourceEventId.slice(0, 140),
            key,
            description,
            metadataJson,
            input.reversesEntryId ?? null,
            input.actorUserId ?? null,
            input.actorService.slice(0, 60),
            now,
          )
          .run();

    if (needsBalanceGuard && Number(res.meta?.changes ?? 0) === 0) {
      const current = await getUserDpBalance(db, input.userId);
      return {
        ok: false,
        status: 409,
        code: 'insufficient_dp',
        error: `Insufficient Draftwork Points. Available: ${current.availableBalance} DP, required: ${Math.abs(amount)} DP.`,
      };
    }
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      const replay = await findByIdempotencyKey(db, key);
      if (replay && replay.user_id === input.userId) {
        const balance = await getUserDpBalance(db, input.userId);
        return { ok: true, replayed: true, entry: mapLedgerRow(replay), balance };
      }
      return { ok: false, status: 409, code: 'duplicate_transaction', error: 'This DP transaction has already been recorded.' };
    }
    throw err;
  }

  const balance = await refreshDpBalanceCache(db, input.userId, id);
  const insertedRow: RawLedgerRow = {
    id,
    user_id: input.userId,
    amount,
    transaction_type: input.transactionType,
    source_system: input.sourceSystem,
    source_event_id: input.sourceEventId.slice(0, 140),
    idempotency_key: key,
    description,
    metadata_json: metadataJson,
    reverses_entry_id: input.reversesEntryId ?? null,
    actor_user_id: input.actorUserId ?? null,
    actor_service: input.actorService.slice(0, 60),
    created_at: now,
  };
  return { ok: true, replayed: false, entry: mapLedgerRow(insertedRow), balance };
}

/**
 * Award Draftwork Points (DP) via a trusted server-side reward policy.
 * Enforces policy active flag, min/max bounds, daily cap, weekly cap, and idempotency.
 */
export async function awardDp(
  db: D1Database,
  input: {
    userId: string;
    policyKey: DpRewardPolicyKey;
    requestedAmount?: number;
    sourceSystem: DpSourceSystem;
    sourceEventId: string;
    idempotencyKey: string;
    description: string;
    metadata?: Record<string, unknown>;
    actorUserId?: string | null;
    actorService: string;
  },
): Promise<DpMutationResult | DpMutationError> {
  const existing = await findByIdempotencyKey(db, input.idempotencyKey.trim());
  if (existing && existing.user_id === input.userId) {
    const balance = await getUserDpBalance(db, input.userId);
    return { ok: true, replayed: true, entry: mapLedgerRow(existing), balance };
  }

  const policies = await loadRewardPolicies(db);
  const dbPolicy = policies.find((p) => p.policy_key === input.policyKey);
  const fallback = getRewardPolicyByKey(input.policyKey);
  if (!dbPolicy && !fallback) {
    return { ok: false, status: 400, code: 'unknown_policy', error: `Unknown reward policy: ${input.policyKey}` };
  }
  if (dbPolicy && !dbPolicy.active) {
    return { ok: false, status: 403, code: 'policy_paused', error: `Reward policy ${input.policyKey} is currently paused.` };
  }

  const minDp = dbPolicy ? Number(dbPolicy.min_dp) : fallback!.minDp;
  const maxDp = dbPolicy ? Number(dbPolicy.max_dp) : fallback!.maxDp;
  const defaultDp = dbPolicy ? Number(dbPolicy.default_dp) : fallback!.defaultDp;
  const dailyCap = dbPolicy ? Number(dbPolicy.daily_cap) : DP_ISSUANCE_LIMITS.dailyEarnCap;
  const weeklyCap = dbPolicy ? Number(dbPolicy.weekly_cap) : DP_ISSUANCE_LIMITS.weeklyEarnCap;

  const amount =
    input.requestedAmount !== undefined
      ? clampRewardToPolicy({ minDp, maxDp }, input.requestedAmount)
      : defaultDp;

  if (amount <= 0) {
    return { ok: false, status: 400, code: 'zero_reward', error: 'Policy resolved to zero DP.' };
  }

  const now = Date.now();
  const dayStart = new Date(now).toISOString().slice(0, 10) + 'T00:00:00.000Z';
  const weekStart = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();

  const [earnedToday, earnedWeek] = await Promise.all([
    sumRecentEarnDp(db, input.userId, dayStart),
    sumRecentEarnDp(db, input.userId, weekStart),
  ]);

  if (earnedToday + amount > dailyCap) {
    await recordFraudSignal(db, {
      userId: input.userId,
      signalType: 'daily_earn_cap_hit',
      severity: 'low',
      sourceSystem: input.sourceSystem,
      detail: `Blocked ${amount} DP (${input.policyKey}); daily earned ${earnedToday}/${dailyCap} DP.`,
    });
    return {
      ok: false,
      status: 429,
      code: 'daily_cap_reached',
      error: `Daily Draftwork Points cap (${dailyCap} DP/day) reached. Remaining today: ${Math.max(0, dailyCap - earnedToday)} DP.`,
    };
  }

  if (earnedWeek + amount > weeklyCap) {
    await recordFraudSignal(db, {
      userId: input.userId,
      signalType: 'weekly_earn_cap_hit',
      severity: 'medium',
      sourceSystem: input.sourceSystem,
      detail: `Blocked ${amount} DP (${input.policyKey}); weekly earned ${earnedWeek}/${weeklyCap} DP.`,
    });
    return {
      ok: false,
      status: 429,
      code: 'weekly_cap_reached',
      error: `Weekly Draftwork Points cap (${weeklyCap} DP/7 days) reached. Remaining this window: ${Math.max(0, weeklyCap - earnedWeek)} DP.`,
    };
  }

  // Flag high-frequency award bursts for review without blocking legitimate work below caps
  const hourAgo = new Date(now - 60 * 60 * 1000).toISOString();
  const burstRow = await db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM draftwork_points_ledger
       WHERE user_id = ? AND transaction_type = 'earn' AND created_at >= ?`,
    )
    .bind(input.userId, hourAgo)
    .first<{ cnt: number }>();
  if (Number(burstRow?.cnt ?? 0) >= DP_ISSUANCE_LIMITS.duplicateBurstThresholdPerHour) {
    await recordFraudSignal(db, {
      userId: input.userId,
      signalType: 'earn_velocity_burst',
      severity: 'medium',
      sourceSystem: input.sourceSystem,
      detail: `${Number(burstRow?.cnt ?? 0) + 1} DP earn entries within 1 hour.`,
    });
  }

  return commitLedgerEntry(db, {
    userId: input.userId,
    amount,
    transactionType: 'earn',
    sourceSystem: input.sourceSystem,
    sourceEventId: input.sourceEventId,
    idempotencyKey: input.idempotencyKey,
    description: input.description,
    metadata: { policyKey: input.policyKey, ...(input.metadata ?? {}) },
    actorUserId: input.actorUserId ?? null,
    actorService: input.actorService,
  });
}

/**
 * Atomically spend DP on an approved non-financial catalog item.
 * Always looks up the price server-side from `dp_spend_catalog`.
 */
export async function spendDpOnCatalogItem(
  db: D1Database,
  input: {
    userId: string;
    itemId: string;
    idempotencyKey: string;
  },
): Promise<(DpMutationResult & { entitlementId?: string }) | DpMutationError> {
  const item = await db
    .prepare(`SELECT * FROM dp_spend_catalog WHERE id = ? AND active = 1 LIMIT 1`)
    .bind(input.itemId)
    .first<{
      id: string;
      category: string;
      title: string;
      cost_dp: number;
      runtime_mode: string;
      consumable: number;
    }>();
  if (!item) {
    return { ok: false, status: 404, code: 'unknown_item', error: 'Spend catalog item not found or inactive.' };
  }
  if (item.runtime_mode === 'requires_external_provider') {
    return {
      ok: false,
      status: 501,
      code: 'provider_unconfigured',
      error: 'This reservation requires an external compute provider before DP can be spent.',
    };
  }

  if (!item.consumable) {
    const owned = await db
      .prepare(
        `SELECT id FROM dp_user_entitlements
         WHERE user_id = ? AND catalog_item_id = ? AND status = 'active' LIMIT 1`,
      )
      .bind(input.userId, item.id)
      .first<{ id: string }>();
    if (owned) {
      return { ok: false, status: 409, code: 'already_owned', error: 'You already own this non-consumable item.' };
    }
  }

  const tx = await commitLedgerEntry(db, {
    userId: input.userId,
    amount: -Number(item.cost_dp),
    transactionType: 'spend',
    sourceSystem: 'marketplace',
    sourceEventId: item.id,
    idempotencyKey: input.idempotencyKey,
    description: `Spent on: ${item.title}`,
    metadata: { catalogItemId: item.id, category: item.category, unitCostDp: Number(item.cost_dp) },
    actorUserId: input.userId,
    actorService: 'wallet_spend',
  });
  if (!tx.ok) return tx;

  if (!tx.replayed) {
    const entitlementId = `dpe-${crypto.randomUUID()}`;
    await db
      .prepare(
        `INSERT INTO dp_user_entitlements (id, user_id, catalog_item_id, ledger_entry_id, status, created_at)
         VALUES (?, ?, ?, ?, 'active', ?)`,
      )
      .bind(entitlementId, input.userId, item.id, tx.entry.id, new Date().toISOString())
      .run();
    return { ...tx, entitlementId };
  }
  return tx;
}

/**
 * Append a compensating reversal or refund entry without deleting or editing history.
 */
export async function reverseDpEntry(
  db: D1Database,
  input: {
    originalEntryId: string;
    actorUserId: string;
    actorRole: string;
    reason: string;
    kind?: 'reversal' | 'refund';
    idempotencyKey?: string;
  },
): Promise<DpMutationResult | DpMutationError> {
  const orig = await db
    .prepare(`SELECT * FROM draftwork_points_ledger WHERE id = ? LIMIT 1`)
    .bind(input.originalEntryId)
    .first<RawLedgerRow>();
  if (!orig) {
    return { ok: false, status: 404, code: 'entry_not_found', error: 'Original DP ledger entry was not found.' };
  }
  const existingRev = await db
    .prepare(`SELECT id FROM draftwork_points_ledger WHERE reverses_entry_id = ? LIMIT 1`)
    .bind(orig.id)
    .first<{ id: string }>();
  if (existingRev) {
    return { ok: false, status: 409, code: 'already_reversed', error: 'This DP ledger entry has already been reversed or refunded.' };
  }

  const kind: 'reversal' | 'refund' = input.kind ?? (orig.transaction_type === 'spend' ? 'refund' : 'reversal');
  const delta = -Number(orig.amount);
  if (kind === 'refund' && delta <= 0) {
    return { ok: false, status: 400, code: 'invalid_refund', error: 'Only spend debits can be refunded.' };
  }

  const key = (input.idempotencyKey ?? `dp-rev:${orig.id}`).trim();
  const tx = await commitLedgerEntry(db, {
    userId: orig.user_id,
    amount: delta,
    transactionType: kind,
    sourceSystem: 'admin',
    sourceEventId: orig.id,
    idempotencyKey: key,
    description: input.reason.trim().slice(0, 240) || `${kind === 'refund' ? 'Refund' : 'Reversal'} of ${orig.id}`,
    metadata: { reversesEntryId: orig.id, originalType: orig.transaction_type },
    reversesEntryId: orig.id,
    actorUserId: input.actorUserId,
    actorService: 'admin_reversal',
  });
  if (!tx.ok) return tx;

  if (!tx.replayed && orig.transaction_type === 'spend') {
    await db
      .prepare(`UPDATE dp_user_entitlements SET status = 'refunded' WHERE ledger_entry_id = ?`)
      .bind(orig.id)
      .run();
  }
  if (!tx.replayed) {
    await logEconomyAudit(db, {
      actorUserId: input.actorUserId,
      actorRole: input.actorRole,
      action: `dp.${kind}`,
      targetType: 'dp_ledger_entry',
      targetId: orig.id,
      detail: { newEntryId: tx.entry.id, userId: orig.user_id, amount: delta, reason: input.reason.slice(0, 160) },
    });
  }
  return tx;
}

/**
 * Audited administrator balance adjustment (bounded to prevent accidental fat-finger mints).
 */
export async function adminAdjustDp(
  db: D1Database,
  input: {
    targetUserId: string;
    amount: number;
    reason: string;
    idempotencyKey: string;
    actorUserId: string;
  },
): Promise<DpMutationResult | DpMutationError> {
  const amt = Math.trunc(input.amount);
  if (!Number.isInteger(amt) || amt === 0 || Math.abs(amt) > DP_ISSUANCE_LIMITS.maxAdminAdjustment) {
    return {
      ok: false,
      status: 400,
      code: 'invalid_adjustment',
      error: `Adjustment must be a non-zero integer within ±${DP_ISSUANCE_LIMITS.maxAdminAdjustment} DP.`,
    };
  }
  if (input.reason.trim().length < 8) {
    return { ok: false, status: 400, code: 'reason_required', error: 'Provide an audit reason (min 8 characters).' };
  }
  const tx = await commitLedgerEntry(db, {
    userId: input.targetUserId,
    amount: amt,
    transactionType: 'admin_adjustment',
    sourceSystem: 'admin',
    sourceEventId: input.actorUserId,
    idempotencyKey: input.idempotencyKey,
    description: input.reason.trim().slice(0, 240),
    metadata: { adminUserId: input.actorUserId },
    actorUserId: input.actorUserId,
    actorService: 'admin_adjustment',
  });
  if (tx.ok && !tx.replayed) {
    await logEconomyAudit(db, {
      actorUserId: input.actorUserId,
      actorRole: 'admin',
      action: 'dp.admin_adjustment',
      targetType: 'user',
      targetId: input.targetUserId,
      detail: { entryId: tx.entry.id, amount: amt, reason: input.reason.trim().slice(0, 160) },
    });
  }
  return tx;
}

/**
 * Safely query a user's read-only legacy balances (DWC, GP, NP) + separate PR total.
 */
export async function getLegacyAndReputationSnapshot(db: D1Database, userId: string): Promise<{
  dwc: { available: number; earned: number; spent: number; present: boolean };
  gp: { total: number; present: boolean };
  np: { total: number; present: boolean };
  reputation: { total: number; present: boolean };
}> {
  const dwc = { available: 0, earned: 0, spent: 0, present: false };
  const gp = { total: 0, present: false };
  const np = { total: 0, present: false };
  const reputation = { total: 0, present: false };

  try {
    const r = await db
      .prepare(
        `SELECT COALESCE(SUM(delta), 0) AS avail,
                COALESCE(SUM(CASE WHEN kind = 'earn' THEN delta ELSE 0 END), 0) AS earned,
                COALESCE(SUM(CASE WHEN kind = 'spend' THEN ABS(delta) ELSE 0 END), 0) AS spent
         FROM credit_ledger_entries WHERE user_id = ?`,
      )
      .bind(userId)
      .first<{ avail: number; earned: number; spent: number }>();
    dwc.available = Number(r?.avail ?? 0);
    dwc.earned = Number(r?.earned ?? 0);
    dwc.spent = Number(r?.spent ?? 0);
    dwc.present = true;
  } catch {
    // Table unavailable
  }

  try {
    const r = await db
      .prepare(`SELECT COALESCE(SUM(delta), 0) AS total FROM gaming_points_ledger WHERE user_id = ?`)
      .bind(userId)
      .first<{ total: number }>();
    gp.total = Number(r?.total ?? 0);
    gp.present = true;
  } catch {
    // Table unavailable
  }

  try {
    const r = await db
      .prepare(`SELECT COALESCE(SUM(delta), 0) AS total FROM nysor_progression_ledger WHERE user_id = ?`)
      .bind(userId)
      .first<{ total: number }>();
    np.total = Number(r?.total ?? 0);
    np.present = true;
  } catch {
    // Table unavailable
  }

  try {
    const r = await db
      .prepare(`SELECT COALESCE(SUM(amount), 0) AS total FROM reputation_ledger WHERE user_id = ?`)
      .bind(userId)
      .first<{ total: number }>();
    reputation.total = Number(r?.total ?? 0);
    reputation.present = true;
  } catch {
    // Table unavailable
  }

  return { dwc, gp, np, reputation };
}

/**
 * Create a READ-ONLY dry-run legacy migration snapshot batch.
 * Never mutates `draftwork_points_ledger` or legacy ledgers.
 */
export async function createLegacyMigrationPreview(
  db: D1Database,
  input: {
    actorUserId: string;
    dwc: { numerator: number; denominator: number };
    gp: { numerator: number; denominator: number };
    np: { numerator: number; denominator: number };
  },
): Promise<{
  batchId: string;
  usersSnapshotted: number;
  totals: {
    dwcBalance: number;
    gpBalance: number;
    npBalance: number;
    projectedDwcDp: number;
    projectedGpDp: number;
    projectedNpDp: number;
    projectedTotalDp: number;
  };
}> {
  const batchId = `dpmig-${crypto.randomUUID()}`;
  const now = new Date().toISOString();

  const dwcRows = await db
    .prepare(
      `SELECT user_id,
              COALESCE(SUM(delta), 0) AS bal,
              COALESCE(SUM(CASE WHEN kind = 'earn' THEN delta ELSE 0 END), 0) AS earned,
              COALESCE(SUM(CASE WHEN kind = 'spend' THEN ABS(delta) ELSE 0 END), 0) AS spent
       FROM credit_ledger_entries GROUP BY user_id`,
    )
    .all<{ user_id: string; bal: number; earned: number; spent: number }>()
    .catch(() => ({ results: [] }));

  const gpRows = await db
    .prepare(`SELECT user_id, COALESCE(SUM(delta), 0) AS bal FROM gaming_points_ledger GROUP BY user_id`)
    .all<{ user_id: string; bal: number }>()
    .catch(() => ({ results: [] }));

  const npRows = await db
    .prepare(`SELECT user_id, COALESCE(SUM(delta), 0) AS bal FROM nysor_progression_ledger GROUP BY user_id`)
    .all<{ user_id: string; bal: number }>()
    .catch(() => ({ results: [] }));

  const userIds = new Set<string>();
  let dwcBalance = 0;
  let gpBalance = 0;
  let npBalance = 0;
  let projectedDwcDp = 0;
  let projectedGpDp = 0;
  let projectedNpDp = 0;

  const snapInserts: Array<{
    userId: string;
    currency: 'DWC' | 'GP' | 'NP';
    bal: number;
    earned: number;
    spent: number;
    converted: number;
  }> = [];

  for (const r of dwcRows.results ?? []) {
    const bal = Math.max(0, Number(r.bal ?? 0));
    const converted = computeConversionRateAmount(bal, input.dwc.numerator, input.dwc.denominator);
    userIds.add(r.user_id);
    dwcBalance += bal;
    projectedDwcDp += converted;
    snapInserts.push({ userId: r.user_id, currency: 'DWC', bal, earned: Number(r.earned ?? 0), spent: Number(r.spent ?? 0), converted });
  }
  for (const r of gpRows.results ?? []) {
    const bal = Math.max(0, Number(r.bal ?? 0));
    const converted = computeConversionRateAmount(bal, input.gp.numerator, input.gp.denominator);
    userIds.add(r.user_id);
    gpBalance += bal;
    projectedGpDp += converted;
    snapInserts.push({ userId: r.user_id, currency: 'GP', bal, earned: bal, spent: 0, converted });
  }
  for (const r of npRows.results ?? []) {
    const bal = Math.max(0, Number(r.bal ?? 0));
    const converted = computeConversionRateAmount(bal, input.np.numerator, input.np.denominator);
    userIds.add(r.user_id);
    npBalance += bal;
    projectedNpDp += converted;
    snapInserts.push({ userId: r.user_id, currency: 'NP', bal, earned: bal, spent: 0, converted });
  }

  const projectedTotalDp = projectedDwcDp + projectedGpDp + projectedNpDp;

  await db
    .prepare(
      `INSERT INTO dp_legacy_migration_batches (
         id, mode, status, dwc_rate_num, dwc_rate_den, gp_rate_num, gp_rate_den, np_rate_num, np_rate_den,
         users_snapshotted, total_dp_projected, total_dp_migrated, approved_by_user_id, approval_note, created_at
       ) VALUES (?, 'dry_run', 'verified', ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'Read-only dry-run preview', ?)`,
    )
    .bind(
      batchId,
      input.dwc.numerator,
      input.dwc.denominator,
      input.gp.numerator,
      input.gp.denominator,
      input.np.numerator,
      input.np.denominator,
      userIds.size,
      projectedTotalDp,
      input.actorUserId,
      now,
    )
    .run();

  for (const s of snapInserts) {
    await db
      .prepare(
        `INSERT INTO dp_legacy_migration_snapshots (
           id, batch_id, user_id, source_currency, original_balance, original_earned, original_spent,
           converted_dp, migration_entry_id, reconciled, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?)`,
      )
      .bind(`dpsnap-${crypto.randomUUID()}`, batchId, s.userId, s.currency, s.bal, s.earned, s.spent, s.converted, now)
      .run();
  }

  await logEconomyAudit(db, {
    actorUserId: input.actorUserId,
    actorRole: 'admin',
    action: 'dp.migration.preview',
    targetType: 'dp_migration_batch',
    targetId: batchId,
    detail: { users: userIds.size, projectedTotalDp },
  });

  return {
    batchId,
    usersSnapshotted: userIds.size,
    totals: { dwcBalance, gpBalance, npBalance, projectedDwcDp, projectedGpDp, projectedNpDp, projectedTotalDp },
  };
}

/**
 * Execute an approved legacy migration batch into `draftwork_points_ledger`.
 * Strictly gated by exact approval phrase and idempotent per-user/per-currency keys.
 */
export async function executeLegacyMigrationBatch(
  db: D1Database,
  input: {
    batchId: string;
    approvalPhrase: string;
    approvalNote: string;
    actorUserId: string;
  },
): Promise<
  | { ok: true; batchId: string; migratedEntries: number; replayedEntries: number; totalDpMigrated: number }
  | DpMutationError
> {
  if (input.approvalPhrase !== DP_MIGRATION_APPROVAL_PHRASE) {
    return {
      ok: false,
      status: 403,
      code: 'approval_required',
      error: `Explicit approval phrase required (${DP_MIGRATION_APPROVAL_PHRASE}).`,
    };
  }
  const batch = await db
    .prepare(`SELECT * FROM dp_legacy_migration_batches WHERE id = ? LIMIT 1`)
    .bind(input.batchId)
    .first<{ id: string; mode: string; status: string }>();
  if (!batch) {
    return { ok: false, status: 404, code: 'batch_not_found', error: 'Migration preview batch not found.' };
  }
  if (batch.status === 'executed') {
    return { ok: false, status: 409, code: 'already_executed', error: 'This migration batch has already been executed.' };
  }

  const snaps = await db
    .prepare(
      `SELECT id, user_id, source_currency, original_balance, converted_dp
       FROM dp_legacy_migration_snapshots WHERE batch_id = ?`,
    )
    .bind(batch.id)
    .all<{ id: string; user_id: string; source_currency: 'DWC' | 'GP' | 'NP'; original_balance: number; converted_dp: number }>();

  let migratedEntries = 0;
  let replayedEntries = 0;
  let totalDpMigrated = 0;

  for (const snap of snaps.results ?? []) {
    if (Number(snap.converted_dp) <= 0) {
      await db.prepare(`UPDATE dp_legacy_migration_snapshots SET reconciled = 1 WHERE id = ?`).bind(snap.id).run();
      continue;
    }
    // Global deterministic idempotency key per user + currency so even a second batch cannot double-convert!
    const key = `legacy-mig-v1:${snap.user_id}:${snap.source_currency}`;
    const res = await commitLedgerEntry(db, {
      userId: snap.user_id,
      amount: Number(snap.converted_dp),
      transactionType: 'migration',
      sourceSystem: 'legacy_migration',
      sourceEventId: batch.id,
      idempotencyKey: key,
      description: `Legacy ${snap.source_currency} conversion (${snap.original_balance} ${snap.source_currency} → ${snap.converted_dp} DP)`,
      metadata: {
        batchId: batch.id,
        sourceCurrency: snap.source_currency,
        originalBalance: Number(snap.original_balance),
      },
      actorUserId: input.actorUserId,
      actorService: 'legacy_migration',
    });
    if (!res.ok) return res;
    if (res.replayed) replayedEntries += 1;
    else {
      migratedEntries += 1;
      totalDpMigrated += Number(snap.converted_dp);
    }
    await db
      .prepare(`UPDATE dp_legacy_migration_snapshots SET migration_entry_id = ?, reconciled = 1 WHERE id = ?`)
      .bind(res.entry.id, snap.id)
      .run();
  }

  const now = new Date().toISOString();
  await db
    .prepare(
      `UPDATE dp_legacy_migration_batches
       SET mode = 'live', status = 'executed', total_dp_migrated = ?,
           approved_by_user_id = ?, approval_note = ?, executed_at = ?
       WHERE id = ?`,
    )
    .bind(totalDpMigrated, input.actorUserId, input.approvalNote.slice(0, 240), now, batch.id)
    .run();

  await logEconomyAudit(db, {
    actorUserId: input.actorUserId,
    actorRole: 'admin',
    action: 'dp.migration.execute',
    targetType: 'dp_migration_batch',
    targetId: batch.id,
    detail: { migratedEntries, replayedEntries, totalDpMigrated },
  });

  return { ok: true, batchId: batch.id, migratedEntries, replayedEntries, totalDpMigrated };
}

/**
 * Non-fatal additive DP hook for event integrations (Gaming, Nysor, Challenges, Contributions).
 * Keeps existing systems working even when migration 0022 has not yet been applied remotely.
 */
export async function tryAwardDpNonFatal(
  db: D1Database,
  input: Parameters<typeof awardDp>[1],
): Promise<{ awarded: boolean; amount: number; replayed?: boolean; note?: string }> {
  try {
    const res = await awardDp(db, input);
    if (!res.ok) return { awarded: false, amount: 0, note: res.error };
    return { awarded: !res.replayed, amount: res.entry.amount, replayed: res.replayed };
  } catch (err) {
    if (isMissingSchemaError(err)) {
      return { awarded: false, amount: 0, note: 'migration_0022_pending' };
    }
    return { awarded: false, amount: 0, note: 'dp_hook_deferred' };
  }
}
