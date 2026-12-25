import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import worker from './index.ts';
import { awardDp, createLegacyMigrationPreview, executeLegacyMigrationBatch, reconcileUserDpBalance } from './dpService.ts';
import { DP_MIGRATION_APPROVAL_PHRASE } from '../../src/lib/unifiedEconomy.ts';
import type { D1Database, D1PreparedStatement, D1Result, Env } from './types.ts';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as {
  DatabaseSync: new (filename: string) => {
    exec(sql: string): void;
    prepare(sql: string): {
      all(...params: unknown[]): Record<string, unknown>[];
      get(...params: unknown[]): Record<string, unknown> | undefined;
      run(...params: unknown[]): { changes: number };
    };
    close(): void;
  };
};

class Statement implements D1PreparedStatement {
  constructor(
    private readonly raw: InstanceType<typeof DatabaseSync>,
    private readonly query: string,
    private readonly params: unknown[],
  ) {}

  bind(...values: unknown[]): D1PreparedStatement {
    return new Statement(this.raw, this.query, values);
  }

  async all<T = unknown>(): Promise<{ results: T[] }> {
    return { results: this.raw.prepare(this.query).all(...this.params) as T[] };
  }

  async first<T = unknown>(): Promise<T | null> {
    return (this.raw.prepare(this.query).get(...this.params) ?? null) as T | null;
  }

  async run(): Promise<{ success: boolean; meta: Record<string, unknown> }> {
    const info = this.raw.prepare(this.query).run(...this.params);
    return { success: true, meta: { changes: info.changes } };
  }
}

class SqliteD1 implements D1Database {
  public readonly raw: InstanceType<typeof DatabaseSync>;

  constructor(options: { include0022?: boolean } = {}) {
    const include0022 = options.include0022 !== false;
    this.raw = new DatabaseSync(':memory:');
    this.raw.exec('PRAGMA foreign_keys = ON;');
    const migrationsDir = path.resolve(process.cwd(), 'database/migrations');
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .filter((f) => include0022 || !f.startsWith('0022_'))
      .sort();
    for (const file of files) {
      this.raw.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
    }
    this.raw.exec(fs.readFileSync(path.resolve(process.cwd(), 'database/seed.sql'), 'utf8'));
  }

  prepare(query: string): D1PreparedStatement {
    return new Statement(this.raw, query, []);
  }

  async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
    this.raw.exec('BEGIN');
    try {
      const results: D1Result<T>[] = [];
      for (const stmt of statements) {
        const res = await stmt.run();
        results.push({ results: [], success: res.success, meta: res.meta });
      }
      this.raw.exec('COMMIT');
      return results;
    } catch (err) {
      this.raw.exec('ROLLBACK');
      throw err;
    }
  }

  close(): void {
    this.raw.close();
  }
}

function makeEnv(db: D1Database): Env {
  return {
    DB: db,
    ALLOWED_ORIGINS: 'https://draftwork-ewr.pages.dev',
    ENVIRONMENT: 'test',
  } as Env;
}

async function reqJson(
  env: Env,
  pathname: string,
  init: { method?: string; token?: string; body?: unknown; ip?: string } = {},
): Promise<{ status: number; data: Record<string, any> }> {
  const headers: Record<string, string> = {
    Origin: 'https://draftwork-ewr.pages.dev',
    'CF-Connecting-IP': init.ip ?? '203.0.113.50',
  };
  if (init.token) headers.Authorization = `Bearer ${init.token}`;
  let body: string | undefined;
  if (init.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(init.body);
  }
  const request = new Request(`https://draftwork-api.test${pathname}`, {
    method: init.method ?? 'GET',
    headers,
    body,
  });
  const response = await worker.fetch(request, env);
  const data = (await response.json()) as Record<string, any>;
  return { status: response.status, data };
}

