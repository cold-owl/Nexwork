-- 0006_phase3_knowledge.sql
-- Additive Draftwork 2.0 Phase 3 migration: Engineering Knowledge, Docs, ADRs, RFCs, Changelog, Templates, Attachments.
-- Compatible with Cloudflare D1 (SQLite). Safe to apply after 0001–0005.

PRAGMA foreign_keys = ON;

-- 1. Project documentation hub
CREATE TABLE IF NOT EXISTS project_documents (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  section TEXT NOT NULL DEFAULT 'Overview',
  title TEXT NOT NULL,
  slug TEXT NOT NULL COLLATE NOCASE,
  content_markdown TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  author_id TEXT,
  updated_by_user_id TEXT,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (project_id, slug),
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (updated_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_project_documents_project ON project_documents(project_id, section, sort_order ASC);

-- 2. Architecture Decision Records (ADRs)
CREATE TABLE IF NOT EXISTS project_adrs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  adr_number INTEGER NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'accepted', 'deprecated', 'superseded')),
  context TEXT NOT NULL DEFAULT '',
  problem TEXT NOT NULL DEFAULT '',
  decision TEXT NOT NULL DEFAULT '',
  alternatives TEXT NOT NULL DEFAULT '',
  consequences TEXT NOT NULL DEFAULT '',
  related_adr_ids_json TEXT NOT NULL DEFAULT '[]',
  author_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (project_id, adr_number),
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_project_adrs_project ON project_adrs(project_id, adr_number DESC);

-- 3. RFCs / technical proposals
CREATE TABLE IF NOT EXISTS project_rfcs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  body_markdown TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'open', 'accepted', 'rejected', 'withdrawn')),
  discussion_id TEXT,
  linked_task_ids_json TEXT NOT NULL DEFAULT '[]',
  author_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  FOREIGN KEY (discussion_id) REFERENCES project_discussions(id) ON DELETE SET NULL,
  FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_project_rfcs_project ON project_rfcs(project_id, status);

-- 4. Project changelog (manual entries clearly separated from synced GitHub releases)
CREATE TABLE IF NOT EXISTS project_changelog (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  version_label TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'feature' CHECK (kind IN ('feature', 'fix', 'breaking', 'docs', 'maintenance', 'release')),
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'github_release')),
  external_release_id TEXT,
  milestone_id TEXT,
  published_at TEXT NOT NULL,
  author_id TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  FOREIGN KEY (milestone_id) REFERENCES project_milestones(id) ON DELETE SET NULL,
  FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_project_changelog_project ON project_changelog(project_id, published_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_project_changelog_external_unique
  ON project_changelog(project_id, source, external_release_id)
  WHERE external_release_id IS NOT NULL;

-- 5. Reusable task templates
CREATE TABLE IF NOT EXISTS task_templates (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('bug', 'feature', 'research', 'design', 'testing', 'documentation', 'maintenance')),
  title_prefix TEXT NOT NULL DEFAULT '',
  default_description TEXT NOT NULL DEFAULT '',
  default_difficulty TEXT NOT NULL DEFAULT 'intermediate' CHECK (default_difficulty IN ('beginner', 'intermediate', 'advanced')),
  default_priority TEXT NOT NULL DEFAULT 'medium' CHECK (default_priority IN ('low', 'medium', 'high')),
  default_labels_json TEXT NOT NULL DEFAULT '[]',
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_task_templates_project ON task_templates(project_id);

-- 6. Project attachment metadata (prepared for Cloudflare R2; binaries never stored in D1)
CREATE TABLE IF NOT EXISTS project_attachments (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  uploader_id TEXT,
  original_name TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 26214400),
  visibility TEXT NOT NULL DEFAULT 'project' CHECK (visibility IN ('public', 'project', 'maintainer')),
  storage_backend TEXT NOT NULL DEFAULT 'r2_pending' CHECK (storage_backend IN ('r2_pending', 'r2')),
  created_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  FOREIGN KEY (uploader_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_project_attachments_project ON project_attachments(project_id, created_at DESC);
