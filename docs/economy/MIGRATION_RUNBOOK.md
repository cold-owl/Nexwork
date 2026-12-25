# Legacy Balance Migration Runbook

> **Status:** Migration `0022_unified_draftwork_economy.sql` is implemented and rehearsed locally on in-memory SQLite only. Production D1 has **not** been modified and no live legacy conversion has been executed.

## 1. Preconditions

Before running any remote step, confirm all of the following:

1. Latest application build and test suite (`bun run test:all`, `bun run db:rehearse`, `tsc`, `vite build`, Worker bundle check) pass in CI.
2. Production D1 backup/export is completed and stored outside the repo.
3. Remote migration ledger confirms `0001` through `0021` are applied contiguously without gaps.
4. Real production snapshots of legacy balances (`credit_ledger_entries`, `gaming_points_ledger`, `nysor_progression_ledger`) are exported and reviewed against `docs/economy/CONVERSION_ANALYSIS.md`.
5. Stakeholders approve exact numerator/denominator conversion rates for DWC, GP, and NP.

## 2. Step 1 — Apply Additive Schema Migration

Apply `0022_unified_draftwork_economy.sql` to staging first, then production only after approval:

```bash
npx wrangler d1 migrations apply draftwork-db --remote
```

Verify post-migration state:
- Confirm all 10 new tables exist (`draftwork_points_ledger`, `draftwork_points_balances`, `dp_reward_policies`, `dp_spend_catalog`, `dp_user_entitlements`, `dp_pending_rewards`, `dp_legacy_migration_batches`, `dp_legacy_migration_snapshots`, `dp_fraud_signals`, `economy_audit_log`).
- Confirm `credit_ledger_entries`, `gaming_points_ledger`, `nysor_progression_ledger`, and `reputation_ledger` row counts are unchanged.

## 3. Step 2 — Run Dry-Run Preview

Call the preview endpoint as an authenticated administrator:

```
POST /api/admin/economy/migration/preview
```

Inspect:
- Total eligible users
- Total DWC, GP, and NP snapshots
- Projected DP issuance under the chosen conversion rates (`conservative`, `balanced`, or `generous` — baseline `1 DWC = 1 DP`)
- Any anomalies or extreme outlier balances

This call writes **only** a preview batch and snapshot rows; it inserts zero rows into `draftwork_points_ledger`.

## 4. Step 3 — Execute Approved Migration Batch

Only after written sign-off on the preview report, submit:

```
POST /api/admin/economy/migration/execute
{
  "batchId": "<preview-batch-id>",
  "confirmationPhrase": "APPROVE_EXECUTE_DP_MIGRATION"
}
```

Safeguards enforced by `dpService.ts`:
- Missing or incorrect `confirmationPhrase` returns `400` and writes nothing.
- Only `admin` role can execute.
- Every conversion entry uses deterministic global idempotency key `legacy-mig-v1:${userId}:${currency}`, preventing double-conversion even across separate batches or retries.
- Original legacy ledgers remain intact and read-only.

## 5. Step 4 — Post-Migration Reconciliation

Run:

```
GET /api/admin/economy/reconcile
```

Confirm:
- Zero mismatched users between `draftwork_points_ledger` sums and `draftwork_points_balances`.
- Zero negative balances.
- Spot-check converted users in `/wallet` under the `Legacy Balances` and `Balance & History` tabs.

## 6. Rollback & Remediation

Because `draftwork_points_ledger` is strictly append-only (UPDATE/DELETE blocked by SQLite triggers):
- **Do not** run `DELETE` or `DROP TABLE` against production ledgers.
- To correct an erroneous conversion batch, issue compensating `reversal` entries via `POST /api/admin/economy/reverse` referencing each affected `ledgerEntryId` with an audit reason.
- Roll back application code separately if needed; additive tables remain safe and inert for older builds.
