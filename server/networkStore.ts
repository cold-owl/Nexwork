import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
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
} from '../src/lib/ecoNetwork.ts';
import type { PreviewStore } from './store.ts';
import type { StoredUser } from './seedData.ts';
import { isSafeHttpUrl } from '../src/lib/validation.ts';

interface NetworkHooks {
  logAudit?: (actorId: string, action: string, targetType: string, targetId: string, summary: string) => void;
}

interface NetworkConnection {
  id: string;
  requesterId: string;
  recipientId: string;
  status: 'pending' | 'accepted' | 'declined' | 'withdrawn' | 'removed';
  introMessage: string;
  connectionContext: string;
  createdAt: string;
  updatedAt: string;
}

interface DmConversation {
  id: string;
  kind: 'direct' | 'group' | 'project';
  title: string;
  projectId: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

interface DmParticipant {
  conversationId: string;
  userId: string;
  role: 'owner' | 'member';
  lastReadMessageId: string | null;
  lastReadAt: string | null;
  muted: boolean;
  archived: boolean;
  joinedAt: string;
}

interface DmMessage {
  id: string;
  conversationId: string;
  senderId: string;
  replyToId: string | null;
  body: string;
  attachments: Array<{ name: string; mimeType: string; url?: string }>;
  mentions: string[];
  isPinned: boolean;
  isEdited: boolean;
  isDeleted: boolean;
  clientMessageId: string | null;
  reactions: Record<string, string[]>; // emoji -> userIds
  createdAt: string;
  updatedAt: string;
}

interface NetworkSpace {
  id: string;
  slug: string;
  name: string;
  description: string;
  spaceType: SpaceType;
  visibility: 'public' | 'private' | 'invite_only';
  ownerId: string;
  orgId: string | null;
  projectId: string | null;
  tags: string[];
  rulesText: string;
  welcomeMessage: string;
  createdAt: string;
}

interface NetworkSpaceMember {
  spaceId: string;
  userId: string;
  role: 'owner' | 'admin' | 'moderator' | 'member';
  status: 'active' | 'pending' | 'banned';
  joinedAt: string;
}

interface NetworkSpaceInvite {
  id: string;
  spaceId: string;
  code: string;
  createdBy: string;
  maxUses: number;
  usesCount: number;
  expiresAt: string | null;
  createdAt: string;
}

interface NetworkChannel {
  id: string;
  spaceId: string;
  slug: string;
  name: string;
  category: NetworkChannelCategory;
  description: string;
  isPrivate: boolean;
  allowedRoles: Array<'owner' | 'admin' | 'moderator' | 'member'>;
  topicTags: string[];
  voiceProviderStatus: 'unconfigured';
  position: number;
  createdAt: string;
}

interface NetworkChannelMessage {
  id: string;
  channelId: string;
  spaceId: string;
  senderId: string;
  threadRootId: string | null;
  replyToId: string | null;
  body: string;
  topicTags: string[];
  mentions: string[];
  isPinned: boolean;
  isEdited: boolean;
  isDeleted: boolean;
  clientMessageId: string | null;
  reactions: Record<string, string[]>;
  createdAt: string;
  updatedAt: string;
}

interface NetworkEvent {
  id: string;
  slug: string;
  title: string;
  description: string;
  eventType: NetworkEventType;
  hostUserId: string;
  spaceId: string | null;
  channelId: string | null;
  projectId: string | null;
  tags: string[];
  startsAt: string;
  endsAt: string | null;
  timezone: string;
  meetingUrl: string | null;
  maxAttendees: number | null;
  status: 'scheduled' | 'live' | 'completed' | 'cancelled';
  createdAt: string;
}

interface NetworkEventRegistration {
  eventId: string;
  userId: string;
  status: 'going' | 'interested' | 'attended' | 'cancelled';
  reminderEnabled: boolean;
  registeredAt: string;
}

interface NetworkReport {
  id: string;
  reporterId: string;
  targetType: 'user' | 'dm_message' | 'channel_message' | 'space' | 'event' | 'match';
  targetId: string;
  reason: string;
  details: string;
  status: 'open' | 'reviewing' | 'resolved' | 'dismissed';
  resolutionNote: string;
  resolvedBy: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

function nowIso(): string {
  return new Date().toISOString();
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'item';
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
  const matches = body.match(/@([a-z0-9-]{2,32})/gi) ?? [];
  return [...new Set(matches.map((m) => m.slice(1).toLowerCase()))].slice(0, 10);
}

function safeRateLimit(bucket: Map<string, number[]>, key: string, maxPerMinute: number): boolean {
  const now = Date.now();
  const windowStart = now - 60_000;
  const recent = (bucket.get(key) ?? []).filter((t) => t > windowStart);
  if (recent.length >= maxPerMinute) {
    bucket.set(key, recent);
    return false;
  }
  recent.push(now);
  bucket.set(key, recent);
  return true;
}

export function registerNetworkRoutes(
  app: Express,
  store: PreviewStore,
  requireAuth: (req: Request, res: Response) => StoredUser | null,
  hooks: NetworkHooks = {},
): void {
  const profiles = new Map<string, NetworkProfileData>();
  const hiddenRecs = new Map<string, Set<string>>();
  const matchFeedback: Array<{ id: string; userId: string; targetUserId: string; feedbackType: string; note: string; createdAt: string }> = [];
  const connections = new Map<string, NetworkConnection>();
  const follows = new Set<string>(); // `${followerId}:${targetId}`
  const blocks = new Set<string>(); // `${blockerId}:${blockedId}`

  const conversations = new Map<string, DmConversation>();
  const participants: DmParticipant[] = [];
  const dmMessages: DmMessage[] = [];

  const spaces = new Map<string, NetworkSpace>();
  const spaceMembers: NetworkSpaceMember[] = [];
  const spaceInvites = new Map<string, NetworkSpaceInvite>();
  const channels = new Map<string, NetworkChannel>();
  const channelMessages: NetworkChannelMessage[] = [];

  const events = new Map<string, NetworkEvent>();
  const eventRegistrations: NetworkEventRegistration[] = [];
  const networkReports: NetworkReport[] = [];

  const messageRateLimit = new Map<string, number[]>();
  const requestRateLimit = new Map<string, number[]>();

  function getOrInitProfile(userId: string): NetworkProfileData {
    const existing = profiles.get(userId);
    if (existing) return existing;
    const u = store.findUserById(userId);
    const created: NetworkProfileData = {
      userId,
      technicalInterests: u ? [...u.interests, ...u.skills].slice(0, 12) : [],
      personalInterests: [],
      engineeringPreferences: { ...DEFAULT_ENGINEERING_PREFS },
      naturalLanguageIntro: '',
      currentExplorations: '',
      projectsToBuild: '',
      technologiesToLearn: [],
      topicsToDiscuss: [],
      canHelpWith: u ? [...u.skills].slice(0, 6) : [],
      needsHelpWith: [],
      networkingGoals: ['project_collaborators', 'exchange_ideas'],
      networkingModes: ['technical_discussion', 'project_collaboration'],
      collaborationPreferences: { ...DEFAULT_COLLABORATION_PREFS },
      discoverable: true,
      personalizationEnabled: true,
      allowMessagesFrom: 'connections',
      allowConnectionRequests: true,
      presenceStatus: 'offline',
      presenceVisible: true,
      ageTier: 'unset',
      updatedAt: nowIso(),
    };
    profiles.set(userId, created);
    return created;
  }

  function isBlockedBetween(a: string, b: string): boolean {
    return blocks.has(`${a}:${b}`) || blocks.has(`${b}:${a}`);
  }

  function findConnectionBetween(a: string, b: string): NetworkConnection | undefined {
    for (const c of connections.values()) {
      if (
        (c.requesterId === a && c.recipientId === b) ||
        (c.requesterId === b && c.recipientId === a)
      ) {
        return c;
      }
    }
    return undefined;
  }

  function isConnected(a: string, b: string): boolean {
    return findConnectionBetween(a, b)?.status === 'accepted';
  }

  function getAcceptedConnectionIds(userId: string): Set<string> {
    const out = new Set<string>();
    for (const c of connections.values()) {
      if (c.status !== 'accepted') continue;
      if (c.requesterId === userId) out.add(c.recipientId);
      if (c.recipientId === userId) out.add(c.requesterId);
    }
    return out;
  }

  function getMutualConnectionCount(a: string, b: string): number {
    const aSet = getAcceptedConnectionIds(a);
    const bSet = getAcceptedConnectionIds(b);
    let count = 0;
    for (const id of aSet) {
      if (bSet.has(id)) count += 1;
    }
    return count;
  }

  function getSpaceMember(spaceId: string, userId: string): NetworkSpaceMember | undefined {
    return spaceMembers.find((m) => m.spaceId === spaceId && m.userId === userId);
  }

  function canAccessChannel(channel: NetworkChannel, space: NetworkSpace, userId: string | null): boolean {
    const member = userId ? getSpaceMember(space.id, userId) : undefined;
    if (member?.status === 'banned') return false;
    if (space.visibility !== 'public' && (!member || member.status !== 'active')) return false;
    if (!channel.isPrivate) return true;
    if (!member || member.status !== 'active') return false;
    return channel.allowedRoles.includes(member.role);
  }

  function publicPresenceFor(userId: string): PresenceStatus {
    const p = getOrInitProfile(userId);
    if (!p.presenceVisible || p.presenceStatus === 'invisible') return 'offline';
    return p.presenceStatus;
  }

  function listAllActiveUsers(): StoredUser[] {
    const results: StoredUser[] = [];
    const seen = new Set<string>();
    const active = store.searchActiveUsers('');
    for (const pub of active) {
      const full = store.findUserById(pub.id);
      if (full && !seen.has(full.id)) {
        seen.add(full.id);
        results.push(full);
      }
    }
    return results;
  }

  function serializeUserMini(userId: string) {
    const u = store.findUserById(userId);
    if (!u) return null;
    const pub = store.toPublicUser(u);
    return {
      id: pub.id,
      username: pub.username,
      displayName: pub.displayName,
      bio: pub.bio,
      skills: pub.skills,
      presence: publicPresenceFor(pub.id),
      isDemo: pub.isDemo,
    };
  }

  function seedDemoNetwork(): void {
    const seededUsers = listAllActiveUsers();
    if (seededUsers.length === 0) return;

    const u1 = seededUsers[0];
    const u2 = seededUsers[1];
    const u3 = seededUsers[2];
    const u4 = seededUsers[3];

    if (u1) {
      profiles.set(u1.id, {
        ...getOrInitProfile(u1.id),
        technicalInterests: ['Rust', 'Linux', 'Embedded systems', 'ESP32', 'Open-source development'],
        personalInterests: ['DIY projects', 'Unusual engineering ideas', 'Space exploration'],
        engineeringPreferences: {
          buildApproach: 'from_scratch',
          projectStyle: 'experimental',
          focus: 'research',
          licensing: 'open_source',
          domainLean: 'hardware',
          workStyle: 'both',
          philosophyNote: 'Prefer readable small systems over bloated stacks.',
          creativeInfluences: 'Vintage synthesizers and Apollo guidance architecture.',
        },
        currentExplorations: 'Experimenting with ESP32 sensor meshes, low-latency Rust telemetry, and custom Linux tooling.',
        projectsToBuild: 'An open-source pocket telemetry node for robotics field tests.',
        technologiesToLearn: ['CAD & mechanical design', 'Verilog'],
        topicsToDiscuss: ['Embedded AI', 'Deterministic systems', 'Open hardware'],
        canHelpWith: ['Rust', 'Linux', 'Embedded systems'],
        needsHelpWith: ['CAD & mechanical design', 'Design'],
        networkingGoals: ['project_collaborators', 'open_source', 'tech_friends'],
        networkingModes: ['technical_discussion', 'project_collaboration', 'hobby'],
        collaborationPreferences: {
          teamSize: 'small_3_5',
          workingStyle: 'async_first',
          communicationStyle: 'direct_written',
          remotePreferred: true,
          availabilityHours: '6–10 hrs/week',
          preferredTimezone: 'UTC+0',
          projectDuration: 'months',
          contributionRoles: ['systems', 'maintainer'],
        },
        allowMessagesFrom: 'everyone',
        presenceStatus: 'online',
      });
    }

    if (u2) {
      profiles.set(u2.id, {
        ...getOrInitProfile(u2.id),
        technicalInterests: ['Robotics', 'CAD & mechanical design', 'Electronics', 'Python', 'AI and machine learning'],
        personalInterests: ['DIY projects', 'Photography', 'Science'],
        engineeringPreferences: {
          buildApproach: 'from_scratch',
          projectStyle: 'experimental',
          focus: 'research',
          licensing: 'open_source',
          domainLean: 'hardware',
          workStyle: 'team',
          philosophyNote: 'Hardware prototypes teach faster than slides.',
          creativeInfluences: 'Open-source rover teams and biomimetic mechanics.',
        },
        currentExplorations: 'Designing modular 3D-printed actuators and camera rigs for lightweight autonomous rovers.',
        projectsToBuild: 'A field-repairable rover chassis that anyone can print and wire in a weekend.',
        technologiesToLearn: ['Rust', 'Embedded systems'],
        topicsToDiscuss: ['Robotics', 'Field testing', 'Open hardware'],
        canHelpWith: ['CAD & mechanical design', 'Robotics', 'Electronics'],
        needsHelpWith: ['Rust', 'Linux'],
        networkingGoals: ['project_collaborators', 'open_source', 'research_collaborators'],
        networkingModes: ['project_collaboration', 'research', 'hobby'],
        allowMessagesFrom: 'everyone',
        presenceStatus: 'idle',
      });
    }

    if (u3) {
      profiles.set(u3.id, {
        ...getOrInitProfile(u3.id),
        technicalInterests: ['TypeScript', 'Web development', 'Databases', 'Distributed systems', 'Open-source development'],
        personalInterests: ['Design', 'Writing', 'Reading'],
        engineeringPreferences: {
          buildApproach: 'balanced',
          projectStyle: 'practical',
          focus: 'product',
          licensing: 'open_source',
          domainLean: 'software',
          workStyle: 'team',
          philosophyNote: 'Fast, boring foundations unlock creative interfaces.',
          creativeInfluences: 'Classic developer manuals and minimalist print typography.',
        },
        currentExplorations: 'Building accessible local-first collaboration interfaces and crisp developer tooling.',
        projectsToBuild: 'A calm engineering notebook for small open-source teams.',
        technologiesToLearn: ['AI and machine learning', 'Go'],
        topicsToDiscuss: ['Interface craft', 'Local-first apps', 'Mentorship'],
        canHelpWith: ['TypeScript', 'Web development', 'Design'],
        needsHelpWith: ['AI and machine learning'],
        networkingGoals: ['project_collaborators', 'mentors', 'exchange_ideas'],
        networkingModes: ['professional', 'project_collaboration', 'mentorship'],
        allowMessagesFrom: 'connections',
        presenceStatus: 'online',
      });
    }

    if (u4) {
      profiles.set(u4.id, {
        ...getOrInitProfile(u4.id),
        technicalInterests: ['AI and machine learning', 'Python', 'Research', 'Mathematics', 'Compilers'],
        personalInterests: ['Music', 'Science', 'Reading'],
        engineeringPreferences: {
          buildApproach: 'from_scratch',
          projectStyle: 'experimental',
          focus: 'research',
          licensing: 'open_source',
          domainLean: 'software',
          workStyle: 'both',
          philosophyNote: 'Reproducible benchmarks over hype.',
          creativeInfluences: 'Signal processing papers and algorithmic music.',
        },
        currentExplorations: 'Small quantized models on edge boards and reproducible eval harnesses.',
        projectsToBuild: 'Open benchmark suite for compact coding and robotics models.',
        technologiesToLearn: ['Web development', 'Rust'],
        topicsToDiscuss: ['ML evaluation', 'Audio synthesis', 'Math proofs'],
        canHelpWith: ['AI and machine learning', 'Python', 'Research'],
        needsHelpWith: ['Web development', 'TypeScript'],
        networkingGoals: ['research_collaborators', 'study_partners', 'open_source'],
        networkingModes: ['research', 'study_partner', 'technical_discussion'],
        allowMessagesFrom: 'connections',
        presenceStatus: 'dnd',
      });
    }

    // Seed sample Spaces
    const owner = u1 ?? seededUsers[0];
    const spaceSpecs: Array<{
      slug: string;
      name: string;
      description: string;
      spaceType: SpaceType;
      tags: string[];
      rulesText: string;
      welcomeMessage: string;
      channels: Array<{ slug: string; name: string; category: NetworkChannelCategory; description: string }>;
    }> = [
      {
        slug: 'embedded-robotics-lab',
        name: 'Embedded & Robotics Lab',
        description: 'Open-source firmware, ESP32 nodes, custom PCBs, CAD rigs, and unusual hardware experiments.',
        spaceType: 'hobby',
        tags: ['Robotics', 'Embedded systems', 'ESP32', 'Open-source development'],
        rulesText: 'Share schematics, cite sources, keep feedback constructive, and never share private credentials.',
        welcomeMessage: 'Welcome! Drop a quick intro in #general with what hardware you are currently tinkering with.',
        channels: [
          { slug: 'general', name: 'general', category: 'general', description: 'Introductions and casual hardware talk' },
          { slug: 'build-logs', name: 'build-logs', category: 'project_sharing', description: 'Weekly experiments, demos, and lessons learned' },
          { slug: 'firmware-help', name: 'firmware-help', category: 'help', description: 'Debugging Rust, C, ESP32, and sensor buses' },
          { slug: 'voice-workbench', name: 'voice-workbench', category: 'voice', description: 'Live workbench call (requires WebRTC setup)' },
        ],
      },
      {
        slug: 'systems-and-compilers',
        name: 'Systems & Compilers',
        description: 'Deep technical discussions around Linux internals, Rust, databases, parsers, and performance.',
        spaceType: 'technology',
        tags: ['Linux', 'Rust', 'Distributed systems', 'Compilers', 'Databases'],
        rulesText: 'Back performance claims with reproducible benchmarks. Welcome learners asking clear questions.',
        welcomeMessage: 'Welcome to Systems & Compilers. Share the trickiest bug or paper you read this week.',
        channels: [
          { slug: 'general', name: 'general', category: 'general', description: 'Say hello and share what you are building' },
          { slug: 'papers-and-notes', name: 'papers-and-notes', category: 'research', description: 'Annotated reading notes and benchmarks' },
          { slug: 'questions', name: 'questions', category: 'questions', description: 'Ask about internals, memory models, and tooling' },
        ],
      },
      {
        slug: 'indie-oss-builders',
        name: 'Indie Open-Source Builders',
        description: 'A friendly space for finding co-builders, reviewing interfaces, and shipping maintained OSS tools.',
        spaceType: 'open_source',
        tags: ['Open-source development', 'TypeScript', 'Web development', 'Design'],
        rulesText: 'Respect maintainers’ time. Share actionable reviews rather than drive-by feature demands.',
        welcomeMessage: 'Tell us about an open-source tool you maintain or want to help build.',
        channels: [
          { slug: 'announcements', name: 'announcements', category: 'announcements', description: 'Releases and community updates' },
          { slug: 'general', name: 'general', category: 'general', description: 'Open conversation and intros' },
          { slug: 'looking-for-collaborators', name: 'looking-for-collaborators', category: 'project_sharing', description: 'Find complementary teammates for active repos' },
        ],
      },
    ];

    for (const spec of spaceSpecs) {
      const spaceId = `space_${spec.slug}`;
      const createdAt = nowIso();
      spaces.set(spaceId, {
        id: spaceId,
        slug: spec.slug,
        name: spec.name,
        description: spec.description,
        spaceType: spec.spaceType,
        visibility: 'public',
        ownerId: owner.id,
        orgId: null,
        projectId: null,
        tags: spec.tags,
        rulesText: spec.rulesText,
        welcomeMessage: spec.welcomeMessage,
        createdAt,
      });
      seededUsers.slice(0, 4).forEach((memberUser, idx) => {
        spaceMembers.push({
          spaceId,
          userId: memberUser.id,
          role: idx === 0 ? 'owner' : idx === 1 ? 'moderator' : 'member',
          status: 'active',
          joinedAt: createdAt,
        });
      });
      spec.channels.forEach((ch, idx) => {
        const chId = `ch_${spec.slug}_${ch.slug}`;
        channels.set(chId, {
          id: chId,
          spaceId,
          slug: ch.slug,
          name: ch.name,
          category: ch.category,
          description: ch.description,
          isPrivate: false,
          allowedRoles: ['owner', 'admin', 'moderator', 'member'],
          topicTags: spec.tags.slice(0, 2),
          voiceProviderStatus: 'unconfigured',
          position: idx,
          createdAt,
        });
        if (idx === 0) {
          channelMessages.push({
            id: `cmsg_${chId}_seed`,
            channelId: chId,
            spaceId,
            senderId: owner.id,
            threadRootId: null,
            replyToId: null,
            body: `[Sample community note] ${spec.welcomeMessage}`,
            topicTags: spec.tags.slice(0, 2),
            mentions: [],
            isPinned: true,
            isEdited: false,
            isDeleted: false,
            clientMessageId: null,
            reactions: {},
            createdAt,
            updatedAt: createdAt,
          });
        }
      });
    }

    // Seed sample interest-based networking events
    const inTwoDays = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
    const inFiveDays = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
    const ev1Id = 'evt_robotics_show_tell';
    events.set(ev1Id, {
      id: ev1Id,
      slug: 'open-robotics-build-circle',
      title: 'Open Robotics & Embedded Build Circle (Sample)',
      description: 'Casual 60-minute session for developers sharing ESP32, ROS, PCB, and mechanical prototypes. Great way to meet complementary collaborators.',
      eventType: 'robotics_session',
      hostUserId: owner.id,
      spaceId: 'space_embedded-robotics-lab',
      channelId: 'ch_embedded-robotics-lab_general',
      projectId: null,
      tags: ['Robotics', 'Embedded systems', 'ESP32', 'CAD & mechanical design'],
      startsAt: inTwoDays,
      endsAt: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000 + 3600_000).toISOString(),
      timezone: 'UTC',
      meetingUrl: null,
      maxAttendees: 40,
      status: 'scheduled',
      createdAt: nowIso(),
    });
    const ev2Id = 'evt_oss_pair_review';
    events.set(ev2Id, {
      id: ev2Id,
      slug: 'oss-portfolio-and-project-review',
      title: 'Open-Source Portfolio & Project Intro Session (Sample)',
      description: 'Meet developers exploring new open-source ideas, swap honest architecture feedback, and find study or build partners.',
      eventType: 'portfolio_review',
      hostUserId: (u3 ?? owner).id,
      spaceId: 'space_indie-oss-builders',
      channelId: 'ch_indie-oss-builders_general',
      projectId: null,
      tags: ['Open-source development', 'TypeScript', 'Web development', 'Design'],
      startsAt: inFiveDays,
      endsAt: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000 + 3600_000).toISOString(),
      timezone: 'UTC',
      meetingUrl: null,
      maxAttendees: 50,
      status: 'scheduled',
      createdAt: nowIso(),
    });
  }

