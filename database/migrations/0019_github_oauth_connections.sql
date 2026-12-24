-- Draftwork migration 0019 — GitHub OAuth transactions and encrypted account credentials
-- Strictly additive. Does not modify migrations 0001-0018, existing tables, or user data.
-- Depends only on baseline users(id) from 0001_initial_schema.sql.
-- Compatible with Cloudflare D1 (SQLite).

CREATE TABLE IF NOT EXISTS github_oauth_transactions (
  state_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  browser_nonce_hash TEXT NOT NULL,
  pkce_verifier_encrypted TEXT NOT NULL,
  return_path TEXT NOT NULL DEFAULT '/settings',
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_github_oauth_transactions_expires
  ON github_oauth_transactions(expires_at);

CREATE INDEX IF NOT EXISTS idx_github_oauth_transactions_user
  ON github_oauth_transactions(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS github_oauth_credentials (
  user_id TEXT PRIMARY KEY,
  github_user_id TEXT NOT NULL UNIQUE,
  github_username TEXT NOT NULL,
  github_url TEXT NOT NULL,
  avatar_url TEXT,
  encrypted_access_token TEXT NOT NULL,
  token_key_version INTEGER NOT NULL DEFAULT 1,
  scopes TEXT NOT NULL DEFAULT '',
  linked_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_github_oauth_credentials_github_user
  ON github_oauth_credentials(github_user_id);

-- Non-secret identity mirror (no-op on production D1 where 0017_github_account_linking.sql
-- already created github_identities with these exact columns).
CREATE TABLE IF NOT EXISTS github_identities (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE,
  github_user_id TEXT NOT NULL UNIQUE,
  github_username TEXT NOT NULL,
  github_url TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
