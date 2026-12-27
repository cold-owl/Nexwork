-- 0029_distributed_rate_limits.sql
-- Strictly additive distributed rate-limit counter table for cross-isolate enforcement.
-- Stores only truncated SHA-256 bucket keys (never raw IP addresses).

CREATE TABLE IF NOT EXISTS rate_limit_buckets (
  bucket_key TEXT PRIMARY KEY,
  window_start_ms INTEGER NOT NULL,
  request_count INTEGER NOT NULL CHECK (request_count >= 0),
  expires_at_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limit_buckets_expires
  ON rate_limit_buckets (expires_at_ms);
