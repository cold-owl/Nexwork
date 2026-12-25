import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import worker from './index.ts';
import {
  adminAdjustDp,
  awardDp,
  reconcileAllDpBalances,
  reconcileUserDpBalance,
  recordAndProcessRewardEvent,
  retryRewardEvent,
  reverseDpEntry,
  spendDpOnCatalogItem,
} from './dpService.ts';
import { foldDpLedger } from '../../src/lib/unifiedEconomy.ts';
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
    private readonly failPredicate?: (query: string) => boolean,
  ) {}

  bind(...values: unknown[]): D1PreparedStatement {
    return new Statement(this.raw, this.query, values, this.failPredicate);
  }

  async all<T = unknown>(): Promise<{ results: T[] }> {
    if (this.failPredicate?.(this.query)) throw new Error('Simulated transient D1 read failure');
    return { results: this.raw.prepare(this.query).all(...this.params) as T[] };
  }

  async first<T = unknown>(): Promise<T | null> {
    if (this.failPredicate?.(this.query)) throw new Error('Simulated transient D1 read failure');
    return (this.raw.prepare(this.query).get(...this.params) ?? null) as T | null;
  }

  async run(): Promise<{ success: boolean; meta: Record<string, unknown> }> {
    if (this.failPredicate?.(this.query)) throw new Error('Simulated transient D1 write failure');
    const info = this.raw.prepare(this.query).run(...this.params);
    return { success: true, meta: { changes: info.changes } };
  }
}

class SqliteD1 implements D1Database {
  public readonly raw: InstanceType<typeof DatabaseSync>;
  public failPredicate?: (query: string) => boolean;

  constructor() {
    this.raw = new DatabaseSync(':memory:');
    this.raw.exec('PRAGMA foreign_keys = ON;');
    const migrationsDir = path.resolve(process.cwd(), 'database/migrations');
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    for (const file of files) {
      this.raw.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
    }
    this.raw.exec(fs.readFileSync(path.resolve(process.cwd(), 'database/seed.sql'), 'utf8'));
  }

  prepare(query: string): D1PreparedStatement {
    return new Statement(this.raw, query, [], (q) => Boolean(this.failPredicate?.(q)));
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

function insertUser(db: SqliteD1, id: string, role = 'user'): void {
  const now = '2026-12-24T00:00:00Z';
  db.raw
    .prepare(
      `INSERT INTO users (id, username, display_name, email, password_hash, bio, location, availability, platform_role, is_demo, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'hash', '', '', 'open', ?, 0, ?, ?)`,
    )
    .run(id, id, `User ${id}`, `${id}@example.com`, role, now, now);
}

test('hardening: concurrent DP earn requests enforce atomic SQL daily (150 DP) and rolling 7-day (600 DP) caps', async () => {
  const db = new SqliteD1();
  try {
    insertUser(db, 'u-cap-race');
    // Fire 10 concurrent 40 DP requests — daily cap is 150 DP so at most 3 (=120 DP) may succeed
    const attempts = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        awardDp(db, {
          userId: 'u-cap-race',
          policyKey: 'nysor_contribution',
          requestedAmount: 40,
          sourceSystem: 'nysor',
          sourceEventId: `cap-ev-${idx}`,
          idempotencyKey: `cap-key-${idx}`,
          description: `Concurrent cap award ${idx}`,
          actorService: 'test',
        }),
      ),
    );
    const succeeded = attempts.filter((r) => r.ok);
    const blocked = attempts.filter((r) => !r.ok && r.code === 'daily_cap_reached');
    assert.equal(succeeded.length, 3, `Expected exactly 3 awards (120 DP <= 150 DP), got ${succeeded.length}`);
    assert.equal(blocked.length, 7);

    // Use a fresh user with 0 DP today so rolling 7-day cap (600 DP) is tested cleanly in isolation
    insertUser(db, 'u-week-race');
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    for (let i = 0; i < 4; i++) {
      db.raw
        .prepare(
          `INSERT INTO draftwork_points_ledger (
             id, user_id, amount, transaction_type, source_system, source_event_id,
             idempotency_key, request_fingerprint, description, metadata_json, reverses_entry_id,
             actor_user_id, actor_service, created_at
           ) VALUES (?, 'u-week-race', 140, 'earn', 'challenges', ?, ?, ?, 'Older earn', '{}', NULL, NULL, 'test', ?)`,
        )
        .run(`older-${i}`, `old-${i}`, `old-key-${i}`, `old-fp-${i}`, twoDaysAgo);
    }
    // Total in 7d window is 560 DP (0 DP today). Two concurrent 30 DP awards => only 1 (590 DP <= 600 DP) succeeds!
    const weekRace = await Promise.all([
      awardDp(db, {
        userId: 'u-week-race',
        policyKey: 'nysor_contribution',
        requestedAmount: 30,
        sourceSystem: 'nysor',
        sourceEventId: 'wk-1',
        idempotencyKey: 'wk-key-1',
        description: 'Weekly race 1',
        actorService: 'test',
      }),
      awardDp(db, {
        userId: 'u-week-race',
        policyKey: 'nysor_contribution',
        requestedAmount: 30,
        sourceSystem: 'nysor',
        sourceEventId: 'wk-2',
        idempotencyKey: 'wk-key-2',
        description: 'Weekly race 2',
        actorService: 'test',
      }),
    ]);
    assert.equal(weekRace.filter((r) => r.ok).length, 1);
    assert.equal(weekRace.filter((r) => !r.ok && r.code === 'weekly_cap_reached').length, 1);
  } finally {
    db.close();
  }
});

