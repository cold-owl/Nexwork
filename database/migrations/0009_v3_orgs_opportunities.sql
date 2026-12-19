-- 0009_v3_orgs_opportunities.sql
-- Draftwork 3.0 Additive Migration — Workstreams 3 (Organizations) & 4 (Opportunities & Recruitment).
-- Compatible with Cloudflare D1 (SQLite). Safe to apply after 0001–0008.

PRAGMA foreign_keys = ON;

-- Workstream 3: Organizations & Team Ecosystem
CREATE TABLE IF NOT EXISTS organizations (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  org_type TEXT NOT NULL DEFAULT 'open_source' CHECK (org_type IN ('research_group', 'student_org', 'open_source', 'startup', 'engineering_team')),
  description TEXT NOT NULL DEFAULT '',
  website_url TEXT,
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'private')),
  onboarding_guide TEXT NOT NULL DEFAULT '',
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_organizations_visibility ON organizations(visibility);

CREATE TABLE IF NOT EXISTS organization_members (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('invited', 'active', 'declined')),
  joined_at TEXT NOT NULL,
  UNIQUE (organization_id, user_id),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_org_members_org ON organization_members(organization_id, status);
CREATE INDEX IF NOT EXISTS idx_org_members_user ON organization_members(user_id);

CREATE TABLE IF NOT EXISTS organization_teams (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  UNIQUE (organization_id, name),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS organization_announcements (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  author_id TEXT,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'members' CHECK (visibility IN ('public', 'members')),
  created_at TEXT NOT NULL,
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_org_announcements_org ON organization_announcements(organization_id, created_at DESC);

CREATE TABLE IF NOT EXISTS organization_projects (
  organization_id TEXT NOT NULL,
  project_id TEXT NOT NULL UNIQUE,
  assigned_by_user_id TEXT,
  assigned_at TEXT NOT NULL,
  PRIMARY KEY (organization_id, project_id),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  FOREIGN KEY (assigned_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);

-- Workstream 4: Opportunities & Consent-Based Recruitment
CREATE TABLE IF NOT EXISTS opportunities (
  id TEXT PRIMARY KEY,
  organization_id TEXT,
  project_id TEXT,
  created_by_user_id TEXT,
  title TEXT NOT NULL,
  role_title TEXT NOT NULL,
  compensation_type TEXT NOT NULL CHECK (compensation_type IN ('paid', 'stipend', 'equity', 'unpaid_open_source', 'academic_credit')),
  compensation_summary TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL,
  required_skills_json TEXT NOT NULL DEFAULT '[]',
  eligibility TEXT NOT NULL DEFAULT '',
  availability_expectation TEXT NOT NULL DEFAULT '',
  deadline_date TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'paused', 'closed', 'archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE SET NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL,
  FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_opportunities_status ON opportunities(status, created_at DESC);

CREATE TABLE IF NOT EXISTS opportunity_applications (
  id TEXT PRIMARY KEY,
  opportunity_id TEXT NOT NULL,
  applicant_user_id TEXT NOT NULL,
  cover_note TEXT NOT NULL,
  evidence_summary TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'reviewing', 'interview', 'accepted', 'declined', 'withdrawn')),
  shortlisted INTEGER NOT NULL DEFAULT 0 CHECK (shortlisted IN (0, 1)),
  reviewer_feedback TEXT NOT NULL DEFAULT '',
  reviewed_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (opportunity_id, applicant_user_id),
  FOREIGN KEY (opportunity_id) REFERENCES opportunities(id) ON DELETE CASCADE,
  FOREIGN KEY (applicant_user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (reviewed_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_opp_applications_opp ON opportunity_applications(opportunity_id, status);
CREATE INDEX IF NOT EXISTS idx_opp_applications_user ON opportunity_applications(applicant_user_id);

CREATE TABLE IF NOT EXISTS talent_discovery_opt_in (
  user_id TEXT PRIMARY KEY,
  discoverable INTEGER NOT NULL DEFAULT 0 CHECK (discoverable IN (0, 1)),
  desired_roles_json TEXT NOT NULL DEFAULT '[]',
  compensation_preferences_json TEXT NOT NULL DEFAULT '[]',
  show_verified_only INTEGER NOT NULL DEFAULT 0 CHECK (show_verified_only IN (0, 1)),
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
