/**
 * Express Preview Adapter for the Unified Draftwork Economy (DP Wallet, Policy & Admin Control).
 *
 * Shares exact domain contracts, policies, catalog, and ledger folding with Cloudflare Workers
 * via `src/lib/unifiedEconomy.ts`.
 *
 * Invariants enforced identically to Workers + D1:
 * - Append-only ledger (no destructive edits or deletes; reversals insert compensating rows).
 * - Deterministic SHA-256 request fingerprint binding each idempotency key to its payload (409 on mismatch).
 * - Strict separation: DP (spendable), PR (non-spendable), Commerce (separate ISO currency, disabled).
 * - Synchronous single-threaded JS execution guarantees atomic balance check + debit + entitlement write.
 * - Never fabricates fake spend success for items requiring external compute providers.
 */
import crypto from 'node:crypto';
import type express from 'express';
import type { PreviewStore } from './store.ts';
import type { PublicUser } from '../src/types/domain.ts';
import {
  DP_CURRENCY,
  DP_ISSUANCE_LIMITS,
  DP_REWARD_POLICY,
  DP_SPEND_CATALOG,
  DRAFTWORK_COMMERCE_CONFIG,
  DRAFTWORK_COMMERCE_STREAMS,
  canonicalizeDpRequestPayload,
  clampRewardToPolicy,
  computeContributionDp,
  foldDpLedger,
  getRewardPolicyByKey,
  type DpFingerprintInput,
  type DpLedgerEntry,
  type DpRewardPolicyKey,
  type DpSourceSystem,
} from '../src/lib/unifiedEconomy.ts';

type RequireAuth = (req: express.Request, res: express.Response) => PublicUser | null;

interface PreviewPolicyRecord {
  policy_key: DpRewardPolicyKey;
  label: string;
  source_system: DpSourceSystem;
  min_dp: number;
  max_dp: number;
  default_dp: number;
  daily_cap: number;
  weekly_cap: number;
  requires_verification: boolean;
  active: boolean;
  updated_by_user_id: string | null;
  updated_at: string;
}

interface PreviewEntitlement {
  id: string;
  userId: string;
  catalogItemId: string;
  category: string;
  ledgerEntryId: string;
  consumable: boolean;
  status: 'active' | 'refunded';
  createdAt: string;
}

interface PreviewPendingReward {
  id: string;
  userId: string;
  policyKey: DpRewardPolicyKey;
  sourceSystem: DpSourceSystem;
  sourceEventId: string;
  proposedDp: number;
  reason: string;
  status: 'pending' | 'issued' | 'rejected';
  reviewedByUserId: string | null;
  reviewNote: string;
  issuedEntryId: string | null;
  createdAt: string;
  updatedAt: string;
}

