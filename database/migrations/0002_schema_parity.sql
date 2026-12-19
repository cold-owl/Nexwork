-- 0002_schema_parity.sql
-- Additive schema parity migration for Draftwork Cloudflare D1 (SQLite).
-- Safe to apply on top of 0001_initial_schema.sql with zero table drops or rebuilds.

-- 1. Missing tables required for full API parity
CREATE TABLE IF NOT EXISTS project_activity (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  summary TEXT NOT NULL,
  is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1)),
  created_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_project_activity_project_created ON project_activity(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS community_post_reactions (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1)),
  created_at TEXT NOT NULL,
  UNIQUE (post_id, user_id),
  FOREIGN KEY (post_id) REFERENCES community_posts(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_community_post_reactions_post ON community_post_reactions(post_id);
CREATE INDEX IF NOT EXISTS idx_community_post_reactions_user ON community_post_reactions(user_id);

CREATE TABLE IF NOT EXISTS community_post_comments (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  content TEXT NOT NULL,
  is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1)),
  created_at TEXT NOT NULL,
  FOREIGN KEY (post_id) REFERENCES community_posts(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_community_post_comments_post_created ON community_post_comments(post_id, created_at ASC);

-- Prepared for transactional email password recovery once RESEND_API_KEY is configured
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user ON password_reset_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_expires ON password_reset_tokens(expires_at);

-- 2. Consistent is_demo flags across all dependent tables (users and projects already have is_demo)
ALTER TABLE community_posts ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1));
ALTER TABLE contributions ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1));
ALTER TABLE project_skills ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1));
ALTER TABLE project_members ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1));
ALTER TABLE project_tasks ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1));
ALTER TABLE project_milestones ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1));
ALTER TABLE project_discussions ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1));
ALTER TABLE discussion_comments ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1));

-- Optional session recency column for auditing/cleanup
ALTER TABLE sessions ADD COLUMN last_seen_at TEXT;

-- 3. Composite indexes matching Worker query patterns
CREATE INDEX IF NOT EXISTS idx_projects_public_activity ON projects(is_draft, visibility, last_activity_at DESC);
CREATE INDEX IF NOT EXISTS idx_project_members_project_status ON project_members(project_id, membership_status);
CREATE INDEX IF NOT EXISTS idx_project_members_user_status ON project_members(user_id, membership_status);
CREATE INDEX IF NOT EXISTS idx_project_tasks_project_status ON project_tasks(project_id, status);
CREATE INDEX IF NOT EXISTS idx_contributions_demo ON contributions(is_demo);
CREATE INDEX IF NOT EXISTS idx_community_posts_demo ON community_posts(is_demo);
CREATE INDEX IF NOT EXISTS idx_project_discussions_project_updated ON project_discussions(project_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_discussion_comments_discussion_created ON discussion_comments(discussion_id, created_at ASC);

-- 4. Database-level integrity triggers (avoiding destructive table rebuilds)
-- Prevent self-approval of contributions
CREATE TRIGGER IF NOT EXISTS trg_contributions_no_self_approve_insert
BEFORE INSERT ON contributions
WHEN NEW.reviewed_by_user_id IS NOT NULL AND NEW.reviewed_by_user_id = NEW.user_id
BEGIN
  SELECT RAISE(ABORT, 'Self-approval of contributions is not permitted.');
END;

CREATE TRIGGER IF NOT EXISTS trg_contributions_no_self_approve_update
BEFORE UPDATE ON contributions
WHEN NEW.reviewed_by_user_id IS NOT NULL AND NEW.reviewed_by_user_id = NEW.user_id
BEGIN
  SELECT RAISE(ABORT, 'Self-approval of contributions is not permitted.');
END;

-- Prevent flipping is_demo after row creation
CREATE TRIGGER IF NOT EXISTS trg_users_demo_no_flip
BEFORE UPDATE OF is_demo ON users
WHEN OLD.is_demo != NEW.is_demo
BEGIN
  SELECT RAISE(ABORT, 'The is_demo flag cannot be modified after creation.');
END;

CREATE TRIGGER IF NOT EXISTS trg_projects_demo_no_flip
BEFORE UPDATE OF is_demo ON projects
WHEN OLD.is_demo != NEW.is_demo
BEGIN
  SELECT RAISE(ABORT, 'The is_demo flag cannot be modified after creation.');
END;

CREATE TRIGGER IF NOT EXISTS trg_contributions_demo_no_flip
BEFORE UPDATE OF is_demo ON contributions
WHEN OLD.is_demo != NEW.is_demo
BEGIN
  SELECT RAISE(ABORT, 'The is_demo flag cannot be modified after creation.');
END;

-- Prevent demo accounts from receiving verified email status
CREATE TRIGGER IF NOT EXISTS trg_users_demo_no_email_verify_insert
BEFORE INSERT ON users
WHEN NEW.is_demo = 1 AND NEW.email_verified_at IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'Demo accounts cannot be marked email-verified.');
END;

CREATE TRIGGER IF NOT EXISTS trg_users_demo_no_email_verify_update
BEFORE UPDATE OF email_verified_at ON users
WHEN NEW.is_demo = 1 AND NEW.email_verified_at IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'Demo accounts cannot be marked email-verified.');
END;

-- Prevent demo contributions (or contributions by demo accounts) from being verified via UPDATE
CREATE TRIGGER IF NOT EXISTS trg_contributions_demo_no_real_verify_update
BEFORE UPDATE ON contributions
WHEN (
  OLD.is_demo = 1
  OR NEW.is_demo = 1
  OR EXISTS (SELECT 1 FROM users WHERE id = NEW.user_id AND is_demo = 1)
)
AND NEW.verification_status IN ('automatically_verified', 'maintainer_approved')
BEGIN
  SELECT RAISE(ABORT, 'Demo contributions cannot receive real verification status.');
END;

-- Prevent demo accounts from having password-based login enabled
CREATE TRIGGER IF NOT EXISTS trg_users_demo_no_password_insert
BEFORE INSERT ON users
WHEN NEW.is_demo = 1 AND NEW.password_hash IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'Demo accounts cannot store login credentials.');
END;

CREATE TRIGGER IF NOT EXISTS trg_users_demo_no_password_update
BEFORE UPDATE OF password_hash ON users
WHEN NEW.is_demo = 1 AND NEW.password_hash IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'Demo accounts cannot store login credentials.');
END;
