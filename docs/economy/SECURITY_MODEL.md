# Unified Economy Security Model

## 1. Ledger Integrity & Immutability

- `draftwork_points_ledger` and `economy_audit_log` are append-only tables guarded by SQLite triggers (`trg_dp_ledger_no_update`, `trg_dp_ledger_no_delete`, `trg_economy_audit_no_update`, `trg_economy_audit_no_delete`).
- Any direct `UPDATE` or `DELETE` attempt fails at the database engine level.
- Errors are corrected exclusively via compensating `reversal` entries linking `reverses_entry_id` to the original ledger record. Double reversals are rejected.

## 2. Atomic Balance & Race-Condition Protection

- Spending executes a single atomic SQL insert:
  `INSERT INTO draftwork_points_ledger (...) SELECT ... WHERE (COALESCE(SUM(amount), 0) + ?) >= 0`
- The materialized cache table `draftwork_points_balances` also enforces `CHECK (available_balance >= 0)`.
- Concurrent spend requests from the same user cannot push the balance below zero (resolving the legacy read-then-write race identified as `ECO-01` for canonical DP spending).

## 3. Idempotency & Replay Prevention

- Every spend (`POST /api/wallet/spend`) requires a client-provided `idempotencyKey`.
- Replaying the same key returns the original ledger result without charging again.
- Legacy conversion uses deterministic keys (`legacy-mig-v1:${userId}:${currency}`) so repeated batches or retries cannot double-convert a user's historical balance.
- Automated earning hooks use event-scoped keys (`dp-gaming:${subId}:${userId}`, `dp-nysor:${subId}:${userId}`, `dp-challenge:${awardId}:${userId}`).

## 4. Server-Side Authority & Input Validation

- Item costs are looked up solely from `dp_spend_catalog` on the server; client-supplied prices or balances are ignored.
- Items marked `requires_external_provider` cannot be purchased (`501`) until an external provider is live.
- Non-consumable items enforce duplicate-ownership checks.
- Reward policy updates (`PATCH /api/admin/economy/policies/:key`) enforce positive integer bounds and `minDp <= maxDp`.
- Admin adjustments require an explicit reason and bounded signed integer amounts.

## 5. Authorization & Self-Approval Prevention

- All `/api/wallet/*` endpoints require an authenticated session (`401` otherwise) and scope reads/writes strictly to the signed-in user.
- All `/api/admin/economy/*` endpoints enforce server-side `platform_role` checks (`admin` or `moderator` as appropriate; `403` otherwise).
- Policy edits, manual DP adjustments, reversals, and migration execution require `admin` role.
- Pending reward reviews (`POST /api/admin/economy/pending/:id/review`) forbid reviewers from approving their own submissions.

## 6. Anti-Abuse & Fraud Signals

- Rolling 24-hour (150 DP) and 7-day (600 DP) earning caps prevent farm loops.
- Rapid burst earning events record structured entries in `dp_fraud_signals` for moderator/admin review inside the Admin Control Center (`Economy (DP)` panel).

## 7. Secret Hygiene & Separation

- Zero payment secrets, webhook keys, or private credentials are stored in source code or frontend bundles.
- Payment-provider integrations remain disabled/unconfigured until approved.
