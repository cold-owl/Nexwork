import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const PRODUCTION_HOSTS = [
  'draftwork-ewr.pages.dev',
  'draftwork-api.saikiadhrishit.workers.dev',
];

const PRODUCTION_DB_ID = '9cc4c558-81e7-4e24-bd7c-67262d55850f';

/**
 * Deterministic QA fixtures isolated exclusively to qa-* IDs so cleanup can never
 * touch real user data. Passwords are supplied at runtime via env vars in preview.
 */
export const QA_FIXTURES = Object.freeze({
  users: [
    { id: 'qa-user-member', username: 'qa-member', email: 'qa-member@example.invalid', displayName: 'QA Member', role: 'user' },
    { id: 'qa-user-peer', username: 'qa-peer', email: 'qa-peer@example.invalid', displayName: 'QA Peer', role: 'user' },
    { id: 'qa-user-mod', username: 'qa-mod', email: 'qa-mod@example.invalid', displayName: 'QA Moderator', role: 'moderator' },
    { id: 'qa-user-admin', username: 'qa-admin', email: 'qa-admin@example.invalid', displayName: 'QA Admin', role: 'admin' },
  ],
  missionId: 'qa-mission-team-spec',
  missionSlug: 'qa-nysor-team-spec',
  questId: 'qa-quest-cycle-check',
  questSlug: 'qa-cycle-check',
});

/**
 * Hard safety gate preventing QA seed/cleanup from ever targeting production.
 */
export function assertSafePreviewTarget({ qaEnv, targetUrl = '', databaseId = '' }) {
  if (qaEnv !== 'preview' && qaEnv !== 'local') {
    throw new Error('Refusing to run QA seed/cleanup: QA_ENV must be explicitly set to "preview" or "local".');
  }
  const lowerUrl = String(targetUrl).toLowerCase();
  for (const host of PRODUCTION_HOSTS) {
    if (lowerUrl.includes(host)) {
      throw new Error(`Refusing to run QA seed/cleanup against production host "${host}".`);
    }
  }
  if (String(databaseId).trim() === PRODUCTION_DB_ID) {
    throw new Error('Refusing to run QA seed/cleanup against production D1 database ID.');
  }
  return true;
}

/**
 * Seed deterministic qa-* fixtures into an isolated SQLite/D1 preview database.
 * Idempotent: safe to run repeatedly before preview test suites.
 */
export function seedLocalDatabase(db, { now = new Date().toISOString(), qaEnv = 'local' } = {}) {
  assertSafePreviewTarget({ qaEnv });
  db.exec('PRAGMA foreign_keys = ON;');

  const upsertUser = db.prepare(`
    INSERT INTO users (id, username, email, password_hash, display_name, platform_role, is_demo, created_at, updated_at)
    VALUES (?, ?, ?, NULL, ?, ?, 1, ?, ?)
    ON CONFLICT(id) DO UPDATE SET display_name = excluded.display_name, updated_at = excluded.updated_at
  `);
  for (const u of QA_FIXTURES.users) {
    upsertUser.run(u.id, u.username, u.email, u.displayName, u.role, now, now);
  }

  // Public & private portfolio fixtures (matches 0011_v4_professional_marketplace.sql)
  db.prepare(`
    INSERT INTO portfolio_profiles (user_id, headline, introduction, contact_preferences, is_public, updated_at)
    VALUES ('qa-user-member', 'QA Public Portfolio', 'Synthetic public portfolio fixture for preview QA.', 'on_platform_only', 1, ?)
    ON CONFLICT(user_id) DO UPDATE SET is_public = 1, updated_at = excluded.updated_at
  `).run(now);
  db.prepare(`
    INSERT INTO portfolio_profiles (user_id, headline, introduction, contact_preferences, is_public, updated_at)
    VALUES ('qa-user-peer', 'QA Private Portfolio', 'Synthetic private portfolio fixture for access-control QA.', 'paused', 0, ?)
    ON CONFLICT(user_id) DO UPDATE SET is_public = 0, updated_at = excluded.updated_at
  `).run(now);

  // Deterministic Gaming team mission (matches 0014_v7_draftwork_gaming.sql)
  db.prepare(`
    INSERT INTO gaming_missions (
      id, slug, title, track, difficulty, summary, description, deliverables_json,
      points_reward, season_id, is_team_mission, max_team_size, status, is_sample, created_by_user_id, created_at
    ) VALUES (?, ?, 'QA Team Graph Spec', 'nysor', 'intermediate',
      'Deterministic QA mission for automated team award testing.',
      'Safe fixture mission used solely in preview/local automated tests.',
      '["Spec document","Unit test evidence"]',
      100, 'season-2026-q4', 1, 3, 'open', 1, 'qa-user-admin', ?)
    ON CONFLICT(id) DO NOTHING
  `).run(QA_FIXTURES.missionId, QA_FIXTURES.missionSlug, now);

  // Deterministic Nysor Lobby quest (matches 0015_v8_nysor_lobby.sql)
  db.prepare(`
    INSERT INTO nysor_quests (
      id, slug, title, specialization, difficulty, target_min_rank, target_max_rank,
      review_tier, objective, context, expected_outcome, verification_requirements,
      reward_points, status, is_sample, created_by_user_id, created_at
    ) VALUES (?, ?, 'QA Cycle Detection Check', 'graphs', 'beginner', 'recruit', 'engineer',
      'peer_and_mod',
      'Deterministic QA quest for automated lobby testing.',
      'Safe preview fixture quest for verifying lobby rendering and submission guards.',
      'Verified cycle detection test case attached in evidence URL.',
      'Attach unit test output confirming self-loop rejection.',
      30, 'open', 1, 'qa-user-admin', ?)
    ON CONFLICT(id) DO NOTHING
  `).run(QA_FIXTURES.questId, QA_FIXTURES.questSlug, now);

  return {
    seededUsers: QA_FIXTURES.users.length,
    missionSlug: QA_FIXTURES.missionSlug,
    questSlug: QA_FIXTURES.questSlug,
  };
}

