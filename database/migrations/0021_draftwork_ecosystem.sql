-- 0021_draftwork_ecosystem.sql
-- Draftwork Complete Community, Challenge, Collaboration, Guild & Reputation Ecosystem.
-- Strictly additive migration. Does NOT modify, drop, or truncate any tables from 0001-0020.
--
-- Reuses existing tables without duplication:
--   users, sessions, projects, project_members, project_tasks, project_milestones,
--   project_discussions, contributions, notifications, organizations, opportunities,
--   opportunity_applications, talent_discovery_opt_in, portfolio_*, hiring_*,
--   project_contracts, contract_*, freelance_*, service_*, dm_*, network_blocks,
--   audit_logs, github_*.
--
-- Strictly separates professional Draftwork reputation (`reputation_ledger`) from
-- Gaming Points (`gaming_points_ledger`) and Nysor Points (`nysor_progression_ledger`).

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------------
-- 1. Guilds & Squads (persistent developer communities)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS guilds (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  logo_url TEXT,
  banner_url TEXT,
  description TEXT NOT NULL DEFAULT '',
  rules TEXT NOT NULL DEFAULT '',
  specializations_json TEXT NOT NULL DEFAULT '[]',
  skills_json TEXT NOT NULL DEFAULT '[]',
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'private')),
  recruitment_status TEXT NOT NULL DEFAULT 'open' CHECK (recruitment_status IN ('open', 'invite_only', 'closed')),
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_guilds_visibility ON guilds(visibility, recruitment_status);
CREATE INDEX IF NOT EXISTS idx_guilds_owner ON guilds(owner_user_id);

CREATE TABLE IF NOT EXISTS guild_members (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'moderator', 'recruiter', 'member')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'rejected', 'left', 'removed')),
  join_message TEXT NOT NULL DEFAULT '',
  joined_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (guild_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_guild_members_guild_status ON guild_members(guild_id, status, role);
CREATE INDEX IF NOT EXISTS idx_guild_members_user_status ON guild_members(user_id, status);

CREATE TABLE IF NOT EXISTS guild_invitations (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
  invited_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invited_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'moderator', 'recruiter', 'member')),
  message TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'revoked')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  responded_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_guild_invites_user ON guild_invitations(invited_user_id, status);
CREATE INDEX IF NOT EXISTS idx_guild_invites_guild ON guild_invitations(guild_id, status);

