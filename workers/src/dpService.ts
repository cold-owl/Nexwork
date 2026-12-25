/**
 * Centralized Draftwork Points (DP) Ledger Service — Single Source of Truth.
 *
 * All earning, spending, refunds, reversals, and administrative adjustments
 * for Draftwork Points MUST flow through this service.
 *
 * Hardening & security invariants:
 * - Append-only ledger (`draftwork_points_ledger`) enforced by DB triggers.
 * - Retired `migration` / `legacy_migration` inserts blocked in code and DB triggers.
 * - Deterministic SHA-256 `request_fingerprint` binds every `idempotency_key` to its
 *   exact payload; mismatched replays are rejected with HTTP 409.
 * - Atomic SQL daily (150 DP) and rolling 7-day (600 DP) earn cap checks eliminate
 *   read-then-write concurrency races.
 * - Atomic `db.batch()` commits ledger debit + entitlement insert + balance cache
 *   together for spends, and reversal insert + entitlement refund + balance cache
 *   together for refunds/reversals.
 * - Partial unique indexes enforce DB-level uniqueness for reversals and active
 *   non-consumable entitlements.
 * - Durable retryable `dp_reward_events` outbox replaces lossy DP hooks.
 * - Paginated reconciliation covers all ledger and balance-cache users and flags
 *   missing cache rows explicitly.
 */

import {
  DP_ISSUANCE_LIMITS,
  DP_REWARD_POLICY,
  DP_SOURCE_SYSTEMS,
  DP_TRANSACTION_TYPES,
  DRAFTWORK_COMMERCE_CONFIG,
  DRAFTWORK_COMMERCE_STREAMS,
  canonicalizeDpRequestPayload,
  clampRewardToPolicy,
  foldDpLedger,
  getRewardPolicyByKey,
  type DpBalanceSummary,
  type DpFingerprintInput,
  type DpLedgerEntry,
  type DpRewardPolicyKey,
  type DpSourceSystem,
  type DpTransactionType,
} from '../../src/lib/unifiedEconomy.ts';
import type { D1Database, D1PreparedStatement } from './types.ts';
import { isMissingSchemaError, isUniqueConstraintError } from './d1Compat.ts';

