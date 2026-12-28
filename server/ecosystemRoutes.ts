/**
 * Express Preview Adapter for the Draftwork Ecosystem
 * (Challenges, Guilds, Collaboration, Achievements, Leaderboards, Reports & Reputation Ledger).
 *
 * Uses exact shared domain rules from `src/lib/ecosystemPlatform.ts` so preview and
 * Cloudflare Workers + D1 share identical validation, lifecycle guards, RBAC, and PR separation.
 */
import crypto from 'node:crypto';
import type express from 'express';
import type { PreviewStore } from './store.ts';
import type { PublicUser } from '../src/types/domain.ts';
import {
  CHALLENGE_CATEGORIES,
  CHALLENGE_DIFFICULTIES,
  COLLABORATION_TYPES,
  COLLAB_ROLE_KINDS,
  PROFESSIONAL_REPUTATION_RULES,
  canCreatorSubmitToChallenge,
  canTransitionChallengeStatus,
  computeExplainableSkillMatch,
  normalizeSkillTokens,
  slugifyEcosystemTitle,
  validateRewardAllocation,
  type ChallengeStatus,
  type RewardAllocationInput,
} from '../src/lib/ecosystemPlatform.ts';

type RequireAuth = (req: express.Request, res: express.Response) => PublicUser | null;
type GetOptionalUser = (req: express.Request) => PublicUser | null;

interface ChallengeRecord {
  id: string;
  slug: string;
  creatorUserId: string;
  creatorUsername: string;
  creatorDisplayName: string;
  guildId: string | null;
  guildName: string | null;
  guildSlug: string | null;
  title: string;
  summary: string;
  description: string;
  category: string;
  difficulty: string;
  skills: string[];
  expectedOutcome: string;
  acceptanceCriteria: string;
  rewardPoints: number;
  participationMode: 'individual' | 'team' | 'both';
  visibility: 'public' | 'private';
  status: ChallengeStatus;
  stars: Set<string>;
  creatorReputationAwarded: boolean;
  createdAt: string;
  updatedAt: string;
}

interface SubmissionRecord {
  id: string;
  challengeId: string;
  submitterUserId: string;
  submitterUsername: string;
  submitterDisplayName: string;
  revisionNumber: number;
  title: string;
  summary: string;
  githubRepoUrl: string | null;
  githubPrUrl: string | null;
  demoUrl: string | null;
  status: 'submitted' | 'needs_revision' | 'accepted' | 'winner';
  createdAt: string;
  updatedAt: string;
}

interface ReviewRecord {
  id: string;
  challengeId: string;
  submissionId: string;
  reviewerUserId: string;
  reviewerUsername: string;
  reviewType: 'comment' | 'question' | 'revision_request' | 'evaluation';
  body: string;
  score: number | null;
  createdAt: string;
}

interface GuildRecord {
  id: string;
  slug: string;
  name: string;
  description: string;
  focusAreas: string[];
  visibility: 'public' | 'private';
  joinPolicy: 'open' | 'request' | 'invite';
  ownerUserId: string;
  members: Map<string, { userId: string; username: string; displayName: string; role: 'owner' | 'admin' | 'moderator' | 'member'; joinedAt: string }>;
  squads: Array<{ id: string; slug: string; name: string; specialization: string; memberIds: Set<string> }>;
  createdAt: string;
}

interface GuildInvitation {
  id: string;
  guildId: string;
  guildSlug: string;
  guildName: string;
  inviteeUserId: string;
  inviterUserId: string;
  inviterUsername: string;
  status: 'pending' | 'accepted' | 'declined';
  createdAt: string;
}

interface CollabRoleRecord {
  id: string;
  projectId: string;
  projectSlug: string;
  projectName: string;
  ownerUserId: string;
  title: string;
  roleCategory: string;
  collaborationType: string;
  responsibilities: string;
  requiredSkills: string[];
  experienceLevel: string;
  openingsCount: number;
  filledCount: number;
  compensationStatus: string;
  status: 'open' | 'filled' | 'closed';
  createdAt: string;
}

interface CollabApplication {
  id: string;
  roleId: string;
  projectId: string;
  projectSlug: string;
  projectName: string;
  applicantUserId: string;
  applicantUsername: string;
  applicantDisplayName: string;
  coverNote: string;
  portfolioUrl: string | null;
  githubUrl: string | null;
  status: 'submitted' | 'shortlisted' | 'info_requested' | 'accepted' | 'rejected' | 'withdrawn';
  reviewerNote: string;
  createdAt: string;
  updatedAt: string;
}

interface ReputationEntry {
  id: string;
  userId: string;
  username: string;
  guildId: string | null;
  entryType: 'award' | 'reversal';
  category: string;
  sourceType: string;
  sourceId: string;
  amount: number;
  reason: string;
  idempotencyKey: string;
  reversesEntryId: string | null;
  createdByUserId: string | null;
  createdAt: string;
}

interface EcosystemReport {
  id: string;
  reporterUserId: string;
  reporterUsername: string;
  targetType: string;
  targetId: string;
  reason: string;
  status: 'open' | 'reviewed' | 'dismissed' | 'actioned';
  moderatorNote: string;
  createdAt: string;
  updatedAt: string;
}

const DEFAULT_ACHIEVEMENTS = [
  { key: 'first_accepted_solution', title: 'First Accepted Solution', description: 'Delivered an accepted solution to a community challenge.', category: 'challenges', bonusPoints: 15 },
  { key: 'challenge_champion', title: 'Challenge Champion', description: 'Earned rank #1 on an engineering challenge.', category: 'challenges', bonusPoints: 30 },
  { key: 'team_builder', title: 'Team Builder', description: 'Welcomed a collaborator onto a Draftwork project.', category: 'collaboration', bonusPoints: 20 },
  { key: 'guild_founder', title: 'Guild Founder', description: 'Established a collaborative engineering guild.', category: 'guilds', bonusPoints: 15 },
];

