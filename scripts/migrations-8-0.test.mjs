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
  '0015_v8_nysor_lobby.sql',
];

function applySql(db, file) {
  db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'));
}

test('0015 migration SQL is strictly additive (no DROP TABLE/COLUMN or TRUNCATE)', () => {
  const raw = fs.readFileSync(path.join(MIGRATIONS_DIR, '0015_v8_nysor_lobby.sql'), 'utf8');
  const sql = raw.replace(/--.*$/gm, '');
  assert.doesNotMatch(sql, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(sql, /\bDROP\s+COLUMN\b/i);
  assert.doesNotMatch(sql, /\bTRUNCATE\b/i);
});

test('full migration chain 0001–0015 enforces quest hierarchy FKs and immutable NP ledger', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  for (const file of ALL_MIGRATIONS) {
    applySql(db, file);
  }

  db.exec(`
    INSERT INTO users (id, username, display_name, email, password_hash, bio, location, availability, platform_role, is_demo, created_at, updated_at)
    VALUES ('u1', 'nysor-dev', 'Nysor Dev', 'n1@example.com', 'hash', '', '', 'open', 'user', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    INSERT INTO nysor_quests (id, slug, parent_quest_id, title, specialization, difficulty, target_min_rank, target_max_rank, objective, context, expected_outcome, verification_requirements, reward_points, created_by_user_id, created_at)
    VALUES ('q-parent', 'parent-obj', NULL, 'Parent Objective', 'graphs', 'advanced', 'engineer', 'principal', 'Harden graphs', 'Ctx', 'Done', 'Maintainer', 220, 'u1', '2026-01-01T00:00:00Z');
    INSERT INTO nysor_quests (id, slug, parent_quest_id, title, specialization, difficulty, target_min_rank, target_max_rank, objective, context, expected_outcome, verification_requirements, reward_points, created_by_user_id, created_at)
    VALUES ('q-child', 'child-task', 'q-parent', 'Child Task', 'docs_qa', 'beginner', 'recruit', 'initiate', 'Run fixtures', 'Ctx', 'Report', 'Peer', 35, 'u1', '2026-01-01T00:00:00Z');
    INSERT INTO nysor_quest_submissions (id, quest_id, user_id, summary, evidence_url, status, created_at)
    VALUES ('s1', 'q-child', 'u1', 'Completed fixture run report', 'https://github.com/cold-owl/project-nysor', 'accepted', '2026-01-01T00:00:00Z');
  `);

  db.exec(`
    INSERT INTO nysor_progression_ledger (id, user_id, delta, specialization, difficulty, quest_id, submission_id, reason, idempotency_key, created_at)
    VALUES ('np1', 'u1', 35, 'docs_qa', 'beginner', 'q-child', 's1', 'Accepted', 'nysor-quest:s1', '2026-01-01T00:00:00Z');
  `);

  // Duplicate idempotency key blocked
  assert.throws(() => {
    db.exec(`
      INSERT INTO nysor_progression_ledger (id, user_id, delta, specialization, difficulty, quest_id, submission_id, reason, idempotency_key, created_at)
      VALUES ('np2', 'u1', 35, 'docs_qa', 'beginner', 'q-child', 's1', 'Dup', 'nysor-quest:s1', '2026-01-01T00:01:00Z');
    `);
  });

  // Zero/negative delta blocked
  assert.throws(() => {
    db.exec(`
      INSERT INTO nysor_progression_ledger (id, user_id, delta, specialization, difficulty, quest_id, submission_id, reason, idempotency_key, created_at)
      VALUES ('np3', 'u1', 0, 'docs_qa', 'beginner', 'q-child', 's1', 'Zero', 'nysor-quest:s1:zero', '2026-01-01T00:01:00Z');
    `);
  });

  // Append-only triggers block UPDATE and DELETE
  assert.throws(() => {
    db.exec(`UPDATE nysor_progression_ledger SET delta = 999 WHERE id = 'np1';`);
  });
  assert.throws(() => {
    db.exec(`DELETE FROM nysor_progression_ledger WHERE id = 'np1';`);
  });
});
