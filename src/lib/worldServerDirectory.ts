/**
 * NOCTURNE World Multiplayer Server Directory — Pure Constants, Types & Helpers.
 *
 * SCOPE BOUNDARY:
 *   These types, limits, and rules apply EXCLUSIVELY to 3D NOCTURNE World server
 *   instances. Work, Workrooms, Projects, Tasks, Discussions, and Academy are
 *   completely independent and have NO 25-player limit.
 */

export const MAX_WORLD_SERVER_PLAYERS = 25;
export const NEARLY_FULL_THRESHOLD_PLAYERS = 20;
export const DEFAULT_WORLD_SERVER_ID = 'world-01';
export const DEFAULT_WORLD_SERVER_NAME = 'Nocturne 01';
export const MAX_EMPTY_PUBLIC_SERVERS = 2;
export const MAX_TOTAL_ACTIVE_SERVERS = 100;
export const EMPTY_SERVER_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const WORLD_RESERVATION_TTL_SECONDS = 45;
export const WORLD_INVITATION_TTL_SECONDS = 300; // 5 minutes
export const WORLD_DIRECTORY_DO_NAME = 'nocturne:world:directory';

export const WORLD_SERVERS_API_BASE = '/api/world/servers';
export const WORLD_FRIENDS_API_BASE = '/api/world/friends';
export const WORLD_INVITATIONS_API_BASE = '/api/world/invitations';

export const WORLD_SERVER_ID_PATTERN = /^[a-z0-9][a-z0-9-]{2,47}$/;

export type WorldServerCapacityStatus = 'available' | 'nearly_full' | 'full' | 'closed';

export interface WorldServerFriendBadge {
  userId: string;
  username: string;
  displayName: string;
  districtId?: string;
  roomId?: string;
}

export interface WorldServerSummary {
  serverId: string;
  name: string;
  isPrivate: boolean;
  ownerUserId: string | null;
  currentPlayers: number;
  maxPlayers: number;
  capacityStatus: WorldServerCapacityStatus;
  acceptingPlayers: boolean;
  status: 'active' | 'draining' | 'expired';
  friendCount: number;
  friendsPlaying: WorldServerFriendBadge[];
  isCurrentServer?: boolean;
  lastActiveAt: string;
  createdAt: string;
}

export interface WorldServerDirectoryResponse {
  available: boolean;
  maxPlayersPerServer: number;
  assignedServerId: string | null;
  servers: WorldServerSummary[];
  reason?: string;
}

export interface WorldServerFullErrorPayload {
  error: string;
  code: 'SERVER_FULL';
  serverId: string;
  currentPlayers: number;
  maxPlayers: number;
  alternatives: WorldServerSummary[];
}

export interface WorldServerReservationResponse {
  ok: true;
  serverId: string;
  serverName: string;
  reservationId: string;
  expiresAt: string;
  currentPlayers: number;
  maxPlayers: number;
  targetDistrictId?: string;
  targetRoomId?: string;
}

export interface WorldFriendSummary {
  userId: string;
  username: string;
  displayName: string;
  online: boolean;
  inWorld: boolean;
  serverId: string | null;
  serverName: string | null;
  districtId: string | null;
  roomId: string | null;
  joinable: boolean;
  unavailableReason: string | null;
}

export interface WorldInvitationRecord {
  id: string;
  fromUserId: string;
  fromUsername: string;
  fromDisplayName: string;
  toUserId: string;
  toUsername?: string;
  toDisplayName?: string;
  serverId: string;
  serverName: string;
  roomScope: string;
  roomLabel: string;
  route: string;
  status: 'pending' | 'accepted' | 'declined' | 'expired' | 'cancelled';
  expiresAt: string;
  respondedAt: string | null;
  createdAt: string;
}

export interface WorldFriendsResponse {
  available: boolean;
  friends: WorldFriendSummary[];
  incomingInvitations: WorldInvitationRecord[];
  outgoingInvitations: WorldInvitationRecord[];
  reason?: string;
}

export function isValidWorldServerId(raw: unknown): raw is string {
  return typeof raw === 'string' && WORLD_SERVER_ID_PATTERN.test(raw.trim());
}

