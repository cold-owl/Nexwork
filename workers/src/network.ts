/**
 * Complete D1-backed Cloudflare Worker implementation for Draftwork Network (/api/network/*).
 *
 * Uses migration 0012_v5_draftwork_network.sql tables directly with strictly parameterized SQL,
 * server-side authorization, privacy/block/minor-safety enforcement, deduplication, and
 * pagination. Gracefully returns honest 501 migration_pending ONLY if a database is genuinely
 * missing migration 0012 tables.
 */
import {
  CHANNEL_CATEGORIES,
  DEFAULT_COLLABORATION_PREFS,
  DEFAULT_ENGINEERING_PREFS,
  EVENT_TYPES,
  NETWORKING_GOALS,
  NETWORKING_MODES,
  PERSONAL_INTEREST_OPTIONS,
  SPACE_TYPES,
  TECHNICAL_INTEREST_OPTIONS,
  canInitiateDirectMessage,
  computeExplainableMatch,
  getRealtimeVoiceStatus,
  parseNaturalLanguageInterests,
  type AgeTier,
  type CollaborationPreferences,
  type EngineeringPreferences,
  type MessagePermission,
  type NetworkChannelCategory,
  type NetworkEventType,
  type NetworkProfileData,
  type PresenceStatus,
  type SpaceType,
} from '../../src/lib/ecoNetwork.ts';
import { isSafeHttpUrl } from '../../src/lib/validation.ts';
import { sha256Hex } from './crypto.ts';
import { isMissingSchemaError, isUniqueConstraintError, normalizeSlug, safeJsonParse } from './d1Compat.ts';
import { jsonResponse, readJsonBody } from './http.ts';
import { parseStringArray, toPublicUser, type UserRow } from './mappers.ts';
import { checkDistributedRateLimit } from './rateLimit.ts';
import type { D1Database, Env } from './types.ts';

type RequireAuthFn = () => Promise<{ user: UserRow; response: null } | { user: null; response: Response }>;
type OptionalUserFn = () => Promise<UserRow | null>;

async function checkNetworkUserRateLimit(
  db: D1Database,
  request: Request,
  env: Env,
  userId: string,
  bucket: string,
  maxRequests: number,
) {
  // Use a one-way identity digest as the limiter subject: raw user IDs never
  // enter rate_limit_events, and limits survive Worker isolate replacement.
  const subjectKey = await sha256Hex(`draftwork-network-user:${userId}`);
  const strictEnvironment = ['production', 'staging'].includes((env.ENVIRONMENT ?? '').toLowerCase());
  return checkDistributedRateLimit(
    db,
    request,
    { bucket, maxRequests, windowMs: 60 * 1000 },
    Date.now(),
    subjectKey,
    !strictEnvironment,
  );
}

interface NetworkProfileRow {
  user_id: string;
  technical_interests_json: string;
  personal_interests_json: string;
  engineering_preferences_json: string;
  natural_language_intro: string;
  current_explorations: string;
  projects_to_build: string;
  technologies_to_learn_json: string;
  topics_to_discuss_json: string;
  can_help_with_json: string;
  needs_help_with_json: string;
  networking_goals_json: string;
  networking_modes_json: string;
  collaboration_prefs_json: string;
  discoverable: number;
  personalization_enabled: number;
  allow_messages_from: MessagePermission;
  allow_connection_requests: number;
  presence_status: PresenceStatus;
  presence_visible: number;
  age_tier: AgeTier;
  updated_at: string;
}

interface ConnectionRow {
  id: string;
  requester_id: string;
  recipient_id: string;
  status: 'pending' | 'accepted' | 'declined' | 'withdrawn' | 'removed';
  intro_message: string;
  connection_context: string;
  created_at: string;
  updated_at: string;
}

interface DmConversationRow {
  id: string;
  kind: 'direct' | 'group' | 'project';
  title: string;
  project_id: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

interface DmParticipantRow {
  conversation_id: string;
  user_id: string;
  role: 'owner' | 'member';
  last_read_message_id: string | null;
  last_read_at: string | null;
  muted: number;
  archived: number;
  joined_at: string;
}

interface DmMessageRow {
  id: string;
  conversation_id: string;
  sender_id: string;
  reply_to_id: string | null;
  body: string;
  attachments_json: string;
  mentions_json: string;
  is_pinned: number;
  is_edited: number;
  is_deleted: number;
  client_message_id: string | null;
  created_at: string;
  updated_at: string;
}

interface SpaceRow {
  id: string;
  slug: string;
  name: string;
  description: string;
  space_type: SpaceType;
  visibility: 'public' | 'private' | 'invite_only';
  owner_id: string;
  org_id: string | null;
  project_id: string | null;
  tags_json: string;
  rules_text: string;
  welcome_message: string;
  created_at: string;
}

interface SpaceMemberRow {
  space_id: string;
  user_id: string;
  role: 'owner' | 'admin' | 'moderator' | 'member';
  status: 'active' | 'pending' | 'banned';
  joined_at: string;
}

interface ChannelRow {
  id: string;
  space_id: string;
  slug: string;
  name: string;
  category: NetworkChannelCategory;
  description: string;
  is_private: number;
  allowed_roles_json: string;
  topic_tags_json: string;
  voice_provider_status: string;
  position: number;
  created_at: string;
}

interface ChannelMessageRow {
  id: string;
  channel_id: string;
  space_id: string;
  sender_id: string;
  thread_root_id: string | null;
  reply_to_id: string | null;
  body: string;
  topic_tags_json: string;
  mentions_json: string;
  is_pinned: number;
  is_edited: number;
  is_deleted: number;
  client_message_id: string | null;
  created_at: string;
  updated_at: string;
}

interface EventRow {
  id: string;
  slug: string;
  title: string;
  description: string;
  event_type: NetworkEventType;
  host_user_id: string;
  space_id: string | null;
  channel_id: string | null;
  project_id: string | null;
  tags_json: string;
  starts_at: string;
  ends_at: string | null;
  timezone: string;
  meeting_url: string | null;
  max_attendees: number | null;
  status: 'scheduled' | 'live' | 'completed' | 'cancelled';
  created_at: string;
}

interface EventRegistrationRow {
  event_id: string;
  user_id: string;
  status: 'going' | 'interested' | 'attended' | 'cancelled';
  reminder_enabled: number;
  registered_at: string;
}

interface NetworkReportRow {
  id: string;
  reporter_id: string;
  target_type: 'user' | 'dm_message' | 'channel_message' | 'space' | 'event' | 'match';
  target_id: string;
  reason: string;
  details: string;
  status: 'open' | 'reviewing' | 'resolved' | 'dismissed';
  resolution_note: string;
  resolved_by: string | null;
  created_at: string;
  resolved_at: string | null;
}

function nowIso(): string {
  return new Date().toISOString();
}

function randomHex(bytes: number): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

function randomBase64Url(bytes: number): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  let binary = '';
  for (const b of arr) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function matchPath(pathname: string, pattern: RegExp): string[] | null {
  const match = pathname.match(pattern);
  if (!match) return null;
  try {
    return match.slice(1).map((segment) => decodeURIComponent(segment));
  } catch {
    return null;
  }
}

function cleanStringList(input: unknown, maxItems = 25, maxLen = 60): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of input) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim().slice(0, maxLen);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= maxItems) break;
  }
  return out;
}

function extractMentions(body: string): string[] {
  const matches = body.match(/@([a-z0-9_-]{2,32})/gi) ?? [];
  return [...new Set(matches.map((m) => m.slice(1).toLowerCase()))].slice(0, 10);
}

function migrationPendingResponse(request: Request, env: Env, feature: string): Response {
  return jsonResponse(
    {
      error: `${feature} requires D1 migration 0012 (Draftwork Network), which has not been applied to this database yet.`,
      status: 'migration_pending',
      requiredMigration: '0012_v5_draftwork_network.sql',
    },
    501,
    request,
    env,
    { noStore: true },
  );
}

function defaultProfile(userId: string, updatedAt = nowIso()): NetworkProfileData {
  return {
    userId,
    technicalInterests: [],
    personalInterests: [],
    engineeringPreferences: { ...DEFAULT_ENGINEERING_PREFS },
    naturalLanguageIntro: '',
    currentExplorations: '',
    projectsToBuild: '',
    technologiesToLearn: [],
    topicsToDiscuss: [],
    canHelpWith: [],
    needsHelpWith: [],
    networkingGoals: [],
    networkingModes: [],
    collaborationPreferences: { ...DEFAULT_COLLABORATION_PREFS },
    discoverable: true,
    personalizationEnabled: true,
    allowMessagesFrom: 'connections',
    allowConnectionRequests: true,
    presenceStatus: 'offline',
    presenceVisible: true,
    ageTier: 'unset',
    updatedAt,
  };
}

function rowToProfile(row: NetworkProfileRow): NetworkProfileData {
  const eng = safeJsonParse<Partial<EngineeringPreferences>>(row.engineering_preferences_json, {});
  const col = safeJsonParse<Partial<CollaborationPreferences>>(row.collaboration_prefs_json, {});
  return {
    userId: row.user_id,
    technicalInterests: safeJsonParse<string[]>(row.technical_interests_json, []),
    personalInterests: safeJsonParse<string[]>(row.personal_interests_json, []),
    engineeringPreferences: { ...DEFAULT_ENGINEERING_PREFS, ...eng },
    naturalLanguageIntro: row.natural_language_intro ?? '',
    currentExplorations: row.current_explorations ?? '',
    projectsToBuild: row.projects_to_build ?? '',
    technologiesToLearn: safeJsonParse<string[]>(row.technologies_to_learn_json, []),
    topicsToDiscuss: safeJsonParse<string[]>(row.topics_to_discuss_json, []),
    canHelpWith: safeJsonParse<string[]>(row.can_help_with_json, []),
    needsHelpWith: safeJsonParse<string[]>(row.needs_help_with_json, []),
    networkingGoals: safeJsonParse<string[]>(row.networking_goals_json, []),
    networkingModes: safeJsonParse<string[]>(row.networking_modes_json, []),
    collaborationPreferences: { ...DEFAULT_COLLABORATION_PREFS, ...col },
    discoverable: row.discoverable === 1,
    personalizationEnabled: row.personalization_enabled === 1,
    allowMessagesFrom: row.allow_messages_from ?? 'connections',
    allowConnectionRequests: row.allow_connection_requests === 1,
    presenceStatus: row.presence_status ?? 'offline',
    presenceVisible: row.presence_visible === 1,
    ageTier: row.age_tier ?? 'unset',
    updatedAt: row.updated_at,
  };
}

function publicPresence(p: NetworkProfileData): PresenceStatus {
  if (!p.presenceVisible || p.presenceStatus === 'invisible') return 'offline';
  return p.presenceStatus;
}

function serializeMiniUser(u: UserRow | undefined, profile?: NetworkProfileData) {
  if (!u || u.deactivated_at) return null;
  return {
    id: u.id,
    username: u.username,
    displayName: u.display_name,
    bio: u.bio ?? '',
    avatarUrl: u.avatar_url ?? null,
    skills: parseStringArray(u.skills_json),
    availability: u.availability ?? 'open',
    presence: profile ? publicPresence(profile) : 'offline',
    isDemo: u.is_demo === 1,
  };
}

async function getProfileForUser(db: D1Database, userId: string): Promise<NetworkProfileData> {
  const row = await db
    .prepare('SELECT * FROM network_profiles WHERE user_id = ?')
    .bind(userId)
    .first<NetworkProfileRow>();
  return row ? rowToProfile(row) : defaultProfile(userId);
}

async function getUsersByIds(db: D1Database, ids: string[]): Promise<Map<string, UserRow>> {
  const unique = [...new Set(ids.filter(Boolean))];
  const map = new Map<string, UserRow>();
  if (unique.length === 0) return map;
  const chunkSize = 80;
  for (let i = 0; i < unique.length; i += chunkSize) {
    const chunk = unique.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => '?').join(', ');
    const res = await db
      .prepare(`SELECT * FROM users WHERE id IN (${placeholders})`)
      .bind(...chunk)
      .all<UserRow>();
    for (const row of res.results) {
      map.set(row.id, row);
    }
  }
  return map;
}

async function getProfilesByIds(db: D1Database, ids: string[]): Promise<Map<string, NetworkProfileData>> {
  const unique = [...new Set(ids.filter(Boolean))];
  const map = new Map<string, NetworkProfileData>();
  if (unique.length === 0) return map;
  const chunkSize = 80;
  for (let i = 0; i < unique.length; i += chunkSize) {
    const chunk = unique.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => '?').join(', ');
    const res = await db
      .prepare(`SELECT * FROM network_profiles WHERE user_id IN (${placeholders})`)
      .bind(...chunk)
      .all<NetworkProfileRow>();
    for (const row of res.results) {
      map.set(row.user_id, rowToProfile(row));
    }
  }
  return map;
}

async function findActiveUserByUsername(db: D1Database, username: string): Promise<UserRow | null> {
  return db
    .prepare('SELECT * FROM users WHERE LOWER(username) = LOWER(?) AND deactivated_at IS NULL')
    .bind(username.trim())
    .first<UserRow>();
}

async function isBlockedBetween(db: D1Database, userA: string, userB: string): Promise<boolean> {
  if (!userA || !userB || userA === userB) return false;
  const row = await db
    .prepare(
      `SELECT 1 AS blocked FROM network_blocks
       WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)
       LIMIT 1`,
    )
    .bind(userA, userB, userB, userA)
    .first<{ blocked: number }>();
  return Boolean(row);
}

async function findConnectionBetween(db: D1Database, userA: string, userB: string): Promise<ConnectionRow | null> {
  return db
    .prepare(
      `SELECT * FROM network_connections
       WHERE (requester_id = ? AND recipient_id = ?) OR (requester_id = ? AND recipient_id = ?)
       ORDER BY updated_at DESC
       LIMIT 1`,
    )
    .bind(userA, userB, userB, userA)
    .first<ConnectionRow>();
}

async function getAcceptedConnectionIds(db: D1Database, userId: string): Promise<Set<string>> {
  const res = await db
    .prepare(
      `SELECT requester_id, recipient_id FROM network_connections
       WHERE status = 'accepted' AND (requester_id = ? OR recipient_id = ?)`,
    )
    .bind(userId, userId)
    .all<{ requester_id: string; recipient_id: string }>();
  const set = new Set<string>();
  for (const r of res.results) {
    set.add(r.requester_id === userId ? r.recipient_id : r.requester_id);
  }
  return set;
}

async function getMutualCount(db: D1Database, userA: string, userB: string): Promise<number> {
  const [setA, setB] = await Promise.all([
    getAcceptedConnectionIds(db, userA),
    getAcceptedConnectionIds(db, userB),
  ]);
  let count = 0;
  for (const id of setA) {
    if (setB.has(id)) count += 1;
  }
  return count;
}

async function shareActiveSpace(db: D1Database, userA: string, userB: string): Promise<string[]> {
  const res = await db
    .prepare(
      `SELECT s.name FROM network_spaces s
       JOIN network_space_members m1 ON m1.space_id = s.id AND m1.user_id = ? AND m1.status = 'active'
       JOIN network_space_members m2 ON m2.space_id = s.id AND m2.user_id = ? AND m2.status = 'active'`,
    )
    .bind(userA, userB)
    .all<{ name: string }>();
  return res.results.map((r) => r.name);
}

async function getSpaceMember(db: D1Database, spaceId: string, userId: string): Promise<SpaceMemberRow | null> {
  return db
    .prepare('SELECT * FROM network_space_members WHERE space_id = ? AND user_id = ?')
    .bind(spaceId, userId)
    .first<SpaceMemberRow>();
}

/** Project conversation access follows current project membership, not stale DM membership. */
async function canAccessProjectConversation(
  db: D1Database,
  conversationId: string,
  userId: string,
): Promise<boolean> {
  const conversation = await db.prepare(
    'SELECT kind, project_id FROM dm_conversations WHERE id = ?',
  ).bind(conversationId).first<{ kind: string; project_id: string | null }>();
  if (!conversation) return false;
  if (conversation.kind !== 'project') return true;
  if (!conversation.project_id) return false;

  const project = await db.prepare(
    'SELECT owner_id FROM projects WHERE id = ?',
  ).bind(conversation.project_id).first<{ owner_id: string }>();
  if (!project) return false;
  if (project.owner_id === userId) return true;
  const membership = await db.prepare(
    `SELECT 1 AS ok FROM project_members
     WHERE project_id = ? AND user_id = ? AND membership_status = 'active'
     LIMIT 1`,
  ).bind(conversation.project_id, userId).first<{ ok: number }>();
  return Boolean(membership);
}

function canAccessChannel(
  channel: ChannelRow,
  space: SpaceRow,
  member: SpaceMemberRow | null,
): boolean {
  if (space.visibility !== 'public' && (!member || member.status !== 'active')) {
    return false;
  }
  if (channel.is_private === 1) {
    if (!member || member.status !== 'active') return false;
    const allowedRoles = safeJsonParse<string[]>(channel.allowed_roles_json, ['owner', 'admin', 'moderator']);
    return allowedRoles.includes(member.role);
  }
  return true;
}

function serializeSpace(row: SpaceRow, memberCount = 0, channelCount = 0, myMember?: SpaceMemberRow | null) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    spaceType: row.space_type,
    visibility: row.visibility,
    ownerId: row.owner_id,
    orgId: row.org_id,
    projectId: row.project_id,
    tags: safeJsonParse<string[]>(row.tags_json, []),
    rulesText: row.rules_text,
    welcomeMessage: row.welcome_message,
    createdAt: row.created_at,
    memberCount,
    channelCount,
    myRole: myMember?.status === 'active' ? myMember.role : null,
    myStatus: myMember?.status ?? null,
  };
}

function serializeChannel(row: ChannelRow) {
  return {
    id: row.id,
    spaceId: row.space_id,
    slug: row.slug,
    name: row.name,
    category: row.category,
    description: row.description,
    isPrivate: row.is_private === 1,
    allowedRoles: safeJsonParse<string[]>(row.allowed_roles_json, ['owner', 'admin', 'moderator', 'member']),
    topicTags: safeJsonParse<string[]>(row.topic_tags_json, []),
    voiceProviderStatus: row.voice_provider_status || 'unconfigured',
    position: row.position,
    createdAt: row.created_at,
  };
}