const VALID_CHALLENGE_CATEGORIES = new Set<string>(CHALLENGE_CATEGORIES.map((c) => c.id));
const VALID_CHALLENGE_DIFFICULTIES = new Set<string>(CHALLENGE_DIFFICULTIES.map((d) => d.id));
const VALID_CHALLENGE_STATUSES = new Set<ChallengeStatus>([
  'draft', 'open', 'in_progress', 'review', 'completed', 'cancelled', 'expired', 'disputed',
]);

function safeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export function registerEcosystemRoutes(
  app: express.Express,
  store: PreviewStore,
  requireAuth: RequireAuth,
  getOptionalUser: GetOptionalUser,
): void {
  const challenges: ChallengeRecord[] = [];
  const submissions: SubmissionRecord[] = [];
  const reviews: ReviewRecord[] = [];
  const guilds: GuildRecord[] = [];
  const invitations: GuildInvitation[] = [];
  const collabRoles: CollabRoleRecord[] = [];
  const collabApps: CollabApplication[] = [];
  const reputationLedger: ReputationEntry[] = [];
  const repKeys = new Set<string>();
  const reports: EcosystemReport[] = [];

  const isPrivileged = (u: PublicUser) => u.platformRole === 'admin' || u.platformRole === 'moderator';
  const nowIso = () => new Date().toISOString();

  function appendRep(input: Omit<ReputationEntry, 'id' | 'createdAt'>): boolean {
    if (repKeys.has(input.idempotencyKey)) return false;
    repKeys.add(input.idempotencyKey);
    reputationLedger.unshift({
      ...input,
      id: `rep-${crypto.randomUUID()}`,
      createdAt: nowIso(),
    });
    return true;
  }

  function serializeChallenge(c: ChallengeRecord, viewerId?: string | null) {
    return {
      id: c.id,
      slug: c.slug,
      creatorUserId: c.creatorUserId,
      creatorUsername: c.creatorUsername,
      creatorDisplayName: c.creatorDisplayName,
      guildId: c.guildId,
      guildName: c.guildName,
      guildSlug: c.guildSlug,
      title: c.title,
      summary: c.summary,
      description: c.description,
      category: c.category,
      difficulty: c.difficulty,
      skills: c.skills,
      expectedOutcome: c.expectedOutcome,
      acceptanceCriteria: c.acceptanceCriteria,
      rewardPoints: c.rewardPoints,
      participationMode: c.participationMode,
      visibility: c.visibility,
      status: c.status,
      starsCount: c.stars.size,
      submissionsCount: submissions.filter((s) => s.challengeId === c.id).length,
      viewerStarred: Boolean(viewerId && c.stars.has(viewerId)),
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    };
  }

  function serializeGuild(g: GuildRecord, viewerId?: string | null) {
    const member = viewerId ? g.members.get(viewerId) : undefined;
    return {
      id: g.id,
      slug: g.slug,
      name: g.name,
      description: g.description,
      focusAreas: g.focusAreas,
      visibility: g.visibility,
      joinPolicy: g.joinPolicy,
      ownerUserId: g.ownerUserId,
      memberCount: g.members.size,
      viewerRole: member?.role ?? null,
      isMember: Boolean(member),
      squadsCount: g.squads.length,
      createdAt: g.createdAt,
    };
  }

  // -------------------------------------------------------------------------
  // Challenges
  // -------------------------------------------------------------------------
  app.get('/api/challenges/meta', (_req, res) => {
    res.json({ categories: CHALLENGE_CATEGORIES, difficulties: CHALLENGE_DIFFICULTIES });
  });

  app.get('/api/challenges', (req, res) => {
    const viewer = getOptionalUser(req);
    const q = String(req.query.q ?? '').trim().toLowerCase();
    const category = String(req.query.category ?? '').trim();
    const difficulty = String(req.query.difficulty ?? '').trim();
    const status = String(req.query.status ?? '').trim();
    const limit = Math.min(Math.max(Number.parseInt(String(req.query.limit ?? '24'), 10) || 24, 1), 100);
    const offset = Math.max(Number.parseInt(String(req.query.offset ?? '0'), 10) || 0, 0);

    const visible = challenges.filter((c) => {
      if (c.visibility === 'private' && (!viewer || (viewer.id !== c.creatorUserId && !isPrivileged(viewer)))) {
        return false;
      }
      if (category && c.category !== category) return false;
      if (difficulty && c.difficulty !== difficulty) return false;
      if (status && c.status !== status) return false;
      if (q && !`${c.title} ${c.summary} ${c.skills.join(' ')}`.toLowerCase().includes(q)) return false;
      return true;
    });
    res.json({
      challenges: visible.slice(offset, offset + limit).map((c) => serializeChallenge(c, viewer?.id)),
      total: visible.length,
      limit,
      offset,
    });
  });

  app.post('/api/challenges', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    if (title.length < 4 || title.length > 140) {
      res.status(400).json({ error: 'Challenge title must be between 4 and 140 characters.' });
      return;
    }
    const category = VALID_CHALLENGE_CATEGORIES.has(String(req.body?.category)) ? String(req.body.category) : 'other';
    const difficulty = VALID_CHALLENGE_DIFFICULTIES.has(String(req.body?.difficulty)) ? String(req.body.difficulty) : 'intermediate';
    const baseSlug = slugifyEcosystemTitle(title) || 'challenge';
    let slug = baseSlug;
    let i = 2;
    while (challenges.some((c) => c.slug === slug)) {
      slug = `${baseSlug}-${i++}`;
    }
    const now = nowIso();
    const record: ChallengeRecord = {
      id: `chl-${crypto.randomUUID()}`,
      slug,
      creatorUserId: user.id,
      creatorUsername: user.username,
      creatorDisplayName: user.displayName,
      guildId: null,
      guildName: null,
      guildSlug: null,
      title,
      summary: String(req.body?.summary ?? '').trim().slice(0, 400),
      description: String(req.body?.description ?? '').trim().slice(0, 6000),
      category,
      difficulty,
      skills: normalizeSkillTokens(Array.isArray(req.body?.skills) ? req.body.skills : []),
      expectedOutcome: String(req.body?.expectedOutcome ?? '').trim().slice(0, 2000),
      acceptanceCriteria: String(req.body?.acceptanceCriteria ?? '').trim().slice(0, 2000),
      rewardPoints: Math.min(Math.max(Math.trunc(Number(req.body?.rewardPoints ?? 100)) || 0, 0), 2500),
      participationMode:
        req.body?.participationMode === 'team' || req.body?.participationMode === 'both' ? req.body.participationMode : 'individual',
      visibility: req.body?.visibility === 'private' ? 'private' : 'public',
      status: req.body?.status === 'draft' ? 'draft' : 'open',
      stars: new Set(),
      creatorReputationAwarded: false,
      createdAt: now,
      updatedAt: now,
    };
    challenges.unshift(record);
    res.status(201).json({ challenge: serializeChallenge(record, user.id) });
  });

  app.get('/api/challenges/:slug', (req, res) => {
    const viewer = getOptionalUser(req);
    const ch = challenges.find((c) => c.slug === req.params.slug || c.id === req.params.slug);
    if (!ch) {
      res.status(404).json({ error: 'Challenge not found.' });
      return;
    }
    if (ch.visibility === 'private' && (!viewer || (viewer.id !== ch.creatorUserId && !isPrivileged(viewer)))) {
      res.status(404).json({ error: 'Challenge not found.' });
      return;
    }
    const chSubs = submissions.filter((s) => s.challengeId === ch.id);
    res.json({
      challenge: serializeChallenge(ch, viewer?.id),
      submissions: chSubs,
      reviews: reviews.filter((r) => r.challengeId === ch.id),
    });
  });

  app.post('/api/challenges/:slug/star', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const ch = challenges.find((c) => c.slug === req.params.slug || c.id === req.params.slug);
    if (!ch) {
      res.status(404).json({ error: 'Challenge not found.' });
      return;
    }
    if (ch.stars.has(user.id)) ch.stars.delete(user.id);
    else ch.stars.add(user.id);
    res.json({ starred: ch.stars.has(user.id), starsCount: ch.stars.size });
  });

  app.patch('/api/challenges/:slug/status', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const ch = challenges.find((c) => c.slug === req.params.slug || c.id === req.params.slug);
    if (!ch) {
      res.status(404).json({ error: 'Challenge not found.' });
      return;
    }
    if (ch.creatorUserId !== user.id && !isPrivileged(user)) {
      res.status(403).json({ error: 'Only the challenge creator or moderator can update status.' });
      return;
    }
    const nextStatus = String(req.body?.status ?? '') as ChallengeStatus;
    if (!VALID_CHALLENGE_STATUSES.has(nextStatus) || !canTransitionChallengeStatus(ch.status, nextStatus)) {
      res.status(400).json({ error: `Cannot transition challenge from "${ch.status}" to "${nextStatus}".` });
      return;
    }
    ch.status = nextStatus;
    ch.updatedAt = nowIso();
    res.json({ challenge: serializeChallenge(ch, user.id) });
  });

  app.post('/api/challenges/:slug/submissions', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const ch = challenges.find((c) => c.slug === req.params.slug || c.id === req.params.slug);
    if (!ch) {
      res.status(404).json({ error: 'Challenge not found.' });
      return;
    }
    if (!canCreatorSubmitToChallenge(ch.creatorUserId, user.id)) {
      res.status(403).json({ error: 'Challenge creators cannot submit solutions to their own challenge.' });
      return;
    }
    if (!['open', 'in_progress', 'review'].includes(ch.status)) {
      res.status(400).json({ error: 'This challenge is not currently accepting submissions.' });
      return;
    }
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    if (title.length < 3 || title.length > 140) {
      res.status(400).json({ error: 'Submission title must be between 3 and 140 characters.' });
      return;
    }
    const prevCount = submissions.filter((s) => s.challengeId === ch.id && s.submitterUserId === user.id).length;
    const now = nowIso();
    const sub: SubmissionRecord = {
      id: `sub-${crypto.randomUUID()}`,
      challengeId: ch.id,
      submitterUserId: user.id,
      submitterUsername: user.username,
      submitterDisplayName: user.displayName,
      revisionNumber: prevCount + 1,
      title,
      summary: String(req.body?.summary ?? '').trim().slice(0, 4000),
      githubRepoUrl: safeHttpUrl(req.body?.githubRepoUrl),
      githubPrUrl: safeHttpUrl(req.body?.githubPrUrl),
      demoUrl: safeHttpUrl(req.body?.demoUrl),
      status: 'submitted',
      createdAt: now,
      updatedAt: now,
    };
    submissions.unshift(sub);
    if (ch.status === 'open') ch.status = 'in_progress';
    ch.updatedAt = now;
    res.status(201).json({ submission: sub });
  });

  app.post('/api/challenges/:slug/submissions/:submissionId/reviews', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const ch = challenges.find((c) => c.slug === req.params.slug || c.id === req.params.slug);
    if (!ch) {
      res.status(404).json({ error: 'Challenge not found.' });
      return;
    }
    const sub = submissions.find((s) => s.id === req.params.submissionId && s.challengeId === ch.id);
    if (!sub) {
      res.status(404).json({ error: 'Submission not found.' });
      return;
    }
    const isCreator = ch.creatorUserId === user.id;
    const isSubmitter = sub.submitterUserId === user.id;
    if (!isCreator && !isSubmitter && !isPrivileged(user)) {
      res.status(403).json({ error: 'Only the challenge creator, submitter, or moderator can review this submission.' });
      return;
    }
    const reviewType = String(req.body?.reviewType ?? 'comment') as ReviewRecord['reviewType'];
    if (!['comment', 'question', 'revision_request', 'evaluation'].includes(reviewType)) {
      res.status(400).json({ error: 'Invalid review type.' });
      return;
    }
    if ((reviewType === 'revision_request' || reviewType === 'evaluation') && !isCreator && !isPrivileged(user)) {
      res.status(403).json({ error: 'Only the challenge creator or moderator can request revisions or score submissions.' });
      return;
    }
    const text = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
    if (text.length < 3) {
      res.status(400).json({ error: 'Review comment must be at least 3 characters.' });
      return;
    }
    const rev: ReviewRecord = {
      id: `rev-${crypto.randomUUID()}`,
      challengeId: ch.id,
      submissionId: sub.id,
      reviewerUserId: user.id,
      reviewerUsername: user.username,
      reviewType,
      body: text.slice(0, 4000),
      score: Number.isInteger(req.body?.score) ? Number(req.body.score) : null,
      createdAt: nowIso(),
    };
    reviews.push(rev);
    if (reviewType === 'revision_request') {
      sub.status = 'needs_revision';
      sub.updatedAt = rev.createdAt;
    }
    res.status(201).json({ review: rev });
  });

  app.post('/api/challenges/:slug/awards', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const ch = challenges.find((c) => c.slug === req.params.slug || c.id === req.params.slug);
    if (!ch) {
      res.status(404).json({ error: 'Challenge not found.' });
      return;
    }
    if (ch.creatorUserId !== user.id && user.platformRole !== 'admin') {
      res.status(403).json({ error: 'Only the challenge creator or platform admin can award solutions.' });
      return;
    }
    const sub = submissions.find((s) => s.id === req.body?.submissionId && s.challengeId === ch.id);
    if (!sub) {
      res.status(404).json({ error: 'Submission not found.' });
      return;
    }
    if (sub.submitterUserId === ch.creatorUserId) {
      res.status(403).json({ error: 'Creators cannot award points to themselves.' });
      return;
    }
    const awardedPoints = req.body?.awardedPoints === undefined ? ch.rewardPoints : Number(req.body.awardedPoints);
    const explanation = typeof req.body?.decisionExplanation === 'string' ? req.body.decisionExplanation.trim() : '';
    if (explanation.length < 10) {
      res.status(400).json({ error: 'Provide a clear decision explanation (at least 10 characters).' });
      return;
    }
    const allocations = Array.isArray(req.body?.allocations) ? (req.body.allocations as RewardAllocationInput[]) : [];
    const check = validateRewardAllocation(awardedPoints, allocations);
    if (!check.ok) {
      res.status(400).json({ error: check.error });
      return;
    }
    const rank = Number.isInteger(req.body?.awardRank) && Number(req.body.awardRank) >= 1 ? Number(req.body.awardRank) : 1;
    const awardId = `awd-${crypto.randomUUID()}`;
    sub.status = rank === 1 ? 'winner' : 'accepted';
    sub.updatedAt = nowIso();
    if (req.body?.markCompleted) {
      ch.status = 'completed';
      ch.updatedAt = sub.updatedAt;
    }
    appendRep({
      userId: sub.submitterUserId,
      username: sub.submitterUsername,
      guildId: ch.guildId,
      entryType: 'award',
      category: 'challenge_solver',
      sourceType: 'challenge_award',
      sourceId: awardId,
      amount: awardedPoints,
      reason: `Rank #${rank} solution for "${ch.title}"`,
      idempotencyKey: `challenge_award:${awardId}:${sub.submitterUserId}`,
      reversesEntryId: null,
      createdByUserId: user.id,
    });
    if (!ch.creatorReputationAwarded) {
      ch.creatorReputationAwarded = true;
      appendRep({
        userId: ch.creatorUserId,
        username: ch.creatorUsername,
        guildId: ch.guildId,
        entryType: 'award',
        category: 'challenge_creator',
        sourceType: 'challenge',
        sourceId: ch.id,
        amount: 25,
        reason: `Created challenge "${ch.title}" with accepted solution`,
        idempotencyKey: `challenge_creator:${ch.id}`,
        reversesEntryId: null,
        createdByUserId: user.id,
      });
    }
    res.status(201).json({ ok: true, awardId, submissionStatus: sub.status });
  });

  // -------------------------------------------------------------------------
  // Guilds
  // -------------------------------------------------------------------------
  app.get('/api/guilds', (req, res) => {
    const viewer = getOptionalUser(req);
    const q = String(req.query.q ?? '').trim().toLowerCase();
    const visible = guilds.filter((g) => {
      if (g.visibility === 'private' && (!viewer || (!g.members.has(viewer.id) && !isPrivileged(viewer)))) return false;
      if (q && !`${g.name} ${g.description} ${g.focusAreas.join(' ')}`.toLowerCase().includes(q)) return false;
      return true;
    });
    res.json({ guilds: visible.map((g) => serializeGuild(g, viewer?.id)), total: visible.length });
  });

  app.post('/api/guilds', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (name.length < 3 || name.length > 80) {
      res.status(400).json({ error: 'Guild name must be between 3 and 80 characters.' });
      return;
    }
    const baseSlug = slugifyEcosystemTitle(name) || 'guild';
    let slug = baseSlug;
    let i = 2;
    while (guilds.some((g) => g.slug === slug)) slug = `${baseSlug}-${i++}`;
    const now = nowIso();
    const guild: GuildRecord = {
      id: `gld-${crypto.randomUUID()}`,
      slug,
      name,
      description: String(req.body?.description ?? '').trim().slice(0, 1200),
      focusAreas: normalizeSkillTokens(Array.isArray(req.body?.focusAreas) ? req.body.focusAreas : []),
      visibility: req.body?.visibility === 'private' ? 'private' : 'public',
      joinPolicy:
        req.body?.joinPolicy === 'invite' || req.body?.joinPolicy === 'request' ? req.body.joinPolicy : 'open',
      ownerUserId: user.id,
      members: new Map([
        [user.id, { userId: user.id, username: user.username, displayName: user.displayName, role: 'owner', joinedAt: now }],
      ]),
      squads: [],
      createdAt: now,
    };
    guilds.unshift(guild);
    res.status(201).json({ guild: serializeGuild(guild, user.id) });
  });

  app.get('/api/guilds/:slug', (req, res) => {
    const viewer = getOptionalUser(req);
    const g = guilds.find((x) => x.slug === req.params.slug || x.id === req.params.slug);
    if (!g) {
      res.status(404).json({ error: 'Guild not found.' });
      return;
    }
    if (g.visibility === 'private' && (!viewer || (!g.members.has(viewer.id) && !isPrivileged(viewer)))) {
      res.status(404).json({ error: 'Guild not found.' });
      return;
    }
    res.json({
      guild: serializeGuild(g, viewer?.id),
      members: [...g.members.values()],
      squads: g.squads.map((s) => ({
        id: s.id,
        slug: s.slug,
        name: s.name,
        specialization: s.specialization,
        memberCount: s.memberIds.size,
      })),
    });
  });

  app.post('/api/guilds/:slug/join', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const g = guilds.find((x) => x.slug === req.params.slug || x.id === req.params.slug);
    if (!g) {
      res.status(404).json({ error: 'Guild not found.' });
      return;
    }
    if (g.members.has(user.id)) {
      res.json({ ok: true, status: 'active' });
      return;
    }
    if (g.joinPolicy === 'invite') {
      res.status(403).json({ error: 'This guild is invite-only.' });
      return;
    }
    g.members.set(user.id, { userId: user.id, username: user.username, displayName: user.displayName, role: 'member', joinedAt: nowIso() });
    res.status(201).json({ ok: true, status: 'active' });
  });

  app.post('/api/guilds/:slug/leave', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const g = guilds.find((x) => x.slug === req.params.slug || x.id === req.params.slug);
    if (!g) {
      res.status(404).json({ error: 'Guild not found.' });
      return;
    }
    if (g.ownerUserId === user.id) {
      res.status(400).json({ error: 'Guild owners must transfer ownership before leaving.' });
      return;
    }
    g.members.delete(user.id);
    res.json({ ok: true });
  });

  app.post('/api/guilds/:slug/squads', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const g = guilds.find((x) => x.slug === req.params.slug || x.id === req.params.slug);
    if (!g) {
      res.status(404).json({ error: 'Guild not found.' });
      return;
    }
    const member = g.members.get(user.id);
    if (!member || (member.role !== 'owner' && member.role !== 'admin' && !isPrivileged(user))) {
      res.status(403).json({ error: 'Only guild owners or admins can create squads.' });
      return;
    }
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (name.length < 2 || name.length > 60) {
      res.status(400).json({ error: 'Squad name must be between 2 and 60 characters.' });
      return;
    }
    const squad = {
      id: `sqd-${crypto.randomUUID()}`,
      slug: slugifyEcosystemTitle(name) || `squad-${g.squads.length + 1}`,
      name,
      specialization: String(req.body?.specialization ?? '').trim().slice(0, 100),
      memberIds: new Set<string>([user.id]),
    };
    g.squads.push(squad);
    res.status(201).json({ squad: { id: squad.id, slug: squad.slug, name: squad.name, specialization: squad.specialization, memberCount: 1 } });
  });

  app.post('/api/guilds/:slug/squads/:squadId/join', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const g = guilds.find((x) => x.slug === req.params.slug || x.id === req.params.slug);
    if (!g) {
      res.status(404).json({ error: 'Guild not found.' });
      return;
    }
    if (!g.members.has(user.id)) {
      res.status(403).json({ error: 'Join the guild before joining a squad.' });
      return;
    }
    const sq = g.squads.find((s) => s.id === req.params.squadId);
    if (!sq) {
      res.status(404).json({ error: 'Squad not found.' });
      return;
    }
    sq.memberIds.add(user.id);
    res.json({ ok: true, memberCount: sq.memberIds.size });
  });

  app.post('/api/guilds/:slug/invitations', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const g = guilds.find((x) => x.slug === req.params.slug || x.id === req.params.slug);
    if (!g) {
      res.status(404).json({ error: 'Guild not found.' });
      return;
    }
    const member = g.members.get(user.id);
    if (!member || (member.role === 'member' && !isPrivileged(user))) {
      res.status(403).json({ error: 'Only guild leaders can send invitations.' });
      return;
    }
    const invitee = store.findUserByUsername(String(req.body?.username ?? ''));
    if (!invitee) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const inv: GuildInvitation = {
      id: `ginv-${crypto.randomUUID()}`,
      guildId: g.id,
      guildSlug: g.slug,
      guildName: g.name,
      inviteeUserId: invitee.id,
      inviterUserId: user.id,
      inviterUsername: user.username,
      status: 'pending',
      createdAt: nowIso(),
    };
    invitations.unshift(inv);
    res.status(201).json({ invitation: inv });
  });

  app.post('/api/guilds/invitations/:inviteId/respond', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const inv = invitations.find((x) => x.id === req.params.inviteId);
    if (!inv || inv.inviteeUserId !== user.id) {
      res.status(404).json({ error: 'Invitation not found.' });
      return;
    }
    if (inv.status !== 'pending') {
      res.status(409).json({ error: `Invitation already ${inv.status}.` });
      return;
    }
    const decision = req.body?.decision === 'accept' ? 'accepted' : req.body?.decision === 'decline' ? 'declined' : null;
    if (!decision) {
      res.status(400).json({ error: 'decision must be accept or decline.' });
      return;
    }
    inv.status = decision;
    if (decision === 'accepted') {
      const g = guilds.find((x) => x.id === inv.guildId);
      if (g) {
        g.members.set(user.id, { userId: user.id, username: user.username, displayName: user.displayName, role: 'member', joinedAt: nowIso() });
      }
    }
    res.json({ ok: true, status: decision });
  });

  app.patch('/api/guilds/:slug/members/:userId', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const g = guilds.find((x) => x.slug === req.params.slug || x.id === req.params.slug);
    if (!g) {
      res.status(404).json({ error: 'Guild not found.' });
      return;
    }
    const actor = g.members.get(user.id);
    if (!actor || (actor.role !== 'owner' && actor.role !== 'admin' && actor.role !== 'moderator' && !isPrivileged(user))) {
      res.status(403).json({ error: 'Moderator, admin, or owner role is required to update guild members.' });
      return;
    }
    const target = g.members.get(req.params.userId);
    if (!target) {
      res.status(404).json({ error: 'Guild member not found.' });
      return;
    }
    if (target.role === 'owner' && !isPrivileged(user)) {
      res.status(403).json({ error: 'Cannot modify the guild owner.' });
      return;
    }
    const nextStatus = typeof req.body?.status === 'string' ? req.body.status : undefined;
    if (nextStatus === 'removed' || nextStatus === 'banned' || nextStatus === 'left') {
      g.members.delete(req.params.userId);
      for (const sq of g.squads) {
        sq.memberIds.delete(req.params.userId);
      }
      res.json({ ok: true, userId: req.params.userId, role: target.role, status: nextStatus });
      return;
    }
    const requestedRole = typeof req.body?.role === 'string' ? req.body.role : undefined;
    if (requestedRole && ['admin', 'moderator', 'member'].includes(requestedRole)) {
      if (actor.role !== 'owner' && actor.role !== 'admin' && !isPrivileged(user)) {
        res.status(403).json({ error: 'Only guild owners or admins can change member roles.' });
        return;
      }
      target.role = requestedRole as 'admin' | 'moderator' | 'member';
    }
    res.json({ ok: true, userId: target.userId, role: target.role, status: 'active' });
  });

  app.post('/api/guilds/:slug/challenges', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const g = guilds.find((x) => x.slug === req.params.slug || x.id === req.params.slug);
    if (!g) {
      res.status(404).json({ error: 'Guild not found.' });
      return;
    }
    const actor = g.members.get(user.id);
    if (!actor || (actor.role !== 'owner' && actor.role !== 'admin' && actor.role !== 'moderator' && !isPrivileged(user))) {
      res.status(403).json({ error: 'Moderator, admin, or owner role is required to enter a guild in a challenge.' });
      return;
    }
    const challengeSlug = typeof req.body?.challengeSlug === 'string' ? req.body.challengeSlug.trim() : '';
    const challenge = challenges.find((c) => c.slug === challengeSlug || c.id === challengeSlug);
    if (!challenge) {
      res.status(404).json({ error: 'Challenge not found.' });
      return;
    }
    if (challenge.participationMode === 'individual') {
      res.status(400).json({ error: 'This challenge is individual-only.' });
      return;
    }
    if (!['open', 'in_progress'].includes(challenge.status)) {
      res.status(400).json({ error: 'Challenge is not open for new entries.' });
      return;
    }
    if (challenge.guildId === g.id) {
      res.status(409).json({ error: 'Your guild is already entered in this challenge.' });
      return;
    }
    challenge.guildId = g.id;
    challenge.guildName = g.name;
    challenge.guildSlug = g.slug;
    res.status(201).json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // Collaboration roles & applications
  // -------------------------------------------------------------------------
  app.get('/api/collaboration/roles', (req, res) => {
    const limit = Math.min(Math.max(Number.parseInt(String(req.query.limit ?? '24'), 10) || 24, 1), 100);
    const offset = Math.max(Number.parseInt(String(req.query.offset ?? '0'), 10) || 0, 0);
    const status = String(req.query.status ?? '').trim();
    const filtered = collabRoles.filter((r) => (!status || r.status === status));
    res.json({
      roles: filtered.slice(offset, offset + limit).map((r) => ({
        ...r,
        applicationsCount: collabApps.filter((a) => a.roleId === r.id).length,
      })),
      meta: { collaborationTypes: COLLABORATION_TYPES, roleKinds: COLLAB_ROLE_KINDS },
      total: filtered.length,
      limit,
      offset,
    });
  });

  app.post('/api/collaboration/roles', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const projectRef = String(req.body?.projectSlug ?? req.body?.projectId ?? '').trim();
    const project = store.findProjectBySlug(projectRef) ?? store.findProjectById(projectRef);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const role = store.getUserRoleInProject(project.id, user.id);
    if (project.ownerId !== user.id && role !== 'owner' && role !== 'maintainer' && user.platformRole !== 'admin') {
      res.status(403).json({ error: 'Only project owners or maintainers can publish open roles.' });
      return;
    }
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    if (title.length < 3 || title.length > 100) {
      res.status(400).json({ error: 'Role title must be between 3 and 100 characters.' });
      return;
    }
    const rec: CollabRoleRecord = {
      id: `crole-${crypto.randomUUID()}`,
      projectId: project.id,
      projectSlug: project.slug,
      projectName: project.name,
      ownerUserId: project.ownerId,
      title,
      roleCategory: String(req.body?.roleCategory ?? 'fullstack').slice(0, 40),
      collaborationType: String(req.body?.collaborationType ?? 'open_source').slice(0, 40),
      responsibilities: String(req.body?.responsibilities ?? '').trim().slice(0, 2000),
      requiredSkills: normalizeSkillTokens(Array.isArray(req.body?.requiredSkills) ? req.body.requiredSkills : []),
      experienceLevel: String(req.body?.experienceLevel ?? 'intermediate').slice(0, 40),
      openingsCount: Math.min(Math.max(Number.parseInt(String(req.body?.openingsCount ?? 1), 10) || 1, 1), 50),
      filledCount: 0,
      compensationStatus: String(req.body?.compensationStatus ?? 'volunteer').slice(0, 40),
      status: 'open',
      createdAt: nowIso(),
    };
    collabRoles.unshift(rec);
    res.status(201).json({ role: rec });
  });

  app.post('/api/collaboration/roles/:roleId/apply', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const role = collabRoles.find((r) => r.id === req.params.roleId);
    if (!role) {
      res.status(404).json({ error: 'Collaboration role not found.' });
      return;
    }
    if (role.status !== 'open') {
      res.status(400).json({ error: 'This role is no longer accepting applications.' });
      return;
    }
    if (role.ownerUserId === user.id) {
      res.status(400).json({ error: 'Project owners cannot apply to their own open role.' });
      return;
    }
    if (collabApps.some((a) => a.roleId === role.id && a.applicantUserId === user.id)) {
      res.status(409).json({ error: 'You have already applied to this role.' });
      return;
    }
    const coverNote = typeof req.body?.coverNote === 'string' ? req.body.coverNote.trim() : '';
    if (coverNote.length < 10) {
      res.status(400).json({ error: 'Cover note must be at least 10 characters.' });
      return;
    }
    const now = nowIso();
    const appRec: CollabApplication = {
      id: `capp-${crypto.randomUUID()}`,
      roleId: role.id,
      projectId: role.projectId,
      projectSlug: role.projectSlug,
      projectName: role.projectName,
      applicantUserId: user.id,
      applicantUsername: user.username,
      applicantDisplayName: user.displayName,
      coverNote: coverNote.slice(0, 3000),
      portfolioUrl: safeHttpUrl(req.body?.portfolioUrl),
      githubUrl: safeHttpUrl(req.body?.githubUrl),
      status: 'submitted',
      reviewerNote: '',
      createdAt: now,
      updatedAt: now,
    };
    collabApps.unshift(appRec);
    res.status(201).json({ application: appRec });
  });

  app.get('/api/collaboration/applications/mine', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({ applications: collabApps.filter((a) => a.applicantUserId === user.id) });
  });

  app.get('/api/collaboration/applications/incoming', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({
      applications: collabApps.filter((a) => {
        const proj = store.findProjectById(a.projectId);
        if (!proj) return false;
        const memberRole = store.getUserRoleInProject(proj.id, user.id);
        return proj.ownerId === user.id || memberRole === 'owner' || memberRole === 'maintainer';
      }),
    });
  });

  app.patch('/api/collaboration/applications/:appId', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const appRec = collabApps.find((a) => a.id === req.params.appId);
    if (!appRec) {
      res.status(404).json({ error: 'Application not found.' });
      return;
    }
    const nextStatus = String(req.body?.status ?? '');
    if (nextStatus === 'withdrawn' && appRec.applicantUserId === user.id) {
      if (appRec.status === 'accepted') {
        res.status(409).json({ error: 'Accepted applications cannot be withdrawn.' });
        return;
      }
      appRec.status = 'withdrawn';
      appRec.updatedAt = nowIso();
      res.json({ ok: true, status: 'withdrawn' });
      return;
    }
    const role = collabRoles.find((r) => r.id === appRec.roleId);
    const proj = store.findProjectById(appRec.projectId);
    const memberRole = proj ? store.getUserRoleInProject(proj.id, user.id) : null;
    if (!proj || (proj.ownerId !== user.id && memberRole !== 'owner' && memberRole !== 'maintainer' && user.platformRole !== 'admin')) {
      res.status(403).json({ error: 'Only project owners or maintainers can review applications.' });
      return;
    }
    if (!['shortlisted', 'info_requested', 'accepted', 'rejected'].includes(nextStatus)) {
      res.status(400).json({ error: 'Invalid application status.' });
      return;
    }
    if (nextStatus === 'accepted' && appRec.status !== 'accepted') {
      if (!role || role.filledCount >= role.openingsCount) {
        res.status(409).json({ error: 'This collaboration role has no remaining openings.' });
        return;
      }
      role.filledCount += 1;
      if (role.filledCount >= role.openingsCount) role.status = 'filled';
      store.addActiveMemberFromInvite(appRec.projectId, appRec.applicantUserId, 'contributor');
      appendRep({
        userId: appRec.applicantUserId,
        username: appRec.applicantUsername,
        guildId: null,
        entryType: 'award',
        category: 'collaboration',
        sourceType: 'collab_application',
        sourceId: appRec.id,
        amount: 20,
        reason: `Accepted onto "${appRec.projectName}" as ${role.title}`,
        idempotencyKey: `collab_accept_applicant:${appRec.id}`,
        reversesEntryId: null,
        createdByUserId: user.id,
      });
    }
    appRec.status = nextStatus as CollabApplication['status'];
    appRec.reviewerNote = String(req.body?.reviewerNote ?? '').trim().slice(0, 1000);
    appRec.updatedAt = nowIso();
    res.json({ ok: true, status: appRec.status });
  });

  // -------------------------------------------------------------------------
  // Ecosystem Hub & Admin
  // -------------------------------------------------------------------------
  app.get('/api/ecosystem/achievements', (_req, res) => {
    res.json({
      achievements: DEFAULT_ACHIEVEMENTS.map((a) => ({ ...a, earnedCount: 0 })),
      rules: PROFESSIONAL_REPUTATION_RULES,
    });
  });

  app.get('/api/ecosystem/leaderboards', (_req, res) => {
    res.json({
      separatedFromGaming: true,
      rules: PROFESSIONAL_REPUTATION_RULES,
      solvers: [],
      creators: [],
      collaborators: [],
      guilds: guilds
        .filter((g) => g.visibility === 'public')
        .map((g) => ({ slug: g.slug, name: g.name, memberCount: g.members.size, points: 0 })),
      squads: [],
    });
  });

  app.get('/api/ecosystem/users/:username/summary', (req, res) => {
    const target = store.findUserByUsername(req.params.username);
    if (!target) {
      res.status(404).json({ error: 'Developer not found.' });
      return;
    }
    const entries = reputationLedger.filter((r) => r.userId === target.id);
    const totalPoints = entries.reduce((sum, r) => sum + r.amount, 0);
    res.json({
      user: { username: target.username, displayName: target.displayName },
      reputationPoints: totalPoints,
      guilds: guilds.filter((g) => g.visibility === 'public' && g.members.has(target.id)).map((g) => ({ slug: g.slug, name: g.name })),
      achievements: [],
    });
  });

  app.get('/api/ecosystem/me/overview', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const entries = reputationLedger.filter((r) => r.userId === user.id);
    res.json({
      reputationTotal: entries.reduce((sum, r) => sum + r.amount, 0),
      reputationEntries: entries.slice(0, 20),
      guilds: guilds.filter((g) => g.members.has(user.id)).map((g) => serializeGuild(g, user.id)),
      pendingInvitations: invitations.filter((i) => i.inviteeUserId === user.id && i.status === 'pending'),
      activeChallenges: challenges.filter((c) => c.creatorUserId === user.id).map((c) => serializeChallenge(c, user.id)),
      achievements: [],
      runtime: 'preview-express',
    });
  });

  app.get('/api/ecosystem/recommendations', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const userSkills = user.skills ?? [];
    const recs = challenges
      .filter((c) => c.visibility === 'public' && c.status === 'open' && c.creatorUserId !== user.id)
      .map((c) => ({
        challenge: serializeChallenge(c, user.id),
        match: computeExplainableSkillMatch(userSkills, c.skills),
      }))
      .slice(0, 10);
    res.json({ challenges: recs, roles: [] });
  });

  app.post('/api/ecosystem/reports', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length < 10) {
      res.status(400).json({ error: 'Report reason must be at least 10 characters.' });
      return;
    }
    const now = nowIso();
    const report: EcosystemReport = {
      id: `erep-${crypto.randomUUID()}`,
      reporterUserId: user.id,
      reporterUsername: user.username,
      targetType: String(req.body?.targetType ?? 'challenge').slice(0, 40),
      targetId: String(req.body?.targetId ?? '').slice(0, 100),
      reason: reason.slice(0, 2000),
      status: 'open',
      moderatorNote: '',
      createdAt: now,
      updatedAt: now,
    };
    reports.unshift(report);
    res.status(201).json({ report });
  });

  app.get('/api/admin/ecosystem/reports', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!isPrivileged(user)) {
      res.status(403).json({ error: 'Moderator or administrator access is required.' });
      return;
    }
    const status = String(req.query.status ?? '').trim();
    res.json({ reports: status ? reports.filter((r) => r.status === status) : reports });
  });

  app.patch('/api/admin/ecosystem/reports/:reportId', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!isPrivileged(user)) {
      res.status(403).json({ error: 'Moderator or administrator access is required.' });
      return;
    }
    const report = reports.find((r) => r.id === req.params.reportId);
    if (!report) {
      res.status(404).json({ error: 'Report not found.' });
      return;
    }
    const nextStatus = String(req.body?.status ?? '');
    if (!['reviewed', 'dismissed', 'actioned'].includes(nextStatus)) {
      res.status(400).json({ error: 'Invalid report status.' });
      return;
    }
    report.status = nextStatus as EcosystemReport['status'];
    report.moderatorNote = String(req.body?.moderatorNote ?? '').slice(0, 1000);
    report.updatedAt = nowIso();
    res.json({ report });
  });

  app.get('/api/admin/ecosystem/reputation-ledger', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!isPrivileged(user)) {
      res.status(403).json({ error: 'Moderator or administrator access is required.' });
      return;
    }
    res.json({ entries: reputationLedger.slice(0, 100) });
  });

  app.post('/api/admin/ecosystem/reputation/:entryId/reverse', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (user.platformRole !== 'admin') {
      res.status(403).json({ error: 'Administrator access is required.' });
      return;
    }
    const original = reputationLedger.find((r) => r.id === req.params.entryId);
    if (!original) {
      res.status(404).json({ error: 'Reputation entry not found.' });
      return;
    }
    const key = `reversal:${original.id}`;
    if (repKeys.has(key)) {
      res.status(409).json({ error: 'This reputation entry has already been reversed.' });
      return;
    }
    const reason = String(req.body?.reason ?? 'Administrative reputation reversal').trim();
    appendRep({
      userId: original.userId,
      username: original.username,
      guildId: original.guildId,
      entryType: 'reversal',
      category: 'reversal',
      sourceType: 'reputation_ledger',
      sourceId: original.id,
      amount: -original.amount,
      reason: reason.slice(0, 300),
      idempotencyKey: key,
      reversesEntryId: original.id,
      createdByUserId: user.id,
    });
    res.status(201).json({ ok: true });
  });
}
