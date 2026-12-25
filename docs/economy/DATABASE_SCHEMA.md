# Economy Database Schema

Schema state reflects migrations `0001` through `0025_atomic_review_outbox.sql` (verified locally via `bun run db:rehearse`: **175 tables, 208 indexes, 35 triggers**, zero foreign-key issues).

## Authoritative Append-Only Tables

Defined in `scripts/schema-invariants.mjs` and verified by both `scripts/rehearse-migrations.mjs` and `scripts/d1-provision.mjs`:

1. `nysor_lobby_audit_events` (`trg_nysor_audit_no_update`, `trg_nysor_audit_no_delete`)
2. `reputation_ledger` (`trg_reputation_ledger_no_update`, `trg_reputation_ledger_no_delete`)
3. `draftwork_points_ledger` (`trg_dp_ledger_no_update`, `trg_dp_ledger_no_delete`)
4. `economy_audit_log` (`trg_economy_audit_no_update`, `trg_economy_audit_no_delete`)

**User deletion policy:** Production account removal uses **soft-deactivation and anonymization**. Because `draftwork_points_ledger` and `reputation_ledger` enforce `BEFORE DELETE` append-only triggers, SQLite blocks hard deletion (`DELETE FROM users`) for any account that has financial or PR ledger history.

## Tables Retained

### Pillar 1 — Draftwork Points (DP)
- `draftwork_points_ledger` — append-only DP transactions (`request_fingerprint` added in `0024`, unique partial index `idx_dp_ledger_unique_reversal`, trigger `trg_dp_ledger_block_legacy_migration` blocking retired `migration`/`legacy_migration` inserts)
- `draftwork_points_balances` — materialized per-user DP balance & counters (`lifetime_migrated` column from `0022` retained as additive `0` for backward migration safety since remote `0022` state cannot be verified offline)
- `dp_reward_policies` — server-side reward definitions bounded by min/max guardrails
- `dp_reward_events` — durable, retryable DP reward outbox (`pending`, `issued`, `cap_blocked`, `failed`, `cancelled`) with bounded attempts, exponential backoff, and `acceptance_action_id` (from `0025`) linking each submission review event atomically to its winning `gaming_submissions` / `nysor_quest_submissions` acceptance transition
- `dp_spend_catalog` — approved non-financial DP catalog items
- `dp_user_entitlements` — redeemed catalog entitlements per user (stored `consumable` flag + `idx_dp_entitlements_active_non_consumable` partial unique index)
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

Dropped strictly in child-before-parent FK order after confirming zero rows, zero external foreign keys, and separate `APPROVE_CLEANUP_LEGACY_CURRENCIES` sign-off:

1. `dp_legacy_migration_snapshots` (child conversion audit table)
2. `dp_legacy_migration_batches` (parent conversion audit table)
3. `credit_ledger_entries` (obsolete DWC ledger)
4. `gaming_points_ledger` (obsolete GP ledger; progression derived from `gaming_submissions` + `gaming_missions`)
5. `nysor_progression_ledger` (obsolete NP ledger; progression derived from `nysor_quest_submissions` + `nysor_quests` + `nysor_contributor_ranks`)

Historical migrations `0001`–`0023` are kept untouched for forward-only compatibility.
