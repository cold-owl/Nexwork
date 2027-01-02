/**
 * Draftwork Economy API routes (3 independent pillars):
 * - Public policy:  GET  /api/economy/overview
 * - User wallet:    GET  /api/wallet, /api/wallet/transactions, /api/wallet/catalog, /api/wallet/reconcile
 *                   POST /api/wallet/spend, /api/wallet/claim-contribution
 * - Admin economy:  GET  /api/admin/economy/overview, /api/admin/economy/policies, /api/admin/economy/reconcile
 *                   PATCH /api/admin/economy/policies/:key
 *                   POST /api/admin/economy/adjust, /api/admin/economy/reverse
 *                   POST /api/admin/economy/pending/:id/review
 */

import {
  DP_CURRENCY,
  DP_ISSUANCE_LIMITS,
  DP_REWARD_POLICY,
  DP_SPEND_CATALOG,
  DRAFTWORK_COMMERCE_CONFIG,
  DRAFTWORK_COMMERCE_STREAMS,
  computeContributionDp,
} from '../../src/lib/unifiedEconomy.ts';
import {
  adminAdjustDp,
  awardDp,
  getDraftworkCommerceSummary,
  getReputationAdminSummary,
  getUserDpBalance,
  getUserReputationSnapshot,
  listRewardEvents,
  listUserDpEntries,
  loadRewardPolicies,
  logEconomyAudit,
  reconcileAllDpBalances,
  reconcileUserDpBalance,
  retryRewardEvent,
  reverseDpEntry,
  spendDpOnCatalogItem,
} from './dpService.ts';
import { isMissingSchemaError } from './d1Compat.ts';
import { jsonResponse, readJsonBody } from './http.ts';
import type { UserRow } from './mappers.ts';
import type { Env } from './types.ts';

type RequireAuthFn = () => Promise<{ user: UserRow | null; response: Response | null }>;

function migrationPendingResponse(request: Request, env: Env, feature: string): Response {
  return jsonResponse(
    {
      error: `${feature} requires additive D1 migration 0022_unified_draftwork_economy.sql to be applied.`,
      status: 'migration_pending',
    },
    501,
    request,
    env,
    { noStore: true },
  );
}

