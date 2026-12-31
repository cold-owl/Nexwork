import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  ALL_MIGRATIONS_FULL,
  APPROVAL_PHRASES,
  EXPECTED_DEMO_COUNTS,
  EXPECTED_FK_COUNT,
  EXPECTED_FULL_INDEX_COUNT,
  EXPECTED_FULL_TABLES,
  EXPECTED_FULL_TRIGGER_COUNT,
  EXPECTED_INDEXES,
  EXPECTED_MIGRATIONS,
  EXPECTED_TABLES,
  EXPECTED_TRIGGERS,
  MIGRATIONS_DIR,
  PRE_0004_TABLES,
  buildDemoCountQuery,
  buildTableCountQuery,
  checkApprovalGate,
  collectDemoAndRealCounts,
  collectRowCounts,
  evaluateAdditiveUpgradeState,
  evaluateFullSchemaVerification,
  evaluateRemoteState,
  evaluateSchemaVerification,
  evaluateSeedVerification,
  expectedTablesForMigrationPrefix,
  formatWranglerFailure,
  parseWranglerJson,
  validateMigrationFileSequence,
  validateMigrationLedgerOrder,
  verifyWranglerConfigText,
} from './d1-provision.mjs';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite');

function loadLocalMigratedDb({ withSeed = false } = {}) {
  const db = new DatabaseSync(':memory:');
  const migrationsDir = path.resolve(process.cwd(), 'database/migrations');
  db.exec(fs.readFileSync(path.join(migrationsDir, '0001_initial_schema.sql'), 'utf8'));
  db.exec(fs.readFileSync(path.join(migrationsDir, '0002_schema_parity.sql'), 'utf8'));
  db.exec(fs.readFileSync(path.join(migrationsDir, '0003_schema_hardening.sql'), 'utf8'));
  db.exec(fs.readFileSync(path.join(migrationsDir, '0004_v1_completion.sql'), 'utf8'));
  if (withSeed) {
    db.exec(fs.readFileSync(path.resolve(process.cwd(), 'database/seed.sql'), 'utf8'));
  }
  return db;
}

test('wrangler.toml matches exact Draftwork D1 target identifiers', () => {
  const toml = fs.readFileSync(path.resolve(process.cwd(), 'wrangler.toml'), 'utf8');
  const check = verifyWranglerConfigText(toml);
  assert.equal(check.ok, true, check.errors.join('; '));

  const bad = verifyWranglerConfigText(toml.replace('9cc4c558-81e7-4e24-bd7c-67262d55850f', 'wrong-id'));
  assert.equal(bad.ok, false);
});

test('approval gates block migrate and seed unless exact phrase is supplied', () => {
  assert.equal(checkApprovalGate('inspect', '').ok, true);
  assert.equal(checkApprovalGate('verify', '').ok, true);
  assert.equal(checkApprovalGate('verify-seed', '').ok, true);

  assert.equal(checkApprovalGate('migrate', '').ok, false);
  assert.equal(checkApprovalGate('migrate', 'yes').ok, false);
  assert.equal(checkApprovalGate('migrate', APPROVAL_PHRASES.migrate).ok, true);

  assert.equal(checkApprovalGate('seed', '').ok, false);
  assert.equal(checkApprovalGate('seed', APPROVAL_PHRASES.migrate).ok, false);
  assert.equal(checkApprovalGate('seed', APPROVAL_PHRASES.seed).ok, true);
});

test('parseWranglerJson extracts results cleanly even with preamble lines', () => {
  const raw = '⛅️ wrangler 4.x\n[{"results":[{"name":"users","type":"table"}],"success":true}]';
  const rows = parseWranglerJson(raw);
  assert.deepEqual(rows, [{ name: 'users', type: 'table' }]);
});

