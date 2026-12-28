-- Migration 0030: THE ACADEMY — Complete Study-Session Lifecycle,
-- Replay-Safe Heartbeat Idempotency & Authoritative Video Metadata.
-- Strictly additive/preserving migration; retains all rows from 0001-0029.

PRAGMA foreign_keys = OFF;

CREATE TABLE IF NOT EXISTS academy_lesson_sessions_v2 (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  lesson_id TEXT NOT NULL,
  started_at TEXT NOT NULL,
  last_heartbeat_at TEXT NOT NULL,
  closed_at TEXT,
  expired_at TEXT,
  accumulated_seconds INTEGER NOT NULL DEFAULT 0 CHECK (accumulated_seconds >= 0 AND accumulated_seconds <= 86400),
  video_id TEXT,
  video_watched_seconds INTEGER NOT NULL DEFAULT 0 CHECK (video_watched_seconds >= 0 AND video_watched_seconds <= 86400),
  video_duration_seconds INTEGER CHECK (video_duration_seconds IS NULL OR (video_duration_seconds >= 1 AND video_duration_seconds <= 86400)),
  video_duration_verified INTEGER NOT NULL DEFAULT 0 CHECK (video_duration_verified IN (0, 1)),
  video_metadata_source TEXT NOT NULL DEFAULT 'none' CHECK (video_metadata_source IN ('none', 'youtube_api', 'unverified')),
  last_idempotency_key TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'closed', 'expired')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

INSERT INTO academy_lesson_sessions_v2 (
  id, user_id, lesson_id, started_at, last_heartbeat_at, closed_at, expired_at,
  accumulated_seconds, video_id, video_watched_seconds, video_duration_seconds,
  video_duration_verified, video_metadata_source, last_idempotency_key, status,
  created_at, updated_at
)
SELECT
  id, user_id, lesson_id, started_at, last_heartbeat_at,
  CASE WHEN status = 'closed' THEN updated_at ELSE NULL END,
  NULL,
  accumulated_seconds,
  NULL,
  video_watched_seconds,
  NULL,
  0,
  CASE WHEN video_duration_seconds IS NOT NULL THEN 'unverified' ELSE 'none' END,
  last_idempotency_key,
  status,
  created_at,
  updated_at
FROM academy_lesson_sessions;

DROP TABLE academy_lesson_sessions;
ALTER TABLE academy_lesson_sessions_v2 RENAME TO academy_lesson_sessions;

CREATE INDEX IF NOT EXISTS idx_academy_lesson_sessions_user_lesson
  ON academy_lesson_sessions (user_id, lesson_id, status);

CREATE INDEX IF NOT EXISTS idx_academy_lesson_sessions_status_heartbeat
  ON academy_lesson_sessions (status, last_heartbeat_at);

CREATE TABLE IF NOT EXISTS academy_session_heartbeats (
  session_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  delta_seconds INTEGER NOT NULL DEFAULT 0 CHECK (delta_seconds >= 0 AND delta_seconds <= 86400),
  created_at TEXT NOT NULL,
  PRIMARY KEY (session_id, idempotency_key),
  FOREIGN KEY (session_id) REFERENCES academy_lesson_sessions (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS academy_video_metadata (
  video_id TEXT PRIMARY KEY,
  source TEXT NOT NULL CHECK (source IN ('youtube_api')),
  duration_seconds INTEGER NOT NULL CHECK (duration_seconds >= 1 AND duration_seconds <= 86400),
  title TEXT NOT NULL DEFAULT '',
  fetched_at TEXT NOT NULL
);

PRAGMA foreign_keys = ON;
