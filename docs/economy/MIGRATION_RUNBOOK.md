# Economy Migration Runbook (`0022` & `0023`)

> **Status:** Migrations `0022_unified_draftwork_economy.sql` and `0023_remove_legacy_currencies.sql` are implemented and rehearsed locally on in-memory SQLite only (`bun run db:rehearse`: 23 migrations, 174 tables, 198 indexes, 34 triggers, 0 FK issues). **Production D1 has not been modified.**

## 1. Preconditions

Before applying anything to staging or production:

1. Local verification passes (`bun run db:rehearse`, `bun run test:all`, typecheck, frontend build, Worker bundle check).
2. Full remote D1 backup/export is captured and stored safely outside the repository.
3. Confirm remote migration state (`npx wrangler d1 migrations list draftwork-db --remote`) shows `0001`–`0021` applied contiguously with no gaps.

## 2. Step 1 — Apply `0022` to Staging

Apply `0022_unified_draftwork_economy.sql` first so the unified DP schema exists cleanly before cleanup:

```bash
npx wrangler d1 migrations apply draftwork-db --env staging --remote
```

Verify all DP tables exist (`draftwork_points_ledger`, `draftwork_points_balances`, `dp_reward_policies`, `dp_spend_catalog`, `dp_user_entitlements`, `dp_pending_rewards`, `dp_fraud_signals`, `economy_audit_log`).

## 3. Step 2 — Check `0023` Preconditions

Run this read-only check against the target database **before** applying `0023`:

```sql
SELECT 'credit_ledger_entries' AS tbl, COUNT(*) AS cnt FROM credit_ledger_entries
UNION ALL SELECT 'gaming_points_ledger', COUNT(*) FROM gaming_points_ledger
UNION ALL SELECT 'nysor_progression_ledger', COUNT(*) FROM nysor_progression_ledger
UNION ALL SELECT 'dp_legacy_migration_batches', COUNT(*) FROM dp_legacy_migration_batches
UNION ALL SELECT 'dp_legacy_migration_snapshots', COUNT(*) FROM dp_legacy_migration_snapshots;
```

**Gate:** All counts must be `0` (or explicitly signed off as disposable test rows) before proceeding. If any non-zero production records exist, halt and archive them externally before dropping tables.

## 4. Step 3 — Apply `0023` to Staging

Deploy the updated application code (which removes all runtime queries to the 5 dropped tables) **before or alongside** applying `0023_remove_legacy_currencies.sql`:

```bash
npx wrangler d1 migrations apply draftwork-db --env staging --remote
```

Verify:
- The 5 dropped tables (`dp_legacy_migration_snapshots`, `dp_legacy_migration_batches`, `credit_ledger_entries`, `gaming_points_ledger`, `nysor_progression_ledger`) are absent.
- Preserved DP, PR, Gaming submission/mission, Nysor quest/submission/rank, and Commerce tables remain intact with unchanged row counts.

## 5. Step 4 — Smoke Check & Reconciliation

1. Confirm `GET /api/credits/policy` and `POST /api/admin/economy/migration/preview` return `404`.
2. Confirm `GET /api/economy/overview` returns DP + `commerce` data and `GET /api/admin/economy/overview` returns `totals`, `reputation`, and `commerce`.
3. Confirm `GET /api/admin/economy/reconcile` reports zero mismatched or negative balances.
4. Spot-check `/wallet` (no Legacy Balances tab; Draftwork Commerce tab loads) and `/admin` → Economy & Commerce (3 tabs).

## 6. Production Promotion & Rollback

Promote to production only after staging smoke checks pass and written approval is recorded.

- **Do not** manually alter or delete rows in `draftwork_points_ledger` or `reputation_ledger`.
- If a post-release defect occurs, roll back the Worker/Pages deployment; DP/PR ledger integrity remains intact. Restoring dropped legacy tables requires the pre-migration backup snapshot.
