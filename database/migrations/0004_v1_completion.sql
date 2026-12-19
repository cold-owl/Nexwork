-- 0004_v1_completion.sql
-- Additive Draftwork v1.0 completion migration for Cloudflare D1 (SQLite).
-- Safe to apply on top of 0001_initial_schema.sql, 0002_schema_parity.sql,
-- and 0003_schema_hardening.sql with zero table drops, rebuilds, or data loss.

-- 1. Account deactivation (preserves FK history for contributions & discussions)
ALTER TABLE users ADD COLUMN deactivated_at TEXT;

-- 2. Project archiving (non-destructive soft archive for project owners)
ALTER TABLE projects ADD COLUMN archived_at TEXT;

-- 3. Join request motivation & proposed skills
ALTER TABLE project_members ADD COLUMN request_message TEXT NOT NULL DEFAULT '';
ALTER TABLE project_members ADD COLUMN request_skills TEXT NOT NULL DEFAULT '';

-- 4. Link tasks to milestones for honest roadmap progress calculation
ALTER TABLE project_tasks ADD COLUMN milestone_id TEXT REFERENCES project_milestones(id) ON DELETE SET NULL;

-- 5. Contribution review decision metadata (verification_status remains authoritative)
ALTER TABLE contributions ADD COLUMN review_status TEXT NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending', 'approved', 'rejected'));
ALTER TABLE contributions ADD COLUMN review_note TEXT NOT NULL DEFAULT '';
ALTER TABLE contributions ADD COLUMN reviewed_at TEXT;

-- 6. Task comments thread table
CREATE TABLE IF NOT EXISTS task_comments (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  content TEXT NOT NULL,
  is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1)),
  created_at TEXT NOT NULL,
  FOREIGN KEY (task_id) REFERENCES project_tasks(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 7. Indexes for new foreign keys and v1.0 query paths
CREATE INDEX IF NOT EXISTS idx_task_comments_task_created ON task_comments(task_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_task_comments_user ON task_comments(user_id);
CREATE INDEX IF NOT EXISTS idx_project_tasks_milestone ON project_tasks(milestone_id);
CREATE INDEX IF NOT EXISTS idx_projects_archived ON projects(archived_at);
CREATE INDEX IF NOT EXISTS idx_users_deactivated ON users(deactivated_at);
CREATE INDEX IF NOT EXISTS idx_reports_reporter_target ON reports(reporter_id, reported_type, reported_id);

-- 8. Protect is_demo integrity on task_comments and contribution reviews
CREATE TRIGGER IF NOT EXISTS trg_task_comments_demo_no_flip
BEFORE UPDATE OF is_demo ON task_comments
WHEN OLD.is_demo != NEW.is_demo
BEGIN
  SELECT RAISE(ABORT, 'The is_demo flag cannot be modified after creation.');
END;

CREATE TRIGGER IF NOT EXISTS trg_contributions_demo_no_review_update
BEFORE UPDATE OF review_status ON contributions
WHEN OLD.is_demo = 1 AND NEW.review_status != 'pending'
BEGIN
  SELECT RAISE(ABORT, 'Demo contributions cannot be approved or rejected.');
END;
