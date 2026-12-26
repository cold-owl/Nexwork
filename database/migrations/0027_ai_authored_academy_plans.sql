-- Migration 0027: AI-authored Academy plans and private answer keys.
-- Each learner has one active immutable plan version; regenerating archives the previous plan.

CREATE TABLE IF NOT EXISTS academy_generated_plans (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  status TEXT NOT NULL CHECK (status IN ('active', 'archived')),
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  target_outcome TEXT NOT NULL,
  estimated_weeks INTEGER NOT NULL CHECK (estimated_weeks BETWEEN 1 AND 104),
  plan_json TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, version)
);

CREATE INDEX IF NOT EXISTS idx_academy_plans_user_status
  ON academy_generated_plans (user_id, status, updated_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_academy_plans_one_active
  ON academy_generated_plans (user_id)
  WHERE status = 'active';
