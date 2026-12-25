# Economy Operations Guide

## Monitoring & Reconciliation

Admins operate the unified economy from **Admin → Economy & Commerce** (`/admin`), backed by `workers/src/economy.ts`:

- `GET /api/admin/economy/overview` — returns DP totals (including `totalRefunded`), policy configs, open fraud signals, Professional Reputation summary & recent ledger entries, and Draftwork Commerce configuration/counts.
- `GET /api/admin/economy/reconcile` — verifies every user's `draftwork_points_balances` row matches the exact sum of `draftwork_points_ledger` and checks for negative balances.
- `POST /api/admin/economy/adjust` — audited admin adjustment (`admin_adjustment` ledger entry with required reason).
- `POST /api/admin/economy/reverse` — compensating reversal/refund linked to an existing DP ledger entry.
- `POST /api/admin/economy/policies/:key` — update reward policy `defaultDp` within hard min/max bounds.

## Incident Response

1. **Balance mismatch detected:** Freeze manual adjustments, inspect `economy_audit_log` and recent `draftwork_points_ledger` rows for the affected user, and verify no failed migration step occurred.
2. **Erroneous reward grant:** Issue a compensating reversal via `POST /api/admin/economy/reverse`. Never run `DELETE` or `UPDATE` on `draftwork_points_ledger` or `reputation_ledger`.
3. **Fraud signal spike:** Review open signals under **Admin → Economy & Commerce → Draftwork Points**, inspect the underlying submission evidence, and reverse invalid grants if confirmed.
4. **PR dispute:** Handle exclusively via **Admin → Ecosystem & rep** compensating reversals; never compensate PR disputes with DP or commerce credits.

## API Surface Summary

- **Retained user routes:** `GET /api/economy/overview`, `GET /api/economy/ledger`, `GET /api/economy/catalog`, `POST /api/economy/spend`
- **Retained admin routes:** `GET /api/admin/economy/overview`, `GET /api/admin/economy/reconcile`, `POST /api/admin/economy/adjust`, `POST /api/admin/economy/reverse`, `POST /api/admin/economy/policies/:key`
- **Removed routes (404):** `/api/credits/*`, `/api/admin/economy/migration/preview`, `/api/admin/economy/migration/execute`
