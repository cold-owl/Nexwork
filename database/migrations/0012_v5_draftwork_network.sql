-- Draftwork Network (v5) — Additive D1 Migration 0012
-- Social discovery, explainable matching profiles, connections, DMs, Discord-style Spaces,
-- channels, threads, interest-based events, and safety/moderation reports.
-- Strictly additive: ZERO DROP TABLE, ZERO DROP COLUMN, ZERO destructive mutations.
-- Do NOT apply automatically to production D1.

-- 1. Networking & Matching Profiles
CREATE TABLE IF NOT EXISTS network_profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  technical_interests_json TEXT NOT NULL DEFAULT '[]',
  personal_interests_json TEXT NOT NULL DEFAULT '[]',
  engineering_preferences_json TEXT NOT NULL DEFAULT '{}',
  natural_language_intro TEXT NOT NULL DEFAULT '',
  current_explorations TEXT NOT NULL DEFAULT '',
  projects_to_build TEXT NOT NULL DEFAULT '',
  technologies_to_learn_json TEXT NOT NULL DEFAULT '[]',
  topics_to_discuss_json TEXT NOT NULL DEFAULT '[]',
  can_help_with_json TEXT NOT NULL DEFAULT '[]',
  needs_help_with_json TEXT NOT NULL DEFAULT '[]',
  networking_goals_json TEXT NOT NULL DEFAULT '[]',
  networking_modes_json TEXT NOT NULL DEFAULT '[]',
  collaboration_prefs_json TEXT NOT NULL DEFAULT '{}',
  discoverable INTEGER NOT NULL DEFAULT 1,
  personalization_enabled INTEGER NOT NULL DEFAULT 1,
  allow_messages_from TEXT NOT NULL DEFAULT 'connections' CHECK (allow_messages_from IN ('everyone', 'connections', 'none')),
  allow_connection_requests INTEGER NOT NULL DEFAULT 1,
  presence_status TEXT NOT NULL DEFAULT 'offline' CHECK (presence_status IN ('online', 'idle', 'dnd', 'offline', 'invisible')),
  presence_visible INTEGER NOT NULL DEFAULT 1,
  age_tier TEXT NOT NULL DEFAULT 'unset' CHECK (age_tier IN ('adult', 'minor', 'unset')),
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_network_profiles_discoverable ON network_profiles(discoverable);

CREATE TABLE IF NOT EXISTS network_hidden_recommendations (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, target_user_id)
);

CREATE TABLE IF NOT EXISTS network_match_feedback (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  feedback_type TEXT NOT NULL CHECK (feedback_type IN ('not_relevant', 'incorrect_match', 'helpful')),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

-- 2. Connections, Follows & Blocks
CREATE TABLE IF NOT EXISTS network_connections (
  id TEXT PRIMARY KEY,
  requester_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'withdrawn', 'removed')),
  intro_message TEXT NOT NULL DEFAULT '',
  connection_context TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (requester_id <> recipient_id),
  UNIQUE (requester_id, recipient_id)
);

CREATE INDEX IF NOT EXISTS idx_network_connections_recipient ON network_connections(recipient_id, status);
CREATE INDEX IF NOT EXISTS idx_network_connections_requester ON network_connections(requester_id, status);

CREATE TABLE IF NOT EXISTS network_follows (
  follower_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  CHECK (follower_id <> target_user_id),
  PRIMARY KEY (follower_id, target_user_id)
);

CREATE TABLE IF NOT EXISTS network_blocks (
  blocker_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  CHECK (blocker_id <> blocked_id),
  PRIMARY KEY (blocker_id, blocked_id)
);

