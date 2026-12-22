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
  '0016_v9_nysor_engineering_sync.sql',
];

function applySql(db, file) {
  db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'));
}

test('0016 migration SQL is strictly additive (no DROP TABLE/COLUMN or TRUNCATE)', () => {
  const raw = fs.readFileSync(path.join(MIGRATIONS_DIR, '0016_v9_nysor_engineering_sync.sql'), 'utf8');
  const sql = raw.replace(/--.*$/gm, '');
  assert.doesNotMatch(sql, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(sql, /\bDROP\s+COLUMN\b/i);
  assert.doesNotMatch(sql, /\bTRUNCATE\b/i);
});

test('full migration chain 0001–0016 enforces quest claims, replies, new columns, and append-only audit log', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  for (const file of ALL_MIGRATIONS) {
    applySql(db, file);
  }

  db.exec(`
    INSERT INTO users (id, username, display_name, email, password_hash, bio, location, availability, platform_role, is_demo, created_at, updated_at)
    VALUES ('u1', 'nysor-dev', 'Nysor Dev', 'n1@example.com', 'hash', '', '', 'open', 'user', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    INSERT INTO nysor_quests (id, slug, title, specialization, difficulty, target_min_rank, target_max_rank, objective, context, expected_outcome, verification_requirements, reward_points, github_issue_number, repo_paths_json, cmake_test_target, created_by_user_id, created_at)
    VALUES ('q1', 'cycle-check', 'Cycle Check', 'graphs', 'beginner', 'recruit', 'initiate', 'Obj', 'Ctx', 'Out', 'Peer', 40, 24, '["include/nysor/runtime.hpp"]', 'nysor_core_test', 'u1', '2026-01-01T00:00:00Z');
    INSERT INTO nysor_quest_claims (quest_id, user_id, note, claimed_at)
    VALUES ('q1', 'u1', 'Testing headless build', '2026-01-01T00:00:00Z');
    INSERT INTO nysor_discussion_posts (id, room_id, author_user_id, author_rank_snapshot, linked_quest_id, post_kind, title, body, created_at)
    VALUES ('p1', 'welcome-hearth', 'u1', 'recruit', 'q1', 'help_request', 'Need help', 'Build flag question', '2026-01-01T00:00:00Z');
    INSERT INTO nysor_discussion_replies (id, post_id, author_user_id, author_rank_snapshot, body, created_at)
    VALUES ('r1', 'p1', 'u1', 'recruit', 'Found -DNYSOR_BUILD_EDITOR=OFF!', '2026-01-01T00:05:00Z');
    INSERT INTO nysor_lobby_audit_events (id, actor_user_id, actor_label, action, target_type, target_id, detail, created_at)
    VALUES ('a1', 'u1', 'Nysor Dev', 'nysor.quest.claimed', 'nysor_quest', 'q1', 'note', '2026-01-01T00:00:00Z');
  `);

  // Duplicate claim blocked by composite PK
  assert.throws(() => {
    db.exec(`INSERT INTO nysor_quest_claims (quest_id, user_id, note, claimed_at) VALUES ('q1', 'u1', 'dup', '2026-01-01T00:01:00Z');`);
  });

  // Append-only audit triggers block UPDATE and DELETE
  assert.throws(() => {
    db.exec(`UPDATE nysor_lobby_audit_events SET action = 'tampered' WHERE id = 'a1';`);
  });
  assert.throws(() => {
    db.exec(`DELETE FROM nysor_lobby_audit_events WHERE id = 'a1';`);
  });
});
