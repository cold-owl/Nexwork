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
];

function applySql(db, file) {
  const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
  db.exec(sql);
}

test('0012 migration SQL is strictly additive (no DROP TABLE/COLUMN)', () => {
  const raw = fs.readFileSync(path.join(MIGRATIONS_DIR, '0012_v5_draftwork_network.sql'), 'utf8');
  const sql = raw.replace(/--.*$/gm, '');
  assert.doesNotMatch(sql, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(sql, /\bDROP\s+COLUMN\b/i);
  assert.doesNotMatch(sql, /\bTRUNCATE\b/i);
});

test('full migration sequence 0001–0012 applies cleanly to empty SQLite DB and enforces constraints', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  for (const file of ALL_MIGRATIONS) {
    applySql(db, file);
  }
  const tables = new Set(
    db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name),
  );
  for (const expected of [
    'network_profiles',
    'network_connections',
    'network_follows',
    'network_blocks',
    'dm_conversations',
    'dm_participants',
    'dm_messages',
    'dm_reactions',
    'network_spaces',
    'network_space_members',
    'network_channels',
    'network_channel_messages',
    'network_events',
    'network_event_registrations',
    'network_reports',
  ]) {
    assert.ok(tables.has(expected), `Missing table ${expected}`);
  }

  // Insert two users matching 0001_initial_schema.sql
  db.exec(`
    INSERT INTO users (id, username, display_name, email, password_hash, bio, location, availability, platform_role, is_demo, created_at, updated_at)
    VALUES
      ('u1', 'dev-one', 'Dev One', 'one@example.com', 'hash', '', '', 'open', 'user', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
      ('u2', 'dev-two', 'Dev Two', 'two@example.com', 'hash', '', '', 'open', 'user', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
  `);

  // Self-connection blocked by CHECK constraint
  assert.throws(() => {
    db.exec(`
      INSERT INTO network_connections (id, requester_id, recipient_id, status, created_at, updated_at)
      VALUES ('c-self', 'u1', 'u1', 'pending', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    `);
  });

  // Minor-safe DM message deduplication unique index
  db.exec(`
    INSERT INTO dm_conversations (id, kind, title, created_by, created_at, updated_at)
    VALUES ('conv1', 'direct', '', 'u1', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    INSERT INTO dm_messages (id, conversation_id, sender_id, body, client_message_id, created_at, updated_at)
    VALUES ('m1', 'conv1', 'u1', 'hello', 'cid-123', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
  `);
  assert.throws(() => {
    db.exec(`
      INSERT INTO dm_messages (id, conversation_id, sender_id, body, client_message_id, created_at, updated_at)
      VALUES ('m2', 'conv1', 'u1', 'hello duplicate', 'cid-123', '2026-01-01T00:00:01Z', '2026-01-01T00:00:01Z');
    `);
  });
});
