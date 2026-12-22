-- Draftwork v9 — Additive D1 Migration 0016
-- Nysor Engineering Sync: repository grounding (issue refs, source paths, CMake test targets),
-- quest participation/claims, revision links, GitHub evidence verification snapshots,
-- discussion thread replies & quest links, and append-only Nysor lobby audit trail.
-- Strictly additive: ZERO DROP TABLE, ZERO DROP COLUMN, ZERO TRUNCATE.
-- Do NOT apply automatically to production D1.

ALTER TABLE nysor_quests ADD COLUMN github_issue_number INTEGER;
ALTER TABLE nysor_quests ADD COLUMN repo_paths_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE nysor_quests ADD COLUMN cmake_test_target TEXT;
ALTER TABLE nysor_quests ADD COLUMN closed_at TEXT;

ALTER TABLE nysor_quest_submissions ADD COLUMN revision_of_submission_id TEXT REFERENCES nysor_quest_submissions(id);
ALTER TABLE nysor_quest_submissions ADD COLUMN github_verification_json TEXT;

ALTER TABLE nysor_discussion_posts ADD COLUMN linked_quest_id TEXT REFERENCES nysor_quests(id) ON DELETE SET NULL;
ALTER TABLE nysor_discussion_posts ADD COLUMN post_kind TEXT NOT NULL DEFAULT 'discussion' CHECK (post_kind IN ('discussion', 'help_request', 'rfc', 'experiment', 'mentorship'));

CREATE TABLE IF NOT EXISTS nysor_quest_claims (
  quest_id TEXT NOT NULL REFERENCES nysor_quests(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  note TEXT NOT NULL DEFAULT '',
  claimed_at TEXT NOT NULL,
  PRIMARY KEY (quest_id, user_id)
);

CREATE TABLE IF NOT EXISTS nysor_discussion_replies (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES nysor_discussion_posts(id) ON DELETE CASCADE,
  author_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  author_rank_snapshot TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_nysor_replies_post ON nysor_discussion_replies(post_id, created_at);

CREATE TABLE IF NOT EXISTS nysor_lobby_audit_events (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT REFERENCES users(id),
  actor_label TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_nysor_audit_target ON nysor_lobby_audit_events(target_type, target_id, created_at);

CREATE TRIGGER IF NOT EXISTS trg_nysor_audit_no_update
BEFORE UPDATE ON nysor_lobby_audit_events
BEGIN
  SELECT RAISE(ABORT, 'nysor_lobby_audit_events is append-only.');
END;

CREATE TRIGGER IF NOT EXISTS trg_nysor_audit_no_delete
BEFORE DELETE ON nysor_lobby_audit_events
BEGIN
  SELECT RAISE(ABORT, 'nysor_lobby_audit_events is append-only.');
END;