/**
 * Remove ONLY qa-* fixture records (never touches real user accounts or records).
 * Note: append-only ledgers with immutability triggers remain intact in existing DBs;
 * for fresh ephemeral test databases, drop/recreate the preview DB file instead.
 */
export function cleanupLocalDatabase(db, { qaEnv = 'local' } = {}) {
  assertSafePreviewTarget({ qaEnv });
  db.exec('PRAGMA foreign_keys = ON;');
  const changes = {
    quests: db.prepare(`DELETE FROM nysor_quests WHERE id LIKE 'qa-%'`).run().changes,
    missions: db.prepare(`DELETE FROM gaming_missions WHERE id LIKE 'qa-%'`).run().changes,
    portfolios: db.prepare(`DELETE FROM portfolio_profiles WHERE user_id LIKE 'qa-%'`).run().changes,
    users: db.prepare(`DELETE FROM users WHERE id LIKE 'qa-%'`).run().changes,
  };
  return changes;
}

/**
 * Apply all migrations 0001..latest to a fresh local SQLite preview file.
 */
export function applyMigrationsToSqlite(db, migrationsDir = path.resolve(process.cwd(), 'database', 'migrations')) {
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => /^\d{4}_.+\.sql$/.test(f))
    .sort();
  db.exec('PRAGMA foreign_keys = ON;');
  for (const file of files) {
    db.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
  }
  return files;
}

// CLI entrypoint (local SQLite preview file only)
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const qaEnv = process.env.QA_ENV || '';
  const targetUrl = process.env.PREVIEW_API_URL || '';
  const databaseId = process.env.PREVIEW_D1_DATABASE_ID || '';
  assertSafePreviewTarget({ qaEnv, targetUrl, databaseId });

  const dbArgIdx = process.argv.indexOf('--sqlite');
  const dbPath = dbArgIdx >= 0 && process.argv[dbArgIdx + 1] ? process.argv[dbArgIdx + 1] : '';
  if (!dbPath) {
    console.error('Usage: QA_ENV=local node scripts/qa/seed-preview.mjs --sqlite <path> [--migrate] [--cleanup]');
    process.exit(1);
  }
  const db = new DatabaseSync(dbPath);
  try {
    if (process.argv.includes('--migrate')) {
      const files = applyMigrationsToSqlite(db);
      console.log(`Applied ${files.length} migrations.`);
    }
    if (process.argv.includes('--cleanup')) {
      console.log('Cleanup summary:', JSON.stringify(cleanupLocalDatabase(db, { qaEnv })));
    } else {
      console.log('Seed summary:', JSON.stringify(seedLocalDatabase(db, { qaEnv })));
    }
  } finally {
    db.close();
  }
}
