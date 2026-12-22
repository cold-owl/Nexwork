-- Draftwork v7 — Additive D1 Migration 0014
-- Draftwork Gaming Hub: missions, Nysor contribution challenges, collaborative teams,
-- reviewed submissions, and immutable Gaming Points ledger.
-- Strictly separate from credit_ledger_entries, developer reputation, and real-money payouts.
-- Strictly additive: ZERO DROP TABLE, ZERO DROP COLUMN, ZERO destructive mutations.
-- Do NOT apply automatically to production D1.

CREATE TABLE IF NOT EXISTS gaming_missions (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  track TEXT NOT NULL CHECK (track IN ('engineering', 'nysor', 'team', 'community', 'seasonal')),
  difficulty TEXT NOT NULL CHECK (difficulty IN ('starter', 'intermediate', 'advanced', 'research')),
  summary TEXT NOT NULL,
  description TEXT NOT NULL,
  deliverables_json TEXT NOT NULL DEFAULT '[]',
  points_reward INTEGER NOT NULL CHECK (points_reward BETWEEN 10 AND 500),
  season_id TEXT NOT NULL,
  is_team_mission INTEGER NOT NULL DEFAULT 0,
  max_team_size INTEGER NOT NULL DEFAULT 1 CHECK (max_team_size BETWEEN 1 AND 12),
  external_repo_url TEXT,
  external_issue_ref TEXT,
  nysor_component TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  is_sample INTEGER NOT NULL DEFAULT 0,
  created_by_user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gaming_missions_track ON gaming_missions(track, status);

CREATE TABLE IF NOT EXISTS gaming_mission_teams (
  id TEXT PRIMARY KEY,
  mission_id TEXT NOT NULL REFERENCES gaming_missions(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  goal_note TEXT NOT NULL DEFAULT '',
  created_by_user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  UNIQUE (mission_id, name)
);

CREATE TABLE IF NOT EXISTS gaming_mission_team_members (
  team_id TEXT NOT NULL REFERENCES gaming_mission_teams(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  responsibility TEXT NOT NULL DEFAULT 'Contributor',
  joined_at TEXT NOT NULL,
  PRIMARY KEY (team_id, user_id)
);

CREATE TABLE IF NOT EXISTS gaming_submissions (
  id TEXT PRIMARY KEY,
  mission_id TEXT NOT NULL REFERENCES gaming_missions(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  team_id TEXT REFERENCES gaming_mission_teams(id) ON DELETE SET NULL,
  summary TEXT NOT NULL,
  evidence_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'accepted', 'changes_requested', 'rejected')),
  reviewer_user_id TEXT REFERENCES users(id),
  review_note TEXT NOT NULL DEFAULT '',
  reviewed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gaming_submissions_mission ON gaming_submissions(mission_id, status);

-- Dedicated Gaming Points ledger (strictly separate from credit_ledger_entries & reputation)
CREATE TABLE IF NOT EXISTS gaming_points_ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  delta INTEGER NOT NULL CHECK (delta > 0),
  track TEXT NOT NULL CHECK (track IN ('engineering', 'nysor', 'team', 'community', 'seasonal')),
  season_id TEXT NOT NULL,
  mission_id TEXT NOT NULL REFERENCES gaming_missions(id),
  submission_id TEXT NOT NULL REFERENCES gaming_submissions(id),
  reason TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gaming_points_user_season ON gaming_points_ledger(user_id, season_id);

CREATE TRIGGER IF NOT EXISTS trg_gaming_points_no_update
BEFORE UPDATE ON gaming_points_ledger
BEGIN
  SELECT RAISE(ABORT, 'gaming_points_ledger is append-only.');
END;

CREATE TRIGGER IF NOT EXISTS trg_gaming_points_no_delete
BEFORE DELETE ON gaming_points_ledger
BEGIN
  SELECT RAISE(ABORT, 'gaming_points_ledger is append-only.');
END;
