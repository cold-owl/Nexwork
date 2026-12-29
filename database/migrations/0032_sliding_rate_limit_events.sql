-- Exact distributed sliding-window rate-limit events.
-- The previous fixed-window counter could reset early when its first request aged out,
-- admitting requests whose later timestamps were still inside the rolling window.
CREATE TABLE IF NOT EXISTS rate_limit_events (
  id TEXT PRIMARY KEY,
  bucket_key TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL,
  expires_at_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limit_events_bucket_created
  ON rate_limit_events (bucket_key, created_at_ms);

CREATE INDEX IF NOT EXISTS idx_rate_limit_events_expires
  ON rate_limit_events (expires_at_ms);