function serializeConnection(row: ConnectionRow) {
  return {
    id: row.id,
    requesterId: row.requester_id,
    recipientId: row.recipient_id,
    status: row.status,
    introMessage: row.intro_message,
    connectionContext: row.connection_context,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function serializeConversation(row: DmConversationRow) {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    projectId: row.project_id,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function serializeEvent(row: EventRow) {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    eventType: row.event_type,
    hostUserId: row.host_user_id,
    spaceId: row.space_id,
    channelId: row.channel_id,
    projectId: row.project_id,
    tags: safeJsonParse<string[]>(row.tags_json, []),
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    timezone: row.timezone,
    meetingUrl: row.meeting_url,
    maxAttendees: row.max_attendees,
    status: row.status,
    createdAt: row.created_at,
  };
}

/** Filter event records through the visibility rules of every linked resource. */
async function filterVisibleNetworkEvents(
  db: D1Database,
  events: EventRow[],
  viewer: UserRow | null,
): Promise<EventRow[]> {
  if (events.length === 0) return [];

  const channelIds = [...new Set(events.map((event) => event.channel_id).filter((id): id is string => Boolean(id)))];
  const channelRows = channelIds.length > 0
    ? await db.prepare(
        `SELECT * FROM network_channels WHERE id IN (${channelIds.map(() => '?').join(', ')})`,
      ).bind(...channelIds).all<ChannelRow>()
    : { results: [] as ChannelRow[] };
  const channelsById = new Map(channelRows.results.map((channel) => [channel.id, channel]));

  const spaceIds = [...new Set([
    ...events.map((event) => event.space_id).filter((id): id is string => Boolean(id)),
    ...channelRows.results.map((channel) => channel.space_id),
  ])];
  const spaceRows = spaceIds.length > 0
    ? await db.prepare(
        `SELECT * FROM network_spaces WHERE id IN (${spaceIds.map(() => '?').join(', ')})`,
      ).bind(...spaceIds).all<SpaceRow>()
    : { results: [] as SpaceRow[] };
  const spacesById = new Map(spaceRows.results.map((space) => [space.id, space]));

  const spaceMemberships = viewer && spaceIds.length > 0
    ? await db.prepare(
        `SELECT * FROM network_space_members
         WHERE user_id = ? AND status = 'active'
           AND space_id IN (${spaceIds.map(() => '?').join(', ')})`,
      ).bind(viewer.id, ...spaceIds).all<SpaceMemberRow>()
    : { results: [] as SpaceMemberRow[] };
  const membershipsBySpace = new Map(spaceMemberships.results.map((member) => [member.space_id, member]));

  const projectIds = [...new Set(events.map((event) => event.project_id).filter((id): id is string => Boolean(id)))];
  const projectRows = projectIds.length > 0
    ? await db.prepare(
        `SELECT id, owner_id, is_draft FROM projects WHERE id IN (${projectIds.map(() => '?').join(', ')})`,
      ).bind(...projectIds).all<{ id: string; owner_id: string; is_draft: number }>()
    : { results: [] as Array<{ id: string; owner_id: string; is_draft: number }> };
  const projectsById = new Map(projectRows.results.map((project) => [project.id, project]));

  const projectMemberships = viewer && projectIds.length > 0
    ? await db.prepare(
        `SELECT project_id FROM project_members
         WHERE user_id = ? AND membership_status = 'active'
           AND project_id IN (${projectIds.map(() => '?').join(', ')})`,
      ).bind(viewer.id, ...projectIds).all<{ project_id: string }>()
    : { results: [] as Array<{ project_id: string }> };
  const activeProjectIds = new Set(projectMemberships.results.map((member) => member.project_id));
  const isPrivileged = viewer?.platform_role === 'admin' || viewer?.platform_role === 'moderator';

  return events.filter((event) => {
    const channel = event.channel_id ? channelsById.get(event.channel_id) : null;
    if (event.channel_id && !channel) return false;
    if (channel && event.space_id && channel.space_id !== event.space_id) return false;

    const linkedSpaceId = event.space_id ?? channel?.space_id ?? null;
    if (linkedSpaceId) {
      const space = spacesById.get(linkedSpaceId);
      if (!space) return false;
      const member = viewer ? membershipsBySpace.get(linkedSpaceId) ?? null : null;
      if (space.visibility !== 'public' && !member) return false;
      if (channel && !canAccessChannel(channel, space, member)) return false;
    }

    if (event.project_id) {
      const project = projectsById.get(event.project_id);
      if (!project) return false;
      if (
        project.is_draft === 1 &&
        (!viewer || (!isPrivileged && project.owner_id !== viewer.id && !activeProjectIds.has(project.id)))
      ) {
        return false;
      }
    }

    return true;
  });
}

/** Resource associations on an event are only valid for users who can access them. */
async function validateNetworkEventAssociations(
  db: D1Database,
  user: UserRow,
  spaceId: string | null,
  channelId: string | null,
  projectId: string | null,
): Promise<{ ok: true } | { ok: false; status: 400 | 403 | 404; error: string }> {
  let space: SpaceRow | null = null;
  let channel: ChannelRow | null = null;

  if (spaceId) {
    space = await db.prepare('SELECT * FROM network_spaces WHERE id = ?').bind(spaceId).first<SpaceRow>();
    if (!space) return { ok: false, status: 404, error: 'The linked Space was not found.' };
    const member = await getSpaceMember(db, space.id, user.id);
    if (!member || member.status !== 'active') {
      return { ok: false, status: 403, error: 'Join the linked Space before creating an event there.' };
    }
  }

  if (channelId) {
    channel = await db.prepare('SELECT * FROM network_channels WHERE id = ?').bind(channelId).first<ChannelRow>();
    if (!channel) return { ok: false, status: 404, error: 'The linked channel was not found.' };
    if (spaceId && channel.space_id !== spaceId) {
      return { ok: false, status: 400, error: 'The selected channel does not belong to the selected Space.' };
    }
    if (!space) {
      space = await db.prepare('SELECT * FROM network_spaces WHERE id = ?').bind(channel.space_id).first<SpaceRow>();
    }
    if (!space) return { ok: false, status: 404, error: 'The channel Space was not found.' };
    const member = await getSpaceMember(db, space.id, user.id);
    if (!member || member.status !== 'active' || !canAccessChannel(channel, space, member)) {
      return { ok: false, status: 403, error: 'You do not have permission to create an event in that channel.' };
    }
  }

  if (projectId) {
    const project = await db.prepare(
      'SELECT id, owner_id, is_draft FROM projects WHERE id = ?',
    ).bind(projectId).first<{ id: string; owner_id: string; is_draft: number }>();
    if (!project) return { ok: false, status: 404, error: 'The linked project was not found.' };
    const member = await db.prepare(
      "SELECT 1 AS ok FROM project_members WHERE project_id = ? AND user_id = ? AND membership_status = 'active' LIMIT 1",
    ).bind(projectId, user.id).first();
    const privileged = user.platform_role === 'admin' || user.platform_role === 'moderator';
    if (!privileged && project.owner_id !== user.id && !member) {
      return { ok: false, status: 403, error: 'You must own or actively belong to the linked project.' };
    }
    if (space?.project_id && space.project_id !== projectId) {
      return { ok: false, status: 400, error: 'The linked Space belongs to a different project.' };
    }
  }

  return { ok: true };
}

function serializeReport(row: NetworkReportRow) {
  return {
    id: row.id,
    reporterId: row.reporter_id,
    targetType: row.target_type,
    targetId: row.target_id,
    reason: row.reason,
    details: row.details,
    status: row.status,
    resolutionNote: row.resolution_note,
    resolvedBy: row.resolved_by,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  };
}

async function loadReactions(
  db: D1Database,
  table: 'dm_reactions' | 'network_channel_reactions',
  messageIds: string[],
): Promise<Map<string, Record<string, string[]>>> {
  const map = new Map<string, Record<string, string[]>>();
  if (messageIds.length === 0) return map;
  const chunkSize = 80;
  for (let i = 0; i < messageIds.length; i += chunkSize) {
    const chunk = messageIds.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => '?').join(', ');
    const res = await db
      .prepare(`SELECT message_id, user_id, emoji FROM ${table} WHERE message_id IN (${placeholders})`)
      .bind(...chunk)
      .all<{ message_id: string; user_id: string; emoji: string }>();
    for (const r of res.results) {
      let bucket = map.get(r.message_id);
      if (!bucket) {
        bucket = {};
        map.set(r.message_id, bucket);
      }
      if (!bucket[r.emoji]) bucket[r.emoji] = [];
      bucket[r.emoji].push(r.user_id);
    }
  }
  return map;
}

async function safePushNotification(
  db: D1Database,
  userId: string,
  type: 'invitation' | 'mention' | 'system',
  content: string,
  linkPath: string,
): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO notifications (id, user_id, type, content, link_path, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(crypto.randomUUID(), userId, type, content, linkPath, nowIso())
      .run();
  } catch {
    // Non-fatal: do not fail primary action if notification write fails
  }
}

