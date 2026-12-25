# Economy Database Schema

Schema state reflects migrations `0001` through `0023_remove_legacy_currencies.sql` (verified locally via `bun run db:rehearse`: **174 tables, 198 indexes, 34 triggers**, zero foreign-key issues).

## Tables Retained

### Pillar 1 — Draftwork Points (DP)
- `draftwork_points_ledger` — append-only DP transactions (triggers block `UPDATE`/`DELETE`)
- `draftwork_points_balances` — materialized per-user DP balance & counters (`lifetime_migrated` column from `0022` retained as additive `0` for backward migration safety)
- `dp_reward_policies` — server-side reward definitions bounded by min/max guardrails
- `dp_spend_catalog` — approved non-financial DP catalog items
- `dp_user_entitlements` — redeemed catalog entitlements per user
- `dp_pending_rewards` — queued/pending verified reward grants
- `dp_fraud_signals` — flagged earning/abuse signals for admin review
- `economy_audit_log` — append-only audit log (`actor_role`, `detail_json`, target metadata)

### Pillar 2 — Professional Reputation (PR)
- `reputation_ledger` — independent append-only PR ledger

### Non-Currency Progression (Derived)
- **Gaming:** `gaming_missions`, `gaming_submissions`, `gaming_mission_teams`, `gaming_mission_team_members`
- **Nysor:** `nysor_quests`, `nysor_quest_submissions`, `nysor_quest_claims`, `nysor_contributor_ranks`, `nysor_discussion_posts`, `nysor_discussion_replies`, `nysor_lobby_audit_events`

### Pillar 3 — Draftwork Commerce & Platform
- Core platform, challenge, contribution, guild, and marketplace tables remain intact and isolated from DP and PR.

## Tables Removed by `0023_remove_legacy_currencies.sql`

Dropped strictly in child-before-parent FK order after confirming zero remaining external foreign keys:

1. `dp_legacy_migration_snapshots` (child conversion audit table)
2. `dp_legacy_migration_batches` (parent conversion audit table)
3. `credit_ledger_entries` (obsolete DWC ledger)
4. `gaming_points_ledger` (obsolete GP ledger; progression derived from `gaming_submissions` + `gaming_missions`)
5. `nysor_progression_ledger` (obsolete NP ledger; progression derived from `nysor_quest_submissions` + `nysor_quests` + `nysor_contributor_ranks`)

Historical migrations `0001`–`0022` are immutable and remain untouched.