CREATE TABLE IF NOT EXISTS guild_membership_events (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_guild_events_guild ON guild_membership_events(guild_id, created_at DESC);

CREATE TABLE IF NOT EXISTS squads (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
  slug TEXT NOT NULL COLLATE NOCASE,
  name TEXT NOT NULL,
  specialization TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  leader_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (guild_id, slug)
);
CREATE INDEX IF NOT EXISTS idx_squads_guild ON squads(guild_id);

CREATE TABLE IF NOT EXISTS squad_members (
  id TEXT PRIMARY KEY,
  squad_id TEXT NOT NULL REFERENCES squads(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  squad_role TEXT NOT NULL DEFAULT 'member' CHECK (squad_role IN ('leader', 'member')),
  joined_at TEXT NOT NULL,
  UNIQUE (squad_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_squad_members_user ON squad_members(user_id);

-- ---------------------------------------------------------------------------
-- 2. Challenges, Stars, Submissions, Reviews & Awards
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS challenges (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE COLLATE NOCASE,
  creator_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  guild_id TEXT REFERENCES guilds(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN (
    'web_development', 'backend', 'frontend', 'ai_ml', 'cybersecurity',
    'mobile_development', 'game_development', 'devops', 'hardware_embedded',
    'design_ui_ux', 'open_source', 'research', 'other'
  )),
  difficulty TEXT NOT NULL CHECK (difficulty IN ('beginner', 'intermediate', 'advanced', 'expert')),
  skills_json TEXT NOT NULL DEFAULT '[]',
  expected_outcome TEXT NOT NULL DEFAULT '',
  acceptance_criteria TEXT NOT NULL DEFAULT '',
  reference_links_json TEXT NOT NULL DEFAULT '[]',
  attachments_json TEXT NOT NULL DEFAULT '[]',
  github_repo_url TEXT,
  github_issue_url TEXT,
  deadline_at TEXT,
  reward_points INTEGER NOT NULL DEFAULT 100 CHECK (reward_points >= 0 AND reward_points <= 10000),
  financial_reward_note TEXT NOT NULL DEFAULT '',
  participation_mode TEXT NOT NULL DEFAULT 'individual' CHECK (participation_mode IN ('individual', 'team', 'both')),
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'private')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN (
    'draft', 'open', 'in_progress', 'review', 'completed', 'cancelled', 'expired', 'disputed'
  )),
  stars_count INTEGER NOT NULL DEFAULT 0 CHECK (stars_count >= 0),
  submissions_count INTEGER NOT NULL DEFAULT 0 CHECK (submissions_count >= 0),
  creator_reputation_awarded INTEGER NOT NULL DEFAULT 0 CHECK (creator_reputation_awarded IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_challenges_status_cat ON challenges(status, visibility, category);
CREATE INDEX IF NOT EXISTS idx_challenges_creator ON challenges(creator_user_id);
CREATE INDEX IF NOT EXISTS idx_challenges_stars ON challenges(stars_count DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_challenges_deadline ON challenges(deadline_at);

CREATE TABLE IF NOT EXISTS challenge_stars (
  id TEXT PRIMARY KEY,
  challenge_id TEXT NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  UNIQUE (challenge_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_challenge_stars_user ON challenge_stars(user_id);

CREATE TABLE IF NOT EXISTS guild_challenge_entries (
  id TEXT PRIMARY KEY,
  challenge_id TEXT NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
  guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
  squad_id TEXT REFERENCES squads(id) ON DELETE SET NULL,
  registered_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  allocation_notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  UNIQUE (challenge_id, guild_id)
);

CREATE TABLE IF NOT EXISTS challenge_submissions (
  id TEXT PRIMARY KEY,
  challenge_id TEXT NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
  submitter_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  guild_id TEXT REFERENCES guilds(id) ON DELETE SET NULL,
  squad_id TEXT REFERENCES squads(id) ON DELETE SET NULL,
  revision_number INTEGER NOT NULL DEFAULT 1 CHECK (revision_number >= 1),
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  github_repo_url TEXT,
  github_pr_url TEXT,
  demo_url TEXT,
  docs_url TEXT,
  video_url TEXT,
  attachments_json TEXT NOT NULL DEFAULT '[]',
  contributor_usernames_json TEXT NOT NULL DEFAULT '[]',
  github_verified INTEGER NOT NULL DEFAULT 0 CHECK (github_verified IN (0, 1)),
  github_evidence_note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN (
    'submitted', 'needs_revision', 'shortlisted', 'accepted', 'winner', 'rejected', 'withdrawn'
  )),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (challenge_id, submitter_user_id, revision_number)
);
CREATE INDEX IF NOT EXISTS idx_challenge_subs_challenge ON challenge_submissions(challenge_id, status);
CREATE INDEX IF NOT EXISTS idx_challenge_subs_user ON challenge_submissions(submitter_user_id);

CREATE TABLE IF NOT EXISTS challenge_reviews (
  id TEXT PRIMARY KEY,
  challenge_id TEXT NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
  submission_id TEXT NOT NULL REFERENCES challenge_submissions(id) ON DELETE CASCADE,
  reviewer_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  review_type TEXT NOT NULL CHECK (review_type IN ('comment', 'question', 'revision_request', 'evaluation')),
  body TEXT NOT NULL,
  score INTEGER CHECK (score IS NULL OR (score >= 0 AND score <= 100)),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_challenge_reviews_sub ON challenge_reviews(submission_id, created_at ASC);

CREATE TABLE IF NOT EXISTS challenge_awards (
  id TEXT PRIMARY KEY,
  challenge_id TEXT NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
  submission_id TEXT NOT NULL REFERENCES challenge_submissions(id) ON DELETE CASCADE,
  award_rank INTEGER NOT NULL DEFAULT 1 CHECK (award_rank >= 1),
  awarded_points INTEGER NOT NULL CHECK (awarded_points >= 0),
  is_partial INTEGER NOT NULL DEFAULT 0 CHECK (is_partial IN (0, 1)),
  allocation_json TEXT NOT NULL DEFAULT '[]',
  decision_explanation TEXT NOT NULL,
  awarded_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'reversed', 'disputed')),
  created_at TEXT NOT NULL,
  UNIQUE (challenge_id, submission_id)
);
CREATE INDEX IF NOT EXISTS idx_challenge_awards_challenge ON challenge_awards(challenge_id);

-- ---------------------------------------------------------------------------
-- 3. Immutable Professional Reputation Ledger & Achievements
-- Strictly separate from gaming_points_ledger (GP) & nysor_progression_ledger (NP)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS reputation_ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  guild_id TEXT REFERENCES guilds(id) ON DELETE SET NULL,
  squad_id TEXT REFERENCES squads(id) ON DELETE SET NULL,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('award', 'reversal')),
  category TEXT NOT NULL CHECK (category IN (
    'challenge_solver', 'challenge_creator', 'collaboration', 'guild_contribution',
    'achievement_bonus', 'admin_adjustment', 'reversal'
  )),
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount != 0),
  reason TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  reverses_entry_id TEXT REFERENCES reputation_ledger(id),
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rep_ledger_user ON reputation_ledger(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rep_ledger_category ON reputation_ledger(category, user_id);
CREATE INDEX IF NOT EXISTS idx_rep_ledger_guild ON reputation_ledger(guild_id);
CREATE INDEX IF NOT EXISTS idx_rep_ledger_squad ON reputation_ledger(squad_id);

CREATE TRIGGER IF NOT EXISTS trg_reputation_ledger_no_update
BEFORE UPDATE ON reputation_ledger
BEGIN
  SELECT RAISE(ABORT, 'reputation_ledger is append-only; use a compensating reversal entry');
END;

CREATE TRIGGER IF NOT EXISTS trg_reputation_ledger_no_delete
BEFORE DELETE ON reputation_ledger
BEGIN
  SELECT RAISE(ABORT, 'reputation_ledger is append-only; records cannot be deleted');
END;

CREATE TABLE IF NOT EXISTS ecosystem_achievements (
  key TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL,
  bonus_points INTEGER NOT NULL DEFAULT 0 CHECK (bonus_points >= 0),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ecosystem_user_achievements (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  achievement_key TEXT NOT NULL REFERENCES ecosystem_achievements(key) ON DELETE CASCADE,
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL,
  awarded_at TEXT NOT NULL,
  UNIQUE (user_id, achievement_key)
);
CREATE INDEX IF NOT EXISTS idx_eco_user_ach_user ON ecosystem_user_achievements(user_id);

-- Idempotent seed of core professional ecosystem achievements
INSERT OR IGNORE INTO ecosystem_achievements (key, title, description, category, bonus_points, created_at) VALUES
  ('first_accepted_solution', 'First Accepted Solution', 'Solved a Draftwork challenge with an accepted or winning submission.', 'challenges', 25, '2026-12-24T00:00:00Z'),
  ('problem_creator', 'Problem Creator', 'Published a real-world challenge that received at least one accepted solution.', 'challenges', 25, '2026-12-24T00:00:00Z'),
  ('challenge_champion', 'Challenge Champion', 'Earned first-place winner recognition on a Draftwork challenge.', 'challenges', 50, '2026-12-24T00:00:00Z'),
  ('consistent_contributor', 'Consistent Contributor', 'Accumulated 3 or more accepted challenge solutions or approved collaborations.', 'reputation', 40, '2026-12-24T00:00:00Z'),
  ('team_builder', 'Team Builder', 'Opened a collaboration role and accepted a teammate into a project.', 'collaboration', 25, '2026-12-24T00:00:00Z'),
  ('collaboration_leader', 'Collaboration Leader', 'Accepted 3 or more collaborators into active projects.', 'collaboration', 50, '2026-12-24T00:00:00Z'),
  ('guild_founder', 'Guild Founder', 'Founded a persistent developer guild on Draftwork.', 'guilds', 20, '2026-12-24T00:00:00Z'),
  ('open_source_contributor', 'Open Source Contributor', 'Submitted a GitHub-linked solution verified through repository evidence.', 'open_source', 30, '2026-12-24T00:00:00Z');

-- ---------------------------------------------------------------------------
-- 4. Collaboration Open Roles & Applications (extends existing `projects`!)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS collaboration_roles (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  created_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  role_category TEXT NOT NULL DEFAULT 'full_stack',
  collaboration_type TEXT NOT NULL DEFAULT 'open_source' CHECK (collaboration_type IN (
    'open_source', 'learning', 'startup', 'research', 'hackathon', 'portfolio', 'experimental', 'commercial'
  )),
  responsibilities TEXT NOT NULL DEFAULT '',
  required_skills_json TEXT NOT NULL DEFAULT '[]',
  experience_level TEXT NOT NULL DEFAULT 'intermediate' CHECK (experience_level IN ('beginner', 'intermediate', 'advanced', 'lead')),
  openings_count INTEGER NOT NULL DEFAULT 1 CHECK (openings_count >= 1 AND openings_count <= 50),
  filled_count INTEGER NOT NULL DEFAULT 0 CHECK (filled_count >= 0),
  compensation_status TEXT NOT NULL DEFAULT 'volunteer' CHECK (compensation_status IN ('paid', 'unpaid', 'equity', 'volunteer')),
  expected_duration TEXT NOT NULL DEFAULT '',
  deadline_at TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'filled', 'closed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_collab_roles_project ON collaboration_roles(project_id);
CREATE INDEX IF NOT EXISTS idx_collab_roles_status ON collaboration_roles(status, collaboration_type);

CREATE TABLE IF NOT EXISTS collaboration_applications (
  id TEXT PRIMARY KEY,
  role_id TEXT NOT NULL REFERENCES collaboration_roles(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  applicant_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cover_note TEXT NOT NULL,
  portfolio_url TEXT,
  github_url TEXT,
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN (
    'submitted', 'shortlisted', 'info_requested', 'accepted', 'rejected', 'withdrawn'
  )),
  reviewer_note TEXT NOT NULL DEFAULT '',
  reviewed_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (role_id, applicant_user_id)
);
CREATE INDEX IF NOT EXISTS idx_collab_apps_role ON collaboration_applications(role_id, status);
CREATE INDEX IF NOT EXISTS idx_collab_apps_user ON collaboration_applications(applicant_user_id);

-- ---------------------------------------------------------------------------
-- 5. Ecosystem Moderation Reports & Disputes
-- Separate from 0001 `reports` whose CHECK constraint cannot be widened safely.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ecosystem_reports (
  id TEXT PRIMARY KEY,
  reporter_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('challenge', 'submission', 'reward', 'guild', 'opportunity', 'collab_role')),
  target_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewing', 'resolved', 'dismissed')),
  resolution_note TEXT NOT NULL DEFAULT '',
  resolved_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_eco_reports_status ON ecosystem_reports(status, created_at DESC);