test('evaluateRemoteState distinguishes empty, inconsistent, unexpected, partial, and full states', () => {
  const empty = evaluateRemoteState([], [], {});
  assert.equal(empty.status, 'READY_EMPTY');
  assert.equal(empty.safeToMigrate, true);

  const migOnly = evaluateRemoteState([{ name: 'd1_migrations', type: 'table' }], [], {});
  assert.equal(migOnly.status, 'READY_MIGRATIONS_ONLY');
  assert.equal(migOnly.safeToMigrate, true);

  const inconsistent = evaluateRemoteState(
    [{ name: 'd1_migrations', type: 'table' }],
    ['0001_initial_schema.sql'],
    {},
  );
  assert.equal(inconsistent.status, 'INCONSISTENT_STATE');
  assert.equal(inconsistent.safeToMigrate, false);

  const unexpected = evaluateRemoteState(
    [{ name: 'legacy_accounts', type: 'table' }],
    [],
    { legacy_accounts: 12 },
  );
  assert.equal(unexpected.status, 'UNEXPECTED_TABLES');
  assert.equal(unexpected.safeToMigrate, false);

  const partial = evaluateRemoteState(
    [{ name: 'users', type: 'table' }],
    ['0001_initial_schema.sql'],
    { users: 2 },
  );
  assert.equal(partial.status, 'ALREADY_PARTIAL_SCHEMA');
  assert.equal(partial.safeToMigrate, false);

  const pre0004 = evaluateRemoteState(
    PRE_0004_TABLES.map((name) => ({ name, type: 'table' })),
    ['0001_initial_schema.sql', '0002_schema_parity.sql', '0003_schema_hardening.sql'],
    {},
  );
  assert.equal(pre0004.status, 'READY_INCREMENTAL_MIGRATION');
  assert.equal(pre0004.safeToMigrate, true);

  const full = evaluateRemoteState(
    EXPECTED_TABLES.map((name) => ({ name, type: 'table' })),
    ['0001_initial_schema.sql', '0002_schema_parity.sql', '0003_schema_hardening.sql', '0004_v1_completion.sql'],
    {},
  );
  assert.equal(full.status, 'FULL_SCHEMA_PRESENT');
  assert.equal(full.safeToMigrate, false);
});

test('schema verification passes on real 0001-0004 SQLite DB with exact counts', () => {
  const db = loadLocalMigratedDb({ withSeed: false });
  try {
    const objects = db
      .prepare("SELECT name, type FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'")
      .all();
    let fkCount = 0;
    for (const table of EXPECTED_TABLES) {
      fkCount += db.prepare(`PRAGMA foreign_key_list("${table}")`).all().length;
    }
    const violations = db.prepare('PRAGMA foreign_key_check').all();
    const report = evaluateSchemaVerification(
      objects,
      fkCount,
      violations,
      [...EXPECTED_MIGRATIONS],
    );

    assert.equal(report.ok, true, JSON.stringify(report));
    assert.equal(report.tableCount, 19);
    assert.equal(report.migrationCount, 4);
    assert.equal(report.missingMigrations.length, 0);
    assert.equal(report.fkCount, EXPECTED_FK_COUNT);
    assert.equal(report.indexCount, EXPECTED_INDEXES.length);
    assert.equal(report.triggerCount, EXPECTED_TRIGGERS.length);
    assert.equal(report.fkViolations.length, 0);

    // Missing migration in d1_migrations must fail verification
    const missingMig = evaluateSchemaVerification(
      objects,
      fkCount,
      violations,
      ['0001_initial_schema.sql', '0002_schema_parity.sql', '0003_schema_hardening.sql'],
    );
    assert.equal(missingMig.ok, false);
    assert.deepEqual(missingMig.missingMigrations, ['0004_v1_completion.sql']);

    // Unexpected migration in d1_migrations must fail verification
    const unexpectedMig = evaluateSchemaVerification(
      objects,
      fkCount,
      violations,
      [...EXPECTED_MIGRATIONS, '9999_unknown.sql'],
    );
    assert.equal(unexpectedMig.ok, false);
    assert.deepEqual(unexpectedMig.unexpectedMigrations, ['9999_unknown.sql']);

    // Missing trigger or index must fail verification
    const withoutTrigger = objects.filter((o) => o.name !== 'trg_users_demo_no_flip');
    const failed = evaluateSchemaVerification(withoutTrigger, fkCount, violations, [...EXPECTED_MIGRATIONS]);
    assert.equal(failed.ok, false);
    assert.deepEqual(failed.missingTriggers, ['trg_users_demo_no_flip']);
  } finally {
    db.close();
  }
});

