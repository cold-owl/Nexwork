import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'database', 'migrations');
const MIGRATION_0018 = path.join(MIGRATIONS_DIR, '0018_gmail_oauth_launch_tickets.sql');

test('0018 migration SQL is strictly additive (no DROP TABLE/COLUMN or TRUNCATE)', () => {
  const sql = fs.readFileSync(MIGRATION_0018, 'utf8');
  assert.doesNotMatch(sql, /\bDROP\s+(TABLE|COLUMN|INDEX|TRIGGER)\b/i);
  assert.doesNotMatch(sql, /\bTRUNCATE\b/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS gmail_oauth_launch_tickets/i);
});

test('0018 applies cleanly on baseline 0001-0004 and enforces atomic single-use PK/FK', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  for (const file of [
    '0001_initial_schema.sql',
    '0002_schema_parity.sql',
    '0003_schema_hardening.sql',
    '0004_v1_completion.sql',
    '0018_gmail_oauth_launch_tickets.sql',
  ]) {
    db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'));
  }

  db.exec(`
    INSERT INTO users (id, username, display_name, email, password_hash, bio, location, availability, platform_role, is_demo, created_at, updated_at)
    VALUES ('u-adm', 'adm', 'Admin', 'adm@example.com', 'h', '', '', 'open', 'admin', 0, '2026-12-23T00:00:00Z', '2026-12-23T00:00:00Z');
  `);

  const hash = 'a'.repeat(64);
  db.prepare(
    `INSERT INTO gmail_oauth_launch_tickets (nonce_hash, admin_user_id, expires_at, used_at, created_at)
     VALUES (?, 'u-adm', '2026-12-23T01:01:00Z', NULL, '2026-12-23T01:00:00Z')`,
  ).run(hash);

  // Duplicate nonce_hash rejected
  assert.throws(() => {
    db.prepare(
      `INSERT INTO gmail_oauth_launch_tickets (nonce_hash, admin_user_id, expires_at, used_at, created_at)
       VALUES (?, 'u-adm', '2026-12-23T01:01:00Z', NULL, '2026-12-23T01:00:00Z')`,
    ).run(hash);
  });

  // Unknown admin_user_id rejected by FK
  assert.throws(() => {
    db.prepare(
      `INSERT INTO gmail_oauth_launch_tickets (nonce_hash, admin_user_id, expires_at, used_at, created_at)
       VALUES (?, 'missing-user', '2026-12-23T01:01:00Z', NULL, '2026-12-23T01:00:00Z')`,
    ).run('b'.repeat(64));
  });

  // Atomic consumption updates exactly 1 row first time, 0 rows second time
  const consume = db.prepare(
    `UPDATE gmail_oauth_launch_tickets
     SET used_at = ?
     WHERE nonce_hash = ? AND admin_user_id = ? AND used_at IS NULL AND expires_at > ?`,
  );
  assert.equal(consume.run('2026-12-23T01:00:10Z', hash, 'u-adm', '2026-12-23T01:00:10Z').changes, 1);
  assert.equal(consume.run('2026-12-23T01:00:11Z', hash, 'u-adm', '2026-12-23T01:00:11Z').changes, 0);

  const fkIssues = db.prepare('PRAGMA foreign_key_check;').all();
  assert.equal(fkIssues.length, 0);
  db.close();
});
