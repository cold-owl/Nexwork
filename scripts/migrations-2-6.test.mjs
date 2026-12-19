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

function createBootstrappedDb() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  const files = [
    '0001_initial_schema.sql',
    '0002_schema_parity.sql',
    '0003_schema_hardening.sql',
    '0004_v1_completion.sql',
  ];
  for (const file of files) {
    db.exec(loadSql(path.join(MIGRATIONS_DIR, file)));
  }
  db.exec(loadSql(SEED_PATH));
  for (const file of [
    '0005_phase2_collaboration.sql',
    '0006_phase3_knowledge.sql',
    '0007_phase4_5_6_platform.sql',
  ]) {
    db.exec(loadSql(path.join(MIGRATIONS_DIR, file)));
  }
  return db;
}

test('migrations 0005–0007 apply cleanly over 0001–0004 and seed.sql with zero FK violations', () => {
  const db = createBootstrappedDb();
  const fkViolations = db.prepare('PRAGMA foreign_key_check').all();
  assert.deepEqual(fkViolations, []);

  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((r) => r.name);

  for (const expected of [
    'project_invitations',
    'task_dependencies',
    'task_watchers',
    'task_assignment_history',
    'discussion_reactions',
    'onboarding_items',
    'onboarding_progress',
    'contribution_review_history',
    'project_documents',
    'project_adrs',
    'project_rfcs',
    'project_changelog',
    'task_templates',
    'project_attachments',
    'oauth_states',
    'oauth_identities',
    'github_repositories',
    'github_links',
    'github_webhook_deliveries',
    'email_verification_tokens',
    'audit_logs',
    'notification_preferences',
    'user_coordination_preferences',
    'async_team_updates',
    'external_webhooks',
  ]) {
    assert.ok(tables.includes(expected), `Missing table ${expected}`);
  }
  db.close();
});

test('phase 2 constraints prevent duplicate pending invites, self-edges, and cross-project task dependencies', () => {
  const db = createBootstrappedDb();
  const users = db.prepare('SELECT id FROM users LIMIT 2').all();
  const projects = db.prepare('SELECT id FROM projects LIMIT 2').all();
  assert.ok(users.length >= 2 && projects.length >= 2);

  const [u1, u2] = users;
  const [p1, p2] = projects;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO project_invitations (id, project_id, inviter_id, invitee_user_id, role, message, status, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
  ).run('inv-1', p1.id, u1.id, u2.id, 'contributor', 'Join us', now, now);

  assert.throws(() => {
    db.prepare(
      `INSERT INTO project_invitations (id, project_id, inviter_id, invitee_user_id, role, message, status, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
    ).run('inv-2', p1.id, u1.id, u2.id, 'reviewer', 'Duplicate', now, now);
  });

  // Insert tasks on two different projects to verify trigger & self-edge checks
  db.prepare(
    `INSERT INTO project_tasks (id, project_id, creator_id, title, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run('task-p1-a', p1.id, u1.id, 'Task A', now, now);
  db.prepare(
    `INSERT INTO project_tasks (id, project_id, creator_id, title, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run('task-p1-b', p1.id, u1.id, 'Task B', now, now);
  db.prepare(
    `INSERT INTO project_tasks (id, project_id, creator_id, title, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run('task-p2-a', p2.id, u1.id, 'Task Other Project', now, now);

  // Valid same-project dependency
  db.prepare(
    `INSERT INTO task_dependencies (id, project_id, task_id, depends_on_task_id, created_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run('dep-1', p1.id, 'task-p1-b', 'task-p1-a', now);

  // Self-edge rejected
  assert.throws(() => {
    db.prepare(
      `INSERT INTO task_dependencies (id, project_id, task_id, depends_on_task_id, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run('dep-self', p1.id, 'task-p1-a', 'task-p1-a', now);
  });

  // Cross-project dependency rejected by trigger
  assert.throws(() => {
    db.prepare(
      `INSERT INTO task_dependencies (id, project_id, task_id, depends_on_task_id, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run('dep-cross', p1.id, 'task-p1-a', 'task-p2-a', now);
  });

  db.close();
});

test('phase 3–6 constraints enforce security_alerts=1, unique webhook deliveries, and attachment bounds', () => {
  const db = createBootstrappedDb();
  const user = db.prepare('SELECT id FROM users LIMIT 1').get();
  const project = db.prepare('SELECT id FROM projects LIMIT 1').get();
  const now = new Date().toISOString();

  // security_alerts cannot be disabled
  assert.throws(() => {
    db.prepare(
      `INSERT INTO notification_preferences (user_id, security_alerts, updated_at) VALUES (?, 0, ?)`
    ).run(user.id, now);
  });

  db.prepare(
    `INSERT INTO notification_preferences (user_id, security_alerts, updated_at) VALUES (?, 1, ?)`
  ).run(user.id, now);

  // Unique webhook delivery idempotency
  db.prepare(
    `INSERT INTO github_webhook_deliveries (id, delivery_id, event_type, signature_valid, status, received_at)
     VALUES (?, 'deliv-123', 'push', 1, 'processed', ?)`
  ).run('wh-1', now);
  assert.throws(() => {
    db.prepare(
      `INSERT INTO github_webhook_deliveries (id, delivery_id, event_type, signature_valid, status, received_at)
       VALUES (?, 'deliv-123', 'push', 1, 'received', ?)`
    ).run('wh-2', now);
  });

  // Attachment size bounds check (reject > 25MB)
  assert.throws(() => {
    db.prepare(
      `INSERT INTO project_attachments (id, project_id, uploader_id, original_name, object_key, mime_type, size_bytes, created_at)
       VALUES ('att-1', ?, ?, 'huge.bin', 'proj/huge.bin', 'application/octet-stream', 999999999, ?)`
    ).run(project.id, user.id, now);
  });

  db.close();
});