test('hardening: deterministic SHA-256 request fingerprint rejects mismatched idempotency replays with 409', async () => {
  const db = new SqliteD1();
  try {
    insertUser(db, 'u-fp');
    const first = await awardDp(db, {
      userId: 'u-fp',
      policyKey: 'nysor_contribution',
      requestedAmount: 25,
      sourceSystem: 'nysor',
      sourceEventId: 'ev-fp-1',
      idempotencyKey: 'fp-shared-key',
      description: 'Original reward',
      metadata: { questId: 'nq-1', difficulty: 'intermediate' },
      actorService: 'test',
    });
    assert.equal(first.ok, true);

    // Exact replay (even with reordered metadata keys) succeeds as replayed: true
    const exactReplay = await awardDp(db, {
      userId: 'u-fp',
      policyKey: 'nysor_contribution',
      requestedAmount: 25,
      sourceSystem: 'nysor',
      sourceEventId: 'ev-fp-1',
      idempotencyKey: 'fp-shared-key',
      description: 'Original reward',
      metadata: { difficulty: 'intermediate', questId: 'nq-1' },
      actorService: 'test',
    });
    assert.equal(exactReplay.ok, true);
    if (exactReplay.ok) assert.equal(exactReplay.replayed, true);

    // Mismatched amount
    const badAmount = await awardDp(db, {
      userId: 'u-fp',
      policyKey: 'nysor_contribution',
      requestedAmount: 30,
      sourceSystem: 'nysor',
      sourceEventId: 'ev-fp-1',
      idempotencyKey: 'fp-shared-key',
      description: 'Tampered amount',
      metadata: { questId: 'nq-1', difficulty: 'intermediate' },
      actorService: 'test',
    });
    assert.equal(badAmount.ok, false);
    if (!badAmount.ok) {
      assert.equal(badAmount.status, 409);
      assert.equal(badAmount.code, 'idempotency_payload_mismatch');
    }

    // Mismatched sourceEventId
    const badEvent = await awardDp(db, {
      userId: 'u-fp',
      policyKey: 'nysor_contribution',
      requestedAmount: 25,
      sourceSystem: 'nysor',
      sourceEventId: 'ev-fp-DIFFERENT',
      idempotencyKey: 'fp-shared-key',
      description: 'Tampered event',
      metadata: { questId: 'nq-1', difficulty: 'intermediate' },
      actorService: 'test',
    });
    assert.equal(badEvent.ok, false);
    if (!badEvent.ok) assert.equal(badEvent.code, 'idempotency_payload_mismatch');

    // Mismatched catalogItemId on spend replay
    await adminAdjustDp(db, {
      targetUserId: 'u-fp',
      amount: 100,
      reason: 'Seed spend balance',
      idempotencyKey: 'seed-fp-spend',
      actorUserId: 'u-fp',
    });
    const spend1 = await spendDpOnCatalogItem(db, {
      userId: 'u-fp',
      itemId: 'webhook_quota_pack',
      idempotencyKey: 'spend-fp-key',
    });
    assert.equal(spend1.ok, true);
    const spendMismatch = await spendDpOnCatalogItem(db, {
      userId: 'u-fp',
      itemId: 'workspace_tooling_bundle',
      idempotencyKey: 'spend-fp-key',
    });
    assert.equal(spendMismatch.ok, false);
    if (!spendMismatch.ok) {
      assert.equal(spendMismatch.status, 409);
      assert.equal(spendMismatch.code, 'idempotency_payload_mismatch');
    }
  } finally {
    db.close();
  }
});