export function worldServerDoName(serverId: string): string {
  return `world:${serverId}`;
}

export function sanitizeWorldServerName(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const clean = raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, 48);
  return clean || fallback;
}

export function computeCapacityStatus(
  currentPlayers: number,
  maxPlayers = MAX_WORLD_SERVER_PLAYERS,
  acceptingPlayers = true,
  status: 'active' | 'draining' | 'expired' = 'active',
): WorldServerCapacityStatus {
  if (!acceptingPlayers || status !== 'active') return 'closed';
  if (currentPlayers >= maxPlayers) return 'full';
  if (currentPlayers >= NEARLY_FULL_THRESHOLD_PLAYERS) return 'nearly_full';
  return 'available';
}

export function formatCapacityStatusLabel(status: WorldServerCapacityStatus): string {
  switch (status) {
    case 'available':
      return 'Available';
    case 'nearly_full':
      return 'Nearly Full';
    case 'full':
      return 'Full';
    case 'closed':
      return 'Closed';
  }
}

/**
 * Deterministic Quick Join selection:
 *   1. Prefer public, active, accepting servers strictly below `maxPlayers`.
 *   2. Prefer servers where accepted friends are currently playing.
 *   3. Next prefer populated servers (healthy social density) that are not nearly full.
 *   4. Tie-break by lower player count, then serverId ascending.
 */
export function selectQuickJoinServer(
  servers: readonly WorldServerSummary[],
  excludeServerId?: string | null,
): WorldServerSummary | null {
  const candidates = servers.filter(
    (s) =>
      !s.isPrivate &&
      s.status === 'active' &&
      s.acceptingPlayers &&
      s.currentPlayers < s.maxPlayers &&
      (!excludeServerId || s.serverId !== excludeServerId),
  );
  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    // 1. Friends playing comes first
    if (a.friendCount !== b.friendCount) return b.friendCount - a.friendCount;
    // 2. Prefer servers below nearly-full threshold over nearly-full servers
    const aNearly = a.currentPlayers >= NEARLY_FULL_THRESHOLD_PLAYERS ? 1 : 0;
    const bNearly = b.currentPlayers >= NEARLY_FULL_THRESHOLD_PLAYERS ? 1 : 0;
    if (aNearly !== bNearly) return aNearly - bNearly;
    // 3. Prefer populated servers (1..19) over completely empty (0) to keep players together
    const aPopulated = a.currentPlayers > 0 ? 0 : 1;
    const bPopulated = b.currentPlayers > 0 ? 0 : 1;
    if (aPopulated !== bPopulated) return aPopulated - bPopulated;
    // 4. Fill toward balanced healthy density, then stable ID
    if (a.currentPlayers !== b.currentPlayers) return b.currentPlayers - a.currentPlayers;
    return a.serverId.localeCompare(b.serverId);
  });

  return candidates[0] ?? null;
}

/** Pick next human-friendly sequential public server ID/name not yet in use. */
export function nextPublicWorldServerIdentity(existingIds: ReadonlySet<string>): {
  serverId: string;
  name: string;
} {
  for (let n = 1; n <= 999; n += 1) {
    const padded = String(n).padStart(2, '0');
    const serverId = `world-${padded}`;
    if (!existingIds.has(serverId)) {
      return { serverId, name: `Nocturne ${padded}` };
    }
  }
  const suffix = Math.random().toString(36).slice(2, 8);
  return { serverId: `world-${suffix}`, name: `Nocturne ${suffix.toUpperCase()}` };
}

/**
 * Check whether an empty non-default server has exceeded its idle TTL.
 * The primary default server (`world-01`) is kept warm and never auto-expired.
 */
export function shouldExpireEmptyWorldServer(
  server: {
    serverId: string;
    currentPlayers: number;
    lastActiveAtMs: number;
    status: 'active' | 'draining' | 'expired';
  },
  nowMs: number,
  emptyTtlMs = EMPTY_SERVER_TTL_MS,
): boolean {
  if (server.serverId === DEFAULT_WORLD_SERVER_ID) return false;
  if (server.status !== 'active') return false;
  if (server.currentPlayers > 0) return false;
  return nowMs - server.lastActiveAtMs >= emptyTtlMs;
}
