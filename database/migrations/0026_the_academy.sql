-- Migration 0026: THE ACADEMY — Persistent Learning Profiles, Progress,
-- Concept Mastery, Submissions, AI Mentor Conversations & Discussion Forum.
-- Strictly additive migration preserving all existing Draftwork tables.

CREATE TABLE IF NOT EXISTS academy_learner_profiles (
  user_id TEXT PRIMARY KEY,
  experience_level TEXT NOT NULL CHECK (experience_level IN ('beginner', 'intermediate', 'advanced')),
  known_languages_json TEXT NOT NULL DEFAULT '[]',
  target_languages_json TEXT NOT NULL DEFAULT '[]',
  goal_id TEXT NOT NULL DEFAULT 'python-zero',
  custom_goal TEXT NOT NULL DEFAULT '',
  pace TEXT NOT NULL DEFAULT 'steady' CHECK (pace IN ('relaxed', 'steady', 'intensive')),
  daily_minutes INTEGER NOT NULL DEFAULT 45 CHECK (daily_minutes >= 10 AND daily_minutes <= 480),
  explanation_style TEXT NOT NULL DEFAULT 'step_by_step' CHECK (explanation_style IN ('step_by_step', 'visual_analogies', 'concise_technical', 'code_first')),
  weak_areas_json TEXT NOT NULL DEFAULT '[]',
  strengths_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS academy_lesson_progress (
  user_id TEXT NOT NULL,
  lesson_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('not_started', 'in_progress', 'completed')),
  completed_at TEXT,
  time_spent_seconds INTEGER NOT NULL DEFAULT 0 CHECK (time_spent_seconds >= 0),
  video_completed INTEGER NOT NULL DEFAULT 0 CHECK (video_completed IN (0, 1)),
  last_score INTEGER CHECK (last_score IS NULL OR (last_score >= 0 AND last_score <= 100)),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, lesson_id)
);

CREATE INDEX IF NOT EXISTS idx_academy_progress_user_status
  ON academy_lesson_progress (user_id, status);

CREATE TABLE IF NOT EXISTS academy_concept_mastery (
  user_id TEXT NOT NULL,
  concept TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  passes INTEGER NOT NULL DEFAULT 0 CHECK (passes >= 0),
  mastery_score INTEGER NOT NULL DEFAULT 0 CHECK (mastery_score >= 0 AND mastery_score <= 100),
  last_practiced_at TEXT NOT NULL,
  needs_revision INTEGER NOT NULL DEFAULT 0 CHECK (needs_revision IN (0, 1)),
  PRIMARY KEY (user_id, concept)
);

CREATE INDEX IF NOT EXISTS idx_academy_mastery_user_revision
  ON academy_concept_mastery (user_id, needs_revision, mastery_score);

CREATE TABLE IF NOT EXISTS academy_submissions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  lesson_id TEXT NOT NULL,
  exercise_id TEXT NOT NULL,
  code_or_answer TEXT NOT NULL,
  passed INTEGER NOT NULL CHECK (passed IN (0, 1)),
  score INTEGER NOT NULL CHECK (score >= 0 AND score <= 100),
  hints_used INTEGER NOT NULL DEFAULT 0 CHECK (hints_used >= 0),
  feedback TEXT NOT NULL,
  evaluated_by TEXT NOT NULL CHECK (evaluated_by IN ('test_runner', 'ai_mentor', 'local_rubric')),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_academy_submissions_user_lesson
  ON academy_submissions (user_id, lesson_id, created_at DESC);

CREATE TABLE IF NOT EXISTS academy_mentor_messages (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  lesson_id TEXT,
  provider TEXT NOT NULL,
  is_live_ai INTEGER NOT NULL DEFAULT 0 CHECK (is_live_ai IN (0, 1)),
  tokens_estimated INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_academy_mentor_user_created
  ON academy_mentor_messages (user_id, created_at ASC);

CREATE TABLE IF NOT EXISTS academy_forum_posts (
  id TEXT PRIMARY KEY,
  author_user_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  author_username TEXT NOT NULL,
  is_ai INTEGER NOT NULL DEFAULT 0 CHECK (is_ai IN (0, 1)),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  tags_json TEXT NOT NULL DEFAULT '[]',
  lesson_id TEXT,
  accepted_reply_id TEXT,
  reports_count INTEGER NOT NULL DEFAULT 0 CHECK (reports_count >= 0),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS academy_forum_replies (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL,
  author_user_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  is_ai INTEGER NOT NULL DEFAULT 0 CHECK (is_ai IN (0, 1)),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (post_id) REFERENCES academy_forum_posts (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_academy_forum_replies_post
  ON academy_forum_replies (post_id, created_at ASC);

CREATE TABLE IF NOT EXISTS academy_forum_reports (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL,
  reporter_user_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (post_id) REFERENCES academy_forum_posts (id) ON DELETE CASCADE
);
