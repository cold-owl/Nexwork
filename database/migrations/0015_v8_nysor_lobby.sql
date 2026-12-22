-- Draftwork v8 — Additive D1 Migration 0015
-- Nysor Development: Ranked Contributor Lobby, Specializations, Quest Hierarchy,
-- domain-scoped reviews, transparent rank-based discussion rooms, and immutable NP ledger.
-- Strictly separate from Gaming Points (GP), credit_ledger_entries, and Professional Reputation.
-- Strictly additive: ZERO DROP TABLE, ZERO DROP COLUMN, ZERO TRUNCATE.
-- Do NOT apply automatically to production D1.

CREATE TABLE IF NOT EXISTS nysor_contributor_ranks (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  appointed_rank TEXT CHECK (appointed_rank IN ('principal', 'steward')),
  appointed_by_user_id TEXT REFERENCES users(id),
  appointment_note TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS nysor_quests (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  parent_quest_id TEXT REFERENCES nysor_quests(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  specialization TEXT NOT NULL CHECK (specialization IN ('graphs', 'dissolvers', 'parallel', 'runtime', 'packaging', 'docs_qa')),
  difficulty TEXT NOT NULL CHECK (difficulty IN ('beginner', 'intermediate', 'advanced')),
  target_min_rank TEXT NOT NULL CHECK (target_min_rank IN ('recruit', 'initiate', 'engineer', 'specialist', 'architect', 'principal', 'steward')),
  target_max_rank TEXT NOT NULL CHECK (target_max_rank IN ('recruit', 'initiate', 'engineer', 'specialist', 'architect', 'principal', 'steward')),
  review_tier TEXT NOT NULL DEFAULT 'domain_specialist' CHECK (review_tier IN ('peer_and_mod', 'domain_specialist', 'maintainer')),
  objective TEXT NOT NULL,
  context TEXT NOT NULL,
  expected_outcome TEXT NOT NULL,
  acceptance_criteria_json TEXT NOT NULL DEFAULT '[]',
  dependencies_json TEXT NOT NULL DEFAULT '[]',
  subtasks_json TEXT NOT NULL DEFAULT '[]',
  verification_requirements TEXT NOT NULL,
  doc_url TEXT,
  reward_points INTEGER NOT NULL CHECK (reward_points BETWEEN 20 AND 320),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  is_sample INTEGER NOT NULL DEFAULT 0,
  created_by_user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_nysor_quests_parent ON nysor_quests(parent_quest_id);
CREATE INDEX IF NOT EXISTS idx_nysor_quests_spec_diff ON nysor_quests(specialization, difficulty, status);

CREATE TABLE IF NOT EXISTS nysor_quest_submissions (
  id TEXT PRIMARY KEY,
  quest_id TEXT NOT NULL REFERENCES nysor_quests(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  summary TEXT NOT NULL,
  evidence_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'accepted', 'changes_requested', 'rejected')),
  reviewer_user_id TEXT REFERENCES users(id),
  review_note TEXT NOT NULL DEFAULT '',
  reviewed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_nysor_submissions_quest ON nysor_quest_submissions(quest_id, status);

-- Dedicated append-only Nysor Progression ledger (strictly separate from GP, Credits, and reputation)
CREATE TABLE IF NOT EXISTS nysor_progression_ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  delta INTEGER NOT NULL CHECK (delta > 0),
  specialization TEXT NOT NULL CHECK (specialization IN ('graphs', 'dissolvers', 'parallel', 'runtime', 'packaging', 'docs_qa')),
  difficulty TEXT NOT NULL CHECK (difficulty IN ('beginner', 'intermediate', 'advanced')),
  quest_id TEXT NOT NULL REFERENCES nysor_quests(id),
  submission_id TEXT NOT NULL REFERENCES nysor_quest_submissions(id),
  reason TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_nysor_prog_user_spec ON nysor_progression_ledger(user_id, specialization);

CREATE TRIGGER IF NOT EXISTS trg_nysor_prog_no_update
BEFORE UPDATE ON nysor_progression_ledger
BEGIN
  SELECT RAISE(ABORT, 'nysor_progression_ledger is append-only.');
END;

CREATE TRIGGER IF NOT EXISTS trg_nysor_prog_no_delete
BEFORE DELETE ON nysor_progression_ledger
BEGIN
  SELECT RAISE(ABORT, 'nysor_progression_ledger is append-only.');
END;

CREATE TABLE IF NOT EXISTS nysor_discussion_posts (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL CHECK (room_id IN ('welcome-hearth', 'field-engineering', 'subsystem-craft', 'architecture-council', 'steward-notes')),
  author_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  author_rank_snapshot TEXT NOT NULL,
  specialization TEXT CHECK (specialization IN ('graphs', 'dissolvers', 'parallel', 'runtime', 'packaging', 'docs_qa')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  is_sample INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_nysor_posts_room ON nysor_discussion_posts(room_id, created_at);