test('row-count and demo-count collectors issue separate COUNT(*) queries with zero UNION ALL', () => {
  const db = loadLocalMigratedDb({ withSeed: true });
  try {
    const seenQueries = [];
    const runner = (sql) => {
      seenQueries.push(sql);
      assert.doesNotMatch(sql, /\bUNION\b/i, `Compound UNION query forbidden on D1: ${sql}`);
      return db.prepare(sql).all();
    };

    const counts = collectRowCounts(EXPECTED_TABLES, '--local', runner);
    assert.equal(seenQueries.length, 19);
    assert.equal(counts.users, 6);
    assert.equal(counts.projects, 6);
    assert.equal(counts.project_skills, 40);
    assert.equal(counts.sessions, 0);
    assert.equal(counts.task_comments, 0);

    seenQueries.length = 0;
    const { demoCounts, realCounts } = collectDemoAndRealCounts('--local', runner);
    assert.equal(seenQueries.length, Object.keys(EXPECTED_DEMO_COUNTS).length * 2);
    assert.equal(demoCounts.users, 6);
    assert.equal(realCounts.users, 0);
    assert.equal(demoCounts.contributions, 4);
    assert.equal(realCounts.contributions, 0);

    // Reject unsafe identifiers and unknown demo tables
    assert.throws(() => buildTableCountQuery('users; DROP TABLE users;--'));
    assert.throws(() => buildDemoCountQuery('sessions', 1));
    assert.throws(() => buildDemoCountQuery('users', 2));
  } finally {
    db.close();
  }
});

test('formatWranglerFailure preserves exit status, stderr, and stdout D1 errors', () => {
  const formatted = formatWranglerFailure(
    ['d1', 'execute', 'draftwork-db', '--remote', '--json', '--command', 'SELECT COUNT(*) AS cnt FROM "users";'],
    {
      status: 1,
      stderr: '✘ [ERROR] too many terms in compound SELECT: SQLITE_ERROR',
      stdout: '[{"error":{"text":"D1_ERROR: too many terms in compound SELECT"}}]',
    },
  );
  assert.match(formatted, /exit 1/);
  assert.match(formatted, /too many terms in compound SELECT/);
  assert.match(formatted, /--- stderr ---/);
  assert.match(formatted, /--- stdout ---/);
});

test('parseWranglerJson throws when D1 returns success: false inside JSON envelope', () => {
  assert.throws(
    () => parseWranglerJson('[{"success":false,"error":"D1_ERROR: simulated failure"}]'),
    /simulated failure/,
  );
});

test('d1-provision.mjs source contains no UNION ALL SQL queries', () => {
  const src = fs.readFileSync(path.resolve(process.cwd(), 'scripts/d1-provision.mjs'), 'utf8');
  assert.doesNotMatch(src, /UNION\s+ALL/i);
});

