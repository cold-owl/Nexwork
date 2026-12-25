-- Draftwork Economy Hardening — Forward-Only Additive D1 Migration 0024
--
-- Forward-only safety note:
--   Migrations 0001-0023 are kept untouched because remote application state of
--   0022/0023 cannot be confirmed from this offline environment. All hardening
--   invariants below are strictly additive and safe to apply after 0023.
--
-- Guarantees enforced:
--   1. Deterministic idempotency request fingerprinting (`request_fingerprint`).
--   2. Unique partial index preventing concurrent double-reversals/double-refunds.
--   3. DB-level triggers blocking retired `migration` / `legacy_migration` inserts.
--   4. Non-consumable active entitlement uniqueness via stored `consumable` flag.
--   5. Durable, retryable `dp_reward_events` outbox table replacing lossy DP hooks.
--   6. Explicit cap-window index supporting atomic SQL daily/weekly cap checks.
--
-- Do NOT apply automatically to production D1. Rehearse locally and on staging first.

-- 1. Idempotency request fingerprinting on DP ledger
ALTER TABLE draftwork_points_ledger
  ADD COLUMN request_fingerprint TEXT NOT NULL DEFAULT '';

-- 2. Unique partial index guaranteeing at most one reversal/refund per original entry
CREATE UNIQUE INDEX IF NOT EXISTS idx_dp_ledger_unique_reversal
  ON draftwork_points_ledger(reverses_entry_id)
  WHERE reverses_entry_id IS NOT NULL;

-- 3. Trigger blocking retired legacy conversion transaction types and sources
--    (Preserves historical compatibility if 0022 was applied previously while
--     rejecting any new legacy migration entries at the database boundary.)
CREATE TRIGGER IF NOT EXISTS trg_dp_ledger_block_legacy_migration
BEFORE INSERT ON draftwork_points_ledger
WHEN NEW.transaction_type = 'migration' OR NEW.source_system = 'legacy_migration'
BEGIN
  SELECT RAISE(ABORT, 'Legacy currency migration entries are permanently retired.');
END;

-- 4. Store `consumable` on entitlements so SQLite can enforce a partial unique index
--    preventing concurrent double-purchase of active non-consumable catalog items.
ALTER TABLE dp_user_entitlements
  ADD COLUMN consumable INTEGER NOT NULL DEFAULT 1 CHECK (consumable IN (0, 1));

UPDATE dp_user_entitlements
SET consumable = COALESCE(
  (SELECT c.consumable FROM dp_spend_catalog c WHERE c.id = dp_user_entitlements.catalog_item_id),
  1
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_dp_entitlements_active_non_consumable
  ON dp_user_entitlements(user_id, catalog_item_id)
  WHERE status = 'active' AND consumable = 0;

CREATE INDEX IF NOT EXISTS idx_dp_entitlements_ledger_entry
  ON dp_user_entitlements(ledger_entry_id);

-- 5. Durable, retryable DP reward event outbox (replaces lossy fire-and-forget hooks)
CREATE TABLE IF NOT EXISTS dp_reward_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  policy_key TEXT NOT NULL REFERENCES dp_reward_policies(policy_key),
  source_system TEXT NOT NULL CHECK (source_system IN (
    'gaming', 'nysor', 'challenges', 'community', 'contributions',
    'marketplace', 'guild', 'admin', 'system'
  )),
  source_event_id TEXT NOT NULL,
  requested_dp INTEGER NOT NULL CHECK (requested_dp > 0),
  idempotency_key TEXT NOT NULL UNIQUE,
  request_fingerprint TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  actor_service TEXT NOT NULL DEFAULT 'dp_outbox',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN (
    'pending', 'issued', 'cap_blocked', 'failed', 'cancelled'
  )),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 20),
  last_error_code TEXT,
  last_error TEXT,
  next_retry_at TEXT,
  issued_entry_id TEXT REFERENCES draftwork_points_ledger(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dp_reward_events_status_retry
  ON dp_reward_events(status, next_retry_at, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_dp_reward_events_user
  ON dp_reward_events(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_dp_reward_events_source
  ON dp_reward_events(source_system, source_event_id);

-- 6. Supporting index for atomic daily/weekly earn cap window SUM queries
CREATE INDEX IF NOT EXISTS idx_dp_ledger_earn_window
  ON draftwork_points_ledger(user_id, transaction_type, created_at)
  WHERE transaction_type = 'earn';