test('hardening: atomic spend rolls back debit on entitlement failure, blocks concurrent non-consumable duplicates, and refunds atomically', async () => {
  const db = new SqliteD1();
  try {
    insertUser(db, 'u-spend');
    insertUser(db, 'u-admin', 'admin');
    await adminAdjustDp(db, {
      targetUserId: 'u-spend',
      amount: 200,
      reason: 'Seed wallet balance',
      idempotencyKey: 'seed-spend-200',
      actorUserId: 'u-admin',
    });

    // Simulate entitlement insert failure — batch must roll back ledger debit completely
    db.failPredicate = (q) => q.includes('INSERT INTO dp_user_entitlements');
    await assert.rejects(() =>
      spendDpOnCatalogItem(db, {
        userId: 'u-spend',
        itemId: 'profile_accent_pack',
        idempotencyKey: 'rollback-test-key',
      }),
    );
    db.failPredicate = undefined;

    const afterRollback = await reconcileUserDpBalance(db, 'u-spend');
    assert.equal(afterRollback.ledger.availableBalance, 200);
    assert.equal(afterRollback.inSync, true);

    // Concurrent non-consumable purchases with DIFFERENT idempotency keys => exactly 1 succeeds
    const nonConsumableRace = await Promise.all([
      spendDpOnCatalogItem(db, { userId: 'u-spend', itemId: 'profile_accent_pack', idempotencyKey: 'nc-race-1' }),
      spendDpOnCatalogItem(db, { userId: 'u-spend', itemId: 'profile_accent_pack', idempotencyKey: 'nc-race-2' }),
    ]);
    const won = nonConsumableRace.filter((r) => r.ok);
    const lost = nonConsumableRace.filter((r) => !r.ok && r.code === 'already_owned');
    assert.equal(won.length, 1);
    assert.equal(lost.length, 1);

    // Consumable item may be purchased repeatedly
    const c1 = await spendDpOnCatalogItem(db, { userId: 'u-spend', itemId: 'webhook_quota_pack', idempotencyKey: 'consumable-1' });
    const c2 = await spendDpOnCatalogItem(db, { userId: 'u-spend', itemId: 'webhook_quota_pack', idempotencyKey: 'consumable-2' });
    assert.equal(c1.ok && c2.ok, true);

    // Concurrent double-reversal race => exactly 1 succeeds, 1 gets already_reversed
    assert.equal(won[0].ok, true);
    const spendEntryId = won[0].ok ? won[0].entry.id : '';
    const revRace = await Promise.all([
      reverseDpEntry(db, { originalEntryId: spendEntryId, actorUserId: 'u-admin', actorRole: 'admin', reason: 'Race refund 1', idempotencyKey: 'rev-race-1' }),
      reverseDpEntry(db, { originalEntryId: spendEntryId, actorUserId: 'u-admin', actorRole: 'admin', reason: 'Race refund 2', idempotencyKey: 'rev-race-2' }),
    ]);
    assert.equal(revRace.filter((r) => r.ok).length, 1);
    assert.equal(revRace.filter((r) => !r.ok && r.code === 'already_reversed').length, 1);

    // Entitlement marked refunded atomically
    const ent = db.raw.prepare('SELECT status FROM dp_user_entitlements WHERE ledger_entry_id = ?').get(spendEntryId) as { status: string };
    assert.equal(ent.status, 'refunded');

    // Reversing a refund/reversal is forbidden
    const refundEntry = revRace.find((r) => r.ok);
    assert.ok(refundEntry && refundEntry.ok);
    const revOfRev = await reverseDpEntry(db, {
      originalEntryId: refundEntry.entry.id,
      actorUserId: 'u-admin',
      actorRole: 'admin',
      reason: 'Should fail',
    });
    assert.equal(revOfRev.ok, false);
    if (!revOfRev.ok) assert.equal(revOfRev.code, 'cannot_reverse_reversal');

    // Wrong-user reversal rejected
    const wrongUser = await reverseDpEntry(db, {
      originalEntryId: c1.ok ? c1.entry.id : '',
      actorUserId: 'u-admin',
      actorRole: 'admin',
      reason: 'Wrong user check',
      expectedUserId: 'u-admin',
    });
    assert.equal(wrongUser.ok, false);
    if (!wrongUser.ok) assert.equal(wrongUser.code, 'user_mismatch');
  } finally {
    db.close();
  }
});

