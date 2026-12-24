-- Draftwork migration 0020 — Full GitHub Ecosystem Integration
-- Strictly additive. Does NOT modify migrations 0001-0019, existing tables, or user data.
-- Compatible with Cloudflare D1 (SQLite).
-- Reuses existing github_oauth_credentials (0019), github_identities (0017/0019),
-- github_repositories (0007), github_links (0007), and github_webhook_deliveries (0007).

CREATE TABLE IF NOT EXISTS github_repo_cache (
  user_id TEXT NOT NULL,
  github_repo_id TEXT NOT NULL,
  full_name TEXT NOT NULL,
  owner TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  html_url TEXT NOT NULL,
  homepage_url TEXT,
  default_branch TEXT NOT NULL DEFAULT 'main',
  primary_language TEXT,
  languages_json TEXT NOT NULL DEFAULT '{}',
  topics_json TEXT NOT NULL DEFAULT '[]',
  license_spdx TEXT,
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'private', 'internal', 'unknown')),
  is_private INTEGER NOT NULL DEFAULT 0 CHECK (is_private IN (0, 1)),
  is_fork INTEGER NOT NULL DEFAULT 0 CHECK (is_fork IN (0, 1)),
  is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0, 1)),
  stargazers_count INTEGER NOT NULL DEFAULT 0,
  forks_count INTEGER NOT NULL DEFAULT 0,
  open_issues_count INTEGER NOT NULL DEFAULT 0,
  watchers_count INTEGER NOT NULL DEFAULT 0,
  permissions_json TEXT NOT NULL DEFAULT '{}',
  github_created_at TEXT,
  github_updated_at TEXT,
  github_pushed_at TEXT,
  etag TEXT,
  cached_at TEXT NOT NULL,
  PRIMARY KEY (user_id, github_repo_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_github_repo_cache_user_updated
  ON github_repo_cache(user_id, github_updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_github_repo_cache_full_name
  ON github_repo_cache(user_id, full_name);

CREATE TABLE IF NOT EXISTS github_project_links (
  project_id TEXT PRIMARY KEY,
  github_repo_id TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  owner TEXT NOT NULL,
  repo_name TEXT NOT NULL,
  repo_url TEXT NOT NULL,
  description TEXT,
  homepage_url TEXT,
  default_branch TEXT NOT NULL DEFAULT 'main',
  primary_language TEXT,
  languages_json TEXT NOT NULL DEFAULT '{}',
  topics_json TEXT NOT NULL DEFAULT '[]',
  license_spdx TEXT,
  visibility TEXT NOT NULL DEFAULT 'unknown' CHECK (visibility IN ('public', 'private', 'internal', 'unknown')),
  is_private INTEGER NOT NULL DEFAULT 0 CHECK (is_private IN (0, 1)),
  is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0, 1)),
  stargazers_count INTEGER NOT NULL DEFAULT 0,
  forks_count INTEGER NOT NULL DEFAULT 0,
  open_issues_count INTEGER NOT NULL DEFAULT 0,
  github_updated_at TEXT,
  github_pushed_at TEXT,
  sync_status TEXT NOT NULL DEFAULT 'linked' CHECK (sync_status IN ('linked', 'syncing', 'synced', 'error', 'access_lost', 'deleted')),
  sync_error TEXT,
  etag TEXT,
  last_synced_at TEXT,
  linked_by_user_id TEXT,
  automation_config_json TEXT NOT NULL DEFAULT '{"notifyOnMerge":true,"notifyOnRelease":true,"notifyOnWorkflowFailure":true,"syncChangelogOnRelease":false,"showTaskMentions":true}',
  linked_github_project_owner TEXT,
  linked_github_project_number INTEGER,
  linked_github_project_title TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  FOREIGN KEY (linked_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_github_project_links_full_name
  ON github_project_links(full_name);

CREATE INDEX IF NOT EXISTS idx_github_project_links_sync_status
  ON github_project_links(sync_status, last_synced_at DESC);

CREATE TABLE IF NOT EXISTS github_task_links (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  item_type TEXT NOT NULL CHECK (item_type IN ('issue', 'pull_request', 'commit')),
  external_id TEXT NOT NULL,
  item_number INTEGER,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'open',
  author_username TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_by_user_id TEXT,
  synced_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (task_id, item_type, external_id),
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  FOREIGN KEY (task_id) REFERENCES project_tasks(id) ON DELETE CASCADE,
  FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_github_task_links_project
  ON github_task_links(project_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_github_task_links_task
  ON github_task_links(task_id, created_at DESC);

CREATE TABLE IF NOT EXISTS github_sync_logs (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  user_id TEXT,
  scope TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ok', 'not_modified', 'rate_limited', 'permission_denied', 'not_found', 'error')),
  items_synced INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  error_message TEXT,
  rate_limit_remaining INTEGER,
  duration_ms INTEGER,
  created_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_github_sync_logs_project
  ON github_sync_logs(project_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_github_sync_logs_user
  ON github_sync_logs(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS github_api_cache (
  cache_key TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  etag TEXT,
  payload_json TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_github_api_cache_user_expires
  ON github_api_cache(user_id, expires_at);
