import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

const ROOT = process.cwd();
const MIGRATIONS_DIR = path.join(ROOT, 'database', 'migrations');
const SEED_PATH = path.join(ROOT, 'database', 'seed.sql');

function loadSql(filePath) {
  return fs.readFileSync(filePath, 'utf8');
}

function bootstrapFullV3Db() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  for (const file of [
    '0001_initial_schema.sql',
    '0002_schema_parity.sql',
    '0003_schema_hardening.sql',
    '0004_v1_completion.sql',
  ]) {
    db.exec(loadSql(path.join(MIGRATIONS_DIR, file)));
  }
  db.exec(loadSql(SEED_PATH));
  for (const file of [
    '0005_phase2_collaboration.sql',
    '0006_phase3_knowledge.sql',
    '0007_phase4_5_6_platform.sql',
    '0008_v3_community_mentorship.sql',
    '0009_v3_orgs_opportunities.sql',
    '0010_v3_ai_automation_admin.sql',
  ]) {
    db.exec(loadSql(path.join(MIGRATIONS_DIR, file)));
  }
  return db;
}

test('full migration chain 0001–0010 applies cleanly over seed.sql with zero FK violations', () => {
  const db = bootstrapFullV3Db();
  const fkViolations = db.prepare('PRAGMA foreign_key_check').all();
  assert.deepEqual(fkViolations, []);

  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((r) => r.name);

  for (const expected of [
    'community_post_revisions',
    'community_bookmarks',
    'community_topic_subscriptions',
    'community_accepted_answers',
    'mentorship_profiles',
    'mentorship_requests',
    'mentorship_goals',
    'mentorship_sessions',
    'learning_plans',
    'learning_resources',
    'organizations',
    'organization_members',
    'organization_teams',
    'organization_announcements',
    'organization_projects',
    'opportunities',
    'opportunity_applications',
    'talent_discovery_opt_in',
    'ai_usage_logs',
    'project_automations',
    'automation_executions',
    'api_keys',
    'platform_notices',
    'account_restrictions',
    'search_analytics_events',
  ]) {
    assert.ok(tables.includes(expected), `Missing v3 table ${expected}`);
  }
  db.close();
});

test('v3 constraints enforce no self-mentorship, unique org membership, unique opportunity application, and unique hashed API key', () => {
  const db = bootstrapFullV3Db();
  const users = db.prepare('SELECT id FROM users LIMIT 2').all();
  const [u1, u2] = users;
  const now = new Date().toISOString();

  // Self-mentorship rejected
  assert.throws(() => {
    db.prepare(
      `INSERT INTO mentorship_requests (id, mentor_id, learner_id, topic, status, created_at)
       VALUES ('m-self', ?, ?, 'Rust', 'pending', ?)`
    ).run(u1.id, u1.id, now);
  });

  // Org membership uniqueness
  db.prepare(
    `INSERT INTO organizations (id, slug, name, created_by_user_id, created_at, updated_at)
     VALUES ('org-1', 'open-lab', 'Open Lab', ?, ?, ?)`
  ).run(u1.id, now, now);
  db.prepare(
    `INSERT INTO organization_members (id, organization_id, user_id, role, status, joined_at)
     VALUES ('om-1', 'org-1', ?, 'owner', 'active', ?)`
  ).run(u1.id, now);
  assert.throws(() => {
    db.prepare(
      `INSERT INTO organization_members (id, organization_id, user_id, role, status, joined_at)
       VALUES ('om-dup', 'org-1', ?, 'admin', 'active', ?)`
    ).run(u1.id, now);
  });

  // Opportunity duplicate application blocked
  db.prepare(
    `INSERT INTO opportunities (id, title, role_title, compensation_type, description, status, created_at, updated_at)
     VALUES ('opp-1', 'Core Maintainer', 'Systems Eng', 'unpaid_open_source', 'Help build runtime.', 'published', ?, ?)`
  ).run(now, now);
  db.prepare(
    `INSERT INTO opportunity_applications (id, opportunity_id, applicant_user_id, cover_note, created_at, updated_at)
     VALUES ('app-1', 'opp-1', ?, 'Excited to help.', ?, ?)`
  ).run(u2.id, now, now);
  assert.throws(() => {
    db.prepare(
      `INSERT INTO opportunity_applications (id, opportunity_id, applicant_user_id, cover_note, created_at, updated_at)
       VALUES ('app-dup', 'opp-1', ?, 'Duplicate.', ?, ?)`
    ).run(u2.id, now, now);
  });

  // API key hash uniqueness
  db.prepare(
    `INSERT INTO api_keys (id, user_id, label, key_prefix, key_hash, created_at)
     VALUES ('ak-1', ?, 'CLI', 'dw_live_abc123', 'deadbeefhash', ?)`
  ).run(u1.id, now);
  assert.throws(() => {
    db.prepare(
      `INSERT INTO api_keys (id, user_id, label, key_prefix, key_hash, created_at)
       VALUES ('ak-2', ?, 'CLI2', 'dw_live_xyz', 'deadbeefhash', ?)`
    ).run(u1.id, now);
  });

  db.close();
});

