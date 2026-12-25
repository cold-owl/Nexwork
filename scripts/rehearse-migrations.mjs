import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'database', 'migrations');

const EXPECTED_APPEND_ONLY_TABLES = [
  { table: 'credit_ledger_entries', migration: '0013_v6_extensions_credits.sql' },
  { table: 'gaming_points_ledger', migration: '0014_v7_draftwork_gaming.sql' },
  { table: 'nysor_progression_ledger', migration: '0015_v8_nysor_lobby.sql' },
  { table: 'nysor_lobby_audit_events', migration: '0016_v9_nysor_engineering_sync.sql' },
  { table: 'reputation_ledger', migration: '0021_draftwork_ecosystem.sql' },
  { table: 'draftwork_points_ledger', migration: '0022_unified_draftwork_economy.sql' },
  { table: 'economy_audit_log', migration: '0022_unified_draftwork_economy.sql' },
];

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
    if (/\bDROP\s+TABLE\b/i.test(sql)) additiveViolations.push(`${file}: contains DROP TABLE`);
    if (/\bDROP\s+COLUMN\b/i.test(sql)) additiveViolations.push(`${file}: contains DROP COLUMN`);
    if (/\bTRUNCATE\b/i.test(sql)) additiveViolations.push(`${file}: contains TRUNCATE`);
  }

  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');

  const applied = [];
  for (const file of files) {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    db.exec(sql);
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
  for (const item of EXPECTED_APPEND_ONLY_TABLES) {
    const matching = triggers.filter((t) => t.tbl_name === item.table).map((t) => t.name);
    const hasNoUpdate = matching.some((n) => /no_update/i.test(n));
    const hasNoDelete = matching.some((n) => /no_delete/i.test(n));
    triggerChecks.push({
      table: item.table,
      migration: item.migration,
      present: tables.includes(item.table),
      hasNoUpdate,
      hasNoDelete,
      ok: tables.includes(item.table) && hasNoUpdate && hasNoDelete,
    });
  }

  // Probe actual UPDATE/DELETE enforcement with synthetic fixture rows in memory only
  db.exec(`
    INSERT INTO users (id, username, display_name, email, password_hash, bio, location, availability, platform_role, is_demo, created_at, updated_at)
    VALUES ('u-rehearsal', 'rehearsal', 'Rehearsal User', 'rehearsal@example.com', 'hash', '', '', 'open', 'user', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    INSERT INTO credit_ledger_entries (id, user_id, kind, delta, reason, reference_type, reference_id, note, idempotency_key, created_by_user_id, created_at)
    VALUES ('cle-1', 'u-rehearsal', 'earn', 25, 'verified_contribution', 'contribution', 'c-1', 'probe', 'probe-credit-1', 'u-rehearsal', '2026-01-01T00:00:00Z');
    INSERT INTO gaming_missions (id, slug, title, track, difficulty, summary, description, points_reward, season_id, created_by_user_id, created_at)
    VALUES ('gm-1', 'probe-mission', 'Probe', 'engineering', 'starter', 'Summary', 'Description text', 20, '2026-s1', 'u-rehearsal', '2026-01-01T00:00:00Z');
    INSERT INTO gaming_submissions (id, mission_id, user_id, summary, evidence_url, status, created_at)
    VALUES ('gs-1', 'gm-1', 'u-rehearsal', 'Probe submission', 'https://example.com', 'accepted', '2026-01-01T00:00:00Z');
    INSERT INTO gaming_points_ledger (id, user_id, delta, track, season_id, mission_id, submission_id, reason, idempotency_key, created_at)
    VALUES ('gpl-1', 'u-rehearsal', 20, 'engineering', '2026-s1', 'gm-1', 'gs-1', 'probe', 'probe-gp-1', '2026-01-01T00:00:00Z');
    INSERT INTO nysor_quests (id, slug, title, specialization, difficulty, target_min_rank, target_max_rank, objective, context, expected_outcome, verification_requirements, reward_points, created_by_user_id, created_at)
    VALUES ('nq-1', 'probe-quest', 'Probe Quest', 'graphs', 'beginner', 'recruit', 'initiate', 'Obj', 'Ctx', 'Out', 'Peer', 40, 'u-rehearsal', '2026-01-01T00:00:00Z');
    INSERT INTO nysor_quest_submissions (id, quest_id, user_id, summary, evidence_url, status, created_at)
    VALUES ('nqs-1', 'nq-1', 'u-rehearsal', 'Probe', 'https://example.com', 'accepted', '2026-01-01T00:00:00Z');
    INSERT INTO nysor_progression_ledger (id, user_id, delta, specialization, difficulty, quest_id, submission_id, reason, idempotency_key, created_at)
    VALUES ('npl-1', 'u-rehearsal', 40, 'graphs', 'beginner', 'nq-1', 'nqs-1', 'probe', 'probe-np-1', '2026-01-01T00:00:00Z');
    INSERT INTO nysor_lobby_audit_events (id, actor_user_id, actor_label, action, target_type, target_id, detail, created_at)
    VALUES ('nla-1', 'u-rehearsal', 'Rehearsal User', 'probe.event', 'nysor_quest', 'nq-1', 'ok', '2026-01-01T00:00:00Z');
    INSERT INTO reputation_ledger (id, user_id, guild_id, squad_id, entry_type, category, source_type, source_id, amount, reason, idempotency_key, reverses_entry_id, created_by_user_id, created_at)
    VALUES ('rep-1', 'u-rehearsal', NULL, NULL, 'award', 'challenge_solver', 'probe', 'p-1', 50, 'probe award', 'probe-rep-1', NULL, 'u-rehearsal', '2026-01-01T00:00:00Z');
    INSERT INTO draftwork_points_ledger (id, user_id, amount, transaction_type, source_system, source_event_id, idempotency_key, description, metadata_json, reverses_entry_id, actor_user_id, actor_service, created_at)
    VALUES ('dpl-1', 'u-rehearsal', 10, 'earn', 'community', 'p-1', 'probe-dp-1', 'probe dp award', '{}', NULL, 'u-rehearsal', 'rehearsal', '2026-01-01T00:00:00Z');
    INSERT INTO economy_audit_log (id, actor_user_id, actor_role, action, target_type, target_id, detail_json, created_at)
    VALUES ('eal-1', 'u-rehearsal', 'system', 'probe.event', 'dp_ledger', 'dpl-1', '{}', '2026-01-01T00:00:00Z');
  `);

  const immutabilityProbes = [];
  const probes = [
    ['credit_ledger_entries', "UPDATE credit_ledger_entries SET delta = 999 WHERE id = 'cle-1'", "DELETE FROM credit_ledger_entries WHERE id = 'cle-1'"],
    ['gaming_points_ledger', "UPDATE gaming_points_ledger SET delta = 999 WHERE id = 'gpl-1'", "DELETE FROM gaming_points_ledger WHERE id = 'gpl-1'"],
    ['nysor_progression_ledger', "UPDATE nysor_progression_ledger SET delta = 999 WHERE id = 'npl-1'", "DELETE FROM nysor_progression_ledger WHERE id = 'npl-1'"],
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

  db.close();

  const ok =
    additiveViolations.length === 0 &&
    fkIssues.length === 0 &&
    triggerChecks.every((c) => c.ok) &&
    immutabilityProbes.every((p) => p.ok);

  return {
    ok,
    mode: 'ephemeral_in_memory_staging_rehearsal',
    productionTouched: false,
    migrationsCount: applied.length,
    migrations: applied,
    tableCount: tables.length,
    indexCount: indexes.length,
    triggerCount: triggers.length,
    additiveViolations,
    fkIssues,
    triggerChecks,
    immutabilityProbes,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const report = rehearseMigrations();
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) {
    process.exitCode = 1;
  }
}
