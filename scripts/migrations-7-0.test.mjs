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
  '0014_v7_draftwork_gaming.sql',
];

function applySql(db, file) {
  db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'));
}

test('0014 migration SQL is strictly additive (no DROP TABLE/COLUMN or TRUNCATE)', () => {
  const raw = fs.readFileSync(path.join(MIGRATIONS_DIR, '0014_v7_draftwork_gaming.sql'), 'utf8');
  const sql = raw.replace(/--.*$/gm, '');
  assert.doesNotMatch(sql, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(sql, /\bDROP\s+COLUMN\b/i);
  assert.doesNotMatch(sql, /\bTRUNCATE\b/i);
});

test('full migration chain 0001–0014 enforces GP ledger immutability, positive deltas, and idempotency', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  for (const file of ALL_MIGRATIONS) {
    applySql(db, file);
  }

  db.exec(`
    INSERT INTO users (id, username, display_name, email, password_hash, bio, location, availability, platform_role, is_demo, created_at, updated_at)
    VALUES ('u1', 'player-one', 'Player One', 'p1@example.com', 'hash', '', '', 'open', 'user', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    INSERT INTO gaming_missions (id, slug, title, track, difficulty, summary, description, points_reward, season_id, created_by_user_id, created_at)
    VALUES ('m1', 'nysor-test', 'Nysor Cycle Test', 'nysor', 'starter', 'Summary', 'Desc', 50, 'season-2026-q4', 'u1', '2026-01-01T00:00:00Z');
    INSERT INTO gaming_submissions (id, mission_id, user_id, summary, evidence_url, status, created_at)
    VALUES ('s1', 'm1', 'u1', 'Submitted minimal cycle test fixtures', 'https://github.com/cold-owl/project-nysor', 'accepted', '2026-01-01T00:00:00Z');
  `);

  // Valid GP award
  db.exec(`
    INSERT INTO gaming_points_ledger (id, user_id, delta, track, season_id, mission_id, submission_id, reason, idempotency_key, created_at)
    VALUES ('gp1', 'u1', 50, 'nysor', 'season-2026-q4', 'm1', 's1', 'Accepted mission', 'mission:s1', '2026-01-01T00:00:00Z');
  `);

  // Duplicate idempotency key blocked
  assert.throws(() => {
    db.exec(`
      INSERT INTO gaming_points_ledger (id, user_id, delta, track, season_id, mission_id, submission_id, reason, idempotency_key, created_at)
      VALUES ('gp2', 'u1', 50, 'nysor', 'season-2026-q4', 'm1', 's1', 'Duplicate award', 'mission:s1', '2026-01-01T00:01:00Z');
    `);
  });

  // Zero or negative delta blocked
  assert.throws(() => {
    db.exec(`
      INSERT INTO gaming_points_ledger (id, user_id, delta, track, season_id, mission_id, submission_id, reason, idempotency_key, created_at)
      VALUES ('gp3', 'u1', 0, 'nysor', 'season-2026-q4', 'm1', 's1', 'Zero', 'mission:s1:zero', '2026-01-01T00:01:00Z');
    `);
  });

  // Append-only triggers block UPDATE and DELETE
  assert.throws(() => {
    db.exec(`UPDATE gaming_points_ledger SET delta = 999 WHERE id = 'gp1';`);
  });
  assert.throws(() => {
    db.exec(`DELETE FROM gaming_points_ledger WHERE id = 'gp1';`);
  });
});