test('empty database provisions cleanly across 0001–0010 and passes evaluateV3SchemaVerification', async () => {
  const { ALL_MIGRATIONS_V3, evaluateV3SchemaVerification } = await import('./d1-provision.mjs');
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  for (const file of ALL_MIGRATIONS_V3) {
    db.exec(loadSql(path.join(MIGRATIONS_DIR, file)));
  }
  const objects = db
    .prepare("SELECT name, type FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name")
    .all();
  const fkViolations = db.prepare('PRAGMA foreign_key_check').all();
  const report = evaluateV3SchemaVerification(objects, fkViolations, [...ALL_MIGRATIONS_V3]);
  assert.equal(report.ok, true, JSON.stringify(report));
  assert.equal(report.tableCount, report.expectedTableCount);
  assert.deepEqual(report.missingTables, []);
  assert.deepEqual(report.unexpectedTables, []);
  assert.deepEqual(report.fkViolations, []);
  db.close();
});

test('upgrade from 0004 baseline with demo data preserves every existing count with zero FK violations', async () => {
  const { EXPECTED_DEMO_COUNTS, EXPECTED_MIGRATIONS, ALL_MIGRATIONS_V3 } = await import('./d1-provision.mjs');
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  for (const file of EXPECTED_MIGRATIONS) {
    db.exec(loadSql(path.join(MIGRATIONS_DIR, file)));
  }
  db.exec(loadSql(SEED_PATH));

  const before = {};
  for (const table of Object.keys(EXPECTED_DEMO_COUNTS)) {
    before[table] = db.prepare(`SELECT COUNT(*) AS cnt FROM "${table}" WHERE is_demo = 1`).get().cnt;
  }

  for (const file of ALL_MIGRATIONS_V3.slice(EXPECTED_MIGRATIONS.length)) {
    db.exec(loadSql(path.join(MIGRATIONS_DIR, file)));
  }

  for (const [table, expectedCount] of Object.entries(before)) {
    const afterCount = db.prepare(`SELECT COUNT(*) AS cnt FROM "${table}" WHERE is_demo = 1`).get().cnt;
    assert.equal(afterCount, expectedCount, `Row count changed for ${table} during upgrade`);
  }
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  db.close();
});

test('migration file sequence has zero duplicate prefixes and zero destructive DROP statements in 0005–0010', async () => {
  const { validateMigrationFileSequence } = await import('./d1-provision.mjs');
  const check = validateMigrationFileSequence(MIGRATIONS_DIR);
  assert.equal(check.ok, true, JSON.stringify(check));
  assert.deepEqual(check.duplicatePrefixes, []);
  assert.deepEqual(check.destructiveHits, []);
  assert.deepEqual(check.missingFromDir, []);
});
