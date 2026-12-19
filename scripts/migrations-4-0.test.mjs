import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

const ROOT = process.cwd();
const MIGRATIONS_DIR = path.join(ROOT, 'database', 'migrations');
const SEED_PATH = path.join(ROOT, 'database', 'seed.sql');

const ALL_FILES = [
  '0001_initial_schema.sql',
  '0002_schema_parity.sql',
  '0003_schema_hardening.sql',
  '0004_v1_completion.sql',
  '0005_phase2_collaboration.sql',
  '0006_phase3_knowledge.sql',
  '0007_phase4_5_6_platform.sql',
  '0008_v3_community_mentorship.sql',
  '0009_v3_orgs_opportunities.sql',
  '0010_v3_ai_automation_admin.sql',
  '0011_v4_professional_marketplace.sql',
];

function loadSql(file) {
  return fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
}

test('full migration chain 0001–0011 applies cleanly on empty DB and upgrade-from-0004 with zero FK violations', () => {
  // Empty DB
  const empty = new DatabaseSync(':memory:');
  empty.exec('PRAGMA foreign_keys = ON;');
  for (const file of ALL_FILES) empty.exec(loadSql(file));
  assert.deepEqual(empty.prepare('PRAGMA foreign_key_check').all(), []);
  const tables = empty
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all()
    .map((r) => r.name);
  for (const required of [
    'portfolio_profiles',
    'portfolio_case_studies',
    'external_provider_connections',
    'external_achievements',
    'hiring_profiles',
    'hiring_pipeline_notes',
    'recruiter_blocks',
    'project_contracts',
    'contract_milestones',
    'freelance_seller_profiles',
    'service_listings',
    'service_packages',
    'service_orders',
    'service_reviews',
    'marketplace_payment_records',
    'user_eligibility_declarations',
    'marketplace_disputes',
    'attribution_disputes',
  ]) {
    assert.ok(tables.includes(required), `Missing table ${required}`);
  }
  empty.close();

  // Upgrade from 0004 + seed.sql
  const seeded = new DatabaseSync(':memory:');
  seeded.exec('PRAGMA foreign_keys = ON;');
  for (const file of ALL_FILES.slice(0, 4)) seeded.exec(loadSql(file));
  seeded.exec(fs.readFileSync(SEED_PATH, 'utf8'));
  const usersBefore = seeded.prepare('SELECT COUNT(*) AS c FROM users WHERE is_demo = 1').get().c;
  const projectsBefore = seeded.prepare('SELECT COUNT(*) AS c FROM projects WHERE is_demo = 1').get().c;
  for (const file of ALL_FILES.slice(4)) seeded.exec(loadSql(file));
  assert.equal(seeded.prepare('SELECT COUNT(*) AS c FROM users WHERE is_demo = 1').get().c, usersBefore);
  assert.equal(seeded.prepare('SELECT COUNT(*) AS c FROM projects WHERE is_demo = 1').get().c, projectsBefore);
  assert.deepEqual(seeded.prepare('PRAGMA foreign_key_check').all(), []);
  seeded.close();
});

test('0011 constraints prevent self-orders, uncompleted reviews, outsider reviews, self-reviews, duplicate reviews, and destructive SQL', () => {
  const sql = loadSql('0011_v4_professional_marketplace.sql');
  const stripped = sql.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.equal(/\bDROP\s+TABLE\b/i.test(stripped), false);
  assert.equal(/\bDROP\s+COLUMN\b/i.test(stripped), false);

  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  for (const file of ALL_FILES) db.exec(loadSql(file));
  db.exec(fs.readFileSync(SEED_PATH, 'utf8'));
  const users = db.prepare('SELECT id FROM users LIMIT 3').all();
  const [buyer, seller, outsider] = users;
  const now = new Date().toISOString();

  // Self-order blocked
  assert.throws(() => {
    db.prepare(
      `INSERT INTO service_orders (id, buyer_user_id, seller_user_id, title, scope_summary, price_cents, delivery_days, status, created_at, updated_at)
       VALUES ('ord-self', ?, ?, 'Self Order', 'Invalid', 5000, 5, 'requested', ?, ?)`
    ).run(buyer.id, buyer.id, now, now);
  });

  // Valid order starts as requested
  db.prepare(
    `INSERT INTO service_orders (id, buyer_user_id, seller_user_id, title, scope_summary, price_cents, delivery_days, status, created_at, updated_at)
     VALUES ('ord-1', ?, ?, 'Build API', 'REST endpoint', 10000, 5, 'requested', ?, ?)`
  ).run(buyer.id, seller.id, now, now);

  // Review blocked while not completed
  assert.throws(() => {
    db.prepare(
      `INSERT INTO service_reviews (id, order_id, reviewer_user_id, subject_user_id, rating, comment, created_at)
       VALUES ('rev-early', 'ord-1', ?, ?, 5, 'Too early', ?)`
    ).run(buyer.id, seller.id, now);
  });

  // Complete order
  db.prepare("UPDATE service_orders SET status = 'completed', completed_at = ? WHERE id = 'ord-1'").run(now);

  // Outsider review blocked
  assert.throws(() => {
    db.prepare(
      `INSERT INTO service_reviews (id, order_id, reviewer_user_id, subject_user_id, rating, comment, created_at)
       VALUES ('rev-out', 'ord-1', ?, ?, 5, 'Fake review', ?)`
    ).run(outsider.id, seller.id, now);
  });

  // Self-review blocked
  assert.throws(() => {
    db.prepare(
      `INSERT INTO service_reviews (id, order_id, reviewer_user_id, subject_user_id, rating, comment, created_at)
       VALUES ('rev-self', 'ord-1', ?, ?, 5, 'Self praise', ?)`
    ).run(seller.id, seller.id, now);
  });

  // Legitimate review succeeds
  db.prepare(
    `INSERT INTO service_reviews (id, order_id, reviewer_user_id, subject_user_id, rating, comment, created_at)
     VALUES ('rev-1', 'ord-1', ?, ?, 5, 'Great API delivery', ?)`
  ).run(buyer.id, seller.id, now);

  // Duplicate review blocked
  assert.throws(() => {
    db.prepare(
      `INSERT INTO service_reviews (id, order_id, reviewer_user_id, subject_user_id, rating, comment, created_at)
       VALUES ('rev-dup', 'ord-1', ?, ?, 4, 'Second review', ?)`
    ).run(buyer.id, seller.id, now);
  });

  db.close();
});