  seedDemoNetwork();

  // ---- Metadata & Honest Voice Readiness ----
  app.get('/api/network/meta', (_req, res) => {
    res.json({
      technicalInterests: TECHNICAL_INTEREST_OPTIONS,
      personalInterests: PERSONAL_INTEREST_OPTIONS,
      goals: NETWORKING_GOALS,
      modes: NETWORKING_MODES,
      spaceTypes: SPACE_TYPES,
      channelCategories: CHANNEL_CATEGORIES,
      eventTypes: EVENT_TYPES,
      realtimeVoice: getRealtimeVoiceStatus(process.env as Record<string, string | undefined>),
      storageAttachmentsConfigured: false,
    });
  });

  app.get('/api/network/voice/status', (_req, res) => {
    res.json(getRealtimeVoiceStatus(process.env as Record<string, string | undefined>));
  });

  // ---- Natural-language Interest Parser (editable, transparent, zero LLM calls) ----
  app.post('/api/network/parse-interests', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const text = typeof req.body?.text === 'string' ? req.body.text.slice(0, 1500) : '';
    if (!text.trim()) {
      res.status(400).json({ error: 'Describe what you enjoy building or exploring first.' });
      return;
    }
    res.json(parseNaturalLanguageInterests(text));
  });

  // ---- Networking Profiles ----
  app.get('/api/network/profile/me', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({ profile: getOrInitProfile(user.id) });
  });

  app.put('/api/network/profile/me', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const p = getOrInitProfile(user.id);
    const body = req.body ?? {};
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

    const nextAgeTier: AgeTier = validAgeTier.includes(body.ageTier) ? body.ageTier : p.ageTier;
    let nextMsgPerm: MessagePermission = validMsgPerm.includes(body.allowMessagesFrom) ? body.allowMessagesFrom : p.allowMessagesFrom;
    // Enforce safe default for younger users: never allow unrestricted everyone-to-minor messaging
    if (nextAgeTier === 'minor' && nextMsgPerm === 'everyone') {
      nextMsgPerm = 'connections';
    }

    const updated: NetworkProfileData = {
      userId: user.id,
      technicalInterests: body.technicalInterests !== undefined ? cleanStringList(body.technicalInterests, 30, 50) : p.technicalInterests,
      personalInterests: body.personalInterests !== undefined ? cleanStringList(body.personalInterests, 25, 50) : p.personalInterests,
      engineeringPreferences: {
        buildApproach: validBuild.includes(engRaw.buildApproach ?? '') ? engRaw.buildApproach! : p.engineeringPreferences.buildApproach,
        projectStyle: validStyle.includes(engRaw.projectStyle ?? '') ? engRaw.projectStyle! : p.engineeringPreferences.projectStyle,
        focus: validFocus.includes(engRaw.focus ?? '') ? engRaw.focus! : p.engineeringPreferences.focus,
        licensing: validLic.includes(engRaw.licensing ?? '') ? engRaw.licensing! : p.engineeringPreferences.licensing,
        domainLean: validDomain.includes(engRaw.domainLean ?? '') ? engRaw.domainLean! : p.engineeringPreferences.domainLean,
        workStyle: validWork.includes(engRaw.workStyle ?? '') ? engRaw.workStyle! : p.engineeringPreferences.workStyle,
        philosophyNote: typeof engRaw.philosophyNote === 'string' ? engRaw.philosophyNote.trim().slice(0, 300) : p.engineeringPreferences.philosophyNote,
        creativeInfluences: typeof engRaw.creativeInfluences === 'string' ? engRaw.creativeInfluences.trim().slice(0, 300) : p.engineeringPreferences.creativeInfluences,
      },
      naturalLanguageIntro: typeof body.naturalLanguageIntro === 'string' ? body.naturalLanguageIntro.trim().slice(0, 1200) : p.naturalLanguageIntro,
      currentExplorations: typeof body.currentExplorations === 'string' ? body.currentExplorations.trim().slice(0, 600) : p.currentExplorations,
      projectsToBuild: typeof body.projectsToBuild === 'string' ? body.projectsToBuild.trim().slice(0, 600) : p.projectsToBuild,
      technologiesToLearn: body.technologiesToLearn !== undefined ? cleanStringList(body.technologiesToLearn, 20, 50) : p.technologiesToLearn,
      topicsToDiscuss: body.topicsToDiscuss !== undefined ? cleanStringList(body.topicsToDiscuss, 20, 50) : p.topicsToDiscuss,
      canHelpWith: body.canHelpWith !== undefined ? cleanStringList(body.canHelpWith, 20, 50) : p.canHelpWith,
      needsHelpWith: body.needsHelpWith !== undefined ? cleanStringList(body.needsHelpWith, 20, 50) : p.needsHelpWith,
      networkingGoals: body.networkingGoals !== undefined ? cleanStringList(body.networkingGoals, 12, 40) : p.networkingGoals,
      networkingModes: body.networkingModes !== undefined ? cleanStringList(body.networkingModes, 8, 40) : p.networkingModes,
      collaborationPreferences: {
        teamSize: ['solo_pair', 'small_3_5', 'medium_6_10', 'flexible'].includes(colRaw.teamSize ?? '') ? colRaw.teamSize! : p.collaborationPreferences.teamSize,
        workingStyle: ['async_first', 'sync_heavy', 'hybrid'].includes(colRaw.workingStyle ?? '') ? colRaw.workingStyle! : p.collaborationPreferences.workingStyle,
        communicationStyle: ['direct_written', 'paired_sessions', 'flexible'].includes(colRaw.communicationStyle ?? '') ? colRaw.communicationStyle! : p.collaborationPreferences.communicationStyle,
        remotePreferred: typeof colRaw.remotePreferred === 'boolean' ? colRaw.remotePreferred : p.collaborationPreferences.remotePreferred,
        availabilityHours: typeof colRaw.availabilityHours === 'string' ? colRaw.availabilityHours.trim().slice(0, 60) : p.collaborationPreferences.availabilityHours,
        preferredTimezone: typeof colRaw.preferredTimezone === 'string' ? colRaw.preferredTimezone.trim().slice(0, 40) : p.collaborationPreferences.preferredTimezone,
        projectDuration: ['weekend', 'weeks', 'months', 'long_term', 'flexible'].includes(colRaw.projectDuration ?? '') ? colRaw.projectDuration! : p.collaborationPreferences.projectDuration,
        contributionRoles: colRaw.contributionRoles !== undefined ? cleanStringList(colRaw.contributionRoles, 10, 40) : p.collaborationPreferences.contributionRoles,
      },
      discoverable: typeof body.discoverable === 'boolean' ? body.discoverable : p.discoverable,
      personalizationEnabled: typeof body.personalizationEnabled === 'boolean' ? body.personalizationEnabled : p.personalizationEnabled,
      allowMessagesFrom: nextMsgPerm,
      allowConnectionRequests: typeof body.allowConnectionRequests === 'boolean' ? body.allowConnectionRequests : p.allowConnectionRequests,
      presenceStatus: validPresence.includes(body.presenceStatus) ? body.presenceStatus : p.presenceStatus,
      presenceVisible: typeof body.presenceVisible === 'boolean' ? body.presenceVisible : p.presenceVisible,
      ageTier: nextAgeTier,
      updatedAt: nowIso(),
    };

    profiles.set(user.id, updated);
    res.json({ profile: updated });
  });

  app.get('/api/network/profiles/:username', (req, res) => {
    const target = store.findUserByUsername(req.params.username);
    if (!target) {
      res.status(404).json({ error: 'Developer profile not found.' });
      return;
    }
    const viewer = store.resolveSession(req.headers.authorization?.replace(/^Bearer\s+/i, ''));
    if (viewer && isBlockedBetween(viewer.id, target.id)) {
      res.status(404).json({ error: 'Developer profile not found.' });
      return;
    }
    const targetProfile = getOrInitProfile(target.id);
    if (!targetProfile.discoverable && viewer?.id !== target.id) {
      res.status(403).json({ error: 'This developer has limited networking profile visibility.' });
      return;
    }

    const viewerConn = viewer && viewer.id !== target.id ? findConnectionBetween(viewer.id, target.id) : undefined;
    const isFollowing = viewer ? follows.has(`${viewer.id}:${target.id}`) : false;
    const mutualConnections = viewer && viewer.id !== target.id ? getMutualConnectionCount(viewer.id, target.id) : 0;
    const sharedSpaceNames: string[] = [];
    if (viewer && viewer.id !== target.id) {
      for (const s of spaces.values()) {
        if (
          getSpaceMember(s.id, viewer.id)?.status === 'active' &&
          getSpaceMember(s.id, target.id)?.status === 'active'
        ) {
          sharedSpaceNames.push(s.name);
        }
      }
    }
    const match =
      viewer && viewer.id !== target.id
        ? computeExplainableMatch(
            { userId: viewer.id, skills: viewer.skills, profile: getOrInitProfile(viewer.id), publicProjectTechs: [] },
            {
              userId: target.id,
              skills: target.skills,
              profile: targetProfile,
              sharedSpaceNames,
              sharedProjectNames: [],
              publicProjectTechs: [],
            },
          )
        : null;

    res.json({
      user: store.toPublicUser(target),
      networkProfile: {
        ...targetProfile,
        ageTier: undefined, // Never disclose age tier publicly
        presenceStatus: publicPresenceFor(target.id),
      },
      relationship: viewer
        ? {
            connectionStatus: viewerConn?.status ?? 'none',
            connectionId: viewerConn?.id ?? null,
            direction: viewerConn ? (viewerConn.requesterId === viewer.id ? 'outgoing' : 'incoming') : null,
            following: isFollowing,
            mutualConnections,
            sharedCommunities: sharedSpaceNames,
            canMessage: canInitiateDirectMessage({
              senderId: viewer.id,
              recipientId: target.id,
              senderAgeTier: getOrInitProfile(viewer.id).ageTier,
              recipientAgeTier: targetProfile.ageTier,
              recipientAllowMessagesFrom: targetProfile.allowMessagesFrom,
              isConnected: viewerConn?.status === 'accepted',
              isBlocked: isBlockedBetween(viewer.id, target.id),
              shareVerifiedCommunity: sharedSpaceNames.length > 0,
            }),
          }
        : null,
      match,
    });
  });

  // ---- People Discovery & Explainable Multi-Dimensional Matching ----
  app.get('/api/network/discover', (req, res) => {
    const viewer = store.resolveSession(req.headers.authorization?.replace(/^Bearer\s+/i, ''));
    const mode = typeof req.query.mode === 'string' ? req.query.mode : 'all'; // all | similar | complementary | collaborators | mentors | goals
    const query = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const interest = typeof req.query.interest === 'string' ? req.query.interest.trim().toLowerCase() : '';
    const goal = typeof req.query.goal === 'string' ? req.query.goal.trim().toLowerCase() : '';
    const netMode = typeof req.query.netMode === 'string' ? req.query.netMode.trim().toLowerCase() : '';

    const viewerProfile = viewer ? getOrInitProfile(viewer.id) : null;
    const viewerTechs = viewer
      ? store
          .listProjects(viewer.id, false)
          .filter((p) => p.ownerId === viewer.id)
          .flatMap((p) => p.technologies)
      : [];
    const viewerHidden = viewer ? hiddenRecs.get(viewer.id) ?? new Set<string>() : new Set<string>();
    const allProjects = store.listProjects(viewer?.id ?? null, false);

    const candidates = listAllActiveUsers()
      .filter((u) => {
        if (viewer && u.id === viewer.id) return false;
        if (viewer && isBlockedBetween(viewer.id, u.id)) return false;
        if (viewer && viewerHidden.has(u.id)) return false;
        const p = getOrInitProfile(u.id);
        if (!p.discoverable) return false;
        if (query) {
          const hay = `${u.displayName} ${u.username} ${u.bio} ${p.currentExplorations} ${p.technicalInterests.join(' ')} ${p.personalInterests.join(' ')} ${u.skills.join(' ')}`.toLowerCase();
          if (!hay.includes(query)) return false;
        }
        if (interest) {
          const combined = [...p.technicalInterests, ...p.personalInterests, ...u.skills, ...p.topicsToDiscuss].map((s) => s.toLowerCase());
          if (!combined.some((c) => c.includes(interest))) return false;
        }
        if (goal && !p.networkingGoals.some((g) => g.toLowerCase() === goal)) return false;
        if (netMode && !p.networkingModes.some((m) => m.toLowerCase() === netMode)) return false;
        if (mode === 'mentors' && !p.networkingModes.includes('mentorship') && p.canHelpWith.length === 0) return false;
        return true;
      })
      .map((u) => {
        const p = getOrInitProfile(u.id);
        const sharedSpaceNames: string[] = [];
        if (viewer) {
          for (const s of spaces.values()) {
            if (getSpaceMember(s.id, viewer.id)?.status === 'active' && getSpaceMember(s.id, u.id)?.status === 'active') {
              sharedSpaceNames.push(s.name);
            }
          }
        }
        const sharedProjectNames = viewer
          ? allProjects
              .filter((proj) => proj.ownerId === viewer.id || proj.ownerId === u.id)
              .filter((proj) => {
                const detail = store.getProjectDetail(proj.slug, viewer.id);
                if (!detail) return false;
                const ids = new Set(detail.members.filter((c) => c.membershipStatus === 'active').map((c) => c.userId));
                return ids.has(viewer.id) && ids.has(u.id);
              })
              .map((proj) => proj.name)
          : [];
        const publicProjectTechs = allProjects.filter((proj) => proj.ownerId === u.id).flatMap((proj) => proj.technologies);

        const personalizationOn = viewer && viewerProfile?.personalizationEnabled;
        const match = personalizationOn && viewerProfile
          ? computeExplainableMatch(
              { userId: viewer.id, skills: viewer.skills, profile: viewerProfile, publicProjectTechs: viewerTechs },
              {
                userId: u.id,
                skills: u.skills,
                profile: p,
                sharedSpaceNames,
                sharedProjectNames,
                publicProjectTechs,
              },
            )
          : null;

        const conn = viewer ? findConnectionBetween(viewer.id, u.id) : undefined;
        return {
          user: {
            id: u.id,
            username: u.username,
            displayName: u.displayName,
            bio: u.bio,
            skills: u.skills,
            availability: u.availability,
            presence: publicPresenceFor(u.id),
            isDemo: u.isDemo,
          },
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
                following: follows.has(`${viewer.id}:${u.id}`),
                mutualConnections: getMutualConnectionCount(viewer.id, u.id),
              }
            : null,
          match,
        };
      });

    // Sort strictly by the selected dimension (never a mysterious single score)
    if (viewer && viewerProfile?.personalizationEnabled) {
      candidates.sort((a, b) => {
        const dmA = a.match?.dimensions;
        const dmB = b.match?.dimensions;
        if (!dmA || !dmB) return 0;
        if (mode === 'similar') return dmB.interestSimilarity - dmA.interestSimilarity;
        if (mode === 'complementary') return dmB.skillComplementarity - dmA.skillComplementarity;
        if (mode === 'collaborators') return (dmB.projectRelevance + dmB.collaborationFit) - (dmA.projectRelevance + dmA.collaborationFit);
        if (mode === 'goals') return dmB.goalCompatibility - dmA.goalCompatibility;
        const sumA = dmA.interestSimilarity + dmA.skillComplementarity + dmA.projectRelevance + dmA.goalCompatibility + dmA.collaborationFit;
        const sumB = dmB.interestSimilarity + dmB.skillComplementarity + dmB.projectRelevance + dmB.goalCompatibility + dmB.collaborationFit;
        return sumB - sumA;
      });
    }

    res.json({
      people: candidates,
      personalizationEnabled: Boolean(viewerProfile?.personalizationEnabled),
      mode,
    });
  });

  app.post('/api/network/recommendations/:targetUserId/hide', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const set = hiddenRecs.get(user.id) ?? new Set<string>();
    set.add(req.params.targetUserId);
    hiddenRecs.set(user.id, set);
    res.json({ ok: true });
  });

  app.patch('/api/network/spaces/:slug/members/:userId', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const space = [...spaces.values()].find((s) => s.slug === req.params.slug);
    if (!space) {
      res.status(404).json({ error: 'Space not found.' });
      return;
    }
    const actor = getSpaceMember(space.id, user.id);
    const isPlatformMod = user.platformRole === 'admin' || user.platformRole === 'moderator';
    if (!isPlatformMod && (!actor || !['owner', 'admin', 'moderator'].includes(actor.role))) {
      res.status(403).json({ error: 'Space moderation privileges required.' });
      return;
    }
    const target = getSpaceMember(space.id, req.params.userId);
    if (!target) {
      res.status(404).json({ error: 'Member not found.' });
      return;
    }
    if (target.role === 'owner') {
      res.status(403).json({ error: 'Cannot modify the space owner.' });
      return;
    }
    if (
      typeof req.body?.role === 'string' &&
      ['admin', 'moderator', 'member'].includes(req.body.role) &&
      (actor?.role === 'owner' || isPlatformMod)
    ) {
      target.role = req.body.role as 'admin' | 'moderator' | 'member';
    }
    if (
      typeof req.body?.status === 'string' &&
      ['active', 'pending', 'banned'].includes(req.body.status)
    ) {
      target.status = req.body.status as 'active' | 'pending' | 'banned';
    }
    res.json({ ok: true, userId: target.userId, role: target.role, status: target.status });
  });

  app.post('/api/network/recommendations/:targetUserId/feedback', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const feedbackType = req.body?.feedbackType;
    if (!['not_relevant', 'incorrect_match', 'helpful'].includes(feedbackType)) {
      res.status(400).json({ error: 'Invalid feedbackType.' });
      return;
    }
    matchFeedback.push({
      id: crypto.randomUUID(),
      userId: user.id,
      targetUserId: req.params.targetUserId,
      feedbackType,
      note: typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 400) : '',
      createdAt: nowIso(),
    });
    res.status(201).json({ ok: true });
  });

  // ---- Project-Based Collaborator Recommendations ----
  app.get('/api/network/projects/:slug/collaborators', (req, res) => {
    const project = store.findProjectBySlug(req.params.slug);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const viewer = store.resolveSession(req.headers.authorization?.replace(/^Bearer\s+/i, ''));
    const detail = store.getProjectDetail(project.slug, viewer?.id ?? null);
    if (!detail) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const activeIds = new Set(detail.members.filter((c) => c.membershipStatus === 'active').map((c) => c.userId));
    const techLower = new Set(project.technologies.map((t) => t.toLowerCase()));
    const rolesLower = project.requiredRoles.map((r) => r.toLowerCase());

    const suggestions = listAllActiveUsers()
      .filter((u) => !activeIds.has(u.id))
      .filter((u) => !(viewer && isBlockedBetween(viewer.id, u.id)))
      .filter((u) => getOrInitProfile(u.id).discoverable)
      .map((u) => {
        const p = getOrInitProfile(u.id);
        const matchedTech = [...u.skills, ...p.technicalInterests].filter((s) => techLower.has(s.toLowerCase()));
        const uniqueTech = [...new Set(matchedTech)];
        const matchedRoles = p.collaborationPreferences.contributionRoles.filter((r) =>
          rolesLower.some((pr) => pr.includes(r.toLowerCase()) || r.toLowerCase().includes(pr)),
        );
        const reasons: string[] = [];
        if (uniqueTech.length > 0) reasons.push(`Matches project stack: ${uniqueTech.slice(0, 3).join(', ')}.`);
        if (matchedRoles.length > 0) reasons.push(`Interested in role: ${matchedRoles.join(', ')}.`);
        if (p.networkingGoals.includes('open_source') || p.networkingGoals.includes('project_collaborators')) {
          reasons.push('Actively open to project collaboration.');
        }
        return {
          user: serializeUserMini(u.id),
          matchedTech: uniqueTech,
          matchedRoles,
          reasons,
          relevanceRank: uniqueTech.length * 2 + matchedRoles.length * 3 + (reasons.length > 0 ? 1 : 0),
        };
      })
      .filter((s) => s.relevanceRank > 0)
      .sort((a, b) => b.relevanceRank - a.relevanceRank)
      .slice(0, 8);

    const linkedSpaces = [...spaces.values()]
      .filter((s) => s.projectId === project.id || s.tags.some((t) => techLower.has(t.toLowerCase())))
      .slice(0, 4)
      .map((s) => ({ id: s.id, slug: s.slug, name: s.name, description: s.description, spaceType: s.spaceType }));

    res.json({ project: { id: project.id, slug: project.slug, name: project.name }, suggestions, linkedSpaces });
  });

  // ---- Connections, Follows & Blocks ----
  app.get('/api/network/connections', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const accepted: Array<Record<string, unknown>> = [];
    const incoming: Array<Record<string, unknown>> = [];
    const outgoing: Array<Record<string, unknown>> = [];

    for (const c of connections.values()) {
      const otherId = c.requesterId === user.id ? c.recipientId : c.recipientId === user.id ? c.requesterId : null;
      if (!otherId) continue;
      if (isBlockedBetween(user.id, otherId)) continue;
      const other = serializeUserMini(otherId);
      if (!other) continue;
      const row = {
        id: c.id,
        status: c.status,
        introMessage: c.introMessage,
        connectionContext: c.connectionContext,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
        user: other,
        mutualConnections: getMutualConnectionCount(user.id, otherId),
      };
      if (c.status === 'accepted') accepted.push(row);
      else if (c.status === 'pending' && c.recipientId === user.id) incoming.push(row);
      else if (c.status === 'pending' && c.requesterId === user.id) outgoing.push(row);
    }

    const following: Array<ReturnType<typeof serializeUserMini>> = [];
    const blocked: Array<{ userId: string; username: string; displayName: string }> = [];
    for (const key of follows) {
      const [followerId, targetId] = key.split(':');
      if (followerId === user.id) {
        const mini = serializeUserMini(targetId);
        if (mini) following.push(mini);
      }
    }
    for (const key of blocks) {
      const [blockerId, blockedId] = key.split(':');
      if (blockerId === user.id) {
        const u = store.findUserById(blockedId);
        if (u) blocked.push({ userId: u.id, username: u.username, displayName: u.displayName });
      }
    }

    res.json({ accepted, incoming, outgoing, following, blocked });
  });

  app.post('/api/network/connections/request', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!safeRateLimit(requestRateLimit, user.id, 15)) {
      res.status(429).json({ error: 'Too many connection requests sent recently. Please slow down.' });
      return;
    }
    const targetUsername = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
    const target = store.findUserByUsername(targetUsername);
    if (!target) {
      res.status(404).json({ error: 'Developer not found.' });
      return;
    }
    if (target.id === user.id) {
      res.status(400).json({ error: 'You cannot connect with yourself.' });
      return;
    }
    if (isBlockedBetween(user.id, target.id)) {
      res.status(403).json({ error: 'Cannot send a connection request to this account.' });
      return;
    }
    const targetProfile = getOrInitProfile(target.id);
    if (!targetProfile.allowConnectionRequests) {
      res.status(403).json({ error: 'This developer is not accepting new connection requests right now.' });
      return;
    }

    const existing = findConnectionBetween(user.id, target.id);
    if (existing && (existing.status === 'pending' || existing.status === 'accepted')) {
      res.status(409).json({ error: `A connection already exists (${existing.status}).` });
      return;
    }

    const introMessage = typeof req.body?.introMessage === 'string' ? req.body.introMessage.trim().slice(0, 400) : '';
    const connectionContext = typeof req.body?.context === 'string' ? req.body.context.trim().slice(0, 80) : '';
    const id = existing?.id ?? crypto.randomUUID();
    const record: NetworkConnection = {
      id,
      requesterId: user.id,
      recipientId: target.id,
      status: 'pending',
      introMessage,
      connectionContext,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    connections.set(id, record);
    store.pushNotification(
      target.id,
      'invitation',
      `${user.displayName} sent you a connection request on Draftwork Network.`,
      '/network?tab=connections',
    );
    res.status(201).json({ connection: record });
  });

  app.post('/api/network/connections/:id/respond', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const conn = connections.get(req.params.id);
    if (!conn) {
      res.status(404).json({ error: 'Connection request not found.' });
      return;
    }
    const action = req.body?.action as string;
    if (action === 'accept' || action === 'decline') {
      if (conn.recipientId !== user.id || conn.status !== 'pending') {
        res.status(403).json({ error: 'Only the recipient can respond to a pending request.' });
        return;
      }
      conn.status = action === 'accept' ? 'accepted' : 'declined';
      conn.updatedAt = nowIso();
      if (action === 'accept') {
        store.pushNotification(
          conn.requesterId,
          'system',
          `${user.displayName} accepted your connection request.`,
          `/u/${user.username}`,
        );
      }
      res.json({ connection: conn });
      return;
    }
    if (action === 'withdraw') {
      if (conn.requesterId !== user.id || conn.status !== 'pending') {
        res.status(403).json({ error: 'Only the sender can withdraw a pending request.' });
        return;
      }
      conn.status = 'withdrawn';
      conn.updatedAt = nowIso();
      res.json({ connection: conn });
      return;
    }
    if (action === 'remove') {
      if (conn.requesterId !== user.id && conn.recipientId !== user.id) {
        res.status(403).json({ error: 'Not authorized to remove this connection.' });
        return;
      }
      conn.status = 'removed';
      conn.updatedAt = nowIso();
      res.json({ connection: conn });
      return;
    }
    res.status(400).json({ error: 'Action must be accept, decline, withdraw, or remove.' });
  });

  app.post('/api/network/follow/:username', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const target = store.findUserByUsername(req.params.username);
    if (!target || target.id === user.id) {
      res.status(400).json({ error: 'Invalid follow target.' });
      return;
    }
    if (isBlockedBetween(user.id, target.id)) {
      res.status(403).json({ error: 'Cannot follow a blocked account.' });
      return;
    }
    const key = `${user.id}:${target.id}`;
    if (follows.has(key)) {
      follows.delete(key);
      res.json({ following: false });
    } else {
      follows.add(key);
      res.json({ following: true });
    }
  });

  app.post('/api/network/block/:username', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const target = store.findUserByUsername(req.params.username);
    if (!target || target.id === user.id) {
      res.status(400).json({ error: 'Invalid block target.' });
      return;
    }
    blocks.add(`${user.id}:${target.id}`);
    follows.delete(`${user.id}:${target.id}`);
    follows.delete(`${target.id}:${user.id}`);
    const conn = findConnectionBetween(user.id, target.id);
    if (conn) {
      conn.status = 'removed';
      conn.updatedAt = nowIso();
    }
    res.json({ blocked: true, username: target.username });
  });

  app.delete('/api/network/block/:username', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const target = store.findUserByUsername(req.params.username);
    if (target) blocks.delete(`${user.id}:${target.id}`);
    res.json({ blocked: false });
  });

  // ---- Direct & Group Messaging ----
  app.get('/api/network/conversations', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const mine = participants
      .filter((p) => p.userId === user.id)
      .map((p) => {
        const conv = conversations.get(p.conversationId);
        if (!conv) return null;
        const memberUsers = participants
          .filter((mp) => mp.conversationId === conv.id)
          .map((mp) => serializeUserMini(mp.userId))
          .filter(Boolean);
        const convMsgs = dmMessages.filter((m) => m.conversationId === conv.id);
        const lastMsg = convMsgs[convMsgs.length - 1] ?? null;
        const unreadCount = convMsgs.filter((m) => {
          if (m.senderId === user.id || m.isDeleted) return false;
          if (!p.lastReadAt) return true;
          return m.createdAt > p.lastReadAt;
        }).length;
        return {
          ...conv,
          muted: p.muted,
          archived: p.archived,
          participants: memberUsers,
          lastMessage: lastMsg ? { body: lastMsg.isDeleted ? '[message deleted]' : lastMsg.body, senderId: lastMsg.senderId, createdAt: lastMsg.createdAt } : null,
          unreadCount,
        };
      })
      .filter(Boolean)
      .sort((a, b) => (b!.updatedAt > a!.updatedAt ? 1 : -1));

    res.json({ conversations: mine });
  });

  app.post('/api/network/conversations', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const kind = ['direct', 'group', 'project'].includes(req.body?.kind) ? req.body.kind : 'direct';
    const usernames = cleanStringList(req.body?.participantUsernames, 20, 40).map((u) => u.toLowerCase());
    if (usernames.length === 0) {
      res.status(400).json({ error: 'Specify at least one recipient username.' });
      return;
    }

    const targets: StoredUser[] = [];
    for (const uname of usernames) {
      const target = store.findUserByUsername(uname);
      if (!target) {
        res.status(404).json({ error: `User @${uname} not found.` });
        return;
      }
      if (target.id === user.id) continue;
      const perm = canInitiateDirectMessage({
        senderId: user.id,
        recipientId: target.id,
        senderAgeTier: getOrInitProfile(user.id).ageTier,
        recipientAgeTier: getOrInitProfile(target.id).ageTier,
        recipientAllowMessagesFrom: getOrInitProfile(target.id).allowMessagesFrom,
        isConnected: isConnected(user.id, target.id),
        isBlocked: isBlockedBetween(user.id, target.id),
        shareVerifiedCommunity: false,
      });
      if (!perm.allowed) {
        res.status(403).json({ error: perm.reason ?? 'Messaging this developer is restricted.' });
        return;
      }
      targets.push(target);
    }

    if (targets.length === 0) {
      res.status(400).json({ error: 'Select another developer to message.' });
      return;
    }

    // Reuse existing 1:1 direct conversation if present
    if (kind === 'direct' && targets.length === 1) {
      const other = targets[0];
      for (const conv of conversations.values()) {
        if (conv.kind !== 'direct') continue;
        const ids = participants.filter((p) => p.conversationId === conv.id).map((p) => p.userId);
        if (ids.length === 2 && ids.includes(user.id) && ids.includes(other.id)) {
          res.json({ conversation: conv, reused: true });
          return;
        }
      }
    }

    const conv: DmConversation = {
      id: crypto.randomUUID(),
      kind: targets.length > 1 && kind === 'direct' ? 'group' : kind,
      title: typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 80) : '',
      projectId: typeof req.body?.projectId === 'string' ? req.body.projectId : null,
      createdBy: user.id,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    conversations.set(conv.id, conv);
    const ts = nowIso();
    participants.push({ conversationId: conv.id, userId: user.id, role: 'owner', lastReadMessageId: null, lastReadAt: ts, muted: false, archived: false, joinedAt: ts });
    for (const t of targets) {
      participants.push({ conversationId: conv.id, userId: t.id, role: 'member', lastReadMessageId: null, lastReadAt: null, muted: false, archived: false, joinedAt: ts });
    }
    res.status(201).json({ conversation: conv });
  });

  app.get('/api/network/conversations/:id/messages', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const part = participants.find((p) => p.conversationId === req.params.id && p.userId === user.id);
    if (!part) {
      res.status(403).json({ error: 'You are not a member of this conversation.' });
      return;
    }
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const list = dmMessages
      .filter((m) => m.conversationId === req.params.id)
      .filter((m) => (!q ? true : !m.isDeleted && m.body.toLowerCase().includes(q)))
      .slice(-limit)
      .map((m) => ({
        ...m,
        body: m.isDeleted ? '' : m.body,
        sender: serializeUserMini(m.senderId),
      }));

    const latest = list[list.length - 1];
    if (latest) {
      part.lastReadMessageId = latest.id;
      part.lastReadAt = latest.createdAt;
    }

    res.json({ messages: list });
  });

  app.post('/api/network/conversations/:id/messages', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!safeRateLimit(messageRateLimit, user.id, 30)) {
      res.status(429).json({ error: 'Rate limit exceeded. Please pause before sending more messages.' });
      return;
    }
    const part = participants.find((p) => p.conversationId === req.params.id && p.userId === user.id);
    const conv = conversations.get(req.params.id);
    if (!part || !conv) {
      res.status(403).json({ error: 'You are not a member of this conversation.' });
      return;
    }
    const bodyText = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 4000) : '';
    if (!bodyText) {
      res.status(400).json({ error: 'Message body cannot be empty.' });
      return;
    }
    const clientMessageId = typeof req.body?.clientMessageId === 'string' ? req.body.clientMessageId.trim().slice(0, 80) : null;
    if (clientMessageId) {
      const existing = dmMessages.find((m) => m.conversationId === conv.id && m.clientMessageId === clientMessageId);
      if (existing) {
        res.json({ message: { ...existing, sender: serializeUserMini(existing.senderId) }, deduplicated: true });
        return;
      }
    }

    // Re-check blocks for direct conversations
    if (conv.kind === 'direct') {
      const otherPart = participants.find((p) => p.conversationId === conv.id && p.userId !== user.id);
      if (otherPart && isBlockedBetween(user.id, otherPart.userId)) {
        res.status(403).json({ error: 'Messaging is unavailable due to an active block.' });
        return;
      }
    }

    const msg: DmMessage = {
      id: crypto.randomUUID(),
      conversationId: conv.id,
      senderId: user.id,
      replyToId: typeof req.body?.replyToId === 'string' ? req.body.replyToId : null,
      body: bodyText,
      attachments: [], // Attachment upload storage (R2) is unconfigured
      mentions: extractMentions(bodyText),
      isPinned: false,
      isEdited: false,
      isDeleted: false,
      clientMessageId,
      reactions: {},
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    dmMessages.push(msg);
    conv.updatedAt = msg.createdAt;
    part.lastReadMessageId = msg.id;
    part.lastReadAt = msg.createdAt;

    for (const p of participants) {
      if (p.conversationId === conv.id && p.userId !== user.id && !p.muted) {
        store.pushNotification(
          p.userId,
          'mention',
          `New message from ${user.displayName} in Draftwork Network.`,
          `/network?tab=messages&conv=${conv.id}`,
        );
      }
    }

    res.status(201).json({ message: { ...msg, sender: serializeUserMini(msg.senderId) } });
  });

  app.patch('/api/network/messages/:id', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const msg = dmMessages.find((m) => m.id === req.params.id);
    if (!msg) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    if (msg.senderId !== user.id) {
      res.status(403).json({ error: 'Only the sender can edit this message.' });
      return;
    }
    const nextBody = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 4000) : '';
    if (!nextBody) {
      res.status(400).json({ error: 'Message body cannot be empty.' });
      return;
    }
    msg.body = nextBody;
    msg.isEdited = true;
    msg.updatedAt = nowIso();
    res.json({ message: msg });
  });

  app.delete('/api/network/messages/:id', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const msg = dmMessages.find((m) => m.id === req.params.id);
    if (!msg) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    if (msg.senderId !== user.id && user.platformRole !== 'admin' && user.platformRole !== 'moderator') {
      res.status(403).json({ error: 'Not allowed to delete this message.' });
      return;
    }
    msg.isDeleted = true;
    msg.body = '';
    msg.updatedAt = nowIso();
    res.json({ ok: true });
  });

  app.post('/api/network/messages/:id/react', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const msg = dmMessages.find((m) => m.id === req.params.id);
    if (!msg) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    const isPart = participants.some((p) => p.conversationId === msg.conversationId && p.userId === user.id);
    if (!isPart) {
      res.status(403).json({ error: 'Not a participant in this conversation.' });
      return;
    }
    const emoji = typeof req.body?.emoji === 'string' ? req.body.emoji.trim().slice(0, 8) : '';
    if (!emoji) {
      res.status(400).json({ error: 'Emoji is required.' });
      return;
    }
    const existing = msg.reactions[emoji] ?? [];
    if (existing.includes(user.id)) {
      msg.reactions[emoji] = existing.filter((id) => id !== user.id);
      if (msg.reactions[emoji].length === 0) delete msg.reactions[emoji];
    } else {
      msg.reactions[emoji] = [...existing, user.id];
    }
    res.json({ reactions: msg.reactions });
  });

  app.post('/api/network/messages/:id/pin', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const msg = dmMessages.find((m) => m.id === req.params.id);
    if (!msg) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    const isPart = participants.some((p) => p.conversationId === msg.conversationId && p.userId === user.id);
    if (!isPart) {
      res.status(403).json({ error: 'Not a participant in this conversation.' });
      return;
    }
    msg.isPinned = !msg.isPinned;
    res.json({ isPinned: msg.isPinned });
  });

  app.patch('/api/network/conversations/:id/preferences', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const part = participants.find((p) => p.conversationId === req.params.id && p.userId === user.id);
    if (!part) {
      res.status(403).json({ error: 'Not a participant.' });
      return;
    }
    if (typeof req.body?.muted === 'boolean') part.muted = req.body.muted;
    if (typeof req.body?.archived === 'boolean') part.archived = req.body.archived;
    res.json({ muted: part.muted, archived: part.archived });
  });

  // ---- Community Spaces, Channels & Threads ----
  app.get('/api/network/spaces', (req, res) => {
    const viewer = store.resolveSession(req.headers.authorization?.replace(/^Bearer\s+/i, ''));
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const spaceType = typeof req.query.type === 'string' ? req.query.type : '';

    const list = [...spaces.values()]
      .filter((s) => {
        if (s.visibility === 'private' || s.visibility === 'invite_only') {
          if (!viewer) return false;
          const m = getSpaceMember(s.id, viewer.id);
          if (!m || m.status !== 'active') return false;
        }
        if (spaceType && s.spaceType !== spaceType) return false;
        if (q) {
          const hay = `${s.name} ${s.description} ${s.tags.join(' ')}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .map((s) => {
        const mems = spaceMembers.filter((m) => m.spaceId === s.id && m.status === 'active');
        const myMembership = viewer ? getSpaceMember(s.id, viewer.id) : undefined;
        return {
          ...s,
          memberCount: mems.length,
          channelCount: [...channels.values()].filter((c) => c.spaceId === s.id).length,
          myRole: myMembership?.status === 'active' ? myMembership.role : null,
          myStatus: myMembership?.status ?? null,
        };
      });
    res.json({ spaces: list });
  });

  app.post('/api/network/spaces', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 70) : '';
    if (name.length < 3) {
      res.status(400).json({ error: 'Space name must be at least 3 characters.' });
      return;
    }
    const validTypes = SPACE_TYPES.map((t) => t.id);
    const spaceType: SpaceType = validTypes.includes(req.body?.spaceType) ? req.body.spaceType : 'technology';
    const visibility = ['public', 'private', 'invite_only'].includes(req.body?.visibility) ? req.body.visibility : 'public';
    let slug = slugify(name);
    if ([...spaces.values()].some((s) => s.slug === slug)) {
      slug = `${slug}-${crypto.randomBytes(2).toString('hex')}`;
    }
    const createdAt = nowIso();
    const space: NetworkSpace = {
      id: crypto.randomUUID(),
      slug,
      name,
      description: typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 500) : '',
      spaceType,
      visibility,
      ownerId: user.id,
      orgId: typeof req.body?.orgId === 'string' ? req.body.orgId : null,
      projectId: typeof req.body?.projectId === 'string' ? req.body.projectId : null,
      tags: cleanStringList(req.body?.tags, 10, 40),
      rulesText: typeof req.body?.rulesText === 'string' ? req.body.rulesText.trim().slice(0, 1000) : 'Be respectful, share evidence, and keep conversations welcoming.',
      welcomeMessage: typeof req.body?.welcomeMessage === 'string' ? req.body.welcomeMessage.trim().slice(0, 400) : `Welcome to ${name}!`,
      createdAt,
    };
    spaces.set(space.id, space);
    spaceMembers.push({ spaceId: space.id, userId: user.id, role: 'owner', status: 'active', joinedAt: createdAt });

    const defaultChannels: Array<{ slug: string; name: string; category: NetworkChannelCategory; description: string }> = [
      { slug: 'general', name: 'general', category: 'general', description: 'General discussion and introductions' },
      { slug: 'technical', name: 'technical', category: 'technical', description: 'Deep technical discussions and architecture' },
      { slug: 'announcements', name: 'announcements', category: 'announcements', description: 'Community updates and events' },
    ];
    defaultChannels.forEach((c, idx) => {
      const chId = crypto.randomUUID();
      channels.set(chId, {
        id: chId,
        spaceId: space.id,
        slug: c.slug,
        name: c.name,
        category: c.category,
        description: c.description,
        isPrivate: false,
        allowedRoles: ['owner', 'admin', 'moderator', 'member'],
        topicTags: space.tags.slice(0, 2),
        voiceProviderStatus: 'unconfigured',
        position: idx,
        createdAt,
      });
    });

    res.status(201).json({ space });
  });

  app.get('/api/network/spaces/:slug', (req, res) => {
    const space = [...spaces.values()].find((s) => s.slug === req.params.slug);
    if (!space) {
      res.status(404).json({ error: 'Space not found.' });
      return;
    }
    const viewer = store.resolveSession(req.headers.authorization?.replace(/^Bearer\s+/i, ''));
    const myMember = viewer ? getSpaceMember(space.id, viewer.id) : undefined;
    if (space.visibility !== 'public' && (!myMember || myMember.status !== 'active')) {
      res.status(403).json({ error: 'This space is private. Join with an invite to view channels.' });
      return;
    }
    const visibleChannels = [...channels.values()]
      .filter((c) => c.spaceId === space.id && canAccessChannel(c, space, viewer?.id ?? null))
      .sort((a, b) => a.position - b.position);
    const members = spaceMembers
      .filter((m) => m.spaceId === space.id && m.status === 'active')
      .map((m) => ({
        role: m.role,
        joinedAt: m.joinedAt,
        user: serializeUserMini(m.userId),
      }))
      .filter((m) => m.user !== null);

    res.json({
      space,
      myRole: myMember?.status === 'active' ? myMember.role : null,
      channels: visibleChannels,
      members,
    });
  });

  app.post('/api/network/spaces/:slug/join', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const space = [...spaces.values()].find((s) => s.slug === req.params.slug);
    if (!space) {
      res.status(404).json({ error: 'Space not found.' });
      return;
    }
    const existing = getSpaceMember(space.id, user.id);
    if (existing?.status === 'banned') {
      res.status(403).json({ error: 'You cannot join this space.' });
      return;
    }
    if (existing?.status === 'active') {
      res.json({ status: 'active', role: existing.role });
      return;
    }
    if (space.visibility === 'invite_only') {
      const inviteCode = typeof req.body?.inviteCode === 'string' ? req.body.inviteCode.trim() : '';
      const inv = [...spaceInvites.values()].find((i) => i.spaceId === space.id && i.code === inviteCode);
      if (!inv || inv.usesCount >= inv.maxUses) {
        res.status(403).json({ error: 'A valid invite code is required to join this space.' });
        return;
      }
      inv.usesCount += 1;
    }
    const nextStatus = space.visibility === 'private' ? 'pending' : 'active';
    if (existing) {
      existing.status = nextStatus;
    } else {
      spaceMembers.push({ spaceId: space.id, userId: user.id, role: 'member', status: nextStatus, joinedAt: nowIso() });
    }
    res.status(201).json({ status: nextStatus });
  });

  app.post('/api/network/spaces/:slug/leave', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const space = [...spaces.values()].find((s) => s.slug === req.params.slug);
    if (!space) {
      res.status(404).json({ error: 'Space not found.' });
      return;
    }
    const idx = spaceMembers.findIndex((m) => m.spaceId === space.id && m.userId === user.id);
    if (idx === -1) {
      res.status(404).json({ error: 'You are not a member of this space.' });
      return;
    }
    if (spaceMembers[idx].role === 'owner') {
      res.status(400).json({ error: 'Space owners cannot leave without transferring ownership.' });
      return;
    }
    spaceMembers.splice(idx, 1);
    res.json({ ok: true });
  });

  app.post('/api/network/spaces/:slug/invites', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const space = [...spaces.values()].find((s) => s.slug === req.params.slug);
    if (!space) {
      res.status(404).json({ error: 'Space not found.' });
      return;
    }
    const member = getSpaceMember(space.id, user.id);
    if (!member || !['owner', 'admin', 'moderator'].includes(member.role)) {
      res.status(403).json({ error: 'Only space owners, admins, or moderators can create invites.' });
      return;
    }
    const invite: NetworkSpaceInvite = {
      id: crypto.randomUUID(),
      spaceId: space.id,
      code: crypto.randomBytes(6).toString('base64url'),
      createdBy: user.id,
      maxUses: Math.min(200, Math.max(1, Number(req.body?.maxUses) || 25)),
      usesCount: 0,
      expiresAt: null,
      createdAt: nowIso(),
    };
    spaceInvites.set(invite.id, invite);
    res.status(201).json({ invite });
  });

  app.post('/api/network/spaces/:slug/channels', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const space = [...spaces.values()].find((s) => s.slug === req.params.slug);
    if (!space) {
      res.status(404).json({ error: 'Space not found.' });
      return;
    }
    const member = getSpaceMember(space.id, user.id);
    if (!member || !['owner', 'admin'].includes(member.role)) {
      res.status(403).json({ error: 'Only space owners or admins can create channels.' });
      return;
    }
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 40) : '';
    if (!name) {
      res.status(400).json({ error: 'Channel name is required.' });
      return;
    }
    const validCats = CHANNEL_CATEGORIES.map((c) => c.id);
    const category: NetworkChannelCategory = validCats.includes(req.body?.category) ? req.body.category : 'general';
    const isPrivate = Boolean(req.body?.isPrivate);
    const ch: NetworkChannel = {
      id: crypto.randomUUID(),
      spaceId: space.id,
      slug: slugify(name),
      name: slugify(name),
      category,
      description: typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 240) : '',
      isPrivate,
      allowedRoles: isPrivate ? ['owner', 'admin', 'moderator'] : ['owner', 'admin', 'moderator', 'member'],
      topicTags: cleanStringList(req.body?.topicTags, 8, 30),
      voiceProviderStatus: 'unconfigured',
      position: [...channels.values()].filter((c) => c.spaceId === space.id).length,
      createdAt: nowIso(),
    };
    channels.set(ch.id, ch);
    res.status(201).json({ channel: ch });
  });

  app.get('/api/network/channels/:channelId/messages', (req, res) => {
    const channel = channels.get(req.params.channelId);
    if (!channel) {
      res.status(404).json({ error: 'Channel not found.' });
      return;
    }
    const space = spaces.get(channel.spaceId);
    if (!space) {
      res.status(404).json({ error: 'Space not found.' });
      return;
    }
    const viewer = store.resolveSession(req.headers.authorization?.replace(/^Bearer\s+/i, ''));
    if (!canAccessChannel(channel, space, viewer?.id ?? null)) {
      res.status(403).json({ error: 'You do not have access to this channel.' });
      return;
    }
    const threadRootId = typeof req.query.threadRootId === 'string' ? req.query.threadRootId : null;
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 60));

    const list = channelMessages
      .filter((m) => m.channelId === channel.id)
      .filter((m) => (threadRootId ? m.threadRootId === threadRootId : m.threadRootId === null))
      .filter((m) => (!q ? true : !m.isDeleted && m.body.toLowerCase().includes(q)))
      .slice(-limit)
      .map((m) => ({
        ...m,
        body: m.isDeleted ? '' : m.body,
        sender: serializeUserMini(m.senderId),
        threadReplyCount: channelMessages.filter((r) => r.threadRootId === m.id && !r.isDeleted).length,
      }));

    res.json({ channel, messages: list });
  });

  app.post('/api/network/channels/:channelId/messages', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!safeRateLimit(messageRateLimit, user.id, 30)) {
      res.status(429).json({ error: 'Rate limit exceeded. Please wait briefly before posting again.' });
      return;
    }
    const channel = channels.get(req.params.channelId);
    if (!channel) {
      res.status(404).json({ error: 'Channel not found.' });
      return;
    }
    const space = spaces.get(channel.spaceId);
    if (!space) {
      res.status(404).json({ error: 'Space not found.' });
      return;
    }
    const member = getSpaceMember(space.id, user.id);
    if (!member || member.status !== 'active') {
      res.status(403).json({ error: 'Join this space before posting messages.' });
      return;
    }
    if (!canAccessChannel(channel, space, user.id)) {
      res.status(403).json({ error: 'You do not have permission to post in this channel.' });
      return;
    }
    const bodyText = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 4000) : '';
    if (!bodyText) {
      res.status(400).json({ error: 'Message body cannot be empty.' });
      return;
    }
    const clientMessageId = typeof req.body?.clientMessageId === 'string' ? req.body.clientMessageId.trim().slice(0, 80) : null;
    if (clientMessageId) {
      const existing = channelMessages.find((m) => m.channelId === channel.id && m.clientMessageId === clientMessageId);
      if (existing) {
        res.json({ message: { ...existing, sender: serializeUserMini(existing.senderId) }, deduplicated: true });
        return;
      }
    }
    const threadRootId = typeof req.body?.threadRootId === 'string' ? req.body.threadRootId : null;
    if (threadRootId && !channelMessages.some((m) => m.id === threadRootId && m.channelId === channel.id)) {
      res.status(400).json({ error: 'Parent thread message does not exist in this channel.' });
      return;
    }

    const msg: NetworkChannelMessage = {
      id: crypto.randomUUID(),
      channelId: channel.id,
      spaceId: space.id,
      senderId: user.id,
      threadRootId,
      replyToId: typeof req.body?.replyToId === 'string' ? req.body.replyToId : null,
      body: bodyText,
      topicTags: cleanStringList(req.body?.topicTags, 6, 30),
      mentions: extractMentions(bodyText),
      isPinned: false,
      isEdited: false,
      isDeleted: false,
      clientMessageId,
      reactions: {},
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    channelMessages.push(msg);
    res.status(201).json({ message: { ...msg, sender: serializeUserMini(msg.senderId), threadReplyCount: 0 } });
  });

  app.post('/api/network/channel-messages/:id/react', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const msg = channelMessages.find((m) => m.id === req.params.id);
    if (!msg) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    const emoji = typeof req.body?.emoji === 'string' ? req.body.emoji.trim().slice(0, 8) : '';
    if (!emoji) {
      res.status(400).json({ error: 'Emoji required.' });
      return;
    }
    const existing = msg.reactions[emoji] ?? [];
    if (existing.includes(user.id)) {
      msg.reactions[emoji] = existing.filter((id) => id !== user.id);
      if (msg.reactions[emoji].length === 0) delete msg.reactions[emoji];
    } else {
      msg.reactions[emoji] = [...existing, user.id];
    }
    res.json({ reactions: msg.reactions });
  });

  app.post('/api/network/channel-messages/:id/pin', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const msg = channelMessages.find((m) => m.id === req.params.id);
    if (!msg) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    const member = getSpaceMember(msg.spaceId, user.id);
    if (!member || !['owner', 'admin', 'moderator'].includes(member.role)) {
      res.status(403).json({ error: 'Only space moderators or owners can pin messages.' });
      return;
    }
    msg.isPinned = !msg.isPinned;
    res.json({ isPinned: msg.isPinned });
  });

  // ---- Interest-Based Networking Events ----
  app.get('/api/network/events', (req, res) => {
    const viewer = store.resolveSession(req.headers.authorization?.replace(/^Bearer\s+/i, ''));
    const viewerInterests = viewer ? new Set(getOrInitProfile(viewer.id).technicalInterests.map((t) => t.toLowerCase())) : new Set<string>();
    const tag = typeof req.query.tag === 'string' ? req.query.tag.trim().toLowerCase() : '';

    const list = [...events.values()]
      .filter((e) => e.status !== 'cancelled')
      .filter((e) => (!tag ? true : e.tags.some((t) => t.toLowerCase().includes(tag))))
      .map((e) => {
        const regs = eventRegistrations.filter((r) => r.eventId === e.id && r.status !== 'cancelled');
        const myReg = viewer ? eventRegistrations.find((r) => r.eventId === e.id && r.userId === viewer.id) : undefined;
        const matchedTags = e.tags.filter((t) => viewerInterests.has(t.toLowerCase()));
        return {
          ...e,
          host: serializeUserMini(e.hostUserId),
          attendeeCount: regs.length,
          myRegistration: myReg ? { status: myReg.status, reminderEnabled: myReg.reminderEnabled } : null,
          matchesInterests: matchedTags,
        };
      })
      .sort((a, b) => (a.startsAt < b.startsAt ? -1 : 1));
    res.json({ events: list });
  });

  app.post('/api/network/events', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 120) : '';
    if (title.length < 4) {
      res.status(400).json({ error: 'Event title must be at least 4 characters.' });
      return;
    }
    const startsAt = typeof req.body?.startsAt === 'string' ? req.body.startsAt : '';
    if (!startsAt || Number.isNaN(Date.parse(startsAt))) {
      res.status(400).json({ error: 'A valid startsAt ISO timestamp is required.' });
      return;
    }
    const meetingUrl = typeof req.body?.meetingUrl === 'string' && req.body.meetingUrl.trim() ? req.body.meetingUrl.trim() : null;
    if (meetingUrl && !isSafeHttpUrl(meetingUrl)) {
      res.status(400).json({ error: 'Meeting URL must be a valid http(s) link.' });
      return;
    }
    const validTypes = EVENT_TYPES.map((t) => t.id);
    const eventType: NetworkEventType = validTypes.includes(req.body?.eventType) ? req.body.eventType : 'open_source_meetup';
    const ev: NetworkEvent = {
      id: crypto.randomUUID(),
      slug: `${slugify(title)}-${crypto.randomBytes(2).toString('hex')}`,
      title,
      description: typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 1200) : '',
      eventType,
      hostUserId: user.id,
      spaceId: typeof req.body?.spaceId === 'string' ? req.body.spaceId : null,
      channelId: typeof req.body?.channelId === 'string' ? req.body.channelId : null,
      projectId: typeof req.body?.projectId === 'string' ? req.body.projectId : null,
      tags: cleanStringList(req.body?.tags, 8, 40),
      startsAt,
      endsAt: typeof req.body?.endsAt === 'string' && !Number.isNaN(Date.parse(req.body.endsAt)) ? req.body.endsAt : null,
      timezone: typeof req.body?.timezone === 'string' ? req.body.timezone.trim().slice(0, 40) : 'UTC',
      meetingUrl,
      maxAttendees: typeof req.body?.maxAttendees === 'number' && req.body.maxAttendees > 0 ? Math.min(500, Math.round(req.body.maxAttendees)) : null,
      status: 'scheduled',
      createdAt: nowIso(),
    };
    events.set(ev.id, ev);
    eventRegistrations.push({ eventId: ev.id, userId: user.id, status: 'going', reminderEnabled: true, registeredAt: nowIso() });
    res.status(201).json({ event: ev });
  });

  app.post('/api/network/events/:id/register', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const ev = events.get(req.params.id);
    if (!ev) {
      res.status(404).json({ error: 'Event not found.' });
      return;
    }
    const status = ['going', 'interested', 'cancelled'].includes(req.body?.status) ? req.body.status : 'going';
    const reminderEnabled = typeof req.body?.reminderEnabled === 'boolean' ? req.body.reminderEnabled : true;
    const existing = eventRegistrations.find((r) => r.eventId === ev.id && r.userId === user.id);
    if (existing) {
      existing.status = status;
      existing.reminderEnabled = reminderEnabled;
    } else {
      eventRegistrations.push({ eventId: ev.id, userId: user.id, status, reminderEnabled, registeredAt: nowIso() });
    }
    res.json({ status, reminderEnabled });
  });

  app.patch('/api/network/events/:id', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const ev = events.get(req.params.id);
    if (!ev) {
      res.status(404).json({ error: 'Event not found.' });
      return;
    }
    if (ev.hostUserId !== user.id && user.platformRole !== 'admin' && user.platformRole !== 'moderator') {
      res.status(403).json({ error: 'Only the event host or a moderator can update this event.' });
      return;
    }
    if (typeof req.body?.title === 'string') {
      const title = req.body.title.trim().slice(0, 120);
      if (title.length < 4) {
        res.status(400).json({ error: 'Event title must be at least 4 characters.' });
        return;
      }
      ev.title = title;
    }
    if (typeof req.body?.description === 'string') {
      ev.description = req.body.description.trim().slice(0, 1200);
    }
    if (typeof req.body?.startsAt === 'string') {
      if (Number.isNaN(Date.parse(req.body.startsAt))) {
        res.status(400).json({ error: 'Invalid startsAt ISO timestamp.' });
        return;
      }
      ev.startsAt = req.body.startsAt;
    }
    if (typeof req.body?.endsAt === 'string') {
      if (req.body.endsAt && Number.isNaN(Date.parse(req.body.endsAt))) {
        res.status(400).json({ error: 'Invalid endsAt ISO timestamp.' });
        return;
      }
      ev.endsAt = req.body.endsAt || null;
    }
    if (typeof req.body?.meetingUrl === 'string') {
      const trimmed = req.body.meetingUrl.trim();
      if (trimmed && !isSafeHttpUrl(trimmed)) {
        res.status(400).json({ error: 'Meeting URL must be a valid http(s) link.' });
        return;
      }
      ev.meetingUrl = trimmed || null;
    }
    if (['scheduled', 'cancelled', 'completed'].includes(req.body?.status)) {
      ev.status = req.body.status;
    }
    res.json({ event: ev });
  });

  // ---- Network Dashboard Summary ----
  app.get('/api/network/dashboard', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const profile = getOrInitProfile(user.id);
    const incomingRequests = [...connections.values()]
      .filter((c) => c.recipientId === user.id && c.status === 'pending' && !isBlockedBetween(user.id, c.requesterId))
      .map((c) => ({ id: c.id, introMessage: c.introMessage, user: serializeUserMini(c.requesterId), createdAt: c.createdAt }));
    const recentConnections = [...connections.values()]
      .filter((c) => c.status === 'accepted' && (c.requesterId === user.id || c.recipientId === user.id))
      .sort((a, b) => (b.updatedAt > a.updatedAt ? 1 : -1))
      .slice(0, 6)
      .map((c) => serializeUserMini(c.requesterId === user.id ? c.recipientId : c.requesterId))
      .filter(Boolean);
    const unreadConversations = participants.filter((p) => {
      if (p.userId !== user.id || p.archived) return false;
      return dmMessages.some((m) => m.conversationId === p.conversationId && m.senderId !== user.id && !m.isDeleted && (!p.lastReadAt || m.createdAt > p.lastReadAt));
    }).length;
    const recommendedSpaces = [...spaces.values()]
      .filter((s) => s.visibility === 'public')
      .slice(0, 4)
      .map((s) => ({
        id: s.id,
        slug: s.slug,
        name: s.name,
        description: s.description,
        tags: s.tags,
        memberCount: spaceMembers.filter((m) => m.spaceId === s.id && m.status === 'active').length,
      }));
    const upcomingEvents = [...events.values()]
      .filter((e) => e.status === 'scheduled')
      .slice(0, 4)
      .map((e) => ({ id: e.id, slug: e.slug, title: e.title, startsAt: e.startsAt, timezone: e.timezone, tags: e.tags }));

    res.json({
      profile,
      counts: {
        connections: getAcceptedConnectionIds(user.id).size,
        incomingRequests: incomingRequests.length,
        unreadConversations,
        joinedSpaces: spaceMembers.filter((m) => m.userId === user.id && m.status === 'active').length,
      },
      incomingRequests,
      recentConnections,
      recommendedSpaces,
      upcomingEvents,
      realtimeVoice: getRealtimeVoiceStatus(process.env as Record<string, string | undefined>),
    });
  });

  // ---- Safety Reports & Moderation ----
  app.post('/api/network/reports', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const targetType = req.body?.targetType;
    if (!['user', 'dm_message', 'channel_message', 'space', 'event', 'match'].includes(targetType)) {
      res.status(400).json({ error: 'Invalid report targetType.' });
      return;
    }
    const targetId = typeof req.body?.targetId === 'string' ? req.body.targetId.trim() : '';
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 120) : '';
    if (!targetId || !reason) {
      res.status(400).json({ error: 'targetId and reason are required.' });
      return;
    }
    const report: NetworkReport = {
      id: crypto.randomUUID(),
      reporterId: user.id,
      targetType,
      targetId,
      reason,
      details: typeof req.body?.details === 'string' ? req.body.details.trim().slice(0, 1000) : '',
      status: 'open',
      resolutionNote: '',
      resolvedBy: null,
      createdAt: nowIso(),
      resolvedAt: null,
    };
    networkReports.push(report);
    hooks.logAudit?.(user.id, 'network_report_created', targetType, targetId, reason);
    res.status(201).json({ report });
  });

  app.get('/api/network/admin/reports', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (user.platformRole !== 'admin' && user.platformRole !== 'moderator') {
      res.status(403).json({ error: 'Moderator or admin access required.' });
      return;
    }
    res.json({ reports: networkReports.slice().reverse() });
  });

  app.post('/api/network/admin/reports/:id/resolve', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (user.platformRole !== 'admin' && user.platformRole !== 'moderator') {
      res.status(403).json({ error: 'Moderator or admin access required.' });
      return;
    }
    const report = networkReports.find((r) => r.id === req.params.id);
    if (!report) {
      res.status(404).json({ error: 'Report not found.' });
      return;
    }
    report.status = req.body?.status === 'dismissed' ? 'dismissed' : 'resolved';
    report.resolutionNote = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 500) : '';
    report.resolvedBy = user.id;
    report.resolvedAt = nowIso();
    hooks.logAudit?.(user.id, 'network_report_resolved', 'network_report', report.id, `${report.status}: ${report.resolutionNote}`);
    res.json({ report });
  });
}