test('hardening: durable dp_reward_events outbox preserves failures, records cap_blocked, supports audited retries, and enforces retry cap', async () => {
  const db = new SqliteD1();
  try {
    insertUser(db, 'u-outbox');
    insertUser(db, 'u-outbox-admin', 'admin');

    // Simulate transient D1 failure during ledger write — outbox event MUST remain pending
    db.failPredicate = (q) => q.includes('INSERT INTO draftwork_points_ledger');
    const failedOutcome = await recordAndProcessRewardEvent(db, {
      userId: 'u-outbox',
      policyKey: 'community_contribution',
      requestedAmount: 20,
      sourceSystem: 'contributions',
      sourceEventId: 'ev-out-1',
      idempotencyKey: 'out-key-1',
      description: 'Transient failure event',
      actorService: 'test',
    });
    db.failPredicate = undefined;
    assert.equal(failedOutcome.status, 'pending');
    assert.ok(failedOutcome.eventId);

    // Admin retry succeeds once D1 recovers
    const retryOk = await retryRewardEvent(db, {
      eventId: failedOutcome.eventId!,
      actorUserId: 'u-outbox-admin',
      actorRole: 'admin',
    });
    assert.equal(retryOk.ok, true);
    assert.equal(retryOk.eventStatus, 'issued');
    assert.equal(retryOk.amount, 20);

    // Cap-blocked event is explicitly recorded as cap_blocked (never silently dropped)
    await awardDp(db, {
      userId: 'u-outbox',
      policyKey: 'challenge_solution_accepted',
      requestedAmount: 130,
      sourceSystem: 'challenges',
      sourceEventId: 'ev-fill',
      idempotencyKey: 'out-fill-cap',
      description: 'Fill daily cap to 150',
      actorService: 'test',
    });
    const capBlocked = await recordAndProcessRewardEvent(db, {
      userId: 'u-outbox',
      policyKey: 'nysor_contribution',
      requestedAmount: 25,
      sourceSystem: 'nysor',
      sourceEventId: 'ev-cap-blk',
      idempotencyKey: 'out-cap-blk-1',
      description: 'Over daily cap',
      actorService: 'test',
    });
    assert.equal(capBlocked.status, 'cap_blocked');
    assert.ok(capBlocked.eventId);

    // Exhaust retry limit -> retry rejected with 429 retry_limit_reached
    db.raw.prepare(`UPDATE dp_reward_events SET attempts = max_attempts WHERE id = ?`).run(capBlocked.eventId!);
    const retryLimit = await retryRewardEvent(db, {
      eventId: capBlocked.eventId!,
      actorUserId: 'u-outbox-admin',
      actorRole: 'admin',
    });
    assert.equal(retryLimit.ok, false);
    assert.equal(retryLimit.code, 'retry_limit_reached');
  } finally {
    db.close();
  }
});

