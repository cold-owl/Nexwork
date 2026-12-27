-- Migration 0028: THE ACADEMY — Integrity, Server-Validated Study Sessions,
-- Concurrency-Safe AI Usage Reservations, Schema Versioning & Indexes.
-- Strictly additive migration preserving 0001-0027.

CREATE TABLE IF NOT EXISTS academy_lesson_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  lesson_id TEXT NOT NULL,
  started_at TEXT NOT NULL,
  last_heartbeat_at TEXT NOT NULL,
  accumulated_seconds INTEGER NOT NULL DEFAULT 0 CHECK (accumulated_seconds >= 0 AND accumulated_seconds <= 86400),
  video_watched_seconds INTEGER NOT NULL DEFAULT 0 CHECK (video_watched_seconds >= 0 AND video_watched_seconds <= 86400),
  video_duration_seconds INTEGER CHECK (video_duration_seconds IS NULL OR (video_duration_seconds >= 1 AND video_duration_seconds <= 86400)),
  last_idempotency_key TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_academy_lesson_sessions_user_lesson
  ON academy_lesson_sessions (user_id, lesson_id, status);

CREATE TABLE IF NOT EXISTS academy_ai_usage_reservations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  operation TEXT NOT NULL CHECK (operation IN ('plan_generation', 'mentor', 'forum_assist', 'assessment_review')),
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('reserved', 'succeeded', 'failed', 'expired')),
  estimated_tokens INTEGER NOT NULL DEFAULT 0 CHECK (estimated_tokens >= 0),
  actual_tokens INTEGER NOT NULL DEFAULT 0 CHECK (actual_tokens >= 0),
  error_code TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  finalized_at TEXT,
  FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_academy_ai_usage_user_op_created
  ON academy_ai_usage_reservations (user_id, operation, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_academy_ai_usage_status_expires
  ON academy_ai_usage_reservations (status, expires_at);

ALTER TABLE academy_generated_plans ADD COLUMN schema_version INTEGER NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS idx_academy_plans_user_version
  ON academy_generated_plans (user_id, version DESC);

CREATE INDEX IF NOT EXISTS idx_academy_submissions_user_created
  ON academy_submissions (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_academy_forum_reports_post
  ON academy_forum_reports (post_id);
