-- Draftwork v6 — Additive D1 Migration 0013
-- Extensions & Creators Registry, Append-Only Draftwork Credits Ledger,
-- and Draftwork Cloud control-plane workspace metadata.
-- Strictly additive: ZERO DROP TABLE, ZERO DROP COLUMN, ZERO destructive mutations.
-- Do NOT apply automatically to production D1.

-- 1. Extensions & Creators Registry (Declarative metadata only — zero untrusted code execution)
CREATE TABLE IF NOT EXISTS extensions (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  creator_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('ui_widget', 'workflow_template', 'documentation_theme', 'integration_adapter', 'nysor_block_pack')),
  summary TEXT NOT NULL,
  description TEXT NOT NULL,
  license TEXT NOT NULL,
  repository_url TEXT,
  documentation_url TEXT,
  latest_version TEXT NOT NULL,
  min_draftwork_api_version TEXT NOT NULL,
  permissions_json TEXT NOT NULL DEFAULT '[]',
  dependencies_json TEXT NOT NULL DEFAULT '[]',
  highest_risk TEXT NOT NULL CHECK (highest_risk IN ('low', 'medium', 'high')),
  qualification_status TEXT NOT NULL DEFAULT 'submitted' CHECK (qualification_status IN ('submitted', 'listed', 'verified', 'featured')),
  is_sample INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_extensions_qualification ON extensions(qualification_status, kind);
CREATE INDEX IF NOT EXISTS idx_extensions_creator ON extensions(creator_user_id);

CREATE TABLE IF NOT EXISTS extension_versions (
  id TEXT PRIMARY KEY,
  extension_id TEXT NOT NULL REFERENCES extensions(id) ON DELETE CASCADE,
  version TEXT NOT NULL,
  changelog TEXT NOT NULL DEFAULT '',
  min_draftwork_api_version TEXT NOT NULL,
  permissions_json TEXT NOT NULL DEFAULT '[]',
  dependencies_json TEXT NOT NULL DEFAULT '[]',
  published_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  UNIQUE (extension_id, version)
);

CREATE TABLE IF NOT EXISTS extension_installations (
  extension_id TEXT NOT NULL REFERENCES extensions(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pinned_version TEXT NOT NULL,
  installed_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (extension_id, user_id)
);

CREATE TABLE IF NOT EXISTS extension_qualification_reviews (
  id TEXT PRIMARY KEY,
  extension_id TEXT NOT NULL REFERENCES extensions(id) ON DELETE CASCADE,
  from_status TEXT NOT NULL CHECK (from_status IN ('submitted', 'listed', 'verified', 'featured')),
  to_status TEXT NOT NULL CHECK (to_status IN ('submitted', 'listed', 'verified', 'featured')),
  reviewer_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS extension_ratings (
  id TEXT PRIMARY KEY,
  extension_id TEXT NOT NULL REFERENCES extensions(id) ON DELETE CASCADE,
  rater_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  quality INTEGER NOT NULL CHECK (quality BETWEEN 1 AND 5),
  maintenance INTEGER NOT NULL CHECK (maintenance BETWEEN 1 AND 5),
  compatibility INTEGER NOT NULL CHECK (compatibility BETWEEN 1 AND 5),
  security INTEGER NOT NULL CHECK (security BETWEEN 1 AND 5),
  comment TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  UNIQUE (extension_id, rater_user_id)
);

-- 2. Append-Only Draftwork Credits Ledger (Non-cash contribution economy; never reputation)
CREATE TABLE IF NOT EXISTS credit_ledger_entries (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('earn', 'spend', 'reversal')),
  delta INTEGER NOT NULL CHECK (delta <> 0),
  reason TEXT NOT NULL CHECK (reason IN (
    'verified_contribution',
    'project_maintenance',
    'mentorship_session',
    'extension_release',
    'admin_grant',
    'cloud_compute_reservation',
    'tool_access',
    'api_quota_bundle',
    'refund',
    'admin_correction'
  )),
  reference_type TEXT NOT NULL CHECK (reference_type IN ('contribution', 'extension', 'cloud_workspace', 'tool', 'admin', 'reversal')),
  reference_id TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  idempotency_key TEXT NOT NULL UNIQUE,
  reverses_entry_id TEXT REFERENCES credit_ledger_entries(id),
  created_by_user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  CHECK (kind <> 'earn' OR delta > 0),
  CHECK (kind <> 'spend' OR delta < 0),
  CHECK (kind <> 'reversal' OR reverses_entry_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_credit_ledger_user_created ON credit_ledger_entries(user_id, created_at);

CREATE TRIGGER IF NOT EXISTS trg_credit_ledger_no_update
BEFORE UPDATE ON credit_ledger_entries
BEGIN
  SELECT RAISE(ABORT, 'credit_ledger_entries is append-only; use a reversal entry instead.');
END;

CREATE TRIGGER IF NOT EXISTS trg_credit_ledger_no_delete
BEFORE DELETE ON credit_ledger_entries
BEGIN
  SELECT RAISE(ABORT, 'credit_ledger_entries is append-only; rows cannot be deleted.');
END;

-- 3. Draftwork Cloud Control-Plane Metadata (Compute runs strictly on external providers)
CREATE TABLE IF NOT EXISTS cloud_workspace_records (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  provider_id TEXT NOT NULL CHECK (provider_id IN ('coder_linux', 'guacamole_desktop', 'external_cpu', 'external_gpu', 'windows_licensed')),
  external_workspace_id TEXT,
  state TEXT NOT NULL CHECK (state IN ('requested', 'provisioning', 'running', 'idle_warning', 'stopping', 'stopped', 'terminated', 'failed')),
  max_session_minutes INTEGER NOT NULL CHECK (max_session_minutes BETWEEN 15 AND 720),
  idle_shutdown_minutes INTEGER NOT NULL CHECK (idle_shutdown_minutes BETWEEN 5 AND 120),
  storage_quota_gb INTEGER NOT NULL CHECK (storage_quota_gb BETWEEN 1 AND 100),
  hard_credit_cap INTEGER NOT NULL CHECK (hard_credit_cap BETWEEN 10 AND 5000),
  unlimited_plan INTEGER NOT NULL DEFAULT 0 CHECK (unlimited_plan = 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cloud_workspaces_user ON cloud_workspace_records(user_id, state);
