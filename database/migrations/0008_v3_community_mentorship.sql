-- 0008_v3_community_mentorship.sql
-- Draftwork 3.0 Additive Migration — Workstreams 1 (Community 2.0) & 2 (Mentorship & Learning).
-- Compatible with Cloudflare D1 (SQLite). Safe to apply after 0001–0007.

PRAGMA foreign_keys = ON;

-- Workstream 1: Community 2.0
CREATE TABLE IF NOT EXISTS community_post_revisions (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL,
  editor_id TEXT,
  version_number INTEGER NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  category TEXT NOT NULL,
  edit_summary TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  UNIQUE (post_id, version_number),
  FOREIGN KEY (post_id) REFERENCES community_posts(id) ON DELETE CASCADE,
  FOREIGN KEY (editor_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_community_revisions_post ON community_post_revisions(post_id, version_number DESC);

CREATE TABLE IF NOT EXISTS community_bookmarks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  post_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, post_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (post_id) REFERENCES community_posts(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_community_bookmarks_user ON community_bookmarks(user_id);

CREATE TABLE IF NOT EXISTS community_topic_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  topic_slug TEXT NOT NULL COLLATE NOCASE,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, topic_slug),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_topic_subs_user ON community_topic_subscriptions(user_id);

CREATE TABLE IF NOT EXISTS community_accepted_answers (
  post_id TEXT PRIMARY KEY,
  comment_id TEXT NOT NULL,
  accepted_by_user_id TEXT,
  accepted_at TEXT NOT NULL,
  FOREIGN KEY (post_id) REFERENCES community_posts(id) ON DELETE CASCADE,
  FOREIGN KEY (accepted_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS community_post_tags (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL,
  tag TEXT NOT NULL COLLATE NOCASE,
  UNIQUE (post_id, tag),
  FOREIGN KEY (post_id) REFERENCES community_posts(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_community_post_tags_tag ON community_post_tags(tag);

-- Workstream 2: Mentorship & Learning Ecosystem
CREATE TABLE IF NOT EXISTS mentorship_profiles (
  user_id TEXT PRIMARY KEY,
  role_mode TEXT NOT NULL DEFAULT 'learner' CHECK (role_mode IN ('mentor', 'learner', 'both')),
  declared_expertise_json TEXT NOT NULL DEFAULT '[]',
  learning_goals TEXT NOT NULL DEFAULT '',
  availability_status TEXT NOT NULL DEFAULT 'open' CHECK (availability_status IN ('open', 'limited', 'paused')),
  preferred_cadence TEXT NOT NULL DEFAULT 'biweekly',
  max_mentees INTEGER NOT NULL DEFAULT 2 CHECK (max_mentees >= 0 AND max_mentees <= 20),
  allow_contact_requests INTEGER NOT NULL DEFAULT 1 CHECK (allow_contact_requests IN (0, 1)),
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS mentorship_requests (
  id TEXT PRIMARY KEY,
  mentor_id TEXT NOT NULL,
  learner_id TEXT NOT NULL,
  topic TEXT NOT NULL,
  goals_summary TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'completed', 'withdrawn')),
  created_at TEXT NOT NULL,
  responded_at TEXT,
  CHECK (mentor_id != learner_id),
  FOREIGN KEY (mentor_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (learner_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_mentorship_requests_mentor ON mentorship_requests(mentor_id, status);
CREATE INDEX IF NOT EXISTS idx_mentorship_requests_learner ON mentorship_requests(learner_id, status);

CREATE TABLE IF NOT EXISTS mentorship_goals (
  id TEXT PRIMARY KEY,
  mentorship_id TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'in_progress', 'completed')),
  due_date TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (mentorship_id) REFERENCES mentorship_requests(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS mentorship_sessions (
  id TEXT PRIMARY KEY,
  mentorship_id TEXT NOT NULL,
  scheduled_at TEXT,
  summary TEXT NOT NULL,
  feedback TEXT NOT NULL DEFAULT '',
  recorded_by_user_id TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (mentorship_id) REFERENCES mentorship_requests(id) ON DELETE CASCADE,
  FOREIGN KEY (recorded_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS learning_plans (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  focus_area TEXT NOT NULL,
  project_id TEXT,
  milestones_json TEXT NOT NULL DEFAULT '[]',
  progress_percent INTEGER NOT NULL DEFAULT 0 CHECK (progress_percent >= 0 AND progress_percent <= 100),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_learning_plans_user ON learning_plans(user_id);

CREATE TABLE IF NOT EXISTS learning_resources (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  topic TEXT NOT NULL,
  resource_type TEXT NOT NULL CHECK (resource_type IN ('tutorial', 'article', 'video', 'docs', 'project_path')),
  url TEXT NOT NULL,
  difficulty TEXT NOT NULL DEFAULT 'beginner' CHECK (difficulty IN ('beginner', 'intermediate', 'advanced')),
  summary TEXT NOT NULL DEFAULT '',
  submitted_by_user_id TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (submitted_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_learning_resources_topic ON learning_resources(topic);
