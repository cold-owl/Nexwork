-- 0031_realtime_tickets.sql
-- Short-lived, single-use, origin-bound WebSocket connection tickets for
-- Cloudflare Durable Object realtime authentication.
--
-- Security model:
--   - Raw session bearer tokens are NEVER placed in WebSocket query strings.
--   - Clients authenticate via POST /api/realtime/ticket (cookie or Authorization header).
--   - Only SHA-256 hex hashes of random 32-byte tickets are stored here.
--   - Tickets expire in 30 seconds, are bound to exact Origin + session hash,
--     and are consumed atomically via conditional UPDATE (consumed_at IS NULL).

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS realtime_ws_tickets (
  ticket_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  session_token_hash TEXT NOT NULL,
  origin TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_realtime_ws_tickets_user_created
  ON realtime_ws_tickets (user_id, created_at);

CREATE INDEX IF NOT EXISTS idx_realtime_ws_tickets_expires
  ON realtime_ws_tickets (expires_at);
