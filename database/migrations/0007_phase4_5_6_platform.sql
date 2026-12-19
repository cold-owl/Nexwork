-- 0007_phase4_5_6_platform.sql
-- Additive Draftwork 2.0 Phases 4–6 migration:
-- GitHub Integration, Trust/Security/Audit/Verification, Notifications & Team Coordination.
-- Compatible with Cloudflare D1 (SQLite). Safe to apply after 0001–0006.

PRAGMA foreign_keys = ON;

-- PHASE 4: GitHub OAuth, Repositories, Sync Links & Webhook Deduplication
CREATE TABLE IF NOT EXISTS oauth_states (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL CHECK (provider IN ('github')),
  state_hash TEXT NOT NULL UNIQUE,
  pkce_verifier_hash TEXT NOT NULL,
  user_id TEXT,
  return_path TEXT NOT NULL DEFAULT '/settings',
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_oauth_states_expires ON oauth_states(expires_at);

CREATE TABLE IF NOT EXISTS oauth_identities (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('github')),
  provider_user_id TEXT NOT NULL,
  provider_username TEXT NOT NULL,
  avatar_url TEXT,
  linked_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (provider, provider_user_id),
  UNIQUE (user_id, provider),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_oauth_identities_user ON oauth_identities(user_id);

CREATE TABLE IF NOT EXISTS github_repositories (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL UNIQUE,
  owner TEXT NOT NULL,
  repo_name TEXT NOT NULL,
  repo_url TEXT NOT NULL,
  default_branch TEXT NOT NULL DEFAULT 'main',
  visibility TEXT NOT NULL DEFAULT 'unknown' CHECK (visibility IN ('public', 'private', 'unknown')),
  sync_status TEXT NOT NULL DEFAULT 'unconfigured' CHECK (sync_status IN ('unconfigured', 'linked', 'synced', 'error')),
  last_synced_at TEXT,
  linked_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  FOREIGN KEY (linked_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_github_repositories_owner_name ON github_repositories(owner, repo_name);

CREATE TABLE IF NOT EXISTS github_links (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  item_type TEXT NOT NULL CHECK (item_type IN ('pull_request', 'issue', 'commit', 'release')),
  external_id TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  author_username TEXT,
  state TEXT NOT NULL DEFAULT 'open',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  synced_at TEXT NOT NULL,
  UNIQUE (project_id, item_type, external_id),
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_github_links_project ON github_links(project_id, synced_at DESC);

CREATE TABLE IF NOT EXISTS github_webhook_deliveries (
  id TEXT PRIMARY KEY,
  delivery_id TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  signature_valid INTEGER NOT NULL CHECK (signature_valid IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'processed', 'ignored', 'failed')),
  received_at TEXT NOT NULL
);

-- PHASE 5: Single-use email/recovery tokens & audit logs
CREATE TABLE IF NOT EXISTS email_verification_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('verify_email', 'password_reset')),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_email_tokens_user_purpose ON email_verification_tokens(user_id, purpose);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT,
  project_id TEXT,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_project ON audit_logs(project_id, created_at DESC);

-- PHASE 5/6: Notification preferences (essential security alerts locked ON in API), privacy & coordination prefs
CREATE TABLE IF NOT EXISTS notification_preferences (
  user_id TEXT PRIMARY KEY,
  invitations INTEGER NOT NULL DEFAULT 1 CHECK (invitations IN (0, 1)),
  task_assignments INTEGER NOT NULL DEFAULT 1 CHECK (task_assignments IN (0, 1)),
  discussion_replies INTEGER NOT NULL DEFAULT 1 CHECK (discussion_replies IN (0, 1)),
  mentions INTEGER NOT NULL DEFAULT 1 CHECK (mentions IN (0, 1)),
  contribution_reviews INTEGER NOT NULL DEFAULT 1 CHECK (contribution_reviews IN (0, 1)),
  team_updates INTEGER NOT NULL DEFAULT 1 CHECK (team_updates IN (0, 1)),
  email_digest INTEGER NOT NULL DEFAULT 0 CHECK (email_digest IN (0, 1)),
  security_alerts INTEGER NOT NULL DEFAULT 1 CHECK (security_alerts IN (1)),
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS user_coordination_preferences (
  user_id TEXT PRIMARY KEY,
  timezone TEXT NOT NULL DEFAULT 'UTC',
  preferred_hours TEXT NOT NULL DEFAULT '',
  remote_collaboration INTEGER NOT NULL DEFAULT 1 CHECK (remote_collaboration IN (0, 1)),
  open_to_mentorship INTEGER NOT NULL DEFAULT 0 CHECK (open_to_mentorship IN (0, 1)),
  profile_visibility TEXT NOT NULL DEFAULT 'public' CHECK (profile_visibility IN ('public', 'members_only')),
  show_contribution_breakdown INTEGER NOT NULL DEFAULT 1 CHECK (show_contribution_breakdown IN (0, 1)),
  show_contact_links INTEGER NOT NULL DEFAULT 1 CHECK (show_contact_links IN (0, 1)),
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- PHASE 6: Async team updates & external webhook prep (Discord/Slack)
CREATE TABLE IF NOT EXISTS async_team_updates (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  completed_summary TEXT NOT NULL DEFAULT '',
  working_on_summary TEXT NOT NULL DEFAULT '',
  blocked_summary TEXT NOT NULL DEFAULT '',
  needs_help INTEGER NOT NULL DEFAULT 0 CHECK (needs_help IN (0, 1)),
  created_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_async_team_updates_project ON async_team_updates(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS external_webhooks (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('discord', 'slack', 'generic')),
  label TEXT NOT NULL,
  destination_hint TEXT NOT NULL DEFAULT '',
  secret_hash TEXT,
  is_enabled INTEGER NOT NULL DEFAULT 0 CHECK (is_enabled IN (0, 1)),
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_external_webhooks_project ON external_webhooks(project_id);
