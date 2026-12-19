-- 0003_schema_hardening.sql
-- Additive hardening migration for Draftwork Cloudflare D1 (SQLite).
-- Safe to apply on top of 0001_initial_schema.sql and 0002_schema_parity.sql
-- with zero table drops, rebuilds, or destructive alterations.

-- 1. Missing foreign-key indexes (prevents full-table scans on joins and ON DELETE cascades)
CREATE INDEX IF NOT EXISTS idx_project_tasks_creator ON project_tasks(creator_id);
CREATE INDEX IF NOT EXISTS idx_project_discussions_user ON project_discussions(user_id);
CREATE INDEX IF NOT EXISTS idx_discussion_comments_user ON discussion_comments(user_id);
CREATE INDEX IF NOT EXISTS idx_community_posts_user ON community_posts(user_id);
CREATE INDEX IF NOT EXISTS idx_community_posts_project ON community_posts(project_id);
CREATE INDEX IF NOT EXISTS idx_community_post_comments_user ON community_post_comments(user_id);
CREATE INDEX IF NOT EXISTS idx_contributions_reviewer ON contributions(reviewed_by_user_id);
CREATE INDEX IF NOT EXISTS idx_bookmarks_project ON bookmarks(project_id);
CREATE INDEX IF NOT EXISTS idx_project_activity_actor ON project_activity(actor_id);
CREATE INDEX IF NOT EXISTS idx_reports_reporter ON reports(reporter_id);

-- 2. Composite query/sort indexes matching Worker read paths
CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON notifications(user_id, read_at);
CREATE INDEX IF NOT EXISTS idx_projects_public_category_activity ON projects(is_draft, visibility, category, last_activity_at DESC);
CREATE INDEX IF NOT EXISTS idx_contributions_project_created ON contributions(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_contributions_user_created ON contributions(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_project_tasks_project_updated ON project_tasks(project_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_project_tasks_assignee_updated ON project_tasks(assigned_user_id, updated_at DESC);

-- 3. Prevent demo contributions (or contributions by demo accounts) from being inserted as verified
CREATE TRIGGER IF NOT EXISTS trg_contributions_demo_no_real_verify_insert
BEFORE INSERT ON contributions
WHEN (
  NEW.is_demo = 1
  OR EXISTS (SELECT 1 FROM users WHERE id = NEW.user_id AND is_demo = 1)
)
AND NEW.verification_status IN ('automatically_verified', 'maintainer_approved')
BEGIN
  SELECT RAISE(ABORT, 'Demo contributions cannot receive real verification status.');
END;

-- 4. Complete is_demo immutability across all remaining tables carrying is_demo
CREATE TRIGGER IF NOT EXISTS trg_community_posts_demo_no_flip
BEFORE UPDATE OF is_demo ON community_posts
WHEN OLD.is_demo != NEW.is_demo
BEGIN
  SELECT RAISE(ABORT, 'The is_demo flag cannot be modified after creation.');
END;

CREATE TRIGGER IF NOT EXISTS trg_project_skills_demo_no_flip
BEFORE UPDATE OF is_demo ON project_skills
WHEN OLD.is_demo != NEW.is_demo
BEGIN
  SELECT RAISE(ABORT, 'The is_demo flag cannot be modified after creation.');
END;

CREATE TRIGGER IF NOT EXISTS trg_project_members_demo_no_flip
BEFORE UPDATE OF is_demo ON project_members
WHEN OLD.is_demo != NEW.is_demo
BEGIN
  SELECT RAISE(ABORT, 'The is_demo flag cannot be modified after creation.');
END;

CREATE TRIGGER IF NOT EXISTS trg_project_tasks_demo_no_flip
BEFORE UPDATE OF is_demo ON project_tasks
WHEN OLD.is_demo != NEW.is_demo
BEGIN
  SELECT RAISE(ABORT, 'The is_demo flag cannot be modified after creation.');
END;

CREATE TRIGGER IF NOT EXISTS trg_project_milestones_demo_no_flip
BEFORE UPDATE OF is_demo ON project_milestones
WHEN OLD.is_demo != NEW.is_demo
BEGIN
  SELECT RAISE(ABORT, 'The is_demo flag cannot be modified after creation.');
END;

CREATE TRIGGER IF NOT EXISTS trg_project_discussions_demo_no_flip
BEFORE UPDATE OF is_demo ON project_discussions
WHEN OLD.is_demo != NEW.is_demo
BEGIN
  SELECT RAISE(ABORT, 'The is_demo flag cannot be modified after creation.');
END;

CREATE TRIGGER IF NOT EXISTS trg_discussion_comments_demo_no_flip
BEFORE UPDATE OF is_demo ON discussion_comments
WHEN OLD.is_demo != NEW.is_demo
BEGIN
  SELECT RAISE(ABORT, 'The is_demo flag cannot be modified after creation.');
END;

CREATE TRIGGER IF NOT EXISTS trg_project_activity_demo_no_flip
BEFORE UPDATE OF is_demo ON project_activity
WHEN OLD.is_demo != NEW.is_demo
BEGIN
  SELECT RAISE(ABORT, 'The is_demo flag cannot be modified after creation.');
END;

CREATE TRIGGER IF NOT EXISTS trg_community_post_reactions_demo_no_flip
BEFORE UPDATE OF is_demo ON community_post_reactions
WHEN OLD.is_demo != NEW.is_demo
BEGIN
  SELECT RAISE(ABORT, 'The is_demo flag cannot be modified after creation.');
END;

CREATE TRIGGER IF NOT EXISTS trg_community_post_comments_demo_no_flip
BEFORE UPDATE OF is_demo ON community_post_comments
WHEN OLD.is_demo != NEW.is_demo
BEGIN
  SELECT RAISE(ABORT, 'The is_demo flag cannot be modified after creation.');
END;
