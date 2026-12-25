# Economy Security Model

Draftwork's economy enforces server-side authority, append-only accounting, atomic spending, and strict role-based access control.

## Ledger Integrity & Atomicity

- **Append-only DP ledger:** SQLite triggers on `draftwork_points_ledger` reject `UPDATE` and `DELETE`. Every correction is a compensating `reversal`, `refund`, or `admin_adjustment` row.
- **Atomic balance updates:** Spending debits verify sufficient available balance in an atomic database statement and never allow negative balances.
- **Idempotency:** Earn, spend, and team award operations require deterministic idempotency keys so retries or double-clicks cannot duplicate rewards or charges.
- **Reconciliation:** `GET /api/admin/economy/reconcile` detects any discrepancy between ledger sums and `draftwork_points_balances`, plus any negative balance anomalies.

## Authorization & RBAC

- **Authentication required:** Wallet and spend endpoints require a verified user session.
- **Admin-only controls:** Policy updates, manual DP adjustments, reversals, reconciliation, fraud signal review, and `GET /api/admin/economy/overview` require server-verified `admin` role independent of UI visibility.
- **Self-review prevention:** Mission and quest review endpoints reject attempts by a submitter to approve their own submission (`status != 'accepted'` guard prevents double-awards).
- **Parameterized SQL:** All D1/SQLite queries bind parameters explicitly; no string-interpolated user inputs.
- **Fraud signals:** Suspicious earning patterns, cap hits, or anomalies log to `dp_fraud_signals` for moderator/admin review.
- **Audit trail:** Privileged economy actions record actor ID, `actor_role`, action type, target, and `detail_json` in `economy_audit_log`.

## Removed Attack Surfaces

Retiring legacy currencies (`0023_remove_legacy_currencies.sql`) eliminated conversion preview/execute endpoints (`/api/admin/economy/migration/*`), obsolete `/api/credits/*` routes, and redundant writable currency ledgers (`credit_ledger_entries`, `gaming_points_ledger`, `nysor_progression_ledger`), leaving a single authoritative DP balance and spend path.
