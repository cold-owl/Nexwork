import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import worker from './index.ts';
import { awardDp, reconcileUserDpBalance } from './dpService.ts';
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

  constructor(options: { include0022?: boolean; include0023?: boolean; include0024?: boolean; include0025?: boolean } = {}) {
    const include0022 = options.include0022 !== false;
    const include0023 = options.include0023 !== false && include0022;
    const include0024 = options.include0024 !== false && include0023;
    const include0025 = options.include0025 !== false && include0024;
    this.raw = new DatabaseSync(':memory:');
    this.raw.exec('PRAGMA foreign_keys = ON;');
    const migrationsDir = path.resolve(process.cwd(), 'database/migrations');
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .filter((f) => include0022 || !f.startsWith('0022_'))
      .filter((f) => include0023 || !f.startsWith('0023_'))
      .filter((f) => include0024 || !f.startsWith('0024_'))
      .filter((f) => include0025 || !f.startsWith('0025_'))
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
  const text = await response.text();
  let data: Record<string, any> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, any>) : {};
  } catch {
    data = { raw: text };
  }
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
    assert.equal(overview.data.commerce.brandName, 'Draftwork Commerce');
    assert.equal(overview.data.commerce.paymentProviderConfigured, false);
    assert.equal(overview.data.commerce.escrowEnabled, false);
    assert.equal(overview.data.commerce.custodyEnabled, false);
    assert.deepEqual(overview.data.commerce.supportedCurrencies, ['INR', 'USD']);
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