-- 3. Direct & Group Messages
CREATE TABLE IF NOT EXISTS dm_conversations (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'direct' CHECK (kind IN ('direct', 'group', 'project')),
  title TEXT NOT NULL DEFAULT '',
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dm_participants (
  conversation_id TEXT NOT NULL REFERENCES dm_conversations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
  last_read_message_id TEXT,
  last_read_at TEXT,
  muted INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  joined_at TEXT NOT NULL,
  PRIMARY KEY (conversation_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_dm_participants_user ON dm_participants(user_id, archived);

CREATE TABLE IF NOT EXISTS dm_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES dm_conversations(id) ON DELETE CASCADE,
  sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reply_to_id TEXT,
  body TEXT NOT NULL,
  attachments_json TEXT NOT NULL DEFAULT '[]',
  mentions_json TEXT NOT NULL DEFAULT '[]',
  is_pinned INTEGER NOT NULL DEFAULT 0,
  is_edited INTEGER NOT NULL DEFAULT 0,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  client_message_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dm_messages_conv_time ON dm_messages(conversation_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_dm_messages_dedupe ON dm_messages(conversation_id, client_message_id) WHERE client_message_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS dm_reactions (
  message_id TEXT NOT NULL REFERENCES dm_messages(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (message_id, user_id, emoji)
);

-- 4. Community Spaces, Channels & Threads (Draftwork-native Discord-like layer)
CREATE TABLE IF NOT EXISTS network_spaces (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  space_type TEXT NOT NULL DEFAULT 'technology' CHECK (space_type IN ('technology', 'research', 'project', 'student', 'hobby', 'open_source', 'organization', 'gathering')),
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'private', 'invite_only')),
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id TEXT,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  tags_json TEXT NOT NULL DEFAULT '[]',
  rules_text TEXT NOT NULL DEFAULT '',
  welcome_message TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_network_spaces_visibility ON network_spaces(visibility, space_type);

CREATE TABLE IF NOT EXISTS network_space_members (
  space_id TEXT NOT NULL REFERENCES network_spaces(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'moderator', 'member')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending', 'banned')),
  joined_at TEXT NOT NULL,
  PRIMARY KEY (space_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_network_space_members_user ON network_space_members(user_id, status);

CREATE TABLE IF NOT EXISTS network_space_invites (
  id TEXT PRIMARY KEY,
  space_id TEXT NOT NULL REFERENCES network_spaces(id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  max_uses INTEGER NOT NULL DEFAULT 25,
  uses_count INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS network_channels (
  id TEXT PRIMARY KEY,
  space_id TEXT NOT NULL REFERENCES network_spaces(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general' CHECK (category IN ('general', 'technical', 'announcements', 'questions', 'project_sharing', 'research', 'help', 'off_topic', 'events', 'voice')),
  description TEXT NOT NULL DEFAULT '',
  is_private INTEGER NOT NULL DEFAULT 0,
  allowed_roles_json TEXT NOT NULL DEFAULT '["owner","admin","moderator","member"]',
  topic_tags_json TEXT NOT NULL DEFAULT '[]',
  voice_provider_status TEXT NOT NULL DEFAULT 'unconfigured',
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE (space_id, slug)
);

CREATE INDEX IF NOT EXISTS idx_network_channels_space ON network_channels(space_id, position);

CREATE TABLE IF NOT EXISTS network_channel_messages (
  id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL REFERENCES network_channels(id) ON DELETE CASCADE,
  space_id TEXT NOT NULL REFERENCES network_spaces(id) ON DELETE CASCADE,
  sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  thread_root_id TEXT,
  reply_to_id TEXT,
  body TEXT NOT NULL,
  topic_tags_json TEXT NOT NULL DEFAULT '[]',
  mentions_json TEXT NOT NULL DEFAULT '[]',
  is_pinned INTEGER NOT NULL DEFAULT 0,
  is_edited INTEGER NOT NULL DEFAULT 0,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  client_message_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_network_channel_msgs_chan ON network_channel_messages(channel_id, created_at);
CREATE INDEX IF NOT EXISTS idx_network_channel_msgs_thread ON network_channel_messages(thread_root_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_network_channel_msgs_dedupe ON network_channel_messages(channel_id, client_message_id) WHERE client_message_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS network_channel_reactions (
  message_id TEXT NOT NULL REFERENCES network_channel_messages(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (message_id, user_id, emoji)
);

-- 5. Interest-Based Networking Events
CREATE TABLE IF NOT EXISTS network_events (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  event_type TEXT NOT NULL DEFAULT 'open_source_meetup' CHECK (event_type IN ('ai_session', 'open_source_meetup', 'robotics_session', 'hackathon', 'workshop', 'study_group', 'project_build', 'research_discussion', 'portfolio_review', 'community_intro')),
  host_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  space_id TEXT REFERENCES network_spaces(id) ON DELETE SET NULL,
  channel_id TEXT REFERENCES network_channels(id) ON DELETE SET NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  tags_json TEXT NOT NULL DEFAULT '[]',
  starts_at TEXT NOT NULL,
  ends_at TEXT,
  timezone TEXT NOT NULL DEFAULT 'UTC',
  meeting_url TEXT,
  max_attendees INTEGER,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'live', 'completed', 'cancelled')),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_network_events_starts ON network_events(starts_at, status);

CREATE TABLE IF NOT EXISTS network_event_registrations (
  event_id TEXT NOT NULL REFERENCES network_events(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'going' CHECK (status IN ('going', 'interested', 'attended', 'cancelled')),
  reminder_enabled INTEGER NOT NULL DEFAULT 1,
  registered_at TEXT NOT NULL,
  PRIMARY KEY (event_id, user_id)
);

-- 6. Network Safety & Moderation Reports
CREATE TABLE IF NOT EXISTS network_reports (
  id TEXT PRIMARY KEY,
  reporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('user', 'dm_message', 'channel_message', 'space', 'event', 'match')),
  target_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewing', 'resolved', 'dismissed')),
  resolution_note TEXT NOT NULL DEFAULT '',
  resolved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  resolved_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_network_reports_status ON network_reports(status, created_at);
