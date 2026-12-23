-- Draftwork migration 0017 — GitHub account linking
-- Additive only. Does not modify existing users or sessions.

CREATE TABLE IF NOT EXISTS github_identities (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  github_user_id TEXT NOT NULL UNIQUE,
  github_username TEXT NOT NULL,
  github_url TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_github_identities_user
  ON github_identities(user_id);

-- OAuth state is stored only as a SHA-256 hash and is short-lived/one-time.
-- user_id is required because this migration initially supports account linking only.
CREATE TABLE IF NOT EXISTS github_oauth_states (
  state_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  frontend_origin TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_github_oauth_states_expiry
  ON github_oauth_states(expires_at);