test('migration 0023 drops all 5 legacy tables, preserves core DP/PR/progression tables, and removes legacy routes', async () => {
  const db = new SqliteD1();
  const env = makeEnv(db);
  try {
    const tables = new Set(
      (
        db.raw
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
          .all() as { name: string }[]
      ).map((r) => r.name),
    );
    const removed = [
      'dp_legacy_migration_snapshots',
      'dp_legacy_migration_batches',
      'credit_ledger_entries',
      'gaming_points_ledger',
      'nysor_progression_ledger',
    ];
    for (const tbl of removed) {
      assert.equal(tables.has(tbl), false, `${tbl} must be dropped by 0023`);
    }
    const preserved = [
      'draftwork_points_ledger',
      'draftwork_points_balances',
      'dp_reward_policies',
      'dp_spend_catalog',
      'dp_user_entitlements',
      'dp_pending_rewards',
      'dp_fraud_signals',
      'economy_audit_log',
      'reputation_ledger',
      'gaming_missions',
      'gaming_submissions',
      'gaming_mission_teams',
      'gaming_mission_team_members',
      'nysor_quests',
      'nysor_quest_submissions',
      'nysor_quest_claims',
      'nysor_contributor_ranks',
    ];
    for (const tbl of preserved) {
      assert.equal(tables.has(tbl), true, `${tbl} must be preserved after 0023`);
    }

    const admin = await registerAndLogin(env, 'dp-rem-admin', 'Rem Admin', 'dp_rem_admin@example.com');
    db.raw.prepare("UPDATE users SET platform_role = 'admin' WHERE id = ?").run(admin.user.id);

    // Legacy routes permanently removed (404)
    for (const [method, route] of [
      ['GET', '/api/credits/policy'],
      ['GET', '/api/credits/ledger'],
      ['POST', '/api/credits/spend'],
      ['POST', '/api/admin/economy/migration/preview'],
      ['POST', '/api/admin/economy/migration/execute'],
    ] as const) {
      const res = await reqJson(env, route, { method, token: admin.token, body: method === 'POST' ? {} : undefined });
      assert.equal(res.status, 404, `expected 404 for ${method} ${route}, got ${res.status}`);
    }

    // Admin overview returns DP totals (including totalRefunded), PR summary, and Draftwork Commerce
    const adminEco = await reqJson(env, '/api/admin/economy/overview', { token: admin.token });
    assert.equal(adminEco.status, 200);
    assert.equal(typeof adminEco.data.totals.totalRefunded, 'number');
    assert.ok(adminEco.data.reputation, 'reputation summary required');
    assert.equal(adminEco.data.commerce.brandName, 'Draftwork Commerce');
    assert.equal(adminEco.data.commerce.paymentProviderConfigured, false);
    assert.equal(adminEco.data.commerce.escrowEnabled, false);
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

test('approved pending DP rewards recover interrupted claims and ledger finalization without double issuance', async () => {
  const db = new SqliteD1();
  const env = makeEnv(db);
  try {
    const recipient = await registerAndLogin(env, 'dp-recovery-recipient', 'DP Recovery Recipient', 'dp_recovery_recipient@example.com');
    const reviewer = await registerAndLogin(env, 'dp-recovery-reviewer', 'DP Recovery Reviewer', 'dp_recovery_reviewer@example.com');
    const otherModerator = await registerAndLogin(env, 'dp-recovery-other-mod', 'DP Recovery Other Mod', 'dp_recovery_other_mod@example.com');
    const admin = await registerAndLogin(env, 'dp-recovery-admin', 'DP Recovery Admin', 'dp_recovery_admin@example.com');
    db.raw.prepare("UPDATE users SET platform_role = 'moderator' WHERE id IN (?, ?)").run(reviewer.user.id, otherModerator.user.id);
    db.raw.prepare("UPDATE users SET platform_role = 'admin' WHERE id = ?").run(admin.user.id);

    const insertApprovedReward = (id: string, sourceEventId: string, amount: number) => {
      db.raw.prepare(
        `INSERT INTO dp_pending_rewards (
          id, user_id, policy_key, source_system, source_event_id, proposed_dp, reason,
          status, reviewed_by_user_id, review_note, created_at, updated_at
        ) VALUES (?, ?, 'community_contribution', 'contributions', ?, ?, ?, 'approved', ?, 'original approval', ?, ?)`,
      ).run(
        id,
        recipient.user.id,
        sourceEventId,
        amount,
        `Recovery test reward ${id}`,
        reviewer.user.id,
        '2027-01-02T00:00:00.000Z',
        '2027-01-02T00:00:00.000Z',
      );
    };

    // Simulate a crash after the atomic pending -> approved claim but before DP issuance.
    insertApprovedReward('pend-recovery-before-ledger', 'ev-recovery-before-ledger', 20);

    // A temporary policy pause must not undo the approval lock or release it to
    // another moderator. The original reviewer can retry after the policy is restored.
    db.raw.prepare("UPDATE dp_reward_policies SET active = 0 WHERE policy_key = 'community_contribution'").run();
    const pausedRecovery = await reqJson(env, '/api/admin/economy/pending/pend-recovery-before-ledger/review', {
      method: 'POST',
      token: reviewer.token,
      body: { decision: 'approve', note: 'retry while policy paused' },
    });
    assert.equal(pausedRecovery.status, 403);
    assert.equal(
      (db.raw.prepare("SELECT status FROM dp_pending_rewards WHERE id = 'pend-recovery-before-ledger'").get() as { status: string }).status,
      'approved',
    );
    db.raw.prepare("UPDATE dp_reward_policies SET active = 1 WHERE policy_key = 'community_contribution'").run();

    const takeoverAttempt = await reqJson(env, '/api/admin/economy/pending/pend-recovery-before-ledger/review', {
      method: 'POST',
      token: otherModerator.token,
      body: { decision: 'approve', note: 'attempt takeover' },
    });
    assert.equal(takeoverAttempt.status, 403, JSON.stringify(takeoverAttempt.data));

    const rejectApproved = await reqJson(env, '/api/admin/economy/pending/pend-recovery-before-ledger/review', {
      method: 'POST',
      token: admin.token,
      body: { decision: 'reject', note: 'must not reverse prior approval' },
    });
    assert.equal(rejectApproved.status, 409, JSON.stringify(rejectApproved.data));

    const resumedBeforeLedger = await reqJson(env, '/api/admin/economy/pending/pend-recovery-before-ledger/review', {
      method: 'POST',
      token: reviewer.token,
      body: { decision: 'approve', note: 'resume original approval' },
    });
    assert.equal(resumedBeforeLedger.status, 200, JSON.stringify(resumedBeforeLedger.data));
    assert.equal(resumedBeforeLedger.data.status, 'issued');
    assert.equal(resumedBeforeLedger.data.entry.amount, 20);
    assert.equal(
      Number(db.raw.prepare("SELECT COUNT(*) AS cnt FROM draftwork_points_ledger WHERE idempotency_key = 'dp-pending:pend-recovery-before-ledger'").get()?.cnt),
      1,
    );

    // Simulate a crash after awardDp committed the ledger entry but before the
    // pending reward was marked issued. Recovery must replay the same ledger entry.
    insertApprovedReward('pend-recovery-after-ledger', 'ev-recovery-after-ledger', 12);
    const alreadyAwarded = await awardDp(db, {
      userId: recipient.user.id,
      policyKey: 'community_contribution',
      requestedAmount: 12,
      sourceSystem: 'contributions',
      sourceEventId: 'ev-recovery-after-ledger',
      idempotencyKey: 'dp-pending:pend-recovery-after-ledger',
      description: 'Recovery test reward pend-recovery-after-ledger',
      actorUserId: reviewer.user.id,
      actorService: 'pending_reward_approval',
    });
    assert.equal(alreadyAwarded.ok, true);
    if (!alreadyAwarded.ok) assert.fail(alreadyAwarded.error);

    const resumedAfterLedger = await reqJson(env, '/api/admin/economy/pending/pend-recovery-after-ledger/review', {
      method: 'POST',
      token: admin.token,
      body: { decision: 'approve', note: 'admin resumes same approval' },
    });
    assert.equal(resumedAfterLedger.status, 200, JSON.stringify(resumedAfterLedger.data));
    assert.equal(resumedAfterLedger.data.status, 'issued');
    assert.equal(resumedAfterLedger.data.entry.id, alreadyAwarded.entry.id);
    assert.equal(resumedAfterLedger.data.entry.amount, 12);

    const finalRow = db.raw.prepare(
      "SELECT status, issued_entry_id FROM dp_pending_rewards WHERE id = 'pend-recovery-after-ledger'",
    ).get() as { status: string; issued_entry_id: string | null };
    assert.equal(finalRow.status, 'issued');
    assert.equal(finalRow.issued_entry_id, alreadyAwarded.entry.id);
    assert.equal(
      Number(db.raw.prepare("SELECT COUNT(*) AS cnt FROM draftwork_points_ledger WHERE idempotency_key = 'dp-pending:pend-recovery-after-ledger'").get()?.cnt),
      1,
    );

    const wallet = await reqJson(env, '/api/wallet', { token: recipient.token });
    assert.equal(wallet.status, 200);
    assert.equal(wallet.data.balance.availableBalance, 32);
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

    const noKey = await reqJson(env, '/api/wallet/spend', {
      method: 'POST',
      token: user.token,
      body: { itemId: 'webhook_quota_pack' },
    });
    assert.equal(noKey.status, 400);

    const cloudBlock = await reqJson(env, '/api/wallet/spend', {
      method: 'POST',
      token: user.token,
      body: { itemId: 'cloud_compute_reservation', idempotencyKey: 'spend-cloud-1' },
    });
    assert.equal(cloudBlock.status, 501);
    assert.equal(cloudBlock.data.code, 'provider_unconfigured');

    const concurrentResults = await Promise.all(
      [1, 2, 3, 4, 5].map((i) =>
        reqJson(env, '/api/wallet/spend', {
          method: 'POST',
          token: user.token,
          body: { itemId: 'webhook_quota_pack', idempotencyKey: `conc-spend-${i}`, costDp: 1 },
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

    const replay = await reqJson(env, '/api/wallet/spend', {
      method: 'POST',
      token: user.token,
      body: { itemId: 'webhook_quota_pack', idempotencyKey: 'conc-spend-1' },
    });
    assert.equal(replay.status, 200);
    assert.equal(replay.data.replayed, true);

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

    const dupRev = await reqJson(env, '/api/admin/economy/reverse', {
      method: 'POST',
      token: admin.token,
      body: { entryId: firstSpendId, kind: 'refund', reason: 'Duplicate refund attempt' },
    });
    assert.equal(dupRev.status, 409);
    assert.equal(dupRev.data.code, 'already_reversed');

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

test('Gaming solo+team XP and Nysor Rank XP derive from accepted submissions while awarding universal DP once', async () => {
  const db = new SqliteD1();
  const env = makeEnv(db);
  try {
    const member = await registerAndLogin(env, 'dp-hook-u', 'Hook User', 'dp_hook_u@example.com');
    const teammate = await registerAndLogin(env, 'dp-hook-t', 'Team Mate', 'dp_hook_t@example.com');
    const other = await registerAndLogin(env, 'dp-hook-o', 'Other User', 'dp_hook_o@example.com');
    const mod = await registerAndLogin(env, 'dp-hook-m', 'Hook Mod', 'dp_hook_m@example.com');
    db.raw.prepare("UPDATE users SET platform_role = 'moderator' WHERE id = ?").run(mod.user.id);

    // Seed independent PR = 75
    db.raw.prepare(
      `INSERT INTO reputation_ledger (id, user_id, guild_id, squad_id, entry_type, category, source_type, source_id, amount, reason, idempotency_key, reverses_entry_id, created_by_user_id, created_at)
       VALUES ('rep-iso-1', ?, NULL, NULL, 'award', 'challenge_solver', 'probe', 'p-1', 75, 'seed pr', 'seed-pr-iso-1', NULL, ?, '2026-12-24T00:00:00Z')`,
    ).run(member.user.id, mod.user.id);

    // Solo Gaming mission (advanced => 8 DP, 120 XP)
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

    // Team Gaming mission (starter => 4 DP each, 50 XP each)
    db.raw.prepare(
      `INSERT INTO gaming_missions (id, slug, title, track, difficulty, summary, description, points_reward, is_team_mission, max_team_size, season_id, created_by_user_id, created_at)
       VALUES ('gm-t1', 'team-mission', 'Team Mission', 'engineering', 'starter', 'Team Sum', 'Team desc text', 50, 1, 3, '2026-s1', ?, '2026-12-24T00:00:00Z')`,
    ).run(mod.user.id);
    db.raw.prepare(
      `INSERT INTO gaming_mission_teams (id, mission_id, name, goal_note, created_by_user_id, created_at)
       VALUES ('gmt-1', 'gm-t1', 'Alpha', 'Ship tests', ?, '2026-12-24T00:00:00Z')`,
    ).run(member.user.id);
    db.raw.prepare(
      `INSERT INTO gaming_mission_team_members (team_id, user_id, responsibility, joined_at)
       VALUES ('gmt-1', ?, 'Lead', '2026-12-24T00:00:00Z'), ('gmt-1', ?, 'Tests', '2026-12-24T00:00:00Z')`,
    ).run(member.user.id, teammate.user.id);
    db.raw.prepare(
      `INSERT INTO gaming_submissions (id, mission_id, user_id, team_id, summary, evidence_url, status, created_at)
       VALUES ('gs-t1', 'gm-t1', ?, 'gmt-1', 'Team evidence', 'https://example.com/pr/team', 'submitted', '2026-12-24T00:00:00Z')`,
    ).run(member.user.id);
    const gtRev = await reqJson(env, '/api/gaming/submissions/gs-t1/review', {
      method: 'POST',
      token: mod.token,
      body: { decision: 'accepted', reviewNote: 'Team accepted' },
    });
    assert.equal(gtRev.status, 200, JSON.stringify(gtRev.data));

    // Verify derived Gaming XP (member: 120 + 50 = 170 XP; teammate: 50 XP)
    const memberGaming = await reqJson(env, '/api/gaming/me', { token: member.token });
    assert.equal(memberGaming.status, 200);
    assert.equal(memberGaming.data.progression.totalPoints, 170);
    const teammateGaming = await reqJson(env, '/api/gaming/me', { token: teammate.token });
    assert.equal(teammateGaming.status, 200);
    assert.equal(teammateGaming.data.progression.totalPoints, 50);

    // Nysor quest (intermediate => 25 DP, 80 Rank XP)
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

    const memberNysor = await reqJson(env, '/api/nysor/lobby/me', { token: member.token });
    assert.equal(memberNysor.status, 200);
    assert.equal(memberNysor.data.rank.totalPoints, 80);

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

    // Total member DP = 8 (solo gaming) + 4 (team gaming) + 25 (nysor) + 25 (PR contribution) = 62 DP
    // PR stays untouched at 75
    const wallet = await reqJson(env, '/api/wallet', { token: member.token });
    assert.equal(wallet.status, 200);
    assert.equal(wallet.data.balance.availableBalance, 62);
    assert.equal(wallet.data.legacyReadOnly, undefined);
    assert.equal(wallet.data.professionalReputation.total, 75);
    assert.equal(wallet.data.professionalReputation.independentFromDp, true);

    const mateWallet = await reqJson(env, '/api/wallet', { token: teammate.token });
    assert.equal(mateWallet.status, 200);
    assert.equal(mateWallet.data.balance.availableBalance, 4);

    // Reconciliation check
    const rec = await reconcileUserDpBalance(db, member.user.id);
    assert.equal(rec.inSync, true);
    assert.equal(rec.ledger.invariantOk, true);
  } finally {
    db.close();
  }
});

test('runtime source contains zero references to retired legacy currency tables, routes, or conversion helpers', () => {
  const forbidden = [
    'credit_ledger_entries',
    'gaming_points_ledger',
    'nysor_progression_ledger',
    'dp_legacy_migration',
    'CONVERSION_SCENARIOS',
    'APPROVE_EXECUTE_DP_MIGRATION',
    'ecoCredits',
    'MONETIZATION_STREAMS',
  ];
  const dirs = ['src', 'workers/src', 'server'];
  const matches: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.includes('.test.')) {
        const content = fs.readFileSync(full, 'utf8');
        for (const token of forbidden) {
          if (content.includes(token)) matches.push(`${full}: ${token}`);
        }
      }
    }
  };
  for (const d of dirs) walk(path.resolve(process.cwd(), d));
  assert.deepEqual(matches, [], `Found forbidden legacy references: ${matches.join(', ')}`);
});