interface RawLedgerRow {
  id: string;
  user_id: string;
  amount: number;
  transaction_type: DpTransactionType;
  source_system: DpSourceSystem;
  source_event_id: string;
  idempotency_key: string;
  request_fingerprint?: string | null;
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

export interface DpRewardEventRow {
  id: string;
  user_id: string;
  policy_key: string;
  source_system: DpSourceSystem;
  source_event_id: string;
  requested_dp: number;
  idempotency_key: string;
  request_fingerprint: string;
  description: string;
  metadata_json: string;
  actor_user_id: string | null;
  actor_service: string;
  status: 'pending' | 'issued' | 'cap_blocked' | 'failed' | 'cancelled';
  attempts: number;
  max_attempts: number;
  last_error_code: string | null;
  last_error: string | null;
  next_retry_at: string | null;
  issued_entry_id: string | null;
  acceptance_action_id?: string | null;
  created_at: string;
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

const OUTBOX_DEFAULT_MAX_ATTEMPTS = 5;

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

export async function computeDpRequestFingerprint(input: DpFingerprintInput): Promise<string> {
  const canonical = canonicalizeDpRequestPayload(input);
  const bytes = new TextEncoder().encode(canonical);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function buildBalanceCacheSyncStatement(db: D1Database, userId: string, anchorEntryId: string, now: string): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO draftwork_points_balances (
         user_id, available_balance, lifetime_earned, lifetime_spent, lifetime_refunded,
         lifetime_migrated, lifetime_adjusted, lifetime_reversed, last_entry_id, updated_at
       )
       SELECT
         ?,
         COALESCE((SELECT SUM(amount) FROM draftwork_points_ledger WHERE user_id = ?), 0),
         COALESCE((SELECT SUM(amount) FROM draftwork_points_ledger WHERE user_id = ? AND transaction_type = 'earn'), 0),
         COALESCE((SELECT SUM(ABS(amount)) FROM draftwork_points_ledger WHERE user_id = ? AND transaction_type = 'spend'), 0),
         COALESCE((SELECT SUM(amount) FROM draftwork_points_ledger WHERE user_id = ? AND transaction_type = 'refund'), 0),
         0,
         COALESCE((SELECT SUM(amount) FROM draftwork_points_ledger WHERE user_id = ? AND transaction_type = 'admin_adjustment'), 0),
         COALESCE((SELECT SUM(amount) FROM draftwork_points_ledger WHERE user_id = ? AND transaction_type = 'reversal'), 0),
         ?,
         ?
       WHERE EXISTS (SELECT 1 FROM draftwork_points_ledger WHERE id = ?)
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
    .bind(userId, userId, userId, userId, userId, userId, userId, anchorEntryId, now, anchorEntryId);
}

function replayMatchesExpected(existing: RawLedgerRow, expected: DpFingerprintInput, expectedFingerprint: string): boolean {
  if (existing.user_id !== expected.userId) return false;
  if (existing.transaction_type !== expected.transactionType) return false;
  if (Number(existing.amount) !== Math.trunc(expected.amount)) return false;
  if (existing.source_system !== expected.sourceSystem) return false;
  if (existing.source_event_id !== String(expected.sourceEventId).slice(0, 140)) return false;
  if ((existing.reverses_entry_id ?? null) !== (expected.reversesEntryId ?? null)) return false;
  const storedFp = String(existing.request_fingerprint ?? '').trim();
  if (storedFp.length > 0) {
    return storedFp === expectedFingerprint;
  }
  const existingMeta = safeParseObject(existing.metadata_json);
  const expectedMeta = expected.metadata ?? {};
  if (
    expected.catalogItemId !== undefined &&
    existingMeta.catalogItemId !== expected.catalogItemId
  ) {
    return false;
  }
  return JSON.stringify(sortSimpleObject(existingMeta)) === JSON.stringify(sortSimpleObject(expectedMeta));
}

function sortSimpleObject(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    if (obj[key] !== undefined) out[key] = obj[key];
  }
  return out;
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
  if (opts?.type && (DP_TRANSACTION_TYPES as readonly string[]).includes(opts.type)) {
    clauses.push('transaction_type = ?');
    params.push(opts.type);
  }
  if (opts?.source && (DP_SOURCE_SYSTEMS as readonly string[]).includes(opts.source)) {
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

  if (summary.availableBalance >= 0 && entries.length > 0) {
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
        0,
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
  missingCacheRow: boolean;
  drift: number;
  inSync: boolean;
}> {
  const [ledger, cacheRow] = await Promise.all([
    getUserDpBalance(db, userId),
    db.prepare(`SELECT * FROM draftwork_points_balances WHERE user_id = ?`).bind(userId).first<RawBalanceRow>(),
  ]);
  const cachedBalance = cacheRow ? Number(cacheRow.available_balance) : null;
  const missingCacheRow = ledger.entryCount > 0 && cachedBalance === null;
  const drift = cachedBalance === null ? ledger.availableBalance : ledger.availableBalance - cachedBalance;
  const inSync =
    ledger.invariantOk &&
    !missingCacheRow &&
    (cachedBalance === null ? ledger.entryCount === 0 : drift === 0);
  return { userId, ledger, cachedBalance, missingCacheRow, drift, inSync };
}

export async function reconcileAllDpBalances(
  db: D1Database,
  opts?: { afterUserId?: string; limit?: number },
): Promise<{
  totalEligibleUsers: number;
  checkedUsers: number;
  driftCount: number;
  missingCacheCount: number;
  pageAllInSync: boolean;
  allInSync: boolean | null;
  hasMore: boolean;
  nextCursor: string | null;
  reports: Array<{
    userId: string;
    ledgerBalance: number;
    cachedBalance: number | null;
    missingCacheRow: boolean;
    drift: number;
    inSync: boolean;
    invariantOk: boolean;
    violations: string[];
  }>;
}> {
  const afterUserId = (opts?.afterUserId ?? '').trim();
  const limit = Math.max(1, Math.min(200, Math.trunc(opts?.limit ?? 100)));

  const totalRow = await db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM (
         SELECT user_id FROM draftwork_points_ledger
         UNION
         SELECT user_id FROM draftwork_points_balances
       )`,
    )
    .first<{ cnt: number }>();
  const totalEligibleUsers = Number(totalRow?.cnt ?? 0);

  const usersRes = await db
    .prepare(
      `SELECT user_id FROM (
         SELECT user_id FROM draftwork_points_ledger
         UNION
         SELECT user_id FROM draftwork_points_balances
       )
       WHERE (? = '' OR user_id > ?)
       ORDER BY user_id ASC
       LIMIT ?`,
    )
    .bind(afterUserId, afterUserId, limit + 1)
    .all<{ user_id: string }>();

  const rawUsers = usersRes.results ?? [];
  const hasMore = rawUsers.length > limit;
  const pageUsers = hasMore ? rawUsers.slice(0, limit) : rawUsers;
  const nextCursor = hasMore ? pageUsers[pageUsers.length - 1]?.user_id ?? null : null;

  const reports = [];
  let driftCount = 0;
  let missingCacheCount = 0;
  for (const u of pageUsers) {
    const rec = await reconcileUserDpBalance(db, u.user_id);
    if (!rec.inSync) driftCount += 1;
    if (rec.missingCacheRow) missingCacheCount += 1;
    reports.push({
      userId: u.user_id,
      ledgerBalance: rec.ledger.availableBalance,
      cachedBalance: rec.cachedBalance,
      missingCacheRow: rec.missingCacheRow,
      drift: rec.drift,
      inSync: rec.inSync,
      invariantOk: rec.ledger.invariantOk,
      violations: rec.ledger.violations,
    });
  }

  const pageAllInSync = driftCount === 0;
  const fullCoverage = afterUserId === '' && !hasMore && reports.length === totalEligibleUsers;
  return {
    totalEligibleUsers,
    checkedUsers: reports.length,
    driftCount,
    missingCacheCount,
    pageAllInSync,
    allInSync: fullCoverage ? pageAllInSync : null,
    hasMore,
    nextCursor,
    reports,
  };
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

function rejectUnsupportedTypeOrSource(transactionType: string, sourceSystem: string): DpMutationError | null {
  if (!(DP_TRANSACTION_TYPES as readonly string[]).includes(transactionType)) {
    return {
      ok: false,
      status: 400,
      code: 'unsupported_transaction_type',
      error: `Unsupported DP transaction type: ${transactionType}.`,
    };
  }
  if (!(DP_SOURCE_SYSTEMS as readonly string[]).includes(sourceSystem)) {
    return {
      ok: false,
      status: 400,
      code: 'unsupported_source_system',
      error: `Unsupported DP source system: ${sourceSystem}.`,
    };
  }
  return null;
}

/**
 * Core atomic ledger writer for all DP transactions.
 * Enforces fingerprint-bound idempotency, sign constraints, atomic balance guard,
 * optional atomic daily/weekly earn cap guards, and atomic balance cache sync.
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
    catalogItemId?: string | null;
    actorUserId?: string | null;
    actorService: string;
    allowNegativeBalanceCheck?: boolean;
    earnCaps?: {
      dailyCap: number;
      weeklyCap: number;
      dayStartIso: string;
      weekStartIso: string;
    };
  },
): Promise<DpMutationResult | DpMutationError> {
  const unsupported = rejectUnsupportedTypeOrSource(input.transactionType, input.sourceSystem);
  if (unsupported) return unsupported;

  const key = input.idempotencyKey.trim();
  if (!validateIdempotencyKey(key)) {
    return { ok: false, status: 400, code: 'invalid_idempotency_key', error: 'Idempotency key must be 6–160 safe characters.' };
  }
  const amount = Math.trunc(input.amount);
  if (!Number.isInteger(amount) || amount === 0) {
    return { ok: false, status: 400, code: 'invalid_amount', error: 'DP amount must be a non-zero integer.' };
  }
  if ((input.transactionType === 'earn' || input.transactionType === 'refund') && amount <= 0) {
    return { ok: false, status: 400, code: 'invalid_sign', error: `${input.transactionType} amount must be positive.` };
  }
  if (input.transactionType === 'spend' && amount >= 0) {
    return { ok: false, status: 400, code: 'invalid_sign', error: 'Spend amount must be negative.' };
  }
  if (input.transactionType === 'reversal' && !input.reversesEntryId) {
    return { ok: false, status: 400, code: 'missing_reversal_target', error: 'Reversal entry must reference reversesEntryId.' };
  }

  const fpInput: DpFingerprintInput = {
    userId: input.userId,
    transactionType: input.transactionType,
    amount,
    sourceSystem: input.sourceSystem,
    sourceEventId: input.sourceEventId,
    reversesEntryId: input.reversesEntryId ?? null,
    catalogItemId: input.catalogItemId ?? null,
    metadata: input.metadata ?? {},
  };
  const fingerprint = await computeDpRequestFingerprint(fpInput);

  // Fast idempotent replay check with full payload fingerprint verification
  const existing = await findByIdempotencyKey(db, key);
  if (existing) {
    if (!replayMatchesExpected(existing, fpInput, fingerprint)) {
      return {
        ok: false,
        status: 409,
        code: 'idempotency_payload_mismatch',
        error: 'Idempotency key was already used with a different transaction payload.',
      };
    }
    const balance = await getUserDpBalance(db, input.userId);
    return { ok: true, replayed: true, entry: mapLedgerRow(existing), balance };
  }

  const id = `dp-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const description = input.description.trim().slice(0, 280) || `${input.transactionType} (${input.sourceSystem})`;
  const metadataJson = JSON.stringify(input.metadata ?? {});
  const needsBalanceGuard = amount < 0 && input.allowNegativeBalanceCheck !== false;

  const whereClauses: string[] = [];
  const whereParams: unknown[] = [];

  if (needsBalanceGuard) {
    whereClauses.push(`(SELECT COALESCE(SUM(amount), 0) FROM draftwork_points_ledger WHERE user_id = ?) + ? >= 0`);
    whereParams.push(input.userId, amount);
  }
  if (input.earnCaps) {
    whereClauses.push(
      `(SELECT COALESCE(SUM(amount), 0) FROM draftwork_points_ledger WHERE user_id = ? AND transaction_type = 'earn' AND created_at >= ?) + ? <= ?`,
    );
    whereParams.push(input.userId, input.earnCaps.dayStartIso, amount, input.earnCaps.dailyCap);
    whereClauses.push(
      `(SELECT COALESCE(SUM(amount), 0) FROM draftwork_points_ledger WHERE user_id = ? AND transaction_type = 'earn' AND created_at >= ?) + ? <= ?`,
    );
    whereParams.push(input.userId, input.earnCaps.weekStartIso, amount, input.earnCaps.weeklyCap);
  }

  const insertStmt =
    whereClauses.length > 0
      ? db
          .prepare(
            `INSERT INTO draftwork_points_ledger (
               id, user_id, amount, transaction_type, source_system, source_event_id,
               idempotency_key, request_fingerprint, description, metadata_json, reverses_entry_id,
               actor_user_id, actor_service, created_at
             )
             SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
             WHERE ${whereClauses.join(' AND ')}`,
          )
          .bind(
            id,
            input.userId,
            amount,
            input.transactionType,
            input.sourceSystem,
            input.sourceEventId.slice(0, 140),
            key,
            fingerprint,
            description,
            metadataJson,
            input.reversesEntryId ?? null,
            input.actorUserId ?? null,
            input.actorService.slice(0, 60),
            now,
            ...whereParams,
          )
      : db
          .prepare(
            `INSERT INTO draftwork_points_ledger (
               id, user_id, amount, transaction_type, source_system, source_event_id,
               idempotency_key, request_fingerprint, description, metadata_json, reverses_entry_id,
               actor_user_id, actor_service, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            id,
            input.userId,
            amount,
            input.transactionType,
            input.sourceSystem,
            input.sourceEventId.slice(0, 140),
            key,
            fingerprint,
            description,
            metadataJson,
            input.reversesEntryId ?? null,
            input.actorUserId ?? null,
            input.actorService.slice(0, 60),
            now,
          );

  try {
    const batchResults = await db.batch([
      insertStmt,
      buildBalanceCacheSyncStatement(db, input.userId, id, now),
    ]);
    const changes = Number(batchResults[0]?.meta?.changes ?? 0);

    if (changes === 0) {
      if (input.earnCaps) {
        const [earnedToday, earnedWeek] = await Promise.all([
          sumRecentEarnDp(db, input.userId, input.earnCaps.dayStartIso),
          sumRecentEarnDp(db, input.userId, input.earnCaps.weekStartIso),
        ]);
        if (earnedToday + amount > input.earnCaps.dailyCap) {
          return {
            ok: false,
            status: 429,
            code: 'daily_cap_reached',
            error: `Daily Draftwork Points cap (${input.earnCaps.dailyCap} DP/day) reached. Remaining today: ${Math.max(0, input.earnCaps.dailyCap - earnedToday)} DP.`,
          };
        }
        return {
          ok: false,
          status: 429,
          code: 'weekly_cap_reached',
          error: `Weekly Draftwork Points cap (${input.earnCaps.weeklyCap} DP/7 days) reached. Remaining this window: ${Math.max(0, input.earnCaps.weeklyCap - earnedWeek)} DP.`,
        };
      }
      if (needsBalanceGuard) {
        const current = await getUserDpBalance(db, input.userId);
        return {
          ok: false,
          status: 409,
          code: 'insufficient_dp',
          error: `Insufficient Draftwork Points. Available: ${current.availableBalance} DP, required: ${Math.abs(amount)} DP.`,
        };
      }
    }
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      const replay = await findByIdempotencyKey(db, key);
      if (replay) {
        if (!replayMatchesExpected(replay, fpInput, fingerprint)) {
          return {
            ok: false,
            status: 409,
            code: 'idempotency_payload_mismatch',
            error: 'Idempotency key was already used with a different transaction payload.',
          };
        }
        const balance = await getUserDpBalance(db, input.userId);
        return { ok: true, replayed: true, entry: mapLedgerRow(replay), balance };
      }
      if (input.reversesEntryId) {
        return {
          ok: false,
          status: 409,
          code: 'already_reversed',
          error: 'This DP ledger entry has already been reversed or refunded.',
        };
      }
      return { ok: false, status: 409, code: 'duplicate_transaction', error: 'This DP transaction has already been recorded.' };
    }
    throw err;
  }

  const balance = await getUserDpBalance(db, input.userId);
  const insertedRow: RawLedgerRow = {
    id,
    user_id: input.userId,
    amount,
    transaction_type: input.transactionType,
    source_system: input.sourceSystem,
    source_event_id: input.sourceEventId.slice(0, 140),
    idempotency_key: key,
    request_fingerprint: fingerprint,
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
 * Enforces policy active flag, min/max bounds, atomic SQL daily/weekly caps,
 * velocity burst signals, and fingerprint-bound idempotency.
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
  const unsupported = rejectUnsupportedTypeOrSource('earn', input.sourceSystem);
  if (unsupported) return unsupported;

  const policies = await loadRewardPolicies(db);
  const dbPolicy = policies.find((p) => p.policy_key === input.policyKey);
  const fallback = getRewardPolicyByKey(input.policyKey);
  if (!dbPolicy && !fallback) {
    return { ok: false, status: 400, code: 'unknown_policy', error: `Unknown reward policy: ${input.policyKey}` };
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

  const metadata = { policyKey: input.policyKey, ...(input.metadata ?? {}) };
  const fpInput: DpFingerprintInput = {
    userId: input.userId,
    transactionType: 'earn',
    amount,
    sourceSystem: input.sourceSystem,
    sourceEventId: input.sourceEventId,
    reversesEntryId: null,
    catalogItemId: null,
    metadata,
  };
  const fingerprint = await computeDpRequestFingerprint(fpInput);

  // Check replay BEFORE policy-paused check so genuine past awards remain safely idempotent,
  // while mismatched replays are always rejected with 409.
  const existing = await findByIdempotencyKey(db, input.idempotencyKey.trim());
  if (existing) {
    if (!replayMatchesExpected(existing, fpInput, fingerprint)) {
      return {
        ok: false,
        status: 409,
        code: 'idempotency_payload_mismatch',
        error: 'Idempotency key was already used with a different reward payload.',
      };
    }
    const balance = await getUserDpBalance(db, input.userId);
    return { ok: true, replayed: true, entry: mapLedgerRow(existing), balance };
  }

  if (dbPolicy && !dbPolicy.active) {
    return { ok: false, status: 403, code: 'policy_paused', error: `Reward policy ${input.policyKey} is currently paused.` };
  }

  const now = Date.now();
  const dayStartIso = new Date(now).toISOString().slice(0, 10) + 'T00:00:00.000Z';
  const weekStartIso = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();

  const res = await commitLedgerEntry(db, {
    userId: input.userId,
    amount,
    transactionType: 'earn',
    sourceSystem: input.sourceSystem,
    sourceEventId: input.sourceEventId,
    idempotencyKey: input.idempotencyKey,
    description: input.description,
    metadata,
    actorUserId: input.actorUserId ?? null,
    actorService: input.actorService,
    earnCaps: { dailyCap, weeklyCap, dayStartIso, weekStartIso },
  });

  if (!res.ok) {
    if (res.code === 'daily_cap_reached') {
      await recordFraudSignal(db, {
        userId: input.userId,
        signalType: 'daily_earn_cap_hit',
        severity: 'low',
        sourceSystem: input.sourceSystem,
        detail: `Blocked ${amount} DP (${input.policyKey}): ${res.error}`,
      });
    } else if (res.code === 'weekly_cap_reached') {
      await recordFraudSignal(db, {
        userId: input.userId,
        signalType: 'weekly_earn_cap_hit',
        severity: 'medium',
        sourceSystem: input.sourceSystem,
        detail: `Blocked ${amount} DP (${input.policyKey}): ${res.error}`,
      });
    }
    return res;
  }

  if (!res.replayed) {
    // Flag high-frequency award bursts for review without blocking legitimate work below caps
    const hourAgo = new Date(now - 60 * 60 * 1000).toISOString();
    const burstRow = await db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM draftwork_points_ledger
         WHERE user_id = ? AND transaction_type = 'earn' AND created_at >= ?`,
      )
      .bind(input.userId, hourAgo)
      .first<{ cnt: number }>();
    if (Number(burstRow?.cnt ?? 0) > DP_ISSUANCE_LIMITS.duplicateBurstThresholdPerHour) {
      await recordFraudSignal(db, {
        userId: input.userId,
        signalType: 'earn_velocity_burst',
        severity: 'medium',
        sourceSystem: input.sourceSystem,
        detail: `${Number(burstRow?.cnt ?? 0)} DP earn entries within 1 hour.`,
      });
    }
  }

  return res;
}

/**
 * Atomically spend DP on an approved non-financial catalog item.
 * Commits ledger debit, entitlement creation, and balance cache update in a single
 * D1 batch transaction. Always looks up price server-side from `dp_spend_catalog`.
 */
export async function spendDpOnCatalogItem(
  db: D1Database,
  input: {
    userId: string;
    itemId: string;
    idempotencyKey: string;
  },
): Promise<(DpMutationResult & { entitlementId?: string | null }) | DpMutationError> {
  const key = input.idempotencyKey.trim();
  if (!validateIdempotencyKey(key)) {
    return { ok: false, status: 400, code: 'invalid_idempotency_key', error: 'Idempotency key must be 6–160 safe characters.' };
  }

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

  const amount = -Number(item.cost_dp);
  const metadata = { catalogItemId: item.id, category: item.category, unitCostDp: Number(item.cost_dp) };
  const fpInput: DpFingerprintInput = {
    userId: input.userId,
    transactionType: 'spend',
    amount,
    sourceSystem: 'marketplace',
    sourceEventId: item.id,
    reversesEntryId: null,
    catalogItemId: item.id,
    metadata,
  };
  const fingerprint = await computeDpRequestFingerprint(fpInput);

  // Check idempotent replay first with strict payload fingerprint comparison
  const existing = await findByIdempotencyKey(db, key);
  if (existing) {
    if (!replayMatchesExpected(existing, fpInput, fingerprint)) {
      return {
        ok: false,
        status: 409,
        code: 'idempotency_payload_mismatch',
        error: 'Idempotency key was already used with a different purchase payload.',
      };
    }
    const [balance, entRow] = await Promise.all([
      getUserDpBalance(db, input.userId),
      db.prepare(`SELECT id FROM dp_user_entitlements WHERE ledger_entry_id = ? LIMIT 1`).bind(existing.id).first<{ id: string }>(),
    ]);
    return { ok: true, replayed: true, entry: mapLedgerRow(existing), balance, entitlementId: entRow?.id ?? null };
  }

  const ledgerId = `dp-${crypto.randomUUID()}`;
  const entitlementId = `dpe-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const description = `Spent on: ${item.title}`.slice(0, 280);
  const metadataJson = JSON.stringify(metadata);
  const isConsumable = item.consumable ? 1 : 0;

  try {
    const results = await db.batch([
      db
        .prepare(
          `INSERT INTO draftwork_points_ledger (
             id, user_id, amount, transaction_type, source_system, source_event_id,
             idempotency_key, request_fingerprint, description, metadata_json, reverses_entry_id,
             actor_user_id, actor_service, created_at
           )
           SELECT ?, ?, ?, 'spend', 'marketplace', ?, ?, ?, ?, ?, NULL, ?, 'wallet_spend', ?
           WHERE (SELECT COALESCE(SUM(amount), 0) FROM draftwork_points_ledger WHERE user_id = ?) + ? >= 0
             AND (? = 1 OR NOT EXISTS (
               SELECT 1 FROM dp_user_entitlements
               WHERE user_id = ? AND catalog_item_id = ? AND status = 'active' AND consumable = 0
             ))`,
        )
        .bind(
          ledgerId,
          input.userId,
          amount,
          item.id,
          key,
          fingerprint,
          description,
          metadataJson,
          input.userId,
          now,
          input.userId,
          amount,
          isConsumable,
          input.userId,
          item.id,
        ),
      db
        .prepare(
          `INSERT INTO dp_user_entitlements (
             id, user_id, catalog_item_id, ledger_entry_id, status, consumable, created_at
           )
           SELECT ?, ?, ?, ?, 'active', ?, ?
           WHERE EXISTS (SELECT 1 FROM draftwork_points_ledger WHERE id = ?)`,
        )
        .bind(entitlementId, input.userId, item.id, ledgerId, isConsumable, now, ledgerId),
      buildBalanceCacheSyncStatement(db, input.userId, ledgerId, now),
    ]);

    const debitChanges = Number(results[0]?.meta?.changes ?? 0);
    if (debitChanges === 0) {
      if (!isConsumable) {
        const owned = await db
          .prepare(
            `SELECT id FROM dp_user_entitlements
             WHERE user_id = ? AND catalog_item_id = ? AND status = 'active' AND consumable = 0 LIMIT 1`,
          )
          .bind(input.userId, item.id)
          .first<{ id: string }>();
        if (owned) {
          return { ok: false, status: 409, code: 'already_owned', error: 'You already own this non-consumable item.' };
        }
      }
      const current = await getUserDpBalance(db, input.userId);
      return {
        ok: false,
        status: 409,
        code: 'insufficient_dp',
        error: `Insufficient Draftwork Points. Available: ${current.availableBalance} DP, required: ${Number(item.cost_dp)} DP.`,
      };
    }

    const entChanges = Number(results[1]?.meta?.changes ?? 0);
    if (entChanges === 0) {
      throw new Error('Entitlement creation failed unexpectedly inside atomic spend batch.');
    }
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      const replay = await findByIdempotencyKey(db, key);
      if (replay) {
        if (!replayMatchesExpected(replay, fpInput, fingerprint)) {
          return {
            ok: false,
            status: 409,
            code: 'idempotency_payload_mismatch',
            error: 'Idempotency key was already used with a different purchase payload.',
          };
        }
        const [balance, entRow] = await Promise.all([
          getUserDpBalance(db, input.userId),
          db.prepare(`SELECT id FROM dp_user_entitlements WHERE ledger_entry_id = ? LIMIT 1`).bind(replay.id).first<{ id: string }>(),
        ]);
        return { ok: true, replayed: true, entry: mapLedgerRow(replay), balance, entitlementId: entRow?.id ?? null };
      }
      return { ok: false, status: 409, code: 'already_owned', error: 'You already own this non-consumable item.' };
    }
    throw err;
  }

  const balance = await getUserDpBalance(db, input.userId);
  return {
    ok: true,
    replayed: false,
    entitlementId,
    entry: mapLedgerRow({
      id: ledgerId,
      user_id: input.userId,
      amount,
      transaction_type: 'spend',
      source_system: 'marketplace',
      source_event_id: item.id,
      idempotency_key: key,
      request_fingerprint: fingerprint,
      description,
      metadata_json: metadataJson,
      reverses_entry_id: null,
      actor_user_id: input.userId,
      actor_service: 'wallet_spend',
      created_at: now,
    }),
    balance,
  };
}

/**
 * Atomically append a compensating reversal or refund entry without deleting or editing history.
 * Protected against concurrent double-reversal by DB unique partial index `idx_dp_ledger_unique_reversal`.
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
    expectedUserId?: string;
  },
): Promise<DpMutationResult | DpMutationError> {
  const orig = await db
    .prepare(`SELECT * FROM draftwork_points_ledger WHERE id = ? LIMIT 1`)
    .bind(input.originalEntryId)
    .first<RawLedgerRow>();
  if (!orig) {
    return { ok: false, status: 404, code: 'entry_not_found', error: 'Original DP ledger entry was not found.' };
  }
  if (input.expectedUserId && orig.user_id !== input.expectedUserId) {
    return { ok: false, status: 403, code: 'user_mismatch', error: 'Target entry does not belong to the specified user.' };
  }
  if (orig.transaction_type === 'reversal' || orig.transaction_type === 'refund') {
    return {
      ok: false,
      status: 400,
      code: 'cannot_reverse_reversal',
      error: `Entries of type "${orig.transaction_type}" cannot be reversed or refunded.`,
    };
  }

  const kind: 'reversal' | 'refund' = input.kind ?? (orig.transaction_type === 'spend' ? 'refund' : 'reversal');
  if (kind === 'refund' && orig.transaction_type !== 'spend') {
    return { ok: false, status: 400, code: 'invalid_refund', error: 'Only spend debits can be refunded.' };
  }

  const delta = -Number(orig.amount);
  if (kind === 'refund' && delta <= 0) {
    return { ok: false, status: 400, code: 'invalid_refund', error: 'Refund amount must be positive.' };
  }

  const explicitKey = input.idempotencyKey?.trim() ?? '';
  const key = explicitKey || `dp-rev:${orig.id}`;
  if (!validateIdempotencyKey(key)) {
    return { ok: false, status: 400, code: 'invalid_idempotency_key', error: 'Idempotency key must be 6–160 safe characters.' };
  }

  const metadata = { reversesEntryId: orig.id, originalType: orig.transaction_type };
  const fpInput: DpFingerprintInput = {
    userId: orig.user_id,
    transactionType: kind,
    amount: delta,
    sourceSystem: 'admin',
    sourceEventId: orig.id,
    reversesEntryId: orig.id,
    catalogItemId: null,
    metadata,
  };
  const fingerprint = await computeDpRequestFingerprint(fpInput);

  // Only treat as idempotent replay when the caller explicitly passed an idempotencyKey.
  // Fresh duplicate reversal calls targeting an already-reversed entry return 409 already_reversed.
  if (explicitKey) {
    const keyReplay = await findByIdempotencyKey(db, explicitKey);
    if (keyReplay) {
      if (!replayMatchesExpected(keyReplay, fpInput, fingerprint)) {
        return {
          ok: false,
          status: 409,
          code: 'idempotency_payload_mismatch',
          error: 'Idempotency key was already used with a different reversal payload.',
        };
      }
      const balance = await getUserDpBalance(db, orig.user_id);
      return { ok: true, replayed: true, entry: mapLedgerRow(keyReplay), balance };
    }
  }

  const existingRev = await db
    .prepare(`SELECT id FROM draftwork_points_ledger WHERE reverses_entry_id = ? LIMIT 1`)
    .bind(orig.id)
    .first<{ id: string }>();
  if (existingRev) {
    return { ok: false, status: 409, code: 'already_reversed', error: 'This DP ledger entry has already been reversed or refunded.' };
  }

  const newId = `dp-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const description = input.reason.trim().slice(0, 240) || `${kind === 'refund' ? 'Refund' : 'Reversal'} of ${orig.id}`;
  const metadataJson = JSON.stringify(metadata);
  const needsBalanceGuard = delta < 0;

  const insertStmt = needsBalanceGuard
    ? db
        .prepare(
          `INSERT INTO draftwork_points_ledger (
             id, user_id, amount, transaction_type, source_system, source_event_id,
             idempotency_key, request_fingerprint, description, metadata_json, reverses_entry_id,
             actor_user_id, actor_service, created_at
           )
           SELECT ?, ?, ?, ?, 'admin', ?, ?, ?, ?, ?, ?, ?, 'admin_reversal', ?
           WHERE (SELECT COALESCE(SUM(amount), 0) FROM draftwork_points_ledger WHERE user_id = ?) + ? >= 0`,
        )
        .bind(
          newId,
          orig.user_id,
          delta,
          kind,
          orig.id,
          key,
          fingerprint,
          description,
          metadataJson,
          orig.id,
          input.actorUserId,
          now,
          orig.user_id,
          delta,
        )
    : db
        .prepare(
          `INSERT INTO draftwork_points_ledger (
             id, user_id, amount, transaction_type, source_system, source_event_id,
             idempotency_key, request_fingerprint, description, metadata_json, reverses_entry_id,
             actor_user_id, actor_service, created_at
           ) VALUES (?, ?, ?, ?, 'admin', ?, ?, ?, ?, ?, ?, ?, 'admin_reversal', ?)`,
        )
        .bind(
          newId,
          orig.user_id,
          delta,
          kind,
          orig.id,
          key,
          fingerprint,
          description,
          metadataJson,
          orig.id,
          input.actorUserId,
          now,
        );

  const stmts: D1PreparedStatement[] = [insertStmt];
  if (orig.transaction_type === 'spend') {
    stmts.push(
      db
        .prepare(
          `UPDATE dp_user_entitlements SET status = 'refunded'
           WHERE ledger_entry_id = ? AND EXISTS (SELECT 1 FROM draftwork_points_ledger WHERE id = ?)`,
        )
        .bind(orig.id, newId),
    );
  }
  stmts.push(buildBalanceCacheSyncStatement(db, orig.user_id, newId, now));

  try {
    const batchResults = await db.batch(stmts);
    if (needsBalanceGuard && Number(batchResults[0]?.meta?.changes ?? 0) === 0) {
      const current = await getUserDpBalance(db, orig.user_id);
      return {
        ok: false,
        status: 409,
        code: 'insufficient_dp',
        error: `Cannot reverse entry because user balance (${current.availableBalance} DP) would become negative.`,
      };
    }
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      const replay = await findByIdempotencyKey(db, key);
      if (replay) {
        if (!replayMatchesExpected(replay, fpInput, fingerprint)) {
          return {
            ok: false,
            status: 409,
            code: 'idempotency_payload_mismatch',
            error: 'Idempotency key was already used with a different reversal payload.',
          };
        }
        const balance = await getUserDpBalance(db, orig.user_id);
        return { ok: true, replayed: true, entry: mapLedgerRow(replay), balance };
      }
      return { ok: false, status: 409, code: 'already_reversed', error: 'This DP ledger entry has already been reversed or refunded.' };
    }
    throw err;
  }

