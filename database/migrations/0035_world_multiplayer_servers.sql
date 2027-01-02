-- 0035_world_multiplayer_servers.sql
-- NOCTURNE World-only Multiplayer Server Directory, Assignments, Reservations & Invitations.
--
-- CRITICAL SCOPE BOUNDARY:
--   - Applies EXCLUSIVELY to 3D NOCTURNE World server instances (25 unique players max per server).
--   - Does NOT modify, split, or limit Work, Workrooms, Projects, Tasks, Discussions, or Academy.
--   - Transient player positions/movement are NEVER stored in D1; they live strictly in each
--     server's Cloudflare Durable Object memory/hibernation WebSocket attachments.
--   - Strictly additive migration; preserves all existing rows from 0001-0034.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS world_servers (
  server_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  is_private INTEGER NOT NULL DEFAULT 0 CHECK (is_private IN (0, 1)),
  owner_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  max_players INTEGER NOT NULL DEFAULT 25 CHECK (max_players BETWEEN 1 AND 25),
  accepting_players INTEGER NOT NULL DEFAULT 1 CHECK (accepting_players IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'draining', 'expired')),
  current_players INTEGER NOT NULL DEFAULT 0 CHECK (current_players >= 0),
  last_active_at TEXT NOT NULL,
  expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_world_servers_status_private
  ON world_servers (status, is_private, accepting_players);

CREATE INDEX IF NOT EXISTS idx_world_servers_owner
  ON world_servers (owner_user_id);

CREATE INDEX IF NOT EXISTS idx_world_servers_expires
  ON world_servers (expires_at);

-- Independent World server assignment per user (never coupled to Workrooms or Projects).
CREATE TABLE IF NOT EXISTS world_server_assignments (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  server_id TEXT NOT NULL REFERENCES world_servers(server_id) ON DELETE CASCADE,
  assigned_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_world_server_assignments_server
  ON world_server_assignments (server_id);

-- Short-lived atomic slot reservations used for joins and safe two-phase server switching.
CREATE TABLE IF NOT EXISTS world_server_reservations (
  reservation_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  server_id TEXT NOT NULL REFERENCES world_servers(server_id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('join', 'transfer')),
  from_server_id TEXT,
  status TEXT NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'consumed', 'released', 'expired')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_world_server_reservations_server_status
  ON world_server_reservations (server_id, status, expires_at);

CREATE INDEX IF NOT EXISTS idx_world_server_reservations_user
  ON world_server_reservations (user_id, status);

-- Friend-authorized World server invitations (reuses existing network_connections for friendships).
CREATE TABLE IF NOT EXISTS world_server_invitations (
  id TEXT PRIMARY KEY,
  from_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  server_id TEXT NOT NULL REFERENCES world_servers(server_id) ON DELETE CASCADE,
  room_scope TEXT NOT NULL DEFAULT 'public:central-nexus',
  room_label TEXT NOT NULL DEFAULT 'NOCTURNE World',
  route TEXT NOT NULL DEFAULT '/',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'expired', 'cancelled')),
  expires_at TEXT NOT NULL,
  responded_at TEXT,
  created_at TEXT NOT NULL,
  CHECK (from_user_id <> to_user_id)
);

CREATE INDEX IF NOT EXISTS idx_world_server_invitations_to_status
  ON world_server_invitations (to_user_id, status, expires_at);

CREATE INDEX IF NOT EXISTS idx_world_server_invitations_from_created
  ON world_server_invitations (from_user_id, created_at);

-- Bind World WebSocket tickets strictly to one target server & optional reservation.
-- Work/global tickets leave both columns NULL so existing Work realtime remains unaffected.
ALTER TABLE realtime_ws_tickets ADD COLUMN server_id TEXT;
ALTER TABLE realtime_ws_tickets ADD COLUMN reservation_id TEXT;

CREATE INDEX IF NOT EXISTS idx_realtime_ws_tickets_server
  ON realtime_ws_tickets (server_id);
