-- 0005_phase2_collaboration.sql
-- Additive Draftwork 2.0 Phase 2 migration: Collaboration Infrastructure.
-- Compatible with Cloudflare D1 (SQLite). Safe to apply after 0001–0004 with zero drops or rebuilds.

PRAGMA foreign_keys = ON;

-- 1. Project invitations (supports expiring hashed invite tokens, duplicate prevention, withdrawal)
CREATE TABLE IF NOT EXISTS project_invitations (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  inviter_id TEXT NOT NULL,
  invitee_user_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'contributor' CHECK (role IN ('maintainer', 'reviewer', 'contributor', 'designer', 'researcher', 'viewer')),
  message TEXT NOT NULL DEFAULT '',
  token_hash TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'withdrawn', 'expired')),
  expires_at TEXT NOT NULL,
  responded_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  FOREIGN KEY (inviter_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (invitee_user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_project_invitations_project ON project_invitations(project_id, status);
CREATE INDEX IF NOT EXISTS idx_project_invitations_invitee ON project_invitations(invitee_user_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_project_invitations_active_unique
  ON project_invitations(project_id, invitee_user_id)
  WHERE status = 'pending';

-- 2. Task dependencies (same-project enforcement verified at API layer + trigger; no self-edge)
CREATE TABLE IF NOT EXISTS task_dependencies (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  depends_on_task_id TEXT NOT NULL,
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  CHECK (task_id != depends_on_task_id),
  UNIQUE (task_id, depends_on_task_id),
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  FOREIGN KEY (task_id) REFERENCES project_tasks(id) ON DELETE CASCADE,
  FOREIGN KEY (depends_on_task_id) REFERENCES project_tasks(id) ON DELETE CASCADE,
  FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_task_dependencies_project ON task_dependencies(project_id);
CREATE INDEX IF NOT EXISTS idx_task_dependencies_task ON task_dependencies(task_id);
CREATE INDEX IF NOT EXISTS idx_task_dependencies_blocker ON task_dependencies(depends_on_task_id);

CREATE TRIGGER IF NOT EXISTS trg_task_dependencies_same_project
BEFORE INSERT ON task_dependencies
WHEN (SELECT project_id FROM project_tasks WHERE id = NEW.task_id) != NEW.project_id
  OR (SELECT project_id FROM project_tasks WHERE id = NEW.depends_on_task_id) != NEW.project_id
BEGIN
  SELECT RAISE(ABORT, 'Cross-project task dependencies are not allowed.');
END;

-- 3. Task watchers
CREATE TABLE IF NOT EXISTS task_watchers (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (task_id, user_id),
  FOREIGN KEY (task_id) REFERENCES project_tasks(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_task_watchers_user ON task_watchers(user_id);

-- 4. Task assignment history
CREATE TABLE IF NOT EXISTS task_assignment_history (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  previous_assignee_id TEXT,
  new_assignee_id TEXT,
  changed_by_user_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  FOREIGN KEY (task_id) REFERENCES project_tasks(id) ON DELETE CASCADE,
  FOREIGN KEY (previous_assignee_id) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (new_assignee_id) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (changed_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_task_assignment_history_task ON task_assignment_history(task_id, created_at DESC);

-- 5. Discussion reactions
CREATE TABLE IF NOT EXISTS discussion_reactions (
  id TEXT PRIMARY KEY,
  discussion_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  reaction TEXT NOT NULL CHECK (reaction IN ('helpful', 'agree', 'rocket', 'eyes')),
  created_at TEXT NOT NULL,
  UNIQUE (discussion_id, user_id, reaction),
  FOREIGN KEY (discussion_id) REFERENCES project_discussions(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_discussion_reactions_discussion ON discussion_reactions(discussion_id);

-- 6. Contributor onboarding checklists
CREATE TABLE IF NOT EXISTS onboarding_items (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_required INTEGER NOT NULL DEFAULT 1 CHECK (is_required IN (0, 1)),
  created_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_onboarding_items_project ON onboarding_items(project_id, sort_order ASC);

CREATE TABLE IF NOT EXISTS onboarding_progress (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  completed_at TEXT NOT NULL,
  UNIQUE (item_id, user_id),
  FOREIGN KEY (item_id) REFERENCES onboarding_items(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_onboarding_progress_user ON onboarding_progress(user_id);

-- 7. Contribution review history (reviewer assignment, changes requested, approval trail)
CREATE TABLE IF NOT EXISTS contribution_review_history (
  id TEXT PRIMARY KEY,
  contribution_id TEXT NOT NULL,
  reviewer_id TEXT,
  action TEXT NOT NULL CHECK (action IN ('assigned', 'changes_requested', 'approved', 'rejected', 'commented')),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  FOREIGN KEY (contribution_id) REFERENCES contributions(id) ON DELETE CASCADE,
  FOREIGN KEY (reviewer_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_contribution_review_history_contrib
  ON contribution_review_history(contribution_id, created_at DESC);
