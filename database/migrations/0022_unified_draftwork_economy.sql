-- Draftwork Unified Economy — Additive D1 Migration 0022
-- Introduces the canonical Draftwork Points (DP) append-only ledger, balance cache,
-- configurable pilot reward policies, approved spend catalog, pending rewards,
-- gated legacy conversion audit tables, anti-farming fraud signals, and economy audit log.
--
-- Strictly additive: ZERO DROP TABLE, ZERO DROP COLUMN, ZERO TRUNCATE.
-- Preserves credit_ledger_entries (DWC), gaming_points_ledger (GP),
-- nysor_progression_ledger (NP), and reputation_ledger (PR) completely untouched.
-- Do NOT apply automatically to production D1.

-- 1. Canonical Append-Only Draftwork Points (DP) Ledger
CREATE TABLE IF NOT EXISTS draftwork_points_ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL CHECK (amount <> 0),
  transaction_type TEXT NOT NULL CHECK (transaction_type IN (
    'earn', 'spend', 'refund', 'reversal', 'migration', 'admin_adjustment'
  )),
  source_system TEXT NOT NULL CHECK (source_system IN (
    'gaming', 'nysor', 'challenges', 'community', 'contributions',
    'marketplace', 'guild', 'legacy_migration', 'admin', 'system'
  )),
  source_event_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  reverses_entry_id TEXT REFERENCES draftwork_points_ledger(id),
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  actor_service TEXT NOT NULL DEFAULT 'dp_service',
  created_at TEXT NOT NULL,
  CHECK (transaction_type <> 'earn' OR amount > 0),
  CHECK (transaction_type <> 'spend' OR amount < 0),
  CHECK (transaction_type <> 'refund' OR amount > 0),
  CHECK (transaction_type <> 'migration' OR amount > 0),
  CHECK (transaction_type <> 'reversal' OR reverses_entry_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_dp_ledger_user_created ON draftwork_points_ledger(user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_dp_ledger_user_type ON draftwork_points_ledger(user_id, transaction_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_dp_ledger_source ON draftwork_points_ledger(source_system, source_event_id);
CREATE INDEX IF NOT EXISTS idx_dp_ledger_reverses ON draftwork_points_ledger(reverses_entry_id);

CREATE TRIGGER IF NOT EXISTS trg_dp_ledger_no_update
BEFORE UPDATE ON draftwork_points_ledger
BEGIN
  SELECT RAISE(ABORT, 'draftwork_points_ledger is append-only; use a compensating reversal entry.');
END;

CREATE TRIGGER IF NOT EXISTS trg_dp_ledger_no_delete
BEFORE DELETE ON draftwork_points_ledger
BEGIN
  SELECT RAISE(ABORT, 'draftwork_points_ledger is append-only; records cannot be deleted.');
END;

-- 2. Derived DP Balance Cache (performance read model; ledger remains source of truth)
CREATE TABLE IF NOT EXISTS draftwork_points_balances (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  available_balance INTEGER NOT NULL DEFAULT 0 CHECK (available_balance >= 0),
  lifetime_earned INTEGER NOT NULL DEFAULT 0 CHECK (lifetime_earned >= 0),
  lifetime_spent INTEGER NOT NULL DEFAULT 0 CHECK (lifetime_spent >= 0),
  lifetime_refunded INTEGER NOT NULL DEFAULT 0 CHECK (lifetime_refunded >= 0),
  lifetime_migrated INTEGER NOT NULL DEFAULT 0 CHECK (lifetime_migrated >= 0),
  lifetime_adjusted INTEGER NOT NULL DEFAULT 0,
  lifetime_reversed INTEGER NOT NULL DEFAULT 0,
  last_entry_id TEXT REFERENCES draftwork_points_ledger(id),
  updated_at TEXT NOT NULL
);

-- 3. Configurable Reward Policies (pilot ranges — adjustable by admins within bounds)
CREATE TABLE IF NOT EXISTS dp_reward_policies (
  policy_key TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  source_system TEXT NOT NULL,
  min_dp INTEGER NOT NULL CHECK (min_dp >= 0),
  max_dp INTEGER NOT NULL CHECK (max_dp >= min_dp),
  default_dp INTEGER NOT NULL CHECK (default_dp BETWEEN min_dp AND max_dp),
  daily_cap INTEGER NOT NULL DEFAULT 150 CHECK (daily_cap > 0),
  weekly_cap INTEGER NOT NULL DEFAULT 600 CHECK (weekly_cap >= daily_cap),
  requires_verification INTEGER NOT NULL DEFAULT 1 CHECK (requires_verification IN (0, 1)),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  updated_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO dp_reward_policies (
  policy_key, label, source_system, min_dp, max_dp, default_dp, daily_cap, weekly_cap, requires_verification, active, updated_at
) VALUES
  ('verified_daily_quest', 'Verified daily quest', 'gaming', 5, 10, 8, 150, 600, 1, 1, '2026-12-24T00:00:00Z'),
  ('gaming_mission', 'Gaming mission', 'gaming', 2, 10, 6, 150, 600, 1, 1, '2026-12-24T00:00:00Z'),
  ('challenge_submission', 'Valid challenge submission', 'challenges', 10, 25, 15, 150, 600, 1, 1, '2026-12-24T00:00:00Z'),
  ('challenge_solution_accepted', 'Accepted challenge solution', 'challenges', 50, 150, 100, 150, 600, 1, 1, '2026-12-24T00:00:00Z'),
  ('challenge_solution_exceptional', 'Exceptional solution', 'challenges', 150, 250, 200, 250, 600, 1, 1, '2026-12-24T00:00:00Z'),
  ('verified_helpful_review', 'Verified helpful review', 'community', 5, 15, 10, 150, 600, 1, 1, '2026-12-24T00:00:00Z'),
  ('nysor_contribution', 'Meaningful Nysor contribution', 'nysor', 10, 50, 25, 150, 600, 1, 1, '2026-12-24T00:00:00Z'),
  ('community_contribution', 'Verified community contribution', 'contributions', 5, 25, 15, 150, 600, 1, 1, '2026-12-24T00:00:00Z');

-- 4. Approved Non-Financial DP Spend Catalog & User Entitlements
CREATE TABLE IF NOT EXISTS dp_spend_catalog (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN (
    'profile_customization', 'guild_customization', 'convenience', 'digital_item'
  )),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  cost_dp INTEGER NOT NULL CHECK (cost_dp > 0),
  runtime_mode TEXT NOT NULL DEFAULT 'ledger_active' CHECK (runtime_mode IN (
    'ledger_active', 'requires_external_provider'
  )),
  consumable INTEGER NOT NULL DEFAULT 1 CHECK (consumable IN (0, 1)),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO dp_spend_catalog (
  id, category, title, description, cost_dp, runtime_mode, consumable, active, sort_order, created_at, updated_at
) VALUES
  ('profile_accent_pack', 'profile_customization', 'Profile visual theme accent', 'Unlocks subtle cosmetic accent styling on your public developer profile.', 40, 'ledger_active', 0, 1, 1, '2026-12-24T00:00:00Z', '2026-12-24T00:00:00Z'),
  ('profile_showcase_slot', 'profile_customization', 'Extra portfolio showcase slot', 'Adds one additional featured project highlight slot on your profile page.', 60, 'ledger_active', 1, 1, 2, '2026-12-24T00:00:00Z', '2026-12-24T00:00:00Z'),
  ('guild_banner_cosmetic', 'guild_customization', 'Guild banner & emblem styling', 'Cosmetic customization token for a guild you lead or co-manage.', 80, 'ledger_active', 1, 1, 3, '2026-12-24T00:00:00Z', '2026-12-24T00:00:00Z'),
  ('workspace_tooling_bundle', 'convenience', 'Workspace tooling convenience pack (30 days)', 'Enables extended workspace template helpers and export convenience features.', 30, 'ledger_active', 1, 1, 4, '2026-12-24T00:00:00Z', '2026-12-24T00:00:00Z'),
  ('webhook_quota_pack', 'convenience', 'Extended automation webhook quota', 'Non-financial platform convenience boost for project webhook automation.', 20, 'ledger_active', 1, 1, 5, '2026-12-24T00:00:00Z', '2026-12-24T00:00:00Z'),
  ('cloud_compute_reservation', 'digital_item', 'Linux dev container reservation (2 hours)', 'Reserved until an external compute provider (Coder/Guacamole) is configured.', 50, 'requires_external_provider', 1, 1, 6, '2026-12-24T00:00:00Z', '2026-12-24T00:00:00Z');

CREATE TABLE IF NOT EXISTS dp_user_entitlements (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  catalog_item_id TEXT NOT NULL REFERENCES dp_spend_catalog(id),
  ledger_entry_id TEXT NOT NULL REFERENCES draftwork_points_ledger(id),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'refunded', 'expired')),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dp_entitlements_user ON dp_user_entitlements(user_id, catalog_item_id);

-- 5. Pending Rewards Queue (review-gated DP awards)
CREATE TABLE IF NOT EXISTS dp_pending_rewards (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  policy_key TEXT NOT NULL REFERENCES dp_reward_policies(policy_key),
  source_system TEXT NOT NULL,
  source_event_id TEXT NOT NULL,
  proposed_dp INTEGER NOT NULL CHECK (proposed_dp > 0),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled', 'issued')),
  reviewed_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  review_note TEXT NOT NULL DEFAULT '',
  issued_entry_id TEXT REFERENCES draftwork_points_ledger(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (source_system, source_event_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_dp_pending_user_status ON dp_pending_rewards(user_id, status);
CREATE INDEX IF NOT EXISTS idx_dp_pending_status ON dp_pending_rewards(status, created_at ASC);

-- 6. Gated Legacy Conversion Batches & Per-User Snapshots
CREATE TABLE IF NOT EXISTS dp_legacy_migration_batches (
  id TEXT PRIMARY KEY,
  mode TEXT NOT NULL CHECK (mode IN ('dry_run', 'live')),
  status TEXT NOT NULL CHECK (status IN ('draft', 'verified', 'executed', 'rolled_back')),
  dwc_rate_num INTEGER NOT NULL CHECK (dwc_rate_num >= 0),
  dwc_rate_den INTEGER NOT NULL CHECK (dwc_rate_den > 0),
  gp_rate_num INTEGER NOT NULL CHECK (gp_rate_num >= 0),
  gp_rate_den INTEGER NOT NULL CHECK (gp_rate_den > 0),
  np_rate_num INTEGER NOT NULL CHECK (np_rate_num >= 0),
  np_rate_den INTEGER NOT NULL CHECK (np_rate_den > 0),
  users_snapshotted INTEGER NOT NULL DEFAULT 0,
  total_dp_projected INTEGER NOT NULL DEFAULT 0,
  total_dp_migrated INTEGER NOT NULL DEFAULT 0,
  approved_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  approval_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  executed_at TEXT
);

CREATE TABLE IF NOT EXISTS dp_legacy_migration_snapshots (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES dp_legacy_migration_batches(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_currency TEXT NOT NULL CHECK (source_currency IN ('DWC', 'GP', 'NP')),
  original_balance INTEGER NOT NULL,
  original_earned INTEGER NOT NULL DEFAULT 0,
  original_spent INTEGER NOT NULL DEFAULT 0,
  converted_dp INTEGER NOT NULL CHECK (converted_dp >= 0),
  migration_entry_id TEXT REFERENCES draftwork_points_ledger(id),
  reconciled INTEGER NOT NULL DEFAULT 0 CHECK (reconciled IN (0, 1)),
  created_at TEXT NOT NULL,
  UNIQUE (batch_id, user_id, source_currency)
);

CREATE INDEX IF NOT EXISTS idx_dp_mig_snap_user ON dp_legacy_migration_snapshots(user_id, source_currency);

-- 7. Anti-Farming & Fraud Signals
CREATE TABLE IF NOT EXISTS dp_fraud_signals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  signal_type TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high')),
  source_system TEXT NOT NULL,
  detail TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewed', 'dismissed', 'confirmed')),
  resolved_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  resolved_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_dp_fraud_open ON dp_fraud_signals(status, severity, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_dp_fraud_user ON dp_fraud_signals(user_id, created_at DESC);

-- 8. Append-Only Economy Administrative Audit Log
CREATE TABLE IF NOT EXISTS economy_audit_log (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  actor_role TEXT NOT NULL DEFAULT 'system',
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_economy_audit_created ON economy_audit_log(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_economy_audit_target ON economy_audit_log(target_type, target_id);

CREATE TRIGGER IF NOT EXISTS trg_economy_audit_no_update
BEFORE UPDATE ON economy_audit_log
BEGIN
  SELECT RAISE(ABORT, 'economy_audit_log is append-only.');
END;

CREATE TRIGGER IF NOT EXISTS trg_economy_audit_no_delete
BEFORE DELETE ON economy_audit_log
BEGIN
  SELECT RAISE(ABORT, 'economy_audit_log is append-only.');
END;
