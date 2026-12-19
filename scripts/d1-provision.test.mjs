import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  APPROVAL_PHRASES,
  EXPECTED_DEMO_COUNTS,
  EXPECTED_FK_COUNT,
  EXPECTED_INDEXES,
  EXPECTED_TABLES,
  EXPECTED_TRIGGERS,
  checkApprovalGate,
  evaluateRemoteState,
  evaluateSchemaVerification,
  evaluateSeedVerification,
  parseWranglerJson,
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

  const full = evaluateRemoteState(
    EXPECTED_TABLES.map((name) => ({ name, type: 'table' })),
    ['0001_initial_schema.sql', '0002_schema_parity.sql', '0003_schema_hardening.sql'],
    {},
  );
  assert.equal(full.status, 'FULL_SCHEMA_PRESENT');
  assert.equal(full.safeToMigrate, false);
});

test('schema verification passes on real 0001-0003 SQLite DB with exact counts', () => {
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
    const report = evaluateSchemaVerification(objects, fkCount, violations);

    assert.equal(report.ok, true, JSON.stringify(report));
    assert.equal(report.tableCount, 18);
    assert.equal(report.fkCount, EXPECTED_FK_COUNT);
    assert.equal(report.indexCount, EXPECTED_INDEXES.length);
    assert.equal(report.triggerCount, EXPECTED_TRIGGERS.length);
    assert.equal(report.fkViolations.length, 0);

    // Missing trigger or index must fail verification
    const withoutTrigger = objects.filter((o) => o.name !== 'trg_users_demo_no_flip');
    const failed = evaluateSchemaVerification(withoutTrigger, fkCount, violations);
    assert.equal(failed.ok, false);
    assert.deepEqual(failed.missingTriggers, ['trg_users_demo_no_flip']);
  } finally {
    db.close();
  }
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