  await logEconomyAudit(db, {
    actorUserId: input.actorUserId,
    actorRole: input.actorRole,
    action: `dp.${kind}`,
    targetType: 'dp_ledger_entry',
    targetId: orig.id,
    detail: { newEntryId: newId, userId: orig.user_id, amount: delta, reason: input.reason.slice(0, 160) },
  });

  const balance = await getUserDpBalance(db, orig.user_id);
  return {
    ok: true,
    replayed: false,
    entry: mapLedgerRow({
      id: newId,
      user_id: orig.user_id,
      amount: delta,
      transaction_type: kind,
      source_system: 'admin',
      source_event_id: orig.id,
      idempotency_key: key,
      request_fingerprint: fingerprint,
      description,
      metadata_json: metadataJson,
      reverses_entry_id: orig.id,
      actor_user_id: input.actorUserId,
      actor_service: 'admin_reversal',
      created_at: now,
    }),
    balance,
  };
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

export interface PreparedRewardEvent {
  eventId: string;
  userId: string;
  policyKey: DpRewardPolicyKey;
  sourceSystem: DpSourceSystem;
  sourceEventId: string;
  requestedDp: number;
  idempotencyKey: string;
  fingerprint: string;
  description: string;
  metadataJson: string;
  actorUserId: string | null;
  actorService: string;
  acceptanceActionId: string | null;
  maxAttempts: number;
  createdAt: string;
  awardInput: Parameters<typeof awardDp>[1];
}

export type RewardEventOutcome = {
  awarded: boolean;
  amount: number;
  replayed?: boolean;
  eventId?: string;
  status: 'issued' | 'pending' | 'cap_blocked' | 'failed' | 'cancelled' | 'conflict' | 'migration_pending';
  note?: string;
};

/**
 * Validate reward policy, clamp DP amount, and compute deterministic SHA-256
 * request fingerprint WITHOUT writing to the database.
 * Designed so callers can compose `buildInsertRewardEventStatement()` inside an
 * atomic `db.batch()` transaction alongside the originating state transition.
 */
export async function prepareRewardEvent(
  db: D1Database,
  input: Parameters<typeof awardDp>[1] & { acceptanceActionId?: string | null },
): Promise<{ ok: true; event: PreparedRewardEvent } | DpMutationError> {
  const unsupported = rejectUnsupportedTypeOrSource('earn', input.sourceSystem);
  if (unsupported) return unsupported;

  const key = input.idempotencyKey.trim();
  if (!validateIdempotencyKey(key)) {
    return { ok: false, status: 400, code: 'invalid_idempotency_key', error: 'Idempotency key must be 6–160 safe characters.' };
  }

  const policies = await loadRewardPolicies(db);
  const dbPolicy = policies.find((p) => p.policy_key === input.policyKey);
  const fallback = getRewardPolicyByKey(input.policyKey);
  if (!dbPolicy && !fallback) {
    return { ok: false, status: 400, code: 'unknown_policy', error: `Unknown reward policy: ${input.policyKey}` };
  }

  const minDp = dbPolicy ? Number(dbPolicy.min_dp) : fallback!.minDp;
  const maxDp = dbPolicy ? Number(dbPolicy.max_dp) : fallback!.maxDp;
  const defaultDp = dbPolicy ? Number(dbPolicy.default_dp) : fallback!.defaultDp;
  const requestedDp =
    input.requestedAmount !== undefined
      ? clampRewardToPolicy({ minDp, maxDp }, input.requestedAmount)
      : defaultDp;
  if (requestedDp <= 0) {
    return { ok: false, status: 400, code: 'zero_reward', error: 'Policy resolved to zero DP.' };
  }

  const metadata = { policyKey: input.policyKey, ...(input.metadata ?? {}) };
  const metadataJson = JSON.stringify(metadata);
  const fingerprint = await computeDpRequestFingerprint({
    userId: input.userId,
    transactionType: 'earn',
    amount: requestedDp,
    sourceSystem: input.sourceSystem,
    sourceEventId: input.sourceEventId,
    reversesEntryId: null,
    catalogItemId: null,
    metadata,
  });

  const now = new Date().toISOString();
  const eventId = `dpevt-${crypto.randomUUID()}`;
  const acceptanceActionId = input.acceptanceActionId?.trim() || null;

  return {
    ok: true,
    event: {
      eventId,
      userId: input.userId,
      policyKey: input.policyKey,
      sourceSystem: input.sourceSystem,
      sourceEventId: input.sourceEventId.slice(0, 140),
      requestedDp,
      idempotencyKey: key,
      fingerprint,
      description: input.description.trim().slice(0, 280),
      metadataJson,
      actorUserId: input.actorUserId ?? null,
      actorService: input.actorService.slice(0, 60),
      acceptanceActionId,
      maxAttempts: OUTBOX_DEFAULT_MAX_ATTEMPTS,
      createdAt: now,
      awardInput: {
        userId: input.userId,
        policyKey: input.policyKey,
        requestedAmount: requestedDp,
        sourceSystem: input.sourceSystem,
        sourceEventId: input.sourceEventId,
        idempotencyKey: key,
        description: input.description,
        metadata: input.metadata,
        actorUserId: input.actorUserId,
        actorService: input.actorService,
      },
    },
  };
}

/**
 * Build a prepared statement inserting a durable `dp_reward_events` outbox row.
 * When `guard` is supplied (recommended for atomic acceptance batches), uses
 * `INSERT INTO ... SELECT ... WHERE <guard.sql>` so:
 *   - Losing concurrent transactions insert 0 rows cleanly.
 *   - Unique constraint violations on winning transactions fail loudly and roll
 *     back the entire `db.batch()`.
 */
export function buildInsertRewardEventStatement(
  db: D1Database,
  event: PreparedRewardEvent,
  options?: {
    ignoreDuplicates?: boolean;
    guard?: { sql: string; params: unknown[] };
  },
): D1PreparedStatement {
  const insertVerb = options?.ignoreDuplicates ? 'INSERT OR IGNORE INTO' : 'INSERT INTO';
  const baseParams = [
    event.eventId,
    event.userId,
    event.policyKey,
    event.sourceSystem,
    event.sourceEventId,
    event.requestedDp,
    event.idempotencyKey,
    event.fingerprint,
    event.description,
    event.metadataJson,
    event.actorUserId,
    event.actorService,
    event.acceptanceActionId,
    event.maxAttempts,
    event.createdAt,
    event.createdAt,
  ];
  if (options?.guard) {
    return db
      .prepare(
        `${insertVerb} dp_reward_events (
           id, user_id, policy_key, source_system, source_event_id, requested_dp,
           idempotency_key, request_fingerprint, description, metadata_json,
           actor_user_id, actor_service, acceptance_action_id, status, attempts, max_attempts, created_at, updated_at
         )
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?
         WHERE ${options.guard.sql}`,
      )
      .bind(...baseParams, ...options.guard.params);
  }
  return db
    .prepare(
      `${insertVerb} dp_reward_events (
         id, user_id, policy_key, source_system, source_event_id, requested_dp,
         idempotency_key, request_fingerprint, description, metadata_json,
         actor_user_id, actor_service, acceptance_action_id, status, attempts, max_attempts, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?)`,
    )
    .bind(...baseParams);
}

/**
 * Process an already-persisted `dp_reward_events` row by ID.
 * Call ONLY AFTER the originating atomic acceptance batch has committed.
 * Safe under duplicate/concurrent execution: terminal states (`issued`, `cancelled`)
 * short-circuit immediately and ledger uniqueness prevents double issuance.
 */
export async function processRewardEventById(
  db: D1Database,
  eventId: string,
  originalInput?: Parameters<typeof awardDp>[1],
): Promise<RewardEventOutcome> {
  try {
    const row = await db
      .prepare(`SELECT * FROM dp_reward_events WHERE id = ? LIMIT 1`)
      .bind(eventId)
      .first<DpRewardEventRow>();
    if (!row) {
      return { awarded: false, amount: 0, eventId, status: 'failed', note: 'Reward event not found.' };
    }
    if (row.status === 'issued') {
      return { awarded: false, amount: Number(row.requested_dp), replayed: true, eventId: row.id, status: 'issued' };
    }
    if (row.status === 'cancelled') {
      return { awarded: false, amount: 0, eventId: row.id, status: 'cancelled', note: 'Reward event was cancelled.' };
    }
    return processPersistedRewardEvent(db, row, originalInput);
  } catch (err) {
    if (isMissingSchemaError(err)) {
      return { awarded: false, amount: 0, eventId, status: 'migration_pending', note: 'migration_0025_pending' };
    }
    return {
      awarded: false,
      amount: 0,
      eventId,
      status: 'failed',
      note: err instanceof Error ? err.message.slice(0, 200) : 'reward_outbox_error',
    };
  }
}

/**
 * Durable retryable DP reward outbox — replaces lossy silent catch hooks.
 * Persists the intent in `dp_reward_events` first so transient D1 failures never
 * silently drop earned DP and cap rejections are recorded explicitly as `cap_blocked`.
 *
 * For submission acceptances, prefer `prepareRewardEvent()` +
 * `buildInsertRewardEventStatement()` inside the atomic acceptance `db.batch()`,
 * followed by `processRewardEventById()` strictly post-commit.
 */
export async function recordAndProcessRewardEvent(
  db: D1Database,
  input: Parameters<typeof awardDp>[1],
): Promise<RewardEventOutcome> {
  try {
    const prepared = await prepareRewardEvent(db, input);
    if (!prepared.ok) {
      return { awarded: false, amount: 0, status: 'failed', note: prepared.error };
    }
    const { event } = prepared;
    await buildInsertRewardEventStatement(db, event, { ignoreDuplicates: true }).run();

    const row = await db
      .prepare(`SELECT * FROM dp_reward_events WHERE idempotency_key = ? LIMIT 1`)
      .bind(event.idempotencyKey)
      .first<DpRewardEventRow>();
    if (!row) {
      return { awarded: false, amount: 0, status: 'failed', note: 'Failed to persist reward event.' };
    }
    if (row.request_fingerprint && row.request_fingerprint !== event.fingerprint) {
      return {
        awarded: false,
        amount: 0,
        eventId: row.id,
        status: 'conflict',
        note: 'Idempotency key already bound to a different reward event payload.',
      };
    }
    if (row.status === 'issued') {
      return { awarded: false, amount: Number(row.requested_dp), replayed: true, eventId: row.id, status: 'issued' };
    }
    if (row.status === 'cancelled') {
      return { awarded: false, amount: 0, eventId: row.id, status: 'cancelled', note: 'Reward event was cancelled.' };
    }

    return processPersistedRewardEvent(db, row, event.awardInput);
  } catch (err) {
    if (isMissingSchemaError(err)) {
      return { awarded: false, amount: 0, status: 'migration_pending', note: 'migration_0025_pending' };
    }
    return {
      awarded: false,
      amount: 0,
      status: 'failed',
      note: err instanceof Error ? err.message.slice(0, 200) : 'reward_outbox_error',
    };
  }
}

async function processPersistedRewardEvent(
  db: D1Database,
  row: DpRewardEventRow,
  originalInput?: Parameters<typeof awardDp>[1],
): Promise<{
  awarded: boolean;
  amount: number;
  replayed?: boolean;
  eventId: string;
  status: 'issued' | 'pending' | 'cap_blocked' | 'failed' | 'cancelled';
  note?: string;
}> {
  if (row.status === 'issued') {
    return { awarded: false, amount: Number(row.requested_dp), replayed: true, eventId: row.id, status: 'issued' };
  }
  if (row.status === 'cancelled') {
    return { awarded: false, amount: 0, eventId: row.id, status: 'cancelled', note: 'Reward event was cancelled.' };
  }

  const nextAttempts = Number(row.attempts) + 1;
  const maxAttempts = Number(row.max_attempts || OUTBOX_DEFAULT_MAX_ATTEMPTS);
  const meta = safeParseObject(row.metadata_json);
  // Strip duplicate policyKey added when persisting so awardDp computes identical fingerprint
  const baseMetadata: Record<string, unknown> = { ...meta };
  delete baseMetadata.policyKey;

  const awardInput: Parameters<typeof awardDp>[1] = originalInput ?? {
    userId: row.user_id,
    policyKey: row.policy_key as DpRewardPolicyKey,
    requestedAmount: Number(row.requested_dp),
    sourceSystem: row.source_system,
    sourceEventId: row.source_event_id,
    idempotencyKey: row.idempotency_key,
    description: row.description,
    metadata: baseMetadata,
    actorUserId: row.actor_user_id,
    actorService: row.actor_service,
  };

  try {
    const res = await awardDp(db, awardInput);
    const updatedAt = new Date().toISOString();
    if (res.ok) {
      const upd = await db
        .prepare(
          `UPDATE dp_reward_events
           SET status = 'issued', attempts = MAX(attempts, ?), issued_entry_id = ?, last_error_code = NULL,
               last_error = NULL, next_retry_at = NULL, updated_at = ?
           WHERE id = ? AND status != 'cancelled'`,
        )
        .bind(nextAttempts, res.entry.id, updatedAt, row.id)
        .run();
      const wonStatusUpdate = Number(upd.meta?.changes ?? 0) > 0;
      return {
        awarded: !res.replayed && wonStatusUpdate,
        amount: res.entry.amount,
        replayed: res.replayed || !wonStatusUpdate,
        eventId: row.id,
        status: 'issued',
      };
    }

    if (res.code === 'daily_cap_reached' || res.code === 'weekly_cap_reached' || res.code === 'policy_paused') {
      await db
        .prepare(
          `UPDATE dp_reward_events
           SET status = 'cap_blocked', attempts = MAX(attempts, ?), last_error_code = ?, last_error = ?,
               next_retry_at = NULL, updated_at = ?
           WHERE id = ? AND status NOT IN ('issued', 'cancelled')`,
        )
        .bind(nextAttempts, res.code, res.error.slice(0, 280), updatedAt, row.id)
        .run();
      return { awarded: false, amount: 0, eventId: row.id, status: 'cap_blocked', note: res.error };
    }

    const exhausted = nextAttempts >= maxAttempts;
    const backoffMs = Math.min(60 * 60 * 1000, 30_000 * 2 ** Math.max(0, nextAttempts - 1));
    const nextRetryAt = exhausted ? null : new Date(Date.now() + backoffMs).toISOString();
    await db
      .prepare(
        `UPDATE dp_reward_events
         SET status = ?, attempts = MAX(attempts, ?), last_error_code = ?, last_error = ?,
             next_retry_at = ?, updated_at = ?
         WHERE id = ? AND status NOT IN ('issued', 'cancelled')`,
      )
      .bind(exhausted ? 'failed' : 'pending', nextAttempts, res.code, res.error.slice(0, 280), nextRetryAt, updatedAt, row.id)
      .run();
    return {
      awarded: false,
      amount: 0,
      eventId: row.id,
      status: exhausted ? 'failed' : 'pending',
      note: res.error,
    };
  } catch (err) {
    const updatedAt = new Date().toISOString();
    const msg = err instanceof Error ? err.message.slice(0, 280) : 'transient_error';
    const exhausted = nextAttempts >= maxAttempts;
    const backoffMs = Math.min(60 * 60 * 1000, 30_000 * 2 ** Math.max(0, nextAttempts - 1));
    const nextRetryAt = exhausted ? null : new Date(Date.now() + backoffMs).toISOString();
    await db
      .prepare(
        `UPDATE dp_reward_events
         SET status = ?, attempts = MAX(attempts, ?), last_error_code = 'transient_error', last_error = ?,
             next_retry_at = ?, updated_at = ?
         WHERE id = ? AND status NOT IN ('issued', 'cancelled')`,
      )
      .bind(exhausted ? 'failed' : 'pending', nextAttempts, msg, nextRetryAt, updatedAt, row.id)
      .run();
    return {
      awarded: false,
      amount: 0,
      eventId: row.id,
      status: exhausted ? 'failed' : 'pending',
      note: msg,
    };
  }
}

export async function listRewardEvents(
  db: D1Database,
  opts?: { status?: string; limit?: number; offset?: number },
): Promise<DpRewardEventRow[]> {
  const allowedStatuses = ['pending', 'issued', 'cap_blocked', 'failed', 'cancelled'];
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (opts?.status && allowedStatuses.includes(opts.status)) {
    clauses.push('status = ?');
    params.push(opts.status);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.max(1, Math.min(200, Math.trunc(opts?.limit ?? 50)));
  const offset = Math.max(0, Math.trunc(opts?.offset ?? 0));
  const res = await db
    .prepare(`SELECT * FROM dp_reward_events ${where} ORDER BY updated_at DESC, created_at DESC LIMIT ? OFFSET ?`)
    .bind(...params, limit, offset)
    .all<DpRewardEventRow>();
  return res.results ?? [];
}

export async function retryRewardEvent(
  db: D1Database,
  input: { eventId: string; actorUserId: string; actorRole: string },
): Promise<{
  ok: boolean;
  status: number;
  eventStatus?: string;
  awarded?: boolean;
  amount?: number;
  replayed?: boolean;
  error?: string;
  code?: string;
}> {
  const row = await db
    .prepare(`SELECT * FROM dp_reward_events WHERE id = ? LIMIT 1`)
    .bind(input.eventId)
    .first<DpRewardEventRow>();
  if (!row) {
    return { ok: false, status: 404, code: 'event_not_found', error: 'Reward event not found.' };
  }
  if (row.status === 'issued') {
    return { ok: true, status: 200, eventStatus: 'issued', awarded: false, replayed: true, amount: Number(row.requested_dp) };
  }
  if (row.status === 'cancelled') {
    return { ok: false, status: 409, code: 'event_cancelled', error: 'Cancelled reward events cannot be retried.' };
  }
  if (Number(row.attempts) >= Number(row.max_attempts)) {
    return {
      ok: false,
      status: 429,
      code: 'retry_limit_reached',
      error: `Reward event has reached its maximum retry limit (${row.max_attempts}).`,
    };
  }

  const outcome = await processPersistedRewardEvent(db, row);
  await logEconomyAudit(db, {
    actorUserId: input.actorUserId,
    actorRole: input.actorRole,
    action: 'dp.reward_event.retry',
    targetType: 'dp_reward_event',
    targetId: row.id,
    detail: {
      outcomeStatus: outcome.status,
      awarded: outcome.awarded,
      amount: outcome.amount,
      attempt: Number(row.attempts) + 1,
      note: outcome.note?.slice(0, 160),
    },
  });

  if (outcome.status === 'issued') {
    return {
      ok: true,
      status: 200,
      eventStatus: outcome.status,
      awarded: outcome.awarded,
      replayed: outcome.replayed,
      amount: outcome.amount,
    };
  }
  return {
    ok: false,
    status: outcome.status === 'cap_blocked' ? 429 : 409,
    code: outcome.status,
    eventStatus: outcome.status,
    error: outcome.note ?? `Retry ended with status ${outcome.status}.`,
  };
}

/**
 * Read-only Professional Reputation (PR) summary for a user.
 * Strictly independent from DP and Draftwork Commerce — never mutates `reputation_ledger`.
 */
export async function getUserReputationSnapshot(db: D1Database, userId: string): Promise<{
  total: number;
  present: boolean;
}> {
  try {
    const r = await db
      .prepare(`SELECT COALESCE(SUM(amount), 0) AS total FROM reputation_ledger WHERE user_id = ?`)
      .bind(userId)
      .first<{ total: number }>();
    return { total: Number(r?.total ?? 0), present: true };
  } catch {
    return { total: 0, present: false };
  }
}

/**
 * Read-only Professional Reputation (PR) aggregate snapshot for Admin Economy overview.
 */
export async function getReputationAdminSummary(db: D1Database): Promise<{
  present: boolean;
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
}> {
  try {
    const [totals, recent] = await Promise.all([
      db
        .prepare(
          `SELECT COUNT(*) AS total_entries,
                  COALESCE(SUM(amount), 0) AS total_reputation,
                  COUNT(DISTINCT user_id) AS unique_users
           FROM reputation_ledger`,
        )
        .first<{ total_entries: number; total_reputation: number; unique_users: number }>(),
      db
        .prepare(
          `SELECT id, user_id, entry_type, category, amount, reason, created_at
           FROM reputation_ledger
           ORDER BY created_at DESC LIMIT 20`,
        )
        .all<{
          id: string;
          user_id: string;
          entry_type: string;
          category: string;
          amount: number;
          reason: string;
          created_at: string;
        }>(),
    ]);
    return {
      present: true,
      totalEntries: Number(totals?.total_entries ?? 0),
      totalReputation: Number(totals?.total_reputation ?? 0),
      uniqueUsers: Number(totals?.unique_users ?? 0),
      recentEntries: recent.results ?? [],
    };
  } catch {
    return { present: false, totalEntries: 0, totalReputation: 0, uniqueUsers: 0, recentEntries: [] };
  }
}

/**
 * Read-only Draftwork Commerce status summary.
 * Real-money payments, custody, and escrow remain honestly disabled until configured.
 */
export async function getDraftworkCommerceSummary(db: D1Database): Promise<{
  brandName: string;
  paymentProviderConfigured: false;
  escrowEnabled: false;
  custodyEnabled: false;
  dpExchangeAllowed: false;
  reputationPurchasable: false;
  defaultCurrency: 'INR';
  supportedCurrencies: readonly ('INR' | 'USD')[];
  activeServiceListings: number;
  recordedOrders: number;
  streams: typeof DRAFTWORK_COMMERCE_STREAMS;
}> {
  let activeServiceListings = 0;
  let recordedOrders = 0;
  try {
    const [listingsRow, ordersRow] = await Promise.all([
      db.prepare(`SELECT COUNT(*) AS cnt FROM service_listings WHERE status = 'published'`).first<{ cnt: number }>(),
      db.prepare(`SELECT COUNT(*) AS cnt FROM service_orders`).first<{ cnt: number }>(),
    ]);
    activeServiceListings = Number(listingsRow?.cnt ?? 0);
    recordedOrders = Number(ordersRow?.cnt ?? 0);
  } catch {
    // Marketplace tables optional on minimal staging DB
  }
  return {
    ...DRAFTWORK_COMMERCE_CONFIG,
    activeServiceListings,
    recordedOrders,
    streams: DRAFTWORK_COMMERCE_STREAMS,
  };
}

/**
 * Backwards-compatible alias delegating to the durable retryable outbox.
 * Accepted submissions never fail on transient DP errors, and cap rejections
 * or failures are recorded explicitly in `dp_reward_events`.
 */
export async function tryAwardDpNonFatal(
  db: D1Database,
  input: Parameters<typeof awardDp>[1],
): Promise<{
  awarded: boolean;
  amount: number;
  replayed?: boolean;
  eventId?: string;
  status?: string;
  note?: string;
}> {
  return recordAndProcessRewardEvent(db, input);
}
