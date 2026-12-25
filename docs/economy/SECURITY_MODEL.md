# Economy Security Model

Draftwork's economy enforces server-side authority, append-only accounting, atomic concurrency-safe transactions, and strict role-based access control.

## Ledger Integrity & Atomicity

- **Append-only tables:** Triggers on `nysor_lobby_audit_events`, `reputation_ledger`, `draftwork_points_ledger`, and `economy_audit_log` reject `UPDATE` and `DELETE`. Every correction is a compensating `reversal`, `refund`, or `admin_adjustment` row.
- **Retired migration block:** Trigger `trg_dp_ledger_block_legacy_migration` rejects inserts with `transaction_type = 'migration'` or `source_system = 'legacy_migration'` at the database boundary.
- **Atomic earn caps:** Daily (`150 DP`) and rolling 7-day (`600 DP`) earn limits are enforced inside the single SQL `INSERT ... SELECT ... WHERE` write statement, eliminating read-then-write race conditions.
- **Atomic spend & entitlement:** `spendDpOnCatalogItem()` commits the ledger debit, entitlement record (guarded by `EXISTS`), and balance-cache sync inside one atomic `db.batch()`. Non-consumable active uniqueness is enforced by `idx_dp_entitlements_active_non_consumable`.
- **Race-safe reversals:** `idx_dp_ledger_unique_reversal` guarantees at most one reversal/refund per original entry. Reversing a reversal/refund is forbidden, and spend refunds atomically update the entitlement status to `'refunded'`.
- **Deterministic idempotency fingerprinting:** Every DP ledger write binds its `idempotency_key` to a canonical SHA-256 `request_fingerprint` covering user, type, amount, source system, event ID, reversal target, catalog item ID, and metadata. Mismatched replays return HTTP `409 idempotency_payload_mismatch`.
- **Durable reward outbox:** `dp_reward_events` records every automated DP reward intent from Gaming, Nysor, and Challenges so transient failures remain retryable and cap blocks are explicitly observable.
- **Account deletion policy:** Hard deletion of users with financial/PR records is blocked by append-only `BEFORE DELETE` triggers; production account removal uses soft-deactivation and anonymization.

## Authorization & RBAC

- **Authentication required:** Wallet and spend endpoints require a verified user session.
- **Admin-only controls:** Policy updates, manual DP adjustments, reversals, outbox retries, reconciliation, fraud signal review, and `GET /api/admin/economy/overview` require server-verified `admin` role independent of UI visibility.
- **Self-review & double-review prevention:** Mission and quest review endpoints reject self-reviews and check SQL `meta.changes === 1` on `status != 'accepted'` transitions, returning `409` on concurrent duplicate acceptances.
- **Parameterized SQL:** All D1/SQLite queries bind parameters explicitly; no string-interpolated user inputs.
- **Audit trail:** Privileged economy actions record actor ID, `actor_role`, action type, target, and `detail_json` in `economy_audit_log`.

## Removed Attack Surfaces

Retiring legacy currencies (`0023_remove_legacy_currencies.sql`) eliminated conversion preview/execute endpoints (`/api/admin/economy/migration/*`), obsolete `/api/credits/*` routes, and redundant writable currency ledgers (`credit_ledger_entries`, `gaming_points_ledger`, `nysor_progression_ledger`), leaving a single authoritative DP balance and spend path.
