# Economy Migration Runbook (`0022`, `0023`, `0024`, & `0025`)

> **Status:** Migrations `0022_unified_draftwork_economy.sql`, `0023_remove_legacy_currencies.sql`, `0024_economy_hardening.sql`, and `0025_atomic_review_outbox.sql` are implemented. The last documented local in-memory rehearsal covered the chain through 0025 (25 migrations, 175 tables, 208 indexes, 35 triggers, 0 FK issues). Migration 0026 (Academy) was added afterward and is outside that rehearsal result; the updated full chain needs a fresh rehearsal. **Production D1 has not been modified by this runbook.**

## 1. Preconditions & Durable Backup Policy

Before applying anything to staging or production:

1. Local verification passes (`bun install --frozen-lockfile`, `bun run db:rehearse`, `bun run test:all`, `bun run lint`, `bun run build`, Worker bundle check).
2. Confirm remote migration state (`npx wrangler d1 migrations list draftwork-db --remote`) shows a contiguous prefix with no gaps or unexpected entries.
3. Capture a full remote D1 export (`wrangler d1 export draftwork-db --remote --output=...`).
   - **Important:** The 14-day GitHub Actions workflow artifact in `d1-provision-once.yml` is a **temporary convenience copy only**. Store a copy in durable external backup storage (with access control and retention matching your compliance policy) and **rehearse restoring it into an isolated D1/SQLite database** before running destructive migration `0023`.

## 2. Step 1 — Apply `0022` to Staging

If `0022_unified_draftwork_economy.sql` is not yet applied on the target environment, apply it first and verify all DP tables exist.

Because remote application state of `0022` cannot be confirmed offline, `0022` is intentionally left unmodified; `0024_economy_hardening.sql` enforces all final invariants forward-only.

## 3. Step 2 — Mandatory `0023` Legacy Cleanup Gate

`scripts/d1-provision.mjs` automatically enforces ALL of the following preconditions whenever `0023_remove_legacy_currencies.sql` is pending, and **cannot be bypassed with `--force` or `APPROVE_MIGRATE_DRAFTWORK_DB`**:

1. Contiguous migration ledger with no gaps, duplicates, or out-of-order entries.
2. All 5 retired tables (`credit_ledger_entries`, `gaming_points_ledger`, `nysor_progression_ledger`, `dp_legacy_migration_batches`, `dp_legacy_migration_snapshots`) present (when `0022` is applied) and verified to contain **0 rows**.
3. **Zero** external foreign-key references from non-retired tables pointing into any of the 5 retired tables.
4. Separate destructive approval phrase passed via `--approve-cleanup=APPROVE_CLEANUP_LEGACY_CURRENCIES` or GitHub workflow input `confirm_legacy_cleanup`.

If any check fails, the script aborts before executing `wrangler d1 migrations apply`.

## 4. Step 3 — Apply `0023`, `0024`, & `0025` to Staging

Deploy the updated application code alongside or before applying `0023`, `0024`, and `0025`.

After applying:
- Verify the 5 retired tables are absent.
- Verify `dp_reward_events`, `request_fingerprint`, `idx_dp_ledger_unique_reversal`, `idx_dp_entitlements_active_non_consumable`, `trg_dp_ledger_block_legacy_migration`, `acceptance_action_id` columns on `gaming_submissions` / `nysor_quest_submissions` / `dp_reward_events`, and the `idx_*_acceptance_action` indexes are present.
- Run `node scripts/d1-provision.mjs --remote --mode=verify-full` to verify all 175 tables, 208 indexes, 35 triggers, every trigger in `APPEND_ONLY_TABLES`, and zero FK violations.

## 5. Step 4 — Smoke Check & Paginated Reconciliation

1. Confirm `GET /api/credits/policy` and `POST /api/admin/economy/migration/preview` return `404`.
2. Confirm `GET /api/economy/overview` returns DP + `commerce` data and `GET /api/admin/economy/overview` returns `totals`, `rewardEvents`, `reputation`, and `commerce`.
3. Paginate `GET /api/admin/economy/reconcile?limit=100` (following `nextCursor` until `hasMore === false`) and confirm zero drift and zero missing cache rows across every eligible wallet.
4. Spot-check `/wallet`, `/gaming` (including Nysor Lobby), and `/admin` → Economy & Commerce (3 tabs).

## 6. Production Promotion & Rollback

Promote to production only after staging smoke checks pass and written approval is recorded.

- **Do not** manually alter or delete rows in `draftwork_points_ledger`, `reputation_ledger`, `economy_audit_log`, or `nysor_lobby_audit_events`.
- Hard deletion of users with financial/PR history is intentionally blocked by append-only triggers; use soft-deactivation instead.
- If a post-release defect occurs, roll back the Worker/Pages deployment first. Restoring dropped legacy tables requires the verified durable backup export captured before `0023`.


## 7. Follow-on schema migration — Academy (`0026`)

`0026_the_academy.sql` is a separate additive product migration, not part of the DP economy changes above. It adds learner profiles, lesson progress, concept mastery, submissions, mentor messages and Academy forum tables. The full D1 provisioning verifier now includes migration 0026 and its expected schema objects. Before any remote application, rehearse the complete 0001–0026 chain, inspect the actual remote ledger and schema, create and verify a durable backup, and obtain explicit approval for the exact target. Do not infer that production has 0026 from the repository alone.
