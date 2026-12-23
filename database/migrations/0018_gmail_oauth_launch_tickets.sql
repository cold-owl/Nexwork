-- Draftwork migration 0018 — Gmail OAuth single-use launch tickets
-- Additive only. Does not modify existing tables, users, sessions, or GitHub OAuth.
-- Depends only on baseline users(id) from 0001_initial_schema.sql.

CREATE TABLE IF NOT EXISTS gmail_oauth_launch_tickets (
  nonce_hash TEXT PRIMARY KEY,
  admin_user_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (admin_user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_gmail_oauth_launch_tickets_expires
  ON gmail_oauth_launch_tickets(expires_at);

CREATE INDEX IF NOT EXISTS idx_gmail_oauth_launch_tickets_admin
  ON gmail_oauth_launch_tickets(admin_user_id, created_at DESC);
