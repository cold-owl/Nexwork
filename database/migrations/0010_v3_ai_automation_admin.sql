-- 0010_v3_ai_automation_admin.sql
-- Draftwork 3.0 Additive Migration — Workstreams 5 (AI usage/audit), 6 (Automation & API Keys), 7 (Admin & Governance).
-- Compatible with Cloudflare D1 (SQLite). Safe to apply after 0001–0009.

PRAGMA foreign_keys = ON;

-- Workstream 5: Privacy-safe AI usage metering (never stores private document bodies)
CREATE TABLE IF NOT EXISTS ai_usage_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  project_id TEXT,
  task_id TEXT NOT NULL,
  provider_name TEXT NOT NULL,
  authorized_private_context INTEGER NOT NULL DEFAULT 0 CHECK (authorized_private_context IN (0, 1)),
  status TEXT NOT NULL CHECK (status IN ('unconfigured', 'rate_limited', 'succeeded', 'failed')),
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_usage_user_created ON ai_usage_logs(user_id, created_at DESC);

-- Workstream 6: Project automations, execution history, and scoped hashed API keys
CREATE TABLE IF NOT EXISTS project_automations (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  name TEXT NOT NULL,
  trigger_event TEXT NOT NULL CHECK (trigger_event IN ('task_created', 'task_stalled', 'contribution_submitted', 'milestone_due_soon', 'project_inactive', 'github_pr_opened')),
  action_type TEXT NOT NULL CHECK (action_type IN ('notify_maintainers', 'post_reminder', 'queue_webhook', 'flag_review_needed')),
  config_json TEXT NOT NULL DEFAULT '{}',
  is_enabled INTEGER NOT NULL DEFAULT 0 CHECK (is_enabled IN (0, 1)),
  require_confirmation INTEGER NOT NULL DEFAULT 1 CHECK (require_confirmation IN (0, 1)),
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_project_automations_project ON project_automations(project_id);

CREATE TABLE IF NOT EXISTS automation_executions (
  id TEXT PRIMARY KEY,
  automation_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('dry_run', 'live')),
  status TEXT NOT NULL CHECK (status IN ('simulated', 'succeeded', 'skipped', 'failed')),
  summary TEXT NOT NULL DEFAULT '',
  executed_by_user_id TEXT,
  executed_at TEXT NOT NULL,
  FOREIGN KEY (automation_id) REFERENCES project_automations(id) ON DELETE CASCADE,
  FOREIGN KEY (executed_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_automation_exec_auto ON automation_executions(automation_id, executed_at DESC);

CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  label TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  scopes_json TEXT NOT NULL DEFAULT '["read:projects"]',
  last_used_at TEXT,
  expires_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_api_keys_user ON api_keys(user_id);

-- Workstream 7: Administration, Notices, Restrictions & Aggregate Search Telemetry
CREATE TABLE IF NOT EXISTS platform_notices (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'maintenance')),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS account_restrictions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  restriction_type TEXT NOT NULL CHECK (restriction_type IN ('posting_paused', 'suspended')),
  restricted_by_user_id TEXT,
  restored_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (restricted_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_account_restrictions_user ON account_restrictions(user_id);

CREATE TABLE IF NOT EXISTS search_analytics_events (
  id TEXT PRIMARY KEY,
  query_length INTEGER NOT NULL,
  results_count INTEGER NOT NULL,
  scope TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_search_analytics_created ON search_analytics_events(created_at DESC);