let nextIp = 120;
async function registerAndLogin(
  env: Env,
  username: string,
  displayName: string,
  email: string,
  password = 'SafePassword!1234',
): Promise<{ token: string; user: Record<string, any> }> {
  const ip = `203.0.113.${nextIp++}`;
  const reg = await reqJson(env, '/api/auth/register', {
    method: 'POST',
    ip,
    body: { username, displayName, email, password },
  });
  assert.equal(reg.status, 201, `register failed for ${username}: ${JSON.stringify(reg.data)}`);
  const login = await reqJson(env, '/api/auth/login', {
    method: 'POST',
    ip,
    body: { email, password },
  });
  assert.equal(login.status, 200, `login failed for ${username}: ${JSON.stringify(login.data)}`);
  return { token: login.data.token, user: login.data.user };
}

test('unmigrated DB (0001-0021 without 0022) returns honest 501 migration_pending on wallet/admin routes while overview works', async () => {
  const db = new SqliteD1({ include0022: false });
  const env = makeEnv(db);
  try {
    const overview = await reqJson(env, '/api/economy/overview');
    assert.equal(overview.status, 200);
    assert.equal(overview.data.currency.code, 'DP');
    assert.equal(overview.data.monetization.paymentProviderConfigured, false);
    assert.equal(overview.data.rewardPolicies.length, 8);

    const admin = await registerAndLogin(env, 'dp-pre-admin', 'Pre Admin', 'dp_pre_admin@example.com');
    db.raw.prepare("UPDATE users SET platform_role = 'admin' WHERE id = ?").run(admin.user.id);

    const wallet = await reqJson(env, '/api/wallet', { token: admin.token });
    assert.equal(wallet.status, 501);
    assert.equal(wallet.data.status, 'migration_pending');

    const adminEco = await reqJson(env, '/api/admin/economy/overview', { token: admin.token });
    assert.equal(adminEco.status, 501);
    assert.equal(adminEco.data.status, 'migration_pending');
  } finally {
    db.close();
  }
});