test('seed verification passes on seeded DB and catches count mismatches or safety failures', () => {
  const db = loadLocalMigratedDb({ withSeed: true });
  try {
    const demoCounts = {};
    const realCounts = {};
    for (const table of Object.keys(EXPECTED_DEMO_COUNTS)) {
      demoCounts[table] = db.prepare(`SELECT COUNT(*) AS c FROM "${table}" WHERE is_demo = 1`).get().c;
      realCounts[table] = db.prepare(`SELECT COUNT(*) AS c FROM "${table}" WHERE is_demo = 0`).get().c;
    }
    const safety = db
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM users WHERE is_demo = 1 AND password_hash IS NOT NULL) AS demoUsersWithPassword,
           (SELECT COUNT(*) FROM users WHERE is_demo = 1 AND email_verified_at IS NOT NULL) AS demoUsersVerified,
           (SELECT COUNT(*) FROM contributions WHERE is_demo = 1 AND (verification_status != 'self_reported' OR reviewed_by_user_id IS NOT NULL)) AS demoContributionsVerified`,
      )
      .get();
    const violations = db.prepare('PRAGMA foreign_key_check').all();

    const okReport = evaluateSeedVerification(demoCounts, realCounts, safety, violations);
    assert.equal(okReport.ok, true, JSON.stringify(okReport));
    assert.equal(okReport.realRowTables.length, 0);

    const badReport = evaluateSeedVerification(
      { ...demoCounts, users: 5 },
      { ...realCounts, users: 1 },
      { ...safety, demoUsersVerified: 1 },
      violations,
    );
    assert.equal(badReport.ok, false);
    assert.equal(badReport.mismatches.length, 1);
    assert.equal(badReport.safetyFailures.length, 1);
    assert.equal(badReport.realRowTables.length, 1);
  } finally {
    db.close();
  }
});

test('0004 demo triggers protect contributions.review_status and task_comments.is_demo', () => {
  const db = loadLocalMigratedDb({ withSeed: true });
  try {
    assert.throws(() => {
      db.prepare("UPDATE contributions SET review_status = 'approved' WHERE id = 'con-1'").run();
    });
    assert.throws(() => {
      db.prepare("UPDATE contributions SET review_status = 'rejected' WHERE id = 'con-1'").run();
    });
    db.prepare(
      `INSERT INTO task_comments (id, task_id, user_id, content, is_demo, created_at)
       VALUES ('tc-demo', 't-1', 'u-elena', 'Initial task note', 1, '2026-12-18T00:00:00Z')`,
    ).run();
    assert.throws(() => {
      db.prepare("UPDATE task_comments SET is_demo = 0 WHERE id = 'tc-demo'").run();
    });
  } finally {
    db.close();
  }
});

function loadLocalMigratedDbThrough(migrations) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  const migrationsDir = path.resolve(process.cwd(), MIGRATIONS_DIR);
  for (const file of migrations) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    db.exec(sql);
  }
  return db;
}

test('validateMigrationFileSequence verifies contiguous 0001-0034 repository migrations', () => {
  const report = validateMigrationFileSequence(path.resolve(process.cwd(), MIGRATIONS_DIR));
  assert.equal(report.ok, true, JSON.stringify(report));
  assert.equal(report.missingFromDir.length, 0);
  assert.equal(report.duplicatePrefixes.length, 0);
  assert.equal(report.sequenceGaps.length, 0);
  assert.equal(report.destructiveHits.length, 0);
  assert.deepEqual(report.files, [...ALL_MIGRATIONS_FULL]);
});

test('validateMigrationLedgerOrder rejects skipped gaps, out-of-order entries, duplicates, and unknowns', () => {
  const baseline = ALL_MIGRATIONS_FULL.slice(0, 4);
  const okBaseline = validateMigrationLedgerOrder(baseline);
  assert.equal(okBaseline.ok, true);
  assert.equal(okBaseline.isContiguousPrefix, true);
  assert.equal(okBaseline.pending.length, 30);
  assert.equal(okBaseline.pending[0], '0005_phase2_collaboration.sql');
  assert.equal(okBaseline.pending.at(-1), '0034_academy_plan_profile_snapshot.sql');

  const okFull = validateMigrationLedgerOrder(ALL_MIGRATIONS_FULL);
  assert.equal(okFull.ok, true);
  assert.equal(okFull.pending.length, 0);

  const skippedGap = validateMigrationLedgerOrder([
    ...baseline,
    '0018_gmail_oauth_launch_tickets.sql',
  ]);
  assert.equal(skippedGap.ok, false);
  assert.equal(skippedGap.isContiguousPrefix, false);
  assert.equal(skippedGap.gaps.length, 13);
  assert.equal(skippedGap.gaps[0], '0005_phase2_collaboration.sql');
  assert.equal(skippedGap.gaps.at(-1), '0017_github_account_linking.sql');

  const skippedTo0020 = validateMigrationLedgerOrder([
    ...baseline,
    '0020_github_ecosystem_integration.sql',
  ]);
  assert.equal(skippedTo0020.ok, false);
  assert.equal(skippedTo0020.isContiguousPrefix, false);
  assert.equal(skippedTo0020.gaps.length, 15);
  assert.equal(skippedTo0020.gaps[0], '0005_phase2_collaboration.sql');
  assert.equal(skippedTo0020.gaps.at(-1), '0019_github_oauth_connections.sql');

  const outOfOrder = validateMigrationLedgerOrder([
    '0001_initial_schema.sql',
    '0003_schema_hardening.sql',
    '0002_schema_parity.sql',
    '0004_v1_completion.sql',
  ]);
  assert.equal(outOfOrder.ok, false);
  assert.equal(outOfOrder.outOfOrder, true);

  const duplicate = validateMigrationLedgerOrder([
    '0001_initial_schema.sql',
    '0001_initial_schema.sql',
  ]);
  assert.equal(duplicate.ok, false);
  assert.deepEqual(duplicate.duplicates, ['0001_initial_schema.sql']);

  const unknown = validateMigrationLedgerOrder([
    ...baseline,
    '0099_unknown.sql',
  ]);
  assert.equal(unknown.ok, false);
  assert.deepEqual(unknown.unexpected, ['0099_unknown.sql']);
});

test('evaluateAdditiveUpgradeState approves contiguous baseline upgrade through 0034 and blocks skipped 0018 state', () => {
  const baselineDb = loadLocalMigratedDbThrough(ALL_MIGRATIONS_FULL.slice(0, 4));
  const baselineObjects = baselineDb
    .prepare("SELECT type, name FROM sqlite_master WHERE type IN ('table', 'index', 'trigger')")
    .all();
  baselineObjects.push({ type: 'table', name: 'd1_migrations' });
  baselineDb.close();

  const baselineMigrations = ALL_MIGRATIONS_FULL.slice(0, 4);
  const ready = evaluateAdditiveUpgradeState(baselineObjects, baselineMigrations, { users: 1 });
  assert.equal(ready.status, 'READY_FULL_UPGRADE');
  assert.equal(ready.safeToMigrate, true);
  assert.equal(ready.pendingMigrations.length, 30);
  assert.equal(ready.pendingMigrations[0], '0005_phase2_collaboration.sql');
  assert.equal(ready.pendingMigrations.at(-1), '0034_academy_plan_profile_snapshot.sql');

  // Simulate unsafe manual application of 0018 on top of 0001-0004
  const skippedObjects = [
    ...baselineObjects,
    { type: 'table', name: 'gmail_oauth_launch_tickets' },
  ];
  const skippedMigrations = [...baselineMigrations, '0018_gmail_oauth_launch_tickets.sql'];

  const blockedUpgrade = evaluateAdditiveUpgradeState(skippedObjects, skippedMigrations, { users: 1 });
  assert.equal(blockedUpgrade.status, 'OUT_OF_ORDER_MIGRATIONS');
  assert.equal(blockedUpgrade.safeToMigrate, false);
  assert.equal(blockedUpgrade.ledger.gaps.length, 13);

  // Baseline remote state check still blocks unexpected table/migration
  const blockedRemote = evaluateRemoteState(skippedObjects, skippedMigrations, { users: 1 });
  assert.equal(blockedRemote.safeToMigrate, false);
  assert.equal(blockedRemote.status, 'UNEXPECTED_TABLES');

  // Baseline schema verification still strictly rejects extra 0018 table and migration
  const baselineVerify = evaluateSchemaVerification(skippedObjects, [], 32, skippedMigrations);
  assert.equal(baselineVerify.ok, false);
  assert.deepEqual(baselineVerify.unexpectedTables, ['gmail_oauth_launch_tickets']);
  assert.deepEqual(baselineVerify.unexpectedMigrations, ['0018_gmail_oauth_launch_tickets.sql']);
});

test('D1 inspection recognizes the exact 0001-0025 schema prefix and blocks missing prefix tables', () => {
  const through0025 = ALL_MIGRATIONS_FULL.slice(0, 25);
  const db = loadLocalMigratedDbThrough(through0025);
  try {
    const objects = db
      .prepare("SELECT type, name FROM sqlite_master WHERE type IN ('table', 'index', 'trigger')")
      .all();
    objects.push({ type: 'table', name: 'd1_migrations' });

    const expectedTables = expectedTablesForMigrationPrefix(through0025);
    assert.equal(expectedTables.length, 175);

    const ready = evaluateAdditiveUpgradeState(objects, through0025, {});
    assert.equal(ready.status, 'READY_FULL_UPGRADE', JSON.stringify(ready));
    assert.equal(ready.safeToMigrate, true);
    assert.equal(ready.tableNames.length, 175);
    assert.equal(ready.expectedTableCount, 175);
    assert.deepEqual(ready.missingExpectedTables, []);
    assert.equal(ready.pendingMigrations.length, 9);
    assert.equal(ready.pendingMigrations[0], '0026_the_academy.sql');
    assert.equal(ready.pendingMigrations.at(-1), '0034_academy_plan_profile_snapshot.sql');
    assert.deepEqual(ready.fkViolations ?? [], []);

    const fkBlocked = evaluateAdditiveUpgradeState(
      objects,
      through0025,
      {},
      [],
      [{ table: 'network_profiles', rowid: 7, parent: 'users', fkid: 0 }],
    );
    assert.equal(fkBlocked.status, 'FOREIGN_KEY_VIOLATIONS');
    assert.equal(fkBlocked.safeToMigrate, false);
    assert.equal(fkBlocked.fkViolations.length, 1);

    const missingCoreTable = objects.filter((object) => !(object.type === 'table' && object.name === 'network_profiles'));
    const blocked = evaluateAdditiveUpgradeState(missingCoreTable, through0025, {});
    assert.equal(blocked.status, 'INCONSISTENT_STATE');
    assert.equal(blocked.safeToMigrate, false);
    assert.ok(blocked.missingExpectedTables.includes('network_profiles'));
  } finally {
    db.close();
  }
});
test('0023 cleanup preflight allows retired tables to be absent only before their creating migration', async () => {
  const { evaluate0023CleanupPreconditions, APPROVAL_PHRASES } = await import('./d1-provision.mjs');
  const baseline = ALL_MIGRATIONS_FULL.slice(0, 4);
  const beforeLegacyTablesExist = evaluate0023CleanupPreconditions({
    objects: [],
    migrationNames: baseline,
    legacyRowCounts: {},
    incomingFkRefs: [],
    cleanupApproval: APPROVAL_PHRASES.cleanupLegacyCurrencies,
  });
  assert.equal(beforeLegacyTablesExist.ok, true, JSON.stringify(beforeLegacyTablesExist));

  const afterCreditLedgerCreation = ALL_MIGRATIONS_FULL.slice(0, 13);
  const missingCreditLedger = evaluate0023CleanupPreconditions({
    objects: [],
    migrationNames: afterCreditLedgerCreation,
    legacyRowCounts: {},
    incomingFkRefs: [],
    cleanupApproval: APPROVAL_PHRASES.cleanupLegacyCurrencies,
  });
  assert.equal(missingCreditLedger.ok, false);
  assert.ok(missingCreditLedger.blockers.some((reason) => reason.includes('credit_ledger_entries')));
});

test('upgrade preflight permits only the declared pre-0023 legacy tables and proves cleanup readiness', async () => {
  const { RETIRED_TABLES_IN_0023 } = await import('./schema-invariants.mjs');
  const through0021 = ALL_MIGRATIONS_FULL.slice(0, 21);
  const through0022 = ALL_MIGRATIONS_FULL.slice(0, 22);
  const legacyAt0021 = ['credit_ledger_entries', 'gaming_points_ledger', 'nysor_progression_ledger'];
  const baseObjects = EXPECTED_FULL_TABLES.map((name) => ({ type: 'table', name }));
  const objects0021 = [
    ...baseObjects,
    ...legacyAt0021.map((name) => ({ type: 'table', name })),
    { type: 'table', name: 'd1_migrations' },
  ];
  const zeroLegacyCounts = Object.fromEntries(legacyAt0021.map((name) => [name, 0]));

  const ready0021 = evaluateAdditiveUpgradeState(objects0021, through0021, zeroLegacyCounts, []);
  assert.equal(ready0021.status, 'READY_FULL_UPGRADE', JSON.stringify(ready0021));
  assert.equal(ready0021.safeToMigrate, true);
  assert.deepEqual(ready0021.unexpectedTables, []);

  const unknownTable = evaluateAdditiveUpgradeState(
    [...objects0021, { type: 'table', name: 'unrecognized_custom_table' }],
    through0021,
    zeroLegacyCounts,
    [],
  );
  assert.equal(unknownTable.status, 'UNEXPECTED_TABLES');
  assert.equal(unknownTable.safeToMigrate, false);
  assert.deepEqual(unknownTable.unexpectedTables, ['unrecognized_custom_table']);

  const nonEmptyLegacy = evaluateAdditiveUpgradeState(
    objects0021,
    through0021,
    { ...zeroLegacyCounts, credit_ledger_entries: 2 },
    [],
  );
  assert.equal(nonEmptyLegacy.status, 'LEGACY_CLEANUP_BLOCKED');
  assert.equal(nonEmptyLegacy.safeToMigrate, false);
  assert.ok(nonEmptyLegacy.reasons.some((reason) => reason.includes('credit_ledger_entries')));

  const inboundReference = evaluateAdditiveUpgradeState(
    objects0021,
    through0021,
    zeroLegacyCounts,
    [{ fromTable: 'active_table', fromColumn: 'legacy_id', toTable: 'credit_ledger_entries' }],
  );
  assert.equal(inboundReference.status, 'LEGACY_CLEANUP_BLOCKED');
  assert.equal(inboundReference.safeToMigrate, false);
  assert.ok(inboundReference.reasons.some((reason) => reason.includes('active_table')));

  const objects0022 = [
    ...objects0021,
    ...RETIRED_TABLES_IN_0023
      .filter((name) => !legacyAt0021.includes(name))
      .map((name) => ({ type: 'table', name })),
  ];
  const zeroAllRetiredCounts = Object.fromEntries(RETIRED_TABLES_IN_0023.map((name) => [name, 0]));
  const ready0022 = evaluateAdditiveUpgradeState(objects0022, through0022, zeroAllRetiredCounts, []);
  assert.equal(ready0022.status, 'READY_FULL_UPGRADE', JSON.stringify(ready0022));
  assert.equal(ready0022.safeToMigrate, true);
  assert.deepEqual(ready0022.cleanupPreflight.incomingFkRefs, []);

  const staleRetiredAfter0023 = evaluateAdditiveUpgradeState(
    objects0022,
    [...through0022, '0023_remove_legacy_currencies.sql'],
    zeroAllRetiredCounts,
    [],
  );
  assert.equal(staleRetiredAfter0023.status, 'UNEXPECTED_TABLES');
  assert.equal(staleRetiredAfter0023.safeToMigrate, false);
  assert.deepEqual(
    staleRetiredAfter0023.unexpectedTables.sort(),
    RETIRED_TABLES_IN_0023.slice().sort(),
  );
});

test('full 0001-0034 SQLite migration sequence passes evaluateFullSchemaVerification with 192 tables, append-only triggers, and 0 FK issues', () => {
  const db = loadLocalMigratedDbThrough(ALL_MIGRATIONS_FULL);
  try {
    const objects = db
      .prepare("SELECT type, name FROM sqlite_master WHERE type IN ('table', 'index', 'trigger')")
      .all();
    const violations = db.prepare('PRAGMA foreign_key_check').all();

    const report = evaluateFullSchemaVerification(objects, violations, [...ALL_MIGRATIONS_FULL]);
    assert.equal(report.ok, true, JSON.stringify(report));
    assert.equal(report.tableCount, EXPECTED_FULL_TABLES.length);
    assert.equal(report.tableCount, 192);
    assert.equal(report.migrationCount, 34);
    assert.equal(report.indexCount, EXPECTED_FULL_INDEX_COUNT);
    assert.equal(report.triggerCount, EXPECTED_FULL_TRIGGER_COUNT);
    assert.deepEqual(report.missingAppendOnlyTriggers, []);
    assert.equal(report.fkViolations.length, 0);
    assert.equal(report.ledger.ok, true);

    // Dropping a required append-only trigger must fail verification even if total trigger count stays high
    const missingTrigObjects = objects.filter((o) => !(o.type === 'trigger' && o.name === 'trg_dp_ledger_no_delete'));
    const failedVerify = evaluateFullSchemaVerification(missingTrigObjects, violations, [...ALL_MIGRATIONS_FULL]);
    assert.equal(failedVerify.ok, false);
    assert.ok(failedVerify.missingAppendOnlyTriggers.includes('draftwork_points_ledger:trg_dp_ledger_no_delete'));

    const upToDate = evaluateAdditiveUpgradeState(
      [...objects, { type: 'table', name: 'd1_migrations' }],
      [...ALL_MIGRATIONS_FULL],
      { users: 1 },
    );
    assert.equal(upToDate.status, 'FULL_SCHEMA_UP_TO_DATE');
    assert.equal(upToDate.safeToMigrate, false);
    assert.equal(upToDate.pendingMigrations.length, 0);
  } finally {
    db.close();
  }
});

test('evaluate0023CleanupPreconditions blocks non-empty tables, external FKs, missing tables, and missing separate approval phrase', async () => {
  const { evaluate0023CleanupPreconditions, APPROVAL_PHRASES } = await import('./d1-provision.mjs');
  const { RETIRED_TABLES_IN_0023 } = await import('./schema-invariants.mjs');
  const through0022 = ALL_MIGRATIONS_FULL.slice(0, 22);
  const objects = RETIRED_TABLES_IN_0023.map((name) => ({ type: 'table', name }));
  const emptyCounts = Object.fromEntries(RETIRED_TABLES_IN_0023.map((t) => [t, 0]));

  // Generic migrate approval MUST NOT bypass 0023 destructive cleanup gate
  const missingApproval = evaluate0023CleanupPreconditions({
    objects,
    migrationNames: through0022,
    legacyRowCounts: emptyCounts,
    incomingFkRefs: [],
    cleanupApproval: APPROVAL_PHRASES.migrate,
  });
  assert.equal(missingApproval.ok, false);
  assert.ok(missingApproval.blockers.some((b) => b.includes(APPROVAL_PHRASES.cleanupLegacyCurrencies)));

  // Non-empty legacy table must abort
  const nonEmpty = evaluate0023CleanupPreconditions({
    objects,
    migrationNames: through0022,
    legacyRowCounts: { ...emptyCounts, credit_ledger_entries: 3 },
    incomingFkRefs: [],
    cleanupApproval: APPROVAL_PHRASES.cleanupLegacyCurrencies,
  });
  assert.equal(nonEmpty.ok, false);
  assert.ok(nonEmpty.blockers.some((b) => b.includes('credit_ledger_entries')));

  // External FK pointing into retired table must abort
  const extFk = evaluate0023CleanupPreconditions({
    objects,
    migrationNames: through0022,
    legacyRowCounts: emptyCounts,
    incomingFkRefs: [{ fromTable: 'some_custom_table', fromColumn: 'credit_id', toTable: 'credit_ledger_entries' }],
    cleanupApproval: APPROVAL_PHRASES.cleanupLegacyCurrencies,
  });
  assert.equal(extFk.ok, false);
  assert.ok(extFk.blockers.some((b) => b.includes('some_custom_table')));

  // Missing expected retired table after 0022 must abort
  const missingTable = evaluate0023CleanupPreconditions({
    objects: objects.filter((o) => o.name !== 'gaming_points_ledger'),
    migrationNames: through0022,
    legacyRowCounts: emptyCounts,
    incomingFkRefs: [],
    cleanupApproval: APPROVAL_PHRASES.cleanupLegacyCurrencies,
  });
  assert.equal(missingTable.ok, false);
  assert.ok(missingTable.blockers.some((b) => b.includes('gaming_points_ledger')));

  // Passes cleanly only when all preconditions hold AND separate approval matches
  const ok = evaluate0023CleanupPreconditions({
    objects,
    migrationNames: through0022,
    legacyRowCounts: emptyCounts,
    incomingFkRefs: [],
    cleanupApproval: APPROVAL_PHRASES.cleanupLegacyCurrencies,
  });
  assert.equal(ok.ok, true, JSON.stringify(ok));
});




test('remote D1 workflow stays manual and requires a durable backup restore before migrate', () => {
  const workflowPath = path.resolve(process.cwd(), '.github/workflows/d1-provision-once.yml');
  const workflow = fs.readFileSync(workflowPath, 'utf8');
  assert.match(workflow, /^on:\s*$/m);
  assert.match(workflow, /^\s{2}workflow_dispatch:/m);
  assert.doesNotMatch(workflow, /^  (push|pull_request|schedule):/m);
  assert.match(workflow, /^          - backup$/m);
  assert.match(workflow, /confirm_backup_restore:/);
  assert.match(workflow, /BACKUP_STORED_AND_RESTORE_VERIFIED/);
  assert.match(workflow, /if: inputs\.mode == 'backup' \|\| inputs\.mode == 'migrate'/);
  assert.match(workflow, /if: inputs\.mode != 'backup'/);
  assert.match(workflow, /retention-days: 3/);
});