interface PreviewAuditEntry {
  id: string;
  actor_user_id: string | null;
  actor_role: string;
  action: string;
  target_type: string;
  target_id: string;
  detail_json: string;
  created_at: string;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export interface PreviewEconomyHandle {
  getUserBalance: (userId: string) => ReturnType<typeof foldDpLedger>;
  awardDp: (input: {
    userId: string;
    policyKey: DpRewardPolicyKey;
    requestedAmount: number;
    sourceSystem: DpSourceSystem;
    sourceEventId: string;
    idempotencyKey: string;
    description: string;
    metadata?: Record<string, unknown>;
    actorUserId?: string | null;
    actorService: string;
  }) => { ok: true; replayed: boolean; entry: DpLedgerEntry } | { ok: false; status: number; code: string; error: string };
}

export function registerEconomyRoutes(
  app: express.Express,
  store: PreviewStore,
  requireAuth: RequireAuth,
): PreviewEconomyHandle {
  const nowIso = () => new Date().toISOString();

  const policies = new Map<string, PreviewPolicyRecord>(
    DP_REWARD_POLICY.map((p) => [
      p.key,
      {
        policy_key: p.key,
        label: p.label,
        source_system: p.sourceSystem,
        min_dp: p.minDp,
        max_dp: p.maxDp,
        default_dp: p.defaultDp,
        daily_cap: DP_ISSUANCE_LIMITS.dailyEarnCap,
        weekly_cap: DP_ISSUANCE_LIMITS.weeklyEarnCap,
        requires_verification: p.requiresVerification,
        active: true,
        updated_by_user_id: null,
        updated_at: nowIso(),
      },
    ]),
  );

  const ledger: DpLedgerEntry[] = [];
  const fingerprintsByKey = new Map<string, string>();
  const entryByIdempotencyKey = new Map<string, DpLedgerEntry>();
  const entitlements: PreviewEntitlement[] = [];
  const pendingRewards: PreviewPendingReward[] = [];
  const auditLog: PreviewAuditEntry[] = [];

  const getUserEntries = (userId: string) => ledger.filter((e) => e.userId === userId);
  const getUserBalance = (userId: string) => foldDpLedger(getUserEntries(userId));

  function logAudit(actorUserId: string | null, actorRole: string, action: string, targetType: string, targetId: string, detail: Record<string, unknown>) {
    auditLog.unshift({
      id: `ecaud-${crypto.randomUUID()}`,
      actor_user_id: actorUserId,
      actor_role: actorRole,
      action,
      target_type: targetType,
      target_id: targetId,
      detail_json: JSON.stringify(detail),
      created_at: nowIso(),
    });
    if (auditLog.length > 200) auditLog.length = 200;
  }

  function getEarnedCaps(userId: string) {
    const now = Date.now();
    const dayStart = `${new Date(now).toISOString().slice(0, 10)}T00:00:00.000Z`;
    const weekStart = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
    let earnedToday = 0;
    let earnedLast7Days = 0;
    for (const e of ledger) {
      if (e.userId !== userId || e.transactionType !== 'earn') continue;
      if (e.createdAt >= dayStart) earnedToday += e.amount;
      if (e.createdAt >= weekStart) earnedLast7Days += e.amount;
    }
    return { earnedToday, earnedLast7Days };
  }

  function awardDp(input: Parameters<PreviewEconomyHandle['awardDp']>[0]) {
    const policy = policies.get(input.policyKey) ?? getRewardPolicyByKey(input.policyKey);
    if (!policy) {
      return { ok: false as const, status: 400, code: 'invalid_policy', error: 'Unknown DP reward policy.' };
    }
    if ('active' in policy && !policy.active) {
      return { ok: false as const, status: 409, code: 'policy_inactive', error: 'This DP reward policy is currently paused.' };
    }
    const clamped = clampRewardToPolicy(
      {
        minDp: 'min_dp' in policy ? policy.min_dp : policy.minDp,
        maxDp: 'max_dp' in policy ? policy.max_dp : policy.maxDp,
      },
      input.requestedAmount,
    );
    const metadata = input.metadata ?? {};
    const fpInput: DpFingerprintInput = {
      userId: input.userId,
      transactionType: 'earn',
      amount: clamped,
      sourceSystem: input.sourceSystem,
      sourceEventId: input.sourceEventId,
      reversesEntryId: null,
      metadata,
    };
    const fp = sha256Hex(canonicalizeDpRequestPayload(fpInput));
    const existing = entryByIdempotencyKey.get(input.idempotencyKey);
    if (existing) {
      if (fingerprintsByKey.get(input.idempotencyKey) !== fp) {
        return {
          ok: false as const,
          status: 409,
          code: 'idempotency_payload_mismatch',
          error: 'Idempotency key was already used with a different reward payload.',
        };
      }
      return { ok: true as const, replayed: true, entry: existing };
    }

    const dailyCap = 'daily_cap' in policy ? policy.daily_cap : DP_ISSUANCE_LIMITS.dailyEarnCap;
    const weeklyCap = 'weekly_cap' in policy ? policy.weekly_cap : DP_ISSUANCE_LIMITS.weeklyEarnCap;
    const caps = getEarnedCaps(input.userId);
    if (caps.earnedToday + clamped > dailyCap) {
      return { ok: false as const, status: 429, code: 'daily_earn_cap_reached', error: `Daily DP earn cap (${dailyCap} DP) reached.` };
    }
    if (caps.earnedLast7Days + clamped > weeklyCap) {
      return { ok: false as const, status: 429, code: 'weekly_earn_cap_reached', error: `Rolling 7-day DP earn cap (${weeklyCap} DP) reached.` };
    }

    const entry: DpLedgerEntry = {
      id: `dp-${crypto.randomUUID()}`,
      userId: input.userId,
      amount: clamped,
      transactionType: 'earn',
      sourceSystem: input.sourceSystem,
      sourceEventId: input.sourceEventId.slice(0, 140),
      idempotencyKey: input.idempotencyKey,
      description: input.description.slice(0, 280),
      metadata,
      reversesEntryId: null,
      actorUserId: input.actorUserId ?? null,
      actorService: input.actorService,
      createdAt: nowIso(),
    };
    ledger.unshift(entry);
    entryByIdempotencyKey.set(input.idempotencyKey, entry);
    fingerprintsByKey.set(input.idempotencyKey, fp);
    return { ok: true as const, replayed: false, entry };
  }

  // Public policy overview
  app.get('/api/economy/overview', (_req, res) => {
    res.json({
      runtime: 'preview-express',
      currency: DP_CURRENCY,
      limits: DP_ISSUANCE_LIMITS,
      rewardPolicies: [...policies.values()].map((p) => ({
        key: p.policy_key,
        label: p.label,
        sourceSystem: p.source_system,
        minDp: p.min_dp,
        maxDp: p.max_dp,
        defaultDp: p.default_dp,
        dailyCap: p.daily_cap,
        weeklyCap: p.weekly_cap,
        requiresVerification: p.requires_verification,
        active: p.active,
      })),
      spendCatalog: DP_SPEND_CATALOG,
      commerce: {
        ...DRAFTWORK_COMMERCE_CONFIG,
        note: 'Draftwork Commerce handles real-money transactions in explicit ISO currencies (INR/USD), strictly separate from DP and PR. Payment processing, custody, and escrow remain disabled until configured.',
        streams: DRAFTWORK_COMMERCE_STREAMS,
      },
    });
  });

  // Authenticated user wallet
  app.get('/api/wallet', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const balance = getUserBalance(user.id);
    const caps = getEarnedCaps(user.id);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      currency: DP_CURRENCY,
      balance,
      caps: {
        dailyEarnCap: DP_ISSUANCE_LIMITS.dailyEarnCap,
        weeklyEarnCap: DP_ISSUANCE_LIMITS.weeklyEarnCap,
        earnedToday: caps.earnedToday,
        earnedLast7Days: caps.earnedLast7Days,
        remainingToday: Math.max(0, DP_ISSUANCE_LIMITS.dailyEarnCap - caps.earnedToday),
        remainingLast7Days: Math.max(0, DP_ISSUANCE_LIMITS.weeklyEarnCap - caps.earnedLast7Days),
      },
      recentEntries: getUserEntries(user.id).slice(0, 50),
      pendingRewards: pendingRewards.filter((p) => p.userId === user.id && p.status === 'pending'),
      rewardEvents: [],
      entitlements: entitlements.filter((e) => e.userId === user.id && e.status === 'active'),
      reputation: {
        separateFromDp: true,
        totalPoints: 0,
      },
      runtime: 'preview-express',
    });
  });

  app.get('/api/wallet/transactions', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const limit = Math.min(Math.max(Number.parseInt(String(req.query.limit ?? '50'), 10) || 50, 1), 100);
    const offset = Math.max(Number.parseInt(String(req.query.offset ?? '0'), 10) || 0, 0);
    const entries = getUserEntries(user.id);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      entries: entries.slice(offset, offset + limit),
      total: entries.length,
      limit,
      offset,
    });
  });

  app.get('/api/wallet/catalog', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      items: DP_SPEND_CATALOG.map((item) => ({
        ...item,
        owned:
          !item.consumable &&
          entitlements.some((e) => e.userId === user.id && e.catalogItemId === item.id && e.status === 'active'),
      })),
    });
  });

  app.get('/api/wallet/reconcile', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const balance = getUserBalance(user.id);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      userId: user.id,
      inSync: true,
      drift: 0,
      ledger: balance,
      cached: balance,
      checkedAt: nowIso(),
    });
  });

  app.post('/api/wallet/spend', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const itemId = typeof req.body?.itemId === 'string' ? req.body.itemId.trim() : '';
    const key = typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey.trim() : '';
    if (!itemId) {
      res.status(400).json({ error: 'itemId is required.' });
      return;
    }
    if (key.length < 6) {
      res.status(400).json({
        error: 'An idempotencyKey (min 6 chars) is required for DP spending to prevent double-debits.',
      });
      return;
    }
    const item = DP_SPEND_CATALOG.find((c) => c.id === itemId);
    if (!item) {
      res.status(404).json({ error: 'Catalog item not found.' });
      return;
    }
    if (item.runtimeMode === 'requires_external_provider') {
      res.status(503).json({
        error: 'This reservation requires an external compute provider before DP can be spent.',
        code: 'provider_unconfigured',
        capability: 'cloudCompute',
      });
      return;
    }

    const amount = -item.costDp;
    const metadata = { catalogItemId: item.id, category: item.category, unitCostDp: item.costDp };
    const fpInput: DpFingerprintInput = {
      userId: user.id,
      transactionType: 'spend',
      amount,
      sourceSystem: 'marketplace',
      sourceEventId: item.id,
      reversesEntryId: null,
      catalogItemId: item.id,
      metadata,
    };
    const fp = sha256Hex(canonicalizeDpRequestPayload(fpInput));

    const existing = entryByIdempotencyKey.get(key);
    if (existing) {
      if (fingerprintsByKey.get(key) !== fp) {
        res.status(409).json({
          error: 'Idempotency key was already used with a different purchase payload.',
          code: 'idempotency_payload_mismatch',
        });
        return;
      }
      const ent = entitlements.find((e) => e.ledgerEntryId === existing.id);
      res.json({
        replayed: true,
        entry: existing,
        balance: getUserBalance(user.id),
        entitlementId: ent?.id ?? null,
      });
      return;
    }

    if (!item.consumable) {
      const alreadyOwned = entitlements.some(
        (e) => e.userId === user.id && e.catalogItemId === item.id && e.status === 'active',
      );
      if (alreadyOwned) {
        res.status(409).json({
          error: 'You already own this non-consumable catalog item.',
          code: 'already_owned',
        });
        return;
      }
    }

    const balance = getUserBalance(user.id);
    if (balance.availableBalance < item.costDp) {
      res.status(409).json({
        error: `Insufficient DP balance (${balance.availableBalance} DP available, ${item.costDp} DP required).`,
        code: 'insufficient_balance',
      });
      return;
    }

    const entry: DpLedgerEntry = {
      id: `dp-${crypto.randomUUID()}`,
      userId: user.id,
      amount,
      transactionType: 'spend',
      sourceSystem: 'marketplace',
      sourceEventId: item.id,
      idempotencyKey: key,
      description: `Spent on: ${item.title}`.slice(0, 280),
      metadata,
      reversesEntryId: null,
      actorUserId: user.id,
      actorService: 'wallet_spend',
      createdAt: nowIso(),
    };
    const ent: PreviewEntitlement = {
      id: `dpe-${crypto.randomUUID()}`,
      userId: user.id,
      catalogItemId: item.id,
      category: item.category,
      ledgerEntryId: entry.id,
      consumable: item.consumable,
      status: 'active',
      createdAt: entry.createdAt,
    };
    ledger.unshift(entry);
    entitlements.unshift(ent);
    entryByIdempotencyKey.set(key, entry);
    fingerprintsByKey.set(key, fp);

    res.status(201).json({
      replayed: false,
      entry,
      balance: getUserBalance(user.id),
      entitlementId: ent.id,
    });
  });

  app.post('/api/wallet/claim-contribution', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const contributionId = typeof req.body?.contributionId === 'string' ? req.body.contributionId.trim() : '';
    if (!contributionId) {
      res.status(400).json({ error: 'contributionId is required.' });
      return;
    }
    const dashboard = store.getDashboardData(user.id) as {
      recentContributions?: Array<{ id: string; contributionType?: string; verificationStatus?: string; description?: string }>;
    };
    const contrib = (dashboard.recentContributions ?? []).find((c) => c.id === contributionId);
    if (!contrib) {
      res.status(404).json({ error: 'Contribution not found for your account.' });
      return;
    }
    if (
      contrib.verificationStatus !== 'maintainer_approved' &&
      contrib.verificationStatus !== 'automatically_verified'
    ) {
      res.status(409).json({
        error: 'Only maintainer-approved or automatically verified contributions earn DP.',
      });
      return;
    }
    const result = awardDp({
      userId: user.id,
      policyKey: 'community_contribution',
      requestedAmount: computeContributionDp(contrib.contributionType ?? 'code'),
      sourceSystem: 'contributions',
      sourceEventId: contrib.id,
      idempotencyKey: `dp-contrib:${contrib.id}`,
      description: `Verified ${contrib.contributionType ?? 'contribution'}: ${(contrib.description ?? '').slice(0, 100)}`,
      metadata: {
        contributionType: contrib.contributionType ?? 'code',
        verificationStatus: contrib.verificationStatus,
      },
      actorUserId: user.id,
      actorService: 'contribution_claim',
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, code: result.code });
      return;
    }
    res.status(result.replayed ? 200 : 201).json({
      replayed: result.replayed,
      entry: result.entry,
      balance: getUserBalance(user.id),
    });
  });

  // Admin economy endpoints
  function requireAdmin(req: express.Request, res: express.Response): PublicUser | null {
    const user = requireAuth(req, res);
    if (!user) return null;
    if (user.platformRole !== 'admin') {
      res.status(403).json({ error: 'Administrator role required.' });
      return null;
    }
    return user;
  }

  app.get('/api/admin/economy/overview', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const wallets = new Set(ledger.map((e) => e.userId));
    let totalEarned = 0;
    let totalSpent = 0;
    let totalRefunded = 0;
    let netSupply = 0;
    for (const e of ledger) {
      netSupply += e.amount;
      if (e.transactionType === 'earn') totalEarned += e.amount;
      if (e.transactionType === 'spend') totalSpent += Math.abs(e.amount);
      if (e.transactionType === 'refund') totalRefunded += e.amount;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      runtime: 'preview-express',
      totals: {
        activeWallets: wallets.size,
        totalEntries: ledger.length,
        totalEarned,
        totalSpent,
        totalRefunded,
        netSupply,
      },
      policies: [...policies.values()].map((p) => ({
        key: p.policy_key,
        label: p.label,
        sourceSystem: p.source_system,
        minDp: p.min_dp,
        maxDp: p.max_dp,
        defaultDp: p.default_dp,
        dailyCap: p.daily_cap,
        weeklyCap: p.weekly_cap,
        active: p.active,
      })),
      pendingRewards: pendingRewards.filter((p) => p.status === 'pending'),
      rewardEvents: [],
      fraudSignals: [],
      auditLog: auditLog.slice(0, 30),
      reputation: { totalEntries: 0, netPoints: 0 },
      commerce: {
        enabled: false,
        currencyModes: ['INR', 'USD'],
        streams: DRAFTWORK_COMMERCE_STREAMS,
      },
    });
  });

  app.get('/api/admin/economy/policies', (req, res) => {
    if (!requireAdmin(req, res)) return;
    res.json({ policies: [...policies.values()] });
  });

  app.patch('/api/admin/economy/policies/:key', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const key = String(req.params.key);
    const current = policies.get(key);
    if (!current) {
      res.status(404).json({ error: 'Reward policy not found.' });
      return;
    }
    const nextDefault =
      req.body?.defaultDp !== undefined ? Math.trunc(Number(req.body.defaultDp)) : current.default_dp;
    if (!Number.isFinite(nextDefault) || nextDefault < current.min_dp || nextDefault > current.max_dp) {
      res.status(400).json({ error: `defaultDp must stay within policy bounds (${current.min_dp}–${current.max_dp} DP).` });
      return;
    }
    const nextDaily =
      req.body?.dailyCap !== undefined ? Math.max(10, Math.min(2000, Math.trunc(Number(req.body.dailyCap)))) : current.daily_cap;
    const nextWeekly =
      req.body?.weeklyCap !== undefined ? Math.max(nextDaily, Math.min(10000, Math.trunc(Number(req.body.weeklyCap)))) : Math.max(nextDaily, current.weekly_cap);
    const nextActive = req.body?.active !== undefined ? Boolean(req.body.active) : current.active;

    current.default_dp = nextDefault;
    current.daily_cap = nextDaily;
    current.weekly_cap = nextWeekly;
    current.active = nextActive;
    current.updated_by_user_id = admin.id;
    current.updated_at = nowIso();
    logAudit(admin.id, admin.platformRole, 'dp.policy.update', 'dp_reward_policy', key, {
      defaultDp: nextDefault,
      dailyCap: nextDaily,
      weeklyCap: nextWeekly,
      active: nextActive,
    });
    res.json({ ok: true, policyKey: key, defaultDp: nextDefault, dailyCap: nextDaily, weeklyCap: nextWeekly, active: nextActive });
  });

  app.post('/api/admin/economy/adjust', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const targetUser = req.body?.userId
      ? store.findUserById(String(req.body.userId))
      : req.body?.username
        ? store.findUserByUsername(String(req.body.username))
        : undefined;
    if (!targetUser) {
      res.status(404).json({ error: 'Target user not found.' });
      return;
    }
    const amount = Math.trunc(Number(req.body?.amount));
    if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) > 500) {
      res.status(400).json({ error: 'Adjustment amount must be a non-zero integer between -500 and 500 DP.' });
      return;
    }
    const reason = String(req.body?.reason ?? '').trim();
    if (reason.length < 5) {
      res.status(400).json({ error: 'Provide a clear reason (at least 5 characters) for manual DP adjustments.' });
      return;
    }
    const key = String(req.body?.idempotencyKey ?? `admin-adj-${crypto.randomUUID()}`).trim();
    const fpInput: DpFingerprintInput = {
      userId: targetUser.id,
      transactionType: 'admin_adjustment',
      amount,
      sourceSystem: 'admin',
      sourceEventId: `adj:${admin.id}`,
      reversesEntryId: null,
      metadata: { reason },
    };
    const fp = sha256Hex(canonicalizeDpRequestPayload(fpInput));
    const existing = entryByIdempotencyKey.get(key);
    if (existing) {
      if (fingerprintsByKey.get(key) !== fp) {
        res.status(409).json({ error: 'Idempotency key payload mismatch.', code: 'idempotency_payload_mismatch' });
        return;
      }
      res.json({ ok: true, replayed: true, entry: existing, balance: getUserBalance(targetUser.id) });
      return;
    }
    const currentBalance = getUserBalance(targetUser.id);
    if (currentBalance.availableBalance + amount < 0) {
      res.status(409).json({ error: 'Adjustment would result in a negative DP balance.', code: 'insufficient_balance' });
      return;
    }
    const entry: DpLedgerEntry = {
      id: `dp-${crypto.randomUUID()}`,
      userId: targetUser.id,
      amount,
      transactionType: 'admin_adjustment',
      sourceSystem: 'admin',
      sourceEventId: `adj:${admin.id}`,
      idempotencyKey: key,
      description: reason.slice(0, 280),
      metadata: { reason },
      reversesEntryId: null,
      actorUserId: admin.id,
      actorService: 'admin_adjustment',
      createdAt: nowIso(),
    };
    ledger.unshift(entry);
    entryByIdempotencyKey.set(key, entry);
    fingerprintsByKey.set(key, fp);
    logAudit(admin.id, admin.platformRole, 'dp.admin.adjust', 'user', targetUser.id, { amount, entryId: entry.id, reason });
    res.status(201).json({ ok: true, replayed: false, entry, balance: getUserBalance(targetUser.id) });
  });

  app.post('/api/admin/economy/reverse', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const entryId = String(req.body?.entryId ?? '').trim();
    const original = ledger.find((e) => e.id === entryId);
    if (!original) {
      res.status(404).json({ error: 'Original ledger entry not found.' });
      return;
    }
    const alreadyReversed = ledger.some((e) => e.reversesEntryId === original.id);
    if (alreadyReversed) {
      res.status(409).json({ error: 'This ledger entry has already been reversed.', code: 'already_reversed' });
      return;
    }
    const kind = req.body?.kind === 'refund' ? 'refund' : 'reversal';
    const reason = String(req.body?.reason ?? 'Administrative reversal').trim();
    const reversalAmount = -original.amount;
    if (getUserBalance(original.userId).availableBalance + reversalAmount < 0) {
      res.status(409).json({ error: 'Reversal would produce a negative balance.', code: 'insufficient_balance' });
      return;
    }
    const key = String(req.body?.idempotencyKey ?? `rev:${original.id}`).trim();
    const entry: DpLedgerEntry = {
      id: `dp-${crypto.randomUUID()}`,
      userId: original.userId,
      amount: reversalAmount,
      transactionType: kind,
      sourceSystem: 'admin',
      sourceEventId: original.id,
      idempotencyKey: key,
      description: reason.slice(0, 280),
      metadata: { reversesEntryId: original.id },
      reversesEntryId: original.id,
      actorUserId: admin.id,
      actorService: 'admin_reversal',
      createdAt: nowIso(),
    };
    ledger.unshift(entry);
    entryByIdempotencyKey.set(key, entry);
    if (kind === 'refund') {
      const ent = entitlements.find((e) => e.ledgerEntryId === original.id);
      if (ent) ent.status = 'refunded';
    }
    logAudit(admin.id, admin.platformRole, `dp.${kind}`, 'dp_ledger_entry', original.id, { reversalId: entry.id, amount: reversalAmount, reason });
    res.status(201).json({ ok: true, replayed: false, entry, balance: getUserBalance(original.userId) });
  });

  app.get('/api/admin/economy/events', (req, res) => {
    if (!requireAdmin(req, res)) return;
    res.json({ events: [], limit: Number(req.query.limit ?? 50), offset: Number(req.query.offset ?? 0) });
  });

  app.post('/api/admin/economy/events/:id/retry', (req, res) => {
    if (!requireAdmin(req, res)) return;
    res.status(404).json({ error: 'Reward event not found in preview store.' });
  });

  app.get('/api/admin/economy/reconcile', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const users = [...new Set(ledger.map((e) => e.userId))];
    res.json({
      checked: users.length,
      inSync: users.length,
      drifted: [],
      nextAfterUserId: null,
      checkedAt: nowIso(),
    });
  });

  app.post('/api/admin/economy/pending/:id/review', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (user.platformRole !== 'admin' && user.platformRole !== 'moderator') {
      res.status(403).json({ error: 'Moderator or administrator role required.' });
      return;
    }
    const row = pendingRewards.find((p) => p.id === req.params.id);
    if (!row) {
      res.status(404).json({ error: 'Pending reward not found.' });
      return;
    }
    if (row.status !== 'pending') {
      res.status(409).json({ error: `Reward already ${row.status}.` });
      return;
    }
    if (row.userId === user.id) {
      res.status(403).json({ error: 'Reviewers cannot approve their own pending reward.' });
      return;
    }
    const decision = String(req.body?.decision ?? '');
    if (decision === 'reject') {
      row.status = 'rejected';
      row.reviewedByUserId = user.id;
      row.reviewNote = String(req.body?.note ?? '').slice(0, 240);
      row.updatedAt = nowIso();
      res.json({ ok: true, status: 'rejected' });
      return;
    }
    if (decision !== 'approve') {
      res.status(400).json({ error: 'decision must be approve or reject.' });
      return;
    }
    const awarded = awardDp({
      userId: row.userId,
      policyKey: row.policyKey,
      requestedAmount: row.proposedDp,
      sourceSystem: row.sourceSystem,
      sourceEventId: row.sourceEventId,
      idempotencyKey: `dp-pending:${row.id}`,
      description: row.reason,
      actorUserId: user.id,
      actorService: 'pending_reward_approval',
    });
    if (!awarded.ok) {
      res.status(awarded.status).json({ error: awarded.error, code: awarded.code });
      return;
    }
    row.status = 'issued';
    row.reviewedByUserId = user.id;
    row.reviewNote = String(req.body?.note ?? '').slice(0, 240);
    row.issuedEntryId = awarded.entry.id;
    row.updatedAt = nowIso();
    res.json({ ok: true, status: 'issued', entry: awarded.entry });
  });

  return { getUserBalance, awardDp };
}
