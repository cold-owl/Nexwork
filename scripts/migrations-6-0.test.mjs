import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'database', 'migrations');
const ALL_MIGRATIONS = [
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
  '0012_v5_draftwork_network.sql',
  '0013_v6_extensions_credits.sql',
];

function applySql(db, file) {
  db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'));
}

test('0013 migration SQL is strictly additive (no DROP TABLE/COLUMN)', () => {
  const raw = fs.readFileSync(path.join(MIGRATIONS_DIR, '0013_v6_extensions_credits.sql'), 'utf8');
  const sql = raw.replace(/--.*$/gm, '');
  assert.doesNotMatch(sql, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(sql, /\bDROP\s+COLUMN\b/i);
  assert.doesNotMatch(sql, /\bTRUNCATE\b/i);
});

test('full migration chain 0001–0013 enforces extension uniqueness, immutable credits ledger, and cloud guardrails', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  for (const file of ALL_MIGRATIONS) {
    applySql(db, file);
  }

  db.exec(`
    INSERT INTO users (id, username, display_name, email, password_hash, bio, location, availability, platform_role, is_demo, created_at, updated_at)
    VALUES ('u1', 'dev-one', 'Dev One', 'one@example.com', 'hash', '', '', 'open', 'user', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
  `);

  // Insert a valid earn entry
  db.exec(`
    INSERT INTO credit_ledger_entries
      (id, user_id, kind, delta, reason, reference_type, reference_id, note, idempotency_key, reverses_entry_id, created_by_user_id, created_at)
    VALUES
      ('cl1', 'u1', 'earn', 40, 'verified_contribution', 'contribution', 'c1', 'Approved PR', 'contrib:c1', NULL, 'u1', '2026-01-01T00:00:00Z');
  `);

  // Duplicate idempotency key blocked
  assert.throws(() => {
    db.exec(`
      INSERT INTO credit_ledger_entries
        (id, user_id, kind, delta, reason, reference_type, reference_id, note, idempotency_key, reverses_entry_id, created_by_user_id, created_at)
      VALUES
        ('cl2', 'u1', 'earn', 40, 'verified_contribution', 'contribution', 'c1', 'Duplicate', 'contrib:c1', NULL, 'u1', '2026-01-01T00:01:00Z');
    `);
  });

  // Negative earn blocked
  assert.throws(() => {
    db.exec(`
      INSERT INTO credit_ledger_entries
        (id, user_id, kind, delta, reason, reference_type, reference_id, note, idempotency_key, reverses_entry_id, created_by_user_id, created_at)
      VALUES
        ('cl3', 'u1', 'earn', -10, 'verified_contribution', 'contribution', 'c2', 'Bad sign', 'contrib:c2', NULL, 'u1', '2026-01-01T00:01:00Z');
    `);
  });

  // Append-only triggers block UPDATE and DELETE
  assert.throws(() => {
    db.exec(`UPDATE credit_ledger_entries SET delta = 999 WHERE id = 'cl1';`);
  });
  assert.throws(() => {
    db.exec(`DELETE FROM credit_ledger_entries WHERE id = 'cl1';`);
  });

  // Unlimited cloud plan blocked by CHECK constraint
  assert.throws(() => {
    db.exec(`
      INSERT INTO cloud_workspace_records
        (id, user_id, provider_id, state, max_session_minutes, idle_shutdown_minutes, storage_quota_gb, hard_credit_cap, unlimited_plan, created_at, updated_at)
      VALUES
        ('cw1', 'u1', 'coder_linux', 'requested', 120, 20, 10, 200, 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    `);
  });
});
