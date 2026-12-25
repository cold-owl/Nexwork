/**
 * Single authoritative source of truth for Draftwork D1 schema invariants.
 * Shared across migration rehearsal, provisioning verification, and automated tests.
 */

export const RETIRED_TABLES_IN_0023 = Object.freeze([
  'dp_legacy_migration_snapshots',
  'dp_legacy_migration_batches',
  'credit_ledger_entries',
  'gaming_points_ledger',
  'nysor_progression_ledger',
]);

export const LEGACY_CLEANUP_APPROVAL_PHRASE = 'APPROVE_CLEANUP_LEGACY_CURRENCIES';

/**
 * Active append-only tables that MUST remain immutable (UPDATE and DELETE blocked by triggers).
 * Retired tables dropped in 0023 are intentionally excluded.
 */
export const APPEND_ONLY_TABLES = Object.freeze([
  Object.freeze({
    table: 'nysor_lobby_audit_events',
    migration: '0016_v9_nysor_engineering_sync.sql',
    updateTrigger: 'trg_nysor_audit_no_update',
    deleteTrigger: 'trg_nysor_audit_no_delete',
  }),
  Object.freeze({
    table: 'reputation_ledger',
    migration: '0021_draftwork_ecosystem.sql',
    updateTrigger: 'trg_reputation_ledger_no_update',
    deleteTrigger: 'trg_reputation_ledger_no_delete',
  }),
  Object.freeze({
    table: 'draftwork_points_ledger',
    migration: '0022_unified_draftwork_economy.sql',
    updateTrigger: 'trg_dp_ledger_no_update',
    deleteTrigger: 'trg_dp_ledger_no_delete',
  }),
  Object.freeze({
    table: 'economy_audit_log',
    migration: '0022_unified_draftwork_economy.sql',
    updateTrigger: 'trg_economy_audit_no_update',
    deleteTrigger: 'trg_economy_audit_no_delete',
  }),
]);