test('hardening: paginated reconciliation covers >500 users, flags missing cache rows and drift, and rejects unsupported transaction types', async () => {
  const db = new SqliteD1();
  try {
    const now = '2026-12-24T00:00:00Z';
    const insertUserStmt = db.raw.prepare(
      `INSERT INTO users (id, username, display_name, email, password_hash, bio, location, availability, platform_role, is_demo, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'hash', '', '', 'open', 'user', 0, ?, ?)`,
    );
    const insertLedgerStmt = db.raw.prepare(
      `INSERT INTO draftwork_points_ledger (
         id, user_id, amount, transaction_type, source_system, source_event_id,
         idempotency_key, request_fingerprint, description, metadata_json, reverses_entry_id,
         actor_user_id, actor_service, created_at
       ) VALUES (?, ?, 10, 'earn', 'community', ?, ?, ?, 'Bulk user seed', '{}', NULL, NULL, 'test', ?)`,
    );
    const insertBalanceStmt = db.raw.prepare(
      `INSERT INTO draftwork_points_balances (
         user_id, available_balance, lifetime_earned, lifetime_spent, lifetime_refunded,
         lifetime_migrated, lifetime_adjusted, lifetime_reversed, last_entry_id, updated_at
       ) VALUES (?, 10, 10, 0, 0, 0, 0, 0, ?, ?)`,
    );

    // Insert 505 users (> old 500 cap); corrupt user 504 cache and omit cache row for user 503
    db.raw.exec('BEGIN');
    for (let i = 0; i < 505; i++) {
      const uid = `u-bulk-${String(i).padStart(4, '0')}`;
      const lid = `dp-bulk-${String(i).padStart(4, '0')}`;
      insertUserStmt.run(uid, uid, uid, `${uid}@example.com`, now, now);
      insertLedgerStmt.run(lid, uid, `ev-${i}`, `ik-${i}`, `fp-${i}`, now);
      if (i !== 503) {
        insertBalanceStmt.run(uid, lid, now);
      }
    }
    db.raw.prepare(`UPDATE draftwork_points_balances SET available_balance = 999 WHERE user_id = 'u-bulk-0504'`).run();
    db.raw.exec('COMMIT');

    // Paginate through ALL 505 users
    let cursor = '';
    let hasMore = true;
    let totalChecked = 0;
    let totalDrift = 0;
    let totalMissingCache = 0;
    let sawPartialNullAllInSync = false;
    while (hasMore) {
      const page = await reconcileAllDpBalances(db, { afterUserId: cursor, limit: 200 });
      assert.equal(page.totalEligibleUsers, 505);
      if (page.hasMore) {
        assert.equal(page.allInSync, null, 'Partial reconciliation page must never claim allInSync: true');
        sawPartialNullAllInSync = true;
      }
      totalChecked += page.checkedUsers;
      totalDrift += page.driftCount;
      totalMissingCache += page.missingCacheCount;
      hasMore = page.hasMore;
      cursor = page.nextCursor ?? '';
    }
    assert.equal(sawPartialNullAllInSync, true);
    assert.equal(totalChecked, 505);
    assert.equal(totalDrift, 2);
    assert.equal(totalMissingCache, 1);

    // Unsupported transaction type rejected by foldDpLedger
    const badFold = foldDpLedger([
      {
        id: 'bad-1',
        userId: 'u-1',
        amount: 50,
        transactionType: 'migration' as any,
        sourceSystem: 'legacy_migration' as any,
        sourceEventId: 'ev',
        idempotencyKey: 'ik',
        description: 'bad',
        reversesEntryId: null,
        actorUserId: null,
        actorService: 'test',
        createdAt: now,
      },
    ]);
    assert.equal(badFold.invariantOk, false);
    assert.ok(badFold.violations.some((v) => v.includes('Unsupported transaction type')));
  } finally {
    db.close();
  }
});

