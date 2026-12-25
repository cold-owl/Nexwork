# Economy Operations Guide

## Monitoring & Reconciliation

Admins operate the unified economy from **Admin → Economy & Commerce** (`/admin`), backed by `workers/src/economy.ts`:

- `GET /api/admin/economy/overview` — returns DP totals (including `totalRefunded`), policy configs, durable `rewardEvents` outbox entries, open fraud signals, Professional Reputation summary & recent ledger entries, and Draftwork Commerce configuration/counts.
- `GET /api/admin/economy/reconcile?afterUserId=&limit=100` — cursor-paginated reconciliation across the `UNION` of `draftwork_points_ledger` and `draftwork_points_balances`. Flags missing balance-cache rows and invalid transaction types. Never reports `allInSync: true` on partial pages (`allInSync` is `null` when paginated).
- `GET /api/admin/economy/events?status=&limit=&offset=` — inspects the durable `dp_reward_events` outbox (`pending`, `issued`, `cap_blocked`, `failed`, `cancelled`).
- `POST /api/admin/economy/events/:id/retry` — audited admin retry for eligible outbox events within `max_attempts`.
- `POST /api/admin/economy/adjust` — audited admin adjustment (`admin_adjustment` ledger entry with required reason).
- `POST /api/admin/economy/reverse` — atomic compensating reversal/refund linked to an existing DP ledger entry (blocks reversing reversals/refunds and enforces exact refund bounds).
- `PATCH /api/admin/economy/policies/:key` — update reward policy `defaultDp`, `dailyCap`, `weeklyCap`, or `active` flag within hard min/max bounds.

## Incident Response

1. **Balance mismatch or missing cache row:** Freeze manual adjustments, inspect `economy_audit_log` and recent `draftwork_points_ledger` rows for the affected user, and verify no failed migration step occurred.
2. **Deferred or cap-blocked reward:** Check **Durable reward outbox** in Admin → Economy & Commerce (`GET /api/admin/economy/events`). Transient `pending` events may be retried via `POST /api/admin/economy/events/:id/retry`; `cap_blocked` entries reflect legitimate daily/weekly cap enforcement or paused policies.
3. **Erroneous reward grant:** Issue a compensating reversal via `POST /api/admin/economy/reverse`. Never run `DELETE` or `UPDATE` on append-only ledgers.
4. **Fraud signal spike:** Review open signals under **Admin → Economy & Commerce → Draftwork Points**, inspect underlying evidence, and reverse invalid grants if confirmed.
5. **PR dispute:** Handle exclusively via **Admin → Ecosystem & rep** compensating reversals; never compensate PR disputes with DP or commerce credits.

## API Surface Summary

- **Public route:** `GET /api/economy/overview`
- **User wallet routes:** `GET /api/wallet`, `GET /api/wallet/transactions`, `GET /api/wallet/catalog`, `GET /api/wallet/reconcile`, `POST /api/wallet/spend`, `POST /api/wallet/claim-contribution`
- **Admin economy routes:** `GET /api/admin/economy/overview`, `GET /api/admin/economy/policies`, `PATCH /api/admin/economy/policies/:key`, `GET /api/admin/economy/events`, `POST /api/admin/economy/events/:id/retry`, `GET /api/admin/economy/reconcile`, `POST /api/admin/economy/adjust`, `POST /api/admin/economy/reverse`, `POST /api/admin/economy/pending/:id/review`
- **Removed routes (404):** `/api/credits/*`, `/api/admin/economy/migration/preview`, `/api/admin/economy/migration/execute`
