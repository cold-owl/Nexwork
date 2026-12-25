-- Draftwork Economy Finalization — Forward-Only Cleanup Migration 0023
--
-- Retires all obsolete currency and legacy conversion tables:
--   1. dp_legacy_migration_snapshots (conversion audit child table)
--   2. dp_legacy_migration_batches   (conversion audit parent table)
--   3. credit_ledger_entries         (obsolete DWC currency ledger)
--   4. gaming_points_ledger          (obsolete GP currency ledger; progression lives in gaming_submissions + gaming_missions)
--   5. nysor_progression_ledger      (obsolete NP currency ledger; progression lives in nysor_quest_submissions + nysor_quests + nysor_contributor_ranks)
--
-- PRECONDITIONS (MUST be verified against target database before running remotely):
--   SELECT 'credit_ledger_entries' AS tbl, COUNT(*) AS cnt FROM credit_ledger_entries
--   UNION ALL SELECT 'gaming_points_ledger', COUNT(*) FROM gaming_points_ledger
--   UNION ALL SELECT 'nysor_progression_ledger', COUNT(*) FROM nysor_progression_ledger
--   UNION ALL SELECT 'dp_legacy_migration_batches', COUNT(*) FROM dp_legacy_migration_batches
--   UNION ALL SELECT 'dp_legacy_migration_snapshots', COUNT(*) FROM dp_legacy_migration_snapshots;
--   All counts must be 0 (or confirmed non-financial test records only).
--
-- PRESERVED INTACT:
--   - Draftwork Points (DP): draftwork_points_ledger, draftwork_points_balances,
--     dp_reward_policies, dp_spend_catalog, dp_user_entitlements, dp_pending_rewards,
--     dp_fraud_signals, economy_audit_log
--   - Professional Reputation (PR): reputation_ledger
--   - Gaming progression: gaming_missions, gaming_submissions, gaming_mission_teams,
--     gaming_mission_team_members
--   - Nysor progression: nysor_quests, nysor_quest_submissions, nysor_quest_claims,
--     nysor_contributor_ranks, nysor_discussion_posts, nysor_discussion_replies,
--     nysor_lobby_audit_events
--   - Core platform, challenges, contributions, marketplace / Draftwork Commerce tables
--
-- Do NOT apply automatically to production D1. Rehearse locally and on staging first.

-- Drop child conversion table before parent (FK dependency)
DROP TABLE IF EXISTS dp_legacy_migration_snapshots;
DROP TABLE IF EXISTS dp_legacy_migration_batches;

-- Drop obsolete currency ledgers (SQLite automatically drops their exclusive indexes & triggers)
DROP TABLE IF EXISTS credit_ledger_entries;
DROP TABLE IF EXISTS gaming_points_ledger;
DROP TABLE IF EXISTS nysor_progression_ledger;