test('hardening: concurrent Gaming and Nysor submission reviews return 409 cleanly and never duplicate awards', async () => {
  const db = new SqliteD1();
  const env = { DB: db, ALLOWED_ORIGINS: 'https://draftwork-ewr.pages.dev', ENVIRONMENT: 'test' } as unknown as Env;
  try {
    const modReg = await worker.fetch(
      new Request('https://draftwork-api.test/api/auth/register', {
        method: 'POST',
        headers: { Origin: 'https://draftwork-ewr.pages.dev', 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.200' },
        body: JSON.stringify({ username: 'hrd-mod', displayName: 'Hard Mod', email: 'hrd_mod@example.com', password: 'SafePassword!1234' }),
      }),
      env,
    );
    assert.equal(modReg.status, 201);
    const modLogin = await worker.fetch(
      new Request('https://draftwork-api.test/api/auth/login', {
        method: 'POST',
        headers: { Origin: 'https://draftwork-ewr.pages.dev', 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.200' },
        body: JSON.stringify({ email: 'hrd_mod@example.com', password: 'SafePassword!1234' }),
      }),
      env,
    );
    const modData = (await modLogin.json()) as { token: string; user: { id: string } };
    db.raw.prepare("UPDATE users SET platform_role = 'moderator' WHERE id = ?").run(modData.user.id);
    insertUser(db, 'u-solver');

    db.raw
      .prepare(
        `INSERT INTO gaming_missions (id, slug, title, track, difficulty, summary, description, points_reward, season_id, created_by_user_id, created_at)
         VALUES ('gm-c1', 'race-mission', 'Race Mission', 'engineering', 'advanced', 'S', 'D', 100, '2026-s1', ?, '2026-12-24T00:00:00Z')`,
      )
      .run(modData.user.id);
    db.raw
      .prepare(
        `INSERT INTO gaming_submissions (id, mission_id, user_id, summary, evidence_url, status, created_at)
         VALUES ('gs-c1', 'gm-c1', 'u-solver', 'Proof', 'https://example.com/pr/c1', 'submitted', '2026-12-24T00:00:00Z')`,
      )
      .run();

    const gRace = await Promise.all([
      worker.fetch(
        new Request('https://draftwork-api.test/api/gaming/submissions/gs-c1/review', {
          method: 'POST',
          headers: { Origin: 'https://draftwork-ewr.pages.dev', Authorization: `Bearer ${modData.token}`, 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.201' },
          body: JSON.stringify({ decision: 'accepted', reviewNote: 'ok' }),
        }),
        env,
      ),
      worker.fetch(
        new Request('https://draftwork-api.test/api/gaming/submissions/gs-c1/review', {
          method: 'POST',
          headers: { Origin: 'https://draftwork-ewr.pages.dev', Authorization: `Bearer ${modData.token}`, 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.202' },
          body: JSON.stringify({ decision: 'accepted', reviewNote: 'ok' }),
        }),
        env,
      ),
    ]);
    assert.deepEqual(gRace.map((r) => r.status).sort(), [200, 409]);

    const dpRows = db.raw
      .prepare(`SELECT COUNT(*) AS cnt FROM draftwork_points_ledger WHERE user_id = 'u-solver' AND source_event_id = 'gs-c1'`)
      .get() as { cnt: number };
    assert.equal(dpRows.cnt, 1);

    // User hard delete blocked by append-only trigger
    assert.throws(() => db.raw.prepare(`DELETE FROM users WHERE id = 'u-solver'`).run());

    // Retired legacy migration insert blocked by trigger
    assert.throws(() =>
      db.raw
        .prepare(
          `INSERT INTO draftwork_points_ledger (
             id, user_id, amount, transaction_type, source_system, source_event_id,
             idempotency_key, request_fingerprint, description, metadata_json, reverses_entry_id,
             actor_user_id, actor_service, created_at
           ) VALUES ('dp-legacy-blk', 'u-solver', 10, 'migration', 'legacy_migration', 'm', 'm-k', 'm-fp', 'no', '{}', NULL, NULL, 'test', '2026-12-24T00:00:00Z')`,
        )
        .run(),
    );
  } finally {
    db.close();
  }
});