test('authorization boundaries: 401 unauthenticated, 403 ordinary user & moderator restrictions', async () => {
  const db = new SqliteD1();
  const env = makeEnv(db);
  try {
    assert.equal((await reqJson(env, '/api/wallet')).status, 401);
    assert.equal((await reqJson(env, '/api/wallet/spend', { method: 'POST', body: { itemId: 'webhook_quota_pack', idempotencyKey: 'key-1234' } })).status, 401);
    assert.equal((await reqJson(env, '/api/admin/economy/overview')).status, 401);

    const user = await registerAndLogin(env, 'dp-auth-u', 'Regular User', 'dp_auth_u@example.com');
    const mod = await registerAndLogin(env, 'dp-auth-m', 'Mod User', 'dp_auth_m@example.com');
    const admin = await registerAndLogin(env, 'dp-auth-a', 'Admin User', 'dp_auth_a@example.com');
    db.raw.prepare("UPDATE users SET platform_role = 'moderator' WHERE id = ?").run(mod.user.id);
    db.raw.prepare("UPDATE users SET platform_role = 'admin' WHERE id = ?").run(admin.user.id);

    assert.equal((await reqJson(env, '/api/admin/economy/overview', { token: user.token })).status, 403);
    assert.equal((await reqJson(env, '/api/admin/economy/overview', { token: mod.token })).status, 403);
    assert.equal((await reqJson(env, '/api/admin/economy/adjust', { method: 'POST', token: mod.token, body: { userId: user.user.id, amount: 10, reason: 'unauthorized attempt' } })).status, 403);
    assert.equal((await reqJson(env, '/api/admin/economy/overview', { token: admin.token })).status, 200);

    // Moderator self-approval block on pending reward
    db.raw.prepare(
      `INSERT INTO dp_pending_rewards (id, user_id, policy_key, source_system, source_event_id, proposed_dp, reason, status, created_at, updated_at)
       VALUES ('pend-self', ?, 'community_contribution', 'contributions', 'ev-self', 15, 'Self review test', 'pending', '2026-12-24T00:00:00Z', '2026-12-24T00:00:00Z')`,
    ).run(mod.user.id);
    const selfRes = await reqJson(env, '/api/admin/economy/pending/pend-self/review', {
      method: 'POST',
      token: mod.token,
      body: { decision: 'approve', note: 'trying self approve' },
    });
    assert.equal(selfRes.status, 403);

    // Admin can approve mod's pending reward
    const okRes = await reqJson(env, '/api/admin/economy/pending/pend-self/review', {
      method: 'POST',
      token: admin.token,
      body: { decision: 'approve', note: 'verified' },
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.data.status, 'issued');
    assert.equal(okRes.data.entry.amount, 15);
  } finally {
    db.close();
  }
});

test('earn, clamping, atomic concurrent spends, idempotency, non-consumable guard, provider block, refund & reversal', async () => {
  const db = new SqliteD1();
  const env = makeEnv(db);
  try {
    const user = await registerAndLogin(env, 'dp-spend-u', 'Spend User', 'dp_spend_u@example.com');
    const admin = await registerAndLogin(env, 'dp-spend-a', 'Spend Admin', 'dp_spend_a@example.com');
    db.raw.prepare("UPDATE users SET platform_role = 'admin' WHERE id = ?").run(admin.user.id);

    // Clamping: request 999 on community_contribution (max 25) clamps to 25
    const clamped = await awardDp(db, {
      userId: user.user.id,
      policyKey: 'community_contribution',
      requestedAmount: 999,
      sourceSystem: 'contributions',
      sourceEventId: 'clamp-1',
      idempotencyKey: 'dp-clamp-1',
      description: 'Test clamp',
      actorService: 'test',
    });
    assert.equal(clamped.ok, true);
    if (clamped.ok) assert.equal(clamped.entry.amount, 25);

    // Admin adjustment adds 35 DP (total 60 DP) with reason required
    const badAdj = await reqJson(env, '/api/admin/economy/adjust', {
      method: 'POST',
      token: admin.token,
      body: { userId: user.user.id, amount: 35, reason: 'short' },
    });
    assert.equal(badAdj.status, 400);

    const overAdj = await reqJson(env, '/api/admin/economy/adjust', {
      method: 'POST',
      token: admin.token,
      body: { userId: user.user.id, amount: 99999, reason: 'way too large adjustment' },
    });
    assert.equal(overAdj.status, 400);

    const goodAdj = await reqJson(env, '/api/admin/economy/adjust', {
      method: 'POST',
      token: admin.token,
      body: { userId: user.user.id, amount: 35, reason: 'Initial QA wallet funding', idempotencyKey: 'adj-qa-fund-1' },
    });
    assert.equal(goodAdj.status, 201);
    assert.equal(goodAdj.data.balance.availableBalance, 60);

    // Missing idempotencyKey rejected
    const noKey = await reqJson(env, '/api/wallet/spend', {
      method: 'POST',
      token: user.token,
      body: { itemId: 'webhook_quota_pack' },
    });
    assert.equal(noKey.status, 400);

    // External provider item blocked with 501
    const cloudBlock = await reqJson(env, '/api/wallet/spend', {
      method: 'POST',
      token: user.token,
      body: { itemId: 'cloud_compute_reservation', idempotencyKey: 'spend-cloud-1' },
    });
    assert.equal(cloudBlock.status, 501);
    assert.equal(cloudBlock.data.code, 'provider_unconfigured');

    // Concurrent spends: 60 DP balance, 5 concurrent spends of 20 DP -> at most 3 succeed, ZERO negative balance
    const concurrentResults = await Promise.all(
      [1, 2, 3, 4, 5].map((i) =>
        reqJson(env, '/api/wallet/spend', {
          method: 'POST',
          token: user.token,
          body: { itemId: 'webhook_quota_pack', idempotencyKey: `conc-spend-${i}`, costDp: 1 }, // client costDp ignored
        }),
      ),
    );
    const successes = concurrentResults.filter((r) => r.status === 201);
    const failures = concurrentResults.filter((r) => r.status === 409 && r.data.code === 'insufficient_dp');
    assert.equal(successes.length, 3);
    assert.equal(failures.length, 2);

    const recAfterConc = await reconcileUserDpBalance(db, user.user.id);
    assert.equal(recAfterConc.ledger.availableBalance, 0);
    assert.equal(recAfterConc.cachedBalance, 0);
    assert.equal(recAfterConc.inSync, true);
    assert.equal(recAfterConc.ledger.invariantOk, true);

    // Idempotency replay returns 200 replayed: true without charging again
    const replay = await reqJson(env, '/api/wallet/spend', {
      method: 'POST',
      token: user.token,
      body: { itemId: 'webhook_quota_pack', idempotencyKey: 'conc-spend-1' },
    });
    assert.equal(replay.status, 200);
    assert.equal(replay.data.replayed, true);

    // Refund first spend -> balance back to 20, entitlement marked refunded
    const firstSpendId = successes[0].data.entry.id;
    const refund = await reqJson(env, '/api/admin/economy/reverse', {
      method: 'POST',
      token: admin.token,
      body: { entryId: firstSpendId, kind: 'refund', reason: 'Test refund of webhook pack' },
    });
    assert.equal(refund.status, 201);
    assert.equal(refund.data.balance.availableBalance, 20);

    const entRow = db.raw
      .prepare('SELECT status FROM dp_user_entitlements WHERE ledger_entry_id = ?')
      .get(firstSpendId) as { status: string };
    assert.equal(entRow.status, 'refunded');

    // Double reversal blocked
    const dupRev = await reqJson(env, '/api/admin/economy/reverse', {
      method: 'POST',
      token: admin.token,
      body: { entryId: firstSpendId, kind: 'refund', reason: 'Duplicate refund attempt' },
    });
    assert.equal(dupRev.status, 409);
    assert.equal(dupRev.data.code, 'already_reversed');

    // Non-consumable duplicate guard: grant 100 DP, buy profile_accent_pack (40 DP) twice
    await reqJson(env, '/api/admin/economy/adjust', {
      method: 'POST',
      token: admin.token,
      body: { userId: user.user.id, amount: 100, reason: 'Fund non-consumable test', idempotencyKey: 'adj-noncon-1' },
    });
    const buy1 = await reqJson(env, '/api/wallet/spend', {
      method: 'POST',
      token: user.token,
      body: { itemId: 'profile_accent_pack', idempotencyKey: 'buy-accent-1' },
    });
    assert.equal(buy1.status, 201);
    const buy2 = await reqJson(env, '/api/wallet/spend', {
      method: 'POST',
      token: user.token,
      body: { itemId: 'profile_accent_pack', idempotencyKey: 'buy-accent-2' },
    });
    assert.equal(buy2.status, 409);
    assert.equal(buy2.data.code, 'already_owned');

    // Append-only triggers block UPDATE/DELETE on draftwork_points_ledger and economy_audit_log
    assert.throws(() => {
      db.raw.prepare('UPDATE draftwork_points_ledger SET amount = 9999 WHERE id = ?').run(firstSpendId);
    });
    assert.throws(() => {
      db.raw.prepare('DELETE FROM draftwork_points_ledger WHERE id = ?').run(firstSpendId);
    });
    assert.throws(() => {
      db.raw.prepare("UPDATE economy_audit_log SET action = 'tampered'").run();
    });
    assert.throws(() => {
      db.raw.prepare('DELETE FROM economy_audit_log').run();
    });
  } finally {
    db.close();
  }
});

test('daily cap, policy update bounds, and burst fraud signals', async () => {
  const db = new SqliteD1();
  const env = makeEnv(db);
  try {
    const user = await registerAndLogin(env, 'dp-cap-u', 'Cap User', 'dp_cap_u@example.com');
    const admin = await registerAndLogin(env, 'dp-cap-a', 'Cap Admin', 'dp_cap_a@example.com');
    db.raw.prepare("UPDATE users SET platform_role = 'admin' WHERE id = ?").run(admin.user.id);

    // Policy bounds validation: gaming_mission is 2-10 DP
    const badPolicy = await reqJson(env, '/api/admin/economy/policies/gaming_mission', {
      method: 'PATCH',
      token: admin.token,
      body: { defaultDp: 999 },
    });
    assert.equal(badPolicy.status, 400);

    const okPolicy = await reqJson(env, '/api/admin/economy/policies/gaming_mission', {
      method: 'PATCH',
      token: admin.token,
      body: { defaultDp: 7, active: true },
    });
    assert.equal(okPolicy.status, 200);
    assert.equal(okPolicy.data.defaultDp, 7);

    // Award 6 community contributions (25 DP each = 150 DP) — hits daily cap on 7th and records burst fraud signal
    for (let i = 1; i <= 6; i += 1) {
      const r = await awardDp(db, {
        userId: user.user.id,
        policyKey: 'community_contribution',
        requestedAmount: 25,
        sourceSystem: 'contributions',
        sourceEventId: `cap-ev-${i}`,
        idempotencyKey: `cap-key-${i}`,
        description: `Cap award ${i}`,
        actorService: 'test',
      });
      assert.equal(r.ok, true);
    }
    const capped = await awardDp(db, {
      userId: user.user.id,
      policyKey: 'community_contribution',
      requestedAmount: 25,
      sourceSystem: 'contributions',
      sourceEventId: 'cap-ev-7',
      idempotencyKey: 'cap-key-7',
      description: 'Over daily cap',
      actorService: 'test',
    });
    assert.equal(capped.ok, false);
    if (!capped.ok) assert.equal(capped.code, 'daily_cap_reached');

    const signals = db.raw
      .prepare('SELECT signal_type FROM dp_fraud_signals WHERE user_id = ?')
      .all(user.user.id) as { signal_type: string }[];
    assert.ok(signals.some((s) => s.signal_type === 'earn_velocity_burst'));
    assert.ok(signals.some((s) => s.signal_type === 'daily_earn_cap_hit'));

    // Pause policy blocks new awards
    await reqJson(env, '/api/admin/economy/policies/community_contribution', {
      method: 'PATCH',
      token: admin.token,
      body: { active: false },
    });
    const paused = await awardDp(db, {
      userId: admin.user.id,
      policyKey: 'community_contribution',
      requestedAmount: 10,
      sourceSystem: 'contributions',
      sourceEventId: 'paused-ev',
      idempotencyKey: 'paused-key',
      description: 'Should fail while paused',
      actorService: 'test',
    });
    assert.equal(paused.ok, false);
    if (!paused.ok) assert.equal(paused.code, 'policy_paused');
  } finally {
    db.close();
  }
});

test('legacy conversion preview is dry-run, execute requires phrase, global idempotency blocks cross-batch double-conversion, PR untouched', async () => {
  const db = new SqliteD1();
  const env = makeEnv(db);
  try {
    const user = await registerAndLogin(env, 'dp-mig-u', 'Mig User', 'dp_mig_u@example.com');
    const admin = await registerAndLogin(env, 'dp-mig-a', 'Mig Admin', 'dp_mig_a@example.com');
    db.raw.prepare("UPDATE users SET platform_role = 'admin' WHERE id = ?").run(admin.user.id);

    // Seed legacy DWC (100), GP (200), NP (50), and independent PR (75)
    db.raw.prepare(
      `INSERT INTO credit_ledger_entries (id, user_id, kind, delta, reason, reference_type, reference_id, note, idempotency_key, created_by_user_id, created_at)
       VALUES ('cle-m1', ?, 'earn', 100, 'verified_contribution', 'contribution', 'c-1', 'seed dwc', 'seed-dwc-m1', ?, '2026-01-01T00:00:00Z')`,
    ).run(user.user.id, admin.user.id);
    db.raw.prepare(
      `INSERT INTO gaming_missions (id, slug, title, track, difficulty, summary, description, points_reward, season_id, created_by_user_id, created_at)
       VALUES ('gm-m1', 'mig-mission', 'Mig Mission', 'engineering', 'advanced', 'Sum', 'Desc text', 200, '2026-s1', ?, '2026-01-01T00:00:00Z')`,
    ).run(admin.user.id);
    db.raw.prepare(
      `INSERT INTO gaming_submissions (id, mission_id, user_id, summary, evidence_url, status, created_at)
       VALUES ('gs-m1', 'gm-m1', ?, 'Sub', 'https://example.com', 'accepted', '2026-01-01T00:00:00Z')`,
    ).run(user.user.id);
    db.raw.prepare(
      `INSERT INTO gaming_points_ledger (id, user_id, delta, track, season_id, mission_id, submission_id, reason, idempotency_key, created_at)
       VALUES ('gpl-m1', ?, 200, 'engineering', '2026-s1', 'gm-m1', 'gs-m1', 'seed gp', 'seed-gp-m1', '2026-01-01T00:00:00Z')`,
    ).run(user.user.id);
    db.raw.prepare(
      `INSERT INTO nysor_quests (id, slug, title, specialization, difficulty, target_min_rank, target_max_rank, objective, context, expected_outcome, verification_requirements, reward_points, created_by_user_id, created_at)
       VALUES ('nq-m1', 'mig-quest', 'Mig Quest', 'graphs', 'intermediate', 'recruit', 'initiate', 'Obj', 'Ctx', 'Out', 'Peer', 50, ?, '2026-01-01T00:00:00Z')`,
    ).run(admin.user.id);
    db.raw.prepare(
      `INSERT INTO nysor_quest_submissions (id, quest_id, user_id, summary, evidence_url, status, created_at)
       VALUES ('nqs-m1', 'nq-m1', ?, 'Sub', 'https://example.com', 'accepted', '2026-01-01T00:00:00Z')`,
    ).run(user.user.id);
    db.raw.prepare(
      `INSERT INTO nysor_progression_ledger (id, user_id, delta, specialization, difficulty, quest_id, submission_id, reason, idempotency_key, created_at)
       VALUES ('npl-m1', ?, 50, 'graphs', 'intermediate', 'nq-m1', 'nqs-m1', 'seed np', 'seed-np-m1', '2026-01-01T00:00:00Z')`,
    ).run(user.user.id);
    db.raw.prepare(
      `INSERT INTO reputation_ledger (id, user_id, guild_id, squad_id, entry_type, category, source_type, source_id, amount, reason, idempotency_key, reverses_entry_id, created_by_user_id, created_at)
       VALUES ('rep-m1', ?, NULL, NULL, 'award', 'challenge_solver', 'probe', 'p-1', 75, 'seed pr', 'seed-pr-m1', NULL, ?, '2026-01-01T00:00:00Z')`,
    ).run(user.user.id, admin.user.id);

    // Dry-run preview (balanced: 1:1 DWC=100, 1:20 GP=10, 1:5 NP=10 => 120 DP total)
    const preview = await createLegacyMigrationPreview(db, {
      actorUserId: admin.user.id,
      dwc: { numerator: 1, denominator: 1 },
      gp: { numerator: 1, denominator: 20 },
      np: { numerator: 1, denominator: 5 },
    });
    assert.equal(preview.totals.projectedTotalDp, 120);
    const ledgerCountBefore = db.raw.prepare('SELECT COUNT(*) AS cnt FROM draftwork_points_ledger').get() as { cnt: number };
    assert.equal(Number(ledgerCountBefore.cnt), 0);

    // Missing/wrong approval phrase rejected
    const blocked = await executeLegacyMigrationBatch(db, {
      batchId: preview.batchId,
      approvalPhrase: 'WRONG_PHRASE',
      approvalNote: 'nope',
      actorUserId: admin.user.id,
    });
    assert.equal(blocked.ok, false);
    if (!blocked.ok) assert.equal(blocked.code, 'approval_required');

    // Execute with exact approval phrase
    const exec1 = await executeLegacyMigrationBatch(db, {
      batchId: preview.batchId,
      approvalPhrase: DP_MIGRATION_APPROVAL_PHRASE,
      approvalNote: 'Approved batch 1',
      actorUserId: admin.user.id,
    });
    assert.equal(exec1.ok, true);
    if (exec1.ok) {
      assert.equal(exec1.migratedEntries, 3);
      assert.equal(exec1.replayedEntries, 0);
      assert.equal(exec1.totalDpMigrated, 120);
    }

    // Same batch re-execution blocked
    const reExec = await executeLegacyMigrationBatch(db, {
      batchId: preview.batchId,
      approvalPhrase: DP_MIGRATION_APPROVAL_PHRASE,
      approvalNote: 'Retry',
      actorUserId: admin.user.id,
    });
    assert.equal(reExec.ok, false);
    if (!reExec.ok) assert.equal(reExec.code, 'already_executed');

    // Second preview batch replays globally via legacy-mig-v1:${userId}:${currency} with 0 new DP minted
    const preview2 = await createLegacyMigrationPreview(db, {
      actorUserId: admin.user.id,
      dwc: { numerator: 1, denominator: 1 },
      gp: { numerator: 1, denominator: 20 },
      np: { numerator: 1, denominator: 5 },
    });
    const exec2 = await executeLegacyMigrationBatch(db, {
      batchId: preview2.batchId,
      approvalPhrase: DP_MIGRATION_APPROVAL_PHRASE,
      approvalNote: 'Cross-batch replay check',
      actorUserId: admin.user.id,
    });
    assert.equal(exec2.ok, true);
    if (exec2.ok) {
      assert.equal(exec2.migratedEntries, 0);
      assert.equal(exec2.replayedEntries, 3);
      assert.equal(exec2.totalDpMigrated, 0);
    }

    // Verify PR ledger stayed completely untouched at 75
    const prRow = db.raw.prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM reputation_ledger WHERE user_id = ?').get(user.user.id) as { total: number };
    assert.equal(Number(prRow.total), 75);

    // Reconciliation across wallet and admin endpoints
    const adminRec = await reqJson(env, '/api/admin/economy/reconcile', { token: admin.token });
    assert.equal(adminRec.status, 200);
    assert.equal(adminRec.data.allInSync, true);
    assert.equal(adminRec.data.driftCount, 0);
  } finally {
    db.close();
  }
});

test('Gaming mission review & Nysor quest review award DP alongside progression tracks + contribution claim ownership', async () => {
  const db = new SqliteD1();
  const env = makeEnv(db);
  try {
    const member = await registerAndLogin(env, 'dp-hook-u', 'Hook User', 'dp_hook_u@example.com');
    const other = await registerAndLogin(env, 'dp-hook-o', 'Other User', 'dp_hook_o@example.com');
    const mod = await registerAndLogin(env, 'dp-hook-m', 'Hook Mod', 'dp_hook_m@example.com');
    db.raw.prepare("UPDATE users SET platform_role = 'moderator' WHERE id = ?").run(mod.user.id);

    // Gaming mission (advanced => 8 DP)
    db.raw.prepare(
      `INSERT INTO gaming_missions (id, slug, title, track, difficulty, summary, description, points_reward, season_id, created_by_user_id, created_at)
       VALUES ('gm-h1', 'hook-mission', 'Hook Mission', 'engineering', 'advanced', 'Sum', 'Desc text', 120, '2026-s1', ?, '2026-12-24T00:00:00Z')`,
    ).run(mod.user.id);
    db.raw.prepare(
      `INSERT INTO gaming_submissions (id, mission_id, user_id, summary, evidence_url, status, created_at)
       VALUES ('gs-h1', 'gm-h1', ?, 'Evidence', 'https://example.com/pr/1', 'submitted', '2026-12-24T00:00:00Z')`,
    ).run(member.user.id);

    const gRev = await reqJson(env, '/api/gaming/submissions/gs-h1/review', {
      method: 'POST',
      token: mod.token,
      body: { decision: 'accepted', reviewNote: 'Great work' },
    });
    assert.equal(gRev.status, 200, JSON.stringify(gRev.data));

    // Nysor quest (intermediate => 25 DP)
    db.raw.prepare(
      `INSERT INTO nysor_quests (id, slug, title, specialization, difficulty, target_min_rank, target_max_rank, objective, context, expected_outcome, verification_requirements, reward_points, created_by_user_id, created_at)
       VALUES ('nq-h1', 'hook-quest', 'Hook Quest', 'graphs', 'intermediate', 'recruit', 'initiate', 'Obj', 'Ctx', 'Out', 'Peer', 80, ?, '2026-12-24T00:00:00Z')`,
    ).run(mod.user.id);
    db.raw.prepare(
      `INSERT INTO nysor_quest_submissions (id, quest_id, user_id, summary, evidence_url, status, created_at)
       VALUES ('nqs-h1', 'nq-h1', ?, 'Quest proof', 'https://example.com/pr/2', 'submitted', '2026-12-24T00:00:00Z')`,
    ).run(member.user.id);

    const nRev = await reqJson(env, '/api/nysor/lobby/submissions/nqs-h1/review', {
      method: 'POST',
      token: mod.token,
      body: { decision: 'accepted', reviewNote: 'Verified quest' },
    });
    assert.equal(nRev.status, 200, JSON.stringify(nRev.data));

    // Verified contribution claim (pull_request => 25 DP) with cross-user ownership block
    db.raw.prepare(
      `INSERT INTO projects (id, slug, owner_id, name, short_description, full_description, category, project_type, difficulty, last_activity_at, created_at, updated_at)
       VALUES ('proj-dp-1', 'proj-dp-1', ?, 'DP Test Project', 'Short desc', 'Full desc', 'Developer Tools', 'existing_repo', 'intermediate', '2026-12-24T00:00:00Z', '2026-12-24T00:00:00Z', '2026-12-24T00:00:00Z')`,
    ).run(member.user.id);
    db.raw.prepare(
      `INSERT INTO contributions (id, project_id, user_id, contribution_type, description, verification_status, created_at)
       VALUES ('contrib-dp-1', 'proj-dp-1', ?, 'pull_request', 'Merged DP fix', 'maintainer_approved', '2026-12-24T00:00:00Z')`,
    ).run(member.user.id);

    const stealAttempt = await reqJson(env, '/api/wallet/claim-contribution', {
      method: 'POST',
      token: other.token,
      body: { contributionId: 'contrib-dp-1' },
    });
    assert.equal(stealAttempt.status, 403);

    const claimOk = await reqJson(env, '/api/wallet/claim-contribution', {
      method: 'POST',
      token: member.token,
      body: { contributionId: 'contrib-dp-1' },
    });
    assert.equal(claimOk.status, 201);
    assert.equal(claimOk.data.entry.amount, 25);

    // Total DP balance = 8 (gaming advanced) + 25 (nysor intermediate) + 25 (PR contribution) = 58 DP
    const wallet = await reqJson(env, '/api/wallet', { token: member.token });
    assert.equal(wallet.status, 200);
    assert.equal(wallet.data.balance.availableBalance, 58);
    assert.equal(wallet.data.legacyReadOnly.gp.total, 120);
    assert.equal(wallet.data.legacyReadOnly.np.total, 80);
    assert.equal(wallet.data.professionalReputation.independentFromDp, true);
  } finally {
    db.close();
  }
});
