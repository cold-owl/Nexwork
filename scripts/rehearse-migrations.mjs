import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { APPEND_ONLY_TABLES, RETIRED_TABLES_IN_0023 } from './schema-invariants.mjs';

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'database', 'migrations');
const RETIRED_SET = new Set(RETIRED_TABLES_IN_0023);

export function rehearseMigrations() {
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d{4}_.+\.sql$/.test(f))
    .sort();

  const additiveViolations = [];
  for (const file of files) {
    if (file <= '0004_v1_completion.sql') continue;
    const raw = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    const sql = raw.replace(/--.*$/gm, '');
    if (file === '0023_remove_legacy_currencies.sql') {
      const drops = [...sql.matchAll(/\bDROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?([a-zA-Z0-9_]+)/gi)].map((m) => m[1]);
      for (const tbl of drops) {
        if (!RETIRED_SET.has(tbl)) {
          additiveViolations.push(`${file}: unexpected DROP TABLE ${tbl}`);
        }
      }
      if (/\bDROP\s+COLUMN\b/i.test(sql)) additiveViolations.push(`${file}: contains DROP COLUMN`);
      if (/\bTRUNCATE\b/i.test(sql)) additiveViolations.push(`${file}: contains TRUNCATE`);
      continue;
    }
    if (file === '0030_academy_session_lifecycle.sql') {
      const drops = [...sql.matchAll(/\bDROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?([a-zA-Z0-9_]+)/gi)].map((m) => m[1]);
      const hasRename = /ALTER\s+TABLE\s+academy_lesson_sessions_v2\s+RENAME\s+TO\s+academy_lesson_sessions\b/i.test(sql);
      if (drops.length !== 1 || drops[0] !== 'academy_lesson_sessions' || !hasRename) {
        additiveViolations.push(`${file}: unexpected table rebuild pattern (${JSON.stringify(drops)})`);
      }
      if (/\bDROP\s+COLUMN\b/i.test(sql)) additiveViolations.push(`${file}: contains DROP COLUMN`);
      if (/\bTRUNCATE\b/i.test(sql)) additiveViolations.push(`${file}: contains TRUNCATE`);
      continue;
    }
    if (/\bDROP\s+TABLE\b/i.test(sql)) additiveViolations.push(`${file}: contains DROP TABLE`);
    if (/\bDROP\s+COLUMN\b/i.test(sql)) additiveViolations.push(`${file}: contains DROP COLUMN`);
    if (/\bTRUNCATE\b/i.test(sql)) additiveViolations.push(`${file}: contains TRUNCATE`);
  }

  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');

  const applied = [];
  const preconditionCounts = {};
  let rebuildPreservationCheck = null;
  for (const file of files) {
    if (file === '0023_remove_legacy_currencies.sql') {
      for (const tbl of RETIRED_TABLES_IN_0023) {
        const row = db.prepare(`SELECT COUNT(*) AS cnt FROM ${tbl}`).get();
        preconditionCounts[tbl] = Number(row?.cnt ?? 0);
      }
      const nonEmpty = Object.entries(preconditionCounts).filter(([, c]) => c > 0);
      if (nonEmpty.length > 0) {
        additiveViolations.push(`0023 precondition failed: non-empty legacy tables ${JSON.stringify(nonEmpty)}`);
      }
    }
    if (file === '0030_academy_session_lifecycle.sql') {
      db.exec(`
        INSERT INTO users (id, username, display_name, email, password_hash, bio, location, availability, platform_role, is_demo, created_at, updated_at)
        VALUES ('u-0030-probe', 'probe0030', 'Probe 0030', 'probe0030@example.com', 'hash', '', '', 'open', 'user', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
        INSERT INTO academy_lesson_sessions (id, user_id, lesson_id, started_at, last_heartbeat_at, accumulated_seconds, video_watched_seconds, video_duration_seconds, status, created_at, updated_at)
        VALUES ('als-0030-probe', 'u-0030-probe', 'lesson-probe', '2026-01-01T00:00:00Z', '2026-01-01T00:05:00Z', 300, 120, 600, 'active', '2026-01-01T00:00:00Z', '2026-01-01T00:05:00Z');
      `);
    }
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    db.exec(sql);
    if (file === '0030_academy_session_lifecycle.sql') {
      const row = db
        .prepare("SELECT id, accumulated_seconds, video_watched_seconds, video_duration_verified, video_metadata_source, status FROM academy_lesson_sessions WHERE id = 'als-0030-probe'")
        .get();
      rebuildPreservationCheck = {
        migration: file,
        rowPreserved: Boolean(row && row.id === 'als-0030-probe'),
        secondsPreserved: Boolean(row && Number(row.accumulated_seconds) === 300 && Number(row.video_watched_seconds) === 120),
        legacyDurationMarkedUnverified: Boolean(row && Number(row.video_duration_verified) === 0 && row.video_metadata_source === 'unverified'),
        statusPreserved: Boolean(row && row.status === 'active'),
      };
      rebuildPreservationCheck.ok =
        rebuildPreservationCheck.rowPreserved &&
        rebuildPreservationCheck.secondsPreserved &&
        rebuildPreservationCheck.legacyDurationMarkedUnverified &&
        rebuildPreservationCheck.statusPreserved;
      db.exec("DELETE FROM academy_lesson_sessions WHERE id = 'als-0030-probe'; DELETE FROM users WHERE id = 'u-0030-probe';");
    }
    applied.push(file);
  }

  const fkIssues = db.prepare('PRAGMA foreign_key_check;').all();
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name;")
    .all()
    .map((r) => r.name);
  const indexes = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name;")
    .all()
    .map((r) => r.name);
  const triggers = db
    .prepare("SELECT name, tbl_name FROM sqlite_master WHERE type = 'trigger' ORDER BY name;")
    .all();

  const triggerChecks = [];
  for (const item of APPEND_ONLY_TABLES) {
    const matching = triggers.filter((t) => t.tbl_name === item.table).map((t) => t.name);
    const hasNoUpdate = matching.includes(item.updateTrigger);
    const hasNoDelete = matching.includes(item.deleteTrigger);
    triggerChecks.push({
      table: item.table,
      migration: item.migration,
      present: tables.includes(item.table),
      hasNoUpdate,
      hasNoDelete,
      ok: tables.includes(item.table) && hasNoUpdate && hasNoDelete,
    });
  }

  const removedTablesStillPresent = RETIRED_TABLES_IN_0023.filter((tbl) => tables.includes(tbl));
  const preservedRequired = [
    'draftwork_points_ledger',
    'draftwork_points_balances',
    'dp_reward_policies',
    'dp_reward_events',
    'dp_spend_catalog',
    'dp_user_entitlements',
    'dp_pending_rewards',
    'dp_fraud_signals',
    'economy_audit_log',
    'reputation_ledger',
    'gaming_missions',
    'gaming_submissions',
    'nysor_quests',
    'nysor_quest_submissions',
    'nysor_contributor_ranks',
    'challenges',
    'contributions',
    'users',
  ].filter((tbl) => !tables.includes(tbl));

  // Probe actual UPDATE/DELETE enforcement with synthetic fixture rows in memory only
  db.exec(`
    INSERT INTO users (id, username, display_name, email, password_hash, bio, location, availability, platform_role, is_demo, created_at, updated_at)
    VALUES ('u-rehearsal', 'rehearsal', 'Rehearsal User', 'rehearsal@example.com', 'hash', '', '', 'open', 'user', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    INSERT INTO nysor_lobby_audit_events (id, actor_user_id, actor_label, action, target_type, target_id, detail, created_at)
    VALUES ('nla-1', 'u-rehearsal', 'Rehearsal User', 'probe.event', 'nysor_quest', 'nq-1', 'ok', '2026-01-01T00:00:00Z');
    INSERT INTO reputation_ledger (id, user_id, guild_id, squad_id, entry_type, category, source_type, source_id, amount, reason, idempotency_key, reverses_entry_id, created_by_user_id, created_at)
    VALUES ('rep-1', 'u-rehearsal', NULL, NULL, 'award', 'challenge_solver', 'probe', 'p-1', 50, 'probe award', 'probe-rep-1', NULL, 'u-rehearsal', '2026-01-01T00:00:00Z');
    INSERT INTO draftwork_points_ledger (id, user_id, amount, transaction_type, source_system, source_event_id, idempotency_key, request_fingerprint, description, metadata_json, reverses_entry_id, actor_user_id, actor_service, created_at)
    VALUES ('dpl-1', 'u-rehearsal', 10, 'earn', 'community', 'p-1', 'probe-dp-1', 'fp-1', 'probe dp award', '{}', NULL, 'u-rehearsal', 'rehearsal', '2026-01-01T00:00:00Z');
    INSERT INTO economy_audit_log (id, actor_user_id, actor_role, action, target_type, target_id, detail_json, created_at)
    VALUES ('eal-1', 'u-rehearsal', 'system', 'probe.event', 'dp_ledger', 'dpl-1', '{}', '2026-01-01T00:00:00Z');
  `);

  const immutabilityProbes = [];
  const probes = [
    ['nysor_lobby_audit_events', "UPDATE nysor_lobby_audit_events SET action = 'x' WHERE id = 'nla-1'", "DELETE FROM nysor_lobby_audit_events WHERE id = 'nla-1'"],
    ['reputation_ledger', "UPDATE reputation_ledger SET amount = 999 WHERE id = 'rep-1'", "DELETE FROM reputation_ledger WHERE id = 'rep-1'"],
    ['draftwork_points_ledger', "UPDATE draftwork_points_ledger SET amount = 999 WHERE id = 'dpl-1'", "DELETE FROM draftwork_points_ledger WHERE id = 'dpl-1'"],
    ['economy_audit_log', "UPDATE economy_audit_log SET action = 'x' WHERE id = 'eal-1'", "DELETE FROM economy_audit_log WHERE id = 'eal-1'"],
  ];

  for (const [table, updateSql, deleteSql] of probes) {
    let updateBlocked = false;
    let deleteBlocked = false;
    try {
      db.exec(updateSql);
    } catch {
      updateBlocked = true;
    }
    try {
      db.exec(deleteSql);
    } catch {
      deleteBlocked = true;
    }
    immutabilityProbes.push({ table, updateBlocked, deleteBlocked, ok: updateBlocked && deleteBlocked });
  }

  // Probe hard-deletion block on users with financial/PR ledger records
  let userHardDeleteBlocked = false;
  try {
    db.exec("DELETE FROM users WHERE id = 'u-rehearsal'");
  } catch {
    userHardDeleteBlocked = true;
  }

  // Probe retired legacy migration insert block trigger
  let legacyMigrationInsertBlocked = false;
  try {
    db.exec(`
      INSERT INTO draftwork_points_ledger (id, user_id, amount, transaction_type, source_system, source_event_id, idempotency_key, request_fingerprint, description, metadata_json, reverses_entry_id, actor_user_id, actor_service, created_at)
      VALUES ('dpl-mig', 'u-rehearsal', 10, 'migration', 'legacy_migration', 'm-1', 'probe-mig-1', 'fp-mig', 'retired', '{}', NULL, 'u-rehearsal', 'rehearsal', '2026-01-01T00:00:00Z');
    `);
  } catch {
    legacyMigrationInsertBlocked = true;
  }

  db.close();

  const ok =
    additiveViolations.length === 0 &&
    fkIssues.length === 0 &&
    removedTablesStillPresent.length === 0 &&
    preservedRequired.length === 0 &&
    (rebuildPreservationCheck === null || rebuildPreservationCheck.ok) &&
    triggerChecks.every((c) => c.ok) &&
    immutabilityProbes.every((p) => p.ok) &&
    userHardDeleteBlocked &&
    legacyMigrationInsertBlocked;

  return {
    ok,
    mode: 'ephemeral_in_memory_staging_rehearsal',
    productionTouched: false,
    migrationsCount: applied.length,
    migrations: applied,
    tableCount: tables.length,
    indexCount: indexes.length,
    triggerCount: triggers.length,
    preconditionCounts,
    rebuildPreservationCheck,
    removedTablesStillPresent,
    preservedRequiredMissing: preservedRequired,
    additiveViolations,
    fkIssues,
    triggerChecks,
    immutabilityProbes,
    userHardDeleteBlocked,
    legacyMigrationInsertBlocked,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const report = rehearseMigrations();
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) {
    process.exitCode = 1;
  }
}