async function safeRecordAudit(
  db: D1Database,
  actorId: string,
  action: string,
  targetType: string,
  targetId: string,
  summary: string,
): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO audit_logs (id, actor_user_id, project_id, action, target_type, target_id, metadata_json, created_at)
         VALUES (?, ?, NULL, ?, ?, ?, ?, ?)`,
      )
      .bind(crypto.randomUUID(), actorId, action, targetType, targetId, JSON.stringify({ summary }), nowIso())
      .run();
  } catch {
    // Ignore if audit_logs table is absent or write fails
  }
}

async function handleNetworkRouteInner(
  request: Request,
  env: Env,
  pathname: string,
  method: string,
  requireAuth: RequireAuthFn,
  getOptionalUser: OptionalUserFn,
): Promise<Response | null> {
  const db = env.DB;
  const url = new URL(request.url);
  const envMap = env as unknown as Record<string, string | undefined>;

  // ---- Static metadata & voice status ----
  if (pathname === '/api/network/meta' && method === 'GET') {
    return jsonResponse(
      {
        technicalInterests: TECHNICAL_INTEREST_OPTIONS,
        personalInterests: PERSONAL_INTEREST_OPTIONS,
        goals: NETWORKING_GOALS,
        modes: NETWORKING_MODES,
        spaceTypes: SPACE_TYPES,
        channelCategories: CHANNEL_CATEGORIES,
        eventTypes: EVENT_TYPES,
        realtimeVoice: getRealtimeVoiceStatus(envMap),
        storageAttachmentsConfigured: Boolean(env.R2_BUCKET),
      },
      200,
      request,
      env,
    );
  }

  if (pathname === '/api/network/voice/status' && method === 'GET') {
    return jsonResponse(getRealtimeVoiceStatus(envMap), 200, request, env, { noStore: true });
  }

  if (pathname === '/api/network/parse-interests' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody<{ text?: unknown }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const text = typeof body.data.text === 'string' ? body.data.text.slice(0, 1500) : '';
    return jsonResponse(parseNaturalLanguageInterests(text), 200, request, env, { noStore: true });
  }

  // ---- Networking Profiles ----
  if (pathname === '/api/network/profile/me' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const profile = await getProfileForUser(db, auth.user.id);
    return jsonResponse({ profile }, 200, request, env, { noStore: true });
  }

  if (pathname === '/api/network/profile/me' && method === 'PUT') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const bodyResult = await readJsonBody<Record<string, unknown>>(request);
    if (!bodyResult.ok) return jsonResponse({ error: bodyResult.error }, bodyResult.status, request, env, { noStore: true });
    const body = bodyResult.data;
    const p = await getProfileForUser(db, auth.user.id);
    const engRaw = (body.engineeringPreferences ?? {}) as Partial<EngineeringPreferences>;
    const colRaw = (body.collaborationPreferences ?? {}) as Partial<CollaborationPreferences>;

    const validBuild = ['from_scratch', 'existing_tools', 'balanced'];
    const validStyle = ['experimental', 'practical', 'balanced'];
    const validFocus = ['research', 'product', 'balanced'];
    const validLic = ['open_source', 'proprietary', 'balanced'];
    const validDomain = ['hardware', 'software', 'both'];
    const validWork = ['independent', 'team', 'both'];
    const validPresence: PresenceStatus[] = ['online', 'idle', 'dnd', 'offline', 'invisible'];
    const validMsgPerm: MessagePermission[] = ['everyone', 'connections', 'none'];
    const validAgeTier: AgeTier[] = ['adult', 'minor', 'unset'];

    const nextAgeTier: AgeTier = validAgeTier.includes(body.ageTier as AgeTier) ? (body.ageTier as AgeTier) : p.ageTier;
    let nextMsgPerm: MessagePermission = validMsgPerm.includes(body.allowMessagesFrom as MessagePermission)
      ? (body.allowMessagesFrom as MessagePermission)
      : p.allowMessagesFrom;
    if (nextAgeTier === 'minor' && nextMsgPerm === 'everyone') {
      nextMsgPerm = 'connections';
    }

    const updated: NetworkProfileData = {
      userId: auth.user.id,
      technicalInterests:
        body.technicalInterests !== undefined ? cleanStringList(body.technicalInterests, 30, 50) : p.technicalInterests,
      personalInterests:
        body.personalInterests !== undefined ? cleanStringList(body.personalInterests, 25, 50) : p.personalInterests,
      engineeringPreferences: {
        buildApproach: validBuild.includes(engRaw.buildApproach ?? '')
          ? engRaw.buildApproach!
          : p.engineeringPreferences.buildApproach,
        projectStyle: validStyle.includes(engRaw.projectStyle ?? '')
          ? engRaw.projectStyle!
          : p.engineeringPreferences.projectStyle,
        focus: validFocus.includes(engRaw.focus ?? '') ? engRaw.focus! : p.engineeringPreferences.focus,
        licensing: validLic.includes(engRaw.licensing ?? '') ? engRaw.licensing! : p.engineeringPreferences.licensing,
        domainLean: validDomain.includes(engRaw.domainLean ?? '')
          ? engRaw.domainLean!
          : p.engineeringPreferences.domainLean,
        workStyle: validWork.includes(engRaw.workStyle ?? '') ? engRaw.workStyle! : p.engineeringPreferences.workStyle,
        philosophyNote:
          typeof engRaw.philosophyNote === 'string'
            ? engRaw.philosophyNote.trim().slice(0, 300)
            : p.engineeringPreferences.philosophyNote,
        creativeInfluences:
          typeof engRaw.creativeInfluences === 'string'
            ? engRaw.creativeInfluences.trim().slice(0, 300)
            : p.engineeringPreferences.creativeInfluences,
      },
      naturalLanguageIntro:
        typeof body.naturalLanguageIntro === 'string'
          ? body.naturalLanguageIntro.trim().slice(0, 1200)
          : p.naturalLanguageIntro,
      currentExplorations:
        typeof body.currentExplorations === 'string'
          ? body.currentExplorations.trim().slice(0, 600)
          : p.currentExplorations,
      projectsToBuild:
        typeof body.projectsToBuild === 'string' ? body.projectsToBuild.trim().slice(0, 600) : p.projectsToBuild,
      technologiesToLearn:
        body.technologiesToLearn !== undefined ? cleanStringList(body.technologiesToLearn, 20, 50) : p.technologiesToLearn,
      topicsToDiscuss:
        body.topicsToDiscuss !== undefined ? cleanStringList(body.topicsToDiscuss, 20, 50) : p.topicsToDiscuss,
      canHelpWith: body.canHelpWith !== undefined ? cleanStringList(body.canHelpWith, 20, 50) : p.canHelpWith,
      needsHelpWith: body.needsHelpWith !== undefined ? cleanStringList(body.needsHelpWith, 20, 50) : p.needsHelpWith,
      networkingGoals:
        body.networkingGoals !== undefined ? cleanStringList(body.networkingGoals, 12, 40) : p.networkingGoals,
      networkingModes:
        body.networkingModes !== undefined ? cleanStringList(body.networkingModes, 8, 40) : p.networkingModes,
      collaborationPreferences: {
        teamSize: ['solo_pair', 'small_3_5', 'medium_6_10', 'flexible'].includes(colRaw.teamSize ?? '')
          ? colRaw.teamSize!
          : p.collaborationPreferences.teamSize,
        workingStyle: ['async_first', 'sync_heavy', 'hybrid'].includes(colRaw.workingStyle ?? '')
          ? colRaw.workingStyle!
          : p.collaborationPreferences.workingStyle,
        communicationStyle: ['direct_written', 'paired_sessions', 'flexible'].includes(colRaw.communicationStyle ?? '')
          ? colRaw.communicationStyle!
          : p.collaborationPreferences.communicationStyle,
        remotePreferred:
          typeof colRaw.remotePreferred === 'boolean'
            ? colRaw.remotePreferred
            : p.collaborationPreferences.remotePreferred,
        availabilityHours:
          typeof colRaw.availabilityHours === 'string'
            ? colRaw.availabilityHours.trim().slice(0, 60)
            : p.collaborationPreferences.availabilityHours,
        preferredTimezone:
          typeof colRaw.preferredTimezone === 'string'
            ? colRaw.preferredTimezone.trim().slice(0, 40)
            : p.collaborationPreferences.preferredTimezone,
        projectDuration: ['weekend', 'weeks', 'months', 'long_term', 'flexible'].includes(colRaw.projectDuration ?? '')
          ? colRaw.projectDuration!
          : p.collaborationPreferences.projectDuration,
        contributionRoles:
          colRaw.contributionRoles !== undefined
            ? cleanStringList(colRaw.contributionRoles, 10, 40)
            : p.collaborationPreferences.contributionRoles,
      },
      discoverable: typeof body.discoverable === 'boolean' ? body.discoverable : p.discoverable,
      personalizationEnabled:
        typeof body.personalizationEnabled === 'boolean' ? body.personalizationEnabled : p.personalizationEnabled,
      allowMessagesFrom: nextMsgPerm,
      allowConnectionRequests:
        typeof body.allowConnectionRequests === 'boolean' ? body.allowConnectionRequests : p.allowConnectionRequests,
      presenceStatus: validPresence.includes(body.presenceStatus as PresenceStatus)
        ? (body.presenceStatus as PresenceStatus)
        : p.presenceStatus,
      presenceVisible: typeof body.presenceVisible === 'boolean' ? body.presenceVisible : p.presenceVisible,
      ageTier: nextAgeTier,
      updatedAt: nowIso(),
    };

    await db
      .prepare(
        `INSERT INTO network_profiles (
           user_id, technical_interests_json, personal_interests_json, engineering_preferences_json,
           natural_language_intro, current_explorations, projects_to_build, technologies_to_learn_json,
           topics_to_discuss_json, can_help_with_json, needs_help_with_json, networking_goals_json,
           networking_modes_json, collaboration_prefs_json, discoverable, personalization_enabled,
           allow_messages_from, allow_connection_requests, presence_status, presence_visible, age_tier, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           technical_interests_json = excluded.technical_interests_json,
           personal_interests_json = excluded.personal_interests_json,
           engineering_preferences_json = excluded.engineering_preferences_json,
           natural_language_intro = excluded.natural_language_intro,
           current_explorations = excluded.current_explorations,
           projects_to_build = excluded.projects_to_build,
           technologies_to_learn_json = excluded.technologies_to_learn_json,
           topics_to_discuss_json = excluded.topics_to_discuss_json,
           can_help_with_json = excluded.can_help_with_json,
           needs_help_with_json = excluded.needs_help_with_json,
           networking_goals_json = excluded.networking_goals_json,
           networking_modes_json = excluded.networking_modes_json,
           collaboration_prefs_json = excluded.collaboration_prefs_json,
           discoverable = excluded.discoverable,
           personalization_enabled = excluded.personalization_enabled,
           allow_messages_from = excluded.allow_messages_from,
           allow_connection_requests = excluded.allow_connection_requests,
           presence_status = excluded.presence_status,
           presence_visible = excluded.presence_visible,
           age_tier = excluded.age_tier,
           updated_at = excluded.updated_at`,
      )
      .bind(
        updated.userId,
        JSON.stringify(updated.technicalInterests),
        JSON.stringify(updated.personalInterests),
        JSON.stringify(updated.engineeringPreferences),
        updated.naturalLanguageIntro,
        updated.currentExplorations,
        updated.projectsToBuild,
        JSON.stringify(updated.technologiesToLearn),
        JSON.stringify(updated.topicsToDiscuss),
        JSON.stringify(updated.canHelpWith),
        JSON.stringify(updated.needsHelpWith),
        JSON.stringify(updated.networkingGoals),
        JSON.stringify(updated.networkingModes),
        JSON.stringify(updated.collaborationPreferences),
        updated.discoverable ? 1 : 0,
        updated.personalizationEnabled ? 1 : 0,
        updated.allowMessagesFrom,
        updated.allowConnectionRequests ? 1 : 0,
        updated.presenceStatus,
        updated.presenceVisible ? 1 : 0,
        updated.ageTier,
        updated.updatedAt,
      )
      .run();

    return jsonResponse({ profile: updated }, 200, request, env, { noStore: true });
  }

  const profileMatch = matchPath(pathname, /^\/api\/network\/profiles\/([^/]+)$/);
  if (profileMatch && method === 'GET') {
    const target = await findActiveUserByUsername(db, profileMatch[0]);
    if (!target) {
      return jsonResponse({ error: 'Developer profile not found.' }, 404, request, env, { noStore: true });
    }
    const viewer = await getOptionalUser();
    if (viewer && (await isBlockedBetween(db, viewer.id, target.id))) {
      return jsonResponse({ error: 'Developer profile not found.' }, 404, request, env, { noStore: true });
    }
    const targetProfile = await getProfileForUser(db, target.id);
    if (!targetProfile.discoverable && viewer?.id !== target.id) {
      return jsonResponse(
        { error: 'This developer has limited networking profile visibility.' },
        403,
        request,
        env,
        { noStore: true },
      );
    }
    const viewerConn = viewer && viewer.id !== target.id ? await findConnectionBetween(db, viewer.id, target.id) : null;
    const isFollowing = viewer
      ? Boolean(
          await db
            .prepare('SELECT 1 AS ok FROM network_follows WHERE follower_id = ? AND target_user_id = ?')
            .bind(viewer.id, target.id)
            .first(),
        )
      : false;
    const mutualConnections = viewer && viewer.id !== target.id ? await getMutualCount(db, viewer.id, target.id) : 0;
    const sharedSpaceNames = viewer && viewer.id !== target.id ? await shareActiveSpace(db, viewer.id, target.id) : [];
    const viewerProfile = viewer ? await getProfileForUser(db, viewer.id) : null;
    const match =
      viewer && viewerProfile && viewer.id !== target.id
        ? computeExplainableMatch(
            {
              userId: viewer.id,
              skills: parseStringArray(viewer.skills_json),
              profile: viewerProfile,
              publicProjectTechs: [],
            },
            {
              userId: target.id,
              skills: parseStringArray(target.skills_json),
              profile: targetProfile,
              sharedSpaceNames,
              sharedProjectNames: [],
              publicProjectTechs: [],
            },
          )
        : null;

    return jsonResponse(
      {
        user: toPublicUser(target),
        networkProfile: {
          ...targetProfile,
          ageTier: undefined,
          presenceStatus: publicPresence(targetProfile),
        },
        relationship: viewer
          ? {
              connectionStatus: viewerConn?.status ?? 'none',
              connectionId: viewerConn?.id ?? null,
              direction: viewerConn ? (viewerConn.requester_id === viewer.id ? 'outgoing' : 'incoming') : null,
              following: isFollowing,
              mutualConnections,
              sharedCommunities: sharedSpaceNames,
              canMessage: canInitiateDirectMessage({
                senderId: viewer.id,
                recipientId: target.id,
                senderAgeTier: viewerProfile?.ageTier ?? 'unset',
                recipientAgeTier: targetProfile.ageTier,
                recipientAllowMessagesFrom: targetProfile.allowMessagesFrom,
                isConnected: viewerConn?.status === 'accepted',
                isBlocked: false,
                shareVerifiedCommunity: sharedSpaceNames.length > 0,
              }),
            }
          : null,
        match,
      },
      200,
      request,
      env,
      { noStore: Boolean(viewer) },
    );
  }

  // ---- People Discovery ----
  if (pathname === '/api/network/discover' && method === 'GET') {
    const viewer = await getOptionalUser();
    const mode = url.searchParams.get('mode') || 'all';
    const query = (url.searchParams.get('q') ?? '').trim().toLowerCase();
    const interest = (url.searchParams.get('interest') ?? '').trim().toLowerCase();
    const goal = (url.searchParams.get('goal') ?? '').trim().toLowerCase();
    const netMode = (url.searchParams.get('netMode') ?? '').trim().toLowerCase();

    const viewerProfile = viewer ? await getProfileForUser(db, viewer.id) : null;
    const usersRes = await db
      .prepare('SELECT * FROM users WHERE deactivated_at IS NULL ORDER BY created_at DESC LIMIT 100')
      .all<UserRow>();
    const candidateUsers = usersRes.results.filter((u) => !viewer || u.id !== viewer.id);
    const profilesMap = await getProfilesByIds(
      db,
      candidateUsers.map((u) => u.id),
    );

    const hiddenSet = new Set<string>();
    const blockedSet = new Set<string>();
    const followingSet = new Set<string>();
    const connMap = new Map<string, ConnectionRow>();
    if (viewer) {
      const [hRes, bRes, fRes, cRes] = await Promise.all([
        db
          .prepare('SELECT target_user_id FROM network_hidden_recommendations WHERE user_id = ?')
          .bind(viewer.id)
          .all<{ target_user_id: string }>(),
        db
          .prepare('SELECT blocker_id, blocked_id FROM network_blocks WHERE blocker_id = ? OR blocked_id = ?')
          .bind(viewer.id, viewer.id)
          .all<{ blocker_id: string; blocked_id: string }>(),
        db
          .prepare('SELECT target_user_id FROM network_follows WHERE follower_id = ?')
          .bind(viewer.id)
          .all<{ target_user_id: string }>(),
        db
          .prepare('SELECT * FROM network_connections WHERE requester_id = ? OR recipient_id = ?')
          .bind(viewer.id, viewer.id)
          .all<ConnectionRow>(),
      ]);
      for (const r of hRes.results) hiddenSet.add(r.target_user_id);
      for (const r of bRes.results) blockedSet.add(r.blocker_id === viewer.id ? r.blocked_id : r.blocker_id);
      for (const r of fRes.results) followingSet.add(r.target_user_id);
      for (const r of cRes.results) {
        const other = r.requester_id === viewer.id ? r.recipient_id : r.requester_id;
        if (!connMap.has(other) || connMap.get(other)!.updated_at < r.updated_at) connMap.set(other, r);
      }
    }

    const viewerAccepted = viewer ? await getAcceptedConnectionIds(db, viewer.id) : new Set<string>();
    const projectTechsRes = await db
      .prepare(
        `SELECT p.owner_id, ps.skill_name
         FROM projects p
         JOIN project_skills ps ON ps.project_id = p.id
         WHERE p.visibility = 'public' AND p.archived_at IS NULL AND ps.kind = 'technology'`,
      )
      .all<{ owner_id: string; skill_name: string }>();
    const techByOwner = new Map<string, string[]>();
    for (const r of projectTechsRes.results) {
      const arr = techByOwner.get(r.owner_id) ?? [];
      arr.push(r.skill_name);
      techByOwner.set(r.owner_id, arr);
    }

    const viewerTechs = viewer ? techByOwner.get(viewer.id) ?? [] : [];
    const viewerSkills = viewer ? parseStringArray(viewer.skills_json) : [];

    const filtered = candidateUsers.filter((u) => {
      if (blockedSet.has(u.id) || hiddenSet.has(u.id)) return false;
      const p = profilesMap.get(u.id) ?? defaultProfile(u.id);
      if (!p.discoverable) return false;
      const skills = parseStringArray(u.skills_json);
      if (query) {
        const hay = `${u.display_name} ${u.username} ${u.bio ?? ''} ${p.currentExplorations} ${p.technicalInterests.join(' ')} ${p.personalInterests.join(' ')} ${skills.join(' ')}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      if (interest) {
        const combined = [...p.technicalInterests, ...p.personalInterests, ...skills, ...p.topicsToDiscuss].map((s) =>
          s.toLowerCase(),
        );
        if (!combined.some((c) => c.includes(interest))) return false;
      }
      if (goal && !p.networkingGoals.some((g) => g.toLowerCase() === goal)) return false;
      if (netMode && !p.networkingModes.some((m) => m.toLowerCase() === netMode)) return false;
      if (mode === 'mentors' && !p.networkingModes.includes('mentorship') && p.canHelpWith.length === 0) return false;
      return true;
    });

    const people = await Promise.all(
      filtered.slice(0, 60).map(async (u) => {
        const p = profilesMap.get(u.id) ?? defaultProfile(u.id);
        const skills = parseStringArray(u.skills_json);
        const sharedSpaceNames = viewer ? await shareActiveSpace(db, viewer.id, u.id) : [];
        const personalizationOn = Boolean(viewer && viewerProfile?.personalizationEnabled);
        const match =
          personalizationOn && viewer && viewerProfile
            ? computeExplainableMatch(
                { userId: viewer.id, skills: viewerSkills, profile: viewerProfile, publicProjectTechs: viewerTechs },
                {
                  userId: u.id,
                  skills,
                  profile: p,
                  sharedSpaceNames,
                  sharedProjectNames: [],
                  publicProjectTechs: techByOwner.get(u.id) ?? [],
                },
              )
            : null;
        let mutualConnections = 0;
        if (viewer && viewerAccepted.size > 0) {
          const otherAccepted = await getAcceptedConnectionIds(db, u.id);
          for (const id of viewerAccepted) {
            if (otherAccepted.has(id)) mutualConnections += 1;
          }
        }
        const conn = connMap.get(u.id);
        return {
          user: serializeMiniUser(u, p)!,
          networkProfile: {
            technicalInterests: p.technicalInterests,
            personalInterests: p.personalInterests,
            currentExplorations: p.currentExplorations,
            projectsToBuild: p.projectsToBuild,
            canHelpWith: p.canHelpWith,
            needsHelpWith: p.needsHelpWith,
            networkingGoals: p.networkingGoals,
            networkingModes: p.networkingModes,
            engineeringPreferences: p.engineeringPreferences,
            preferredTimezone: p.collaborationPreferences.preferredTimezone,
            workingStyle: p.collaborationPreferences.workingStyle,
            remotePreferred: p.collaborationPreferences.remotePreferred,
            allowConnectionRequests: p.allowConnectionRequests,
          },
          relationship: viewer
            ? {
                connectionStatus: conn?.status ?? 'none',
                following: followingSet.has(u.id),
                mutualConnections,
              }
            : null,
          match,
        };
      }),
    );

    if (viewer && viewerProfile?.personalizationEnabled) {
      people.sort((a, b) => {
        const dmA = a.match?.dimensions;
        const dmB = b.match?.dimensions;
        if (!dmA || !dmB) return 0;
        if (mode === 'similar') return dmB.interestSimilarity - dmA.interestSimilarity;
        if (mode === 'complementary') return dmB.skillComplementarity - dmA.skillComplementarity;
        if (mode === 'collaborators') {
          return dmB.projectRelevance + dmB.collaborationFit - (dmA.projectRelevance + dmA.collaborationFit);
        }
        if (mode === 'goals') return dmB.goalCompatibility - dmA.goalCompatibility;
        const sumA =
          dmA.interestSimilarity + dmA.skillComplementarity + dmA.projectRelevance + dmA.goalCompatibility + dmA.collaborationFit;
        const sumB =
          dmB.interestSimilarity + dmB.skillComplementarity + dmB.projectRelevance + dmB.goalCompatibility + dmB.collaborationFit;
        return sumB - sumA;
      });
    }

    return jsonResponse(
      {
        people,
        personalizationEnabled: Boolean(viewerProfile?.personalizationEnabled),
        mode,
      },
      200,
      request,
      env,
      { noStore: Boolean(viewer) },
    );
  }

  const hideMatch = matchPath(pathname, /^\/api\/network\/recommendations\/([^/]+)\/hide$/);
  if (hideMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    await db
      .prepare(
        `INSERT INTO network_hidden_recommendations (user_id, target_user_id, reason, created_at)
         VALUES (?, ?, '', ?)
         ON CONFLICT(user_id, target_user_id) DO NOTHING`,
      )
      .bind(auth.user.id, hideMatch[0], nowIso())
      .run();
    return jsonResponse({ ok: true }, 200, request, env, { noStore: true });
  }

  const feedbackMatch = matchPath(pathname, /^\/api\/network\/recommendations\/([^/]+)\/feedback$/);
  if (feedbackMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody<{ feedbackType?: string; note?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const feedbackType = String(body.data.feedbackType ?? '');
    if (!['not_relevant', 'incorrect_match', 'helpful'].includes(feedbackType)) {
      return jsonResponse({ error: 'Invalid feedbackType.' }, 400, request, env, { noStore: true });
    }
    const note = typeof body.data.note === 'string' ? body.data.note.trim().slice(0, 400) : '';
    await db
      .prepare(
        `INSERT INTO network_match_feedback (id, user_id, target_user_id, feedback_type, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(crypto.randomUUID(), auth.user.id, feedbackMatch[0], feedbackType, note, nowIso())
      .run();
    return jsonResponse({ ok: true }, 201, request, env, { noStore: true });
  }

  const projCollabMatch = matchPath(pathname, /^\/api\/network\/projects\/([^/]+)\/collaborators$/);
  if (projCollabMatch && method === 'GET') {
    const project = await db
      .prepare('SELECT id, slug, name, owner_id FROM projects WHERE slug = ? AND archived_at IS NULL')
      .bind(projCollabMatch[0])
      .first<{ id: string; slug: string; name: string; owner_id: string }>();
    if (!project) {
      return jsonResponse({ error: 'Project not found.' }, 404, request, env, { noStore: true });
    }
    const [skillsRes, membersRes, linkedSpacesRes] = await Promise.all([
      db
        .prepare('SELECT skill_name FROM project_skills WHERE project_id = ?')
        .bind(project.id)
        .all<{ skill_name: string }>(),
      db
        .prepare("SELECT user_id FROM project_members WHERE project_id = ? AND membership_status = 'active'")
        .bind(project.id)
        .all<{ user_id: string }>(),
      db
        .prepare("SELECT id, slug, name, description, space_type FROM network_spaces WHERE project_id = ? AND visibility = 'public' LIMIT 10")
        .bind(project.id)
        .all<{ id: string; slug: string; name: string; description: string; space_type: string }>(),
    ]);
    const memberIds = new Set(membersRes.results.map((m) => m.user_id));
    memberIds.add(project.owner_id);
    const needSkills = skillsRes.results.map((s) => s.skill_name.toLowerCase());
    const usersRes = await db
      .prepare('SELECT * FROM users WHERE deactivated_at IS NULL LIMIT 50')
      .all<UserRow>();
    const profilesMap = await getProfilesByIds(
      db,
      usersRes.results.map((u) => u.id),
    );
    const suggestions = usersRes.results
      .filter((u) => !memberIds.has(u.id))
      .map((u) => {
        const p = profilesMap.get(u.id) ?? defaultProfile(u.id);
        if (!p.discoverable) return null;
        const userSkills = parseStringArray(u.skills_json);
        const matches = [...userSkills, ...p.technicalInterests, ...p.canHelpWith].filter((s) =>
          needSkills.includes(s.toLowerCase()),
        );
        return {
          user: serializeMiniUser(u, p),
          matchingSkills: [...new Set(matches)].slice(0, 6),
          availability: u.availability,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x && x.matchingSkills.length > 0))
      .slice(0, 8);
    return jsonResponse(
      {
        project: { id: project.id, slug: project.slug, name: project.name },
        suggestions,
        linkedSpaces: linkedSpacesRes.results.map((s) => ({
          id: s.id,
          slug: s.slug,
          name: s.name,
          description: s.description,
          spaceType: s.space_type,
        })),
      },
      200,
      request,
      env,
    );
  }

  // ---- Connections, Follows & Blocks ----
  if (pathname === '/api/network/connections' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const [connsRes, followsRes, blocksRes] = await Promise.all([
      db
        .prepare('SELECT * FROM network_connections WHERE requester_id = ? OR recipient_id = ? ORDER BY updated_at DESC')
        .bind(auth.user.id, auth.user.id)
        .all<ConnectionRow>(),
      db
        .prepare('SELECT target_user_id FROM network_follows WHERE follower_id = ?')
        .bind(auth.user.id)
        .all<{ target_user_id: string }>(),
      db
        .prepare('SELECT blocker_id, blocked_id FROM network_blocks WHERE blocker_id = ? OR blocked_id = ?')
        .bind(auth.user.id, auth.user.id)
        .all<{ blocker_id: string; blocked_id: string }>(),
    ]);

    const blockedByMe = new Set<string>();
    const blockedAny = new Set<string>();
    for (const b of blocksRes.results) {
      if (b.blocker_id === auth.user.id) {
        blockedByMe.add(b.blocked_id);
        blockedAny.add(b.blocked_id);
      } else {
        blockedAny.add(b.blocker_id);
      }
    }

    const userIds = [
      ...connsRes.results.map((c) => (c.requester_id === auth.user!.id ? c.recipient_id : c.requester_id)),
      ...followsRes.results.map((f) => f.target_user_id),
      ...blockedByMe,
    ];
    const [usersMap, profilesMap, myAccepted] = await Promise.all([
      getUsersByIds(db, userIds),
      getProfilesByIds(db, userIds),
      getAcceptedConnectionIds(db, auth.user.id),
    ]);

    const accepted: Array<Record<string, unknown>> = [];
    const incoming: Array<Record<string, unknown>> = [];
    const outgoing: Array<Record<string, unknown>> = [];

    for (const c of connsRes.results) {
      const otherId = c.requester_id === auth.user.id ? c.recipient_id : c.requester_id;
      if (blockedAny.has(otherId)) continue;
      const otherUser = serializeMiniUser(usersMap.get(otherId), profilesMap.get(otherId));
      if (!otherUser) continue;
      let mutualConnections = 0;
      if (myAccepted.size > 0) {
        const otherAcc = await getAcceptedConnectionIds(db, otherId);
        for (const id of myAccepted) if (otherAcc.has(id)) mutualConnections += 1;
      }
      const item = {
        ...serializeConnection(c),
        user: otherUser,
        mutualConnections,
      };
      if (c.status === 'accepted') accepted.push(item);
      else if (c.status === 'pending' && c.recipient_id === auth.user.id) incoming.push(item);
      else if (c.status === 'pending' && c.requester_id === auth.user.id) outgoing.push(item);
    }

    const following = followsRes.results
      .filter((f) => !blockedAny.has(f.target_user_id))
      .map((f) => serializeMiniUser(usersMap.get(f.target_user_id), profilesMap.get(f.target_user_id)))
      .filter(Boolean);

    const blocked = [...blockedByMe]
      .map((id) => usersMap.get(id))
      .filter((u): u is UserRow => Boolean(u))
      .map((u) => ({ userId: u.id, username: u.username, displayName: u.display_name }));

    return jsonResponse({ accepted, incoming, outgoing, following, blocked }, 200, request, env, { noStore: true });
  }

  if (pathname === '/api/network/connections/request' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const rl = await checkNetworkUserRateLimit(db, request, env, auth.user.id, 'net-conn', 20);
    if (rl.unavailable) {
      return jsonResponse({ error: 'Distributed rate-limit storage is unavailable.', code: 'RATE_LIMIT_STORAGE_UNAVAILABLE' }, 503, request, env, { noStore: true });
    }
    if (!rl.allowed) {
      return jsonResponse({ error: 'Too many connection requests sent recently. Please slow down.' }, 429, request, env, { noStore: true });
    }
    const body = await readJsonBody<{ username?: string; introMessage?: string; context?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const targetUsername = typeof body.data.username === 'string' ? body.data.username.trim().toLowerCase() : '';
    const target = targetUsername ? await findActiveUserByUsername(db, targetUsername) : null;
    if (!target) {
      return jsonResponse({ error: 'Developer not found.' }, 404, request, env, { noStore: true });
    }
    if (target.id === auth.user.id) {
      return jsonResponse({ error: 'You cannot connect with yourself.' }, 400, request, env, { noStore: true });
    }
    if (await isBlockedBetween(db, auth.user.id, target.id)) {
      return jsonResponse({ error: 'Cannot send a connection request to this account.' }, 403, request, env, { noStore: true });
    }
    const targetProfile = await getProfileForUser(db, target.id);
    if (!targetProfile.allowConnectionRequests) {
      return jsonResponse(
        { error: 'This developer is not accepting new connection requests right now.' },
        403,
        request,
        env,
        { noStore: true },
      );
    }

    const existing = await findConnectionBetween(db, auth.user.id, target.id);
    if (existing && (existing.status === 'pending' || existing.status === 'accepted')) {
      return jsonResponse({ error: `A connection already exists (${existing.status}).` }, 409, request, env, { noStore: true });
    }

    const introMessage = typeof body.data.introMessage === 'string' ? body.data.introMessage.trim().slice(0, 400) : '';
    const connectionContext = typeof body.data.context === 'string' ? body.data.context.trim().slice(0, 80) : '';
    const ts = nowIso();
    let rowId: string = crypto.randomUUID();
    if (existing) {
      rowId = existing.id;
      await db
        .prepare(
          `UPDATE network_connections
           SET requester_id = ?, recipient_id = ?, status = 'pending', intro_message = ?, connection_context = ?, updated_at = ?
           WHERE id = ?`,
        )
        .bind(auth.user.id, target.id, introMessage, connectionContext, ts, rowId)
        .run();
    } else {
      await db
        .prepare(
          `INSERT INTO network_connections (id, requester_id, recipient_id, status, intro_message, connection_context, created_at, updated_at)
           VALUES (?, ?, ?, 'pending', ?, ?, ?, ?)`,
        )
        .bind(rowId, auth.user.id, target.id, introMessage, connectionContext, ts, ts)
        .run();
    }
    await safePushNotification(
      db,
      target.id,
      'invitation',
      `${auth.user.display_name} sent you a connection request on Draftwork Network.`,
      '/network?tab=connections',
    );
    return jsonResponse(
      {
        connection: {
          id: rowId,
          requesterId: auth.user.id,
          recipientId: target.id,
          status: 'pending',
          introMessage,
          connectionContext,
          createdAt: ts,
          updatedAt: ts,
        },
      },
      201,
      request,
      env,
      { noStore: true },
    );
  }

  const connRespondMatch = matchPath(pathname, /^\/api\/network\/connections\/([^/]+)\/respond$/);
  if (connRespondMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const conn = await db
      .prepare('SELECT * FROM network_connections WHERE id = ?')
      .bind(connRespondMatch[0])
      .first<ConnectionRow>();
    if (!conn) {
      return jsonResponse({ error: 'Connection request not found.' }, 404, request, env, { noStore: true });
    }
    const body = await readJsonBody<{ action?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const action = String(body.data.action ?? '');
    const ts = nowIso();

    if (action === 'accept' || action === 'decline') {
      if (conn.recipient_id !== auth.user.id || conn.status !== 'pending') {
        return jsonResponse({ error: 'Only the recipient can respond to a pending request.' }, 403, request, env, { noStore: true });
      }
      const nextStatus = action === 'accept' ? 'accepted' : 'declined';
      await db
        .prepare("UPDATE network_connections SET status = ?, updated_at = ? WHERE id = ? AND status = 'pending'")
        .bind(nextStatus, ts, conn.id)
        .run();
      if (action === 'accept') {
        await safePushNotification(
          db,
          conn.requester_id,
          'system',
          `${auth.user.display_name} accepted your connection request.`,
          `/u/${auth.user.username}`,
        );
      }
      return jsonResponse({ connection: { ...serializeConnection(conn), status: nextStatus, updatedAt: ts } }, 200, request, env, { noStore: true });
    }

    if (action === 'withdraw') {
      if (conn.requester_id !== auth.user.id || conn.status !== 'pending') {
        return jsonResponse({ error: 'Only the sender can withdraw a pending request.' }, 403, request, env, { noStore: true });
      }
      await db
        .prepare("UPDATE network_connections SET status = 'withdrawn', updated_at = ? WHERE id = ? AND status = 'pending'")
        .bind(ts, conn.id)
        .run();
      return jsonResponse({ connection: { ...serializeConnection(conn), status: 'withdrawn', updatedAt: ts } }, 200, request, env, { noStore: true });
    }

    if (action === 'remove') {
      if (conn.requester_id !== auth.user.id && conn.recipient_id !== auth.user.id) {
        return jsonResponse({ error: 'Not authorized to remove this connection.' }, 403, request, env, { noStore: true });
      }
      await db
        .prepare("UPDATE network_connections SET status = 'removed', updated_at = ? WHERE id = ?")
        .bind(ts, conn.id)
        .run();
      return jsonResponse({ connection: { ...serializeConnection(conn), status: 'removed', updatedAt: ts } }, 200, request, env, { noStore: true });
    }

    return jsonResponse({ error: 'Action must be accept, decline, withdraw, or remove.' }, 400, request, env, { noStore: true });
  }

  const followMatch = matchPath(pathname, /^\/api\/network\/follow\/([^/]+)$/);
  if (followMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const target = await findActiveUserByUsername(db, followMatch[0]);
    if (!target || target.id === auth.user.id) {
      return jsonResponse({ error: 'Invalid follow target.' }, 400, request, env, { noStore: true });
    }
    if (await isBlockedBetween(db, auth.user.id, target.id)) {
      return jsonResponse({ error: 'Cannot follow a blocked account.' }, 403, request, env, { noStore: true });
    }
    const existing = await db
      .prepare('SELECT 1 AS ok FROM network_follows WHERE follower_id = ? AND target_user_id = ?')
      .bind(auth.user.id, target.id)
      .first();
    if (existing) {
      await db
        .prepare('DELETE FROM network_follows WHERE follower_id = ? AND target_user_id = ?')
        .bind(auth.user.id, target.id)
        .run();
      return jsonResponse({ following: false }, 200, request, env, { noStore: true });
    }
    await db
      .prepare('INSERT INTO network_follows (follower_id, target_user_id, created_at) VALUES (?, ?, ?)')
      .bind(auth.user.id, target.id, nowIso())
      .run();
    return jsonResponse({ following: true }, 200, request, env, { noStore: true });
  }

  const blockMatch = matchPath(pathname, /^\/api\/network\/block\/([^/]+)$/);
  if (blockMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const target = await findActiveUserByUsername(db, blockMatch[0]);
    if (!target || target.id === auth.user.id) {
      return jsonResponse({ error: 'Invalid block target.' }, 400, request, env, { noStore: true });
    }
    const ts = nowIso();
    await db.batch([
      db
        .prepare(
          `INSERT INTO network_blocks (blocker_id, blocked_id, reason, created_at)
           VALUES (?, ?, '', ?) ON CONFLICT(blocker_id, blocked_id) DO NOTHING`,
        )
        .bind(auth.user.id, target.id, ts),
      db
        .prepare(
          'DELETE FROM network_follows WHERE (follower_id = ? AND target_user_id = ?) OR (follower_id = ? AND target_user_id = ?)',
        )
        .bind(auth.user.id, target.id, target.id, auth.user.id),
      db
        .prepare(
          `UPDATE network_connections SET status = 'removed', updated_at = ?
           WHERE (requester_id = ? AND recipient_id = ?) OR (requester_id = ? AND recipient_id = ?)`,
        )
        .bind(ts, auth.user.id, target.id, target.id, auth.user.id),
    ]);
    return jsonResponse({ blocked: true, username: target.username }, 200, request, env, { noStore: true });
  }

  if (blockMatch && method === 'DELETE') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const target = await findActiveUserByUsername(db, blockMatch[0]);
    if (target) {
      await db
        .prepare('DELETE FROM network_blocks WHERE blocker_id = ? AND blocked_id = ?')
        .bind(auth.user.id, target.id)
        .run();
    }
    return jsonResponse({ blocked: false }, 200, request, env, { noStore: true });
  }

  // ---- Direct & Group Messaging ----
  if (pathname === '/api/network/conversations' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const myParts = await db
      .prepare('SELECT * FROM dm_participants WHERE user_id = ?')
      .bind(auth.user.id)
      .all<DmParticipantRow>();
    if (myParts.results.length === 0) {
      return jsonResponse({ conversations: [] }, 200, request, env, { noStore: true });
    }

    // SQLite/D1 has a bounded bind-variable budget. Load memberships and message
    // summaries in small batches, then serialize from maps rather than issuing
    // two additional queries and a participant-array scan for every conversation.
    const convIds = [...new Set(myParts.results.map((part) => part.conversation_id))];
    const convRows: DmConversationRow[] = [];
    const allParticipantRows: DmParticipantRow[] = [];
    const lastMessageByConversation = new Map<string, DmMessageRow>();
    const unreadCountByConversation = new Map<string, number>();
    const batchSize = 80;

    for (let i = 0; i < convIds.length; i += batchSize) {
      const chunk = convIds.slice(i, i + batchSize);
      const placeholders = chunk.map(() => '?').join(', ');
      const [conversations, participants, lastMessages, unreadCounts, projectAccess] = await Promise.all([
        db.prepare(
          `SELECT * FROM dm_conversations
           WHERE id IN (${placeholders})
           ORDER BY updated_at DESC`,
        ).bind(...chunk).all<DmConversationRow>(),
        db.prepare(
          `SELECT * FROM dm_participants
           WHERE conversation_id IN (${placeholders})`,
        ).bind(...chunk).all<DmParticipantRow>(),
        db.prepare(
          `SELECT m.*
           FROM dm_messages m
           WHERE m.conversation_id IN (${placeholders})
             AND m.id = (
               SELECT latest.id FROM dm_messages latest
               WHERE latest.conversation_id = m.conversation_id
               ORDER BY latest.created_at DESC, latest.id DESC
               LIMIT 1
             )`,
        ).bind(...chunk).all<DmMessageRow>(),
        db.prepare(
          `SELECT p.conversation_id, COUNT(m.id) AS cnt
           FROM dm_participants p
           JOIN dm_messages m
             ON m.conversation_id = p.conversation_id
            AND m.sender_id <> ?
            AND m.is_deleted = 0
            AND (p.last_read_at IS NULL OR m.created_at > p.last_read_at)
           WHERE p.user_id = ?
             AND p.conversation_id IN (${placeholders})
           GROUP BY p.conversation_id`,
        ).bind(auth.user.id, auth.user.id, ...chunk).all<{ conversation_id: string; cnt: number }>(),
        db.prepare(
          `SELECT c.id
           FROM dm_conversations c
           JOIN projects p ON p.id = c.project_id
           LEFT JOIN project_members pm
             ON pm.project_id = c.project_id
            AND pm.user_id = ?
            AND pm.membership_status = 'active'
           WHERE c.kind = 'project'
             AND c.id IN (${placeholders})
             AND (p.owner_id = ? OR pm.user_id IS NOT NULL)`,
        ).bind(auth.user.id, ...chunk, auth.user.id).all<{ id: string }>(),
      ]);
      const accessibleProjectIds = new Set(projectAccess.results.map((row) => row.id));
      convRows.push(...conversations.results.filter((conversation) =>
        conversation.kind !== 'project' || accessibleProjectIds.has(conversation.id),
      ));
      allParticipantRows.push(...participants.results);
      for (const message of lastMessages.results) lastMessageByConversation.set(message.conversation_id, message);
      for (const unread of unreadCounts.results) unreadCountByConversation.set(unread.conversation_id, Number(unread.cnt));
    }

    convRows.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    const allUserIds = allParticipantRows.map((part) => part.user_id);
    const [usersMap, profilesMap] = await Promise.all([
      getUsersByIds(db, allUserIds),
      getProfilesByIds(db, allUserIds),
    ]);
    const myPartByConv = new Map(myParts.results.map((part) => [part.conversation_id, part]));
    const participantsByConversation = new Map<string, DmParticipantRow[]>();
    for (const participant of allParticipantRows) {
      const bucket = participantsByConversation.get(participant.conversation_id) ?? [];
      bucket.push(participant);
      participantsByConversation.set(participant.conversation_id, bucket);
    }

    const summaries = convRows.map((conv) => {
      const myPart = myPartByConv.get(conv.id);
      if (!myPart) return null;
      const lastMsg = lastMessageByConversation.get(conv.id);
      const memberUsers = (participantsByConversation.get(conv.id) ?? [])
        .map((participant) => serializeMiniUser(usersMap.get(participant.user_id), profilesMap.get(participant.user_id)))
        .filter(Boolean);
      return {
        ...serializeConversation(conv),
        muted: myPart.muted === 1,
        archived: myPart.archived === 1,
        participants: memberUsers,
        lastMessage: lastMsg
          ? {
              body: lastMsg.is_deleted === 1 ? '[message deleted]' : lastMsg.body,
              senderId: lastMsg.sender_id,
              createdAt: lastMsg.created_at,
            }
          : null,
        unreadCount: unreadCountByConversation.get(conv.id) ?? 0,
      };
    }).filter((summary): summary is NonNullable<typeof summary> => summary !== null);

    return jsonResponse({ conversations: summaries }, 200, request, env, { noStore: true });
  }

  if (pathname === '/api/network/conversations' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody<{
      kind?: string;
      title?: string;
      projectId?: string;
      participantUsernames?: unknown;
    }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const kind = ['direct', 'group', 'project'].includes(String(body.data.kind))
      ? (String(body.data.kind) as 'direct' | 'group' | 'project')
      : 'direct';
    const usernames = cleanStringList(body.data.participantUsernames, 20, 40).map((u) => u.toLowerCase());
    if (usernames.length === 0) {
      return jsonResponse({ error: 'Specify at least one recipient username.' }, 400, request, env, { noStore: true });
    }

    const senderProfile = await getProfileForUser(db, auth.user.id);
    const targets: UserRow[] = [];
    for (const uname of usernames) {
      const target = await findActiveUserByUsername(db, uname);
      if (!target) {
        return jsonResponse({ error: `User @${uname} not found.` }, 404, request, env, { noStore: true });
      }
      if (target.id === auth.user.id) continue;
      if (targets.some((t) => t.id === target.id)) continue;
      const [targetProfile, blocked, conn, sharedSpaces] = await Promise.all([
        getProfileForUser(db, target.id),
        isBlockedBetween(db, auth.user.id, target.id),
        findConnectionBetween(db, auth.user.id, target.id),
        shareActiveSpace(db, auth.user.id, target.id),
      ]);
      const perm = canInitiateDirectMessage({
        senderId: auth.user.id,
        recipientId: target.id,
        senderAgeTier: senderProfile.ageTier,
        recipientAgeTier: targetProfile.ageTier,
        recipientAllowMessagesFrom: targetProfile.allowMessagesFrom,
        isConnected: conn?.status === 'accepted',
        isBlocked: blocked,
        shareVerifiedCommunity: sharedSpaces.length > 0,
      });
      if (!perm.allowed) {
        return jsonResponse({ error: perm.reason ?? 'Messaging this developer is restricted.' }, 403, request, env, { noStore: true });
      }
      targets.push(target);
    }

    if (targets.length === 0) {
      return jsonResponse({ error: 'Select another developer to message.' }, 400, request, env, { noStore: true });
    }

    if (kind === 'direct' && targets.length === 1) {
      const other = targets[0];
      const existing = await db
        .prepare(
          `SELECT c.* FROM dm_conversations c
           JOIN dm_participants p1 ON p1.conversation_id = c.id AND p1.user_id = ?
           JOIN dm_participants p2 ON p2.conversation_id = c.id AND p2.user_id = ?
           WHERE c.kind = 'direct'
             AND (SELECT COUNT(*) FROM dm_participants px WHERE px.conversation_id = c.id) = 2
           LIMIT 1`,
        )
        .bind(auth.user.id, other.id)
        .first<DmConversationRow>();
      if (existing) {
        return jsonResponse({ conversation: serializeConversation(existing), reused: true }, 200, request, env, { noStore: true });
      }
    }

    const projectId = typeof body.data.projectId === 'string' && body.data.projectId.trim() ? body.data.projectId.trim() : null;
    if (kind === 'project' && !projectId) {
      return jsonResponse({ error: 'A project must be selected for a project conversation.' }, 400, request, env, { noStore: true });
    }
    if (kind !== 'project' && projectId) {
      return jsonResponse({ error: 'A project can only be attached to a project conversation.' }, 400, request, env, { noStore: true });
    }
    if (kind === 'project' && projectId) {
      const project = await db.prepare(
        'SELECT id, owner_id FROM projects WHERE id = ?',
      ).bind(projectId).first<{ id: string; owner_id: string }>();
      if (!project) return jsonResponse({ error: 'The selected project was not found.' }, 404, request, env, { noStore: true });

      const participantIds = [auth.user.id, ...targets.map((target) => target.id)];
      const memberships = await db.prepare(
        `SELECT user_id FROM project_members
         WHERE project_id = ? AND membership_status = 'active'
           AND user_id IN (${participantIds.map(() => '?').join(', ')})`,
      ).bind(projectId, ...participantIds).all<{ user_id: string }>();
      const activeMembers = new Set(memberships.results.map((member) => member.user_id));
      activeMembers.add(project.owner_id);
      const isPlatformManager = auth.user.platform_role === 'admin' || auth.user.platform_role === 'moderator';
      const missingMembership = participantIds.filter((userId) => !activeMembers.has(userId));
      if (missingMembership.length > 0 && !isPlatformManager) {
        return jsonResponse({ error: 'Every participant must own or actively belong to the selected project.' }, 403, request, env, { noStore: true });
      }
    }

    const convId = crypto.randomUUID();
    const convKind: 'direct' | 'group' | 'project' = targets.length > 1 && kind === 'direct' ? 'group' : kind;
    const title = typeof body.data.title === 'string' ? body.data.title.trim().slice(0, 80) : '';
    const ts = nowIso();

    const stmts = [
      db
        .prepare(
          `INSERT INTO dm_conversations (id, kind, title, project_id, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(convId, convKind, title, projectId, auth.user.id, ts, ts),
      db
        .prepare(
          `INSERT INTO dm_participants (conversation_id, user_id, role, last_read_message_id, last_read_at, muted, archived, joined_at)
           VALUES (?, ?, 'owner', NULL, ?, 0, 0, ?)`,
        )
        .bind(convId, auth.user.id, ts, ts),
      ...targets.map((t) =>
        db
          .prepare(
            `INSERT INTO dm_participants (conversation_id, user_id, role, last_read_message_id, last_read_at, muted, archived, joined_at)
             VALUES (?, ?, 'member', NULL, NULL, 0, 0, ?)`,
          )
          .bind(convId, t.id, ts),
      ),
    ];
    await db.batch(stmts);

    return jsonResponse(
      {
        conversation: {
          id: convId,
          kind: convKind,
          title,
          projectId,
          createdBy: auth.user.id,
          createdAt: ts,
          updatedAt: ts,
        },
      },
      201,
      request,
      env,
      { noStore: true },
    );
  }

  const convMessagesMatch = matchPath(pathname, /^\/api\/network\/conversations\/([^/]+)\/messages$/);
  if (convMessagesMatch && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const convId = convMessagesMatch[0];
    const part = await db
      .prepare('SELECT * FROM dm_participants WHERE conversation_id = ? AND user_id = ?')
      .bind(convId, auth.user.id)
      .first<DmParticipantRow>();
    if (!part) {
      return jsonResponse({ error: 'You are not a member of this conversation.' }, 403, request, env, { noStore: true });
    }
    if (!(await canAccessProjectConversation(db, convId, auth.user.id))) {
      return jsonResponse({ error: 'You must remain an active project member to access this conversation.' }, 403, request, env, { noStore: true });
    }
    const q = (url.searchParams.get('q') ?? '').trim();
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 50));
    const msgRes = q
      ? await db
          .prepare(
            `SELECT * FROM (
               SELECT * FROM dm_messages
               WHERE conversation_id = ? AND is_deleted = 0 AND LOWER(body) LIKE LOWER(?)
               ORDER BY created_at DESC LIMIT ?
             ) ORDER BY created_at ASC`,
          )
          .bind(convId, `%${q}%`, limit)
          .all<DmMessageRow>()
      : await db
          .prepare(
            `SELECT * FROM (
               SELECT * FROM dm_messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT ?
             ) ORDER BY created_at ASC`,
          )
          .bind(convId, limit)
          .all<DmMessageRow>();

    const [usersMap, profilesMap, reactionsMap] = await Promise.all([
      getUsersByIds(
        db,
        msgRes.results.map((m) => m.sender_id),
      ),
      getProfilesByIds(
        db,
        msgRes.results.map((m) => m.sender_id),
      ),
      loadReactions(
        db,
        'dm_reactions',
        msgRes.results.map((m) => m.id),
      ),
    ]);

    const messages = msgRes.results.map((m) => ({
      id: m.id,
      conversationId: m.conversation_id,
      senderId: m.sender_id,
      replyToId: m.reply_to_id,
      body: m.is_deleted === 1 ? '' : m.body,
      attachments: safeJsonParse(m.attachments_json, []),
      mentions: safeJsonParse<string[]>(m.mentions_json, []),
      isPinned: m.is_pinned === 1,
      isEdited: m.is_edited === 1,
      isDeleted: m.is_deleted === 1,
      clientMessageId: m.client_message_id,
      reactions: reactionsMap.get(m.id) ?? {},
      createdAt: m.created_at,
      updatedAt: m.updated_at,
      sender: serializeMiniUser(usersMap.get(m.sender_id), profilesMap.get(m.sender_id)),
    }));

    const latest = msgRes.results[msgRes.results.length - 1];
    if (latest) {
      await db
        .prepare('UPDATE dm_participants SET last_read_message_id = ?, last_read_at = ? WHERE conversation_id = ? AND user_id = ?')
        .bind(latest.id, latest.created_at, convId, auth.user.id)
        .run();
    }

    return jsonResponse({ messages }, 200, request, env, { noStore: true });
  }

  if (convMessagesMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const rl = await checkNetworkUserRateLimit(db, request, env, auth.user.id, 'net-dm', 40);
    if (rl.unavailable) {
      return jsonResponse({ error: 'Distributed rate-limit storage is unavailable.', code: 'RATE_LIMIT_STORAGE_UNAVAILABLE' }, 503, request, env, { noStore: true });
    }
    if (!rl.allowed) {
      return jsonResponse({ error: 'Rate limit exceeded. Please pause before sending more messages.' }, 429, request, env, { noStore: true });
    }
    const convId = convMessagesMatch[0];
    const [part, conv] = await Promise.all([
      db
        .prepare('SELECT * FROM dm_participants WHERE conversation_id = ? AND user_id = ?')
        .bind(convId, auth.user.id)
        .first<DmParticipantRow>(),
      db.prepare('SELECT * FROM dm_conversations WHERE id = ?').bind(convId).first<DmConversationRow>(),
    ]);
    if (!part || !conv) {
      return jsonResponse({ error: 'You are not a member of this conversation.' }, 403, request, env, { noStore: true });
    }
    if (!(await canAccessProjectConversation(db, convId, auth.user.id))) {
      return jsonResponse({ error: 'You must remain an active project member to access this conversation.' }, 403, request, env, { noStore: true });
    }
    const body = await readJsonBody<{ body?: string; replyToId?: string; clientMessageId?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const bodyText = typeof body.data.body === 'string' ? body.data.body.trim().slice(0, 4000) : '';
    if (!bodyText) {
      return jsonResponse({ error: 'Message body cannot be empty.' }, 400, request, env, { noStore: true });
    }
    const clientMessageId =
      typeof body.data.clientMessageId === 'string' && body.data.clientMessageId.trim()
        ? body.data.clientMessageId.trim().slice(0, 80)
        : null;
    if (clientMessageId) {
      const existing = await db
        .prepare('SELECT * FROM dm_messages WHERE conversation_id = ? AND client_message_id = ?')
        .bind(conv.id, clientMessageId)
        .first<DmMessageRow>();
      if (existing) {
        return jsonResponse(
          {
            message: {
              id: existing.id,
              conversationId: existing.conversation_id,
              senderId: existing.sender_id,
              replyToId: existing.reply_to_id,
              body: existing.is_deleted === 1 ? '' : existing.body,
              isPinned: existing.is_pinned === 1,
              isEdited: existing.is_edited === 1,
              isDeleted: existing.is_deleted === 1,
              reactions: {},
              createdAt: existing.created_at,
              updatedAt: existing.updated_at,
              sender: serializeMiniUser(auth.user),
            },
            deduplicated: true,
          },
          200,
          request,
          env,
          { noStore: true },
        );
      }
    }

    const otherPartsRes = await db
      .prepare('SELECT user_id, muted FROM dm_participants WHERE conversation_id = ? AND user_id <> ?')
      .bind(conv.id, auth.user.id)
      .all<{ user_id: string; muted: number }>();

    if (conv.kind === 'direct' && otherPartsRes.results[0]) {
      if (await isBlockedBetween(db, auth.user.id, otherPartsRes.results[0].user_id)) {
        return jsonResponse({ error: 'Messaging is unavailable due to an active block.' }, 403, request, env, { noStore: true });
      }
    }

    const msgId = crypto.randomUUID();
    const replyToId = typeof body.data.replyToId === 'string' && body.data.replyToId.trim() ? body.data.replyToId.trim() : null;
    const mentions = extractMentions(bodyText);
    const ts = nowIso();
    await db.batch([
      db
        .prepare(
          `INSERT INTO dm_messages (id, conversation_id, sender_id, reply_to_id, body, attachments_json, mentions_json, is_pinned, is_edited, is_deleted, client_message_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, '[]', ?, 0, 0, 0, ?, ?, ?)`,
        )
        .bind(msgId, conv.id, auth.user.id, replyToId, bodyText, JSON.stringify(mentions), clientMessageId, ts, ts),
      db.prepare('UPDATE dm_conversations SET updated_at = ? WHERE id = ?').bind(ts, conv.id),
      db
        .prepare('UPDATE dm_participants SET last_read_message_id = ?, last_read_at = ? WHERE conversation_id = ? AND user_id = ?')
        .bind(msgId, ts, conv.id, auth.user.id),
    ]);

    for (const op of otherPartsRes.results) {
      if (op.muted === 0) {
        await safePushNotification(
          db,
          op.user_id,
          'mention',
          `New message from ${auth.user.display_name} in Draftwork Network.`,
          `/network?tab=messages&conv=${conv.id}`,
        );
      }
    }

    return jsonResponse(
      {
        message: {
          id: msgId,
          conversationId: conv.id,
          senderId: auth.user.id,
          replyToId,
          body: bodyText,
          attachments: [],
          mentions,
          isPinned: false,
          isEdited: false,
          isDeleted: false,
          clientMessageId,
          reactions: {},
          createdAt: ts,
          updatedAt: ts,
          sender: serializeMiniUser(auth.user),
        },
      },
      201,
      request,
      env,
      { noStore: true },
    );
  }

  const dmPrefsMatch = matchPath(pathname, /^\/api\/network\/conversations\/([^/]+)\/preferences$/);
  if (dmPrefsMatch && method === 'PATCH') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const convId = dmPrefsMatch[0];
    const part = await db
      .prepare('SELECT * FROM dm_participants WHERE conversation_id = ? AND user_id = ?')
      .bind(convId, auth.user.id)
      .first<DmParticipantRow>();
    if (!part) {
      return jsonResponse({ error: 'Not a participant.' }, 403, request, env, { noStore: true });
    }
    if (!(await canAccessProjectConversation(db, convId, auth.user.id))) {
      return jsonResponse({ error: 'You must remain an active project member to access this conversation.' }, 403, request, env, { noStore: true });
    }
    const body = await readJsonBody<{ muted?: boolean; archived?: boolean }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const nextMuted = typeof body.data.muted === 'boolean' ? (body.data.muted ? 1 : 0) : part.muted;
    const nextArchived = typeof body.data.archived === 'boolean' ? (body.data.archived ? 1 : 0) : part.archived;
    await db
      .prepare('UPDATE dm_participants SET muted = ?, archived = ? WHERE conversation_id = ? AND user_id = ?')
      .bind(nextMuted, nextArchived, convId, auth.user.id)
      .run();
    return jsonResponse({ muted: nextMuted === 1, archived: nextArchived === 1 }, 200, request, env, { noStore: true });
  }

  const dmMsgMatch = matchPath(pathname, /^\/api\/network\/messages\/([^/]+)$/);
  if (dmMsgMatch && method === 'PATCH') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const msg = await db
      .prepare('SELECT * FROM dm_messages WHERE id = ?')
      .bind(dmMsgMatch[0])
      .first<DmMessageRow>();
    if (!msg) return jsonResponse({ error: 'Message not found.' }, 404, request, env, { noStore: true });
    if (!(await canAccessProjectConversation(db, msg.conversation_id, auth.user.id))) {
      return jsonResponse({ error: 'You must remain an active project member to access this conversation.' }, 403, request, env, { noStore: true });
    }
    if (msg.sender_id !== auth.user.id) {
      return jsonResponse({ error: 'Only the sender can edit this message.' }, 403, request, env, { noStore: true });
    }
    const body = await readJsonBody<{ body?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const nextBody = typeof body.data.body === 'string' ? body.data.body.trim().slice(0, 4000) : '';
    if (!nextBody) return jsonResponse({ error: 'Message body cannot be empty.' }, 400, request, env, { noStore: true });
    const ts = nowIso();
    await db
      .prepare('UPDATE dm_messages SET body = ?, is_edited = 1, updated_at = ? WHERE id = ?')
      .bind(nextBody, ts, msg.id)
      .run();
    return jsonResponse(
      {
        message: {
          id: msg.id,
          conversationId: msg.conversation_id,
          senderId: msg.sender_id,
          body: nextBody,
          isPinned: msg.is_pinned === 1,
          isEdited: true,
          isDeleted: msg.is_deleted === 1,
          createdAt: msg.created_at,
          updatedAt: ts,
        },
      },
      200,
      request,
      env,
      { noStore: true },
    );
  }

  if (dmMsgMatch && method === 'DELETE') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const msg = await db
      .prepare('SELECT * FROM dm_messages WHERE id = ?')
      .bind(dmMsgMatch[0])
      .first<DmMessageRow>();
    if (!msg) return jsonResponse({ error: 'Message not found.' }, 404, request, env, { noStore: true });
    if (!(await canAccessProjectConversation(db, msg.conversation_id, auth.user.id))) {
      return jsonResponse({ error: 'You must remain an active project member to access this conversation.' }, 403, request, env, { noStore: true });
    }
    if (msg.sender_id !== auth.user.id && auth.user.platform_role !== 'admin' && auth.user.platform_role !== 'moderator') {
      return jsonResponse({ error: 'Not allowed to delete this message.' }, 403, request, env, { noStore: true });
    }
    await db
      .prepare("UPDATE dm_messages SET is_deleted = 1, body = '', updated_at = ? WHERE id = ?")
      .bind(nowIso(), msg.id)
      .run();
    return jsonResponse({ ok: true }, 200, request, env, { noStore: true });
  }

  const dmReactMatch = matchPath(pathname, /^\/api\/network\/messages\/([^/]+)\/react$/);
  if (dmReactMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const msg = await db
      .prepare('SELECT id, conversation_id FROM dm_messages WHERE id = ?')
      .bind(dmReactMatch[0])
      .first<{ id: string; conversation_id: string }>();
    if (!msg) return jsonResponse({ error: 'Message not found.' }, 404, request, env, { noStore: true });
    const part = await db
      .prepare('SELECT 1 AS ok FROM dm_participants WHERE conversation_id = ? AND user_id = ?')
      .bind(msg.conversation_id, auth.user.id)
      .first();
    if (!part) return jsonResponse({ error: 'Not a participant in this conversation.' }, 403, request, env, { noStore: true });
    if (!(await canAccessProjectConversation(db, msg.conversation_id, auth.user.id))) {
      return jsonResponse({ error: 'You must remain an active project member to access this conversation.' }, 403, request, env, { noStore: true });
    }
    const body = await readJsonBody<{ emoji?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const emoji = typeof body.data.emoji === 'string' ? body.data.emoji.trim().slice(0, 8) : '';
    if (!emoji) return jsonResponse({ error: 'Emoji is required.' }, 400, request, env, { noStore: true });
    const existing = await db
      .prepare('SELECT 1 AS ok FROM dm_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?')
      .bind(msg.id, auth.user.id, emoji)
      .first();
    if (existing) {
      await db
        .prepare('DELETE FROM dm_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?')
        .bind(msg.id, auth.user.id, emoji)
        .run();
    } else {
      await db
        .prepare('INSERT INTO dm_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)')
        .bind(msg.id, auth.user.id, emoji, nowIso())
        .run();
    }
    const reactionsMap = await loadReactions(db, 'dm_reactions', [msg.id]);
    return jsonResponse({ reactions: reactionsMap.get(msg.id) ?? {} }, 200, request, env, { noStore: true });
  }

  const dmPinMatch = matchPath(pathname, /^\/api\/network\/messages\/([^/]+)\/pin$/);
  if (dmPinMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const msg = await db
      .prepare('SELECT id, conversation_id, is_pinned FROM dm_messages WHERE id = ?')
      .bind(dmPinMatch[0])
      .first<{ id: string; conversation_id: string; is_pinned: number }>();
    if (!msg) return jsonResponse({ error: 'Message not found.' }, 404, request, env, { noStore: true });
    const part = await db
      .prepare('SELECT 1 AS ok FROM dm_participants WHERE conversation_id = ? AND user_id = ?')
      .bind(msg.conversation_id, auth.user.id)
      .first();
    if (!part) return jsonResponse({ error: 'Not a participant in this conversation.' }, 403, request, env, { noStore: true });
    if (!(await canAccessProjectConversation(db, msg.conversation_id, auth.user.id))) {
      return jsonResponse({ error: 'You must remain an active project member to access this conversation.' }, 403, request, env, { noStore: true });
    }
    const nextPinned = msg.is_pinned === 1 ? 0 : 1;
    await db.prepare('UPDATE dm_messages SET is_pinned = ? WHERE id = ?').bind(nextPinned, msg.id).run();
    return jsonResponse({ isPinned: nextPinned === 1 }, 200, request, env, { noStore: true });
  }

  // ---- Spaces, Channels, Threads & Moderation ----
  if (pathname === '/api/network/spaces' && method === 'GET') {
    const viewer = await getOptionalUser();
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
    const spaceType = (url.searchParams.get('type') ?? '').trim();

    const spacesRes = await db.prepare('SELECT * FROM network_spaces ORDER BY created_at DESC LIMIT 100').all<SpaceRow>();
    const spaceIds = spacesRes.results.map((space) => space.id);
    if (spaceIds.length === 0) {
      return jsonResponse({ spaces: [] }, 200, request, env, { noStore: Boolean(viewer) });
    }
    const spacePlaceholders = spaceIds.map(() => '?').join(', ');
    const [memberCountsRes, myMembershipsRes, channelsRes] = await Promise.all([
      db.prepare(
        `SELECT space_id, COUNT(*) AS cnt FROM network_space_members
         WHERE status = 'active' AND space_id IN (${spacePlaceholders})
         GROUP BY space_id`,
      ).bind(...spaceIds).all<{ space_id: string; cnt: number }>(),
      viewer
        ? db.prepare(
            `SELECT * FROM network_space_members
             WHERE user_id = ? AND space_id IN (${spacePlaceholders})`,
          ).bind(viewer.id, ...spaceIds).all<SpaceMemberRow>()
        : Promise.resolve({ results: [] as SpaceMemberRow[] }),
      db.prepare(
        `SELECT space_id, COUNT(*) AS cnt FROM network_channels
         WHERE space_id IN (${spacePlaceholders})
         GROUP BY space_id`,
      ).bind(...spaceIds).all<{ space_id: string; cnt: number }>(),
    ]);

    const memCountMap = new Map(memberCountsRes.results.map((row) => [row.space_id, Number(row.cnt)]));
    const myMemberMap = new Map(myMembershipsRes.results.map((member) => [member.space_id, member]));
    const chCountMap = new Map(channelsRes.results.map((row) => [row.space_id, Number(row.cnt)]));

    const list = spacesRes.results
      .filter((s) => {
        const myMem = myMemberMap.get(s.id);
        if (s.visibility !== 'public' && (!myMem || myMem.status !== 'active')) return false;
        if (spaceType && s.space_type !== spaceType) return false;
        if (q) {
          const tags = safeJsonParse<string[]>(s.tags_json, []);
          const hay = `${s.name} ${s.description} ${tags.join(' ')}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .map((s) => serializeSpace(s, memCountMap.get(s.id) ?? 0, chCountMap.get(s.id) ?? 0, myMemberMap.get(s.id)));

    return jsonResponse({ spaces: list }, 200, request, env, { noStore: Boolean(viewer) });
  }

  if (pathname === '/api/network/spaces' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody<Record<string, unknown>>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const name = typeof body.data.name === 'string' ? body.data.name.trim().slice(0, 70) : '';
    if (name.length < 3) {
      return jsonResponse({ error: 'Space name must be at least 3 characters.' }, 400, request, env, { noStore: true });
    }
    const validTypes = SPACE_TYPES.map((t) => t.id);
    const spaceType: SpaceType = validTypes.includes(body.data.spaceType as SpaceType)
      ? (body.data.spaceType as SpaceType)
      : 'technology';
    const visibility: 'public' | 'private' | 'invite_only' = ['public', 'private', 'invite_only'].includes(
      String(body.data.visibility),
    )
      ? (String(body.data.visibility) as 'public' | 'private' | 'invite_only')
      : 'public';

    let slug = normalizeSlug(name) || `space-${randomHex(3)}`;
    const existingSlug = await db.prepare('SELECT 1 AS ok FROM network_spaces WHERE slug = ?').bind(slug).first();
    if (existingSlug) slug = `${slug.slice(0, 40)}-${randomHex(2)}`;

    const spaceId = crypto.randomUUID();
    const ts = nowIso();
    const description = typeof body.data.description === 'string' ? body.data.description.trim().slice(0, 500) : '';
    const tags = cleanStringList(body.data.tags, 10, 40);
    const rulesText =
      typeof body.data.rulesText === 'string' && body.data.rulesText.trim()
        ? body.data.rulesText.trim().slice(0, 1000)
        : 'Be respectful, share evidence, and keep conversations welcoming.';
    const welcomeMessage =
      typeof body.data.welcomeMessage === 'string' && body.data.welcomeMessage.trim()
        ? body.data.welcomeMessage.trim().slice(0, 400)
        : `Welcome to ${name}!`;
    const orgId = typeof body.data.orgId === 'string' && body.data.orgId.trim() ? body.data.orgId.trim() : null;
    const projectId =
      typeof body.data.projectId === 'string' && body.data.projectId.trim() ? body.data.projectId.trim() : null;

    const isPlatformManager = auth.user.platform_role === 'admin' || auth.user.platform_role === 'moderator';
    if (orgId) {
      const org = await db.prepare('SELECT id FROM organizations WHERE id = ?').bind(orgId).first<{ id: string }>();
      if (!org) return jsonResponse({ error: 'The linked organization was not found.' }, 404, request, env, { noStore: true });
      const orgRole = await db.prepare(
        "SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ? AND status = 'active' LIMIT 1",
      ).bind(orgId, auth.user.id).first<{ role: string }>();
      if (!isPlatformManager && orgRole?.role !== 'owner' && orgRole?.role !== 'admin') {
        return jsonResponse({ error: 'You must be an active organization owner or admin to link a Space.' }, 403, request, env, { noStore: true });
      }
    }
    if (projectId) {
      const project = await db.prepare(
        'SELECT id, owner_id FROM projects WHERE id = ?',
      ).bind(projectId).first<{ id: string; owner_id: string }>();
      if (!project) return jsonResponse({ error: 'The linked project was not found.' }, 404, request, env, { noStore: true });
      const projectRole = project.owner_id === auth.user.id
        ? 'owner'
        : (await db.prepare(
            "SELECT role FROM project_members WHERE project_id = ? AND user_id = ? AND membership_status = 'active' LIMIT 1",
          ).bind(projectId, auth.user.id).first<{ role: string }>())?.role;
      if (!isPlatformManager && projectRole !== 'owner' && projectRole !== 'maintainer') {
        return jsonResponse({ error: 'You must be an active project owner or maintainer to link a Space.' }, 403, request, env, { noStore: true });
      }
      if (orgId) {
        const linkedProject = await db.prepare(
          'SELECT 1 AS ok FROM organization_projects WHERE organization_id = ? AND project_id = ? LIMIT 1',
        ).bind(orgId, projectId).first<{ ok: number }>();
        if (!linkedProject) {
          return jsonResponse({ error: 'The selected project is not linked to the selected organization.' }, 400, request, env, { noStore: true });
        }
      }
    }

    const defaultChannels: Array<{ slug: string; name: string; category: NetworkChannelCategory; description: string }> = [
      { slug: 'general', name: 'general', category: 'general', description: 'General discussion and introductions' },
      { slug: 'technical', name: 'technical', category: 'technical', description: 'Deep technical discussions and architecture' },
      { slug: 'announcements', name: 'announcements', category: 'announcements', description: 'Community updates and events' },
    ];

    await db.batch([
      db
        .prepare(
          `INSERT INTO network_spaces (id, slug, name, description, space_type, visibility, owner_id, org_id, project_id, tags_json, rules_text, welcome_message, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(spaceId, slug, name, description, spaceType, visibility, auth.user.id, orgId, projectId, JSON.stringify(tags), rulesText, welcomeMessage, ts),
      db
        .prepare(
          `INSERT INTO network_space_members (space_id, user_id, role, status, joined_at)
           VALUES (?, ?, 'owner', 'active', ?)`,
        )
        .bind(spaceId, auth.user.id, ts),
      ...defaultChannels.map((c, idx) =>
        db
          .prepare(
            `INSERT INTO network_channels (id, space_id, slug, name, category, description, is_private, allowed_roles_json, topic_tags_json, voice_provider_status, position, created_at)
             VALUES (?, ?, ?, ?, ?, ?, 0, '["owner","admin","moderator","member"]', ?, 'unconfigured', ?, ?)`,
          )
          .bind(crypto.randomUUID(), spaceId, c.slug, c.name, c.category, c.description, JSON.stringify(tags.slice(0, 2)), idx, ts),
      ),
    ]);

    return jsonResponse(
      {
        space: serializeSpace(
          {
            id: spaceId,
            slug,
            name,
            description,
            space_type: spaceType,
            visibility,
            owner_id: auth.user.id,
            org_id: orgId,
            project_id: projectId,
            tags_json: JSON.stringify(tags),
            rules_text: rulesText,
            welcome_message: welcomeMessage,
            created_at: ts,
          },
          1,
          defaultChannels.length,
          { space_id: spaceId, user_id: auth.user.id, role: 'owner', status: 'active', joined_at: ts },
        ),
      },
      201,
      request,
      env,
      { noStore: true },
    );
  }

  const spaceDetailMatch = matchPath(pathname, /^\/api\/network\/spaces\/([^/]+)$/);
  if (spaceDetailMatch && method === 'GET') {
    const space = await db.prepare('SELECT * FROM network_spaces WHERE slug = ?').bind(spaceDetailMatch[0]).first<SpaceRow>();
    if (!space) return jsonResponse({ error: 'Space not found.' }, 404, request, env, { noStore: true });
    const viewer = await getOptionalUser();
    const myMem = viewer ? await getSpaceMember(db, space.id, viewer.id) : null;
    if (space.visibility !== 'public' && (!myMem || myMem.status !== 'active')) {
      return jsonResponse(
        { error: 'This space is private. Join with an invite to view channels.' },
        403,
        request,
        env,
        { noStore: true },
      );
    }
    const [chRes, memRes] = await Promise.all([
      db.prepare('SELECT * FROM network_channels WHERE space_id = ? ORDER BY position ASC, created_at ASC').bind(space.id).all<ChannelRow>(),
      db.prepare("SELECT * FROM network_space_members WHERE space_id = ? AND status = 'active'").bind(space.id).all<SpaceMemberRow>(),
    ]);
    const visibleChannels = chRes.results.filter((c) => canAccessChannel(c, space, myMem)).map(serializeChannel);
    const [usersMap, profilesMap] = await Promise.all([
      getUsersByIds(
        db,
        memRes.results.map((m) => m.user_id),
      ),
      getProfilesByIds(
        db,
        memRes.results.map((m) => m.user_id),
      ),
    ]);
    const members = memRes.results
      .map((m) => ({
        role: m.role,
        joinedAt: m.joined_at,
        user: serializeMiniUser(usersMap.get(m.user_id), profilesMap.get(m.user_id)),
      }))
      .filter((m) => m.user !== null);

    return jsonResponse(
      {
        space: serializeSpace(space, members.length, visibleChannels.length, myMem),
        myRole: myMem?.status === 'active' ? myMem.role : null,
        channels: visibleChannels,
        members,
      },
      200,
      request,
      env,
      { noStore: Boolean(viewer) },
    );
  }

  const spaceJoinMatch = matchPath(pathname, /^\/api\/network\/spaces\/([^/]+)\/join$/);
  if (spaceJoinMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const space = await db.prepare('SELECT * FROM network_spaces WHERE slug = ?').bind(spaceJoinMatch[0]).first<SpaceRow>();
    if (!space) return jsonResponse({ error: 'Space not found.' }, 404, request, env, { noStore: true });
    const existing = await getSpaceMember(db, space.id, auth.user.id);
    if (existing?.status === 'banned') {
      return jsonResponse({ error: 'You cannot join this space.' }, 403, request, env, { noStore: true });
    }
    if (existing?.status === 'active') {
      return jsonResponse({ status: 'active', role: existing.role }, 200, request, env, { noStore: true });
    }
    const body = await readJsonBody<{ inviteCode?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    if (space.visibility === 'invite_only') {
      const code = typeof body.data.inviteCode === 'string' ? body.data.inviteCode.trim() : '';
      const inv = code
        ? await db
            .prepare(
              `SELECT id, max_uses, uses_count, expires_at FROM network_space_invites
               WHERE space_id = ? AND code = ?`,
            )
            .bind(space.id, code)
            .first<{ id: string; max_uses: number; uses_count: number; expires_at: string | null }>()
        : null;
      const expired = inv?.expires_at ? Date.parse(inv.expires_at) < Date.now() : false;
      if (!inv || inv.uses_count >= inv.max_uses || expired) {
        return jsonResponse({ error: 'A valid invite code is required to join this space.' }, 403, request, env, { noStore: true });
      }
      const inviteClaim = await db
        .prepare(
          `UPDATE network_space_invites
           SET uses_count = uses_count + 1
           WHERE id = ?
             AND uses_count < max_uses
             AND (expires_at IS NULL OR expires_at > ?)`,
        )
        .bind(inv.id, nowIso())
        .run();
      if (Number(inviteClaim.meta?.changes ?? 0) !== 1) {
        return jsonResponse({ error: 'This invite code has reached its use limit or expired.' }, 403, request, env, { noStore: true });
      }
    }
    const nextStatus = space.visibility === 'private' ? 'pending' : 'active';
    if (existing) {
      await db
        .prepare('UPDATE network_space_members SET status = ? WHERE space_id = ? AND user_id = ?')
        .bind(nextStatus, space.id, auth.user.id)
        .run();
    } else {
      await db
        .prepare(
          `INSERT INTO network_space_members (space_id, user_id, role, status, joined_at)
           VALUES (?, ?, 'member', ?, ?)`,
        )
        .bind(space.id, auth.user.id, nextStatus, nowIso())
        .run();
    }
    return jsonResponse({ status: nextStatus }, 201, request, env, { noStore: true });
  }

  const spaceLeaveMatch = matchPath(pathname, /^\/api\/network\/spaces\/([^/]+)\/leave$/);
  if (spaceLeaveMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const space = await db.prepare('SELECT * FROM network_spaces WHERE slug = ?').bind(spaceLeaveMatch[0]).first<SpaceRow>();
    if (!space) return jsonResponse({ error: 'Space not found.' }, 404, request, env, { noStore: true });
    const existing = await getSpaceMember(db, space.id, auth.user.id);
    if (!existing) {
      return jsonResponse({ error: 'You are not a member of this space.' }, 404, request, env, { noStore: true });
    }
    if (existing.role === 'owner') {
      return jsonResponse({ error: 'Space owners cannot leave without transferring ownership.' }, 400, request, env, { noStore: true });
    }
    await db
      .prepare('DELETE FROM network_space_members WHERE space_id = ? AND user_id = ?')
      .bind(space.id, auth.user.id)
      .run();
    return jsonResponse({ ok: true }, 200, request, env, { noStore: true });
  }

  const spaceMemberModMatch = matchPath(pathname, /^\/api\/network\/spaces\/([^/]+)\/members\/([^/]+)$/);
  if (spaceMemberModMatch && method === 'PATCH') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const space = await db.prepare('SELECT * FROM network_spaces WHERE slug = ?').bind(spaceMemberModMatch[0]).first<SpaceRow>();
    if (!space) return jsonResponse({ error: 'Space not found.' }, 404, request, env, { noStore: true });
    const actor = await getSpaceMember(db, space.id, auth.user.id);
    const isPlatformMod = auth.user.platform_role === 'admin' || auth.user.platform_role === 'moderator';
    if (!isPlatformMod && (!actor || actor.status !== 'active' || !['owner', 'admin', 'moderator'].includes(actor.role))) {
      return jsonResponse({ error: 'Space moderation privileges required.' }, 403, request, env, { noStore: true });
    }
    const target = await getSpaceMember(db, space.id, spaceMemberModMatch[1]);
    if (!target) return jsonResponse({ error: 'Member not found.' }, 404, request, env, { noStore: true });
    if (target.role === 'owner') {
      return jsonResponse({ error: 'Cannot modify the space owner.' }, 403, request, env, { noStore: true });
    }
    const body = await readJsonBody<{ role?: string; status?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const nextRole =
      body.data.role && ['admin', 'moderator', 'member'].includes(body.data.role) && (actor?.role === 'owner' || isPlatformMod)
        ? body.data.role
        : target.role;
    const nextStatus =
      body.data.status && ['active', 'pending', 'banned'].includes(body.data.status)
        ? body.data.status
        : target.status;
    await db
      .prepare('UPDATE network_space_members SET role = ?, status = ? WHERE space_id = ? AND user_id = ?')
      .bind(nextRole, nextStatus, space.id, target.user_id)
      .run();
    return jsonResponse({ ok: true, userId: target.user_id, role: nextRole, status: nextStatus }, 200, request, env, { noStore: true });
  }

  const spaceInviteMatch = matchPath(pathname, /^\/api\/network\/spaces\/([^/]+)\/invites$/);
  if (spaceInviteMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const space = await db.prepare('SELECT * FROM network_spaces WHERE slug = ?').bind(spaceInviteMatch[0]).first<SpaceRow>();
    if (!space) return jsonResponse({ error: 'Space not found.' }, 404, request, env, { noStore: true });
    const member = await getSpaceMember(db, space.id, auth.user.id);
    if (!member || member.status !== 'active' || !['owner', 'admin', 'moderator'].includes(member.role)) {
      return jsonResponse({ error: 'Only space owners, admins, or moderators can create invites.' }, 403, request, env, { noStore: true });
    }
    const body = await readJsonBody<{ maxUses?: number }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const maxUses = Math.min(200, Math.max(1, Number(body.data.maxUses) || 25));
    const id = crypto.randomUUID();
    const code = randomBase64Url(8);
    const ts = nowIso();
    await db
      .prepare(
        `INSERT INTO network_space_invites (id, space_id, code, created_by, max_uses, uses_count, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, 0, NULL, ?)`,
      )
      .bind(id, space.id, code, auth.user.id, maxUses, ts)
      .run();
    return jsonResponse(
      { invite: { id, spaceId: space.id, code, createdBy: auth.user.id, maxUses, usesCount: 0, expiresAt: null, createdAt: ts } },
      201,
      request,
      env,
      { noStore: true },
    );
  }

  const spaceChannelMatch = matchPath(pathname, /^\/api\/network\/spaces\/([^/]+)\/channels$/);
  if (spaceChannelMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const space = await db.prepare('SELECT * FROM network_spaces WHERE slug = ?').bind(spaceChannelMatch[0]).first<SpaceRow>();
    if (!space) return jsonResponse({ error: 'Space not found.' }, 404, request, env, { noStore: true });
    const member = await getSpaceMember(db, space.id, auth.user.id);
    if (!member || member.status !== 'active' || !['owner', 'admin'].includes(member.role)) {
      return jsonResponse({ error: 'Only space owners or admins can create channels.' }, 403, request, env, { noStore: true });
    }
    const body = await readJsonBody<{
      name?: string;
      category?: string;
      description?: string;
      isPrivate?: boolean;
      topicTags?: unknown;
    }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const rawName = typeof body.data.name === 'string' ? body.data.name.trim().slice(0, 40) : '';
    const slug = normalizeSlug(rawName);
    if (!slug) return jsonResponse({ error: 'Channel name is required.' }, 400, request, env, { noStore: true });
    const validCats = CHANNEL_CATEGORIES.map((c) => c.id);
    const category: NetworkChannelCategory = validCats.includes(body.data.category as NetworkChannelCategory)
      ? (body.data.category as NetworkChannelCategory)
      : 'general';
    const isPrivate = Boolean(body.data.isPrivate);
    const allowedRoles = isPrivate ? ['owner', 'admin', 'moderator'] : ['owner', 'admin', 'moderator', 'member'];
    const posRow = await db
      .prepare('SELECT COUNT(*) AS cnt FROM network_channels WHERE space_id = ?')
      .bind(space.id)
      .first<{ cnt: number }>();
    const chId = crypto.randomUUID();
    const ts = nowIso();
    const description = typeof body.data.description === 'string' ? body.data.description.trim().slice(0, 240) : '';
    const topicTags = cleanStringList(body.data.topicTags, 8, 30);
    const position = Number(posRow?.cnt ?? 0);

    try {
      await db
        .prepare(
          `INSERT INTO network_channels (id, space_id, slug, name, category, description, is_private, allowed_roles_json, topic_tags_json, voice_provider_status, position, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'unconfigured', ?, ?)`,
        )
        .bind(chId, space.id, slug, slug, category, description, isPrivate ? 1 : 0, JSON.stringify(allowedRoles), JSON.stringify(topicTags), position, ts)
        .run();
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        return jsonResponse({ error: `Channel #${slug} already exists in this space.` }, 409, request, env, { noStore: true });
      }
      throw err;
    }

    return jsonResponse(
      {
        channel: serializeChannel({
          id: chId,
          space_id: space.id,
          slug,
          name: slug,
          category,
          description,
          is_private: isPrivate ? 1 : 0,
          allowed_roles_json: JSON.stringify(allowedRoles),
          topic_tags_json: JSON.stringify(topicTags),
          voice_provider_status: 'unconfigured',
          position,
          created_at: ts,
        }),
      },
      201,
      request,
      env,
      { noStore: true },
    );
  }

  const chMsgsMatch = matchPath(pathname, /^\/api\/network\/channels\/([^/]+)\/messages$/);
  if (chMsgsMatch && method === 'GET') {
    const channel = await db.prepare('SELECT * FROM network_channels WHERE id = ?').bind(chMsgsMatch[0]).first<ChannelRow>();
    if (!channel) return jsonResponse({ error: 'Channel not found.' }, 404, request, env, { noStore: true });
    const space = await db.prepare('SELECT * FROM network_spaces WHERE id = ?').bind(channel.space_id).first<SpaceRow>();
    if (!space) return jsonResponse({ error: 'Space not found.' }, 404, request, env, { noStore: true });
    const viewer = await getOptionalUser();
    const myMem = viewer ? await getSpaceMember(db, space.id, viewer.id) : null;
    if (!canAccessChannel(channel, space, myMem)) {
      return jsonResponse({ error: 'You do not have access to this channel.' }, 403, request, env, { noStore: true });
    }
    const threadRootId = url.searchParams.get('threadRootId');
    const q = (url.searchParams.get('q') ?? '').trim();
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 60));

    let msgRes: { results: ChannelMessageRow[] };
    if (threadRootId) {
      msgRes = await db
        .prepare(
          `SELECT * FROM (
             SELECT * FROM network_channel_messages
             WHERE channel_id = ? AND thread_root_id = ?
             ORDER BY created_at DESC LIMIT ?
           ) ORDER BY created_at ASC`,
        )
        .bind(channel.id, threadRootId, limit)
        .all<ChannelMessageRow>();
    } else if (q) {
      msgRes = await db
        .prepare(
          `SELECT * FROM (
             SELECT * FROM network_channel_messages
             WHERE channel_id = ? AND thread_root_id IS NULL AND is_deleted = 0 AND LOWER(body) LIKE LOWER(?)
             ORDER BY created_at DESC LIMIT ?
           ) ORDER BY created_at ASC`,
        )
        .bind(channel.id, `%${q}%`, limit)
        .all<ChannelMessageRow>();
    } else {
      msgRes = await db
        .prepare(
          `SELECT * FROM (
             SELECT * FROM network_channel_messages
             WHERE channel_id = ? AND thread_root_id IS NULL
             ORDER BY created_at DESC LIMIT ?
           ) ORDER BY created_at ASC`,
        )
        .bind(channel.id, limit)
        .all<ChannelMessageRow>();
    }

    const msgIds = msgRes.results.map((m) => m.id);
    const [usersMap, profilesMap, reactionsMap] = await Promise.all([
      getUsersByIds(
        db,
        msgRes.results.map((m) => m.sender_id),
      ),
      getProfilesByIds(
        db,
        msgRes.results.map((m) => m.sender_id),
      ),
      loadReactions(db, 'network_channel_reactions', msgIds),
    ]);

    const replyCountMap = new Map<string, number>();
    if (!threadRootId && msgIds.length > 0) {
      const ph = msgIds.map(() => '?').join(', ');
      const rcRes = await db
        .prepare(
          `SELECT thread_root_id, COUNT(*) AS cnt FROM network_channel_messages
           WHERE thread_root_id IN (${ph}) AND is_deleted = 0 GROUP BY thread_root_id`,
        )
        .bind(...msgIds)
        .all<{ thread_root_id: string; cnt: number }>();
      for (const r of rcRes.results) replyCountMap.set(r.thread_root_id, Number(r.cnt));
    }

    const messages = msgRes.results.map((m) => ({
      id: m.id,
      channelId: m.channel_id,
      spaceId: m.space_id,
      senderId: m.sender_id,
      threadRootId: m.thread_root_id,
      replyToId: m.reply_to_id,
      body: m.is_deleted === 1 ? '' : m.body,
      topicTags: safeJsonParse<string[]>(m.topic_tags_json, []),
      mentions: safeJsonParse<string[]>(m.mentions_json, []),
      isPinned: m.is_pinned === 1,
      isEdited: m.is_edited === 1,
      isDeleted: m.is_deleted === 1,
      reactions: reactionsMap.get(m.id) ?? {},
      createdAt: m.created_at,
      updatedAt: m.updated_at,
      sender: serializeMiniUser(usersMap.get(m.sender_id), profilesMap.get(m.sender_id)),
      threadReplyCount: replyCountMap.get(m.id) ?? 0,
    }));

    return jsonResponse({ channel: serializeChannel(channel), messages }, 200, request, env, { noStore: Boolean(viewer) });
  }

  if (chMsgsMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const rl = await checkNetworkUserRateLimit(db, request, env, auth.user.id, 'net-ch', 40);
    if (rl.unavailable) {
      return jsonResponse({ error: 'Distributed rate-limit storage is unavailable.', code: 'RATE_LIMIT_STORAGE_UNAVAILABLE' }, 503, request, env, { noStore: true });
    }
    if (!rl.allowed) {
      return jsonResponse({ error: 'Rate limit exceeded. Please wait briefly before posting again.' }, 429, request, env, { noStore: true });
    }
    const channel = await db.prepare('SELECT * FROM network_channels WHERE id = ?').bind(chMsgsMatch[0]).first<ChannelRow>();
    if (!channel) return jsonResponse({ error: 'Channel not found.' }, 404, request, env, { noStore: true });
    const space = await db.prepare('SELECT * FROM network_spaces WHERE id = ?').bind(channel.space_id).first<SpaceRow>();
    if (!space) return jsonResponse({ error: 'Space not found.' }, 404, request, env, { noStore: true });
    const member = await getSpaceMember(db, space.id, auth.user.id);
    if (!member || member.status !== 'active') {
      return jsonResponse({ error: 'Join this space before posting messages.' }, 403, request, env, { noStore: true });
    }
    if (!canAccessChannel(channel, space, member)) {
      return jsonResponse({ error: 'You do not have permission to post in this channel.' }, 403, request, env, { noStore: true });
    }
    const body = await readJsonBody<{
      body?: string;
      threadRootId?: string;
      replyToId?: string;
      topicTags?: unknown;
      clientMessageId?: string;
    }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const bodyText = typeof body.data.body === 'string' ? body.data.body.trim().slice(0, 4000) : '';
    if (!bodyText) return jsonResponse({ error: 'Message body cannot be empty.' }, 400, request, env, { noStore: true });

    const clientMessageId =
      typeof body.data.clientMessageId === 'string' && body.data.clientMessageId.trim()
        ? body.data.clientMessageId.trim().slice(0, 80)
        : null;
    if (clientMessageId) {
      const existing = await db
        .prepare('SELECT * FROM network_channel_messages WHERE channel_id = ? AND client_message_id = ?')
        .bind(channel.id, clientMessageId)
        .first<ChannelMessageRow>();
      if (existing) {
        return jsonResponse(
          {
            message: {
              id: existing.id,
              channelId: existing.channel_id,
              spaceId: existing.space_id,
              senderId: existing.sender_id,
              threadRootId: existing.thread_root_id,
              body: existing.is_deleted === 1 ? '' : existing.body,
              isPinned: existing.is_pinned === 1,
              isDeleted: existing.is_deleted === 1,
              reactions: {},
              createdAt: existing.created_at,
              sender: serializeMiniUser(auth.user),
              threadReplyCount: 0,
            },
            deduplicated: true,
          },
          200,
          request,
          env,
          { noStore: true },
        );
      }
    }

    const threadRootId =
      typeof body.data.threadRootId === 'string' && body.data.threadRootId.trim() ? body.data.threadRootId.trim() : null;
    if (threadRootId) {
      const root = await db
        .prepare('SELECT id FROM network_channel_messages WHERE id = ? AND channel_id = ?')
        .bind(threadRootId, channel.id)
        .first();
      if (!root) {
        return jsonResponse({ error: 'Parent thread message does not exist in this channel.' }, 400, request, env, { noStore: true });
      }
    }

    const msgId = crypto.randomUUID();
    const replyToId = typeof body.data.replyToId === 'string' && body.data.replyToId.trim() ? body.data.replyToId.trim() : null;
    const topicTags = cleanStringList(body.data.topicTags, 6, 30);
    const mentions = extractMentions(bodyText);
    const ts = nowIso();

    await db
      .prepare(
        `INSERT INTO network_channel_messages (
           id, channel_id, space_id, sender_id, thread_root_id, reply_to_id, body,
           topic_tags_json, mentions_json, is_pinned, is_edited, is_deleted, client_message_id, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, ?)`,
      )
      .bind(msgId, channel.id, space.id, auth.user.id, threadRootId, replyToId, bodyText, JSON.stringify(topicTags), JSON.stringify(mentions), clientMessageId, ts, ts)
      .run();

    return jsonResponse(
      {
        message: {
          id: msgId,
          channelId: channel.id,
          spaceId: space.id,
          senderId: auth.user.id,
          threadRootId,
          replyToId,
          body: bodyText,
          topicTags,
          mentions,
          isPinned: false,
          isEdited: false,
          isDeleted: false,
          reactions: {},
          createdAt: ts,
          updatedAt: ts,
          sender: serializeMiniUser(auth.user),
          threadReplyCount: 0,
        },
      },
      201,
      request,
      env,
      { noStore: true },
    );
  }

  const chReactMatch = matchPath(pathname, /^\/api\/network\/channel-messages\/([^/]+)\/react$/);
  if (chReactMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const msg = await db
      .prepare('SELECT id, space_id, channel_id FROM network_channel_messages WHERE id = ?')
      .bind(chReactMatch[0])
      .first<{ id: string; space_id: string; channel_id: string }>();
    if (!msg) return jsonResponse({ error: 'Message not found.' }, 404, request, env, { noStore: true });
    const [space, channel, member] = await Promise.all([
      db.prepare('SELECT * FROM network_spaces WHERE id = ?').bind(msg.space_id).first<SpaceRow>(),
      db.prepare('SELECT * FROM network_channels WHERE id = ?').bind(msg.channel_id).first<ChannelRow>(),
      getSpaceMember(db, msg.space_id, auth.user.id),
    ]);
    if (!space || !channel || !canAccessChannel(channel, space, member)) {
      return jsonResponse({ error: 'You do not have access to this message.' }, 403, request, env, { noStore: true });
    }
    const body = await readJsonBody<{ emoji?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const emoji = typeof body.data.emoji === 'string' ? body.data.emoji.trim().slice(0, 8) : '';
    if (!emoji) return jsonResponse({ error: 'Emoji required.' }, 400, request, env, { noStore: true });
    const existing = await db
      .prepare('SELECT 1 AS ok FROM network_channel_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?')
      .bind(msg.id, auth.user.id, emoji)
      .first();
    if (existing) {
      await db
        .prepare('DELETE FROM network_channel_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?')
        .bind(msg.id, auth.user.id, emoji)
        .run();
    } else {
      await db
        .prepare('INSERT INTO network_channel_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)')
        .bind(msg.id, auth.user.id, emoji, nowIso())
        .run();
    }
    const reactionsMap = await loadReactions(db, 'network_channel_reactions', [msg.id]);
    return jsonResponse({ reactions: reactionsMap.get(msg.id) ?? {} }, 200, request, env, { noStore: true });
  }

  const chPinMatch = matchPath(pathname, /^\/api\/network\/channel-messages\/([^/]+)\/pin$/);
  if (chPinMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const msg = await db
      .prepare('SELECT id, space_id, is_pinned FROM network_channel_messages WHERE id = ?')
      .bind(chPinMatch[0])
      .first<{ id: string; space_id: string; is_pinned: number }>();
    if (!msg) return jsonResponse({ error: 'Message not found.' }, 404, request, env, { noStore: true });
    const member = await getSpaceMember(db, msg.space_id, auth.user.id);
    if (!member || member.status !== 'active' || !['owner', 'admin', 'moderator'].includes(member.role)) {
      return jsonResponse({ error: 'Only space moderators or owners can pin messages.' }, 403, request, env, { noStore: true });
    }
    const nextPinned = msg.is_pinned === 1 ? 0 : 1;
    await db.prepare('UPDATE network_channel_messages SET is_pinned = ? WHERE id = ?').bind(nextPinned, msg.id).run();
    return jsonResponse({ isPinned: nextPinned === 1 }, 200, request, env, { noStore: true });
  }

  // ---- Events & Registrations ----
  if (pathname === '/api/network/events' && method === 'GET') {
    const viewer = await getOptionalUser();
    const tag = (url.searchParams.get('tag') ?? '').trim().toLowerCase();
    const viewerInterests = viewer
      ? new Set((await getProfileForUser(db, viewer.id)).technicalInterests.map((t) => t.toLowerCase()))
      : new Set<string>();
    // Fetch a bounded candidate window, then apply private Space/channel/project
    // visibility before selecting the public 80-event response. Never count or
    // serialize registrations for an event the current viewer cannot access.
    const candidates = await db
      .prepare("SELECT * FROM network_events WHERE status <> 'cancelled' ORDER BY starts_at ASC LIMIT 320")
      .all<EventRow>();
    const visibleEvents = (await filterVisibleNetworkEvents(db, candidates.results, viewer))
      .filter((event) => {
        if (!tag) return true;
        return safeJsonParse<string[]>(event.tags_json, []).some((item) => item.toLowerCase().includes(tag));
      })
      .slice(0, 80);
    const eventIds = visibleEvents.map((event) => event.id);
    const regsRes = eventIds.length > 0
      ? await db.prepare(
          `SELECT event_id, user_id, status, reminder_enabled, registered_at
           FROM network_event_registrations
           WHERE status <> 'cancelled'
             AND event_id IN (${eventIds.map(() => '?').join(', ')})`,
        ).bind(...eventIds).all<EventRegistrationRow>()
      : { results: [] as EventRegistrationRow[] };
    const registrationsByEvent = new Map<string, EventRegistrationRow[]>();
    for (const registration of regsRes.results) {
      const bucket = registrationsByEvent.get(registration.event_id) ?? [];
      bucket.push(registration);
      registrationsByEvent.set(registration.event_id, bucket);
    }
    const usersMap = await getUsersByIds(db, visibleEvents.map((event) => event.host_user_id));
    const list = visibleEvents.map((event) => {
      const regs = registrationsByEvent.get(event.id) ?? [];
      const myReg = viewer ? regs.find((registration) => registration.user_id === viewer.id) : undefined;
      const tags = safeJsonParse<string[]>(event.tags_json, []);
      return {
        ...serializeEvent(event),
        host: serializeMiniUser(usersMap.get(event.host_user_id)),
        attendeeCount: regs.length,
        myRegistration: myReg ? { status: myReg.status, reminderEnabled: myReg.reminder_enabled === 1 } : null,
        matchesInterests: tags.filter((item) => viewerInterests.has(item.toLowerCase())),
      };
    });
    return jsonResponse({ events: list }, 200, request, env, { noStore: Boolean(viewer) });
  }

  if (pathname === '/api/network/events' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody<Record<string, unknown>>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const title = typeof body.data.title === 'string' ? body.data.title.trim().slice(0, 120) : '';
    if (title.length < 4) {
      return jsonResponse({ error: 'Event title must be at least 4 characters.' }, 400, request, env, { noStore: true });
    }
    const startsAt = typeof body.data.startsAt === 'string' ? body.data.startsAt : '';
    if (!startsAt || Number.isNaN(Date.parse(startsAt))) {
      return jsonResponse({ error: 'A valid startsAt ISO timestamp is required.' }, 400, request, env, { noStore: true });
    }
    const meetingUrl =
      typeof body.data.meetingUrl === 'string' && body.data.meetingUrl.trim() ? body.data.meetingUrl.trim() : null;
    if (meetingUrl && !isSafeHttpUrl(meetingUrl)) {
      return jsonResponse({ error: 'Meeting URL must be a valid http(s) link.' }, 400, request, env, { noStore: true });
    }
    const validTypes = EVENT_TYPES.map((t) => t.id);
    const eventType: NetworkEventType = validTypes.includes(body.data.eventType as NetworkEventType)
      ? (body.data.eventType as NetworkEventType)
      : 'open_source_meetup';
    const id = crypto.randomUUID();
    const slug = `${normalizeSlug(title).slice(0, 40) || 'event'}-${randomHex(2)}`;
    const description = typeof body.data.description === 'string' ? body.data.description.trim().slice(0, 1200) : '';
    const spaceId = typeof body.data.spaceId === 'string' && body.data.spaceId.trim() ? body.data.spaceId.trim() : null;
    const channelId =
      typeof body.data.channelId === 'string' && body.data.channelId.trim() ? body.data.channelId.trim() : null;
    const projectId =
      typeof body.data.projectId === 'string' && body.data.projectId.trim() ? body.data.projectId.trim() : null;
    const associationCheck = await validateNetworkEventAssociations(
      db,
      auth.user,
      spaceId,
      channelId,
      projectId,
    );
    if (!associationCheck.ok) {
      return jsonResponse(
        { error: associationCheck.error },
        associationCheck.status,
        request,
        env,
        { noStore: true },
      );
    }
    const tags = cleanStringList(body.data.tags, 8, 40);
    const endsAt =
      typeof body.data.endsAt === 'string' && !Number.isNaN(Date.parse(body.data.endsAt)) ? body.data.endsAt : null;
    const timezone = typeof body.data.timezone === 'string' ? body.data.timezone.trim().slice(0, 40) : 'UTC';
    const maxAttendees =
      typeof body.data.maxAttendees === 'number' && Number.isFinite(body.data.maxAttendees) && body.data.maxAttendees > 0
        ? Math.min(500, Math.round(body.data.maxAttendees))
        : null;
    const ts = nowIso();

    await db.batch([
      db
        .prepare(
          `INSERT INTO network_events (
             id, slug, title, description, event_type, host_user_id, space_id, channel_id, project_id,
             tags_json, starts_at, ends_at, timezone, meeting_url, max_attendees, status, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?)`,
        )
        .bind(id, slug, title, description, eventType, auth.user.id, spaceId, channelId, projectId, JSON.stringify(tags), startsAt, endsAt, timezone, meetingUrl, maxAttendees, ts),
      db
        .prepare(
          `INSERT INTO network_event_registrations (event_id, user_id, status, reminder_enabled, registered_at)
           VALUES (?, ?, 'going', 1, ?)`,
        )
        .bind(id, auth.user.id, ts),
    ]);

    return jsonResponse(
      {
        event: serializeEvent({
          id,
          slug,
          title,
          description,
          event_type: eventType,
          host_user_id: auth.user.id,
          space_id: spaceId,
          channel_id: channelId,
          project_id: projectId,
          tags_json: JSON.stringify(tags),
          starts_at: startsAt,
          ends_at: endsAt,
          timezone,
          meeting_url: meetingUrl,
          max_attendees: maxAttendees,
          status: 'scheduled',
          created_at: ts,
        }),
      },
      201,
      request,
      env,
      { noStore: true },
    );
  }

  const eventItemMatch = matchPath(pathname, /^\/api\/network\/events\/([^/]+)$/);
  if (eventItemMatch && method === 'PATCH') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const ev = await db.prepare('SELECT * FROM network_events WHERE id = ?').bind(eventItemMatch[0]).first<EventRow>();
    if (!ev) return jsonResponse({ error: 'Event not found.' }, 404, request, env, { noStore: true });
    const isMod = auth.user.platform_role === 'admin' || auth.user.platform_role === 'moderator';
    if (ev.host_user_id !== auth.user.id && !isMod) {
      return jsonResponse({ error: 'Only the event host or a moderator can update this event.' }, 403, request, env, { noStore: true });
    }
    const body = await readJsonBody<{ status?: string; title?: string; description?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const nextStatus =
      body.data.status && ['scheduled', 'live', 'completed', 'cancelled'].includes(body.data.status)
        ? (body.data.status as EventRow['status'])
        : ev.status;
    const nextTitle =
      typeof body.data.title === 'string' && body.data.title.trim().length >= 4
        ? body.data.title.trim().slice(0, 120)
        : ev.title;
    const nextDescription =
      typeof body.data.description === 'string' ? body.data.description.trim().slice(0, 1200) : ev.description;
    await db
      .prepare('UPDATE network_events SET status = ?, title = ?, description = ? WHERE id = ?')
      .bind(nextStatus, nextTitle, nextDescription, ev.id)
      .run();
    return jsonResponse(
      { event: serializeEvent({ ...ev, status: nextStatus, title: nextTitle, description: nextDescription }) },
      200,
      request,
      env,
      { noStore: true },
    );
  }

  const eventRegMatch = matchPath(pathname, /^\/api\/network\/events\/([^/]+)\/register$/);
  if (eventRegMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const ev = await db.prepare('SELECT * FROM network_events WHERE id = ?').bind(eventRegMatch[0]).first<EventRow>();
    if (!ev) return jsonResponse({ error: 'Event not found.' }, 404, request, env, { noStore: true });
    const visible = await filterVisibleNetworkEvents(db, [ev], auth.user);
    if (visible.length === 0) {
      return jsonResponse({ error: 'Event not found.' }, 404, request, env, { noStore: true });
    }
    const body = await readJsonBody<{ status?: string; reminderEnabled?: boolean }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const status = ['going', 'interested', 'cancelled'].includes(String(body.data.status))
      ? (String(body.data.status) as 'going' | 'interested' | 'cancelled')
      : 'going';
    const reminderEnabled = typeof body.data.reminderEnabled === 'boolean' ? body.data.reminderEnabled : true;
    // Capacity check and reservation happen in one SQLite statement. A separate
    // COUNT followed by INSERT lets concurrent requests claim the same final seat.
    const reservation = await db.prepare(
      `INSERT INTO network_event_registrations
         (event_id, user_id, status, reminder_enabled, registered_at)
       SELECT ?, ?, ?, ?, ?
       WHERE (? <> 'going' OR ? IS NULL OR (
         SELECT COUNT(*) FROM network_event_registrations
         WHERE event_id = ? AND status = 'going' AND user_id <> ?
       ) < ?)
       ON CONFLICT(event_id, user_id) DO UPDATE
         SET status = excluded.status, reminder_enabled = excluded.reminder_enabled`,
    ).bind(
      ev.id,
      auth.user.id,
      status,
      reminderEnabled ? 1 : 0,
      nowIso(),
      status,
      ev.max_attendees,
      ev.id,
      auth.user.id,
      ev.max_attendees,
    ).run();
    if (Number(reservation.meta?.changes ?? 0) !== 1) {
      return jsonResponse({ error: 'This event has reached capacity.' }, 409, request, env, { noStore: true });
    }
    return jsonResponse({ status, reminderEnabled }, 200, request, env, { noStore: true });
  }

  // ---- Dashboard Summary ----
  if (pathname === '/api/network/dashboard' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const profile = await getProfileForUser(db, auth.user.id);
    const [connsRes, unreadRes, mySpacesRes, spacesRes, eventsRes, blocksRes] = await Promise.all([
      db
        .prepare("SELECT * FROM network_connections WHERE (requester_id = ? OR recipient_id = ?) AND status IN ('pending', 'accepted') ORDER BY updated_at DESC")
        .bind(auth.user.id, auth.user.id)
        .all<ConnectionRow>(),
      db.prepare(
        `SELECT COUNT(*) AS cnt
         FROM dm_participants p
         WHERE p.user_id = ? AND p.archived = 0
           AND EXISTS (
             SELECT 1 FROM dm_messages m
             WHERE m.conversation_id = p.conversation_id
               AND m.sender_id <> ?
               AND m.is_deleted = 0
               AND (p.last_read_at IS NULL OR m.created_at > p.last_read_at)
           )`,
      ).bind(auth.user.id, auth.user.id).first<{ cnt: number }>(),
      db
        .prepare("SELECT COUNT(*) AS cnt FROM network_space_members WHERE user_id = ? AND status = 'active'")
        .bind(auth.user.id)
        .first<{ cnt: number }>(),
      db
        .prepare("SELECT * FROM network_spaces WHERE visibility = 'public' ORDER BY created_at DESC LIMIT 4")
        .all<SpaceRow>(),
      db
        .prepare("SELECT * FROM network_events WHERE status = 'scheduled' ORDER BY starts_at ASC LIMIT 160")
        .all<EventRow>(),
      db
        .prepare('SELECT blocker_id, blocked_id FROM network_blocks WHERE blocker_id = ? OR blocked_id = ?')
        .bind(auth.user.id, auth.user.id)
        .all<{ blocker_id: string; blocked_id: string }>(),
    ]);

    const visibleUpcomingEvents = (await filterVisibleNetworkEvents(db, eventsRes.results, auth.user)).slice(0, 4);
    const blockedSet = new Set(blocksRes.results.map((b) => (b.blocker_id === auth.user!.id ? b.blocked_id : b.blocker_id)));
    const otherIds = connsRes.results.map((c) => (c.requester_id === auth.user!.id ? c.recipient_id : c.requester_id));
    const [usersMap, profilesMap] = await Promise.all([getUsersByIds(db, otherIds), getProfilesByIds(db, otherIds)]);

    const incomingRequests = connsRes.results
      .filter((c) => c.recipient_id === auth.user!.id && c.status === 'pending' && !blockedSet.has(c.requester_id))
      .map((c) => ({
        id: c.id,
        introMessage: c.intro_message,
        user: serializeMiniUser(usersMap.get(c.requester_id), profilesMap.get(c.requester_id)),
        createdAt: c.created_at,
      }));
    const acceptedConns = connsRes.results.filter((c) => c.status === 'accepted');
    const recentConnections = acceptedConns
      .slice(0, 6)
      .map((c) => {
        const oid = c.requester_id === auth.user!.id ? c.recipient_id : c.requester_id;
        return serializeMiniUser(usersMap.get(oid), profilesMap.get(oid));
      })
      .filter(Boolean);

    const unreadConversations = Number(unreadRes?.cnt ?? 0);

    const recommendedSpaces = await Promise.all(
      spacesRes.results.map(async (s) => {
        const cnt = await db
          .prepare("SELECT COUNT(*) AS cnt FROM network_space_members WHERE space_id = ? AND status = 'active'")
          .bind(s.id)
          .first<{ cnt: number }>();
        return {
          id: s.id,
          slug: s.slug,
          name: s.name,
          description: s.description,
          tags: safeJsonParse<string[]>(s.tags_json, []),
          memberCount: Number(cnt?.cnt ?? 0),
        };
      }),
    );

    const upcomingEvents = visibleUpcomingEvents.map((event) => ({
      id: event.id,
      slug: event.slug,
      title: event.title,
      startsAt: event.starts_at,
      timezone: event.timezone,
      tags: safeJsonParse<string[]>(event.tags_json, []),
    }));

    return jsonResponse(
      {
        profile,
        counts: {
          connections: acceptedConns.length,
          incomingRequests: incomingRequests.length,
          unreadConversations,
          joinedSpaces: Number(mySpacesRes?.cnt ?? 0),
        },
        incomingRequests,
        recentConnections,
        recommendedSpaces,
        upcomingEvents,
        realtimeVoice: getRealtimeVoiceStatus(envMap),
      },
      200,
      request,
      env,
      { noStore: true },
    );
  }

  // ---- Safety Reports & Moderation ----
  if (pathname === '/api/network/reports' && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    const body = await readJsonBody<{ targetType?: string; targetId?: string; reason?: string; details?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const targetType = String(body.data.targetType ?? '');
    if (!['user', 'dm_message', 'channel_message', 'space', 'event', 'match'].includes(targetType)) {
      return jsonResponse({ error: 'Invalid report targetType.' }, 400, request, env, { noStore: true });
    }
    const targetId = typeof body.data.targetId === 'string' ? body.data.targetId.trim() : '';
    const reason = typeof body.data.reason === 'string' ? body.data.reason.trim().slice(0, 120) : '';
    if (!targetId || !reason) {
      return jsonResponse({ error: 'targetId and reason are required.' }, 400, request, env, { noStore: true });
    }
    const details = typeof body.data.details === 'string' ? body.data.details.trim().slice(0, 1000) : '';
    const id = crypto.randomUUID();
    const ts = nowIso();
    await db
      .prepare(
        `INSERT INTO network_reports (id, reporter_id, target_type, target_id, reason, details, status, resolution_note, resolved_by, created_at, resolved_at)
         VALUES (?, ?, ?, ?, ?, ?, 'open', '', NULL, ?, NULL)`,
      )
      .bind(id, auth.user.id, targetType, targetId, reason, details, ts)
      .run();
    await safeRecordAudit(db, auth.user.id, 'network_report_created', targetType, targetId, reason);
    return jsonResponse(
      {
        report: serializeReport({
          id,
          reporter_id: auth.user.id,
          target_type: targetType as NetworkReportRow['target_type'],
          target_id: targetId,
          reason,
          details,
          status: 'open',
          resolution_note: '',
          resolved_by: null,
          created_at: ts,
          resolved_at: null,
        }),
      },
      201,
      request,
      env,
      { noStore: true },
    );
  }

  if (pathname === '/api/network/admin/reports' && method === 'GET') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (auth.user.platform_role !== 'admin' && auth.user.platform_role !== 'moderator') {
      return jsonResponse({ error: 'Moderator or admin role required.' }, 403, request, env, { noStore: true });
    }
    const res = await db
      .prepare('SELECT * FROM network_reports ORDER BY created_at DESC LIMIT 100')
      .all<NetworkReportRow>();
    return jsonResponse({ reports: res.results.map(serializeReport) }, 200, request, env, { noStore: true });
  }

  const adminResolveMatch = matchPath(pathname, /^\/api\/network\/admin\/reports\/([^/]+)\/resolve$/);
  if (adminResolveMatch && method === 'POST') {
    const auth = await requireAuth();
    if (!auth.user) return auth.response;
    if (auth.user.platform_role !== 'admin' && auth.user.platform_role !== 'moderator') {
      return jsonResponse({ error: 'Moderator or admin role required.' }, 403, request, env, { noStore: true });
    }
    const report = await db
      .prepare('SELECT * FROM network_reports WHERE id = ?')
      .bind(adminResolveMatch[0])
      .first<NetworkReportRow>();
    if (!report) return jsonResponse({ error: 'Report not found.' }, 404, request, env, { noStore: true });
    const body = await readJsonBody<{ status?: string; note?: string }>(request);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status, request, env, { noStore: true });
    const nextStatus: 'resolved' | 'dismissed' = body.data.status === 'dismissed' ? 'dismissed' : 'resolved';
    const note = typeof body.data.note === 'string' ? body.data.note.trim().slice(0, 500) : '';
    const ts = nowIso();
    await db
      .prepare('UPDATE network_reports SET status = ?, resolution_note = ?, resolved_by = ?, resolved_at = ? WHERE id = ?')
      .bind(nextStatus, note, auth.user.id, ts, report.id)
      .run();
    await safeRecordAudit(db, auth.user.id, 'network_report_resolved', 'network_report', report.id, `${nextStatus}: ${note}`);
    return jsonResponse(
      { report: serializeReport({ ...report, status: nextStatus, resolution_note: note, resolved_by: auth.user.id, resolved_at: ts }) },
      200,
      request,
      env,
      { noStore: true },
    );
  }

  // Fallback for unknown /api/network/* routes
  const auth = await requireAuth();
  if (!auth.user) return auth.response;
  return jsonResponse({ error: 'Network endpoint not found.', path: pathname }, 404, request, env, { noStore: true });
}

export async function handleNetworkWorkerRoute(
  request: Request,
  env: Env,
  pathname: string,
  method: string,
  requireAuth: RequireAuthFn,
  getOptionalUser: OptionalUserFn = async () => null,
): Promise<Response | null> {
  if (!pathname.startsWith('/api/network')) return null;

  try {
    return await handleNetworkRouteInner(request, env, pathname, method, requireAuth, getOptionalUser);
  } catch (err) {
    if (isMissingSchemaError(err)) {
      return migrationPendingResponse(request, env, 'Draftwork Network');
    }
    throw err;
  }
}