export async function handleEconomyWorkerRoute(
  request: Request,
  env: Env,
  pathname: string,
  method: string,
  requireAuth: RequireAuthFn,
): Promise<Response | null> {
  const isEconomyPublic = pathname === '/api/economy/overview' || pathname.startsWith('/api/economy/');
  const isWallet = pathname === '/api/wallet' || pathname.startsWith('/api/wallet/');
  const isAdminEconomy = pathname.startsWith('/api/admin/economy');

  if (!isEconomyPublic && !isWallet && !isAdminEconomy) return null;

  // ---------------------------------------------------------------------------
  // 1. Public economy overview & policy contract (works even pre-migration)
  // ---------------------------------------------------------------------------
  if (pathname === '/api/economy/overview' && method === 'GET') {
    const policies = env.DB
      ? await loadRewardPolicies(env.DB)
      : DP_REWARD_POLICY.map((p) => ({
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

    return jsonResponse(
      {
        currency: DP_CURRENCY,
        limits: DP_ISSUANCE_LIMITS,
        rewardPolicies: policies.map((p) => ({
          key: p.policy_key,
          label: p.label,
          sourceSystem: p.source_system,
          minDp: Number(p.min_dp),
          maxDp: Number(p.max_dp),
          defaultDp: Number(p.default_dp),
          dailyCap: Number(p.daily_cap),
          weeklyCap: Number(p.weekly_cap),
          requiresVerification: Boolean(p.requires_verification),
          active: Boolean(p.active),
        })),
        spendCatalog: DP_SPEND_CATALOG,
        commerce: {
          ...DRAFTWORK_COMMERCE_CONFIG,
          note: 'Draftwork Commerce handles real-money transactions in explicit ISO currencies (INR/USD), strictly separate from DP and PR. Payment processing, custody, and escrow remain disabled until configured.',
          streams: DRAFTWORK_COMMERCE_STREAMS,
        },
      },
      200,
      request,
      env,
    );
  }

  // ---------------------------------------------------------------------------
  // 2. Authenticated User Wallet (/api/wallet/*)
  // ---------------------------------------------------------------------------
  if (isWallet) {
    const { user, response } = await requireAuth();
    if (response || !user) return response!;
    if (!env.DB) return migrationPendingResponse(request, env, 'Draftwork Points Wallet');

    try {
      if (pathname === '/api/wallet' && method === 'GET') {
        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const dayStartIso = `${nowIso.slice(0, 10)}T00:00:00.000Z`;
        const weekStartIso = new Date(nowMs - 7 * 24 * 60 * 60 * 1000).toISOString();

        const [balance, recentEntries, pendingRes, rewardEventsRes, capRows, reputation, entitlementsRes, contribRows] = await Promise.all([
          getUserDpBalance(env.DB, user.id),
          listUserDpEntries(env.DB, user.id, { limit: 50 }),
          env.DB.prepare(
            `SELECT id, policy_key, source_system, source_event_id, proposed_dp, reason, status, created_at
             FROM dp_pending_rewards
             WHERE user_id = ? AND status IN ('pending', 'approved')
             ORDER BY created_at DESC LIMIT 20`,
          )
            .bind(user.id)
            .all<{
              id: string;
              policy_key: string;
              source_system: string;
              source_event_id: string;
              proposed_dp: number;
              reason: string;
              status: string;
              created_at: string;
            }>(),
          env.DB.prepare(
            `SELECT id, policy_key, source_system, source_event_id, requested_dp, description, status, attempts, max_attempts, last_error_code, last_error, created_at, updated_at
             FROM dp_reward_events
             WHERE user_id = ? AND status IN ('pending', 'cap_blocked', 'failed')
             ORDER BY updated_at DESC LIMIT 30`,
          )
            .bind(user.id)
            .all<{
              id: string;
              policy_key: string;
              source_system: string;
              source_event_id: string;
              requested_dp: number;
              description: string;
              status: string;
              attempts: number;
              max_attempts: number;
              last_error_code: string | null;
              last_error: string | null;
              created_at: string;
              updated_at: string;
            }>()
            .catch(() => ({ results: [] })),
          env.DB.prepare(
            `SELECT
               COALESCE(SUM(CASE WHEN created_at >= ? THEN amount ELSE 0 END), 0) AS daily_earned,
               COALESCE(SUM(CASE WHEN created_at >= ? THEN amount ELSE 0 END), 0) AS weekly_earned
             FROM draftwork_points_ledger
             WHERE user_id = ? AND transaction_type = 'earn' AND created_at >= ?`,
          )
            .bind(dayStartIso, weekStartIso, user.id, weekStartIso)
            .first<{ daily_earned: number; weekly_earned: number }>()
            .catch(() => ({ daily_earned: 0, weekly_earned: 0 })),
          getUserReputationSnapshot(env.DB, user.id),
          env.DB.prepare(
            `SELECT e.id, e.catalog_item_id, e.status, e.created_at, c.title, c.category
             FROM dp_user_entitlements e
             JOIN dp_spend_catalog c ON c.id = e.catalog_item_id
             WHERE e.user_id = ?
             ORDER BY e.created_at DESC LIMIT 50`,
          )
            .bind(user.id)
            .all<{ id: string; catalog_item_id: string; status: string; created_at: string; title: string; category: string }>(),
          env.DB.prepare(
            `SELECT c.id, c.contribution_type, c.verification_status, c.description, p.name AS project_name, p.slug AS project_slug
             FROM contributions c
             JOIN projects p ON p.id = c.project_id
             WHERE c.user_id = ? AND c.verification_status IN ('maintainer_approved', 'automatically_verified')
             ORDER BY c.created_at DESC LIMIT 40`,
          )
            .bind(user.id)
            .all<{
              id: string;
              contribution_type: string;
              verification_status: string;
              description: string;
              project_name: string;
              project_slug: string;
            }>()
            .catch(() => ({ results: [] })),
        ]);

        const claimedRes = await env.DB.prepare(
          `SELECT source_event_id FROM draftwork_points_ledger
           WHERE user_id = ? AND source_system = 'contributions' AND transaction_type = 'earn'`,
        )
          .bind(user.id)
          .all<{ source_event_id: string }>();
        const claimedIds = new Set((claimedRes.results ?? []).map((r) => r.source_event_id));

        const eligibleContributions = (contribRows.results ?? [])
          .filter((r) => !claimedIds.has(r.id))
          .map((r) => ({
            id: r.id,
            projectName: r.project_name,
            projectSlug: r.project_slug,
            contributionType: r.contribution_type,
            verificationStatus: r.verification_status,
            description: r.description,
            rewardDp: computeContributionDp(r.contribution_type),
          }));

        return jsonResponse(
          {
            currency: DP_CURRENCY,
            balance,
            recentTransactions: recentEntries,
            pendingRewards: (pendingRes.results ?? []).map((p) => ({
              id: p.id,
              policyKey: p.policy_key,
              sourceSystem: p.source_system,
              sourceEventId: p.source_event_id,
              proposedDp: Number(p.proposed_dp),
              reason: p.reason,
              status: p.status,
              createdAt: p.created_at,
            })),
            rewardEvents: (rewardEventsRes.results ?? []).map((ev) => ({
              id: ev.id,
              policyKey: ev.policy_key,
              sourceSystem: ev.source_system,
              sourceEventId: ev.source_event_id,
              requestedDp: Number(ev.requested_dp),
              description: ev.description,
              status: ev.status,
              attempts: Number(ev.attempts),
              maxAttempts: Number(ev.max_attempts),
              lastErrorCode: ev.last_error_code,
              lastError: ev.last_error,
              createdAt: ev.created_at,
              updatedAt: ev.updated_at,
            })),
            capUsage: {
              dailyEarned: Number(capRows?.daily_earned ?? 0),
              weeklyEarned: Number(capRows?.weekly_earned ?? 0),
            },
            eligibleContributions,
            entitlements: (entitlementsRes.results ?? []).map((e) => ({
              id: e.id,
              catalogItemId: e.catalog_item_id,
              title: e.title,
              category: e.category,
              status: e.status,
              createdAt: e.created_at,
            })),
            professionalReputation: {
              total: reputation.total,
              independentFromDp: true,
              note: 'Professional Reputation (PR) is strictly evidence-based and cannot be bought or exchanged for DP.',
            },
            limits: DP_ISSUANCE_LIMITS,
          },
          200,
          request,
          env,
          { noStore: true },
        );
      }

      if (pathname === '/api/wallet/transactions' && method === 'GET') {
        const url = new URL(request.url);
        const type = url.searchParams.get('type') ?? undefined;
        const source = url.searchParams.get('source') ?? undefined;
        const limit = Number.parseInt(url.searchParams.get('limit') ?? '50', 10);
        const offset = Number.parseInt(url.searchParams.get('offset') ?? '0', 10);
        const entries = await listUserDpEntries(env.DB, user.id, { type, source, limit, offset });
        return jsonResponse({ transactions: entries, limit, offset }, 200, request, env, { noStore: true });
      }

      if (pathname === '/api/wallet/catalog' && method === 'GET') {
        const [catalogRes, ownedRes] = await Promise.all([
          env.DB.prepare(`SELECT * FROM dp_spend_catalog WHERE active = 1 ORDER BY sort_order ASC`).all<{
            id: string;
            category: string;
            title: string;
            description: string;
            cost_dp: number;
            runtime_mode: string;
            consumable: number;
          }>(),
          env.DB.prepare(
            `SELECT catalog_item_id FROM dp_user_entitlements WHERE user_id = ? AND status = 'active'`,
          )
            .bind(user.id)
            .all<{ catalog_item_id: string }>(),
        ]);
        const ownedSet = new Set((ownedRes.results ?? []).map((r) => r.catalog_item_id));
        return jsonResponse(
          {
            items: (catalogRes.results ?? []).map((item) => ({
              id: item.id,
              category: item.category,
              title: item.title,
              description: item.description,
              costDp: Number(item.cost_dp),
              runtimeMode: item.runtime_mode,
              consumable: Boolean(item.consumable),
              owned: ownedSet.has(item.id),
            })),
          },
          200,
          request,
          env,
          { noStore: true },
        );
      }

      if (pathname === '/api/wallet/reconcile' && method === 'GET') {
        const report = await reconcileUserDpBalance(env.DB, user.id);
        return jsonResponse(report, 200, request, env, { noStore: true });
      }

      if (pathname === '/api/wallet/spend' && method === 'POST') {
        const body = await readJsonBody<{ itemId?: string; idempotencyKey?: string }>(request);
        if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
        const itemId = String(body.data.itemId ?? '').trim();
        if (!itemId) return jsonResponse({ error: 'itemId is required.' }, 400, request, env);
        const key = String(body.data.idempotencyKey ?? '').trim();
        if (!key) {
          return jsonResponse(
            { error: 'An idempotencyKey (min 6 chars) is required for DP spending to prevent double-debits.' },
            400,
            request,
            env,
            { noStore: true },
          );
        }
        const res = await spendDpOnCatalogItem(env.DB, {
          userId: user.id,
          itemId,
          idempotencyKey: key,
        });
        if (!res.ok) return jsonResponse({ error: res.error, code: res.code }, res.status, request, env, { noStore: true });
        return jsonResponse(
          {
            replayed: res.replayed,
            entry: res.entry,
            balance: res.balance,
            entitlementId: res.entitlementId ?? null,
          },
          res.replayed ? 200 : 201,
          request,
          env,
          { noStore: true },
        );
      }

      if (pathname === '/api/wallet/claim-contribution' && method === 'POST') {
        const body = await readJsonBody<{ contributionId?: string }>(request);
        if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
        const contributionId = String(body.data.contributionId ?? '').trim();
        if (!contributionId) return jsonResponse({ error: 'contributionId is required.' }, 400, request, env);

        const contrib = await env.DB.prepare(
          `SELECT id, user_id, contribution_type, verification_status, description
           FROM contributions WHERE id = ? LIMIT 1`,
        )
          .bind(contributionId)
          .first<{ id: string; user_id: string; contribution_type: string; verification_status: string; description: string }>();
        if (!contrib) return jsonResponse({ error: 'Contribution not found.' }, 404, request, env);
        if (contrib.user_id !== user.id) {
          return jsonResponse({ error: 'You can only claim DP for your own verified contributions.' }, 403, request, env);
        }
        if (contrib.verification_status !== 'maintainer_approved' && contrib.verification_status !== 'automatically_verified') {
          return jsonResponse(
            { error: 'Only maintainer-approved or automatically verified contributions earn DP.' },
            409,
            request,
            env,
          );
        }

        const rewardDp = computeContributionDp(contrib.contribution_type);
        const res = await awardDp(env.DB, {
          userId: user.id,
          policyKey: 'community_contribution',
          requestedAmount: rewardDp,
          sourceSystem: 'contributions',
          sourceEventId: contrib.id,
          idempotencyKey: `dp-contrib:${contrib.id}`,
          description: `Verified ${contrib.contribution_type}: ${contrib.description.slice(0, 100)}`,
          metadata: { contributionType: contrib.contribution_type, verificationStatus: contrib.verification_status },
          actorUserId: user.id,
          actorService: 'contribution_claim',
        });
        if (!res.ok) return jsonResponse({ error: res.error, code: res.code }, res.status, request, env, { noStore: true });
        return jsonResponse(
          { replayed: res.replayed, entry: res.entry, balance: res.balance },
          res.replayed ? 200 : 201,
          request,
          env,
          { noStore: true },
        );
      }

      return jsonResponse({ error: 'Unknown wallet route.' }, 404, request, env);
    } catch (err) {
      if (isMissingSchemaError(err)) return migrationPendingResponse(request, env, 'Draftwork Points Wallet (migration 0022)');
      throw err;
    }
  }

  // ---------------------------------------------------------------------------
  // 3. Admin Economy Control Routes (/api/admin/economy/*)
  // ---------------------------------------------------------------------------
  if (isAdminEconomy) {
    const { user, response } = await requireAuth();
    if (response || !user) return response!;
    const isModReview = /^\/api\/admin\/economy\/pending\/[^/]+\/review$/.test(pathname);
    if (isModReview) {
      if (user.platform_role !== 'admin' && user.platform_role !== 'moderator') {
        return jsonResponse({ error: 'Moderator or administrator role required.' }, 403, request, env, { noStore: true });
      }
    } else if (user.platform_role !== 'admin') {
      return jsonResponse({ error: 'Administrator role required.' }, 403, request, env, { noStore: true });
    }
    if (!env.DB) return migrationPendingResponse(request, env, 'Economy Administration (migration 0022)');

    try {
      if (pathname === '/api/admin/economy/overview' && method === 'GET') {
        const [totals, policies, pendingRes, fraudRes, auditRes, reputation, commerce, rewardEvents] = await Promise.all([
          env.DB.prepare(
            `SELECT
               COUNT(DISTINCT user_id) AS active_wallets,
               COUNT(*) AS total_entries,
               COALESCE(SUM(CASE WHEN transaction_type = 'earn' THEN amount ELSE 0 END), 0) AS total_earned,
               COALESCE(SUM(CASE WHEN transaction_type = 'spend' THEN ABS(amount) ELSE 0 END), 0) AS total_spent,
               COALESCE(SUM(CASE WHEN transaction_type = 'refund' THEN amount ELSE 0 END), 0) AS total_refunded,
               COALESCE(SUM(amount), 0) AS net_supply
             FROM draftwork_points_ledger`,
          ).first<{
            active_wallets: number;
            total_entries: number;
            total_earned: number;
            total_spent: number;
            total_refunded: number;
            net_supply: number;
          }>(),
          loadRewardPolicies(env.DB),
          env.DB.prepare(
            `SELECT p.id, p.user_id, u.username, p.policy_key, p.source_system, p.source_event_id,
                    p.proposed_dp, p.reason, p.status, p.reviewed_by_user_id, p.review_note,
                    p.created_at, p.updated_at
             FROM dp_pending_rewards p
             LEFT JOIN users u ON u.id = p.user_id
             WHERE p.status IN ('approved', 'pending')
             ORDER BY CASE p.status WHEN 'approved' THEN 0 ELSE 1 END, p.created_at ASC
             LIMIT 50`,
          ).all(),
          env.DB.prepare(
            `SELECT id, user_id, signal_type, severity, source_system, detail, status, created_at
             FROM dp_fraud_signals WHERE status = 'open' ORDER BY created_at DESC LIMIT 50`,
          ).all(),
          env.DB.prepare(
            `SELECT id, actor_user_id, actor_role, action, target_type, target_id, detail_json, created_at
             FROM economy_audit_log ORDER BY created_at DESC LIMIT 30`,
          ).all(),
          getReputationAdminSummary(env.DB),
          getDraftworkCommerceSummary(env.DB),
          listRewardEvents(env.DB, { limit: 40 }).catch(() => []),
        ]);

        return jsonResponse(
          {
            totals: {
              activeWallets: Number(totals?.active_wallets ?? 0),
              totalEntries: Number(totals?.total_entries ?? 0),
              totalEarned: Number(totals?.total_earned ?? 0),
              totalSpent: Number(totals?.total_spent ?? 0),
              totalRefunded: Number(totals?.total_refunded ?? 0),
              netSupply: Number(totals?.net_supply ?? 0),
            },
            policies: policies.map((p) => ({
              key: p.policy_key,
              label: p.label,
              sourceSystem: p.source_system,
              minDp: Number(p.min_dp),
              maxDp: Number(p.max_dp),
              defaultDp: Number(p.default_dp),
              dailyCap: Number(p.daily_cap),
              weeklyCap: Number(p.weekly_cap),
              active: Boolean(p.active),
            })),
            pendingRewards: pendingRes.results ?? [],
            rewardEvents,
            fraudSignals: fraudRes.results ?? [],
            auditLog: auditRes.results ?? [],
            reputation,
            commerce,
          },
          200,
          request,
          env,
          { noStore: true },
        );
      }

      if (pathname === '/api/admin/economy/policies' && method === 'GET') {
        const policies = await loadRewardPolicies(env.DB);
        return jsonResponse({ policies }, 200, request, env, { noStore: true });
      }

      const policyMatch = pathname.match(/^\/api\/admin\/economy\/policies\/([^/]+)$/);
      if (policyMatch && method === 'PATCH') {
        const key = decodeURIComponent(policyMatch[1]);
        const current = await env.DB.prepare(`SELECT * FROM dp_reward_policies WHERE policy_key = ? LIMIT 1`)
          .bind(key)
          .first<{ policy_key: string; min_dp: number; max_dp: number; default_dp: number; daily_cap: number; weekly_cap: number; active: number }>();
        if (!current) return jsonResponse({ error: 'Reward policy not found.' }, 404, request, env);
        const body = await readJsonBody<{
          defaultDp?: number;
          dailyCap?: number;
          weeklyCap?: number;
          active?: boolean;
        }>(request);
        if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
        const nextDefault =
          body.data.defaultDp !== undefined ? Math.trunc(Number(body.data.defaultDp)) : Number(current.default_dp);
        if (nextDefault < Number(current.min_dp) || nextDefault > Number(current.max_dp)) {
          return jsonResponse(
            { error: `defaultDp must stay within policy bounds (${current.min_dp}–${current.max_dp} DP).` },
            400,
            request,
            env,
          );
        }
        const nextDaily = body.data.dailyCap !== undefined ? Math.max(10, Math.min(2000, Math.trunc(Number(body.data.dailyCap)))) : Number(current.daily_cap);
        const nextWeekly = body.data.weeklyCap !== undefined ? Math.max(nextDaily, Math.min(10000, Math.trunc(Number(body.data.weeklyCap)))) : Math.max(nextDaily, Number(current.weekly_cap));
        const nextActive = body.data.active !== undefined ? (body.data.active ? 1 : 0) : Number(current.active);
        await env.DB.prepare(
          `UPDATE dp_reward_policies
           SET default_dp = ?, daily_cap = ?, weekly_cap = ?, active = ?, updated_by_user_id = ?, updated_at = ?
           WHERE policy_key = ?`,
        )
          .bind(nextDefault, nextDaily, nextWeekly, nextActive, user.id, new Date().toISOString(), key)
          .run();
        await logEconomyAudit(env.DB, {
          actorUserId: user.id,
          actorRole: user.platform_role,
          action: 'dp.policy.update',
          targetType: 'dp_reward_policy',
          targetId: key,
          detail: { defaultDp: nextDefault, dailyCap: nextDaily, weeklyCap: nextWeekly, active: Boolean(nextActive) },
        });
        return jsonResponse({ ok: true, policyKey: key, defaultDp: nextDefault, dailyCap: nextDaily, weeklyCap: nextWeekly, active: Boolean(nextActive) }, 200, request, env, { noStore: true });
      }

      if (pathname === '/api/admin/economy/adjust' && method === 'POST') {
        const body = await readJsonBody<{
          userId?: string;
          username?: string;
          amount?: number;
          reason?: string;
          idempotencyKey?: string;
        }>(request);
        if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
        const target = body.data.userId
          ? await env.DB.prepare(`SELECT id FROM users WHERE id = ?`).bind(body.data.userId).first<{ id: string }>()
          : body.data.username
            ? await env.DB.prepare(`SELECT id FROM users WHERE LOWER(username) = LOWER(?)`).bind(body.data.username).first<{ id: string }>()
            : null;
        if (!target) return jsonResponse({ error: 'Target user not found.' }, 404, request, env);
        const res = await adminAdjustDp(env.DB, {
          targetUserId: target.id,
          amount: Number(body.data.amount),
          reason: String(body.data.reason ?? ''),
          idempotencyKey: String(body.data.idempotencyKey ?? `admin-adj-${crypto.randomUUID()}`),
          actorUserId: user.id,
        });
        if (!res.ok) return jsonResponse({ error: res.error, code: res.code }, res.status, request, env, { noStore: true });
        return jsonResponse(res, res.replayed ? 200 : 201, request, env, { noStore: true });
      }

      if (pathname === '/api/admin/economy/reverse' && method === 'POST') {
        const body = await readJsonBody<{
          entryId?: string;
          kind?: 'reversal' | 'refund';
          reason?: string;
          idempotencyKey?: string;
        }>(request);
        if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
        const entryId = String(body.data.entryId ?? '').trim();
        if (!entryId) return jsonResponse({ error: 'entryId is required.' }, 400, request, env);
        const res = await reverseDpEntry(env.DB, {
          originalEntryId: entryId,
          actorUserId: user.id,
          actorRole: user.platform_role,
          kind: body.data.kind,
          reason: String(body.data.reason ?? 'Administrative reversal'),
          idempotencyKey: body.data.idempotencyKey,
        });
        if (!res.ok) return jsonResponse({ error: res.error, code: res.code }, res.status, request, env, { noStore: true });
        return jsonResponse(res, res.replayed ? 200 : 201, request, env, { noStore: true });
      }

      const pendingMatch = pathname.match(/^\/api\/admin\/economy\/pending\/([^/]+)\/review$/);
      if (pendingMatch && method === 'POST') {
        const pendingId = decodeURIComponent(pendingMatch[1]);
        const row = await env.DB.prepare(`SELECT * FROM dp_pending_rewards WHERE id = ? LIMIT 1`)
          .bind(pendingId)
          .first<{
            id: string;
            user_id: string;
            policy_key: string;
            source_system: string;
            source_event_id: string;
            proposed_dp: number;
            reason: string;
            status: string;
            reviewed_by_user_id: string | null;
          }>();
        if (!row) return jsonResponse({ error: 'Pending reward not found.' }, 404, request, env);
        const resumingApproval = row.status === 'approved';
        if (row.status !== 'pending' && !resumingApproval) {
          return jsonResponse({ error: `Reward already ${row.status}.` }, 409, request, env);
        }
        if (row.user_id === user.id) {
          return jsonResponse({ error: 'Reviewers cannot approve their own pending reward.' }, 403, request, env);
        }
        const body = await readJsonBody<{ decision?: 'approve' | 'reject'; note?: string }>(request);
        if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env);
        const now = new Date().toISOString();
        const note = String(body.data.note ?? '').slice(0, 240);
        if (resumingApproval) {
          // A prior request may have claimed the row and then been interrupted before
          // finalizing the ledger/status pair. Resume only the original reviewer's
          // approval, or allow a platform admin to recover it. Never reinterpret an
          // approved row as a rejection.
          if (body.data.decision !== 'approve') {
            return jsonResponse({ error: 'This reward is already approved and can only be resumed as an approval.' }, 409, request, env, { noStore: true });
          }
          if (!row.reviewed_by_user_id) {
            return jsonResponse({ error: 'This approved reward has no recorded reviewer and requires administrator review.' }, 409, request, env, { noStore: true });
          }
          if (row.reviewed_by_user_id !== user.id && user.platform_role !== 'admin') {
            return jsonResponse({ error: 'Only the original reviewer or a platform administrator can resume this approval.' }, 403, request, env, { noStore: true });
          }
        }
        if (body.data.decision === 'reject') {
          if (resumingApproval) {
            return jsonResponse({ error: 'An approved reward cannot be changed to rejected.' }, 409, request, env, { noStore: true });
          }
          const rejectRes = await env.DB.prepare(
            `UPDATE dp_pending_rewards
             SET status = 'rejected', reviewed_by_user_id = ?, review_note = ?, updated_at = ?
             WHERE id = ? AND status = 'pending'`,
          )
            .bind(user.id, note, now, row.id)
            .run();
          if (Number(rejectRes.meta?.changes ?? 0) !== 1) {
            return jsonResponse({ error: 'Pending reward was already reviewed by another action.' }, 409, request, env, { noStore: true });
          }
          return jsonResponse({ ok: true, status: 'rejected' }, 200, request, env, { noStore: true });
        }
        if (body.data.decision !== 'approve') {
          return jsonResponse({ error: 'decision must be approve or reject.' }, 400, request, env);
        }
        // Atomically claim a pending row. An already-approved row reaches this
        // route only through the narrowly authorized recovery path above.
        if (!resumingApproval) {
          const claimRes = await env.DB.prepare(
            `UPDATE dp_pending_rewards
             SET status = 'approved', reviewed_by_user_id = ?, review_note = ?, updated_at = ?
             WHERE id = ? AND status = 'pending'`,
          )
            .bind(user.id, note, now, row.id)
            .run();
          if (Number(claimRes.meta?.changes ?? 0) !== 1) {
            return jsonResponse({ error: 'Pending reward was already claimed or reviewed by another action.' }, 409, request, env, { noStore: true });
          }
        }
        const awarded = await awardDp(env.DB, {
          userId: row.user_id,
          policyKey: row.policy_key as Parameters<typeof awardDp>[1]['policyKey'],
          requestedAmount: Number(row.proposed_dp),
          sourceSystem: row.source_system as Parameters<typeof awardDp>[1]['sourceSystem'],
          sourceEventId: row.source_event_id,
          idempotencyKey: `dp-pending:${row.id}`,
          description: row.reason,
          actorUserId: resumingApproval ? row.reviewed_by_user_id : user.id,
          actorService: 'pending_reward_approval',
        });
        if (!awarded.ok) {
          // Only a newly claimed row may return to pending. A resumed approval
          // keeps its original reviewer and approval lock when a temporary policy
          // or quota failure prevents issuance.
          if (!resumingApproval) {
            await env.DB.prepare(
              `UPDATE dp_pending_rewards SET status = 'pending', updated_at = ? WHERE id = ? AND status = 'approved'`,
            )
              .bind(new Date().toISOString(), row.id)
              .run();
          }
          return jsonResponse({ error: awarded.error, code: awarded.code }, awarded.status, request, env, { noStore: true });
        }
        const finalizeRes = await env.DB.prepare(
          `UPDATE dp_pending_rewards SET status = 'issued', issued_entry_id = ?, updated_at = ? WHERE id = ? AND status = 'approved'`,
        )
          .bind(awarded.entry.id, now, row.id)
          .run();
        if (Number(finalizeRes.meta?.changes ?? 0) !== 1) {
          // Concurrent recovery may have finalized the same idempotent ledger
          // entry first. Treat that as success; otherwise leave an actionable
          // conflict rather than reporting a status transition that did not happen.
          const current = await env.DB.prepare(
            'SELECT status, issued_entry_id FROM dp_pending_rewards WHERE id = ? LIMIT 1',
          ).bind(row.id).first<{ status: string; issued_entry_id: string | null }>();
          if (current?.status !== 'issued' || current.issued_entry_id !== awarded.entry.id) {
            return jsonResponse({ error: 'The DP entry was recorded but the pending reward status still needs recovery. Retry the approval to reconcile it.' }, 409, request, env, { noStore: true });
          }
        }
        return jsonResponse({ ok: true, status: 'issued', entry: awarded.entry }, 200, request, env, { noStore: true });
      }

      if (pathname === '/api/admin/economy/events' && method === 'GET') {
        const url = new URL(request.url);
        const status = url.searchParams.get('status') ?? undefined;
        const limit = Number.parseInt(url.searchParams.get('limit') ?? '50', 10);
        const offset = Number.parseInt(url.searchParams.get('offset') ?? '0', 10);
        const events = await listRewardEvents(env.DB, { status, limit, offset });
        return jsonResponse({ events, limit, offset }, 200, request, env, { noStore: true });
      }

      const eventRetryMatch = pathname.match(/^\/api\/admin\/economy\/events\/([^/]+)\/retry$/);
      if (eventRetryMatch && method === 'POST') {
        const eventId = decodeURIComponent(eventRetryMatch[1]);
        const res = await retryRewardEvent(env.DB, {
          eventId,
          actorUserId: user.id,
          actorRole: user.platform_role,
        });
        if (!res.ok) {
          return jsonResponse(
            { error: res.error, code: res.code, eventStatus: res.eventStatus },
            res.status,
            request,
            env,
            { noStore: true },
          );
        }
        return jsonResponse(res, 200, request, env, { noStore: true });
      }

      if (pathname === '/api/admin/economy/reconcile' && method === 'GET') {
        const url = new URL(request.url);
        const afterUserId = url.searchParams.get('afterUserId') ?? '';
        const limit = Number.parseInt(url.searchParams.get('limit') ?? '100', 10);
        const result = await reconcileAllDpBalances(env.DB, {
          afterUserId,
          limit: Number.isFinite(limit) ? limit : 100,
        });
        return jsonResponse(result, 200, request, env, { noStore: true });
      }

      return jsonResponse({ error: 'Unknown economy admin route.' }, 404, request, env);
    } catch (err) {
      if (isMissingSchemaError(err)) return migrationPendingResponse(request, env, 'Economy Administration (migration 0022)');
      throw err;
    }
  }

  return null;
}
